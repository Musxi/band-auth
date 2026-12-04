/**
 * Embeddable Admin Widget 短期令牌签发与隔离 API 域（ADR-005 / M2）：
 * - POST /platform/widgets/token（M2M Basic Auth + widgets:issue，使用当前池 JWKS 私钥签发 15 分钟 JWT）
 * - /platform/widgets/api/*（校验 Bearer JWT 签名、typ/aud/pool_id/exp/scope；过期严返 401 widget_token_expired）
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import {
  AppError,
  PLATFORM_POOL_ID,
  WIDGET_SCOPES,
  normalizeSubScope,
  type M2mScope,
  type WidgetScope,
  type WidgetTokenResponseDto,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { generateRandomId } from "../crypto.ts";
import { resolveEffectivePoolCapabilities } from "../policy.ts";
import {
  canAccessSite,
  getClientIp,
  resolveActorAccess,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import {
  authenticateM2mClient,
  createPoolUserAccount,
  deriveSubjectForAuthContext,
  m2mGetUserBySub,
  m2mListAuditLogs,
  m2mListUsers,
  m2mManageOrganizations,
  m2mRevokeUserSessions,
  m2mSetUserBan,
  m2mWriteSiteClaim,
  resolvePoolUserBySub,
  resolveTargetSubInput,
  type M2mAuthorizedContext,
} from "./m2m-auth.ts";
import {
  errorResponse,
  getAdapter,
  getAppSecret,
  getBaseUrl,
  getRequestHeaders,
  jsonResponse,
  loadSiteBundle,
  readJsonBody,
  readQueryParam,
  resolveTargetPoolAdapter,
  type AnyEndpointCtx,
} from "./shared.ts";

const WIDGET_JWT_TYP = "band-auth-widget+jwt";
const WIDGET_JWT_AUD = "band-auth:widgets";
const WIDGET_TTL_SEC = 900;
const WIDGET_SCOPE_SET = new Set<string>(WIDGET_SCOPES);

const WIDGET_TO_M2M_SCOPE: Record<WidgetScope, M2mScope> = {
  "widgets:users:read": "users:read",
  "widgets:users:manage": "users:manage",
  "widgets:claims:write": "claims:write",
  "widgets:orgs:manage": "orgs:manage",
  "widgets:sso:manage": "sso:manage",
  "widgets:audit:read": "audit:read",
};

interface JwkTableRow {
  id: string;
  alg?: string | null;
  crv?: string | null;
  publicKey: string;
  privateKey: string;
  createdAt: Date | string;
  expiresAt?: Date | string | null;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function toBase64UrlBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64UrlBytes(b64u: string): Uint8Array<ArrayBuffer> {
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  const binary = atob(pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function getWebCryptoParams(jwk: JsonWebKey, algHint?: string | null): {
  alg: string;
  importAlg: { name: string; namedCurve?: string; hash?: string };
  signAlg: { name: string; hash?: string };
} {
  if (jwk.kty === "OKP" && jwk.crv === "Ed25519") {
    return {
      alg: "EdDSA",
      importAlg: { name: "Ed25519" },
      signAlg: { name: "Ed25519" },
    };
  }
  if (jwk.kty === "EC") {
    const crv = jwk.crv === "P-384" ? "P-384" : "P-256";
    const hash = crv === "P-384" ? "SHA-384" : "SHA-256";
    return {
      alg: algHint || (crv === "P-384" ? "ES384" : "ES256"),
      importAlg: { name: "ECDSA", namedCurve: crv },
      signAlg: { name: "ECDSA", hash },
    };
  }
  return {
    alg: algHint || "RS256",
    importAlg: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    signAlg: { name: "RSASSA-PKCS1-v1_5" },
  };
}

async function decryptJwkPrivateKey(
  storedPrivateKey: string,
  options: GovernancePluginOptions,
): Promise<JsonWebKey> {
  let candidate = storedPrivateKey.trim();
  if (candidate.startsWith('"')) {
    try {
      const unwrapped: unknown = JSON.parse(candidate);
      if (typeof unwrapped === "string") candidate = unwrapped;
    } catch {
      // keep raw
    }
  }

  let plainJson = candidate;
  if (options.twoFactorCrypto && !candidate.startsWith("{")) {
    plainJson = await options.twoFactorCrypto.decrypt(candidate);
  }
  const parsed = JSON.parse(plainJson) as JsonWebKey;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("invalid jwk object");
  }
  return parsed;
}

async function signWidgetJwt(params: {
  poolAdapter: GenericAdapter;
  options: GovernancePluginOptions;
  appSecret: string;
  payload: Record<string, unknown>;
}): Promise<string> {
  const nowMs = Date.now();
  let keys = await params.poolAdapter.findMany<JwkTableRow>({
    model: "jwks",
    limit: 20,
    sortBy: { field: "createdAt", direction: "desc" },
  });
  let activeKey = keys.find(
    (k) => !k.expiresAt || new Date(k.expiresAt).getTime() > nowMs,
  );
  if (!activeKey && params.options.rotateJwkKey) {
    await params.options.rotateJwkKey({
      adapter: params.poolAdapter,
      secret: params.appSecret,
    });
    keys = await params.poolAdapter.findMany<JwkTableRow>({
      model: "jwks",
      limit: 20,
      sortBy: { field: "createdAt", direction: "desc" },
    });
    activeKey = keys.find((k) => !k.expiresAt || new Date(k.expiresAt).getTime() > nowMs);
  }
  if (!activeKey) {
    throw new AppError("internal_error", "当前用户池缺少可用的 JWKS 签名密钥");
  }

  const privateJwk = await decryptJwkPrivateKey(activeKey.privateKey, params.options);
  const cryptoParams = getWebCryptoParams(privateJwk, activeKey.alg);
  const signingKey = await crypto.subtle.importKey(
    "jwk",
    privateJwk,
    cryptoParams.importAlg as never,
    false,
    ["sign"],
  );
  const headerB64 = toBase64UrlBytes(
    textEncoder.encode(
      JSON.stringify({ alg: cryptoParams.alg, typ: WIDGET_JWT_TYP, kid: activeKey.id }),
    ),
  );
  const payloadB64 = toBase64UrlBytes(textEncoder.encode(JSON.stringify(params.payload)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sigBuf = await crypto.subtle.sign(
    cryptoParams.signAlg as never,
    signingKey,
    textEncoder.encode(signingInput),
  );
  return `${signingInput}.${toBase64UrlBytes(new Uint8Array(sigBuf))}`;
}

async function verifyWidgetBearerContext(
  ctx: AnyEndpointCtx,
  options: GovernancePluginOptions,
  requiredScope?: WidgetScope,
): Promise<{ auth: M2mAuthorizedContext; claims: Record<string, unknown>; scopes: WidgetScope[] }> {
  const headers = getRequestHeaders(ctx);
  const authHeader = headers.get("authorization")?.trim() || "";
  if (!authHeader.toLowerCase().startsWith("bearer ")) {
    throw new AppError("unauthorized", "缺少 Widget Bearer 令牌");
  }
  const token = authHeader.slice(7).trim();
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new AppError("unauthorized", "Widget 令牌格式无效");
  }

  let headerObj: { alg?: string; typ?: string; kid?: string };
  let payloadObj: Record<string, unknown>;
  try {
    headerObj = JSON.parse(textDecoder.decode(fromBase64UrlBytes(parts[0]!)));
    payloadObj = JSON.parse(textDecoder.decode(fromBase64UrlBytes(parts[1]!)));
  } catch {
    throw new AppError("unauthorized", "Widget 令牌编码解析失败");
  }

  if (headerObj.typ !== WIDGET_JWT_TYP || payloadObj.aud !== WIDGET_JWT_AUD) {
    throw new AppError("unauthorized", "Widget 令牌 typ 或 aud 无效");
  }

  const tokenPoolId = typeof payloadObj.pool_id === "string" ? payloadObj.pool_id : "";
  const currentPoolId = options.poolContext?.poolId ?? PLATFORM_POOL_ID;
  if (!tokenPoolId || (options.poolContext && tokenPoolId !== currentPoolId)) {
    throw new AppError("pool_mismatch", "Widget 令牌所属用户池与当前入口不匹配");
  }

  const adapter = getAdapter(ctx);
  const poolAdapter = resolveTargetPoolAdapter(options, adapter, tokenPoolId);
  const keyRow = headerObj.kid
    ? await poolAdapter.findOne<JwkTableRow>({
        model: "jwks",
        where: [{ field: "id", value: headerObj.kid }],
      })
    : null;
  if (!keyRow) {
    throw new AppError("unauthorized", "未找到匹配的 JWKS 公钥");
  }

  let verified = false;
  try {
    const publicJwk = JSON.parse(keyRow.publicKey) as JsonWebKey;
    const cryptoParams = getWebCryptoParams(publicJwk, keyRow.alg ?? headerObj.alg);
    const verifyKey = await crypto.subtle.importKey(
      "jwk",
      publicJwk,
      cryptoParams.importAlg as never,
      false,
      ["verify"],
    );
    verified = await crypto.subtle.verify(
      cryptoParams.signAlg as never,
      verifyKey,
      fromBase64UrlBytes(parts[2]!),
      textEncoder.encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    verified = false;
  }
  if (!verified) {
    throw new AppError("unauthorized", "Widget 令牌签名校验失败");
  }

  const expSec = typeof payloadObj.exp === "number" ? payloadObj.exp : 0;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!expSec || nowSec >= expSec) {
    throw new AppError("widget_token_expired", "Widget 访问令牌已过期，请刷新后重试");
  }

  const rawScopes =
    typeof payloadObj.scope === "string"
      ? payloadObj.scope
          .split(/\s+/)
          .map((s) => s.trim())
          .filter((s): s is WidgetScope => WIDGET_SCOPE_SET.has(s))
      : [];
  if (requiredScope && !rawScopes.includes(requiredScope)) {
    throw new AppError("forbidden", `Widget 令牌缺少作用域 "${requiredScope}"`);
  }

  const siteId = typeof payloadObj.site_id === "string" ? payloadObj.site_id : "";
  const bundle = await loadSiteBundle(adapter, siteId, options);
  if ((bundle.site.poolId || PLATFORM_POOL_ID) !== tokenPoolId) {
    throw new AppError("pool_mismatch", "Widget 所属应用与当前池不匹配");
  }

  const auth: M2mAuthorizedContext = {
    adapter,
    poolAdapter,
    site: bundle.site,
    tenant: bundle.tenant,
    pool: bundle.pool,
    client: bundle.client,
    tenantId: bundle.tenant.id,
    poolId: tokenPoolId,
    poolSlug: bundle.pool?.slug ?? options.poolContext?.poolSlug ?? "main",
    subScope: normalizeSubScope(bundle.effectivePolicy.subScope),
    scopes: new Set(rawScopes),
    effectiveCapabilities: resolveEffectivePoolCapabilities({
      platformCapabilities: options.capabilities,
      contextCapabilities: options.poolContext?.capabilities,
      poolCapabilitiesJson: bundle.pool?.capabilitiesJson,
    }),
    actorId: `widget:${String(payloadObj.act_sub || bundle.site.clientId)}`,
    actorRole: "widget",
    ipAddress: getClientIp(headers),
  };

  return { auth, claims: payloadObj, scopes: rawScopes };
}

export function buildWidgetEndpoints(options: GovernancePluginOptions = {}) {
  async function handleWidgetBanToggle(ctx: AnyEndpointCtx, banned: boolean) {
    try {
      const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:users:manage");
      const body = await readJsonBody(ctx);
      const sub = resolveTargetSubInput(ctx, body);
      const fallbackReason = banned ? "widget_ban" : "widget_unban";
      const reason =
        typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : fallbackReason;
      const res = await m2mSetUserBan(auth, options, sub, banned, reason);
      await writeAuditLog(auth.adapter, {
        actorId: auth.actorId,
        actorRole: "widget",
        action: banned ? "widget.users.ban" : "widget.users.unban",
        tenantId: auth.tenantId,
        poolId: auth.poolId,
        siteId: auth.site.id,
        targetType: "user",
        targetId: sub,
        result: "success",
        reason,
        ipAddress: auth.ipAddress,
      });
      return jsonResponse(res);
    } catch (err) {
      return errorResponse(err);
    }
  }

  async function handleWidgetRevokeSessions(ctx: AnyEndpointCtx) {
    try {
      const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:users:manage");
      const body = await readJsonBody(ctx);
      const sub = resolveTargetSubInput(ctx, body);
      return jsonResponse(await m2mRevokeUserSessions(auth, options, sub));
    } catch (err) {
      return errorResponse(err);
    }
  }

  return {
    issueWidgetToken: createAuthEndpoint(
      "/platform/widgets/token",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const auth = await authenticateM2mClient(ctx, options, "widgets:issue");
          const body = await readJsonBody(ctx);
          const actorSub = typeof body.actorSub === "string" ? body.actorSub.trim() : "";
          if (!actorSub) {
            throw new AppError("invalid_request", "签发 Widget 令牌必须提供 actorSub");
          }

          const actorUser = await resolvePoolUserBySub(auth, options, actorSub);
          const access = await resolveActorAccess(auth.adapter, {
            id: actorUser.id,
            email: actorUser.email,
            name: actorUser.name,
            role: actorUser.role ?? "user",
          });
          if (
            !canAccessSite(
              access,
              {
                tenantId: auth.tenantId,
                siteId: auth.site.id,
                clientId: auth.site.clientId,
              },
              "write",
            )
          ) {
            throw new AppError("forbidden", "目标 actorSub 不具备当前站点的管理授权");
          }

          const requestedScopes = Array.isArray(body.scopes)
            ? body.scopes
            : ["widgets:users:read", "widgets:audit:read"];
          const grantedScopes: WidgetScope[] = [];
          for (const raw of requestedScopes) {
            if (typeof raw !== "string" || !WIDGET_SCOPE_SET.has(raw.trim())) {
              throw new AppError("invalid_request", `不支持的 Widget scope: ${String(raw)}`);
            }
            const wScope = raw.trim() as WidgetScope;
            const requiredM2m = WIDGET_TO_M2M_SCOPE[wScope];
            if (!auth.scopes.has(requiredM2m)) {
              throw new AppError(
                "forbidden",
                `站点未被授予 "${requiredM2m}"，无法代签 "${wScope}"`,
              );
            }
            grantedScopes.push(wScope);
          }

          const nowSec = Math.floor(Date.now() / 1000);
          const expSec = nowSec + WIDGET_TTL_SEC;
          const issuer = options.poolContext?.issuer || getBaseUrl(ctx, options);
          const token = await signWidgetJwt({
            poolAdapter: auth.poolAdapter,
            options,
            appSecret: getAppSecret(ctx, options),
            payload: {
              iss: issuer,
              aud: WIDGET_JWT_AUD,
              pool_id: auth.poolId,
              site_id: auth.site.id,
              client_id: auth.site.clientId,
              act_sub: actorSub,
              sub: actorUser.id,
              scope: grantedScopes.join(" "),
              iat: nowSec,
              exp: expSec,
              jti: generateRandomId("wjt", 12),
            },
          });

          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "m2m",
            action: "widgets.token.issue",
            tenantId: auth.tenantId,
            poolId: auth.poolId,
            siteId: auth.site.id,
            targetType: "widget_token",
            targetId: actorSub,
            result: "success",
            snapshot: { scopes: grantedScopes, expiresIn: WIDGET_TTL_SEC },
            ipAddress: auth.ipAddress,
          });

          const response: WidgetTokenResponseDto = {
            token,
            tokenType: "Bearer",
            expiresIn: WIDGET_TTL_SEC,
            expiresAt: new Date(expSec * 1000).toISOString(),
            scopes: grantedScopes,
            poolId: auth.poolId,
            siteId: auth.site.id,
          };
          return jsonResponse(response);
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetGetMe: createAuthEndpoint(
      "/platform/widgets/api/me",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth, claims, scopes } = await verifyWidgetBearerContext(ctx, options);
          return jsonResponse({
            poolId: auth.poolId,
            siteId: auth.site.id,
            clientId: auth.site.clientId,
            actorSub: claims.act_sub,
            scopes,
            expiresAt: new Date(Number(claims.exp) * 1000).toISOString(),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetListUsers: createAuthEndpoint(
      "/platform/widgets/api/users",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:users:read");
          const subQuery = readQueryParam(ctx, "sub");
          if (subQuery) {
            return jsonResponse(await m2mGetUserBySub(auth, options, subQuery));
          }
          const q = readQueryParam(ctx, "q") ?? undefined;
          const limit = Number(readQueryParam(ctx, "limit") ?? "50") || 50;
          return jsonResponse(await m2mListUsers(auth, options, { q, limit }));
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetCreateUser: createAuthEndpoint(
      "/platform/widgets/api/users",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:users:manage");
          const body = await readJsonBody(ctx);
          const { user } = await createPoolUserAccount({
            ctx,
            options,
            adapter: auth.adapter,
            poolAdapter: auth.poolAdapter,
            poolId: auth.poolId,
            email: typeof body.email === "string" ? body.email : "",
            name: typeof body.name === "string" ? body.name : "",
            password: typeof body.password === "string" ? body.password : null,
            emailVerified: Boolean(body.emailVerified),
          });
          const sub = await deriveSubjectForAuthContext(auth, options, user.id);
          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "widget",
            action: "widget.users.create",
            tenantId: auth.tenantId,
            poolId: auth.poolId,
            siteId: auth.site.id,
            targetType: "user",
            targetId: sub,
            result: "success",
            ipAddress: auth.ipAddress,
          });
          return jsonResponse({ user: { sub, email: user.email, name: user.name } }, 201);
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetBanUser: createAuthEndpoint(
      "/platform/widgets/api/users/:sub/ban",
      { method: "POST", metadata: { noStore: true } },
      (ctx) => handleWidgetBanToggle(ctx, true),
    ),

    widgetBanUserByBody: createAuthEndpoint(
      "/platform/widgets/api/users/ban",
      { method: "POST", metadata: { noStore: true } },
      (ctx) => handleWidgetBanToggle(ctx, true),
    ),

    widgetUnbanUser: createAuthEndpoint(
      "/platform/widgets/api/users/:sub/unban",
      { method: "POST", metadata: { noStore: true } },
      (ctx) => handleWidgetBanToggle(ctx, false),
    ),

    widgetUnbanUserByBody: createAuthEndpoint(
      "/platform/widgets/api/users/unban",
      { method: "POST", metadata: { noStore: true } },
      (ctx) => handleWidgetBanToggle(ctx, false),
    ),

    widgetRevokeSessions: createAuthEndpoint(
      "/platform/widgets/api/users/:sub/sessions/revoke",
      { method: "POST", metadata: { noStore: true } },
      handleWidgetRevokeSessions,
    ),

    widgetRevokeSessionsByBody: createAuthEndpoint(
      "/platform/widgets/api/users/sessions/revoke",
      { method: "POST", metadata: { noStore: true } },
      handleWidgetRevokeSessions,
    ),

    widgetWriteClaim: createAuthEndpoint(
      "/platform/widgets/api/claims",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:claims:write");
          return jsonResponse(await m2mWriteSiteClaim(auth, options, await readJsonBody(ctx)));
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetListOrgs: createAuthEndpoint(
      "/platform/widgets/api/organizations",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:orgs:manage");
          return jsonResponse(await m2mManageOrganizations(auth, "list", options));
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetMutateOrgs: createAuthEndpoint(
      "/platform/widgets/api/organizations",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:orgs:manage");
          const body = await readJsonBody(ctx);
          const action =
            body.action === "set_role" || body.action === "add_member" ? body.action : "create";
          return jsonResponse(
            await m2mManageOrganizations(auth, action, options, body),
            action === "create" ? 201 : 200,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetListAuditLogs: createAuthEndpoint(
      "/platform/widgets/api/audit-logs",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:audit:read");
          const limit = Number(readQueryParam(ctx, "limit") ?? "50") || 50;
          return jsonResponse(await m2mListAuditLogs(auth, limit));
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetListSsoBindings: createAuthEndpoint(
      "/platform/widgets/api/sso",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:sso:manage");
          if (auth.effectiveCapabilities.sso === false) {
            throw new AppError("capability_disabled", "当前用户池未启用企业 SSO 能力");
          }
          const rows = await auth.adapter.findMany<{
            id: string;
            poolId?: string | null;
            providerId: string;
            organizationId?: string | null;
            enabled: boolean | number;
          }>({
            model: "cidSsoTenantBinding",
            where: [{ field: "tenantId", value: auth.tenantId }],
            limit: 100,
          });
          return jsonResponse({
            items: rows.filter((r) => !r.poolId || r.poolId === auth.poolId),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    widgetBindSso: createAuthEndpoint(
      "/platform/widgets/api/sso",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { auth } = await verifyWidgetBearerContext(ctx, options, "widgets:sso:manage");
          if (auth.effectiveCapabilities.sso === false) {
            throw new AppError("capability_disabled", "当前用户池未启用企业 SSO 能力");
          }
          const body = await readJsonBody(ctx);
          const providerId = typeof body.providerId === "string" ? body.providerId.trim() : "";
          if (!providerId) throw new AppError("invalid_request", "必须提供 providerId");
          const enabled = body.enabled !== false;
          const organizationId =
            typeof body.organizationId === "string" && body.organizationId.trim()
              ? body.organizationId.trim()
              : null;

          const existing = await auth.adapter.findOne<{ id: string; tenantId: string }>({
            model: "cidSsoTenantBinding",
            where: [{ field: "providerId", value: providerId }],
          });
          if (existing && existing.tenantId !== auth.tenantId) {
            throw new AppError("forbidden", "该 SSO providerId 已归属其他租户");
          }
          if (existing) {
            await auth.adapter.update({
              model: "cidSsoTenantBinding",
              where: [{ field: "id", value: existing.id }],
              update: { poolId: auth.poolId, organizationId, enabled },
            });
          } else {
            await auth.adapter.create({
              model: "cidSsoTenantBinding",
              data: {
                tenantId: auth.tenantId,
                poolId: auth.poolId,
                providerId,
                organizationId,
                enabled,
                createdBy: auth.actorId,
                createdAt: new Date(),
              },
            });
          }
          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "widget",
            action: "widget.sso.bind",
            tenantId: auth.tenantId,
            poolId: auth.poolId,
            siteId: auth.site.id,
            targetType: "sso_binding",
            targetId: providerId,
            result: "success",
            ipAddress: auth.ipAddress,
          });
          return jsonResponse({ ok: true, providerId, poolId: auth.poolId, enabled });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

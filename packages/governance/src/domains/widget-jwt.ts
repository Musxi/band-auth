/**
 * Embeddable Admin Widget JWT 签发与验签、跨源白名单与 M2M 授权复核模块（从 widgets.ts 拆分）。
 */
import {
  AppError,
  PLATFORM_POOL_ID,
  WIDGET_SCOPES,
  normalizeSubScope,
  type M2mScope,
  type WidgetScope,
} from "@idp/contracts";
import { resolveEffectivePoolCapabilities } from "../policy.ts";
import {
  getClientIp,
  safeParseJsonArray,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import type { M2mAuthorizedContext } from "./m2m-auth.ts";
import {
  getAdapter,
  getRequestHeaders,
  loadSiteBundle,
  resolveTargetPoolAdapter,
  type AnyEndpointCtx,
} from "./shared.ts";

export const WIDGET_JWT_TYP = "band-auth-widget+jwt";
export const WIDGET_JWT_AUD = "band-auth:widgets";
export const WIDGET_TTL_SEC = 900;
export const WIDGET_SCOPE_SET = new Set<string>(WIDGET_SCOPES);

export const WIDGET_TO_M2M_SCOPE: Record<WidgetScope, M2mScope> = {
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

export async function signWidgetJwt(params: {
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
  let activeKey = keys.find((k) => !k.expiresAt || new Date(k.expiresAt).getTime() > nowMs);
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

export async function verifyWidgetBearerContext(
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
  if (bundle.client.disabled || bundle.site.status !== "active" || bundle.site.deletedAt) {
    throw new AppError("unauthorized", "Widget 所属应用已停用或已删除");
  }

  const reqOriginHeader = headers.get("origin")?.trim();
  if (reqOriginHeader) {
    let normalizedReqOrigin = "";
    try {
      normalizedReqOrigin = new URL(reqOriginHeader).origin;
    } catch {
      throw new AppError("invalid_origin", "Widget 请求 Origin 头格式非法");
    }
    const requestOrigin = (() => {
      try {
        return ctx.request?.url ? new URL(ctx.request.url).origin : "";
      } catch {
        return "";
      }
    })();
    const poolOrigin = (() => {
      try {
        return options.poolContext?.baseURL ? new URL(options.poolContext.baseURL).origin : "";
      } catch {
        return "";
      }
    })();
    const isSameOrigin =
      Boolean(normalizedReqOrigin) &&
      (normalizedReqOrigin === requestOrigin || normalizedReqOrigin === poolOrigin);
    if (!isSameOrigin) {
      const allowedCors = safeParseJsonArray(bundle.site.allowedCorsOriginsJson);
      if (!allowedCors.includes(normalizedReqOrigin)) {
        throw new AppError("invalid_origin", "跨源 Widget 请求 Origin 未在签发站点白名单内");
      }
    }
  }

  const siteM2mScopes = new Set(safeParseJsonArray(bundle.site.m2mScopesJson));
  const activeWidgetScopes = rawScopes.filter((s) => siteM2mScopes.has(WIDGET_TO_M2M_SCOPE[s]));
  if (requiredScope && !activeWidgetScopes.includes(requiredScope)) {
    throw new AppError(
      "forbidden",
      `签发站点已收回 "${WIDGET_TO_M2M_SCOPE[requiredScope]}"，Widget 作用域 "${requiredScope}" 已失效`,
    );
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
    scopes: new Set(activeWidgetScopes),
    effectiveCapabilities: resolveEffectivePoolCapabilities({
      platformCapabilities: options.capabilities,
      contextCapabilities: options.poolContext?.capabilities,
      poolCapabilitiesJson: bundle.pool?.capabilitiesJson,
    }),
    actorId: `widget:${String(payloadObj.act_sub || bundle.site.clientId)}`,
    actorRole: "widget",
    ipAddress: getClientIp(headers),
  };

  return { auth, claims: payloadObj, scopes: activeWidgetScopes };
}

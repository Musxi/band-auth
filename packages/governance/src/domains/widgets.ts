/**
 * Embeddable Admin Widget 短期令牌签发与隔离 API 域（ADR-005 / M2）：
 * - POST /platform/widgets/token（M2M Basic Auth + widgets:issue，使用当前池 JWKS 私钥签发 15 分钟 JWT）
 * - /platform/widgets/api/*（校验 Bearer JWT 签名、typ/aud/pool_id/exp/scope；过期严返 401 widget_token_expired）
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import {
  AppError,
  type WidgetScope,
  type WidgetTokenResponseDto,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { generateRandomId } from "../crypto.ts";
import {
  canAccessSite,
  canAccessTenant,
  resolveActorAccess,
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
} from "./m2m-auth.ts";
import {
  errorResponse,
  getAppSecret,
  getBaseUrl,
  jsonResponse,
  readJsonBody,
  readQueryParam,
  type AnyEndpointCtx,
} from "./shared.ts";
import {
  WIDGET_JWT_AUD,
  WIDGET_SCOPE_SET,
  WIDGET_TTL_SEC,
  WIDGET_TO_M2M_SCOPE,
  signWidgetJwt,
  verifyWidgetBearerContext,
} from "./widget-jwt.ts";

const POOL_WIDE_WIDGET_SCOPES = new Set<WidgetScope>([
  "widgets:users:manage",
  "widgets:orgs:manage",
  "widgets:sso:manage",
  "widgets:audit:read",
]);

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
      const res = await m2mRevokeUserSessions(auth, options, sub);
      await writeAuditLog(auth.adapter, {
        actorId: auth.actorId,
        actorRole: "widget",
        action: "widget.users.sessions_revoke",
        tenantId: auth.tenantId,
        poolId: auth.poolId,
        siteId: auth.site.id,
        targetType: "user",
        targetId: sub,
        result: "success",
        snapshot: { revokedCount: res.revokedCount },
        ipAddress: auth.ipAddress,
      });
      return jsonResponse(res);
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
            if (!grantedScopes.includes(wScope)) {
              grantedScopes.push(wScope);
            }
          }
          if (grantedScopes.length === 0) {
            throw new AppError("invalid_request", "签发 Widget 令牌至少需要包含一个有效 scope");
          }
          if (
            grantedScopes.some((s) => POOL_WIDE_WIDGET_SCOPES.has(s)) &&
            !canAccessTenant(access, auth.tenantId, "manage")
          ) {
            throw new AppError(
              "forbidden",
              "申请池级管理 Widget scope 需要具备目标租户的管理权限（禁止单站管理员越权）",
            );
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
              sub: actorSub,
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
          const res = await m2mWriteSiteClaim(auth, options, await readJsonBody(ctx));
          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "widget",
            action: "widget.claims.write",
            tenantId: auth.tenantId,
            poolId: auth.poolId,
            siteId: auth.site.id,
            targetType: "site_claim",
            targetId: res.claimName,
            result: "success",
            ipAddress: auth.ipAddress,
          });
          return jsonResponse(res);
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
            body.action === "set_role" || body.action === "add_member"
              ? body.action
              : body.action === "create" || body.action === undefined
                ? "create"
                : (() => {
                    throw new AppError("invalid_request", "不支持的组织操作 action");
                  })();
          const res = await m2mManageOrganizations(auth, action, options, body);
          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "widget",
            action: `widget.orgs.${action}`,
            tenantId: auth.tenantId,
            poolId: auth.poolId,
            siteId: auth.site.id,
            targetType: "organization",
            result: "success",
            ipAddress: auth.ipAddress,
          });
          return jsonResponse(res, action === "create" ? 201 : 200);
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
            items: rows.filter((r) => r.poolId === auth.poolId),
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

          const bindings = await auth.adapter.findMany<{
            id: string;
            tenantId: string;
            poolId?: string | null;
          }>({
            model: "cidSsoTenantBinding",
            where: [{ field: "providerId", value: providerId }],
            limit: 50,
          });
          const samePool = bindings.find((b) => b.poolId === auth.poolId);
          if (samePool && samePool.tenantId !== auth.tenantId) {
            throw new AppError("forbidden", "该 SSO providerId 已归属其他租户");
          }
          if (!samePool) {
            if (bindings.some((b) => b.tenantId === auth.tenantId && !b.poolId)) {
              throw new AppError("forbidden", "租户级 SSO 绑定禁止通过单池 Widget 修改");
            }
            if (bindings.some((b) => b.tenantId === auth.tenantId && b.poolId && b.poolId !== auth.poolId)) {
              throw new AppError("pool_mismatch", "该 SSO providerId 归属同租户其他用户池");
            }
            if (bindings.some((b) => b.tenantId !== auth.tenantId && (!b.poolId || b.poolId === auth.poolId))) {
              throw new AppError("forbidden", "该 SSO providerId 已归属其他租户");
            }
          }
          if (samePool) {
            await auth.adapter.update({
              model: "cidSsoTenantBinding",
              where: [{ field: "id", value: samePool.id }],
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

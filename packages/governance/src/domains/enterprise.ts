/**
 * 企业级扩展治理领域端点：受控冒充、SSO 租户级授权边界、SCIM 2.0 租户同步连接与令牌治理。
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
generateHighEntropySecret,
generateRandomId,
sha256Base64Url,
} from "../crypto.ts";
import {
assertAdminWriteSecurity,
canAccessTenant,
getClientIp,
resolveActorAccess,
resolveAuthenticatedSession,
safeParseJsonArray,
toEpochMs,
toIsoString,
validateWriteOrigin,
type AuthenticatedContext,
type GenericAdapter,
type GovernancePluginOptions,
} from "../security.ts";
import {
errorResponse,
getRequestHeaders as getHeaders,
jsonResponse,
readJsonBody,
readParam,
type AnyEndpointCtx as AnyCtx,
} from "./shared.ts";

const p5JsonResponse = (body: unknown, status = 200, extraHeaders?: Headers) =>
  jsonResponse(body, status, extraHeaders ?? true);
const p5ErrorResponse = (err: unknown) => errorResponse(err, "平台治理扩展接口内部错误");

async function requireAdminSession(ctx: AnyCtx): Promise<AuthenticatedContext> {
  const authCtx = await resolveAuthenticatedSession(ctx);
  if (!authCtx) {
    throw new AppError("unauthorized", "请先登录后再访问管理接口");
  }
  return authCtx;
}

const VALID_SCIM_SCOPES = new Set([
  "scim.users.read",
  "scim.users.write",
  "scim.groups.read",
  "scim.groups.write",
]);

export function buildEnterpriseEndpoints(options: GovernancePluginOptions) {
  const getSecret = (ctx: AnyCtx) => options.appSecret || String(ctx.context.secret || "");

  return {
    /**
     * 受控冒充终端用户（TC-P5-01/02）：
     * 仅限 super_admin + 5 分钟 2FA step-up + 原因 + 禁止冒充平台管理员/自己/封禁/注销中账号
     */
    platformAdminImpersonate: createAuthEndpoint(
      "/platform/admin/impersonate",
      { method: "POST" },
      async (ctx) => {
        try {
          if (!options.capabilities?.adminImpersonation) {
            throw new AppError("forbidden", "当前环境未开启受控冒充能力（adminImpersonation）");
          }

          const adapter = ctx.context.adapter as unknown as GenericAdapter;
          const headers = getHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", `跨源写请求已拒绝：${originCheck.reason}`);
          }

          const authCtx = await requireAdminSession(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin || actor.platformRole !== "super_admin") {
            await writeAuditLog(adapter, {
              actorId: authCtx.user.id,
              actorRole: actor.platformRole ?? "user",
              action: "admin.impersonate_denied",
              targetType: "user",
              result: "denied",
              reason: "super_admin_required",
              ipAddress: getClientIp(headers),
            }).catch(() => {});
            throw new AppError("forbidden", "仅超级管理员可执行受控冒充操作");
          }

          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const targetUserId = typeof body.targetUserId === "string" ? body.targetUserId.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode.trim() : undefined;

          if (!targetUserId) {
            throw new AppError("invalid_request", "请指定目标用户 targetUserId");
          }
          if (!reason || reason.length < 2) {
            throw new AppError("invalid_request", "请填写合法的冒充原因（reason）");
          }

          await assertAdminWriteSecurity({
            adapter,
            authCtx,
            options,
            requireStepUp: true,
            totpCode,
            appSecret: getSecret(ctx),
          });

          if (targetUserId === authCtx.user.id) {
            throw new AppError("invalid_request", "禁止冒充当前管理员本人");
          }

          const targetUser = await adapter.findOne<{
            id: string;
            email: string;
            name: string;
            role?: string | null;
            banned?: boolean | number | null;
            deletedAt?: string | Date | null;
            deletionScheduledFor?: string | Date | null;
          }>({
            model: "user",
            where: [{ field: "id", value: targetUserId }],
          });
          if (!targetUser || targetUser.deletedAt) {
            throw new AppError("not_found", "目标用户不存在或已注销");
          }

          const targetAccess = await resolveActorAccess(adapter, {
            id: targetUser.id,
            email: targetUser.email,
            name: targetUser.name,
            role: targetUser.role ?? null,
          });
          if (targetAccess.isPlatformAdmin) {
            await writeAuditLog(adapter, {
              actorId: authCtx.user.id,
              actorRole: actor.platformRole ?? "super_admin",
              action: "admin.impersonate_denied",
              targetType: "user",
              targetId: targetUser.id,
              result: "denied",
              reason: "cannot_impersonate_platform_admin",
              ipAddress: getClientIp(headers),
            }).catch(() => {});
            throw new AppError("forbidden", "安全红线：禁止冒充其他平台管理员账号");
          }

          if (targetUser.banned || targetUser.deletionScheduledFor) {
            throw new AppError("forbidden", "目标用户处于封禁或注销冷静期状态，禁止冒充");
          }

          const now = new Date();
          const expiresAt = new Date(now.getTime() + 60 * 60 * 1000);
          const sessionToken = generateHighEntropySecret("imp", 32);

          const createdSession = await adapter.create<{ id?: string }>({
            model: "session",
            data: {
              token: sessionToken,
              userId: targetUser.id,
              expiresAt,
              createdAt: now,
              updatedAt: now,
              impersonatedBy: authCtx.user.id,
              ipAddress: getClientIp(headers) ?? undefined,
              userAgent: headers.get("user-agent") ?? undefined,
            },
          });
          const sessionId = createdSession?.id ?? `imp_sess_${sessionToken.slice(0, 12)}`;

          const adminCookieProp = ctx.context.createAuthCookie("admin_session");
          const sessionCookieAttrs = ctx.context.authCookies.sessionToken.attributes;
          await ctx.setSignedCookie(
            adminCookieProp.name,
            `${authCtx.session.token}:`,
            ctx.context.secret,
            sessionCookieAttrs,
          );
          await ctx.setSignedCookie(
            ctx.context.authCookies.sessionToken.name,
            sessionToken,
            ctx.context.secret,
            { ...sessionCookieAttrs, maxAge: 3600 },
          );

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: actor.platformRole ?? "super_admin",
            action: "admin.impersonate_started",
            targetType: "user",
            targetId: targetUser.id,
            result: "success",
            reason,
            snapshot: {
              impersonatedSessionId: sessionId,
              targetEmail: targetUser.email,
              expiresAt: expiresAt.toISOString(),
            },
            ipAddress: getClientIp(headers),
          });

          return p5JsonResponse(
            {
              ok: true,
              impersonating: {
                sessionId,
                impersonatedBy: authCtx.user.id,
                targetUser: {
                  id: targetUser.id,
                  email: targetUser.email,
                  name: targetUser.name,
                },
                expiresAt: expiresAt.toISOString(),
              },
            },
            200,
            (ctx.context as { responseHeaders?: Headers }).responseHeaders,
          );
        } catch (err) {
          return p5ErrorResponse(err);
        }
      },
    ),

    /**
     * 退出受控冒充并恢复原管理员会话（TC-P5-02）
     */
    platformAdminStopImpersonating: createAuthEndpoint(
      "/platform/admin/stop-impersonating",
      { method: "POST" },
      async (ctx) => {
        try {
          if (!options.capabilities?.adminImpersonation) {
            throw new AppError("forbidden", "当前环境未开启受控冒充能力");
          }

          const adapter = ctx.context.adapter as unknown as GenericAdapter;
          const headers = getHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", `跨源写请求已拒绝：${originCheck.reason}`);
          }

          const authCtx = await requireAdminSession(ctx);
          const sessionRow = await adapter.findOne<{
            id: string;
            token: string;
            impersonatedBy?: string | null;
          }>({
            model: "session",
            where: [{ field: "id", value: authCtx.session.id }],
          });

          if (!sessionRow?.impersonatedBy) {
            throw new AppError("invalid_request", "当前会话并非受控冒充会话");
          }

          await adapter.delete({
            model: "session",
            where: [{ field: "id", value: sessionRow.id }],
          });

          const adminCookieProp = ctx.context.createAuthCookie("admin_session");
          const restoreRaw = await ctx.getSignedCookie(
            adminCookieProp.name,
            ctx.context.secret,
          );
          const sessionCookieAttrs = ctx.context.authCookies.sessionToken.attributes;

          let restoredAdminSession = false;
          if (typeof restoreRaw === "string" && restoreRaw) {
            const [adminToken] = restoreRaw.split(":");
            if (adminToken) {
              const foundAdminSess = await ctx.context.internalAdapter.findSession(adminToken);
              if (foundAdminSess && foundAdminSess.user.id === sessionRow.impersonatedBy) {
                await ctx.setSignedCookie(
                  ctx.context.authCookies.sessionToken.name,
                  adminToken,
                  ctx.context.secret,
                  sessionCookieAttrs,
                );
                restoredAdminSession = true;
              }
            }
          }

          await ctx.setSignedCookie(adminCookieProp.name, "", ctx.context.secret, {
            ...sessionCookieAttrs,
            maxAge: 0,
          });
          if (!restoredAdminSession) {
            await ctx.setSignedCookie(
              ctx.context.authCookies.sessionToken.name,
              "",
              ctx.context.secret,
              { ...sessionCookieAttrs, maxAge: 0 },
            );
          }

          await writeAuditLog(adapter, {
            actorId: sessionRow.impersonatedBy,
            actorRole: "super_admin",
            action: "admin.impersonate_stopped",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: {
              impersonatedSessionId: sessionRow.id,
              restoredAdminSession,
            },
            ipAddress: getClientIp(headers),
          });

          return p5JsonResponse(
            { ok: true, restoredAdminSession },
            200,
            (ctx.context as { responseHeaders?: Headers }).responseHeaders,
          );
        } catch (err) {
          return p5ErrorResponse(err);
        }
      },
    ),

    /**
     * 查看租户 SSO 授权绑定目录（TC-P5-05）
     */
    platformTenantSsoList: createAuthEndpoint(
      "/platform/tenants/:tenantId/sso",
      { method: "GET" },
      async (ctx) => {
        try {
          const authCtx = await requireAdminSession(ctx);
          const adapter = ctx.context.adapter as unknown as GenericAdapter;
          const actor = await resolveActorAccess(adapter, authCtx.user);
          const tenantId = readParam(ctx, "tenantId");

          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("tenant_mismatch", "无权查看该租户的企业 SSO 配置");
          }

          const rows = await adapter.findMany<{
            id: string;
            tenantId: string;
            providerId: string;
            organizationId?: string | null;
            enabled: boolean | number;
            createdBy: string;
            createdAt: string | Date;
          }>({
            model: "cidSsoTenantBinding",
            where: [{ field: "tenantId", value: tenantId }],
            limit: 100,
          });

          return p5JsonResponse({
            tenantId,
            items: rows.map((r) => ({
              id: r.id,
              tenantId: r.tenantId,
              providerId: r.providerId,
              organizationId: r.organizationId ?? null,
              enabled: Boolean(r.enabled),
              createdBy: r.createdBy,
              createdAt: toIsoString(r.createdAt),
            })),
          });
        } catch (err) {
          return p5ErrorResponse(err);
        }
      },
    ),

    /**
     * 绑定或更新租户级 SSO Provider 授权（TC-P5-05）
     */
    platformTenantSsoBind: createAuthEndpoint(
      "/platform/tenants/:tenantId/sso",
      { method: "POST" },
      async (ctx) => {
        try {
          const adapter = ctx.context.adapter as unknown as GenericAdapter;
          const headers = getHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", `跨源写请求已拒绝：${originCheck.reason}`);
          }

          const authCtx = await requireAdminSession(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          const tenantId = readParam(ctx, "tenantId");

          if (actor.isReadOnly || !canAccessTenant(actor, tenantId, "manage")) {
            throw new AppError("tenant_mismatch", "无权变更该租户的企业 SSO 绑定");
          }

          await assertAdminWriteSecurity({
            adapter,
            authCtx,
            options,
            requireStepUp: false,
            appSecret: getSecret(ctx),
          });

          const tenant = await adapter.findOne<{ id: string }>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) {
            throw new AppError("not_found", "目标租户不存在");
          }

          const body = await readJsonBody(ctx);
          const providerId = typeof body.providerId === "string" ? body.providerId.trim() : "";
          const requestedPoolId =
            typeof body.poolId === "string" && body.poolId.trim() ? body.poolId.trim() : null;
          const organizationId =
            typeof body.organizationId === "string" && body.organizationId.trim()
              ? body.organizationId.trim()
              : null;
          const enabled = typeof body.enabled === "boolean" ? body.enabled : true;

          if (!providerId) {
            throw new AppError("invalid_request", "缺少 providerId");
          }

          const bindings = await adapter.findMany<{
            id: string;
            tenantId: string;
            poolId?: string | null;
            providerId: string;
          }>({
            model: "cidSsoTenantBinding",
            where: [{ field: "providerId", value: providerId }],
            limit: 50,
          });
          const existing = bindings.find((b) =>
            requestedPoolId ? b.poolId === requestedPoolId : !b.poolId,
          );

          if (existing && existing.tenantId !== tenantId) {
            throw new AppError(
              "conflict",
              "该 SSO Provider 已绑定至其他租户，禁止跨租户重复绑定",
            );
          }

          const now = new Date();
          let recordId = existing?.id ?? "";
          if (existing) {
            await adapter.update({
              model: "cidSsoTenantBinding",
              where: [{ field: "id", value: existing.id }],
              update: { organizationId, enabled },
            });
          } else {
            const created = await adapter.create<{ id?: string }>({
              model: "cidSsoTenantBinding",
              data: {
                tenantId,
                ...(requestedPoolId ? { poolId: requestedPoolId } : {}),
                providerId,
                organizationId,
                enabled,
                createdBy: authCtx.user.id,
                createdAt: now,
              },
            });
            recordId = created?.id ?? `sso_bind_${providerId}`;
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: actor.platformRole ?? "tenant_admin",
            action: "tenant.sso.bind",
            tenantId,
            targetType: "sso_provider",
            targetId: providerId,
            result: "success",
            snapshot: { organizationId, enabled },
            ipAddress: getClientIp(headers),
          });

          return p5JsonResponse({
            ok: true,
            binding: {
              id: recordId,
              tenantId,
              providerId,
              organizationId,
              enabled,
            },
          });
        } catch (err) {
          return p5ErrorResponse(err);
        }
      },
    ),

    /**
     * 查看租户级 SCIM 连接与令牌元信息（TC-P5-06）
     */
    platformTenantScimList: createAuthEndpoint(
      "/platform/tenants/:tenantId/scim/connections",
      { method: "GET" },
      async (ctx) => {
        try {
          const authCtx = await requireAdminSession(ctx);
          const adapter = ctx.context.adapter as unknown as GenericAdapter;
          const actor = await resolveActorAccess(adapter, authCtx.user);
          const tenantId = readParam(ctx, "tenantId");

          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("tenant_mismatch", "无权查看该租户的 SCIM 同步连接");
          }

          const rows = await adapter.findMany<{
            id: string;
            tenantId: string;
            connectionId: string;
            tokenPrefix: string;
            scopesJson: string;
            enabled: boolean | number;
            createdBy: string;
            createdAt: string | Date;
            revokedAt?: string | Date | null;
          }>({
            model: "cidScimTenantToken",
            where: [{ field: "tenantId", value: tenantId }],
            limit: 100,
          });

          return p5JsonResponse({
            tenantId,
            items: rows.map((r) => ({
              id: r.id,
              tenantId: r.tenantId,
              connectionId: r.connectionId,
              tokenPrefix: r.tokenPrefix,
              scopes: safeParseJsonArray(r.scopesJson),
              enabled: Boolean(r.enabled),
              createdBy: r.createdBy,
              createdAt: toIsoString(r.createdAt),
              revokedAt: r.revokedAt ? toIsoString(r.revokedAt) : null,
            })),
          });
        } catch (err) {
          return p5ErrorResponse(err);
        }
      },
    ),

    /**
     * 为租户签发专属 SCIM 2.0 Bearer 连接与一次性明文令牌（TC-P5-06）
     */
    platformTenantScimCreate: createAuthEndpoint(
      "/platform/tenants/:tenantId/scim/connections",
      { method: "POST" },
      async (ctx) => {
        try {
          const adapter = ctx.context.adapter as unknown as GenericAdapter;
          const headers = getHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", `跨源写请求已拒绝：${originCheck.reason}`);
          }

          const authCtx = await requireAdminSession(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          const tenantId = readParam(ctx, "tenantId");

          if (actor.isReadOnly || !canAccessTenant(actor, tenantId, "manage")) {
            throw new AppError("tenant_mismatch", "无权创建该租户的 SCIM 同步连接");
          }

          await assertAdminWriteSecurity({
            adapter,
            authCtx,
            options,
            requireStepUp: false,
            appSecret: getSecret(ctx),
          });

          const tenant = await adapter.findOne<{ id: string }>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) {
            throw new AppError("not_found", "目标租户不存在");
          }

          const body = await readJsonBody(ctx);
          const requestedConnId =
            typeof body.connectionId === "string" && body.connectionId.trim()
              ? body.connectionId.trim()
              : generateRandomId("scim_conn");
          const rawScopes = Array.isArray(body.scopes)
            ? body.scopes.filter((s): s is string => typeof s === "string" && VALID_SCIM_SCOPES.has(s))
            : [];
          const scopes =
            rawScopes.length > 0
              ? rawScopes
              : ["scim.users.read", "scim.users.write", "scim.groups.read", "scim.groups.write"];

          const plainToken = generateHighEntropySecret("scim", 24);
          const tokenHash = await sha256Base64Url(plainToken);
          const tokenPrefix = plainToken.slice(0, 14);
          const now = new Date();

          const createdToken = await adapter.create<{ id?: string }>({
            model: "cidScimTenantToken",
            data: {
              tenantId,
              connectionId: requestedConnId,
              tokenHash,
              tokenPrefix,
              scopesJson: JSON.stringify(scopes),
              enabled: true,
              createdBy: authCtx.user.id,
              createdAt: now,
            },
          });
          const id = createdToken?.id ?? `scim_tok_${tokenPrefix}`;

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: actor.platformRole ?? "tenant_admin",
            action: "tenant.scim.token_issued",
            tenantId,
            targetType: "scim_connection",
            targetId: requestedConnId,
            result: "success",
            snapshot: { tokenPrefix, scopes },
            ipAddress: getClientIp(headers),
          });

          return p5JsonResponse(
            {
              ok: true,
              connection: {
                id,
                tenantId,
                connectionId: requestedConnId,
                provisioningDomainId: tenantId,
                tokenPrefix,
                scopes,
              },
              bearerToken: plainToken,
            },
            201,
          );
        } catch (err) {
          return p5ErrorResponse(err);
        }
      },
    ),

    /**
     * 吊销租户 SCIM 连接令牌（TC-P5-06）
     */
    platformTenantScimRevoke: createAuthEndpoint(
      "/platform/tenants/:tenantId/scim/connections/:connectionId",
      { method: "DELETE" },
      async (ctx) => {
        try {
          const adapter = ctx.context.adapter as unknown as GenericAdapter;
          const headers = getHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", `跨源写请求已拒绝：${originCheck.reason}`);
          }

          const authCtx = await requireAdminSession(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          const tenantId = readParam(ctx, "tenantId");
          const connectionId = readParam(ctx, "connectionId");

          if (actor.isReadOnly || !canAccessTenant(actor, tenantId, "manage")) {
            throw new AppError("tenant_mismatch", "无权吊销该租户的 SCIM 同步连接");
          }

          await assertAdminWriteSecurity({
            adapter,
            authCtx,
            options,
            requireStepUp: false,
            appSecret: getSecret(ctx),
          });

          const existing = await adapter.findMany<{
            id: string;
            tenantId: string;
            connectionId: string;
          }>({
            model: "cidScimTenantToken",
            where: [
              { field: "tenantId", value: tenantId },
              { field: "connectionId", value: connectionId },
            ],
            limit: 50,
          });
          if (existing.length === 0) {
            throw new AppError("not_found", "未找到对应的 SCIM 同步连接");
          }

          const now = new Date();
          for (const row of existing) {
            if (toEpochMs(row.id) >= 0) {
              await adapter.update({
                model: "cidScimTenantToken",
                where: [{ field: "id", value: row.id }],
                update: { enabled: false, revokedAt: now },
              });
            }
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: actor.platformRole ?? "tenant_admin",
            action: "tenant.scim.token_revoked",
            tenantId,
            targetType: "scim_connection",
            targetId: connectionId,
            result: "success",
            ipAddress: getClientIp(headers),
          });

          return p5JsonResponse({ ok: true, connectionId, revoked: existing.length });
        } catch (err) {
          return p5ErrorResponse(err);
        }
      },
    ),
  };
}


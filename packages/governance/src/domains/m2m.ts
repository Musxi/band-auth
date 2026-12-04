/**
 * M2M 机对机服务端治理 API（ADR-005 / M2）：
 * 全部端点均要求 Basic Auth（client_id + client_secret）、匹配当前 poolContext、对应 M2M scope 授权与全量审计（actorRole: "m2m"）。
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import type { GovernancePluginOptions } from "../security.ts";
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
  resolveTargetSubInput,
} from "./m2m-auth.ts";
import {
  errorResponse,
  jsonResponse,
  readJsonBody,
  readParam,
  readQueryParam,
  type AnyEndpointCtx,
} from "./shared.ts";

export function buildM2mEndpoints(options: GovernancePluginOptions = {}) {
  async function handleM2mBanToggle(ctx: AnyEndpointCtx, banned: boolean) {
    try {
      const auth = await authenticateM2mClient(ctx, options, "users:manage");
      const body = await readJsonBody(ctx);
      const sub = resolveTargetSubInput(ctx, body);
      const fallbackReason = banned ? "m2m_ban" : "m2m_unban";
      const reason =
        typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : fallbackReason;
      const res = await m2mSetUserBan(auth, options, sub, banned, reason);
      await writeAuditLog(auth.adapter, {
        actorId: auth.actorId,
        actorRole: "m2m",
        action: banned ? "m2m.users.ban" : "m2m.users.unban",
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

  async function handleM2mRevokeSessions(ctx: AnyEndpointCtx) {
    try {
      const auth = await authenticateM2mClient(ctx, options, "users:manage");
      const body = await readJsonBody(ctx);
      const sub = resolveTargetSubInput(ctx, body);
      const res = await m2mRevokeUserSessions(auth, options, sub);
      await writeAuditLog(auth.adapter, {
        actorId: auth.actorId,
        actorRole: "m2m",
        action: "m2m.users.sessions_revoke",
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
    m2mListUsers: createAuthEndpoint(
      "/platform/m2m/users",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const auth = await authenticateM2mClient(ctx, options, "users:read");
          const subQuery = readQueryParam(ctx, "sub");
          if (subQuery) {
            const single = await m2mGetUserBySub(auth, options, subQuery);
            await writeAuditLog(auth.adapter, {
              actorId: auth.actorId,
              actorRole: "m2m",
              action: "m2m.users.get",
              tenantId: auth.tenantId,
              poolId: auth.poolId,
              siteId: auth.site.id,
              targetType: "user",
              targetId: subQuery,
              result: "success",
              ipAddress: auth.ipAddress,
            });
            return jsonResponse(single);
          }
          const q = readQueryParam(ctx, "q") ?? undefined;
          const limit = Number(readQueryParam(ctx, "limit") ?? "50") || 50;
          const res = await m2mListUsers(auth, options, { q, limit });
          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "m2m",
            action: "m2m.users.list",
            tenantId: auth.tenantId,
            poolId: auth.poolId,
            siteId: auth.site.id,
            targetType: "user_pool",
            targetId: auth.poolId,
            result: "success",
            snapshot: { count: res.users.length },
            ipAddress: auth.ipAddress,
          });
          return jsonResponse(res);
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    m2mGetUser: createAuthEndpoint(
      "/platform/m2m/users/:sub",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const auth = await authenticateM2mClient(ctx, options, "users:read");
          const sub = readParam(ctx, "sub");
          const res = await m2mGetUserBySub(auth, options, sub);
          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "m2m",
            action: "m2m.users.get",
            tenantId: auth.tenantId,
            poolId: auth.poolId,
            siteId: auth.site.id,
            targetType: "user",
            targetId: sub,
            result: "success",
            ipAddress: auth.ipAddress,
          });
          return jsonResponse(res);
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    m2mCreateUser: createAuthEndpoint(
      "/platform/m2m/users",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const auth = await authenticateM2mClient(ctx, options, "users:manage");
          const body = await readJsonBody(ctx);
          const email = typeof body.email === "string" ? body.email : "";
          const name = typeof body.name === "string" ? body.name : "";
          const password = typeof body.password === "string" ? body.password : null;

          const { user } = await createPoolUserAccount({
            ctx,
            options,
            adapter: auth.adapter,
            poolAdapter: auth.poolAdapter,
            poolId: auth.poolId,
            email,
            name,
            password,
            emailVerified: Boolean(body.emailVerified),
          });
          const sub = await deriveSubjectForAuthContext(auth, options, user.id);

          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "m2m",
            action: "m2m.users.create",
            tenantId: auth.tenantId,
            poolId: auth.poolId,
            siteId: auth.site.id,
            targetType: "user",
            targetId: sub,
            result: "success",
            ipAddress: auth.ipAddress,
          });
          return jsonResponse(
            {
              user: {
                sub,
                email: user.email,
                name: user.name,
                emailVerified: Boolean(user.emailVerified),
              },
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    m2mBanUser: createAuthEndpoint(
      "/platform/m2m/users/:sub/ban",
      { method: "POST", metadata: { noStore: true } },
      (ctx) => handleM2mBanToggle(ctx, true),
    ),

    m2mBanUserByBody: createAuthEndpoint(
      "/platform/m2m/users/ban",
      { method: "POST", metadata: { noStore: true } },
      (ctx) => handleM2mBanToggle(ctx, true),
    ),

    m2mUnbanUser: createAuthEndpoint(
      "/platform/m2m/users/:sub/unban",
      { method: "POST", metadata: { noStore: true } },
      (ctx) => handleM2mBanToggle(ctx, false),
    ),

    m2mUnbanUserByBody: createAuthEndpoint(
      "/platform/m2m/users/unban",
      { method: "POST", metadata: { noStore: true } },
      (ctx) => handleM2mBanToggle(ctx, false),
    ),

    m2mRevokeSessions: createAuthEndpoint(
      "/platform/m2m/users/:sub/sessions/revoke",
      { method: "POST", metadata: { noStore: true } },
      handleM2mRevokeSessions,
    ),

    m2mRevokeSessionsByBody: createAuthEndpoint(
      "/platform/m2m/users/sessions/revoke",
      { method: "POST", metadata: { noStore: true } },
      handleM2mRevokeSessions,
    ),

    m2mWriteClaim: createAuthEndpoint(
      "/platform/m2m/claims",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const auth = await authenticateM2mClient(ctx, options, "claims:write");
          const body = await readJsonBody(ctx);
          const res = await m2mWriteSiteClaim(auth, options, body);
          await writeAuditLog(auth.adapter, {
            actorId: auth.actorId,
            actorRole: "m2m",
            action: "m2m.claims.write",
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

    m2mListOrganizations: createAuthEndpoint(
      "/platform/m2m/organizations",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const auth = await authenticateM2mClient(ctx, options, "orgs:manage");
          return jsonResponse(await m2mManageOrganizations(auth, "list", options));
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    m2mMutateOrganization: createAuthEndpoint(
      "/platform/m2m/organizations",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const auth = await authenticateM2mClient(ctx, options, "orgs:manage");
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
            actorRole: "m2m",
            action: `m2m.orgs.${action}`,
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

    m2mListAuditLogs: createAuthEndpoint(
      "/platform/m2m/audit-logs",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const auth = await authenticateM2mClient(ctx, options, "audit:read");
          const limit = Number(readQueryParam(ctx, "limit") ?? "50") || 50;
          return jsonResponse(await m2mListAuditLogs(auth, limit));
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

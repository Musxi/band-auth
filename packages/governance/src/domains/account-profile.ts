import { createAuthEndpoint } from "@better-auth/core/api";
import {
AppError
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
isSyntheticEmailAddress
} from "../crypto.ts";
import {
enqueueUserSecurityEvents,revokeUserAccessTokens,
revokeUserSessionsInD1
} from "../lifecycle.ts";
import {
getClientIp,toEpochMs,
toIsoString,type GovernancePluginOptions
} from "../security.ts";
import {
errorResponse,
getAdapter,getRequestHeaders,
isUsableLoginMethod,
jsonResponse,
PROVIDER_LABELS,
readJsonBody,requireUserSession,
type AccountRow
} from "./shared.ts";

export function buildAccountProfileEndpoints(options: GovernancePluginOptions = {}) {
  const pairwiseSecret = options.pairwiseSecret || "";
  return {
    getAccountProfile: createAuthEndpoint(
      "/platform/account/profile",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, false);
          const adapter = getAdapter(ctx);
          const userId = authCtx.user.id;

          const [accounts, sessions, grants, consents, memberships, deletionRow, emailChanges, sites, tenants] =
            await Promise.all([
              adapter.findMany<AccountRow>({
                model: "account",
                where: [{ field: "userId", value: userId }],
                limit: 50,
              }),
              adapter.findMany<{
                id: string;
                ipAddress?: string | null;
                userAgent?: string | null;
                createdAt: Date | string;
                expiresAt: Date | string;
              }>({
                model: "session",
                where: [{ field: "userId", value: userId }],
                limit: 100,
              }),
              adapter.findMany<{
                id: string;
                siteId: string;
                status: string;
                grantedAt: Date | string;
                revokedAt?: Date | string | null;
              }>({
                model: "cidSiteGrant",
                where: [{ field: "userId", value: userId }],
                limit: 100,
              }),
              adapter.findMany<{
                id: string;
                clientId: string;
                scopes: string;
                createdAt: Date | string;
              }>({
                model: "oauthConsent",
                where: [{ field: "userId", value: userId }],
                limit: 100,
              }),
              adapter.findMany<{
                id: string;
                tenantId: string;
                status: string;
                joinedAt?: Date | string | null;
              }>({
                model: "cidTenantMembership",
                where: [{ field: "userId", value: userId }],
                limit: 100,
              }),
              adapter.findOne<{
                id: string;
                status: string;
                reason?: string | null;
                requestedAt: Date | string;
                scheduledDeleteAt: Date | string;
                cancelledAt?: Date | string | null;
              }>({
                model: "cidAccountDeletionRequest",
                where: [{ field: "userId", value: userId }],
              }),
              adapter.findMany<{
                id: string;
                currentEmail: string;
                newEmail: string;
                status: string;
                expiresAt: Date | string;
                createdAt: Date | string;
              }>({
                model: "cidEmailChangeRequest",
                where: [{ field: "userId", value: userId }],
                limit: 20,
              }),
              adapter.findMany<{
                id: string;
                tenantId: string;
                clientId: string;
                displayName: string;
                domain?: string | null;
              }>({ model: "cidTenantSite", limit: 500 }),
              adapter.findMany<{ id: string; name: string; slug: string }>({
                model: "cidTenant",
                limit: 200,
              }),
            ]);

          const siteById = new Map(sites.map((s) => [s.id, s]));
          const siteByClientId = new Map(sites.map((s) => [s.clientId, s]));
          const tenantById = new Map(tenants.map((t) => [t.id, t]));

          const synthetic = isSyntheticEmailAddress(authCtx.user.email);
          const usableAccounts = accounts.filter(isUsableLoginMethod);
          const methods = usableAccounts.map((acc) => ({
            id: acc.id,
            providerId: acc.providerId,
            accountId:
              acc.providerId === "credential"
                ? synthetic
                  ? "未绑定真实邮箱"
                  : authCtx.user.email
                : acc.accountId,
            label: PROVIDER_LABELS[acc.providerId] ?? acc.providerId,
            canUnlink: usableAccounts.length > 1,
            createdAt: toIsoString(acc.createdAt),
          }));

          const nowMs = Date.now();
          const activeSessions = sessions
            .filter((s) => toEpochMs(s.expiresAt) > nowMs)
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))
            .map((s) => ({
              id: s.id,
              isCurrent: s.id === authCtx.session.id,
              ipAddress: s.ipAddress ?? null,
              userAgent: s.userAgent ?? null,
              createdAt: toIsoString(s.createdAt),
              expiresAt: toIsoString(s.expiresAt),
            }));

          // 合并 cidSiteGrant 与 oauthConsent 为已授权站点列表
          const authorizedMap = new Map<
            string,
            {
              siteId: string;
              clientId: string;
              displayName: string;
              domain: string | null;
              tenantName: string | null;
              grantedAt: string;
            }
          >();
          for (const g of grants) {
            if (g.status !== "active" || g.revokedAt) continue;
            const site = siteById.get(g.siteId);
            if (!site) continue;
            authorizedMap.set(site.id, {
              siteId: site.id,
              clientId: site.clientId,
              displayName: site.displayName,
              domain: site.domain ?? null,
              tenantName: tenantById.get(site.tenantId)?.name ?? null,
              grantedAt: toIsoString(g.grantedAt),
            });
          }
          for (const c of consents) {
            const site = siteByClientId.get(c.clientId);
            if (!site || authorizedMap.has(site.id)) continue;
            authorizedMap.set(site.id, {
              siteId: site.id,
              clientId: site.clientId,
              displayName: site.displayName,
              domain: site.domain ?? null,
              tenantName: tenantById.get(site.tenantId)?.name ?? null,
              grantedAt: toIsoString(c.createdAt),
            });
          }

          const pendingEmailChange = emailChanges
            .filter(
              (r) =>
                (r.status === "pending" || r.status === "conflict_pending") &&
                toEpochMs(r.expiresAt) > nowMs,
            )
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))[0];

          return jsonResponse({
            user: {
              id: authCtx.user.id,
              name: authCtx.user.name,
              email: synthetic ? null : authCtx.user.email,
              isSyntheticEmail: synthetic,
              emailVerified: Boolean(authCtx.user.emailVerified),
              twoFactorEnabled: Boolean(authCtx.user.twoFactorEnabled),
              role: authCtx.user.role ?? "user",
            },
            methods,
            sessions: activeSessions,
            authorizedSites: [...authorizedMap.values()],
            memberships: memberships.map((m) => ({
              id: m.id,
              tenantId: m.tenantId,
              tenantName: tenantById.get(m.tenantId)?.name ?? m.tenantId,
              tenantSlug: tenantById.get(m.tenantId)?.slug ?? "",
              status: m.status,
              joinedAt: m.joinedAt ? toIsoString(m.joinedAt) : null,
            })),
            deletionRequest:
              deletionRow && deletionRow.status === "cooling_down"
                ? {
                    id: deletionRow.id,
                    status: deletionRow.status,
                    reason: deletionRow.reason ?? null,
                    requestedAt: toIsoString(deletionRow.requestedAt),
                    scheduledDeleteAt: toIsoString(deletionRow.scheduledDeleteAt),
                  }
                : null,
            pendingEmailChange: pendingEmailChange
              ? {
                  id: pendingEmailChange.id,
                  currentEmail: pendingEmailChange.currentEmail,
                  newEmail: pendingEmailChange.newEmail,
                  status: pendingEmailChange.status,
                  requiresMergeConfirmation: pendingEmailChange.status === "conflict_pending",
                  expiresAt: toIsoString(pendingEmailChange.expiresAt),
                  createdAt: toIsoString(pendingEmailChange.createdAt),
                }
              : null,
            passkey: {
              enabled: Boolean(options.capabilities?.passkey),
              stageHint: options.capabilities?.passkey
                ? "您可在本页面绑定、查看与删除 Passkey 通行密钥；支持使用邮箱密码与 2FA 恢复访问。"
                : "Passkey 通行密钥能力尚未在当前环境变量启用，可启用 TOTP 双因素认证。",
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateAccountProfile: createAuthEndpoint(
      "/platform/account/profile",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const name = typeof body.name === "string" ? body.name.trim() : "";

          if (!name || name.length > 80) {
            throw new AppError("invalid_request", "显示名称长度必须为 1–80 个字符");
          }

          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { name, updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.profile.update",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { name },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            updated: true,
            user: { id: authCtx.user.id, name },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    changeAccountPassword: createAuthEndpoint(
      "/platform/account/change-password",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
          const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

          if (newPassword.length < 12 || newPassword.length > 128) {
            throw new AppError("invalid_request", "新密码长度必须为 12–128 位");
          }

          const credAccount = await adapter.findOne<AccountRow>({
            model: "account",
            where: [
              { field: "userId", value: authCtx.user.id },
              { field: "providerId", value: "credential" },
            ],
          });
          if (!credAccount || !credAccount.password) {
            throw new AppError("invalid_request", "当前账号尚未设置本地密码");
          }

          const passwordHelper = ctx.context.password as {
            verify: (args: { hash: string; password: string }) => Promise<boolean>;
            hash: (password: string) => Promise<string>;
          };
          const matched = await passwordHelper.verify({
            hash: credAccount.password,
            password: currentPassword,
          });
          if (!matched) {
            throw new AppError("forbidden", "当前密码不正确");
          }

          const nextHash = await passwordHelper.hash(newPassword);
          await adapter.update({
            model: "account",
            where: [{ field: "id", value: credAccount.id }],
            update: { password: nextHash, updatedAt: new Date() },
          });

          // 改密强制使其他设备会话失效（保留当前会话），撤销 OAuth token 并写 outbox（省略 sid）
          const revokedOtherSessions = await revokeUserSessionsInD1(
            adapter,
            authCtx.user.id,
            authCtx.session.id,
          );
          await revokeUserAccessTokens(adapter, authCtx.user.id);
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId: authCtx.user.id,
            eventType: "password_changed",
            pairwiseSecret,
            reason: "user_password_changed",
          });

          // 先写不可篡改改密审计，确保即使通知邮件发送异常也不丢失改密安全审计记录
          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.password.change",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: {
              revokedOtherSessions,
              outboxEventsEnqueued: outboxIds.length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          if (options.mailer && !isSyntheticEmailAddress(authCtx.user.email)) {
            await options.mailer.send({
              to: authCtx.user.email,
              template: "password_changed_notice",
              data: { userName: authCtx.user.name },
            });
          }

          return jsonResponse({
            changed: true,
            revokedOtherSessions,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

  };
}

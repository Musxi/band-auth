/**
 * Governance Better Auth after 钩子链：租户成员激活、密码修改全端下线、安全事件投递与未认领跨 Provider 审计。
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import { writeAuditLog } from "./audit.ts";
import {
  derivePairwiseSub,
  isSyntheticEmailAddress,
  resolveSectorIdentifier,
} from "./crypto.ts";
import {
  activatePendingMemberships,
  computeSubjectForClient,
  enqueueUserSecurityEvents,
  revokeUserAccessTokens,
  revokeUserSessionsInD1,
} from "./lifecycle.ts";
import {
  getClientIp,
  resolveAuthenticatedSession,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";
import { getPairwiseSecret } from "./domains/shared.ts";
import { enqueueTenantWebhookEvents } from "./domains/tenant-webhooks.ts";
import { resolveSiteForRequest, upsertActiveSiteGrant } from "./hook-helpers.ts";

async function resolveWebhookSubject(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  userId: string,
  site: { clientId: string } | null,
): Promise<string> {
  const secret = getPairwiseSecret(options);
  if (site) {
    return computeSubjectForClient(adapter, {
      userId,
      clientId: site.clientId,
      pairwiseSecret: secret,
      poolContext: options.poolContext,
      getPoolAdapter: options.getPoolAdapter,
    });
  }
  const sector = resolveSectorIdentifier({
    tenantSlug: options.poolContext?.tenantSlug,
    poolSlug: options.poolContext?.poolSlug,
    redirectUri: options.poolContext?.baseURL || options.baseUrl || "https://localhost/callback",
    subScope: "pool",
  });
  return derivePairwiseSub(userId, sector, secret);
}

export function buildGovernanceAfterHooks(
  options: GovernancePluginOptions,
): NonNullable<NonNullable<BetterAuthPlugin["hooks"]>["after"]> {
  return [
        // 1. 邮箱验证通过后自动将历史 pending 租户 membership 转为 active（兼容历史数据）
        {
          matcher: (ctx) => ctx.path === "/verify-email",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned as
              | { user?: { id?: string; emailVerified?: boolean }; status?: boolean }
              | Response
              | undefined;
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            let userId =
              returned && !(returned instanceof Response) && returned.user?.id
                ? returned.user.id
                : "";

            if (!userId) {
              // 兜底：若 verify-email 返回 302 跳转，查出所有已验证但仍为 pending 的 membership 并激活
              const pendingRows = await adapter.findMany<{ id: string; userId: string }>({
                model: "cidTenantMembership",
                where: [{ field: "status", value: "pending" }],
                limit: 100,
              });
              for (const row of pendingRows) {
                const u = await adapter.findOne<{ id: string; emailVerified?: boolean | number }>({
                  model: "user",
                  where: [{ field: "id", value: row.userId }],
                });
                if (u?.emailVerified) {
                  await activatePendingMemberships(adapter, u.id);
                }
              }
              return;
            }
            await activatePendingMemberships(adapter, userId).catch(() => {});
          }),
        },

        // 3. 合成邮箱全链路隔离：/oauth2/userinfo 严格删除 email 与 email_verified 字段（不返 null，FR-B13 / FR-B37a）
        {
          matcher: (ctx) => ctx.path === "/oauth2/userinfo",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            if (!returned) return;

            if (returned instanceof Response) {
              const ct = (returned.headers.get("content-type") ?? "").toLowerCase();
              if (!ct.includes("application/json")) return;
              const data = (await returned.clone().json().catch(() => null)) as Record<
                string,
                unknown
              > | null;
              if (data && isSyntheticEmailAddress(data.email)) {
                delete data.email;
                delete data.email_verified;
                const headers = new Headers(returned.headers);
                headers.delete("content-length");
                return new Response(JSON.stringify(data), {
                  status: returned.status,
                  statusText: returned.statusText,
                  headers,
                });
              }
              return;
            }

            if (typeof returned === "object" && !Array.isArray(returned)) {
              const record = returned as Record<string, unknown>;
              if (isSyntheticEmailAddress(record.email)) {
                const cleaned = { ...record };
                delete cleaned.email;
                delete cleaned.email_verified;
                return ctx.json(cleaned);
              }
            }
          }),
        },

        // 4. 官方 /change-password 改密成功后：踢其他设备会话、写 password_changed outbox（省略 sid）、发通知邮件
        {
          matcher: (ctx) => ctx.path === "/change-password",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            if (!returned || returned instanceof APIError) return;
            if (returned instanceof Response && returned.status >= 400) return;

            const authCtx = await resolveAuthenticatedSession(ctx as never);
            if (!authCtx) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const revokedOtherSessions = await revokeUserSessionsInD1(
              adapter,
              authCtx.user.id,
              authCtx.session.id,
            );
            await revokeUserAccessTokens(adapter, authCtx.user.id);
            const outboxIds = await enqueueUserSecurityEvents(adapter, {
              userId: authCtx.user.id,
              eventType: "password_changed",
              pairwiseSecret: getPairwiseSecret(options),
              poolId: options.poolContext?.poolId ?? null,
              poolContext: options.poolContext,
              getPoolAdapter: options.getPoolAdapter,
              reason: "password_changed",
            });

            if (options.mailer && !isSyntheticEmailAddress(authCtx.user.email)) {
              await options.mailer
                .send({
                  to: authCtx.user.email,
                  template: "password_changed_notice",
                  data: { userName: authCtx.user.name },
                })
                .catch(() => {});
            }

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
              ipAddress: getClientIp(ctx.headers ?? ctx.request?.headers),
            }).catch(() => {});

            const site = await resolveSiteForRequest(
              adapter,
              ctx.request,
              (ctx.body as Record<string, unknown> | undefined) ?? null,
              options,
            ).catch(() => null);
            const webhookSub = await resolveWebhookSubject(
              adapter,
              options,
              authCtx.user.id,
              site,
            ).catch(() => null);
            if (webhookSub) {
              await enqueueTenantWebhookEvents(adapter, {
                poolId: options.poolContext?.poolId ?? null,
                tenantId: options.poolContext?.tenantId ?? null,
                siteId: site?.id ?? null,
                clientId: site?.clientId ?? null,
                eventType: "user.password_changed",
                payload: { sub: webhookSub },
              }).catch(() => {});
            }
          }),
        },

        // 5. /oauth2/authorize、/oauth2/continue、/oauth2/consent 签发授权后同步 cidSiteGrant（供自助中心已授权站点与盲匹配实时可见）
        {
          matcher: (ctx) =>
            ctx.path === "/oauth2/authorize" ||
            ctx.path === "/oauth2/continue" ||
            ctx.path === "/oauth2/consent",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            const location =
              returned instanceof Response
                ? returned.headers.get("location")
                : returned && typeof returned === "object" && "url" in returned
                  ? String((returned as { url?: unknown }).url ?? "")
                  : "";
            if (!location || !location.includes("code=")) return;

            const authCtx = await resolveAuthenticatedSession(ctx as never);
            if (!authCtx) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const site = await resolveSiteForRequest(
              adapter,
              ctx.request,
              (ctx.body as Record<string, unknown> | undefined) ?? null,
              options,
            );
            if (!site) return;

            await upsertActiveSiteGrant(
              adapter,
              site.id,
              authCtx.user.id,
              site.poolId ?? options.poolContext?.poolId ?? null,
            );
          }),
        },

        // 6. OAuth 回调阻止同邮箱隐式合并审计（TC-P4-04）
        {
          matcher: (ctx) => Boolean(ctx.path && ctx.path.startsWith("/callback/")),
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            const headers = ctx.headers ?? ctx.request?.headers;
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const location =
              ctx.context.responseHeaders?.get("location") ||
              (returned instanceof Response
                ? returned.headers.get("location")
                : returned && typeof returned === "object" && "url" in returned
                  ? String((returned as { url?: unknown }).url ?? "")
                  : "");
            if (location && location.includes("account_not_linked")) {
              await writeAuditLog(adapter, {
                actorRole: "anonymous",
                action: "auth.account_linking.blocked",
                targetType: "oauth_callback",
                targetId: ctx.path,
                result: "denied",
                reason: "account_not_linked_claim_required",
                ipAddress: getClientIp(headers),
              }).catch(() => {});
            }
          }),
        },

        // 7. 用户注册完成后写入租户 Webhook 订阅事件（user.created）
        {
          matcher: (ctx) => Boolean(ctx.path && ctx.path.startsWith("/sign-up/")),
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            if (!returned || returned instanceof APIError) return;
            if (returned instanceof Response && returned.status >= 400) return;
            const userObj =
              returned && !(returned instanceof Response) && typeof returned === "object" && "user" in returned
                ? (returned as { user?: { id?: string; email?: string; name?: string } }).user
                : undefined;
            if (!userObj?.id) return;
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const site = await resolveSiteForRequest(
              adapter,
              ctx.request,
              (ctx.body as Record<string, unknown> | undefined) ?? null,
              options,
            ).catch(() => null);
            const webhookSub = await resolveWebhookSubject(
              adapter,
              options,
              userObj.id,
              site,
            ).catch(() => null);
            if (webhookSub) {
              await enqueueTenantWebhookEvents(adapter, {
                poolId: options.poolContext?.poolId ?? null,
                tenantId: options.poolContext?.tenantId ?? null,
                siteId: site?.id ?? null,
                clientId: site?.clientId ?? null,
                eventType: "user.created",
                payload: {
                  sub: webhookSub,
                  email: isSyntheticEmailAddress(userObj.email) ? null : (userObj.email ?? null),
                  name: userObj.name ?? null,
                },
              }).catch(() => {});
            }
          }),
        },
  ];
}

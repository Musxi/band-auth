/**
 * 控制台管理员用户治理端点（R2-1）：
 * - PATCH  /platform/users/:userId（修改资料与受控角色）
 * - POST   /platform/users/:userId/set-password（强制设密并全端下线）
 * - DELETE /platform/users/:userId（立即永久删除、写墓碑、踢会话、发 Back-Channel 与 Webhook）
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError, PLATFORM_POOL_ID, type AdminUserSummaryDto } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
  derivePairwiseSub,
  generateRandomId,
  isSyntheticEmailAddress,
  resolveSectorIdentifier,
} from "../crypto.ts";
import {
  enqueueUserSecurityEvents,
  executePermanentUserDeletion,
  getTombstoneSecret,
  isIdentifierTombstoned,
  revokeUserAccessTokens,
  revokeUserSessionsInD1,
} from "../lifecycle.ts";
import { checkHibpCompromisedPassword } from "../policy-enforcement.ts";
import {
  canAccessTenant,
  getClientIp,
  resolveActorAccess,
  toIsoString,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import { enqueueTenantWebhookEvents } from "./tenant-webhooks.ts";
import {
  EMAIL_FORMAT_RE,
  errorResponse,
  getAdapter,
  getAppSecret,
  getPairwiseSecret,
  getRequestHeaders,
  guardWriteRequest,
  jsonResponse,
  readJsonBody,
  readParam,
  readQueryParam,
  resolveTargetPoolAdapter,
  type AnyEndpointCtx,
  type PoolRow,
  type TenantRow,
} from "./shared.ts";

interface TargetUserRow {
  id: string;
  poolId?: string | null;
  name: string;
  email: string;
  emailVerified?: boolean | number;
  role?: string | null;
  banned?: boolean | number | null;
  createdAt: Date | string;
  updatedAt?: Date | string;
}

const VALID_USER_ROLES = new Set(["user", "super_admin", "operator", "auditor"]);

async function loadTargetUserForAdmin(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  userId: string,
): Promise<{ user: TargetUserRow | null; pool: PoolRow | null; tenant: TenantRow | null }> {
  let user = await adapter
    .findOne<TargetUserRow>({
      model: "user",
      where: [{ field: "id", value: userId }],
    })
    .catch(() => null);

  if (!user && options.db) {
    const res = await options.db
      .prepare(
        `SELECT "id", "poolId", "name", "email", "emailVerified", "role", "banned", "createdAt", "updatedAt" FROM "user" WHERE "id" = ? LIMIT 1`,
      )
      .bind(userId)
      .all<TargetUserRow>()
      .catch(() => ({ results: [] }));
    user = res.results?.[0] ?? null;
  }

  if (!user) return { user: null, pool: null, tenant: null };

  const poolId = user.poolId?.trim() || null;
  const pool =
    poolId && poolId !== PLATFORM_POOL_ID
      ? await adapter
          .findOne<PoolRow>({ model: "cidUserPool", where: [{ field: "id", value: poolId }] })
          .catch(() => null)
      : null;
  const tenant = pool?.tenantId
    ? await adapter
        .findOne<TenantRow>({ model: "cidTenant", where: [{ field: "id", value: pool.tenantId }] })
        .catch(() => null)
    : null;

  return { user, pool, tenant };
}

async function authorizeUserManagement(params: {
  ctx: AnyEndpointCtx;
  options: GovernancePluginOptions;
  action: string;
  userId: string;
  totpCode?: string;
}) {
  const adapter = getAdapter(params.ctx);
  const { user, pool, tenant } = await loadTargetUserForAdmin(adapter, params.options, params.userId);
  const targetPoolId = user?.poolId?.trim() || PLATFORM_POOL_ID;
  const targetTenantId = pool?.tenantId ?? null;

  const { authCtx, actor } = await guardWriteRequest({
    ctx: params.ctx,
    options: params.options,
    action: params.action,
    targetType: "user",
    targetId: params.userId,
    tenantId: targetTenantId,
    requireStepUp: true,
    totpCode: params.totpCode,
    checkRole: (a) => {
      if (a.platformRole === "super_admin" || a.platformRole === "operator") return true;
      if (!user) {
        return a.tenantGrants.some((g) => g.role === "tenant_admin" && g.siteId === null);
      }
      return Boolean(targetTenantId && canAccessTenant(a, targetTenantId, "manage"));
    },
  });

  if (!user) {
    if (!actor.isPlatformAdmin) {
      throw new AppError("forbidden", "无权操作该用户或目标用户不可用");
    }
    throw new AppError("not_found", "目标用户不存在");
  }

  if (
    params.options.poolContext &&
    params.options.poolContext.mode !== "platform" &&
    targetPoolId !== params.options.poolContext.poolId
  ) {
    throw new AppError("pool_mismatch", "禁止跨用户池操作用户");
  }

  const targetAccess = await resolveActorAccess(adapter, {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role ?? null,
  });

  return {
    adapter,
    authCtx,
    actor,
    targetUser: user,
    targetPool: pool,
    targetTenant: tenant,
    targetPoolId,
    targetTenantId,
    targetAccess,
  };
}

export function buildUserManageEndpoints(options: GovernancePluginOptions = {}) {
  return {
    adminUpdatePoolUser: createAuthEndpoint(
      "/platform/users/:userId",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const {
            adapter,
            authCtx,
            actor,
            targetUser,
            targetPoolId,
            targetTenantId,
            targetAccess,
          } = await authorizeUserManagement({
            ctx,
            options,
            action: "user.admin.update",
            userId,
            totpCode,
          });

          if (targetAccess.isPlatformAdmin && actor.platformRole !== "super_admin") {
            throw new AppError("forbidden", "安全红线：仅超级管理员可修改平台管理员账号");
          }

          const updates: Record<string, unknown> = {};
          const changedFields: string[] = [];

          if (body.name !== undefined) {
            if (typeof body.name !== "string") {
              throw new AppError("invalid_request", "用户名称必须为字符串");
            }
            const nextName = body.name.trim();
            if (nextName.length < 1 || nextName.length > 80) {
              throw new AppError("invalid_request", "用户名称长度需在 1~80 个字符之间");
            }
            updates.name = nextName;
            changedFields.push("name");
          }

          const poolAdapter = resolveTargetPoolAdapter(options, adapter, targetPoolId);
          const crossPoolNoFactory = Boolean(
            !options.getPoolAdapter &&
              options.db &&
              targetUser.poolId &&
              options.poolContext &&
              targetUser.poolId !== options.poolContext.poolId,
          );

          if (body.email !== undefined) {
            if (typeof body.email !== "string") {
              throw new AppError("invalid_request", "邮箱必须为字符串");
            }
            const nextEmail = body.email.trim().toLowerCase();
            if (!EMAIL_FORMAT_RE.test(nextEmail)) {
              throw new AppError("invalid_request", "邮箱格式不合法");
            }
            if (isSyntheticEmailAddress(nextEmail)) {
              throw new AppError("reserved_email_domain", "不允许修改为平台保留合成邮箱域");
            }
            if (nextEmail !== targetUser.email.trim().toLowerCase()) {
              const tomb = await isIdentifierTombstoned(adapter, {
                identifierType: "email",
                rawValue: nextEmail,
                secret: getTombstoneSecret(options, getAppSecret(ctx, options)),
                poolId: targetPoolId,
              });
              if (tomb.tombstoned) {
                throw new AppError("identity_tombstoned", "目标邮箱处于注销墓碑保护期，不可使用");
              }

              let duplicate: { id: string } | null = null;
              if (crossPoolNoFactory && options.db) {
                const res = await options.db
                  .prepare(`SELECT "id" FROM "user" WHERE "poolId" = ? AND "email" = ? LIMIT 1`)
                  .bind(targetPoolId, nextEmail)
                  .all<{ id: string }>();
                duplicate = res.results?.[0] ?? null;
              } else {
                duplicate = await poolAdapter.findOne<{ id: string }>({
                  model: "user",
                  where: [{ field: "email", value: nextEmail }],
                });
              }
              if (duplicate && duplicate.id !== userId) {
                throw new AppError("conflict", "当前用户池内该邮箱已被其他用户占用");
              }
            }
            updates.email = nextEmail;
            changedFields.push("email");
          }

          if (body.emailVerified !== undefined) {
            if (typeof body.emailVerified !== "boolean") {
              throw new AppError("invalid_request", "emailVerified 必须为布尔值");
            }
            updates.emailVerified = body.emailVerified;
            changedFields.push("emailVerified");
          }

          if (body.role !== undefined) {
            if (typeof body.role !== "string" || !VALID_USER_ROLES.has(body.role.trim())) {
              throw new AppError("invalid_request", "不支持的用户角色");
            }
            const nextRole = body.role.trim();
            if (actor.platformRole !== "super_admin" && nextRole !== "user") {
              throw new AppError("forbidden", "安全红线：仅超级管理员可授予或变更管理员角色");
            }
            if (userId === authCtx.user.id && nextRole !== (targetUser.role ?? "user")) {
              throw new AppError("conflict", "禁止管理员在当前界面自行变更自身角色");
            }
            updates.role = nextRole;
            changedFields.push("role");
          }

          if (changedFields.length === 0) {
            throw new AppError("invalid_request", "未提供任何有效的更新字段");
          }

          const now = new Date();
          updates.updatedAt = now;

          if (crossPoolNoFactory && options.db) {
            const setCols = Object.keys(updates).map((k) => `"${k}" = ?`);
            const vals = Object.values(updates).map((v) =>
              v instanceof Date ? v.toISOString() : typeof v === "boolean" ? (v ? 1 : 0) : v,
            );
            await options.db
              .prepare(`UPDATE "user" SET ${setCols.join(", ")} WHERE "id" = ?`)
              .bind(...vals, userId)
              .run?.();
          } else {
            await poolAdapter.update({
              model: "user",
              where: [{ field: "id", value: userId }],
              update: updates,
            });
          }

          const summary: AdminUserSummaryDto = {
            id: targetUser.id,
            poolId: targetUser.poolId ?? null,
            name: (updates.name as string | undefined) ?? targetUser.name,
            email: (updates.email as string | undefined) ?? targetUser.email,
            role: (updates.role as string | undefined) ?? targetUser.role ?? "user",
            emailVerified:
              updates.emailVerified !== undefined
                ? Boolean(updates.emailVerified)
                : Boolean(targetUser.emailVerified),
            banned: Boolean(targetUser.banned),
            createdAt: toIsoString(targetUser.createdAt),
            updatedAt: now.toISOString(),
          };

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.admin.update",
            tenantId: targetTenantId,
            poolId: targetPoolId,
            targetType: "user",
            targetId: userId,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              changedFields,
              role: summary.role,
              emailVerified: summary.emailVerified,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ user: summary });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    adminSetUserPassword: createAuthEndpoint(
      "/platform/users/:userId/set-password",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const {
            adapter,
            actor,
            targetUser,
            targetPool,
            targetTenant,
            targetPoolId,
            targetTenantId,
            targetAccess,
          } = await authorizeUserManagement({
            ctx,
            options,
            action: "user.admin.set_password",
            userId,
            totpCode,
          });

          if (targetAccess.isPlatformAdmin && actor.platformRole !== "super_admin") {
            throw new AppError("forbidden", "安全红线：仅超级管理员可重置平台管理员密码");
          }

          const password = typeof body.password === "string" ? body.password : "";
          if (password.length < 12 || password.length > 128) {
            throw new AppError("invalid_request", "密码长度必须为 12–128 位");
          }
          if (options.hibpApiUrl && options.capabilities?.haveIBeenPwned !== false) {
            if (await checkHibpCompromisedPassword(password, options.hibpApiUrl)) {
              throw new AppError("password_compromised", "该密码已在公开泄露库中出现，请更换强度更高的密码");
            }
          }

          const ctxHash = ctx.context?.password?.hash as ((p: string) => Promise<string>) | undefined;
          if (typeof ctxHash !== "function") {
            throw new AppError("internal_error", "密码哈希引擎不可用");
          }
          const passwordHash = await ctxHash(password);
          const now = new Date();

          const poolAdapter = resolveTargetPoolAdapter(options, adapter, targetPoolId);
          const crossPoolNoFactory = Boolean(
            !options.getPoolAdapter &&
              options.db &&
              targetUser.poolId &&
              options.poolContext &&
              targetUser.poolId !== options.poolContext.poolId,
          );

          let revokedSessions = 0;
          if (crossPoolNoFactory && options.db) {
            const accRes = await options.db
              .prepare(`SELECT "id" FROM "account" WHERE "userId" = ? AND "providerId" = 'credential' LIMIT 1`)
              .bind(userId)
              .all<{ id: string }>();
            const existingAcc = accRes.results?.[0];
            if (existingAcc) {
              await options.db
                .prepare(`UPDATE "account" SET "password" = ?, "updatedAt" = ? WHERE "id" = ?`)
                .bind(passwordHash, now.toISOString(), existingAcc.id)
                .run?.();
            } else {
              await options.db
                .prepare(
                  `INSERT INTO "account" ("id", "poolId", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt") VALUES (?, ?, ?, 'credential', ?, ?, ?, ?)`,
                )
                .bind(generateRandomId("acc", 14), targetPoolId, userId, userId, passwordHash, now.toISOString(), now.toISOString())
                .run?.();
            }
            const delRes = await options.db
              .prepare(`DELETE FROM "session" WHERE "userId" = ?`)
              .bind(userId)
              .run?.();
            revokedSessions = delRes?.meta?.changes ?? 0;
            await options.db
              .prepare(`UPDATE "oauthAccessToken" SET "revoked" = ? WHERE "userId" = ?`)
              .bind(now.toISOString(), userId)
              .run?.();
          } else {
            const credAccount = await poolAdapter.findOne<{ id: string }>({
              model: "account",
              where: [
                { field: "userId", value: userId },
                { field: "providerId", value: "credential" },
              ],
            });
            if (credAccount) {
              await poolAdapter.update({
                model: "account",
                where: [{ field: "id", value: credAccount.id }],
                update: { password: passwordHash, updatedAt: now },
              });
            } else {
              await poolAdapter.create({
                model: "account",
                data: {
                  id: generateRandomId("acc", 14),
                  poolId: targetPoolId,
                  accountId: userId,
                  providerId: "credential",
                  userId,
                  password: passwordHash,
                  createdAt: now,
                  updatedAt: now,
                },
              });
            }
            revokedSessions = await revokeUserSessionsInD1(poolAdapter, userId);
            await revokeUserAccessTokens(poolAdapter, userId);
          }

          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId,
            eventType: "password_changed",
            pairwiseSecret: getPairwiseSecret(options),
            poolId: targetPoolId,
            poolContext: options.poolContext,
            getPoolAdapter: options.getPoolAdapter,
            reason: "admin_set_password",
          });

          const sector = resolveSectorIdentifier({
            tenantSlug: targetTenant?.slug ?? options.poolContext?.tenantSlug,
            poolSlug: targetPool?.slug ?? options.poolContext?.poolSlug,
            redirectUri: options.poolContext?.baseURL || options.baseUrl || "https://localhost/callback",
            subScope: "pool",
          });
          const sub = await derivePairwiseSub(userId, sector, getPairwiseSecret(options));
          await enqueueTenantWebhookEvents(adapter, {
            poolId: targetPoolId,
            tenantId: targetTenantId,
            eventType: "user.password_changed",
            payload: { sub, byAdmin: true },
          }).catch(() => {});

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.admin.set_password",
            tenantId: targetTenantId,
            poolId: targetPoolId,
            targetType: "user",
            targetId: userId,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: { revokedSessions, outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            updated: true,
            userId,
            revokedSessions,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    adminDeletePoolUser: createAuthEndpoint(
      "/platform/users/:userId",
      { method: "DELETE", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const totpCode =
            (typeof body.totpCode === "string" ? body.totpCode : undefined) ??
            readQueryParam(ctx, "totpCode") ??
            undefined;
          const reason =
            (typeof body.reason === "string" ? body.reason.trim() : "") ||
            readQueryParam(ctx, "reason")?.trim() ||
            "admin_deleted";

          const {
            adapter,
            authCtx,
            actor,
            targetUser,
            targetPool,
            targetTenant,
            targetPoolId,
            targetTenantId,
            targetAccess,
          } = await authorizeUserManagement({
            ctx,
            options,
            action: "user.admin.delete",
            userId,
            totpCode,
          });

          if (userId === authCtx.user.id) {
            throw new AppError("conflict", "禁止删除当前正在操作的管理员本人");
          }
          if (targetAccess.isPlatformAdmin) {
            throw new AppError("forbidden", "安全红线：禁止删除平台管理员账号");
          }

          const pairwiseSecret = getPairwiseSecret(options);
          const sector = resolveSectorIdentifier({
            tenantSlug: targetTenant?.slug ?? options.poolContext?.tenantSlug,
            poolSlug: targetPool?.slug ?? options.poolContext?.poolSlug,
            redirectUri: options.poolContext?.baseURL || options.baseUrl || "https://localhost/callback",
            subScope: "pool",
          });
          const webhookSub = await derivePairwiseSub(userId, sector, pairwiseSecret);

          const effectiveGetPoolAdapter =
            options.getPoolAdapter ??
            (options.db
              ? (_pid: string) =>
                  ({
                    ...adapter,
                    findOne: async (args) => {
                      if (args.model === "user" && args.where.some((w) => w.field === "id")) {
                        const res = await options.db!
                          .prepare(
                            `SELECT "id", "poolId", "email", "name", "phoneNumber" FROM "user" WHERE "id" = ? LIMIT 1`,
                          )
                          .bind(userId)
                          .all();
                        return (res.results?.[0] as never) ?? null;
                      }
                      return adapter.findOne(args);
                    },
                    delete: async (args) => {
                      if (args.model === "user") {
                        await options.db!
                          .prepare(`DELETE FROM "user" WHERE "id" = ?`)
                          .bind(userId)
                          .run?.();
                        return;
                      }
                      return adapter.delete(args);
                    },
                  }) as GenericAdapter
              : undefined);

          const result = await executePermanentUserDeletion(adapter, {
            userId,
            tombstoneSecret: getTombstoneSecret(options, getAppSecret(ctx, options)),
            pairwiseSecret,
            poolId: targetPoolId,
            poolContext: options.poolContext,
            getPoolAdapter: effectiveGetPoolAdapter,
            reason,
            mailer: options.mailer,
          });

          if (!result.deleted) {
            throw new AppError("not_found", "目标用户不存在");
          }

          await enqueueTenantWebhookEvents(adapter, {
            poolId: targetPoolId,
            tenantId: targetTenantId,
            eventType: "user.deleted",
            payload: { sub: webhookSub, reason },
          }).catch(() => {});

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.admin.delete",
            tenantId: targetTenantId,
            poolId: targetPoolId,
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            snapshot: {
              poolId: targetUser.poolId ?? targetPoolId,
              tombstoneTypes: result.tombstoneTypes,
              outboxEventsEnqueued: result.outboxCount,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            deleted: true,
            userId,
            tombstoneTypes: result.tombstoneTypes,
            outboxEventsEnqueued: result.outboxCount,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

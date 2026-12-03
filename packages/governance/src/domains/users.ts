import { createAuthEndpoint } from "@better-auth/core/api";
import {
AppError,
type TombstoneIdentifierType
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
computeTombstoneHmac,isSyntheticEmailAddress
} from "../crypto.ts";
import {
enqueueUserSecurityEvents,
getTombstoneSecret,revokeUserAccessTokens,
revokeUserSessionsInD1
} from "../lifecycle.ts";
import {
canAccessTenant,
getClientIp,resolveActorAccess,
resolveAuthenticatedSession,
toEpochMs,
toIsoString,type GovernancePluginOptions
} from "../security.ts";
import {
errorResponse,
getAdapter,
getAppSecret,getPairwiseSecret,getRequestHeaders,jsonResponse,readJsonBody,
readParam,
readQueryParam,
requireAdminWrite
} from "./shared.ts";

export function buildUserGovernanceEndpoints(options: GovernancePluginOptions = {}) {
  return {
    listUsers: createAuthEndpoint(
      "/platform/users",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录");
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台级管理员可检索全局用户池");
          }

          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();
          const statusFilter = (readQueryParam(ctx, "status") ?? "").trim().toLowerCase();

          const [users, memberships, tenants, deletions, sessions] = await Promise.all([
            adapter.findMany<{
              id: string;
              name: string;
              email: string;
              emailVerified?: boolean | number;
              role?: string | null;
              banned?: boolean | number | null;
              banReason?: string | null;
              twoFactorEnabled?: boolean | number | null;
              createdAt: Date | string;
            }>({ model: "user", limit: 500 }),
            adapter.findMany<{
              id: string;
              tenantId: string;
              userId: string;
              status: string;
              joinedAt?: Date | string | null;
            }>({ model: "cidTenantMembership", limit: 1000 }),
            adapter.findMany<{ id: string; name: string; slug: string }>({
              model: "cidTenant",
              limit: 200,
            }),
            adapter.findMany<{
              id: string;
              userId: string;
              status: string;
              scheduledDeleteAt: Date | string;
            }>({ model: "cidAccountDeletionRequest", limit: 500 }),
            adapter.findMany<{ id: string; userId: string; expiresAt: Date | string }>({
              model: "session",
              limit: 1000,
            }),
          ]);

          const tenantMap = new Map(tenants.map((t) => [t.id, t]));
          const nowMs = Date.now();
          const activeSessionCount = new Map<string, number>();
          for (const s of sessions) {
            if (toEpochMs(s.expiresAt) > nowMs) {
              activeSessionCount.set(s.userId, (activeSessionCount.get(s.userId) ?? 0) + 1);
            }
          }
          const deletionByUser = new Map(
            deletions.filter((d) => d.status === "cooling_down").map((d) => [d.userId, d]),
          );
          const membershipsByUser = new Map<
            string,
            Array<{ tenantId: string; tenantName: string; tenantSlug: string; status: string }>
          >();
          for (const m of memberships) {
            const list = membershipsByUser.get(m.userId) ?? [];
            const t = tenantMap.get(m.tenantId);
            list.push({
              tenantId: m.tenantId,
              tenantName: t?.name ?? m.tenantId,
              tenantSlug: t?.slug ?? "",
              status: m.status,
            });
            membershipsByUser.set(m.userId, list);
          }

          let items = users
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))
            .map((u) => {
              const del = deletionByUser.get(u.id);
              const banned = Boolean(u.banned);
              const lifecycleStatus = banned ? "banned" : del ? "deleting" : "active";
              return {
                id: u.id,
                name: u.name,
                email: u.email,
                isSyntheticEmail: isSyntheticEmailAddress(u.email),
                emailVerified: Boolean(u.emailVerified),
                role: u.role ?? "user",
                banned,
                banReason: u.banReason ?? null,
                twoFactorEnabled: Boolean(u.twoFactorEnabled),
                lifecycleStatus,
                scheduledDeleteAt: del ? toIsoString(del.scheduledDeleteAt) : null,
                activeSessions: activeSessionCount.get(u.id) ?? 0,
                memberships: membershipsByUser.get(u.id) ?? [],
                createdAt: toIsoString(u.createdAt),
              };
            });

          if (q) {
            items = items.filter(
              (u) =>
                u.email.toLowerCase().includes(q) ||
                u.name.toLowerCase().includes(q) ||
                u.id.toLowerCase().includes(q),
            );
          }
          if (statusFilter && ["active", "banned", "deleting"].includes(statusFilter)) {
            items = items.filter((u) => u.lifecycleStatus === statusFilter);
          }

          return jsonResponse({ users: items, total: items.length });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    banUser: createAuthEndpoint(
      "/platform/users/:userId/ban",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { authCtx, actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.global.ban",
            targetType: "user",
            targetId: userId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          if (!reason) {
            throw new AppError("invalid_request", "全局封禁必须填写操作原因（记入不可篡改审计）");
          }
          if (userId === authCtx.user.id) {
            throw new AppError("conflict", "不能封禁当前正在操作的管理员本人");
          }

          const adapter = getAdapter(ctx);
          const targetUser = await adapter.findOne<{ id: string; role?: string | null }>({
            model: "user",
            where: [{ field: "id", value: userId }],
          });
          if (!targetUser) {
            throw new AppError("not_found", "目标用户不存在");
          }
          if (
            actor.platformRole === "operator" &&
            targetUser.role &&
            targetUser.role !== "user"
          ) {
            throw new AppError("forbidden", "Operator 无权封禁平台管理员账号");
          }

          await adapter.update({
            model: "user",
            where: [{ field: "id", value: userId }],
            update: { banned: true, banReason: reason, updatedAt: new Date() },
          });

          const revokedSessions = await revokeUserSessionsInD1(adapter, userId);
          await revokeUserAccessTokens(adapter, userId);
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId,
            eventType: "account_banned",
            pairwiseSecret: getPairwiseSecret(options),
            reason,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.global.ban",
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            snapshot: {
              revokedSessions,
              outboxEventsEnqueued: outboxIds.length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            banned: true,
            userId,
            reason,
            revokedSessions,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    unbanUser: createAuthEndpoint(
      "/platform/users/:userId/unban",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.global.unban",
            targetType: "user",
            targetId: userId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          if (!reason) {
            throw new AppError("invalid_request", "解除全局封禁必须填写操作原因");
          }

          const adapter = getAdapter(ctx);
          const targetUser = await adapter.findOne<{ id: string }>({
            model: "user",
            where: [{ field: "id", value: userId }],
          });
          if (!targetUser) throw new AppError("not_found", "目标用户不存在");

          await adapter.update({
            model: "user",
            where: [{ field: "id", value: userId }],
            update: { banned: false, banReason: null, banExpires: null, updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.global.unban",
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ banned: false, userId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    blockUserInTenant: createAuthEndpoint(
      "/platform/users/:userId/tenant-block",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          if (!tenantId) {
            throw new AppError("invalid_request", "租户级阻断必须指定 tenantId");
          }
          if (!reason) {
            throw new AppError("invalid_request", "租户级阻断必须填写操作原因");
          }

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.tenant.block",
            targetType: "user",
            targetId: userId,
            tenantId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) =>
              a.platformRole === "super_admin" ||
              a.platformRole === "operator" ||
              canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const [targetUser, tenant] = await Promise.all([
            adapter.findOne<{ id: string }>({ model: "user", where: [{ field: "id", value: userId }] }),
            adapter.findOne<{ id: string; name: string }>({
              model: "cidTenant",
              where: [{ field: "id", value: tenantId }],
            }),
          ]);
          if (!targetUser) throw new AppError("not_found", "目标用户不存在");
          if (!tenant) throw new AppError("not_found", "目标租户不存在");

          const now = new Date();
          // 1. 将租户成员置为 suspended
          const membership = await adapter.findOne<{ id: string }>({
            model: "cidTenantMembership",
            where: [
              { field: "tenantId", value: tenantId },
              { field: "userId", value: userId },
            ],
          });
          if (membership) {
            await adapter.update({
              model: "cidTenantMembership",
              where: [{ field: "id", value: membership.id }],
              update: { status: "suspended", removedAt: now },
            });
          } else {
            await adapter.create({
              model: "cidTenantMembership",
              data: {
                tenantId,
                userId,
                status: "suspended",
                joinedAt: null,
                removedAt: now,
              },
            });
          }

          // 2. 仅对该租户下所有站点写入 cidClientUserBlock 并撤销 access token
          const tenantSites = await adapter.findMany<{ id: string; clientId: string }>({
            model: "cidTenantSite",
            where: [{ field: "tenantId", value: tenantId }],
            limit: 200,
          });
          for (const site of tenantSites) {
            const existingBlock = await adapter.findOne<{ id: string }>({
              model: "cidClientUserBlock",
              where: [
                { field: "clientId", value: site.clientId },
                { field: "userId", value: userId },
              ],
            });
            if (existingBlock) {
              await adapter.update({
                model: "cidClientUserBlock",
                where: [{ field: "id", value: existingBlock.id }],
                update: { blockedBy: actor.userId, reason, revokedAt: null },
              });
            } else {
              await adapter.create({
                model: "cidClientUserBlock",
                data: {
                  clientId: site.clientId,
                  userId,
                  blockedBy: actor.userId,
                  reason,
                  createdAt: now,
                  revokedAt: null,
                },
              });
            }
            await revokeUserAccessTokens(adapter, userId, site.clientId);
          }

          // 3. 仅向目标租户下站点入队 tenant_blocked outbox（省略 sid，不影响其他租户！）
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId,
            eventType: "tenant_blocked",
            pairwiseSecret: getPairwiseSecret(options),
            tenantId,
            reason,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.tenant.block",
            tenantId,
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            snapshot: {
              affectedSites: tenantSites.length,
              outboxEventsEnqueued: outboxIds.length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            blocked: true,
            userId,
            tenantId,
            affectedSites: tenantSites.length,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    unblockUserInTenant: createAuthEndpoint(
      "/platform/users/:userId/tenant-unblock",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          if (!tenantId) throw new AppError("invalid_request", "缺少 tenantId");
          if (!reason) throw new AppError("invalid_request", "解除租户阻断必须填写操作原因");

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.tenant.unblock",
            targetType: "user",
            targetId: userId,
            tenantId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) =>
              a.platformRole === "super_admin" ||
              a.platformRole === "operator" ||
              canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const now = new Date();
          const membership = await adapter.findOne<{ id: string }>({
            model: "cidTenantMembership",
            where: [
              { field: "tenantId", value: tenantId },
              { field: "userId", value: userId },
            ],
          });
          if (membership) {
            await adapter.update({
              model: "cidTenantMembership",
              where: [{ field: "id", value: membership.id }],
              update: { status: "active", removedAt: null },
            });
          }

          const tenantSites = await adapter.findMany<{ clientId: string }>({
            model: "cidTenantSite",
            where: [{ field: "tenantId", value: tenantId }],
            limit: 200,
          });
          for (const site of tenantSites) {
            await adapter.updateMany({
              model: "cidClientUserBlock",
              where: [
                { field: "clientId", value: site.clientId },
                { field: "userId", value: userId },
              ],
              update: { revokedAt: now },
            });
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.tenant.unblock",
            tenantId,
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ blocked: false, userId, tenantId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    listTombstones: createAuthEndpoint(
      "/platform/tombstones",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录");
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台级管理员可查询墓碑记录");
          }

          const identifierTypeParam = (readQueryParam(ctx, "identifierType") ?? "").trim().toLowerCase();
          const probeValue = (readQueryParam(ctx, "value") ?? "").trim();

          const rows = await adapter.findMany<{
            id: string;
            identifierType: string;
            identifierHmac: string;
            createdAt: Date | string;
            expiresAt: Date | string;
          }>({ model: "cidDeletedIdentityTombstone", limit: 500 });

          const nowMs = Date.now();
          let filtered = rows.sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));

          if (identifierTypeParam && ["email", "phone", "unionid"].includes(identifierTypeParam)) {
            filtered = filtered.filter((r) => r.identifierType === identifierTypeParam);
          }

          let probeResult: { matched: boolean; identifierType: string; expiresAt?: string } | null = null;
          if (probeValue) {
            const type: TombstoneIdentifierType =
              identifierTypeParam === "phone" || identifierTypeParam === "unionid"
                ? identifierTypeParam
                : "email";
            const secret = getTombstoneSecret(options, getAppSecret(ctx, options));
            const hmac = await computeTombstoneHmac(type, probeValue, secret);
            const hit = rows.find((r) => r.identifierHmac === hmac);
            probeResult = hit
              ? {
                  matched: toEpochMs(hit.expiresAt) > nowMs,
                  identifierType: hit.identifierType,
                  expiresAt: toIsoString(hit.expiresAt),
                }
              : { matched: false, identifierType: type };
            filtered = hit ? [hit] : [];
          }

          return jsonResponse({
            tombstones: filtered.map((r) => ({
              id: r.id,
              identifierType: r.identifierType,
              identifierHmacPrefix: `${r.identifierHmac.slice(0, 16)}…`,
              createdAt: toIsoString(r.createdAt),
              expiresAt: toIsoString(r.expiresAt),
              expired: toEpochMs(r.expiresAt) <= nowMs,
            })),
            probe: probeResult,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // C. 后台会话管理与安全事件 Outbox / 回执 / 手动重投（FR-B16 / FR-B28 / FR-B42 / FR-B43）
    // =========================================================================

  };
}

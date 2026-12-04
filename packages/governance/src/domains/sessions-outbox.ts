import { createAuthEndpoint } from "@better-auth/core/api";
import {
AppError
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
enqueueUserSecurityEvents,revokeUserAccessTokens,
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
getAdapter,getPairwiseSecret,getRequestHeaders,jsonResponse,readJsonBody,
readParam,
readQueryParam,
requireAdminWrite,
resolveTargetPoolAdapter,
type PoolRow,
} from "./shared.ts";

export function buildSessionAndOutboxEndpoints(options: GovernancePluginOptions = {}) {
  return {
    listPlatformSessions: createAuthEndpoint(
      "/platform/sessions",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录");
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);

          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();
          const userIdFilter = (readQueryParam(ctx, "userId") ?? "").trim();
          const poolIdParam = (readQueryParam(ctx, "poolId") ?? "").trim();
          const tenantIdParam = (readQueryParam(ctx, "tenantId") ?? "").trim();

          let scopedTenantId: string | null = tenantIdParam || null;
          if (!actor.isPlatformAdmin) {
            if (options.poolContext && options.poolContext.mode !== "platform") {
              if (
                (tenantIdParam && tenantIdParam !== options.poolContext.tenantId) ||
                (poolIdParam && poolIdParam !== options.poolContext.poolId)
              ) {
                throw new AppError("forbidden", "禁止跨租户或跨用户池查看会话");
              }
              scopedTenantId = options.poolContext.tenantId;
            }
            if (poolIdParam) {
              const targetPool = await adapter.findOne<PoolRow>({
                model: "cidUserPool",
                where: [{ field: "id", value: poolIdParam }],
              });
              if (!targetPool || !canAccessTenant(actor, targetPool.tenantId, "read")) {
                throw new AppError("forbidden", "无权查看该用户池活跃会话");
              }
              scopedTenantId = targetPool.tenantId;
            } else if (scopedTenantId) {
              if (!canAccessTenant(actor, scopedTenantId, "read")) {
                throw new AppError("forbidden", "禁止跨租户查看活跃会话");
              }
            } else {
              throw new AppError("forbidden", "仅平台级管理员可查看全局活跃会话");
            }
          }

          let allowedPoolIds: string[] | null = null;
          if (poolIdParam) {
            allowedPoolIds = [poolIdParam];
          } else if (scopedTenantId) {
            const tenantPools = await adapter.findMany<PoolRow>({
              model: "cidUserPool",
              where: [{ field: "tenantId", value: scopedTenantId }],
              limit: 200,
            });
            allowedPoolIds = tenantPools.map((p) => p.id);
            if (allowedPoolIds.length === 0) {
              return jsonResponse({ sessions: [], total: 0 });
            }
          } else if (options.poolContext && options.poolContext.mode !== "platform") {
            allowedPoolIds = [options.poolContext.poolId];
          }

          type SessionQueryRow = {
            id: string;
            poolId?: string | null;
            userId: string;
            ipAddress?: string | null;
            userAgent?: string | null;
            createdAt: Date | string;
            expiresAt: Date | string;
          };
          type UserQueryRow = {
            id: string;
            poolId?: string | null;
            email: string;
            name: string;
          };

          const [sessions, users] = await Promise.all([
            options.db
              ? (() => {
                  const whereSql =
                    allowedPoolIds && allowedPoolIds.length > 0
                      ? `WHERE "poolId" IN (${allowedPoolIds.map(() => "?").join(", ")})`
                      : "";
                  const sql = `SELECT "id", "poolId", "userId", "ipAddress", "userAgent", "createdAt", "expiresAt" FROM "session" ${whereSql} ORDER BY "createdAt" DESC LIMIT 500`;
                  const stmt = options.db.prepare(sql);
                  return (allowedPoolIds && allowedPoolIds.length > 0
                    ? stmt.bind(...allowedPoolIds)
                    : stmt.bind()
                  )
                    .all<SessionQueryRow>()
                    .then((r) => r.results ?? []);
                })()
              : adapter.findMany<SessionQueryRow>({ model: "session", limit: 500 }),
            options.db
              ? (() => {
                  const whereSql =
                    allowedPoolIds && allowedPoolIds.length > 0
                      ? `WHERE "poolId" IN (${allowedPoolIds.map(() => "?").join(", ")})`
                      : "";
                  const sql = `SELECT "id", "poolId", "email", "name" FROM "user" ${whereSql} LIMIT 500`;
                  const stmt = options.db.prepare(sql);
                  return (allowedPoolIds && allowedPoolIds.length > 0
                    ? stmt.bind(...allowedPoolIds)
                    : stmt.bind()
                  )
                    .all<UserQueryRow>()
                    .then((r) => r.results ?? []);
                })()
              : adapter.findMany<UserQueryRow>({ model: "user", limit: 500 }),
          ]);

          const userMap = new Map(users.map((u) => [u.id, u]));
          const allowedPoolSet = allowedPoolIds ? new Set(allowedPoolIds) : null;
          const nowMs = Date.now();
          let items = sessions
            .filter((s) => !allowedPoolSet || (s.poolId && allowedPoolSet.has(s.poolId)))
            .filter((s) => toEpochMs(s.expiresAt) > nowMs)
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))
            .map((s) => {
              const u = userMap.get(s.userId);
              return {
                id: s.id,
                poolId: s.poolId ?? u?.poolId ?? null,
                userId: s.userId,
                userEmail: u?.email ?? "",
                userName: u?.name ?? "",
                ipAddress: s.ipAddress ?? null,
                userAgent: s.userAgent ?? null,
                isCurrent: s.id === authCtx.session.id,
                createdAt: toIsoString(s.createdAt),
                expiresAt: toIsoString(s.expiresAt),
              };
            });

          if (userIdFilter) {
            items = items.filter((s) => s.userId === userIdFilter);
          }
          if (q) {
            items = items.filter(
              (s) =>
                s.id.toLowerCase().includes(q) ||
                s.userEmail.toLowerCase().includes(q) ||
                s.userName.toLowerCase().includes(q) ||
                (s.ipAddress ?? "").toLowerCase().includes(q),
            );
          }

          return jsonResponse({ sessions: items, total: items.length });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    forceRevokeSession: createAuthEndpoint(
      "/platform/sessions/:sessionId/revoke",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const sessionId = readParam(ctx, "sessionId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "admin_forced_logout";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "session.force_revoke",
            targetType: "session",
            targetId: sessionId,
            requireStepUp: false,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          const adapter = getAdapter(ctx);
          let session = await adapter.findOne<{ id: string; userId: string; poolId?: string | null }>({
            model: "session",
            where: [{ field: "id", value: sessionId }],
          });
          if (!session && options.db) {
            const res = await options.db
              .prepare(`SELECT "id", "userId", "poolId" FROM "session" WHERE "id" = ? LIMIT 1`)
              .bind(sessionId)
              .all<{ id: string; userId: string; poolId?: string | null }>();
            session = res.results?.[0] ?? null;
          }
          if (!session) throw new AppError("not_found", "会话不存在或已失效");

          const sessionPoolAdapter = resolveTargetPoolAdapter(options, adapter, session.poolId);
          if (
            !options.getPoolAdapter &&
            options.db &&
            session.poolId &&
            options.poolContext &&
            session.poolId !== options.poolContext.poolId
          ) {
            await options.db.prepare(`DELETE FROM "session" WHERE "id" = ?`).bind(sessionId).run?.();
          } else {
            await sessionPoolAdapter.delete({
              model: "session",
              where: [{ field: "id", value: sessionId }],
            });
          }

          // 单会话撤销：带 sid（FR-B42）
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId: session.userId,
            eventType: "session_revoked",
            pairwiseSecret: getPairwiseSecret(options),
            sid: sessionId,
            poolId: session.poolId ?? options.poolContext?.poolId ?? null,
            poolContext: options.poolContext,
            getPoolAdapter: options.getPoolAdapter,
            reason,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "session.force_revoke",
            poolId: session.poolId ?? options.poolContext?.poolId ?? null,
            targetType: "session",
            targetId: sessionId,
            result: "success",
            reason,
            snapshot: { targetUserId: session.userId, outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            revoked: true,
            sessionId,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    revokeAllUserSessions: createAuthEndpoint(
      "/platform/users/:userId/sessions/revoke-all",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "admin_revoke_all_sessions";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.sessions.revoke_all",
            targetType: "user",
            targetId: userId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          const adapter = getAdapter(ctx);
          let targetPoolId: string | null = options.poolContext?.poolId ?? null;
          let revokedCount = 0;
          if (options.db) {
            const uRes = await options.db
              .prepare(`SELECT "poolId" FROM "user" WHERE "id" = ? LIMIT 1`)
              .bind(userId)
              .all<{ poolId?: string | null }>()
              .catch(() => ({ results: [] }));
            targetPoolId = uRes.results?.[0]?.poolId ?? targetPoolId;
          }
          const targetPoolAdapter = resolveTargetPoolAdapter(options, adapter, targetPoolId);
          if (
            !options.getPoolAdapter &&
            options.db &&
            targetPoolId &&
            options.poolContext &&
            targetPoolId !== options.poolContext.poolId
          ) {
            const delRes = await options.db
              .prepare(`DELETE FROM "session" WHERE "userId" = ?`)
              .bind(userId)
              .run?.();
            revokedCount = delRes?.meta?.changes ?? 0;
            await options.db
              .prepare(`UPDATE "oauthAccessToken" SET "revoked" = ? WHERE "userId" = ?`)
              .bind(new Date().toISOString(), userId)
              .run?.();
          } else {
            revokedCount = await revokeUserSessionsInD1(targetPoolAdapter, userId);
            await revokeUserAccessTokens(targetPoolAdapter, userId);
          }
          // 全部会话撤销：不传 sid（省略 sid，踢全设备）
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId,
            eventType: "session_revoked",
            pairwiseSecret: getPairwiseSecret(options),
            sid: null,
            poolId: targetPoolId,
            poolContext: options.poolContext,
            getPoolAdapter: options.getPoolAdapter,
            reason,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.sessions.revoke_all",
            poolId: targetPoolId,
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            snapshot: { revokedCount, outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            revoked: true,
            userId,
            revokedCount,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    listOutboxEvents: createAuthEndpoint(
      "/platform/events/outbox",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录");
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台级管理员可查看事件 Outbox 与回执");
          }

          const statusFilter = (readQueryParam(ctx, "status") ?? "").trim().toLowerCase();
          const eventTypeFilter = (readQueryParam(ctx, "eventType") ?? "").trim().toLowerCase();
          const clientIdFilter = (readQueryParam(ctx, "clientId") ?? "").trim();
          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();
          const minLatencyRaw = readQueryParam(ctx, "minLatencyMs");
          const minLatencyMs =
            minLatencyRaw !== null && minLatencyRaw !== "" && Number.isFinite(Number(minLatencyRaw))
              ? Number(minLatencyRaw)
              : null;

          const [outboxRows, receiptRows, sites] = await Promise.all([
            adapter.findMany<{
              id: string;
              eventType: string;
              clientId: string;
              payloadJson: string;
              attempts: number;
              nextAttemptAt: Date | string;
              status: string;
              createdAt: Date | string;
            }>({ model: "cidEventOutbox", limit: 500 }),
            adapter.findMany<{
              id: string;
              outboxId: string;
              clientId: string;
              status: string;
              latencyMs?: number | null;
              receivedAt: Date | string;
            }>({ model: "cidEventReceipt", limit: 1000 }),
            adapter.findMany<{ clientId: string; displayName: string }>({
              model: "cidTenantSite",
              limit: 500,
            }),
          ]);

          const siteNameMap = new Map(sites.map((s) => [s.clientId, s.displayName]));
          const receiptsByOutbox = new Map<
            string,
            Array<{
              id: string;
              outboxId: string;
              clientId: string;
              status: string;
              latencyMs: number | null;
              receivedAt: string;
            }>
          >();

          for (const r of receiptRows) {
            const list = receiptsByOutbox.get(r.outboxId) ?? [];
            list.push({
              id: r.id,
              outboxId: r.outboxId,
              clientId: r.clientId,
              status: r.status,
              latencyMs: typeof r.latencyMs === "number" ? r.latencyMs : null,
              receivedAt: toIsoString(r.receivedAt),
            });
            receiptsByOutbox.set(r.outboxId, list);
          }
          for (const list of receiptsByOutbox.values()) {
            list.sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
          }

          // 计算 M1（P95 延迟）与 M2（成功率）汇总指标
          const deliveredReceipts = receiptRows.filter((r) => r.status === "delivered");
          const latencies = deliveredReceipts
            .map((r) => r.latencyMs)
            .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0)
            .sort((a, b) => a - b);
          const p95LatencyMs =
            latencies.length > 0
              ? latencies[Math.min(latencies.length - 1, Math.max(0, Math.ceil(latencies.length * 0.95) - 1))]!
              : null;
          const successRate =
            receiptRows.length > 0
              ? Number((deliveredReceipts.length / receiptRows.length).toFixed(4))
              : null;

          let items = outboxRows
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))
            .map((row) => {
              const receipts = receiptsByOutbox.get(row.id) ?? [];
              const latestReceipt = receipts[0] ?? null;
              return {
                id: row.id,
                eventType: row.eventType,
                clientId: row.clientId,
                siteName: siteNameMap.get(row.clientId) ?? null,
                attempts: row.attempts,
                nextAttemptAt: toIsoString(row.nextAttemptAt),
                status: row.status,
                createdAt: toIsoString(row.createdAt),
                latestReceipt,
                receipts,
              };
            });

          if (statusFilter && ["pending", "delivered", "failed", "dead_letter"].includes(statusFilter)) {
            items = items.filter((i) => i.status === statusFilter);
          }
          if (eventTypeFilter) {
            items = items.filter((i) => i.eventType.toLowerCase() === eventTypeFilter);
          }
          if (clientIdFilter) {
            items = items.filter((i) => i.clientId === clientIdFilter);
          }
          if (minLatencyMs !== null) {
            items = items.filter(
              (i) => i.latestReceipt && (i.latestReceipt.latencyMs ?? 0) >= minLatencyMs,
            );
          }
          if (q) {
            items = items.filter(
              (i) =>
                i.id.toLowerCase().includes(q) ||
                i.clientId.toLowerCase().includes(q) ||
                (i.siteName ?? "").toLowerCase().includes(q) ||
                i.eventType.toLowerCase().includes(q),
            );
          }

          return jsonResponse({
            items,
            summary: {
              total: outboxRows.length,
              pending: outboxRows.filter((r) => r.status === "pending").length,
              delivered: outboxRows.filter((r) => r.status === "delivered").length,
              failed: outboxRows.filter((r) => r.status === "failed").length,
              deadLetter: outboxRows.filter((r) => r.status === "dead_letter").length,
              p95LatencyMs,
              successRate,
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    redeliverOutboxEvent: createAuthEndpoint(
      "/platform/events/outbox/:outboxId/redeliver",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const outboxId = readParam(ctx, "outboxId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "manual_redeliver";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "events.outbox.redeliver",
            targetType: "event_outbox",
            targetId: outboxId,
            requireStepUp: false,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          const adapter = getAdapter(ctx);
          const row = await adapter.findOne<{ id: string; clientId: string; status: string }>({
            model: "cidEventOutbox",
            where: [{ field: "id", value: outboxId }],
          });
          if (!row) {
            throw new AppError("not_found", "Outbox 事件不存在");
          }

          if (options.deliverOutboxById) {
            const delivery = await options.deliverOutboxById(outboxId, { force: true });
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "events.outbox.redeliver",
              targetType: "event_outbox",
              targetId: outboxId,
              result: delivery.status === "delivered" ? "success" : "error",
              reason: delivery.errorReason || reason,
              snapshot: {
                clientId: row.clientId,
                nextStatus: delivery.status,
                receiptStatus: delivery.receiptStatus,
                latencyMs: delivery.latencyMs,
              },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            return jsonResponse({ redelivered: true, ...delivery });
          }

          // 若未注入同步投递器，则重置为 pending 立即入队等待 Cron 投递
          await adapter.update({
            model: "cidEventOutbox",
            where: [{ field: "id", value: outboxId }],
            update: { status: "pending", attempts: 0, nextAttemptAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "events.outbox.redeliver",
            targetType: "event_outbox",
            targetId: outboxId,
            result: "success",
            reason,
            snapshot: { clientId: row.clientId, requeued: true },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            redelivered: true,
            outboxId,
            status: "pending",
            attempts: 0,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

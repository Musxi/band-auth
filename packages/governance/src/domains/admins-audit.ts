import { createAuthEndpoint } from "@better-auth/core/api";
import {
AppError
} from "@idp/contracts";
import { decodeAuditCursor, encodeAuditCursor, writeAuditLog } from "../audit.ts";
import { grantWorkspaceAdmin } from "./workspace-admin-grant.ts";
import {
canAccessTenant,getClientIp,safeParseJsonObject,
toEpochMs,
toIsoString,type GovernancePluginOptions
} from "../security.ts";
import {
errorResponse,getAdapter,getRequestHeaders,
guardWriteRequest,
jsonResponse,readJsonBody,
readParam,
readQueryParam,
requireSessionAndActor,resolveTargetPoolAdapter,type PoolRow,type SiteRow,type TenantRow
} from "./shared.ts";

export function buildAdminsAndAuditEndpoints(options: GovernancePluginOptions = {}) {
  return {
    listAdmins: createAuthEndpoint(
      "/platform/admins",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台角色可查看管理员与角色目录");
          }
          const adapter = getAdapter(ctx);
          const [users, tenantAdmins, tenants, sites] = await Promise.all([
            options.db
              ? options.db
                  .prepare(
                    `SELECT "id", "email", "name", "role", "twoFactorEnabled", "createdAt", "poolId" FROM "user" ORDER BY "createdAt" DESC LIMIT 500`,
                  )
                  .bind()
                  .all<{
                    id: string;
                    email: string;
                    name: string;
                    role?: string | null;
                    twoFactorEnabled?: boolean | number | null;
                    createdAt: Date | string;
                    poolId?: string | null;
                  }>()
                  .then((r) => r.results ?? [])
              : adapter.findMany<{
                  id: string;
                  email: string;
                  name: string;
                  role?: string | null;
                  twoFactorEnabled?: boolean | number | null;
                  createdAt: Date | string;
                  poolId?: string | null;
                }>({ model: "user", limit: 500 }),
            adapter.findMany<{
              id: string;
              tenantId: string;
              siteId?: string | null;
              userId: string;
              role: string;
              grantedBy: string;
              revokedAt?: Date | string | null;
              createdAt: Date | string;
            }>({ model: "cidTenantAdmin", limit: 500 }),
            adapter.findMany<TenantRow>({ model: "cidTenant", limit: 500 }),
            adapter.findMany<SiteRow>({ model: "cidTenantSite", limit: 500 }),
          ]);

          const userMap = new Map(users.map((u) => [u.id, u]));
          const tenantMap = new Map(tenants.map((t) => [t.id, t]));
          const siteMap = new Map(sites.map((s) => [s.id, s]));

          const platformAdmins = users
            .filter((u) => ["super_admin", "admin", "operator", "auditor"].includes((u.role ?? "").toLowerCase()))
            .map((u) => ({
              userId: u.id,
              email: u.email,
              name: u.name,
              role: u.role === "admin" ? "super_admin" : u.role,
              twoFactorEnabled: Boolean(u.twoFactorEnabled),
              createdAt: toIsoString(u.createdAt),
            }));

          const scopedAdmins = tenantAdmins
            .filter((g) => !g.revokedAt)
            .map((g) => {
              const u = userMap.get(g.userId);
              const t = tenantMap.get(g.tenantId);
              const s = g.siteId ? siteMap.get(g.siteId) : null;
              return {
                id: g.id,
                userId: g.userId,
                email: u?.email ?? "",
                name: u?.name ?? "",
                twoFactorEnabled: Boolean(u?.twoFactorEnabled),
                role: g.role,
                tenantId: g.tenantId,
                tenantName: t?.name ?? g.tenantId,
                siteId: g.siteId ?? null,
                siteName: s?.displayName ?? null,
                grantedBy: g.grantedBy,
                createdAt: toIsoString(g.createdAt),
              };
            });

          return jsonResponse({
            platformAdmins,
            scopedAdmins,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    grantAdmin: createAuthEndpoint(
      "/platform/admins",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "admin.role.grant",
            targetType: "admin_role",
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const adapter = getAdapter(ctx);
          const role = typeof body.role === "string" ? body.role.trim() : "";
          const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
          const userIdInput = typeof body.userId === "string" ? body.userId.trim() : "";

          const poolIdInput = typeof body.poolId === "string" ? body.poolId.trim() : "";

          type TargetUserRow = { id: string; email: string; role?: string | null; poolId?: string | null };
          let targetUser: TargetUserRow | null = userIdInput
            ? await adapter.findOne<TargetUserRow>({
                model: "user",
                where: [{ field: "id", value: userIdInput }],
              })
            : email
              ? await adapter.findOne<TargetUserRow>({
                  model: "user",
                  where: [{ field: "email", value: email }],
                })
              : null;

          if (!targetUser && options.db) {
            if (userIdInput) {
              const res = await options.db
                .prepare(`SELECT "id", "email", "role", "poolId" FROM "user" WHERE "id" = ? LIMIT 1`)
                .bind(userIdInput)
                .all<TargetUserRow>();
              targetUser = res.results?.[0] ?? null;
            } else if (email) {
              const sql = poolIdInput
                ? `SELECT "id", "email", "role", "poolId" FROM "user" WHERE "email" = ? AND "poolId" = ? LIMIT 1`
                : `SELECT "id", "email", "role", "poolId" FROM "user" WHERE "email" = ? LIMIT 1`;
              const stmt = options.db.prepare(sql);
              const res = await (poolIdInput ? stmt.bind(email, poolIdInput) : stmt.bind(email)).all<TargetUserRow>();
              targetUser = res.results?.[0] ?? null;
            }
          }

          if (!targetUser) {
            throw new AppError("not_found", "未找到目标用户，请先确保该用户已注册");
          }

          const now = new Date();
          if (["super_admin", "operator", "auditor", "user"].includes(role)) {
            // 防止降级最后一名 super_admin
            if (
              (targetUser.role === "super_admin" || targetUser.role === "admin") &&
              role !== "super_admin"
            ) {
              const allUsers = await adapter.findMany<{ id: string; role?: string | null }>({
                model: "user",
                limit: 500,
              });
              const superCount = allUsers.filter(
                (u) => u.role === "super_admin" || u.role === "admin",
              ).length;
              if (superCount <= 1) {
                throw new AppError("conflict", "不能降级平台最后一名 Super Admin");
              }
            }

            const roleAdapter = resolveTargetPoolAdapter(options, adapter, targetUser.poolId);
            if (
              !options.getPoolAdapter &&
              options.db &&
              targetUser.poolId &&
              options.poolContext &&
              targetUser.poolId !== options.poolContext.poolId
            ) {
              await options.db
                .prepare(`UPDATE "user" SET "role" = ?, "updatedAt" = ? WHERE "id" = ?`)
                .bind(role, now.toISOString(), targetUser.id)
                .run?.();
            } else {
              await roleAdapter.update({
                model: "user",
                where: [{ field: "id", value: targetUser.id }],
                update: { role, updatedAt: now },
              });
            }

            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "admin.role.grant",
              targetType: "user",
              targetId: targetUser.id,
              result: "success",
              reason: typeof body.reason === "string" ? body.reason : null,
              snapshot: { targetUserId: targetUser.id, role },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });

            return jsonResponse({ granted: true, scope: "platform", userId: targetUser.id, role }, 201);
          }

          if (role === "tenant_admin" || role === "site_admin") {
            const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
            const siteId = typeof body.siteId === "string" && body.siteId.trim() ? body.siteId.trim() : null;
            if (!tenantId) {
              throw new AppError("invalid_request", "授予租户或站点角色必须提供 tenantId");
            }
            const tenant = await adapter.findOne<TenantRow>({
              model: "cidTenant",
              where: [{ field: "id", value: tenantId }],
            });
            if (!tenant) throw new AppError("not_found", "目标租户不存在");

            let siteRow: SiteRow | null = null;
            if (role === "site_admin") {
              if (!siteId) {
                throw new AppError("invalid_request", "授予 site_admin 必须提供 siteId");
              }
              siteRow = await adapter.findOne<SiteRow>({
                model: "cidTenantSite",
                where: [{ field: "id", value: siteId }],
              });
              if (!siteRow || siteRow.tenantId !== tenantId) {
                throw new AppError("site_mismatch", "目标站点不存在或不属于指定租户");
              }
              // P0-1 约束：单站管理员候选集上限 10 人（含 tenant_admin + 本站 site_admin），防止反查超上限失效
              const [existingClientGrants, existingTenantAdmins] = await Promise.all([
                adapter.findMany<{ userId: string; revokedAt?: Date | string | null }>({
                  model: "cidClientAdminGrant",
                  where: [{ field: "clientId", value: siteRow.clientId }],
                  limit: 20,
                }),
                adapter.findMany<{
                  userId: string;
                  siteId?: string | null;
                  role: string;
                  revokedAt?: Date | string | null;
                }>({
                  model: "cidTenantAdmin",
                  where: [{ field: "tenantId", value: tenantId }],
                  limit: 20,
                }),
              ]);
              const activeCandidates = new Set<string>();
              for (const g of existingClientGrants) {
                if (!g.revokedAt) activeCandidates.add(g.userId);
              }
              for (const ta of existingTenantAdmins) {
                if (
                  !ta.revokedAt &&
                  ((ta.role === "tenant_admin" && !ta.siteId) ||
                    (ta.role === "site_admin" && ta.siteId === siteRow.id))
                ) {
                  activeCandidates.add(ta.userId);
                }
              }
              if (!activeCandidates.has(targetUser.id) && activeCandidates.size >= 10) {
                throw new AppError(
                  "conflict",
                  "该站点有效管理员候选集已达上限（10 人），请先撤销旧授权后再添加",
                );
              }
            }

            if (role === "tenant_admin") {
              const grantId = await grantWorkspaceAdmin({
                db: options.db,
                tenantId,
                actor,
                targetUser,
                reason: typeof body.reason === "string" ? body.reason : null,
                requestIp: getClientIp(getRequestHeaders(ctx)),
              });
              return jsonResponse(
                { granted: true, scope: role, grantId, userId: targetUser.id, tenantId, siteId: null },
                201,
              );
            }

            const createdGrant = await adapter.create<{ id: string }>({
              model: "cidTenantAdmin",
              data: {
                tenantId,
                siteId,
                userId: targetUser.id,
                role,
                grantedBy: actor.userId,
                revokedAt: null,
                createdAt: now,
              },
            });
            const grantId = createdGrant.id;

            // 若为 site_admin，同步写入 cidClientAdminGrant（支持 P0-1 候选集反查）
            if (siteRow) {
              const existingClientGrant = await adapter.findOne<{ id: string }>({
                model: "cidClientAdminGrant",
                where: [
                  { field: "clientId", value: siteRow.clientId },
                  { field: "userId", value: targetUser.id },
                ],
              });
              if (existingClientGrant) {
                await adapter.update({
                  model: "cidClientAdminGrant",
                  where: [{ field: "id", value: existingClientGrant.id }],
                  update: { revokedAt: null, grantedBy: actor.userId },
                });
              } else {
                await adapter.create({
                  model: "cidClientAdminGrant",
                  data: {
                    clientId: siteRow.clientId,
                    userId: targetUser.id,
                    grantedBy: actor.userId,
                    visibleFieldsJson: null,
                    revokedAt: null,
                  },
                });
              }
            }

            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "admin.role.grant",
              tenantId,
              siteId,
              targetType: "tenant_admin",
              targetId: grantId,
              result: "success",
              reason: typeof body.reason === "string" ? body.reason : null,
              snapshot: { targetUserId: targetUser.id, role, tenantId, siteId },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });

            return jsonResponse(
              { granted: true, scope: role, grantId, userId: targetUser.id, tenantId, siteId },
              201,
            );
          }

          throw new AppError(
            "invalid_request",
            "role 仅允许 super_admin / operator / auditor / tenant_admin / site_admin / user",
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    revokeAdmin: createAuthEndpoint(
      "/platform/admins/:grantId",
      { method: "DELETE", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const grantId = readParam(ctx, "grantId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "admin.role.revoke",
            targetType: "tenant_admin",
            targetId: grantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const adapter = getAdapter(ctx);
          const grant = await adapter.findOne<{
            id: string;
            tenantId: string;
            siteId?: string | null;
            userId: string;
            role: string;
          }>({
            model: "cidTenantAdmin",
            where: [{ field: "id", value: grantId }],
          });
          if (!grant) {
            throw new AppError("not_found", "授权记录不存在");
          }

          const now = new Date();
          await adapter.update({
            model: "cidTenantAdmin",
            where: [{ field: "id", value: grantId }],
            update: { revokedAt: now },
          });

          if (grant.siteId) {
            const site = await adapter.findOne<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "id", value: grant.siteId }],
            });
            if (site) {
              await adapter.updateMany({
                model: "cidClientAdminGrant",
                where: [
                  { field: "clientId", value: site.clientId },
                  { field: "userId", value: grant.userId },
                ],
                update: { revokedAt: now },
              });
            }
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "admin.role.revoke",
            tenantId: grant.tenantId,
            siteId: grant.siteId ?? null,
            targetType: "tenant_admin",
            targetId: grantId,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: { revokedUserId: grant.userId, role: grant.role },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ revoked: true, grantId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 14. 审计日志只读游标分页（GET /platform/audit-logs，FR-B29）
    // =========================================================================
    listAuditLogs: createAuthEndpoint(
      "/platform/audit-logs",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看审计日志");
          }

          const adapter = getAdapter(ctx);
          const rawLimit = Number(readQueryParam(ctx, "limit") ?? 20);
          const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 20;
          const cursorRaw = readQueryParam(ctx, "cursor");
          const cursor = cursorRaw ? decodeAuditCursor(cursorRaw) : null;
          const actionFilter = readQueryParam(ctx, "action")?.trim() || null;
          const resultFilter = readQueryParam(ctx, "result")?.trim() || null;
          const tenantFilter = readQueryParam(ctx, "tenantId")?.trim() || null;
          const poolFilter = readQueryParam(ctx, "poolId")?.trim() || null;
          const siteFilter = readQueryParam(ctx, "siteId")?.trim() || null;
          const actorIdFilter = readQueryParam(ctx, "actorId")?.trim() || null;
          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();

          const allowedTenantIds = [
            ...new Set(
              actor.tenantGrants
                .filter((g) => g.role === "tenant_admin" && g.siteId === null)
                .map((g) => g.tenantId),
            ),
          ];
          const allowedSiteIds = [
            ...new Set(
              actor.tenantGrants
                .filter((g) => g.role === "site_admin" && g.siteId)
                .map((g) => g.siteId!),
            ),
          ];

          if (!actor.isPlatformAdmin) {
            if (tenantFilter && !canAccessTenant(actor, tenantFilter, "read")) {
              throw new AppError("forbidden", "禁止跨租户查看审计日志");
            }
            if (siteFilter) {
              const targetSite = await adapter.findOne<SiteRow>({
                model: "cidTenantSite",
                where: [{ field: "id", value: siteFilter }],
              });
              if (
                !targetSite ||
                (!allowedTenantIds.includes(targetSite.tenantId) &&
                  !allowedSiteIds.includes(targetSite.id))
              ) {
                throw new AppError("forbidden", "无权查看该站点的审计日志");
              }
            }
            if (poolFilter) {
              const targetPool = await adapter.findOne<PoolRow>({
                model: "cidUserPool",
                where: [{ field: "id", value: poolFilter }],
              });
              if (!targetPool || !canAccessTenant(actor, targetPool.tenantId, "read")) {
                throw new AppError("forbidden", "禁止跨租户或越权查看该用户池审计日志");
              }
            }
          }

          const effectivePoolFilter =
            options.poolContext && options.poolContext.mode !== "platform"
              ? options.poolContext.poolId
              : poolFilter;
          const effectiveTenantFilter =
            options.poolContext && options.poolContext.mode !== "platform"
              ? options.poolContext.tenantId
              : tenantFilter;
          if (
            options.poolContext &&
            options.poolContext.mode !== "platform" &&
            !actor.isPlatformAdmin &&
            !canAccessTenant(actor, options.poolContext.tenantId, "read")
          ) {
            throw new AppError("forbidden", "无权查看当前租户审计日志");
          }

          type AuditRow = {
            id: string;
            actorId?: string | null;
            actorRole?: string | null;
            action: string;
            tenantId?: string | null;
            poolId?: string | null;
            siteId?: string | null;
            targetType: string;
            targetId?: string | null;
            result: string;
            reason?: string | null;
            targetSnapshotJson?: string | null;
            createdAt: Date | string;
          };

          let page: AuditRow[] = [];
          let hasMore = false;

          if (options.db) {
            // 真数据库参数化游标分页下推（支持任意数据规模，不截断历史记录）
            const whereClauses: string[] = [];
            const bindings: unknown[] = [];

            if (!actor.isPlatformAdmin) {
              const scopeParts: string[] = [];
              if (allowedTenantIds.length > 0) {
                scopeParts.push(`"tenantId" IN (${allowedTenantIds.map(() => "?").join(", ")})`);
                bindings.push(...allowedTenantIds);
              }
              if (allowedSiteIds.length > 0) {
                scopeParts.push(`"siteId" IN (${allowedSiteIds.map(() => "?").join(", ")})`);
                bindings.push(...allowedSiteIds);
              }
              if (scopeParts.length === 0) {
                return jsonResponse({ items: [], nextCursor: null, hasMore: false, limit });
              }
              whereClauses.push(`(${scopeParts.join(" OR ")})`);
            }

            if (actionFilter) {
              whereClauses.push(`"action" = ?`);
              bindings.push(actionFilter);
            }
            if (resultFilter) {
              whereClauses.push(`"result" = ?`);
              bindings.push(resultFilter);
            }
            if (effectiveTenantFilter) {
              whereClauses.push(`"tenantId" = ?`);
              bindings.push(effectiveTenantFilter);
            }
            if (effectivePoolFilter) {
              whereClauses.push(`"poolId" = ?`);
              bindings.push(effectivePoolFilter);
            }
            if (siteFilter) {
              whereClauses.push(`"siteId" = ?`);
              bindings.push(siteFilter);
            }
            if (actorIdFilter) {
              whereClauses.push(`"actorId" = ?`);
              bindings.push(actorIdFilter);
            }
            if (q) {
              const likePattern = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
              whereClauses.push(
                `(lower("action") LIKE ? ESCAPE '\\' OR lower(coalesce("actorId", '')) LIKE ? ESCAPE '\\' OR lower(coalesce("actorRole", '')) LIKE ? ESCAPE '\\' OR lower("targetType") LIKE ? ESCAPE '\\' OR lower(coalesce("targetId", '')) LIKE ? ESCAPE '\\' OR lower(coalesce("reason", '')) LIKE ? ESCAPE '\\' OR lower(coalesce("targetSnapshotJson", '')) LIKE ? ESCAPE '\\')`,
              );
              bindings.push(
                likePattern,
                likePattern,
                likePattern,
                likePattern,
                likePattern,
                likePattern,
                likePattern,
              );
            }
            if (cursor) {
              whereClauses.push(`("createdAt" < ? OR ("createdAt" = ? AND "id" < ?))`);
              bindings.push(cursor.createdAtIso, cursor.createdAtIso, cursor.id);
            }

            const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
            const sql = `SELECT "id", "actorId", "actorRole", "action", "tenantId", "poolId", "siteId", "targetType", "targetId", "result", "reason", "targetSnapshotJson", "createdAt" FROM "cidAuditLog" ${whereSql} ORDER BY "createdAt" DESC, "id" DESC LIMIT ?`;
            bindings.push(limit + 1);

            const queryResult = await options.db.prepare(sql).bind(...bindings).all<AuditRow>();
            const rows = queryResult.results ?? [];
            hasMore = rows.length > limit;
            page = rows.slice(0, limit);
          } else {
            const allRows = await adapter.findMany<AuditRow>({
              model: "cidAuditLog",
              limit: 1000,
              sortBy: { field: "createdAt", direction: "desc" },
            });

            const sorted = [...allRows].sort((a, b) => {
              const diff = toEpochMs(b.createdAt) - toEpochMs(a.createdAt);
              if (diff !== 0) return diff;
              return b.id.localeCompare(a.id);
            });

            const allowedTenantSet = new Set(allowedTenantIds);
            const allowedSiteSet = new Set(allowedSiteIds);

            const filtered = sorted.filter((row) => {
              if (!actor.isPlatformAdmin) {
                const okByTenant = Boolean(row.tenantId && allowedTenantSet.has(row.tenantId));
                const okBySite = Boolean(row.siteId && allowedSiteSet.has(row.siteId));
                if (!okByTenant && !okBySite) return false;
              }
              if (actionFilter && row.action !== actionFilter) return false;
              if (resultFilter && row.result !== resultFilter) return false;
              if (effectiveTenantFilter && row.tenantId !== effectiveTenantFilter) return false;
              if (effectivePoolFilter && row.poolId !== effectivePoolFilter) return false;
              if (siteFilter && row.siteId !== siteFilter) return false;
              if (actorIdFilter && row.actorId !== actorIdFilter) return false;
              if (q) {
                const hay = [
                  row.action,
                  row.actorId ?? "",
                  row.actorRole ?? "",
                  row.targetType,
                  row.targetId ?? "",
                  row.reason ?? "",
                  row.targetSnapshotJson ?? "",
                ]
                  .join(" ")
                  .toLowerCase();
                if (!hay.includes(q)) return false;
              }
              if (cursor) {
                const rowIso = toIsoString(row.createdAt);
                if (rowIso > cursor.createdAtIso) return false;
                if (rowIso === cursor.createdAtIso && row.id.localeCompare(cursor.id) >= 0) return false;
              }
              return true;
            });

            page = filtered.slice(0, limit);
            hasMore = filtered.length > limit;
          }

          const last = page[page.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeAuditCursor(
                  toEpochMs(last.createdAt),
                  last.id,
                  typeof last.createdAt === "string" ? last.createdAt : toIsoString(last.createdAt),
                )
              : null;

          return jsonResponse({
            items: page.map((r) => ({
              id: r.id,
              actorId: r.actorId ?? null,
              actorRole: r.actorRole ?? null,
              action: r.action,
              tenantId: r.tenantId ?? null,
              poolId: r.poolId ?? null,
              siteId: r.siteId ?? null,
              targetType: r.targetType,
              targetId: r.targetId ?? null,
              result: r.result,
              reason: r.reason ?? null,
              targetSnapshot: safeParseJsonObject(r.targetSnapshotJson),
              createdAt: toIsoString(r.createdAt),
            })),
            nextCursor,
            hasMore,
            limit,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

import { createAuthEndpoint } from "@better-auth/core/api";
import {
resolveActorUserId,
AppError,
type BlindMatchResult
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
generateRandomId,resolveSectorIdentifier,verifyStoredClientSecretValue
} from "../crypto.ts";
import {
canAccessSite,getClientIp,
parseBasicCredentials,safeParseJsonArray,toIsoString,type GovernancePluginOptions
} from "../security.ts";
import {
computeSubForSite,
errorResponse,getAdapter,getPairwiseSecret,
getRequestHeaders,
guardWriteRequest,
jsonResponse,loadSiteBundle,readJsonBody,
readParam,requireSessionAndActor,
resolveTargetPoolAdapter,
} from "./shared.ts";

function assertSiteInPoolContext(
  site: { poolId?: string | null },
  options: GovernancePluginOptions,
): void {
  const poolCtx = options.poolContext;
  if (poolCtx && poolCtx.mode !== "platform" && site.poolId && site.poolId !== poolCtx.poolId) {
    throw new AppError("pool_mismatch", "禁止跨用户池访问站点目录");
  }
}

export function buildSiteDirectoryEndpoints(options: GovernancePluginOptions = {}) {
  const dailyBlindQuota = options.blindMatchDailyQuota ?? 200;
  return {
    blindMatchSiteUser: createAuthEndpoint(
      "/platform/sites/:siteId/blind-match",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);
          assertSiteInPoolContext(bundle.site, options);
          assertSiteInPoolContext(bundle.site, options);
          const headers = getRequestHeaders(ctx);
          const ipAddress = getClientIp(headers);

          let auditActorId: string;
          let auditActorRole: string;

          // 支持两种认证方式：① 浏览器管理员会话（校验 Origin + RBAC + 2FA）；② 租户机对机 Basic Auth + actorSub 反查
          const basic = parseBasicCredentials(headers);
          if (basic) {
            if (basic.clientId !== bundle.site.clientId) {
              await writeAuditLog(adapter, {
                actorId: `client:${basic.clientId}`,
                actorRole: "tenant_client",
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: "cross_client_basic_auth",
                ipAddress,
              });
              throw new AppError("forbidden", "Basic 凭据与目标站点不匹配");
            }
            const secretOk = await verifyStoredClientSecretValue(
              basic.clientSecret,
              bundle.client.clientSecret ?? "",
            );
            if (!secretOk || bundle.client.disabled) {
              await writeAuditLog(adapter, {
                actorId: `client:${bundle.site.clientId}`,
                actorRole: "tenant_client",
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: bundle.client.disabled ? "client_disabled" : "invalid_client_secret",
                ipAddress,
              });
              throw new AppError("unauthorized", "客户端凭据无效或站点已停用");
            }
            const actorSub = typeof body.actorSub === "string" ? body.actorSub.trim() : "";
            if (!actorSub) {
              await writeAuditLog(adapter, {
                actorId: `client:${bundle.site.clientId}`,
                actorRole: "tenant_client",
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: "missing_actor_sub",
                ipAddress,
              });
              throw new AppError("unauthorized", "机对机调用盲匹配必须提供 actorSub");
            }
            // 使用 P0-1 候选集全量常量时间反查 actorSub 对应管理员（聚合站点管理员与租户管理员）
            const [grants, tenantAdmins] = await Promise.all([
              adapter.findMany<{ userId: string; revokedAt?: Date | string | null }>({
                model: "cidClientAdminGrant",
                where: [{ field: "clientId", value: bundle.site.clientId }],
                limit: 20,
              }),
              adapter.findMany<{
                userId: string;
                siteId?: string | null;
                role: string;
                revokedAt?: Date | string | null;
              }>({
                model: "cidTenantAdmin",
                where: [{ field: "tenantId", value: bundle.tenant.id }],
                limit: 20,
              }),
            ]);
            const candidateSet = new Set<string>();
            for (const g of grants) {
              if (!g.revokedAt) candidateSet.add(g.userId);
            }
            for (const ta of tenantAdmins) {
              if (
                !ta.revokedAt &&
                ((ta.role === "tenant_admin" && !ta.siteId) ||
                  (ta.role === "site_admin" && ta.siteId === bundle.site.id))
              ) {
                candidateSet.add(ta.userId);
              }
            }
            const activeUserIds = [...candidateSet];
            const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
            const sector = resolveSectorIdentifier({
              poolSlug: bundle.pool?.slug ?? null,
              tenantSlug: bundle.tenant.slug,
              redirectUri: redirectUris[0] ?? "https://localhost/callback",
              subScope: bundle.effectivePolicy.subScope,
            });
            const precomputed = new Map<string, string>();
            for (const uid of activeUserIds) {
              const { sub } = await computeSubForSite({
                userId: uid,
                tenantSlug: bundle.tenant.slug,
                poolSlug: bundle.pool?.slug ?? null,
                redirectUris,
                subStrategy: bundle.site.subStrategy,
                subScope: bundle.effectivePolicy.subScope,
                pairwiseSecret: getPairwiseSecret(options),
              });
              precomputed.set(uid, sub);
            }
            const resolvedUserId = resolveActorUserId(
              actorSub,
              activeUserIds.map((userId) => ({ userId, sector })),
              { derive: (uid) => precomputed.get(uid) ?? "" },
            );
            if (!resolvedUserId) {
              await writeAuditLog(adapter, {
                actorId: `client:${bundle.site.clientId}`,
                actorRole: "tenant_client",
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason:
                  activeUserIds.length > 10
                    ? "actor_candidates_exceed_limit"
                    : "actor_sub_not_authorized",
                ipAddress,
              });
              throw new AppError("forbidden", "actorSub 未被授予该站点管理员权限");
            }
            auditActorId = resolvedUserId;
            auditActorRole = "site_admin";
          } else {
            const { actor } = await guardWriteRequest({
              ctx,
              options,
              action: "site.blind_match",
              targetType: "site",
              targetId: bundle.site.id,
              tenantId: bundle.site.tenantId,
              siteId: bundle.site.id,
              checkRole: (a) =>
                canAccessSite(
                  a,
                  {
                    tenantId: bundle.site.tenantId,
                    siteId: bundle.site.id,
                    clientId: bundle.site.clientId,
                  },
                  "write",
                ),
            });
            auditActorId = actor.userId;
            auditActorRole = actor.effectiveRole;
          }

          const identifierType = body.identifierType === "phone" ? "phone" : "email";
          const value = typeof body.value === "string" ? body.value.trim() : "";
          if (!value) {
            throw new AppError("invalid_request", "请提供待匹配的邮箱或手机号");
          }

          // 每日配额原子自增与检查（默认 200 次/天，FR-B24；优先走 D1 SQL 原子 UPSERT 防并发超额）
          const dayKey = new Date().toISOString().slice(0, 10);
          const now = new Date();
          let usedQuota = 0;

          if (options.db) {
            const quotaRes = await options.db
              .prepare(
                `INSERT INTO "cidBlindMatchQuota" ("id", "clientId", "dayKey", "count", "updatedAt")
                 VALUES (?, ?, ?, 1, ?)
                 ON CONFLICT ("clientId", "dayKey") DO UPDATE
                 SET "count" = "cidBlindMatchQuota"."count" + 1,
                     "updatedAt" = excluded."updatedAt"
                 WHERE "cidBlindMatchQuota"."count" < ?
                 RETURNING "count"`,
              )
              .bind(
                generateRandomId("bmq"),
                bundle.site.clientId,
                dayKey,
                now.toISOString(),
                dailyBlindQuota,
              )
              .all<{ count: number }>();

            const row = quotaRes.results?.[0];
            if (!row || typeof row.count !== "number") {
              await writeAuditLog(adapter, {
                actorId: auditActorId,
                actorRole: auditActorRole,
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: "daily_quota_exceeded",
                snapshot: { dayKey, count: dailyBlindQuota, limit: dailyBlindQuota },
                ipAddress,
              });
              throw new AppError("rate_limited", "该站点今日盲匹配查询已达每日配额上限");
            }
            usedQuota = row.count;
          } else {
            const quotaRow = await adapter.findOne<{ id: string; count: number }>({
              model: "cidBlindMatchQuota",
              where: [
                { field: "clientId", value: bundle.site.clientId },
                { field: "dayKey", value: dayKey },
              ],
            });
            const currentCount = quotaRow?.count ?? 0;
            if (currentCount >= dailyBlindQuota) {
              await writeAuditLog(adapter, {
                actorId: auditActorId,
                actorRole: auditActorRole,
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: "daily_quota_exceeded",
                snapshot: { dayKey, count: currentCount, limit: dailyBlindQuota },
                ipAddress,
              });
              throw new AppError("rate_limited", "该站点今日盲匹配查询已达每日配额上限");
            }
            if (quotaRow) {
              await adapter.update({
                model: "cidBlindMatchQuota",
                where: [{ field: "id", value: quotaRow.id }],
                update: { count: currentCount + 1, updatedAt: now },
              });
            } else {
              await adapter.create({
                model: "cidBlindMatchQuota",
                data: {
                  clientId: bundle.site.clientId,
                  dayKey,
                  count: 1,
                  updatedAt: now,
                },
              });
            }
            usedQuota = currentCount + 1;
          }

          const poolAdapter = resolveTargetPoolAdapter(options, adapter, bundle.site.poolId);
          let user: { id: string; email?: string; phoneNumber?: string } | null = null;
          if (options.getPoolAdapter && bundle.site.poolId) {
            user =
              identifierType === "email"
                ? await poolAdapter.findOne<{ id: string; email: string }>({
                    model: "user",
                    where: [{ field: "email", value: value.toLowerCase() }],
                  })
                : await poolAdapter.findOne<{ id: string; phoneNumber?: string }>({
                    model: "user",
                    where: [{ field: "phoneNumber", value }],
                  }).catch(() => null);
          } else if (options.db && bundle.site.poolId) {
            const sql =
              identifierType === "email"
                ? `SELECT "id", "email" FROM "user" WHERE "email" = ? AND "poolId" = ? LIMIT 1`
                : `SELECT "id", "phoneNumber" FROM "user" WHERE "phoneNumber" = ? AND "poolId" = ? LIMIT 1`;
            const val = identifierType === "email" ? value.toLowerCase() : value;
            const res = await options.db
              .prepare(sql)
              .bind(val, bundle.site.poolId)
              .all<{ id: string; email?: string; phoneNumber?: string }>()
              .catch(() => ({ results: [] }));
            user = res.results?.[0] ?? null;
          } else {
            user =
              identifierType === "email"
                ? await adapter.findOne<{ id: string; email: string }>({
                    model: "user",
                    where: [{ field: "email", value: value.toLowerCase() }],
                  })
                : await adapter.findOne<{ id: string; phoneNumber?: string }>({
                    model: "user",
                    where: [{ field: "phoneNumber", value }],
                  }).catch(() => null);
          }

          let result: BlindMatchResult = { matched: false };

          if (user) {
            // 仅命中对本站有有效授权记录的用户
            const grant = await adapter.findOne<{
              status: string;
              grantedAt: Date | string;
              revokedAt?: Date | string | null;
            }>({
              model: "cidSiteGrant",
              where: [
                { field: "siteId", value: bundle.site.id },
                { field: "userId", value: user.id },
              ],
            });
            const consent =
              !grant || grant.status !== "active" || grant.revokedAt
                ? await poolAdapter.findOne<{ createdAt: Date | string }>({
                    model: "oauthConsent",
                    where: [
                      { field: "clientId", value: bundle.site.clientId },
                      { field: "userId", value: user.id },
                    ],
                  })
                : null;

            const authorizedAt =
              grant && grant.status === "active" && !grant.revokedAt
                ? toIsoString(grant.grantedAt)
                : consent
                  ? toIsoString(consent.createdAt)
                  : null;

            if (authorizedAt) {
              const { sub } = await computeSubForSite({
                userId: user.id,
                tenantSlug: bundle.tenant.slug,
                poolSlug: bundle.pool?.slug ?? null,
                redirectUris: safeParseJsonArray(bundle.client.redirectUris),
                subStrategy: bundle.site.subStrategy,
                subScope: bundle.effectivePolicy.subScope,
                pairwiseSecret: getPairwiseSecret(options),
              });
              result = {
                matched: true,
                sub,
                authorizedAt,
              };
            }
          }

          await writeAuditLog(adapter, {
            actorId: auditActorId,
            actorRole: auditActorRole,
            action: "site.blind_match",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "site",
            targetId: bundle.site.id,
            result: "success",
            snapshot: {
              identifierType,
              ...(identifierType === "email" ? { email: value } : { phone: value }),
              matched: result.matched,
            },
            ipAddress,
          });

          return jsonResponse({
            ...result,
            quota: { used: usedQuota, limit: dailyBlindQuota, dayKey },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 10. 站点授权用户脱敏视图（GET /platform/sites/:siteId/users，FR-B24）
    // =========================================================================
    listSiteUsers: createAuthEndpoint(
      "/platform/sites/:siteId/users",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const { actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);
          assertSiteInPoolContext(bundle.site, options);

          if (
            !canAccessSite(
              actor,
              {
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                clientId: bundle.site.clientId,
              },
              "read",
            )
          ) {
            throw new AppError("forbidden", "无权查看该站点授权用户");
          }

          const poolAdapter = resolveTargetPoolAdapter(options, adapter, bundle.site.poolId);
          const [grants, consents, allClaims] = await Promise.all([
            adapter.findMany<{
              userId: string;
              status: string;
              grantedAt: Date | string;
              revokedAt?: Date | string | null;
            }>({
              model: "cidSiteGrant",
              where: [{ field: "siteId", value: bundle.site.id }],
              limit: 200,
            }),
            poolAdapter.findMany<{ userId?: string | null; createdAt: Date | string }>({
              model: "oauthConsent",
              where: [{ field: "clientId", value: bundle.site.clientId }],
              limit: 200,
            }),
            adapter.findMany<{ userId: string; claimName: string; valueJson: string }>({
              model: "cidUserSiteClaim",
              where: [{ field: "clientId", value: bundle.site.clientId }],
              limit: 1000,
            }),
          ]);

          const authMap = new Map<string, string>();
          for (const g of grants) {
            if (g.status === "active" && !g.revokedAt) {
              authMap.set(g.userId, toIsoString(g.grantedAt));
            }
          }
          for (const c of consents) {
            if (c.userId && !authMap.has(c.userId)) {
              authMap.set(c.userId, toIsoString(c.createdAt));
            }
          }

          const claimsByUser = new Map<string, Record<string, unknown>>();
          for (const row of allClaims) {
            const bucket = claimsByUser.get(row.userId) ?? {};
            try {
              bucket[row.claimName] = JSON.parse(row.valueJson);
            } catch {
              bucket[row.claimName] = row.valueJson;
            }
            claimsByUser.set(row.userId, bucket);
          }

          const isPairwiseMasked =
            bundle.site.subStrategy === "pairwise" && !actor.isPlatformAdmin;
          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);

          const users = [];
          for (const [userId, authorizedAt] of authMap.entries()) {
            const { sub } = await computeSubForSite({
              userId,
              tenantSlug: bundle.tenant.slug,
              poolSlug: bundle.pool?.slug ?? null,
              redirectUris,
              subStrategy: bundle.site.subStrategy,
              subScope: bundle.effectivePolicy.subScope,
              pairwiseSecret: getPairwiseSecret(options),
            });

            if (isPairwiseMasked) {
              // FR-B24：pairwise 站点对站点/租户管理员严格脱敏，不返回 email/phone/name/userId
              users.push({
                sub,
                authorizedAt,
                claims: claimsByUser.get(userId) ?? {},
              });
            } else {
              let userRow: {
                id: string;
                email: string;
                name: string;
                emailVerified?: boolean | number;
              } | null = null;
              if (options.getPoolAdapter && bundle.site.poolId) {
                userRow = await poolAdapter.findOne<{
                  id: string;
                  email: string;
                  name: string;
                  emailVerified?: boolean | number;
                }>({
                  model: "user",
                  where: [{ field: "id", value: userId }],
                });
              } else if (options.db && bundle.site.poolId) {
                const res = await options.db
                  .prepare(
                    `SELECT "id", "email", "name", "emailVerified" FROM "user" WHERE "id" = ? AND "poolId" = ? LIMIT 1`,
                  )
                  .bind(userId, bundle.site.poolId)
                  .all<{ id: string; email: string; name: string; emailVerified?: boolean | number }>()
                  .catch(() => ({ results: [] }));
                userRow = res.results?.[0] ?? null;
              } else {
                userRow = await adapter.findOne<{
                  id: string;
                  email: string;
                  name: string;
                  emailVerified?: boolean | number;
                }>({
                  model: "user",
                  where: [{ field: "id", value: userId }],
                });
              }
              users.push({
                sub,
                authorizedAt,
                claims: claimsByUser.get(userId) ?? {},
                ...(actor.isPlatformAdmin && userRow
                  ? {
                      userId: userRow.id,
                      email: userRow.email,
                      name: userRow.name,
                      emailVerified: Boolean(userRow.emailVerified),
                    }
                  : {}),
              });
            }
          }

          return jsonResponse({
            siteId: bundle.site.id,
            subStrategy: bundle.site.subStrategy,
            subScope: bundle.effectivePolicy.subScope,
            masked: isPairwiseMasked,
            users,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 11. subScope 派生与候选集反查验证（POST /platform/sites/:siteId/sub-resolve，FR-B54 / P0-1）
    // =========================================================================
    resolveSiteSubject: createAuthEndpoint(
      "/platform/sites/:siteId/sub-resolve",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);
          assertSiteInPoolContext(bundle.site, options);

          const { actor } = await requireSessionAndActor(ctx);
          if (
            !canAccessSite(
              actor,
              {
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                clientId: bundle.site.clientId,
              },
              "read",
            )
          ) {
            throw new AppError("forbidden", "无权访问该站点 sub 派生接口");
          }

          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
          const subScope = bundle.effectivePolicy.subScope;

          if (typeof body.userId === "string" && body.userId.trim()) {
            // 仅平台管理员可按内部 userId 正向派生
            if (!actor.isPlatformAdmin) {
              throw new AppError("forbidden", "仅平台管理员允许按 userId 正向派生 sub");
            }
            const derived = await computeSubForSite({
              userId: body.userId.trim(),
              tenantSlug: bundle.tenant.slug,
              poolSlug: bundle.pool?.slug ?? null,
              redirectUris,
              subStrategy: bundle.site.subStrategy,
              subScope,
              pairwiseSecret: getPairwiseSecret(options),
            });
            return jsonResponse({
              siteId: bundle.site.id,
              tenantId: bundle.tenant.id,
              subStrategy: bundle.site.subStrategy,
              subScope,
              sector: derived.sector,
              sub: derived.sub,
            });
          }

          if (typeof body.actorSub === "string" && body.actorSub.trim()) {
            // P0-1 候选集反查：取 cidClientAdminGrant + cidTenantAdmin 候选人（上限 10）全量常量时间比对
            const [clientGrants, tenantAdmins] = await Promise.all([
              adapter.findMany<{ userId: string; revokedAt?: Date | string | null }>({
                model: "cidClientAdminGrant",
                where: [{ field: "clientId", value: bundle.site.clientId }],
                limit: 20,
              }),
              adapter.findMany<{
                userId: string;
                siteId?: string | null;
                role: string;
                revokedAt?: Date | string | null;
              }>({
                model: "cidTenantAdmin",
                where: [{ field: "tenantId", value: bundle.tenant.id }],
                limit: 20,
              }),
            ]);
            const candidateIds = new Set<string>();
            for (const g of clientGrants) {
              if (!g.revokedAt) candidateIds.add(g.userId);
            }
            for (const ta of tenantAdmins) {
              if (!ta.revokedAt && (ta.role === "tenant_admin" || ta.siteId === bundle.site.id)) {
                candidateIds.add(ta.userId);
              }
            }
            const list = [...candidateIds];
            const sector = resolveSectorIdentifier({
              poolSlug: bundle.pool?.slug ?? null,
              tenantSlug: bundle.tenant.slug,
              redirectUri: redirectUris[0] ?? "https://localhost/callback",
              subScope,
            });
            const derivedMap = new Map<string, string>();
            for (const uid of list) {
              const { sub } = await computeSubForSite({
                userId: uid,
                tenantSlug: bundle.tenant.slug,
                poolSlug: bundle.pool?.slug ?? null,
                redirectUris,
                subStrategy: bundle.site.subStrategy,
                subScope,
                pairwiseSecret: getPairwiseSecret(options),
              });
              derivedMap.set(uid, sub);
            }
            const matchedUserId = resolveActorUserId(
              body.actorSub.trim(),
              list.map((userId) => ({ userId, sector })),
              { derive: (uid) => derivedMap.get(uid) ?? "" },
            );

            return jsonResponse({
              matched: matchedUserId !== null,
              candidateCount: list.length,
              subScope,
              // 仅平台管理员可见还原后的内部 userId，租户侧只返回是否匹配
              ...(actor.isPlatformAdmin && matchedUserId ? { userId: matchedUserId } : {}),
            });
          }

          throw new AppError("invalid_request", "请提供 userId 或 actorSub");
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 12. 站点 Claim 定义与租户机对机读写接口（FR-B44）
    // =========================================================================
  };
}

import { createAuthEndpoint } from "@better-auth/core/api";
import {
AppError,normalizeSubScope,type SilentSso,
type SubScope
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
isSilentSso,
isSubScope,resolveEffectivePolicy
} from "../policy.ts";
import {
canAccessSite,
canAccessTenant,getClientIp,resolveActorAccess,resolveAuthenticatedSession,toIsoString,validateWriteOrigin,type GovernancePluginOptions
} from "../security.ts";
import { ensureTenantDefaultPool, formatPoolSummary } from "./pools.ts";
import {
errorResponse,
formatSiteSummary,
getAdapter,getRequestHeaders,
guardWriteRequest,
jsonResponse,
loadPlatformPolicy,mapSitePolicyRow,
mapTenantPolicyRow,
readJsonBody,
readParam,
readQueryParam,
requireSessionAndActor,resolveTargetPoolAdapter,type OAuthClientRow,
type PoolRow,
type SitePolicyRow,
type SiteRow,
type TenantPolicyRow,
type TenantRow
} from "./shared.ts";

export function buildTenantEndpoints(options: GovernancePluginOptions = {}) {
  return {
    listTenants: createAuthEndpoint(
      "/platform/tenants",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看租户列表");
          }
          const adapter = getAdapter(ctx);
          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();

          const [tenants, sites, policies, platformPolicy] = await Promise.all([
            adapter.findMany<TenantRow>({
              model: "cidTenant",
              limit: 500,
              sortBy: { field: "createdAt", direction: "desc" },
            }),
            adapter.findMany<SiteRow>({ model: "cidTenantSite", limit: 1000 }),
            adapter.findMany<TenantPolicyRow>({ model: "cidTenantPolicy", limit: 500 }),
            loadPlatformPolicy(adapter),
          ]);

          const policyByTenant = new Map(policies.map((p) => [p.tenantId, p]));
          const filtered = tenants
            .filter((t) => canAccessTenant(actor, t.id, "read"))
            .filter((t) => !q || t.name.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q));

          return jsonResponse({
            tenants: filtered.map((t) => {
              const tenantSites = sites.filter((s) => s.tenantId === t.id && !s.deletedAt);
              const tPolicy = mapTenantPolicyRow(policyByTenant.get(t.id) ?? null);
              const effective = resolveEffectivePolicy({ platform: platformPolicy, tenant: tPolicy });
              return {
                id: t.id,
                name: t.name,
                slug: t.slug,
                status: t.status,
                siteCount: tenantSites.length,
                activeSiteCount: tenantSites.filter((s) => s.status === "active").length,
                effectivePolicy: effective,
                createdAt: toIsoString(t.createdAt),
                updatedAt: toIsoString(t.updatedAt),
              };
            }),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    createTenant: createAuthEndpoint(
      "/platform/tenants",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.create",
            targetType: "tenant",
            requireStepUp: false,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const name = typeof body.name === "string" ? body.name.trim() : "";
          const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
          if (name.length < 2 || name.length > 80) {
            throw new AppError("invalid_request", "租户名称长度需在 2~80 个字符之间");
          }
          if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) {
            throw new AppError("invalid_request", "租户 slug 仅允许小写字母、数字与连字符（3~50 字符）");
          }

          const adapter = getAdapter(ctx);
          const dup = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "slug", value: slug }],
          });
          if (dup) {
            throw new AppError("conflict", `租户 slug "${slug}" 已存在`);
          }

          const platformPolicy = await loadPlatformPolicy(adapter);
          const subScope: SubScope =
            body.subScope !== undefined
              ? isSubScope(body.subScope)
                ? normalizeSubScope(body.subScope)
                : (() => {
                    throw new AppError("invalid_request", "subScope 仅允许 pool / app（兼容 tenant / site）");
                  })()
              : normalizeSubScope(platformPolicy.subScope);
          const silentSso: SilentSso =
            body.silentSso !== undefined
              ? isSilentSso(body.silentSso)
                ? body.silentSso
                : (() => {
                    throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask");
                  })()
              : platformPolicy.silentSso;

          const now = new Date();
          const createdTenant = await adapter.create<{ id: string }>({
            model: "cidTenant",
            data: {
              name,
              slug,
              status: "active",
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            },
          });
          const tenantId = createdTenant.id;

          await adapter.create({
            model: "cidTenantPolicy",
            data: {
              tenantId,
              loginMethodsJson: null,
              requireRealEmail: platformPolicy.requireRealEmail,
              sessionTtl: null,
              claimPolicyJson: null,
              silentSso,
              subScope,
              updatedBy: actor.userId,
              updatedAt: now,
            },
          });

          // ADR-004：创建租户时自动建立默认主池 main（默认关闭自主注册）
          const defaultPool = await ensureTenantDefaultPool(adapter, tenantId, {
            subScope,
            signupEnabled: false,
          });

          // 可选：指定初始 tenant_admin
          if (typeof body.initialAdminUserId === "string" && body.initialAdminUserId.trim()) {
            const adminUser = await adapter.findOne<{ id: string }>({
              model: "user",
              where: [{ field: "id", value: body.initialAdminUserId.trim() }],
            });
            if (adminUser) {
              await adapter.create({
                model: "cidTenantAdmin",
                data: {
                  tenantId,
                  siteId: null,
                  userId: adminUser.id,
                  role: "tenant_admin",
                  grantedBy: actor.userId,
                  revokedAt: null,
                  createdAt: now,
                },
              });
            }
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.create",
            tenantId,
            targetType: "tenant",
            targetId: tenantId,
            result: "success",
            snapshot: { name, slug, subScope, silentSso },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              tenant: {
                id: tenantId,
                name,
                slug,
                status: "active",
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
              },
              policy: {
                tenantId,
                subScope,
                silentSso,
                requireRealEmail: platformPolicy.requireRealEmail,
                loginMethods: null,
              },
              defaultPool: formatPoolSummary(defaultPool),
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    selfSignupTenant: createAuthEndpoint(
      "/platform/tenants/self-signup",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const adapter = getAdapter(ctx);
          const headers = getRequestHeaders(ctx);
          const ipAddress = getClientIp(headers);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", "写请求来源校验失败（Origin / Sec-Fetch-Site 不被信任）");
          }

          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) {
            throw new AppError("unauthorized", "请先登录后再申请自助开通租户");
          }
          const actor = await resolveActorAccess(adapter, authCtx.user);

          if (!actor.isPlatformAdmin) {
            const settings = await adapter.findOne<{ tenantSelfSignup?: boolean | number | null }>({
              model: "cidPlatformSettings",
              where: [{ field: "key", value: "default" }],
            });
            if (!Boolean(settings?.tenantSelfSignup)) {
              await writeAuditLog(adapter, {
                actorId: actor.userId,
                actorRole: actor.effectiveRole,
                action: "tenant.self_signup",
                poolId: options.poolContext?.poolId ?? null,
                targetType: "platform_settings",
                targetId: "default",
                result: "denied",
                reason: "tenant_self_signup_disabled",
                ipAddress,
              });
              throw new AppError("tenant_self_signup_disabled", "平台未开放租户自助开户");
            }
          }

          const body = await readJsonBody(ctx);
          const name = typeof body.name === "string" ? body.name.trim() : "";
          const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
          if (name.length < 2 || name.length > 80) {
            throw new AppError("invalid_request", "租户名称长度需在 2~80 个字符之间");
          }
          if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) {
            throw new AppError("invalid_request", "租户 slug 仅允许小写字母、数字与连字符（3~50 字符）");
          }

          const dup = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "slug", value: slug }],
          });
          if (dup) {
            throw new AppError("conflict", `租户 slug "${slug}" 已存在`);
          }

          const platformPolicy = await loadPlatformPolicy(adapter);
          const now = new Date();
          const createdTenant = await adapter.create<{ id: string }>({
            model: "cidTenant",
            data: {
              name,
              slug,
              status: "active",
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            },
          });
          const tenantId = createdTenant.id;

          await adapter.create({
            model: "cidTenantPolicy",
            data: {
              tenantId,
              loginMethodsJson: null,
              requireRealEmail: platformPolicy.requireRealEmail,
              sessionTtl: null,
              claimPolicyJson: null,
              silentSso: platformPolicy.silentSso,
              subScope: platformPolicy.subScope,
              updatedBy: actor.userId,
              updatedAt: now,
            },
          });

          const defaultPool = await ensureTenantDefaultPool(adapter, tenantId, {
            subScope: platformPolicy.subScope,
            signupEnabled: false,
          });

          await adapter.create({
            model: "cidTenantAdmin",
            data: {
              tenantId,
              siteId: null,
              userId: actor.userId,
              role: "tenant_admin",
              grantedBy: actor.userId,
              revokedAt: null,
              createdAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.self_signup",
            tenantId,
            poolId: options.poolContext?.poolId ?? null,
            targetType: "tenant",
            targetId: tenantId,
            result: "success",
            snapshot: { name, slug },
            ipAddress,
          });

          return jsonResponse(
            {
              tenant: {
                id: tenantId,
                name,
                slug,
                status: "active",
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
              },
              defaultPool: formatPoolSummary(defaultPool),
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getTenantDetail: createAuthEndpoint(
      "/platform/tenants/:tenantId",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const { actor } = await requireSessionAndActor(ctx);
          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该租户详情");
          }

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const [platformPolicy, tenantPolicyRow, sites, pools] = await Promise.all([
            loadPlatformPolicy(adapter),
            adapter.findOne<TenantPolicyRow>({
              model: "cidTenantPolicy",
              where: [{ field: "tenantId", value: tenantId }],
            }),
            adapter.findMany<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 200,
            }),
            adapter.findMany<PoolRow>({
              model: "cidUserPool",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 200,
            }),
          ]);

          const visibleSites = sites.filter(
            (s) =>
              !s.deletedAt &&
              canAccessSite(
                actor,
                { tenantId: s.tenantId, siteId: s.id, clientId: s.clientId },
                "read",
              ),
          );

          const siteDetails = await Promise.all(
            visibleSites.map(async (s) => {
              const poolAdapter = resolveTargetPoolAdapter(options, adapter, s.poolId);
              const [client, sitePolicyRow] = await Promise.all([
                poolAdapter.findOne<OAuthClientRow>({
                  model: "oauthClient",
                  where: [{ field: "clientId", value: s.clientId }],
                }),
                adapter.findOne<SitePolicyRow>({
                  model: "cidSitePolicy",
                  where: [{ field: "siteId", value: s.id }],
                }),
              ]);
              const eff = resolveEffectivePolicy({
                platform: platformPolicy,
                tenant: mapTenantPolicyRow(tenantPolicyRow),
                site: mapSitePolicyRow(sitePolicyRow),
              });
              return formatSiteSummary(s, tenant, client, eff);
            }),
          );

          const tenantPolicy = mapTenantPolicyRow(tenantPolicyRow);
          const effectivePolicy = resolveEffectivePolicy({
            platform: platformPolicy,
            tenant: tenantPolicy,
          });

          return jsonResponse({
            tenant: {
              id: tenant.id,
              name: tenant.name,
              slug: tenant.slug,
              status: tenant.status,
              createdAt: toIsoString(tenant.createdAt),
              updatedAt: toIsoString(tenant.updatedAt),
            },
            policy: tenantPolicy,
            effectivePolicy,
            pools: pools.map((p) => formatPoolSummary(p)),
            sites: siteDetails,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateTenant: createAuthEndpoint(
      "/platform/tenants/:tenantId",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const body = await readJsonBody(ctx);
          const statusChangeRequested = typeof body.status === "string";

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: statusChangeRequested ? "tenant.status.update" : "tenant.update",
            targetType: "tenant",
            targetId: tenantId,
            tenantId,
            requireStepUp: statusChangeRequested,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          let nextName = tenant.name;
          if (body.name !== undefined) {
            if (typeof body.name !== "string") {
              throw new AppError("invalid_request", "租户名称必须为字符串");
            }
            const trimmedName = body.name.trim();
            if (trimmedName.length < 2 || trimmedName.length > 80) {
              throw new AppError("invalid_request", "租户名称长度需在 2~80 个字符之间");
            }
            nextName = trimmedName;
          }
          const nextStatus =
            typeof body.status === "string" ? body.status.trim() : tenant.status;
          if (!["active", "suspended", "deleted"].includes(nextStatus)) {
            throw new AppError("invalid_request", "租户状态仅允许 active / suspended / deleted");
          }

          const now = new Date();
          await adapter.update({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
            update: { name: nextName, status: nextStatus, updatedAt: now },
          });

          // FR-B22 租户状态机联动：停用/删除时同步禁用 OAuth Client、撤销已发 token 并写入 outbox
          if (nextStatus !== tenant.status) {
            const tenantSites = await adapter.findMany<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 200,
            });

            for (const s of tenantSites) {
              const poolAdapter = resolveTargetPoolAdapter(options, adapter, s.poolId);
              if (nextStatus === "suspended" || nextStatus === "deleted") {
                await adapter.update({
                  model: "cidTenantSite",
                  where: [{ field: "id", value: s.id }],
                  update: {
                    status: "disabled",
                    ...(nextStatus === "deleted" ? { deletedAt: now } : {}),
                    updatedAt: now,
                  },
                });
                await poolAdapter.update({
                  model: "oauthClient",
                  where: [{ field: "clientId", value: s.clientId }],
                  update: { disabled: true, updatedAt: now },
                });
                await poolAdapter.updateMany({
                  model: "oauthAccessToken",
                  where: [{ field: "clientId", value: s.clientId }],
                  update: { revoked: now },
                });
                await adapter.create({
                  model: "cidEventOutbox",
                  data: {
                    eventType: nextStatus === "deleted" ? "tenant_deleted" : "tenant_suspended",
                    clientId: s.clientId,
                    poolId: s.poolId ?? null,
                    payloadJson: JSON.stringify({ tenantId, siteId: s.id, status: nextStatus }),
                    attempts: 0,
                    nextAttemptAt: now,
                    status: "pending",
                    createdAt: now,
                  },
                });
              } else if (nextStatus === "active" && !s.deletedAt) {
                await adapter.update({
                  model: "cidTenantSite",
                  where: [{ field: "id", value: s.id }],
                  update: { status: "active", updatedAt: now },
                });
                await poolAdapter.update({
                  model: "oauthClient",
                  where: [{ field: "clientId", value: s.clientId }],
                  update: { disabled: false, updatedAt: now },
                });
              }
            }
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: statusChangeRequested ? "tenant.status.update" : "tenant.update",
            tenantId,
            targetType: "tenant",
            targetId: tenantId,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: { previousStatus: tenant.status, status: nextStatus, name: nextName },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            tenant: {
              id: tenantId,
              name: nextName,
              slug: tenant.slug,
              status: nextStatus,
              createdAt: toIsoString(tenant.createdAt),
              updatedAt: now.toISOString(),
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

  };
}

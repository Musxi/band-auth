import { parseLoginMethodsJson } from "../policy.ts";
import { checkLoginDescendants, requireCommonMethod } from "./login-policy-guard.ts";
/**
 * 租户用户池治理领域（ADR-004）：
 * - 租户下用户池 CRUD（新建池默认 signupEnabled: false）；
 * - 租户默认主池 `main` 自动保障；
 * - 站点建站选池/新建池与安全换池守卫。
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError, normalizeSubScope, type LoginMethod, type SubScope } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
  assertValidLoginMethods,
  isSubScope,
  normalizeLoginMethods,
  normalizePoolCapabilities,
  resolveEffectivePoolCapabilities as mergePoolCapabilities,
} from "../policy.ts";
import {
  canAccessTenant,
  getClientIp,
  safeParseJsonArray,
  safeParseJsonObject,
  toIsoString,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import { sanitizeBrandingPatch } from "./branding.ts";
import { assertPhoneOtpChannelReady } from "./sms-gateway.ts";
export { normalizeCorsOrigins, parseLoginUiMode } from "./site-ui-config.ts";
import {
  errorResponse,
  getAdapter,
  getRequestHeaders,
  guardWriteRequest,
  jsonResponse,
  loadPlatformPolicy,
  readJsonBody,
  readParam,
  requireSessionAndActor,
  resolveTargetPoolAdapter,
  type PoolRow,
  type SiteRow,
  type TenantRow,
} from "./shared.ts";

const POOL_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

export function validatePoolName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (name.length < 2 || name.length > 80) {
    throw new AppError("invalid_request", "用户池名称长度需在 2~80 个字符之间");
  }
  return name;
}

export function validatePoolSlug(raw: unknown): string {
  const slug = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (slug.length < 2 || slug.length > 50 || !POOL_SLUG_RE.test(slug)) {
    throw new AppError("invalid_request", "用户池 slug 仅允许小写字母、数字与连字符（2~50 字符）");
  }
  return slug;
}

/** 合并「平台能力上限 ∧ 用户池裁剪覆盖」后的有效能力开关 */
export function resolveEffectivePoolCapabilities(
  options: GovernancePluginOptions,
  pool?: Pick<PoolRow, "capabilitiesJson"> | null,
): Record<string, boolean> {
  return mergePoolCapabilities({
    platformCapabilities: options.capabilities,
    contextCapabilities: options.poolContext?.capabilities,
    poolCapabilitiesJson: pool?.capabilitiesJson,
  });
}

export function formatPoolSummary(
  pool: PoolRow,
  counts?: { siteCount?: number; domainCount?: number },
) {
  return {
    id: pool.id,
    tenantId: pool.tenantId,
    slug: pool.slug,
    name: pool.name,
    isDefault: Boolean(pool.isDefault),
    signupEnabled: Boolean(pool.signupEnabled),
    subScope: normalizeSubScope(pool.subScope),
    loginMethods: pool.loginMethodsJson ? safeParseJsonArray(pool.loginMethodsJson) : null,
    branding: safeParseJsonObject(pool.brandingJson),
    capabilities: safeParseJsonObject(pool.capabilitiesJson) as Record<string, boolean> | null,
    hasSmsGateway: Boolean(pool.smsGatewayJson),
    ...(counts?.siteCount !== undefined ? { siteCount: counts.siteCount } : {}),
    ...(counts?.domainCount !== undefined ? { domainCount: counts.domainCount } : {}),
    createdAt: toIsoString(pool.createdAt),
    updatedAt: toIsoString(pool.updatedAt),
  };
}

/** 创建用户池并校验同租户 slug 唯一性 */
export async function createUserPoolRecord(
  adapter: GenericAdapter,
  params: {
    tenantId: string;
    name: string;
    slug: string;
    isDefault?: boolean;
    signupEnabled?: boolean;
    subScope?: SubScope;
    loginMethods?: readonly LoginMethod[] | null;
    branding?: Record<string, unknown> | null;
  },
): Promise<PoolRow> {
  const existingPools = await adapter.findMany<PoolRow>({
    model: "cidUserPool",
    where: [{ field: "tenantId", value: params.tenantId }],
    limit: 200,
  });
  if (existingPools.some((p) => p.slug === params.slug)) {
    throw new AppError("conflict", `该租户下用户池 slug "${params.slug}" 已存在`);
  }

  const now = new Date();
  return adapter.create<PoolRow>({
    model: "cidUserPool",
    data: {
      tenantId: params.tenantId,
      slug: params.slug,
      name: params.name,
      isDefault: Boolean(params.isDefault),
      signupEnabled: Boolean(params.signupEnabled ?? false),
      subScope: normalizeSubScope(params.subScope ?? "pool"),
      loginMethodsJson: params.loginMethods ? JSON.stringify(params.loginMethods) : null,
      brandingJson: params.branding ? JSON.stringify(params.branding) : null,
      createdAt: now,
      updatedAt: now,
    },
  });
}

/** 确保租户存在默认主池 `main`（默认关闭自主注册），缺失时自动补建 */
export async function ensureTenantDefaultPool(
  adapter: GenericAdapter,
  tenantId: string,
  opts: { subScope?: SubScope; signupEnabled?: boolean } = {},
): Promise<PoolRow> {
  const pools = await adapter.findMany<PoolRow>({
    model: "cidUserPool",
    where: [{ field: "tenantId", value: tenantId }],
    limit: 200,
  });
  const found = pools.find((p) => Boolean(p.isDefault)) ?? pools.find((p) => p.slug === "main");
  if (found) return found;

  return createUserPoolRecord(adapter, {
    tenantId,
    name: "默认主池",
    slug: "main",
    isDefault: true,
    signupEnabled: opts.signupEnabled ?? false,
    subScope: opts.subScope ?? "pool",
  });
}

/** 新建站点时解析目标用户池：支持 poolId、newPool 或缺省挂默认主池 */
export async function resolvePoolForNewSite(
  adapter: GenericAdapter,
  params: {
    tenantId: string;
    poolId?: unknown;
    newPool?: unknown;
    defaultSubScope?: SubScope;
  },
): Promise<PoolRow> {
  const rawPoolId = typeof params.poolId === "string" ? params.poolId.trim() : "";
  const hasNewPool = params.newPool !== undefined && params.newPool !== null;
  if (rawPoolId && hasNewPool) {
    throw new AppError("invalid_request", "poolId 与 newPool 不能同时传入");
  }

  if (rawPoolId) {
    const pool = await adapter.findOne<PoolRow>({
      model: "cidUserPool",
      where: [{ field: "id", value: rawPoolId }],
    });
    if (!pool) {
      throw new AppError("not_found", "指定的用户池不存在");
    }
    if (pool.tenantId !== params.tenantId) {
      throw new AppError("pool_mismatch", "目标用户池不属于当前租户");
    }
    return pool;
  }

  if (hasNewPool) {
    if (typeof params.newPool !== "object" || Array.isArray(params.newPool)) {
      throw new AppError("invalid_request", "newPool 必须为对象");
    }
    const np = params.newPool as Record<string, unknown>;
    const name = validatePoolName(np.name);
    const slug = validatePoolSlug(np.slug);
    const signupEnabled = typeof np.signupEnabled === "boolean" ? np.signupEnabled : false;
    const subScope =
      np.subScope !== undefined
        ? isSubScope(np.subScope)
          ? np.subScope
          : (() => {
              throw new AppError("invalid_request", "subScope 仅允许 pool / app（兼容 tenant / site）");
            })()
        : (params.defaultSubScope ?? "pool");
    return createUserPoolRecord(adapter, {
      tenantId: params.tenantId,
      name,
      slug,
      isDefault: false,
      signupEnabled,
      subScope,
    });
  }

  return ensureTenantDefaultPool(adapter, params.tenantId, {
    subScope: params.defaultSubScope ?? "pool",
  });
}

/** 更新站点 poolId 前校验目标池归属及是否已有授权/用户记录（已有记录禁止换池，返 409） */
export async function assertSitePoolReassignable(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  site: { id: string; tenantId: string; clientId: string; poolId?: string | null },
  nextPoolId: string,
): Promise<PoolRow> {
  const targetPool = await adapter.findOne<PoolRow>({
    model: "cidUserPool",
    where: [{ field: "id", value: nextPoolId }],
  });
  if (!targetPool) {
    throw new AppError("not_found", "目标用户池不存在");
  }
  if (targetPool.tenantId !== site.tenantId) {
    throw new AppError("pool_mismatch", "禁止将应用迁移到其他租户的用户池");
  }
  if (site.poolId === nextPoolId) {
    return targetPool;
  }

  const poolAdapter = resolveTargetPoolAdapter(options, adapter, site.poolId);
  const [grants, consents, tokens] = await Promise.all([
    adapter.findMany<{ id: string }>({
      model: "cidSiteGrant",
      where: [{ field: "siteId", value: site.id }],
      limit: 1,
    }),
    poolAdapter.findMany<{ id: string }>({
      model: "oauthConsent",
      where: [{ field: "clientId", value: site.clientId }],
      limit: 1,
    }),
    poolAdapter.findMany<{ id: string }>({
      model: "oauthAccessToken",
      where: [{ field: "clientId", value: site.clientId }],
      limit: 1,
    }),
  ]);

  let hasPoolUsers = false;
  if (site.poolId) {
    if (options.getPoolAdapter) {
      const users = await poolAdapter
        .findMany<{ id: string }>({ model: "user", limit: 1 })
        .catch(() => []);
      hasPoolUsers = users.length > 0;
    } else if (options.db) {
      const res = await options.db
        .prepare(`SELECT "id" FROM "user" WHERE "poolId" = ? LIMIT 1`)
        .bind(site.poolId)
        .all<{ id: string }>()
        .catch(() => ({ results: [] }));
      hasPoolUsers = (res.results?.length ?? 0) > 0;
    } else {
      const users = await adapter
        .findMany<{ id: string }>({
          model: "user",
          where: [{ field: "poolId", value: site.poolId }],
          limit: 1,
        })
        .catch(() => []);
      hasPoolUsers = users.length > 0;
    }
  }

  if (grants.length > 0 || consents.length > 0 || tokens.length > 0 || hasPoolUsers) {
    throw new AppError(
      "conflict",
      "该应用或其当前用户池已有授权或用户记录，禁止更换所属用户池",
    );
  }

  return targetPool;
}

export function buildPoolEndpoints(options: GovernancePluginOptions = {}) {
  return {
    listTenantPools: createAuthEndpoint(
      "/platform/tenants/:tenantId/pools",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const { actor } = await requireSessionAndActor(ctx);
          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该租户用户池");
          }

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const [pools, sites, domains] = await Promise.all([
            adapter.findMany<PoolRow>({
              model: "cidUserPool",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 200,
              sortBy: { field: "createdAt", direction: "asc" },
            }),
            adapter.findMany<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 500,
            }),
            adapter.findMany<{ id: string; poolId: string }>({
              model: "cidTenantDomain",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 500,
            }),
          ]);

          return jsonResponse({
            tenantId,
            pools: pools.map((pool) =>
              formatPoolSummary(pool, {
                siteCount: sites.filter((s) => !s.deletedAt && s.poolId === pool.id).length,
                domainCount: domains.filter((d) => d.poolId === pool.id).length,
              }),
            ),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    createTenantPool: createAuthEndpoint(
      "/platform/tenants/:tenantId/pools",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "pool.create",
            targetType: "user_pool",
            tenantId,
            checkRole: (a) => canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "目标租户不存在");
          if (tenant.status !== "active") {
            throw new AppError("forbidden", "已停用或删除的租户不能新建用户池");
          }

          const name = validatePoolName(body.name);
          const slug = validatePoolSlug(body.slug);
          // 新建池默认关闭自主注册（signupEnabled: false）
          const signupEnabled = typeof body.signupEnabled === "boolean" ? body.signupEnabled : false;

          let subScope: SubScope = "pool";
          if (body.subScope !== undefined) {
            if (!isSubScope(body.subScope)) {
              throw new AppError("invalid_request", "subScope 仅允许 pool / app（兼容 tenant / site）");
            }
            subScope = body.subScope;
          }

          let loginMethods: LoginMethod[] | null = null;
          if (body.loginMethods !== undefined && body.loginMethods !== null) {
            const platformPolicy = await loadPlatformPolicy(adapter);
            const parsed = normalizeLoginMethods(body.loginMethods);
            assertValidLoginMethods(parsed, platformPolicy.loginMethods);
            if (parsed.includes("phone_otp")) {
              await assertPhoneOtpChannelReady(adapter, options, null);
            }
            const tenantPolicy = await adapter.findOne<{ loginMethodsJson?: string | null }>({
              model: "cidTenantPolicy", where: [{ field: "tenantId", value: tenantId }],
            });
            requireCommonMethod(platformPolicy.loginMethods, parseLoginMethodsJson(tenantPolicy?.loginMethodsJson), parsed);
            loginMethods = parsed;
          }

          let branding: Record<string, unknown> | null = null;
          if (body.branding !== undefined && body.branding !== null) {
            branding = sanitizeBrandingPatch(
              body.branding,
              (options.environment ?? "prod") === "dev",
            ) as Record<string, unknown>;
          }

          const pool = await createUserPoolRecord(adapter, {
            tenantId,
            name,
            slug,
            isDefault: false,
            signupEnabled,
            subScope,
            loginMethods,
            branding,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "pool.create",
            tenantId,
            poolId: pool.id,
            targetType: "user_pool",
            targetId: pool.id,
            result: "success",
            snapshot: { name, slug, signupEnabled, subScope: normalizeSubScope(subScope) },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ pool: formatPoolSummary(pool, { siteCount: 0, domainCount: 0 }) }, 201);
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getPoolDetail: createAuthEndpoint(
      "/platform/pools/:poolId",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const { actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");
          if (!canAccessTenant(actor, pool.tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该用户池详情");
          }

          const [sites, domains] = await Promise.all([
            adapter.findMany<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "poolId", value: poolId }],
              limit: 200,
            }),
            adapter.findMany<{
              id: string;
              hostname: string;
              kind: string;
              status: string;
              sslStatus?: string | null;
              createdAt: Date | string;
            }>({
              model: "cidTenantDomain",
              where: [{ field: "poolId", value: poolId }],
              limit: 200,
            }),
          ]);

          const activeSites = sites.filter((s) => !s.deletedAt);
          return jsonResponse({
            pool: formatPoolSummary(pool, {
              siteCount: activeSites.length,
              domainCount: domains.length,
            }),
            sites: activeSites.map((s) => ({
              id: s.id,
              clientId: s.clientId,
              displayName: s.displayName,
              status: s.status,
              loginUiMode: s.loginUiMode ?? "hosted",
            })),
            domains: domains.map((d) => ({
              id: d.id,
              hostname: d.hostname,
              kind: d.kind,
              status: d.status,
              sslStatus: d.sslStatus ?? null,
              createdAt: toIsoString(d.createdAt),
            })),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updatePool: createAuthEndpoint(
      "/platform/pools/:poolId",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "pool.update",
            targetType: "user_pool",
            targetId: poolId,
            tenantId: pool.tenantId,
            requireStepUp: body.capabilities !== undefined,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, pool.tenantId, "manage"),
          });

          const nextName = body.name !== undefined ? validatePoolName(body.name) : pool.name;
          const nextSignupEnabled =
            typeof body.signupEnabled === "boolean"
              ? body.signupEnabled
              : Boolean(pool.signupEnabled);

          let nextSubScope = normalizeSubScope(pool.subScope);
          if (body.subScope !== undefined) {
            if (!isSubScope(body.subScope)) {
              throw new AppError("invalid_request", "subScope 仅允许 pool / app（兼容 tenant / site）");
            }
            nextSubScope = normalizeSubScope(body.subScope);
          }

          let nextLoginMethodsJson = pool.loginMethodsJson ?? null;
          if (body.loginMethods === null) {
            nextLoginMethodsJson = null;
          } else if (body.loginMethods !== undefined) {
            const platformPolicy = await loadPlatformPolicy(adapter);
            const parsed = normalizeLoginMethods(body.loginMethods);
            assertValidLoginMethods(parsed, platformPolicy.loginMethods);
            if (parsed.includes("phone_otp")) {
              await assertPhoneOtpChannelReady(adapter, options, pool);
            }
            nextLoginMethodsJson = JSON.stringify(parsed);
          }
          if (body.loginMethods !== undefined) {
            await checkLoginDescendants(adapter, (await loadPlatformPolicy(adapter)).loginMethods, {
              tenantId: pool.tenantId, poolId: pool.id, methods: parseLoginMethodsJson(nextLoginMethodsJson),
            });
          }

          let nextCapabilitiesJson = pool.capabilitiesJson ?? null;
          if (body.capabilities === null) {
            nextCapabilitiesJson = null;
          } else if (body.capabilities !== undefined) {
            nextCapabilitiesJson = JSON.stringify(
              normalizePoolCapabilities(body.capabilities, options.capabilities),
            );
          }

          let nextBrandingJson = pool.brandingJson ?? null;
          if (body.branding === null) {
            nextBrandingJson = null;
          } else if (body.branding !== undefined) {
            const sanitized = sanitizeBrandingPatch(
              body.branding,
              (options.environment ?? "prod") === "dev",
            );
            nextBrandingJson = JSON.stringify(sanitized);
          }

          const now = new Date();
          const updated = await adapter.update<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
            update: {
              name: nextName,
              signupEnabled: nextSignupEnabled,
              subScope: nextSubScope,
              loginMethodsJson: nextLoginMethodsJson,
              brandingJson: nextBrandingJson,
              capabilitiesJson: nextCapabilitiesJson,
              updatedAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "pool.update",
            tenantId: pool.tenantId,
            poolId,
            targetType: "user_pool",
            targetId: poolId,
            result: "success",
            snapshot: {
              name: nextName,
              signupEnabled: nextSignupEnabled,
              subScope: nextSubScope,
              ...(body.capabilities !== undefined
                ? { capabilities: safeParseJsonObject(nextCapabilitiesJson) }
                : {}),
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ pool: formatPoolSummary(updated ?? { ...pool, name: nextName, signupEnabled: nextSignupEnabled, subScope: nextSubScope, loginMethodsJson: nextLoginMethodsJson, brandingJson: nextBrandingJson, capabilitiesJson: nextCapabilitiesJson, updatedAt: now }) });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updatePoolCapabilities: createAuthEndpoint(
      "/platform/pools/:poolId/capabilities",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "pool.capabilities.update",
            targetType: "user_pool",
            targetId: poolId,
            tenantId: pool.tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, pool.tenantId, "manage"),
          });

          let rawCaps: unknown = body.capabilities;
          if (rawCaps === undefined) {
            const { totpCode: _t, reason: _r, ...rest } = body;
            rawCaps = rest;
          }
          const nextCaps =
            rawCaps === null ? null : normalizePoolCapabilities(rawCaps, options.capabilities);
          const nextJson = nextCaps ? JSON.stringify(nextCaps) : null;
          await adapter.update({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
            update: { capabilitiesJson: nextJson, updatedAt: new Date() },
          });
          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "pool.capabilities.update",
            tenantId: pool.tenantId,
            poolId,
            targetType: "user_pool",
            targetId: poolId,
            result: "success",
            snapshot: { capabilities: nextCaps },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });
          return jsonResponse({
            poolId,
            tenantId: pool.tenantId,
            capabilities: nextCaps,
            effectiveCapabilities: resolveEffectivePoolCapabilities(options, { capabilitiesJson: nextJson }),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    deletePool: createAuthEndpoint(
      "/platform/pools/:poolId",
      { method: "DELETE", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "pool.delete",
            targetType: "user_pool",
            targetId: poolId,
            tenantId: pool.tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, pool.tenantId, "manage"),
          });

          if (Boolean(pool.isDefault)) {
            throw new AppError("conflict", "租户默认主池禁止删除");
          }

          const [sites, domains] = await Promise.all([
            adapter.findMany<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "poolId", value: poolId }],
              limit: 20,
            }),
            adapter.findMany<{ id: string }>({
              model: "cidTenantDomain",
              where: [{ field: "poolId", value: poolId }],
              limit: 20,
            }),
          ]);
          if (sites.some((s) => !s.deletedAt)) {
            throw new AppError("conflict", "该用户池下仍有活跃应用，请先迁移或停用清理后再删除");
          }
          if (domains.length > 0) {
            throw new AppError("conflict", "该用户池下仍绑定认证域名，请先解绑域名后再删除");
          }

          if (options.getPoolAdapter) {
            const poolUsers = await resolveTargetPoolAdapter(options, adapter, poolId)
              .findMany<{ id: string }>({ model: "user", limit: 1 })
              .catch(() => []);
            if (poolUsers.length > 0) {
              throw new AppError("conflict", "该用户池下仍有用户数据，禁止删除");
            }
          } else if (options.db) {
            const res = await options.db
              .prepare(`SELECT "id" FROM "user" WHERE "poolId" = ? LIMIT 1`)
              .bind(poolId)
              .all<{ id: string }>()
              .catch(() => ({ results: [] }));
            if ((res.results?.length ?? 0) > 0) {
              throw new AppError("conflict", "该用户池下仍有用户数据，禁止删除");
            }
          }

          await adapter.delete({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "pool.delete",
            tenantId: pool.tenantId,
            poolId,
            targetType: "user_pool",
            targetId: poolId,
            result: "success",
            snapshot: { slug: pool.slug, name: pool.name },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ deleted: true, poolId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

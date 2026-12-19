import { AppError, type LoginMethod } from "@idp/contracts";
import { parseLoginMethodsJson } from "../policy.ts";
import type { GenericAdapter } from "../security.ts";
import type { PoolRow, SitePolicyRow, SiteRow, TenantPolicyRow } from "./shared.ts";

type Layer = readonly LoginMethod[] | undefined;

export function requireCommonMethod(parent: readonly LoginMethod[], ...layers: Layer[]) {
  const methods = parent.filter((m) => layers.every((layer) => !layer || layer.includes(m)));
  if (!methods.length) {
    throw new AppError("invalid_request", "登录策略冲突，请为受影响的租户、用户池和站点保留共同登录方式");
  }
  return methods;
}

async function rows<T>(adapter: GenericAdapter, model: string, tenantId?: string) {
  const result: T[] = [];
  for (;;) {
    const page = await adapter.findMany<T>({
      model,
      where: tenantId ? [{ field: "tenantId", value: tenantId }] : undefined,
      limit: 100,
      offset: result.length,
      sortBy: { field: "id", direction: "asc" },
    });
    result.push(...page);
    if (page.length < 100) return result;
  }
}

// Check the proposed hierarchy before persisting a parent change.
export async function checkLoginDescendants(
  adapter: GenericAdapter,
  platform: readonly LoginMethod[],
  change?: { tenantId: string; poolId?: string; methods: Layer },
) {
  const tenantId = change?.tenantId;
  const [tenants, pools, sites] = await Promise.all([
    rows<TenantPolicyRow>(adapter, "cidTenantPolicy", tenantId),
    rows<PoolRow>(adapter, "cidUserPool", tenantId),
    rows<SiteRow>(adapter, "cidTenantSite", tenantId),
  ]);
  const overrides = new Map<string, Layer>(tenants.map((t) => [t.tenantId, parseLoginMethodsJson(t.loginMethodsJson)]));
  if (change && !change.poolId) overrides.set(change.tenantId, change.methods);
  const tenantMethods = (id: string) => requireCommonMethod(platform, overrides.get(id));
  for (const id of overrides.keys()) tenantMethods(id);
  const allowed = new Map<string, readonly LoginMethod[]>();
  for (const pool of pools) {
    if (change?.poolId && pool.id !== change.poolId) continue;
    const layer = change?.poolId === pool.id ? change.methods : parseLoginMethodsJson(pool.loginMethodsJson);
    allowed.set(pool.id, requireCommonMethod(tenantMethods(pool.tenantId), layer));
  }
  const targets = sites.filter((s) => !s.deletedAt && (!change?.poolId || s.poolId === change.poolId));
  for (let i = 0; i < targets.length; i += 50) {
    const batch = targets.slice(i, i + 50);
    const policies = await adapter.findMany<SitePolicyRow>({
      model: "cidSitePolicy",
      where: [{ field: "siteId", operator: "in", value: batch.map((site) => site.id) }],
      limit: batch.length,
    });
    const bySite = new Map(policies.map((p) => [p.siteId, p.loginMethodsJson]));
    for (const site of batch) {
      const parent = site.poolId ? allowed.get(site.poolId) : undefined;
      requireCommonMethod(parent ?? tenantMethods(site.tenantId), parseLoginMethodsJson(bySite.get(site.id)));
    }
  }
}

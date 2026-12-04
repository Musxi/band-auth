/**
 * 统一 OIDC Subject 派生解析模块（ADR-004）：
 * 供 @idp/auth 协议签发（ID Token / UserInfo / Introspection）与 @idp/governance
 * （Back-Channel Logout / 盲匹配 / 目录查询）共同复用，保证全链路 sub 100% 一致。
 */
import {
  normalizeSubScope,
  type CanonicalSubScope,
  type LoginMethod,
  type PlatformPolicy,
  type PoolContext,
} from "@idp/contracts";
import { derivePairwiseSub, resolveSectorIdentifier } from "./crypto.ts";
import { ALL_LOGIN_METHODS, DEFAULT_PLATFORM_POLICY, isSilentSso, isSubScope } from "./policy.ts";
import { safeParseJsonArray, type GenericAdapter } from "./security.ts";

export interface ResolvedClientSubject {
  sub: string;
  sector: string;
  subScope: CanonicalSubScope;
  subStrategy: string;
  poolId: string | null;
  poolSlug: string | null;
  tenantSlug: string | null;
}

export async function loadPlatformPolicyQuick(adapter: GenericAdapter): Promise<PlatformPolicy> {
  const row = await adapter.findOne<{
    loginMethodsJson: string;
    requireRealEmail: boolean | number;
    sessionTtl: number;
    silentSso: string;
    subScope: string;
  }>({
    model: "cidPlatformPolicy",
    where: [{ field: "policyKey", value: "default" }],
  });
  if (!row) return { ...DEFAULT_PLATFORM_POLICY };
  const methods = safeParseJsonArray(row.loginMethodsJson).filter((m): m is LoginMethod =>
    (ALL_LOGIN_METHODS as readonly string[]).includes(m),
  );
  return {
    loginMethods: methods.length > 0 ? methods : DEFAULT_PLATFORM_POLICY.loginMethods,
    requireRealEmail: Boolean(row.requireRealEmail),
    sessionTtl: typeof row.sessionTtl === "number" && row.sessionTtl > 0 ? row.sessionTtl : 900,
    silentSso: isSilentSso(row.silentSso) ? row.silentSso : "off",
    subScope: isSubScope(row.subScope) ? normalizeSubScope(row.subScope) : "pool",
  };
}

/**
 * 统一解析用户在指定 clientId 下的 OIDC subject、sector 与生效 subScope。
 */
export async function resolveClientSubject(
  adapter: GenericAdapter,
  params: {
    userId: string;
    clientId: string;
    pairwiseSecret: string;
    poolContext?: PoolContext;
    getPoolAdapter?: (poolId: string) => GenericAdapter;
  },
): Promise<ResolvedClientSubject> {
  const [site, platformPolicy] = await Promise.all([
    adapter.findOne<{
      id: string;
      tenantId: string;
      poolId?: string | null;
      subStrategy: string;
    }>({
      model: "cidTenantSite",
      where: [{ field: "clientId", value: params.clientId }],
    }),
    loadPlatformPolicyQuick(adapter),
  ]);

  const poolId = site?.poolId ?? params.poolContext?.poolId ?? null;
  const clientAdapter = poolId && params.getPoolAdapter ? params.getPoolAdapter(poolId) : adapter;
  const client = await clientAdapter.findOne<{
    clientId: string;
    subjectType?: string | null;
    redirectUris: string[] | string;
  }>({
    model: "oauthClient",
    where: [{ field: "clientId", value: params.clientId }],
  });
  const [tenant, pool, tenantPolicyRow, sitePolicyRow] = await Promise.all([
    site?.tenantId
      ? adapter.findOne<{ id: string; slug: string }>({
          model: "cidTenant",
          where: [{ field: "id", value: site.tenantId }],
        })
      : Promise.resolve(null),
    site?.poolId
      ? adapter.findOne<{ id: string; slug: string; subScope?: string | null }>({
          model: "cidUserPool",
          where: [{ field: "id", value: site.poolId }],
        })
      : Promise.resolve(null),
    site?.tenantId
      ? adapter.findOne<{ subScope?: string | null }>({
          model: "cidTenantPolicy",
          where: [{ field: "tenantId", value: site.tenantId }],
        })
      : Promise.resolve(null),
    site?.id
      ? adapter.findOne<{ subScope?: string | null }>({
          model: "cidSitePolicy",
          where: [{ field: "siteId", value: site.id }],
        })
      : Promise.resolve(null),
  ]);

  const rawSubScope =
    (isSubScope(sitePolicyRow?.subScope) ? sitePolicyRow.subScope : undefined) ??
    (isSubScope(pool?.subScope) ? pool.subScope : undefined) ??
    (isSubScope(tenantPolicyRow?.subScope) ? tenantPolicyRow.subScope : undefined) ??
    params.poolContext?.subScope ??
    platformPolicy.subScope;
  const subScope = normalizeSubScope(rawSubScope);

  const poolSlug =
    pool?.slug ??
    (params.poolContext && (!poolId || params.poolContext.poolId === poolId)
      ? params.poolContext.poolSlug
      : null) ??
    null;
  const tenantSlug =
    tenant?.slug ??
    (params.poolContext && (!site?.tenantId || params.poolContext.tenantId === site.tenantId)
      ? params.poolContext.tenantSlug
      : null) ??
    null;

  const subStrategy = client?.subjectType ?? site?.subStrategy ?? "pairwise";
  if (subStrategy === "global" || subStrategy === "public" || !params.pairwiseSecret) {
    return {
      sub: params.userId,
      sector: "global",
      subScope,
      subStrategy,
      poolId,
      poolSlug,
      tenantSlug,
    };
  }

  const redirectUris = client ? safeParseJsonArray(client.redirectUris) : [];
  const firstUri = redirectUris[0] ?? "https://localhost/callback";
  const sector = resolveSectorIdentifier({
    poolSlug,
    tenantSlug,
    redirectUri: firstUri,
    subScope,
  });
  const sub = await derivePairwiseSub(params.userId, sector, params.pairwiseSecret);
  return {
    sub,
    sector,
    subScope,
    subStrategy,
    poolId,
    poolSlug,
    tenantSlug,
  };
}

/**
 * 计算指定用户在指定 clientId 下的 OIDC 协议出口 subject（供 back-channel logout_token 使用）。
 */
export async function computeSubjectForClient(
  adapter: GenericAdapter,
  params: {
    userId: string;
    clientId: string;
    pairwiseSecret: string;
    poolContext?: PoolContext;
    getPoolAdapter?: (poolId: string) => GenericAdapter;
  },
): Promise<string> {
  const resolved = await resolveClientSubject(adapter, params);
  return resolved.sub;
}

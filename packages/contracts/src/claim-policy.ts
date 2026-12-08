/**
 * 站点 / 租户级 OIDC Claim 透出策略契约（零迁移复用 claimPolicyJson）：
 * - 默认均关闭（includeOrgClaims = false, includeSiteClaims = false），
 *   确保未开启时零额外查询开销、100% 兼容现有个人/C 端用户；
 * - 站点级显式布尔值覆盖租户级，均未设置则默认 false。
 */

export interface SiteClaimPolicy {
  includeOrgClaims?: boolean;
  includeSiteClaims?: boolean;
}

export interface EffectiveSiteClaimPolicy {
  includeOrgClaims: boolean;
  includeSiteClaims: boolean;
}

/**
 * OIDC 标准与平台保留字段集合：
 * 站点自定义 Claim（cidUserSiteClaim）严禁覆盖这些保留字段。
 */
export const OIDC_RESERVED_CLAIMS: ReadonlySet<string> = new Set<string>([
  "sub",
  "iss",
  "aud",
  "exp",
  "iat",
  "nbf",
  "jti",
  "nonce",
  "auth_time",
  "at_hash",
  "c_hash",
  "s_hash",
  "azp",
  "sid",
  "amr",
  "acr",
  "cnf",
  "events",
  "user_id",
  "email",
  "email_verified",
  "name",
  "given_name",
  "family_name",
  "middle_name",
  "nickname",
  "preferred_username",
  "profile",
  "picture",
  "website",
  "gender",
  "birthdate",
  "zoneinfo",
  "locale",
  "phone_number",
  "phone_number_verified",
  "address",
  "updated_at",
  "roles",
  "groups",
  "entitlements",
  "client_id",
  "scope",
  "token_use",
  "org_id",
  "org_slug",
  "org_name",
  "org_role",
  "org_ids",
]);

/**
 * 严格白名单规范化站点/租户 Claim 策略：
 * - 仅提取标准布尔字段 `includeOrgClaims` 与 `includeSiteClaims`；
 * - 保留显式 `false` 以便站点级策略覆盖租户级 `true`；
 * - 若输入非对象或不包含任何有效布尔字段，返回 `null`。
 */
export function normalizeSiteClaimPolicy(input: unknown): SiteClaimPolicy | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null;
  }
  const record = input as Record<string, unknown>;
  const normalized: SiteClaimPolicy = {};
  let hasField = false;

  if (typeof record.includeOrgClaims === "boolean") {
    normalized.includeOrgClaims = record.includeOrgClaims;
    hasField = true;
  }
  if (typeof record.includeSiteClaims === "boolean") {
    normalized.includeSiteClaims = record.includeSiteClaims;
    hasField = true;
  }

  return hasField ? normalized : null;
}

/**
 * 合并租户级与站点级 Claim 策略：
 * 站点级显式设置覆盖租户级，均未设置则默认 false。
 */
export function resolveEffectiveSiteClaimPolicy(params: {
  tenant?: unknown;
  site?: unknown;
}): EffectiveSiteClaimPolicy {
  const tenantPolicy = normalizeSiteClaimPolicy(params.tenant);
  const sitePolicy = normalizeSiteClaimPolicy(params.site);
  return {
    includeOrgClaims: sitePolicy?.includeOrgClaims ?? tenantPolicy?.includeOrgClaims ?? false,
    includeSiteClaims: sitePolicy?.includeSiteClaims ?? tenantPolicy?.includeSiteClaims ?? false,
  };
}

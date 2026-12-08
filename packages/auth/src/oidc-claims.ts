/**
 * OIDC 出口（/oauth2/token 与 /oauth2/userinfo）动态组织身份与站点自定义 Claim 解析器。
 *
 * 设计与安全约束：
 * 1. 零额外查询快路径：站点与租户有效 claimPolicy 均未开启 includeOrgClaims/includeSiteClaims 时直接返回 null；
 * 2. 池隔离与 ADR-003 正交边界：member / organization / session 均通过池隔离 adapter 查询，
 *    绝不跨用户池泄漏，且仅输出业务协作组织信息，绝不映射到平台/租户管理权限；
 * 3. 多组织防盲猜：多组织下仅当 session.activeOrganizationId 未过期且确属当前有效成员列表时，
 *    才注入 org_id/org_slug/org_name/org_role，同时始终透出 org_ids（最多 50 个）；
 * 4. 保留字段保护：站点自定义 Claim 强制跳过 OIDC_RESERVED_CLAIMS 及原型污染键。
 */
import {
  OIDC_RESERVED_CLAIMS,
  resolveEffectiveSiteClaimPolicy,
  type EffectiveSiteClaimPolicy,
} from "@idp/contracts";

const MAX_ORG_IDS = 50;
const FORBIDDEN_OBJECT_KEYS = new Set<string>(["__proto__", "constructor", "prototype"]);

export interface OidcClaimsAdapter {
  findOne<T = Record<string, unknown>>(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
  }): Promise<T | null>;
  findMany<T = Record<string, unknown>>(args: {
    model: string;
    where?: Array<{ field: string; value: unknown; operator?: string }>;
    limit?: number;
  }): Promise<T[]>;
}

interface OrganizationRow {
  id: string;
  name: string;
  slug: string;
}

interface MemberRow {
  organizationId: string;
  role: string;
}

interface SessionRow {
  id: string;
  activeOrganizationId?: string | null;
  expiresAt?: Date | string | number | null;
  updatedAt?: Date | string | number | null;
  createdAt?: Date | string | number | null;
}

interface ValidOrgMembership {
  organizationId: string;
  slug: string;
  name: string;
  role: string;
}

function safeParseJsonObject(raw?: string | null): Record<string, unknown> | null {
  if (!raw || typeof raw !== "string" || !raw.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function parseTimestampMs(value: Date | string | number | null | undefined): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  if (typeof value === "string" && value.trim()) {
    const num = Number(value);
    if (Number.isFinite(num) && /^\d+$/.test(value.trim())) return num;
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

/**
 * 读取指定 clientId 的有效 claimPolicy（站点级覆盖租户级，默认全关）。
 */
export async function loadEffectiveClientClaimPolicy(
  adapter: OidcClaimsAdapter,
  clientId: string,
): Promise<EffectiveSiteClaimPolicy> {
  const site = await adapter.findOne<{ id: string; tenantId: string }>({
    model: "cidTenantSite",
    where: [{ field: "clientId", value: clientId }],
  });
  if (!site) {
    return { includeOrgClaims: false, includeSiteClaims: false };
  }

  const [sitePolicyRow, tenantPolicyRow] = await Promise.all([
    adapter.findOne<{ claimPolicyJson?: string | null }>({
      model: "cidSitePolicy",
      where: [{ field: "siteId", value: site.id }],
    }),
    adapter.findOne<{ claimPolicyJson?: string | null }>({
      model: "cidTenantPolicy",
      where: [{ field: "tenantId", value: site.tenantId }],
    }),
  ]);

  return resolveEffectiveSiteClaimPolicy({
    tenant: safeParseJsonObject(tenantPolicyRow?.claimPolicyJson),
    site: safeParseJsonObject(sitePolicyRow?.claimPolicyJson),
  });
}

async function fetchOrganizationsByIds(
  adapter: OidcClaimsAdapter,
  orgIds: readonly string[],
): Promise<OrganizationRow[]> {
  if (orgIds.length === 0) return [];
  if (orgIds.length === 1) {
    const one = await adapter.findOne<OrganizationRow>({
      model: "organization",
      where: [{ field: "id", value: orgIds[0]! }],
    });
    return one ? [one] : [];
  }
  try {
    const rows = await adapter.findMany<OrganizationRow>({
      model: "organization",
      where: [{ field: "id", operator: "in", value: [...orgIds] }],
      limit: orgIds.length,
    });
    return rows;
  } catch {
    const rows = await Promise.all(
      orgIds.map((id) =>
        adapter.findOne<OrganizationRow>({
          model: "organization",
          where: [{ field: "id", value: id }],
        }),
      ),
    );
    return rows.filter((row): row is OrganizationRow => Boolean(row));
  }
}

async function resolveActiveOrganizationId(
  adapter: OidcClaimsAdapter,
  userId: string,
  preferredSessionId?: string | null,
): Promise<string | null> {
  const nowMs = Date.now();
  if (preferredSessionId && preferredSessionId.trim()) {
    // 严格只点查当前授权绑定的会话，严禁回退扫描其他设备会话导致跨设备串 org_id
    const bound = await adapter.findOne<SessionRow & { userId?: string | null }>({
      model: "session",
      where: [{ field: "id", value: preferredSessionId.trim() }],
    });
    if (
      !bound ||
      (bound.userId && bound.userId !== userId) ||
      parseTimestampMs(bound.expiresAt) <= nowMs
    ) {
      return null;
    }
    return typeof bound.activeOrganizationId === "string" && bound.activeOrganizationId.trim()
      ? bound.activeOrganizationId.trim()
      : null;
  }

  const sessions = await adapter.findMany<SessionRow>({
    model: "session",
    where: [{ field: "userId", value: userId }],
    limit: 50,
  });
  const validSessions = sessions.filter((s) => parseTimestampMs(s.expiresAt) > nowMs);
  if (validSessions.length === 0) return null;

  const withActiveOrg = validSessions
    .filter((s) => typeof s.activeOrganizationId === "string" && s.activeOrganizationId.trim().length > 0)
    .sort((a, b) => {
      const updatedDiff = parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt);
      if (updatedDiff !== 0) return updatedDiff;
      return parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    });

  return withActiveOrg[0]?.activeOrganizationId?.trim() ?? null;
}

async function resolveOrgClaims(
  adapter: OidcClaimsAdapter,
  params: { userId: string; sessionId?: string | null },
): Promise<Record<string, unknown>> {
  const memberRows = await adapter.findMany<MemberRow>({
    model: "member",
    where: [{ field: "userId", value: params.userId }],
    limit: 100,
  });
  if (memberRows.length === 0) return {};

  const uniqueMembers = new Map<string, string>();
  for (const row of memberRows) {
    if (typeof row.organizationId === "string" && row.organizationId.trim() && !uniqueMembers.has(row.organizationId)) {
      uniqueMembers.set(row.organizationId, typeof row.role === "string" ? row.role : "member");
    }
  }
  const orgIds = Array.from(uniqueMembers.keys());
  if (orgIds.length === 0) return {};

  const orgRows = await fetchOrganizationsByIds(adapter, orgIds);
  const orgById = new Map<string, OrganizationRow>(orgRows.map((o) => [o.id, o]));

  const validMemberships: ValidOrgMembership[] = [];
  for (const [orgId, role] of uniqueMembers.entries()) {
    const org = orgById.get(orgId);
    if (!org) continue;
    validMemberships.push({
      organizationId: org.id,
      slug: org.slug,
      name: org.name,
      role,
    });
  }

  if (validMemberships.length === 0) return {};

  if (validMemberships.length === 1) {
    const only = validMemberships[0]!;
    return {
      org_id: only.organizationId,
      org_slug: only.slug,
      org_name: only.name,
      org_role: only.role,
    };
  }

  const membershipByOrgId = new Map(validMemberships.map((m) => [m.organizationId, m]));
  const result: Record<string, unknown> = {
    org_ids: validMemberships.slice(0, MAX_ORG_IDS).map((m) => m.organizationId),
  };

  const activeOrgId = await resolveActiveOrganizationId(adapter, params.userId, params.sessionId);
  const activeMembership = activeOrgId ? membershipByOrgId.get(activeOrgId) : undefined;
  if (activeMembership) {
    result.org_id = activeMembership.organizationId;
    result.org_slug = activeMembership.slug;
    result.org_name = activeMembership.name;
    result.org_role = activeMembership.role;
  }

  return result;
}

async function resolveSiteCustomClaims(
  adapter: OidcClaimsAdapter,
  params: { clientId: string; userId: string },
): Promise<Record<string, unknown>> {
  const rows = await adapter.findMany<{ claimName: string; valueJson: string }>({
    model: "cidUserSiteClaim",
    where: [
      { field: "clientId", value: params.clientId },
      { field: "userId", value: params.userId },
    ],
    limit: 100,
  });
  if (rows.length === 0) return {};

  const claims: Record<string, unknown> = {};
  for (const row of rows) {
    const name = typeof row.claimName === "string" ? row.claimName.trim() : "";
    if (!name || OIDC_RESERVED_CLAIMS.has(name) || FORBIDDEN_OBJECT_KEYS.has(name)) {
      continue;
    }
    try {
      const parsed: unknown = JSON.parse(row.valueJson);
      if (parsed !== undefined) {
        claims[name] = parsed;
      }
    } catch {
      // 跳过格式损坏的 JSON，避免破坏 OIDC 令牌签发
    }
  }
  return claims;
}

/**
 * 分离解析当前 clientId + userId 的站点自定义 Claims 与组织 Claims，便于出口层二次隔离保留字段。
 */
export async function resolveOidcExtraClaimsBundle(
  adapter: OidcClaimsAdapter,
  params: {
    clientId: string;
    userId: string;
    sessionId?: string | null;
  },
): Promise<{ siteClaims: Record<string, unknown>; orgClaims: Record<string, unknown> } | null> {
  const policy = await loadEffectiveClientClaimPolicy(adapter, params.clientId);
  if (!policy.includeOrgClaims && !policy.includeSiteClaims) {
    return null;
  }

  const [siteClaims, orgClaims] = await Promise.all([
    policy.includeSiteClaims
      ? resolveSiteCustomClaims(adapter, { clientId: params.clientId, userId: params.userId })
      : Promise.resolve<Record<string, unknown>>({}),
    policy.includeOrgClaims
      ? resolveOrgClaims(adapter, { userId: params.userId, sessionId: params.sessionId })
      : Promise.resolve<Record<string, unknown>>({}),
  ]);

  if (Object.keys(siteClaims).length === 0 && Object.keys(orgClaims).length === 0) {
    return null;
  }
  return { siteClaims, orgClaims };
}

/**
 * 解析当前 clientId + userId 在 OIDC 出口应注入的额外 Claims。
 * 若策略均未启用或无任何可注入字段，返回 null（避免不必要的 JWT 重签）。
 */
export async function resolveOidcExtraClaims(
  adapter: OidcClaimsAdapter,
  params: {
    clientId: string;
    userId: string;
    sessionId?: string | null;
  },
): Promise<Record<string, unknown> | null> {
  const bundle = await resolveOidcExtraClaimsBundle(adapter, params);
  if (!bundle) return null;
  return {
    ...bundle.siteClaims,
    ...bundle.orgClaims,
  };
}

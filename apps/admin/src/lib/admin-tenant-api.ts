/**
 * 租户用户池、自定义域名、白标品牌与平台开户设置 API 客户端（ADR-004）。
 * 从 admin-api.ts 垂直拆出，保持前端单文件 <= 600 行。
 */
import { apiFetch } from "./http-client.ts";
import type {
  BrandingResponseDto,
  PlatformSettingsData,
  PoolDetailResponse,
  SmsGatewayConfigDto,
  SubScope,
  TenantBrandingPatch,
  TenantDomainItem,
  TenantDomainKind,
  TenantDomainsListResponse,
  UserPoolItem,
  WorkspaceAdminInvitationItem,
} from "./admin-types.ts";

export interface CreateTenantPoolInput {
  name: string;
  slug: string;
  signupEnabled?: boolean;
  subScope?: SubScope;
  loginMethods?: string[] | null;
  branding?: TenantBrandingPatch | null;
}

export interface UpdatePoolInput {
  name?: string;
  signupEnabled?: boolean;
  subScope?: SubScope;
  loginMethods?: string[] | null;
  branding?: TenantBrandingPatch | null;
}

export interface CreateTenantDomainInput {
  hostname: string;
  poolId?: string;
  kind?: TenantDomainKind;
  totpCode?: string;
}

const invitationsPath = (tenantId: string) =>
  `/platform/tenants/${encodeURIComponent(tenantId)}/invitations`;

type PendingInvitation = Pick<WorkspaceAdminInvitationItem, "id" | "email" | "expiresAt" | "updatedAt"> & {
  status: "pending";
};

export const adminTenantApi = {
  // ---------------- 工作空间管理员邀请 ----------------
  listWorkspaceInvitations: (tenantId: string, params?: { limit?: number; offset?: number }) => {
    const query = new URLSearchParams();
    if (params?.limit !== undefined) query.set("limit", String(params.limit));
    if (params?.offset !== undefined) query.set("offset", String(params.offset));
    return apiFetch<{
      invitations: WorkspaceAdminInvitationItem[];
      limit?: number;
      offset?: number;
      hasMore?: boolean;
    }>(`${invitationsPath(tenantId)}${query.size ? `?${query}` : ""}`);
  },

  createWorkspaceInvitation: (tenantId: string, body: { email: string }) =>
    apiFetch<{ invitation: PendingInvitation & { role: "tenant_admin" } }>(
      invitationsPath(tenantId),
      { method: "POST", body },
    ),

  resendWorkspaceInvitation: (tenantId: string, invitationId: string, expectedUpdatedAt: string) =>
    apiFetch<{ invitation: PendingInvitation }>(
      `${invitationsPath(tenantId)}/${encodeURIComponent(invitationId)}/resend`,
      { method: "POST", body: { expectedUpdatedAt } },
    ),

  revokeWorkspaceInvitation: (tenantId: string, invitationId: string, expectedUpdatedAt: string) =>
    apiFetch<{ revoked: boolean; invitationId: string }>(
      `${invitationsPath(tenantId)}/${encodeURIComponent(invitationId)}`,
      { method: "DELETE", body: { expectedUpdatedAt } },
    ),

  // ---------------- 用户池 ----------------
  listTenantPools: (tenantId: string) =>
    apiFetch<{ tenantId: string; pools: UserPoolItem[] }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/pools`,
    ),

  createTenantPool: (tenantId: string, body: CreateTenantPoolInput) =>
    apiFetch<{ pool: UserPoolItem }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/pools`,
      { method: "POST", body },
    ),

  getPoolDetail: (poolId: string) =>
    apiFetch<PoolDetailResponse>(`/platform/pools/${encodeURIComponent(poolId)}`),

  updatePool: (poolId: string, body: UpdatePoolInput) =>
    apiFetch<{ pool: UserPoolItem }>(`/platform/pools/${encodeURIComponent(poolId)}`, {
      method: "PATCH",
      body,
    }),

  deletePool: (poolId: string, body: { totpCode?: string } = {}) =>
    apiFetch<{ deleted: boolean; poolId: string }>(
      `/platform/pools/${encodeURIComponent(poolId)}`,
      { method: "DELETE", body },
    ),

  updatePoolCapabilities: (
    poolId: string,
    body: { capabilities: Record<string, boolean> | null; totpCode?: string },
  ) =>
    apiFetch<{
      poolId: string;
      tenantId: string;
      capabilities: Record<string, boolean> | null;
      effectiveCapabilities: Record<string, boolean>;
    }>(`/platform/pools/${encodeURIComponent(poolId)}/capabilities`, {
      method: "PUT",
      body,
    }),

  // ---------------- 池短信网关 ----------------
  getPoolSmsGateway: (poolId: string) =>
    apiFetch<{ poolId: string; tenantId: string; gateway: SmsGatewayConfigDto }>(
      `/platform/pools/${encodeURIComponent(poolId)}/sms-gateway`,
    ),

  updatePoolSmsGateway: (
    poolId: string,
    body: {
      enabled?: boolean;
      endpointUrl?: string | null;
      secret?: string;
      cooldownSeconds?: number;
      dailyLimit?: number;
      totpCode?: string;
    },
  ) =>
    apiFetch<{
      poolId: string;
      tenantId: string;
      gateway: SmsGatewayConfigDto;
      secret?: string;
      shownOnce?: boolean;
    }>(`/platform/pools/${encodeURIComponent(poolId)}/sms-gateway`, {
      method: "PUT",
      body,
    }),

  testPoolSmsGateway: (poolId: string, body: { phoneNumber?: string } = {}) =>
    apiFetch<{
      ok: boolean;
      statusCode?: number;
      latencyMs: number;
      gateway: SmsGatewayConfigDto;
    }>(`/platform/pools/${encodeURIComponent(poolId)}/sms-gateway/test`, {
      method: "POST",
      body,
    }),

  rotatePoolSmsGatewaySecret: (poolId: string, body: { totpCode?: string } = {}) =>
    apiFetch<{
      poolId: string;
      secret: string;
      shownOnce: boolean;
      gateway: SmsGatewayConfigDto;
    }>(`/platform/pools/${encodeURIComponent(poolId)}/sms-gateway/rotate-secret`, {
      method: "POST",
      body,
    }),

  // ---------------- 自定义域名 ----------------
  listTenantDomains: (tenantId: string, poolId?: string) => {
    const qs = poolId ? `?poolId=${encodeURIComponent(poolId)}` : "";
    return apiFetch<TenantDomainsListResponse>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/domains${qs}`,
    );
  },

  createTenantDomain: (tenantId: string, body: CreateTenantDomainInput) =>
    apiFetch<{ domain: TenantDomainItem }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/domains`,
      { method: "POST", body },
    ),

  refreshTenantDomain: (domainId: string, body: { simulateActive?: boolean } = {}) =>
    apiFetch<{ domain: TenantDomainItem }>(
      `/platform/domains/${encodeURIComponent(domainId)}/refresh`,
      { method: "POST", body },
    ),

  deleteTenantDomain: (domainId: string, body: { totpCode?: string } = {}) =>
    apiFetch<{ deleted: boolean; domainId: string; hostname: string; clearedSiteCount: number }>(
      `/platform/domains/${encodeURIComponent(domainId)}`,
      { method: "DELETE", body },
    ),

  // ---------------- 三层品牌白标 ----------------
  getPoolBranding: async (poolId: string): Promise<{ pool: UserPoolItem; branding: TenantBrandingPatch | null }> => {
    const detail = await apiFetch<PoolDetailResponse>(
      `/platform/pools/${encodeURIComponent(poolId)}`,
    );
    return { pool: detail.pool, branding: detail.pool.branding };
  },

  getPublicBranding: (clientId?: string) => {
    const qs = clientId ? `?client_id=${encodeURIComponent(clientId)}` : "";
    return apiFetch<BrandingResponseDto>(`/platform/branding${qs}`);
  },

  updatePoolBranding: (
    poolId: string,
    body: { branding: TenantBrandingPatch | null; totpCode?: string },
  ) =>
    apiFetch<{ poolId: string; tenantId: string; branding: TenantBrandingPatch | null }>(
      `/platform/pools/${encodeURIComponent(poolId)}/branding`,
      { method: "PUT", body },
    ),

  updateSiteBranding: (
    siteId: string,
    body: { branding: TenantBrandingPatch | null; totpCode?: string },
  ) =>
    apiFetch<{ siteId: string; tenantId: string; poolId: string | null; branding: TenantBrandingPatch | null }>(
      `/platform/sites/${encodeURIComponent(siteId)}/branding`,
      { method: "PUT", body },
    ),

  // ---------------- 平台开户设置 ----------------
  getPlatformSettings: () =>
    apiFetch<{ settings: PlatformSettingsData }>("/platform/settings"),

  updatePlatformSettings: (body: {
    tenantSelfSignup: boolean;
    totpCode?: string;
    reason?: string;
  }) =>
    apiFetch<{ settings: PlatformSettingsData }>("/platform/settings", {
      method: "PUT",
      body,
    }),
};

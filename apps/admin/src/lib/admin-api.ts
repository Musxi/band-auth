import { apiFetch } from "./http-client.ts";
import { adminTenantApi } from "./admin-tenant-api.ts";
import type {
  ActiveSessionItem,
  AdminMeResponse,
  AdminsListResponse,
  AuditLogsResponse,
  CreateTenantScimConnectionResponse,
  EffectivePolicyData,
  JwksKeySummaryItem,
  OutboxQueueResponse,
  OverviewResponse,
  PlatformChannelsStatus,
  PlatformPolicyData,
  PlatformSecuritySettings,
  PlatformUserItem,
  PolicySource,
  ReadSiteClaimsResponse,
  ResolveSiteSubjectResponse,
  SiteClaimDefinitionItem,
  SiteClaimValueType,
  SiteDetailResponse,
  SiteItem,
  TenantListItem,
  TenantScimConnectionItem,
  TenantSsoBindingItem,
  TombstoneItem,
  UpgradeRunItem,
  UpgradesStatusResponse,
  WriteSiteClaimResponse,
} from "./admin-types.ts";

export const ROLE_LABELS: Record<string, string> = {
  super_admin: "Super Admin",
  operator: "Operator",
  auditor: "Auditor（只读）",
  tenant_admin: "租户管理员",
  site_admin: "站点管理员",
  user: "普通用户",
};

export const LOGIN_METHOD_LABELS: Record<string, string> = {
  email_password: "邮箱 + 密码",
  username_password: "用户名 + 密码",
  phone_otp: "手机号 OTP",
  wechat_qr: "微信扫码",
  email_otp: "邮箱 OTP",
  magic_link: "Magic Link",
  passkey: "Passkey",
  social_google: "Google",
  social_github: "GitHub",
  social_microsoft: "Microsoft",
  social_discord: "Discord",
  social_facebook: "Facebook",
  social_twitch: "Twitch",
  social_twitter: "X (Twitter)",
  social_paypal: "PayPal",
  social_vercel: "Vercel",
};

export const POLICY_SOURCE_LABELS: Record<PolicySource, string> = {
  platform: "继承自平台",
  tenant: "继承自租户",
  site: "站点覆盖",
};

export const adminApi = {
  me: () => apiFetch<AdminMeResponse>("/platform/me"),
  overview: () => apiFetch<OverviewResponse>("/platform/overview"),
  setup2fa: () =>
    apiFetch<{ secret: string; otpauthUri: string; backupCodes: string[] }>("/platform/admin/2fa/setup", {
      method: "POST",
      body: {},
    }),
  verify2fa: (code: string) =>
    apiFetch<{ twoFactorEnabled: boolean; stepUpExpiresAt: string }>("/platform/admin/2fa/verify", {
      method: "POST",
      body: { code },
    }),
  stepUp: (code: string) =>
    apiFetch<{ stepUpActive: boolean; verifiedAt: string; expiresAt: string }>("/platform/admin/step-up", {
      method: "POST",
      body: { code },
    }),
  getPlatformPolicy: () =>
    apiFetch<{
      policy: PlatformPolicyData;
      securitySettings?: PlatformSecuritySettings;
      channels?: PlatformChannelsStatus;
      allLoginMethods: string[];
      capabilities: Record<string, boolean>;
    }>("/platform/policy"),
  updatePlatformPolicy: (body: Record<string, unknown>) =>
    apiFetch<{ policy: PlatformPolicyData; securitySettings?: PlatformSecuritySettings }>(
      "/platform/policy",
      { method: "PUT", body },
    ),
  getJwksStatus: () => apiFetch<{ keys: JwksKeySummaryItem[] }>("/platform/jwks/status"),
  rotateJwks: (body: { reason: string; totpCode?: string }) =>
    apiFetch<{ rotated: boolean; newKey: { id: string; alg: string; crv: string | null; createdAt: string } }>(
      "/platform/jwks/rotate",
      { method: "POST", body },
    ),
  listTenants: (q?: string) =>
    apiFetch<{ tenants: TenantListItem[] }>(
      q ? `/platform/tenants?q=${encodeURIComponent(q)}` : "/platform/tenants",
    ),
  createTenant: (body: { name: string; slug: string; subScope?: string; silentSso?: string }) =>
    apiFetch<{ tenant: { id: string; name: string; slug: string; status: string } }>("/platform/tenants", {
      method: "POST",
      body,
    }),
  getTenantDetail: (tenantId: string) =>
    apiFetch<{
      tenant: { id: string; name: string; slug: string; status: string; createdAt: string; updatedAt: string };
      policy: Partial<PlatformPolicyData> | null;
      effectivePolicy: EffectivePolicyData;
      sites: SiteItem[];
    }>(`/platform/tenants/${encodeURIComponent(tenantId)}`),
  updateTenant: (tenantId: string, body: Record<string, unknown>) =>
    apiFetch<{
      tenant: {
        id: string;
        name: string;
        slug?: string;
        status: string;
        createdAt?: string;
        updatedAt?: string;
      };
    }>(`/platform/tenants/${encodeURIComponent(tenantId)}`, { method: "PATCH", body }),
  updateTenantPolicy: (tenantId: string, body: Record<string, unknown>) =>
    apiFetch<{ tenantId: string; effectivePolicy: EffectivePolicyData }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/policy`,
      { method: "PUT", body },
    ),
  listTenantSso: (tenantId: string) =>
    apiFetch<{ tenantId: string; items: TenantSsoBindingItem[] }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/sso`,
    ),
  bindTenantSso: (
    tenantId: string,
    body: { providerId: string; organizationId?: string | null; enabled?: boolean },
  ) =>
    apiFetch<{ ok: boolean; binding: TenantSsoBindingItem }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/sso`,
      { method: "POST", body },
    ),
  listTenantScimConnections: (tenantId: string) =>
    apiFetch<{ tenantId: string; items: TenantScimConnectionItem[] }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/scim/connections`,
    ),
  createTenantScimConnection: (
    tenantId: string,
    body: { connectionId?: string; scopes?: string[] } = {},
  ) =>
    apiFetch<CreateTenantScimConnectionResponse>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/scim/connections`,
      { method: "POST", body },
    ),
  revokeTenantScimConnection: (tenantId: string, connectionId: string) =>
    apiFetch<{ ok: boolean; connectionId: string; revoked: number }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/scim/connections/${encodeURIComponent(connectionId)}`,
      { method: "DELETE" },
    ),
  listSites: (params?: { tenantId?: string; q?: string }) => {
    const qs = new URLSearchParams();
    if (params?.tenantId) qs.set("tenantId", params.tenantId);
    if (params?.q) qs.set("q", params.q);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<{ sites: SiteItem[] }>(`/platform/sites${suffix}`);
  },
  createSite: (body: Record<string, unknown>) =>
    apiFetch<{
      site: SiteItem;
      credentials: { clientId: string; clientSecret: string; shownOnce: boolean };
    }>("/platform/sites", { method: "POST", body }),
  getSiteDetail: (siteId: string) =>
    apiFetch<SiteDetailResponse>(`/platform/sites/${encodeURIComponent(siteId)}`),
  updateSite: (siteId: string, body: Record<string, unknown>) =>
    apiFetch<{ site: SiteItem }>(`/platform/sites/${encodeURIComponent(siteId)}`, {
      method: "PATCH",
      body,
    }),
  updateSitePolicy: (siteId: string, body: Record<string, unknown>) =>
    apiFetch<{ siteId: string; sitePolicy: Partial<PlatformPolicyData> | null; effectivePolicy: EffectivePolicyData }>(
      `/platform/sites/${encodeURIComponent(siteId)}/policy`,
      { method: "PUT", body },
    ),
  rotateSiteSecret: (siteId: string, body: { overlapHours?: number; reason?: string; totpCode?: string }) =>
    apiFetch<{
      clientId: string;
      clientSecret: string;
      shownOnce: boolean;
      overlapExpiresAt: string | null;
    }>(`/platform/sites/${encodeURIComponent(siteId)}/rotate-secret`, {
      method: "POST",
      body,
    }),
  createPreviewTicket: (siteId: string, redirectUri?: string) =>
    apiFetch<{
      ticket: {
        id: string;
        issuer: string;
        clientId: string;
        redirectUri: string;
        status: string;
        expiresAt: string;
      };
    }>(`/platform/sites/${encodeURIComponent(siteId)}/preview-tickets`, {
      method: "POST",
      body: redirectUri ? { redirectUri } : {},
    }),
  verifyPreviewTicket: (
    siteId: string,
    ticketId: string,
    actualConfig: { issuer: string; clientId: string; redirectUri: string },
  ) =>
    apiFetch<{
      verified: boolean;
      checks: Array<{ name: string; passed: boolean; value: string }>;
    }>(
      `/platform/sites/${encodeURIComponent(siteId)}/preview-tickets/${encodeURIComponent(ticketId)}/verify`,
      { method: "POST", body: { actualConfig } },
    ),
  blindMatch: (siteId: string, body: { identifierType: "email" | "phone"; value: string }) =>
    apiFetch<{
      matched: boolean;
      sub?: string;
      authorizedAt?: string;
      quota: { used: number; limit: number; dayKey: string };
    }>(`/platform/sites/${encodeURIComponent(siteId)}/blind-match`, {
      method: "POST",
      body,
    }),
  listSiteUsers: (siteId: string) =>
    apiFetch<{
      siteId: string;
      subStrategy: string;
      subScope: string;
      masked: boolean;
      users: Array<{
        sub: string;
        authorizedAt: string;
        claims: Record<string, unknown>;
        email?: string;
        name?: string;
      }>;
    }>(`/platform/sites/${encodeURIComponent(siteId)}/users`),
  defineSiteClaim: (
    siteId: string,
    body: {
      claimName: string;
      valueType: SiteClaimValueType;
      maxLength?: number;
      tenantWritable?: boolean;
    },
  ) =>
    apiFetch<{ definition: SiteClaimDefinitionItem }>(
      `/platform/sites/${encodeURIComponent(siteId)}/claims`,
      { method: "POST", body },
    ),
  readSiteClaims: (siteId: string, sub?: string) => {
    const qs = sub ? `?sub=${encodeURIComponent(sub)}` : "";
    return apiFetch<ReadSiteClaimsResponse>(
      `/platform/sites/${encodeURIComponent(siteId)}/claims${qs}`,
    );
  },
  writeSiteClaims: (
    siteId: string,
    body: { sub: string; claimName: string; value: unknown },
  ) =>
    apiFetch<WriteSiteClaimResponse>(`/platform/sites/${encodeURIComponent(siteId)}/claims`, {
      method: "PUT",
      body,
    }),
  resolveSiteSubject: (siteId: string, body: { userId?: string; actorSub?: string }) =>
    apiFetch<ResolveSiteSubjectResponse>(
      `/platform/sites/${encodeURIComponent(siteId)}/sub-resolve`,
      { method: "POST", body },
    ),
  listAdmins: () => apiFetch<AdminsListResponse>("/platform/admins"),
  grantAdmin: (body: Record<string, unknown>) =>
    apiFetch<{ granted: boolean }>("/platform/admins", { method: "POST", body }),
  revokeAdmin: (grantId: string, body: { reason?: string; totpCode?: string }) =>
    apiFetch<{ revoked: boolean }>(`/platform/admins/${encodeURIComponent(grantId)}`, {
      method: "DELETE",
      body,
    }),
  listAuditLogs: (params?: {
    cursor?: string | null;
    limit?: number;
    q?: string;
    result?: string;
    action?: string;
    actorId?: string;
    tenantId?: string;
    siteId?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.cursor) qs.set("cursor", params.cursor);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.q) qs.set("q", params.q);
    if (params?.result) qs.set("result", params.result);
    if (params?.action) qs.set("action", params.action);
    if (params?.actorId) qs.set("actorId", params.actorId);
    if (params?.tenantId) qs.set("tenantId", params.tenantId);
    if (params?.siteId) qs.set("siteId", params.siteId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<AuditLogsResponse>(`/platform/audit-logs${suffix}`);
  },
  listUsers: (params?: { q?: string; status?: string; poolId?: string; tenantId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.status) qs.set("status", params.status);
    if (params?.poolId) qs.set("poolId", params.poolId);
    if (params?.tenantId) qs.set("tenantId", params.tenantId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<{ users: PlatformUserItem[]; total: number }>(`/platform/users${suffix}`);
  },
  banUser: (userId: string, body: { reason: string; totpCode?: string }) =>
    apiFetch<{ banned: boolean; revokedSessions: number; outboxEventsEnqueued: number }>(
      `/platform/users/${encodeURIComponent(userId)}/ban`,
      { method: "POST", body },
    ),
  unbanUser: (userId: string, body: { reason: string; totpCode?: string }) =>
    apiFetch<{ banned: boolean }>(`/platform/users/${encodeURIComponent(userId)}/unban`, {
      method: "POST",
      body,
    }),
  tenantBlockUser: (userId: string, body: { tenantId: string; reason: string; totpCode?: string }) =>
    apiFetch<{ blocked: boolean; affectedSites: number; outboxEventsEnqueued: number }>(
      `/platform/users/${encodeURIComponent(userId)}/tenant-block`,
      { method: "POST", body },
    ),
  tenantUnblockUser: (userId: string, body: { tenantId: string; reason: string; totpCode?: string }) =>
    apiFetch<{ blocked: boolean }>(`/platform/users/${encodeURIComponent(userId)}/tenant-unblock`, {
      method: "POST",
      body,
    }),
  listTombstones: (params?: { identifierType?: string; value?: string }) => {
    const qs = new URLSearchParams();
    if (params?.identifierType) qs.set("identifierType", params.identifierType);
    if (params?.value) qs.set("value", params.value);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<{
      tombstones: TombstoneItem[];
      probe: { matched: boolean; identifierType: string; expiresAt?: string } | null;
    }>(`/platform/tombstones${suffix}`);
  },
  listSessions: (params?: { q?: string; userId?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.userId) qs.set("userId", params.userId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<{ sessions: ActiveSessionItem[]; total: number }>(`/platform/sessions${suffix}`);
  },
  forceRevokeSession: (sessionId: string, body: { reason?: string } = {}) =>
    apiFetch<{ revoked: boolean; outboxEventsEnqueued: number }>(
      `/platform/sessions/${encodeURIComponent(sessionId)}/revoke`,
      { method: "POST", body },
    ),
  revokeAllUserSessions: (userId: string, body: { reason?: string; totpCode?: string }) =>
    apiFetch<{ revoked: boolean; revokedCount: number; outboxEventsEnqueued: number }>(
      `/platform/users/${encodeURIComponent(userId)}/sessions/revoke-all`,
      { method: "POST", body },
    ),
  listEventOutbox: (params?: {
    status?: string;
    eventType?: string;
    q?: string;
    minLatencyMs?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set("status", params.status);
    if (params?.eventType) qs.set("eventType", params.eventType);
    if (params?.q) qs.set("q", params.q);
    if (params?.minLatencyMs) qs.set("minLatencyMs", params.minLatencyMs);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<OutboxQueueResponse>(`/platform/events/outbox${suffix}`);
  },
  redeliverOutboxEvent: (outboxId: string, body: { reason?: string } = {}) =>
    apiFetch<{
      redelivered: boolean;
      outboxId: string;
      status: string;
      receiptStatus?: string;
      latencyMs?: number;
      attempts?: number;
      errorReason?: string;
    }>(`/platform/events/outbox/${encodeURIComponent(outboxId)}/redeliver`, {
      method: "POST",
      body,
    }),
  impersonateUser: (body: { targetUserId: string; reason: string; totpCode?: string }) =>
    apiFetch<{
      ok: boolean;
      impersonating: {
        sessionId: string;
        impersonatedBy: string;
        targetUser: { id: string; email: string; name: string };
        expiresAt: string;
      };
    }>("/platform/admin/impersonate", {
      method: "POST",
      body,
    }),
  stopImpersonating: () =>
    apiFetch<{ ok: boolean; restoredAdminSession: boolean }>("/platform/admin/stop-impersonating", {
      method: "POST",
      body: {},
    }),
  getUpgradeStatus: (targetVersion?: string) => {
    const qs = targetVersion ? `?targetVersion=${encodeURIComponent(targetVersion)}` : "";
    return apiFetch<UpgradesStatusResponse>(`/platform/upgrades/status${qs}`);
  },
  triggerUpgrade: (body: {
    targetVersion: string;
    reason: string;
    bypassCooldown?: boolean;
    totpCode?: string;
  }) =>
    apiFetch<{ run: UpgradeRunItem }>("/platform/upgrades/trigger", {
      method: "POST",
      body,
    }),
  approveUpgrade: (
    runId: string,
    body: { acknowledgedSchemaDiff?: boolean; totpCode?: string },
  ) =>
    apiFetch<{ run: UpgradeRunItem }>(`/platform/upgrades/${encodeURIComponent(runId)}/approve`, {
      method: "POST",
      body,
    }),
  cancelUpgrade: (runId: string, body: { reason?: string; totpCode?: string }) =>
    apiFetch<{ run: UpgradeRunItem }>(`/platform/upgrades/${encodeURIComponent(runId)}/cancel`, {
      method: "POST",
      body,
    }),
  ...adminTenantApi,
};

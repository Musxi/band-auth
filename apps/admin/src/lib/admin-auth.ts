/**
 * 管理台同源会话与 /platform/* 治理 API 客户端（PLAN v1.6 P1/P2）。
 *
 * 与登录页同源挂在 auth.api.band（/admin/*），直接复用平台会话 Cookie，
 * 写操作自动携带同源 Cookie 与 JSON 头，不需要第三方 Cookie 或额外 CORS。
 */

export interface AdminUser {
  id: string;
  email: string;
  name?: string | null;
  emailVerified?: boolean;
  role?: string;
  twoFactorEnabled?: boolean;
}

export interface TenantGrantItem {
  id: string;
  tenantId: string;
  siteId: string | null;
  role: "tenant_admin" | "site_admin";
}

export interface AdminAccessInfo {
  effectiveRole: "super_admin" | "operator" | "auditor" | "tenant_admin" | "site_admin" | "user";
  platformRole: "super_admin" | "operator" | "auditor" | null;
  isAnyAdmin: boolean;
  isPlatformAdmin: boolean;
  isReadOnly: boolean;
  tenantGrants: TenantGrantItem[];
  clientGrants: Array<{ id: string; clientId: string; userId: string }>;
  visibleModules: string[];
  canWriteTenants: boolean;
  canManageTenantPolicy?: boolean;
  canCreateSites?: boolean;
  canWriteSites: boolean;
  canRotateSecret: boolean;
  canManagePlatformPolicy: boolean;
  canManageAdmins: boolean;
}

export interface AdminSecurityInfo {
  requireAdmin2FA: boolean;
  twoFactorEnabled: boolean;
  stepUpActive: boolean;
  stepUpExpiresAt: string | null;
}

export interface AdminMeResponse {
  user: AdminUser;
  access: AdminAccessInfo;
  security: AdminSecurityInfo;
}

export type PolicySource = "platform" | "tenant" | "site";

export interface EffectivePolicyData {
  loginMethods: string[];
  requireRealEmail: boolean;
  sessionTtl: number;
  claimPolicy: Record<string, unknown>;
  silentSso: "off" | "on" | "ask";
  subScope: "tenant" | "site";
  sources: {
    loginMethods: PolicySource;
    requireRealEmail: PolicySource;
    sessionTtl: PolicySource;
    claimPolicy: PolicySource;
    silentSso: PolicySource;
    subScope: PolicySource;
  };
}

export interface PlatformPolicyData {
  loginMethods: string[];
  requireRealEmail: boolean;
  sessionTtl: number;
  silentSso: "off" | "on" | "ask";
  subScope: "tenant" | "site";
}

export interface PlatformSecuritySettings {
  wechatAllowOpenidFallback: boolean;
  anonymousEnabled: boolean;
}

export interface PlatformChannelsStatus {
  socialProviders: Array<{
    id: string;
    label: string;
    methodKey: string;
    configured: boolean;
  }>;
  wechatConfigured: boolean;
  turnstileConfigured: boolean;
}

export interface JwksKeySummaryItem {
  id: string;
  alg: string;
  crv: string | null;
  createdAt: string;
  expiresAt: string | null;
  status: "active" | "grace_period" | "expired";
}

export interface OverviewResponse {
  scope: string;
  metrics: {
    totalUsers: number;
    activeTenants: number;
    totalTenants: number;
    activeSites: number;
    totalSites: number;
    todaySessions: number;
    pendingOutboxEvents: number;
    failedOutboxEvents: number;
    deadLetterOutboxEvents?: number;
    deliveredOutboxEvents?: number;
    outboxP95LatencyMs?: number | null;
    outboxSuccessRate?: number | null;
    recentAuditCount: number;
  };
  platformPolicy: PlatformPolicyData;
  capabilities: Record<string, boolean>;
}

export interface PlatformUserItem {
  id: string;
  name: string;
  email: string;
  isSyntheticEmail: boolean;
  emailVerified: boolean;
  role: string;
  banned: boolean;
  banReason: string | null;
  twoFactorEnabled: boolean;
  lifecycleStatus: "active" | "banned" | "deleting";
  scheduledDeleteAt: string | null;
  activeSessions: number;
  memberships: Array<{
    tenantId: string;
    tenantName: string;
    tenantSlug: string;
    status: string;
  }>;
  createdAt: string;
}

export interface TombstoneItem {
  id: string;
  identifierType: "email" | "phone" | "unionid";
  identifierHmacPrefix: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

export interface ActiveSessionItem {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  ipAddress: string | null;
  userAgent: string | null;
  isCurrent: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface EventReceiptRecord {
  id: string;
  outboxId: string;
  clientId: string;
  status: string;
  latencyMs: number | null;
  receivedAt: string;
}

export interface OutboxQueueItem {
  id: string;
  eventType: string;
  clientId: string;
  siteName: string | null;
  attempts: number;
  nextAttemptAt: string;
  status: "pending" | "delivered" | "failed" | "dead_letter";
  createdAt: string;
  latestReceipt: EventReceiptRecord | null;
  receipts: EventReceiptRecord[];
}

export interface OutboxQueueResponse {
  items: OutboxQueueItem[];
  summary: {
    total: number;
    pending: number;
    delivered: number;
    failed: number;
    deadLetter: number;
    p95LatencyMs: number | null;
    successRate: number | null;
  };
}

export interface TenantListItem {
  id: string;
  name: string;
  slug: string;
  status: "active" | "suspended" | "deleted";
  siteCount: number;
  activeSiteCount: number;
  effectivePolicy: EffectivePolicyData;
  createdAt: string;
  updatedAt: string;
}

export interface SiteItem {
  id: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  clientId: string;
  displayName: string;
  status: "active" | "disabled";
  subStrategy: "pairwise" | "global";
  domain: string | null;
  logoUrl: string | null;
  contactEmail: string | null;
  verified: boolean;
  requireRealEmail: boolean;
  allowedEmailDomains: string[];
  introspectionMode: string;
  allowlistedRedirectHosts: string[];
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  backchannelLogoutUri: string | null;
  backchannelLogoutSessionRequired: boolean;
  scopes: string[];
  securityBaseline: {
    subjectType: string;
    enableEndSession: boolean;
    skipConsent: boolean;
    requirePKCE: boolean;
    disabled: boolean;
    tokenEndpointAuthMethod: string;
  };
  secretOverlapExpiresAt: string | null;
  effectivePolicy: EffectivePolicyData;
  createdAt: string;
  updatedAt: string;
}

export interface SiteDetailResponse {
  site: SiteItem;
  sitePolicy: Partial<PlatformPolicyData> | null;
  tenantPolicy: Partial<PlatformPolicyData> | null;
  platformPolicy: PlatformPolicyData;
  claimDefinitions: Array<{
    id: string;
    clientId: string;
    claimName: string;
    valueType: string;
    maxLength: number;
    tenantWritable: boolean;
    createdAt: string;
  }>;
}

export interface AuditLogItem {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  tenantId: string | null;
  siteId: string | null;
  targetType: string;
  targetId: string | null;
  result: "success" | "denied" | "error";
  reason: string | null;
  targetSnapshot: Record<string, unknown> | null;
  createdAt: string;
}

export interface AuditLogsResponse {
  items: AuditLogItem[];
  nextCursor: string | null;
  hasMore: boolean;
  limit: number;
}

export interface AdminsListResponse {
  platformAdmins: Array<{
    userId: string;
    email: string;
    name: string;
    role: string;
    twoFactorEnabled: boolean;
    createdAt: string;
  }>;
  scopedAdmins: Array<{
    id: string;
    userId: string;
    email: string;
    name: string;
    twoFactorEnabled: boolean;
    role: string;
    tenantId: string;
    tenantName: string;
    siteId: string | null;
    siteName: string | null;
    grantedBy: string;
    createdAt: string;
  }>;
}

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.code = code;
  }
}

export type SessionCheckResult =
  | { status: "authenticated"; me: AdminMeResponse }
  | { status: "unauthenticated" }
  | { status: "error"; message: string };

const API_BASE = (
  import.meta.env.VITE_AUTH_BASE_URL ||
  (typeof window !== "undefined" ? window.location.origin : "")
).replace(/\/$/, "");

export function buildAdminLoginUrl(currentHref?: string): string {
  let returnTo = "/admin/";
  try {
    const parsed = new URL(
      currentHref || (typeof window !== "undefined" ? window.location.href : "https://auth.api.band/admin/"),
    );
    const candidate = `${parsed.pathname}${parsed.search}`;
    if (candidate.startsWith("/") && !candidate.startsWith("//")) {
      returnTo = candidate;
    }
  } catch {
    returnTo = "/admin/";
  }
  return `${API_BASE}/login?return_to=${encodeURIComponent(returnTo)}`;
}

export async function apiFetch<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: "include",
    headers,
    body,
  });

  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const code = typeof payload?.error === "string" ? payload.error : "request_failed";
    const desc =
      typeof payload?.errorDescription === "string"
        ? payload.errorDescription
        : typeof payload?.message === "string"
          ? payload.message
          : `请求失败（HTTP ${response.status}）`;
    throw new AdminApiError(response.status, code, desc);
  }

  return payload as T;
}

export async function fetchAdminSession(): Promise<SessionCheckResult> {
  try {
    // 先通过 /get-session 检查登录态（未登录返回 200 null，避免浏览器控制台产生 401 噪音）
    const sessionRes = await fetch(`${API_BASE}/get-session`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });

    if (sessionRes.status === 401 || sessionRes.status === 403) {
      return { status: "unauthenticated" };
    }
    if (!sessionRes.ok) {
      return { status: "error", message: `会话状态校验失败（HTTP ${sessionRes.status}）` };
    }

    const sessionPayload = (await sessionRes.json().catch(() => null)) as
      | { user?: { id?: string } }
      | null;
    if (!sessionPayload?.user?.id) {
      return { status: "unauthenticated" };
    }

    const meRes = await fetch(`${API_BASE}/platform/me`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });

    if (meRes.status === 401) {
      return { status: "unauthenticated" };
    }
    if (!meRes.ok) {
      return { status: "error", message: `管理权限校验失败（HTTP ${meRes.status}）` };
    }

    const me = (await meRes.json().catch(() => null)) as AdminMeResponse | null;
    if (!me || !me.user || !me.user.id) {
      return { status: "unauthenticated" };
    }

    return { status: "authenticated", me };
  } catch {
    return { status: "error", message: "无法连接认证服务，请检查网络或服务状态" };
  }
}

export async function signOutAdmin(): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE}/sign-out`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    return response.ok;
  } catch {
    return false;
  }
}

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
      {
        method: "PUT",
        body,
      },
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
    apiFetch<{ tenant: { id: string; name: string; status: string } }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}`,
      { method: "PATCH", body },
    ),
  updateTenantPolicy: (tenantId: string, body: Record<string, unknown>) =>
    apiFetch<{ tenantId: string; effectivePolicy: EffectivePolicyData }>(
      `/platform/tenants/${encodeURIComponent(tenantId)}/policy`,
      { method: "PUT", body },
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
  listAdmins: () => apiFetch<AdminsListResponse>("/platform/admins"),
  grantAdmin: (body: Record<string, unknown>) =>
    apiFetch<{ granted: boolean }>("/platform/admins", { method: "POST", body }),
  revokeAdmin: (grantId: string, body: { reason?: string; totpCode?: string }) =>
    apiFetch<{ revoked: boolean }>(`/platform/admins/${encodeURIComponent(grantId)}`, {
      method: "DELETE",
      body,
    }),
  listAuditLogs: (params?: { cursor?: string | null; limit?: number; q?: string; result?: string }) => {
    const qs = new URLSearchParams();
    if (params?.cursor) qs.set("cursor", params.cursor);
    if (params?.limit) qs.set("limit", String(params.limit));
    if (params?.q) qs.set("q", params.q);
    if (params?.result) qs.set("result", params.result);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return apiFetch<AuditLogsResponse>(`/platform/audit-logs${suffix}`);
  },
  listUsers: (params?: { q?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.q) qs.set("q", params.q);
    if (params?.status) qs.set("status", params.status);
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
};

export interface UpgradeCheckItem {
  key: string;
  label: string;
  status: "pending" | "running" | "passed" | "failed" | "skipped";
  summary?: string;
  url?: string;
  durationMs?: number;
}

export interface UpgradeRunItem {
  id: string;
  fromVersion: string;
  toVersion: string;
  status:
    | "queued"
    | "running"
    | "awaiting_approval"
    | "failed"
    | "releasing"
    | "released"
    | "cancelled"
    | "timed_out";
  branchName: string;
  prNumber: number | null;
  prUrl: string | null;
  reusedRenovatePr: boolean;
  workflowRunId: string | null;
  headSha: string | null;
  triggeredBy: string;
  triggeredReason: string;
  bypassCooldown: boolean;
  approvedBy: string | null;
  approvedAt: string | null;
  acknowledgedSchemaDiff: boolean;
  checks: UpgradeCheckItem[];
  allChecksPassed: boolean;
  schemaDiffSql: string;
  hasSchemaDiff: boolean;
  hasDestructiveDdl: boolean;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface UpgradeCandidateInfo {
  available: boolean;
  registryReachable: boolean;
  currentVersion: string;
  targetVersion: string | null;
  sameMajor: boolean;
  strictlyNewer: boolean;
  packagesAligned: boolean;
  missingOrMismatchedPackages: Array<{ pkg: string; reason: string }>;
  deprecated: boolean;
  deprecatedReason: string | null;
  hasProvenance: boolean;
  publishedAt: string | null;
  cooldownDays: number;
  cooldownEndsAt: string | null;
  inCooldown: boolean;
  cooldownRemainingHours: number;
  canTriggerWithoutBypass: boolean;
  canTriggerWithBypass: boolean;
  blockers: string[];
  renovatePr: {
    prNumber: number;
    prUrl: string;
    branchName: string;
    headSha: string | null;
    title: string;
  } | null;
}

export interface UpgradesStatusResponse {
  currentVersion: string;
  packages: string[];
  cooldownDays: number;
  githubRepo: string | null;
  githubConfigured: boolean;
  candidate: UpgradeCandidateInfo;
  activeRun: UpgradeRunItem | null;
  runs: UpgradeRunItem[];
  permissions: {
    canTrigger: boolean;
    canApprove: boolean;
    requiresFourEyes: boolean;
  };
  rollbackRunbook: {
    maxRecoveryMinutes: number;
    steps: string[];
  };
}

export async function fetchImpersonatedBy(): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE}/get-session`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      session?: { impersonatedBy?: string | null };
      extensions?: { impersonatedBy?: string | null };
    } | null;
    const val = data?.session?.impersonatedBy || data?.extensions?.impersonatedBy || null;
    return typeof val === "string" && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

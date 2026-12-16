import type {
  AccountUiMode,
  BrandingResponseDto,
  EventReceiptItem,
  JwksKeySummary,
  LoginUiMode,
  M2mScope,
  OverviewMetrics,
  PolicySource,
  SilentSso,
  SmsGatewayConfigDto,
  SubScope,
  TenantBrandingConfig,
  TenantBrandingPatch,
  TenantDomainDto,
  TenantDomainKind,
  TenantDomainStatus,
  TenantDomainVerificationRecord,
  TenantRole,
  TenantWebhookDeliveryDto,
  TenantWebhookDto,
  TombstoneRecord,
} from "@idp/contracts";

export type {
  AccountUiMode,
  BrandingResponseDto,
  LoginUiMode,
  M2mScope,
  PolicySource,
  SilentSso,
  SmsGatewayConfigDto,
  SubScope,
  TenantBrandingConfig,
  TenantBrandingPatch,
  TenantDomainKind,
  TenantDomainStatus,
  TenantDomainVerificationRecord,
  TenantWebhookDeliveryDto,
  TenantWebhookDto,
};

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
  role: TenantRole;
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

export interface ClaimPolicyConfig {
  includeOrgClaims?: boolean;
  includeSiteClaims?: boolean;
  [key: string]: unknown;
}

export interface EffectivePolicyData {
  loginMethods: string[];
  requireRealEmail: boolean;
  sessionTtl: number;
  claimPolicy: ClaimPolicyConfig;
  silentSso: SilentSso;
  subScope: SubScope;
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
  silentSso: SilentSso;
  subScope: SubScope;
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
  mailerConfigured?: boolean;
  smsConfigured?: boolean;
}

export type JwksKeySummaryItem = JwksKeySummary;

export interface OverviewResponse {
  scope: string;
  metrics: OverviewMetrics;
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

export type TombstoneItem = TombstoneRecord;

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

export type EventReceiptRecord = EventReceiptItem;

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

export interface WorkspaceAdminInvitationItem {
  id: string;
  tenantId: string;
  email: string;
  role: "tenant_admin";
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
  inviterId: string;
  createdAt: string;
  updatedAt: string;
  acceptedAt: string | null;
  revokedAt: string | null;
}

export interface SiteItem {
  id: string;
  tenantId: string;
  poolId?: string | null;
  poolLocked?: boolean;
  authDomainId?: string | null;
  tenantName: string;
  tenantSlug: string;
  clientId: string;
  displayName: string;
  status: "active" | "disabled";
  subStrategy: "pairwise" | "global";
  domain: string | null;
  logoUrl: string | null;
  contactEmail: string | null;
  loginUiMode?: LoginUiMode;
  customLoginUrl?: string | null;
  customAccountUrl?: string | null;
  accountUiMode?: AccountUiMode;
  siteUrl?: string | null;
  allowedCorsOrigins?: string[];
  m2mScopes?: M2mScope[];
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

export type SiteClaimValueType = "string" | "number" | "boolean" | "string[]";

export interface SiteClaimDefinitionItem {
  id: string;
  clientId: string;
  claimName: string;
  valueType: SiteClaimValueType | string;
  maxLength: number;
  tenantWritable: boolean;
  createdAt?: string;
}

export interface SiteDetailResponse {
  site: SiteItem;
  sitePolicy:
    | (Partial<PlatformPolicyData> & {
        claimPolicy?: ClaimPolicyConfig | null;
        branding?: Record<string, unknown>;
      })
    | null;
  tenantPolicy:
    | (Partial<PlatformPolicyData> & {
        claimPolicy?: ClaimPolicyConfig | null;
      })
    | null;
  platformPolicy: PlatformPolicyData;
  claimDefinitions: SiteClaimDefinitionItem[];
}

export interface ReadSiteClaimsResponse {
  clientId: string;
  sub?: string;
  claims?: Record<string, unknown>;
  definitions?: Array<{
    id: string;
    claimName: string;
    valueType: SiteClaimValueType | string;
    maxLength: number;
    tenantWritable: boolean;
  }>;
}

export interface WriteSiteClaimResponse {
  clientId: string;
  sub: string;
  claimName: string;
  value: unknown;
  source: "tenant" | "platform";
  updatedAt: string;
}

export interface ResolveSiteSubjectResponse {
  siteId?: string;
  tenantId?: string;
  subStrategy?: string;
  subScope: SubScope;
  sector?: string;
  sub?: string;
  matched?: boolean;
  candidateCount?: number;
  userId?: string;
}

export interface TenantSsoBindingItem {
  id: string;
  tenantId: string;
  providerId: string;
  organizationId: string | null;
  enabled: boolean;
  createdBy?: string;
  createdAt?: string;
}

export interface TenantScimConnectionItem {
  id: string;
  tenantId: string;
  connectionId: string;
  provisioningDomainId?: string;
  tokenPrefix: string;
  scopes: string[];
  enabled: boolean;
  createdBy?: string;
  createdAt?: string;
  revokedAt?: string | null;
}

export interface CreateTenantScimConnectionResponse {
  ok: boolean;
  connection: {
    id: string;
    tenantId: string;
    connectionId: string;
    provisioningDomainId: string;
    tokenPrefix: string;
    scopes: string[];
  };
  bearerToken: string;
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

export interface UserPoolItem {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
  isDefault: boolean;
  signupEnabled: boolean;
  subScope: "pool" | "app";
  loginMethods: string[] | null;
  branding: TenantBrandingPatch | null;
  capabilities?: Record<string, boolean> | null;
  hasSmsGateway?: boolean;
  siteCount?: number;
  domainCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface PoolDetailResponse {
  pool: UserPoolItem;
  sites: Array<{
    id: string;
    clientId: string;
    displayName: string;
    status: string;
    loginUiMode: LoginUiMode;
  }>;
  domains: Array<{
    id: string;
    hostname: string;
    kind: TenantDomainKind;
    status: TenantDomainStatus;
    sslStatus: string | null;
    createdAt: string;
  }>;
}

export type TenantDomainItem = TenantDomainDto;

export interface TenantDomainsListResponse {
  domains: TenantDomainItem[];
  fallbackOrigin: string | null;
  cfSaasConfigured: boolean;
}

export interface PlatformSettingsData {
  key: string;
  tenantSelfSignup: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export type SessionCheckResult =
  | { status: "authenticated"; me: AdminMeResponse }
  | { status: "unauthenticated" }
  | { status: "error"; message: string };

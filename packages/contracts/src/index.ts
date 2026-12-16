/**
 * @idp/contracts — 平台自有领域类型与 DTO
 * 业务代码只依赖本包，不直接 import Better Auth 类型（§5.8 防腐层）。
 */

/** 默认对外展示应用名称，可通过环境变量 APP_NAME / VITE_APP_NAME 覆盖 */
export const DEFAULT_APP_NAME = "Band Auth";

const APP_NAME_CONTROL_CHARS_RE = /[\x00-\x1f\x7f]+/g;

/** 清理可选展示应用名称：剥离控制字符/换行并折叠空白，空结果返回 undefined */
export function sanitizeOptionalAppName(raw?: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(APP_NAME_CONTROL_CHARS_RE, " ").replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

/** 规范化对外展示应用名称：剥离控制字符/换行，空白回退 DEFAULT_APP_NAME */
export function normalizeAppName(raw?: string): string {
  return sanitizeOptionalAppName(raw) ?? DEFAULT_APP_NAME;
}

export type LoginMethod =
  | "email_password"
  | "username_password"
  | "phone_otp"
  | "wechat_qr"
  | "email_otp"
  | "magic_link"
  | "passkey"
  | "social_google"
  | "social_github"
  | "social_microsoft"
  | "social_discord"
  | "social_facebook"
  | "social_twitch"
  | "social_twitter"
  | "social_paypal"
  | "social_vercel";

import type { SiteUiConfigInfo } from "./branding.ts";
import type { SubScope } from "./pool-context.ts";

export type SubStrategy = "pairwise" | "global";

export type {
  AccountUiMode,
  CanonicalSubScope,
  LoginUiMode,
  PoolContext,
  PoolMode,
  SubScope,
} from "./pool-context.ts";
export {
  PLATFORM_POOL_ID,
  PLATFORM_TENANT_ID,
  buildDefaultPlatformPoolContext,
  normalizeSubScope,
} from "./pool-context.ts";

/** 静默登录三档（FR-B52），默认 off */
export type SilentSso = "off" | "on" | "ask";

export type TenantStatus = "active" | "suspended" | "deleted";
export type MembershipStatus = "pending" | "active" | "suspended" | "removed";
export type SiteStatus = "active" | "disabled";

export type PlatformRole = "super_admin" | "operator" | "auditor" | "site_admin";
export type TenantRole = "tenant_admin" | "site_admin";

/** UserInfo 输出契约（FR-B13 P0-3 决策）：合成邮箱省略 email 字段，不返回 null */
export interface UserInfo {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  [key: string]: unknown;
}

/** 盲匹配响应（FR-B24）：只回命中与 sub，不回 PII */
export interface BlindMatchResult {
  matched: boolean;
  sub?: string;
  authorizedAt?: string;
}

/**
 * P0-1 决策：pairwise sub 反查 user_id。
 *
 * Better Auth oauth-provider 1.7.29 原生 pairwise sub 算法：
 *   HMAC-SHA256(pairwiseSecret, `${sector}.${user_id}`)
 * 其中 sector 在 subScope=site 时为站点 redirect_uri host，在 subScope=tenant 时为租户共享 sector。
 * 站点管理员传 actor_sub 调管理 API 时，平台需还原 user_id 做授权校验。
 * 采用「候选集派生比对」方案（不新增 client_subject 映射表）：
 *   1. 由 client_admin_grant 得到该 client 的管理员候选集（user_id 列表，上限 10 人）
 *   2. 逐个用 sector + 候选 user_id 派生 sub，与 actor_sub 常量时间比对（遍历全量候选不早退）
 *   3. 命中即得 user_id；均未命中则拒绝
 * 优点：无映射表、sub 策略切换不产生陈旧映射；代价：候选集上限约束。
 */
export interface SubLookupCandidate {
  userId: string;
  sector: string;
}

export interface SubDeriver {
  derive(userId: string, sector: string): string;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** 从候选集中反查 actor_sub 对应的 user_id；遍历全部候选防时序泄露，未命中或超上限返回 null */
export function resolveActorUserId(
  actorSub: string,
  candidates: readonly SubLookupCandidate[],
  deriver: SubDeriver,
): string | null {
  const MAX_CANDIDATES = 10;
  if (candidates.length === 0 || candidates.length > MAX_CANDIDATES) return null;
  let matchedUserId: string | null = null;
  for (const candidate of candidates) {
    const derived = deriver.derive(candidate.userId, candidate.sector);
    if (constantTimeEqual(derived, actorSub) && matchedUserId === null) {
      matchedUserId = candidate.userId;
    }
  }
  return matchedUserId;
}

// ---------------------------------------------------------------------------
// 租户 / 网站接入契约（D3，PRD §7.8 / FR-B20 / FR-C10~C13 / FR-B55）
// ---------------------------------------------------------------------------

/** 机构（租户）：业务由租户自己实现，平台只管身份与策略 */
export interface Tenant {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

/** 机构下的网站：一个 site 对应一个 OIDC client */
export interface TenantSite {
  id: string;
  tenantId: string;
  clientId: string;
  displayName: string;
  status: SiteStatus;
  createdAt: string;
}

/** 租户成员关系：不含租户业务 profile（ADR-001） */
export interface TenantMembership {
  tenantId: string;
  userId: string;
  status: MembershipStatus;
  joinedAt?: string;
  removedAt?: string;
}

/** 站点授权：oauthConsent 的只读投影，不含 roles/claims */
export interface SiteGrant {
  siteId: string;
  userId: string;
  status: "active" | "revoked";
  grantedAt: string;
  revokedAt?: string;
}

/** 分层策略：网站可空字段表示继承租户 */
export interface TenantPolicy {
  tenantId: string;
  loginMethods: readonly LoginMethod[];
  requireRealEmail: boolean;
  sessionTtl?: number;
  claimPolicy?: Record<string, unknown>;
  silentSso: SilentSso;
  subScope: SubScope;
}

export interface SitePolicy {
  siteId: string;
  loginMethods?: readonly LoginMethod[];
  redirectUris?: readonly string[];
  branding?: Record<string, unknown>;
  requireRealEmail?: boolean;
  sessionTtl?: number;
  claimPolicy?: Record<string, unknown>;
  silentSso?: SilentSso;
  subScope?: SubScope;
}

/** 平台级基线策略（三层策略最顶层：平台 → 租户 → 站点，FR-C13 / FR-B50） */
export interface PlatformPolicy {
  loginMethods: readonly LoginMethod[];
  requireRealEmail: boolean;
  sessionTtl: number;
  silentSso: SilentSso;
  subScope: SubScope;
}

export type PolicySource = "platform" | "tenant" | "site";

/** 三层合并后的站点生效策略与逐字段继承来源 */
export interface EffectiveSitePolicy {
  loginMethods: readonly LoginMethod[];
  requireRealEmail: boolean;
  sessionTtl: number;
  claimPolicy: Record<string, unknown>;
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

export interface ClaimDefinition {
  id: string;
  clientId: string;
  claimName: string;
  valueType: "string" | "boolean" | "number" | "string[]";
  maxLength: number;
  tenantWritable: boolean;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  tenantId?: string | null;
  siteId?: string | null;
  targetType: string;
  targetId?: string | null;
  result: "success" | "denied" | "error";
  reason?: string | null;
  targetSnapshot?: Record<string, unknown> | null;
  createdAt: string;
}

export interface TenantAdminGrant {
  id: string;
  tenantId: string;
  siteId?: string | null;
  userId: string;
  role: TenantRole;
  grantedBy: string;
  revokedAt?: string | null;
  createdAt: string;
}

export interface OverviewMetrics {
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
}

export type TombstoneIdentifierType = "email" | "phone" | "unionid";

export interface TombstoneRecord {
  id: string;
  identifierType: TombstoneIdentifierType;
  identifierHmacPrefix: string;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

export interface AccountDeletionStatus {
  id: string;
  userId: string;
  status: "cooling_down" | "cancelled" | "completed";
  reason?: string | null;
  requestedAt: string;
  scheduledDeleteAt: string;
  cancelledAt?: string | null;
  completedAt?: string | null;
}

export interface EmailChangeStatus {
  id: string;
  currentEmail: string;
  newEmail: string;
  status: "pending" | "conflict_pending" | "confirmed" | "cancelled" | "expired";
  requiresMergeConfirmation: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface EventReceiptItem {
  id: string;
  outboxId: string;
  clientId: string;
  status: string;
  latencyMs: number | null;
  receivedAt: string;
}

export interface EventOutboxItem {
  id: string;
  eventType: string;
  clientId: string;
  siteName?: string | null;
  attempts: number;
  nextAttemptAt: string;
  status: "pending" | "delivered" | "failed" | "dead_letter";
  createdAt: string;
  latestReceipt?: EventReceiptItem | null;
  receipts?: EventReceiptItem[];
}

/** 创建 client 时由平台单一服务函数强制写入的默认值（FR-B20 / A-S3） */
export interface ClientDefaults {
  subjectType: "pairwise";
  subScope: SubScope;
  enableEndSession: true;
  skipConsent: true;
  redirectUris: readonly string[];
  requirePkce: true;
}

/** 预演 ticket：绑定 env 合并后的实际生效配置（FR-C11 配置一致性守卫） */
export interface PreviewTicket {
  id: string;
  issuer: string;
  clientId: string;
  redirectUri: string;
  requestedBy?: string;
  status: "pending" | "verified" | "failed";
  createdAt: string;
}

export interface PreviewVerificationInput {
  ticketId: string;
  actualConfig: {
    issuer: string;
    clientId: string;
    redirectUri: string;
  };
}

/** 租户后台一键接入向导的一次性短 TTL 链接（FR-C11 / M4） */
export interface ConnectLink {
  url: string;
  expiresAt: string;
  actorSub: string;
}

export interface ConnectLinkRequest {
  tenantId: string;
  siteId?: string;
  role: TenantRole;
}

export interface SocialProviderStatusItem {
  id: string;
  label: string;
  methodKey: LoginMethod;
  configured: boolean;
  enabled: boolean;
}

/** OTP 验证码默认有效期（秒，与 @idp/auth 插件 expiresIn 对齐） */
export const DEFAULT_OTP_EXPIRES_IN_SEC = 300;
/** OTP 验证码默认重发冷却时间（秒） */
export const DEFAULT_OTP_RESEND_COOLDOWN_SEC = 60;

export interface PublicLoginMethodsResponse {
  clientId: string | null;
  siteName: string | null;
  appName: string;
  effectiveMethods: LoginMethod[];
  capabilities: Record<string, boolean>;
  anonymousEnabled: boolean;
  oneTapEnabled: boolean;
  lastLoginMethodEnabled: boolean;
  socialProviders: SocialProviderStatusItem[];
  wechat: {
    configured: boolean;
    enabled: boolean;
    fallbackEnabled: boolean;
  };
  turnstile: {
    enabled: boolean;
    siteKey: string | null;
  };
  otpExpiresInSec: number;
  otpResendCooldownSec: number;
  ssoDomains?: Array<{
    providerId: string;
    displayName?: string;
    domains?: string[];
  }>;
  turnstileSiteKey?: string | null;
  oneTapClientId?: string | null;
  ui?: SiteUiConfigInfo | null;
}

export interface JwksKeySummary {
  id: string;
  alg: string;
  crv: string | null;
  createdAt: string;
  expiresAt: string | null;
  status: "active" | "grace_period" | "expired";
}

/** 用户端 client 管理端点一律禁用（FR-B55）；本类型只用于返回 403/404 的统一结构 */
export interface ClientManagementDenied {
  error: "client_management_forbidden";
}

// ---------------------------------------------------------------------------
// 统一错误码（D3）
// ---------------------------------------------------------------------------

export type AppErrorCode =
  | "invalid_request"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "invalid_origin"
  | "invalid_redirect_uri"
  | "preview_config_mismatch"
  | "preview_not_verified"
  | "client_management_forbidden"
  | "tenant_mismatch"
  | "pool_mismatch"
  | "site_mismatch"
  | "signup_disabled"
  | "tenant_self_signup_disabled"
  | "reserved_email_domain"
  | "email_domain_not_allowed"
  | "identity_tombstoned"
  | "account_deleting"
  | "tenant_blocked"
  | "email_conflict_requires_confirmation"
  | "last_login_method_cannot_unlink"
  | "login_method_disabled"
  | "wechat_unionid_missing"
  | "account_claim_required"
  | "captcha_failed"
  | "password_compromised"
  | "anonymous_platform_only"
  | "sms_cooldown"
  | "sms_daily_limit"
  | "sub_scope_not_allowed"
  | "two_factor_required"
  | "step_up_required"
  | "widget_token_expired"
  | "capability_disabled"
  | "cf_saas_not_configured"
  | "internal_error";

export interface AppErrorBody {
  error: AppErrorCode;
  errorDescription: string;
  /** 固定文案，不回显调用方传入的 error_description（租户端审核轻微项） */
  requestId?: string;
}

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly requestId?: string;

  constructor(code: AppErrorCode, description: string, requestId?: string) {
    super(description);
    this.name = "AppError";
    this.code = code;
    this.requestId = requestId;
  }

  toBody(): AppErrorBody {
    return {
      error: this.code,
      errorDescription: this.message,
      requestId: this.requestId,
    };
  }
}

/**
 * 跨包/多实例判定：不要用 `instanceof AppError`（Worker 与 SDK 可能各打包一份）。
 * 以 name + code + toBody 结构为准。
 */
export function isAppError(value: unknown): value is AppError {
  return (
    value instanceof Error &&
    (value as AppError).name === "AppError" &&
    typeof (value as AppError).code === "string" &&
    typeof (value as AppError).toBody === "function"
  );
}

/**
 * 预演票据身份校验（FR-C11）：核对 actor_sub 与票据发起者。
 * 所有读取/验证 ticket 的端点必须先调用；requestedBy 为空视为历史票据，
 * 仍要求当前操作者提供有效 actorSub。
 */
export function assertPreviewRequestedBy(ticket: PreviewTicket, actorSub: string): void {
  if (typeof actorSub !== "string" || actorSub.length === 0) {
    throw new AppError("unauthorized", "缺少操作者身份");
  }
  if (ticket.requestedBy && ticket.requestedBy !== actorSub) {
    throw new AppError("forbidden", "预演票据不属于当前操作者");
  }
}

export {
  assertResolvedPublicHost,
  createCloudflareDohResolver,
  isLocalhostHostname,
  isPrivateOrReservedHost,
  isSafePublicUrl,
  sanitizeReturnTo,
  type DnsResolver,
} from "./url-guard.ts";
export {
  POOL_TOGGLEABLE_CAPABILITIES,
  POOL_TOGGLEABLE_CAPABILITY_SET,
  type PoolToggleableCapability,
} from "./pool-capabilities.ts";
export {
  DEFAULT_UI_ROUTES, isPublicSuffixDomain, isTrustedSameSiteSubdomain, normalizeTrustedOrigin,
  normalizeUiRoutePath, resolveAdminTargetUrl, resolveClientUiRoutes, resolveCrossSubDomainCookieDomain,
  resolvePortalOriginInput, resolvePortalTargetUrl, resolveTrustedOriginsList, resolveUiHostingMode,
  resolveUiRoutes, sanitizePostLoginReturnTarget,
  type DeploymentEnvLike, type UiHostingMode, type UiRouteMap,
} from "./deployment.ts";
export { escapeHtml, resolveViteAppName } from "./vite-html.ts";
export type {
  AccountSecurityOverviewDto, AdminActorMeDto, AdminUserDeleteInput, AdminUserSetPasswordInput,
  AdminUserSummaryDto, AdminUserUpdateInput, CursorPageMetaDto, GovernancePolicyDraftDto,
  PublicLoginPolicyDto, PublicSocialProviderDto, SessionUserSummaryDto,
} from "./api-dto.ts";
export {
  M2M_SCOPES, WIDGET_SCOPES,
  type M2mScope, type SmsGatewayConfigDto, type SsoDiscoveryResultDto,
  type TenantWebhookDeliveryDto, type TenantWebhookDto, type WidgetScope, type WidgetTokenResponseDto,
} from "./m2m-and-widgets.ts";
export {
  DEFAULT_TENANT_LOADING_CONFIG,
  LOADING_GUARDRAILS,
  TENANT_FALLBACK_PRIMARY_DARK,
  TENANT_FALLBACK_PRIMARY_FG_DARK,
  TENANT_FALLBACK_PRIMARY_FG_LIGHT,
  TENANT_FALLBACK_PRIMARY_LIGHT,
  buildBrandMonogramSvg,
  extractBrandInitial,
  isTenantLoadingPreset,
  normalizeTenantLoadingConfig,
  resolveEffectiveBrandIdentity,
  sanitizeTenantLoadingMessage,
  toSvgDataUri,
  type BrandingResponseDto,
  type EffectiveBrandIdentity,
  type SiteUiConfigInfo,
  type TenantBrandingConfig,
  type TenantBrandingCopy,
  type TenantBrandingDarkMode,
  type TenantBrandingLegalLinks,
  type TenantBrandingPatch,
  type TenantDomainDto,
  type TenantDomainKind,
  type TenantDomainStatus,
  type TenantDomainVerificationRecord,
  type TenantLoadingConfig,
  type TenantLoadingConfigPatch,
  type TenantLoadingPreset,
  type TenantThemeColorTokens,
  type TenantThemeDensity,
  type TenantThemeFont,
  type TenantThemeLayoutTokens,
  type TenantThemePreset,
  type TenantThemeShadow,
  type TenantThemeTokens,
  type ThemeSpecMode,
  type ThemeSpecV1,
} from "./branding.ts";
export { THEME_SPEC_MAX_BYTES, THEME_SPEC_SCHEMA_VERSION } from "./branding.ts";
export {
  OIDC_RESERVED_CLAIMS,
  normalizeSiteClaimPolicy,
  resolveEffectiveSiteClaimPolicy,
  type EffectiveSiteClaimPolicy,
  type SiteClaimPolicy,
} from "./claim-policy.ts";
export {
  APP_VERSION, BUILD_VERSION, DISPLAY_VERSION, GIT_TAG, DOCKER_TAG, DOCKER_FLOATING_TAG,
  parseSemver, compareSemver, parseBuildVersion, compareBuildVersion, computeNextBuildVersion,
  type ParsedSemver, type ParsedBuildVersion,
} from "./version.ts";


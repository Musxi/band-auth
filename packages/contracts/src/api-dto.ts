/**
 * 用户门户 (portal) 与管理台 (admin) 共享的纯 TypeScript 接口 DTO 契约。
 * 零服务端依赖，确保前端与后端编译期对齐，且前端可随时独立拆仓构建。
 */
import type { LoginMethod, PlatformRole, SilentSso, SubScope, TenantRole } from "./index.ts";

export interface PublicSocialProviderDto {
  id: string;
  method: LoginMethod;
  label: string;
  configured: boolean;
}

export interface PublicLoginPolicyDto {
  appName: string;
  loginMethods: LoginMethod[];
  requireRealEmail: boolean;
  capabilities: Record<string, boolean>;
  socialProviders: PublicSocialProviderDto[];
  wechatConfigured: boolean;
  turnstileSiteKey: string | null;
  enterpriseSsoEnabled: boolean;
  otpExpiresInSec: number;
  otpResendCooldownSec: number;
  client: {
    clientId: string;
    name: string;
    tenantId: string;
    tenantName: string;
    siteId: string;
    siteName: string;
  } | null;
}

export interface SessionUserSummaryDto {
  id: string;
  email: string;
  name: string;
  username?: string | null;
  phoneNumber?: string | null;
  phoneNumberVerified?: boolean | null;
  emailVerified?: boolean;
  image?: string | null;
  role?: string | null;
  banned?: boolean | null;
  twoFactorEnabled?: boolean | null;
  locale?: string | null;
  department?: string | null;
}

export interface AccountSecurityOverviewDto {
  user: SessionUserSummaryDto;
  isSyntheticEmail: boolean;
  twoFactorEnabled: boolean;
  passkeys: Array<{
    id: string;
    name: string | null;
    deviceType: string | null;
    backedUp: boolean;
    createdAt: string | null;
  }>;
  accounts: Array<{
    id: string;
    providerId: string;
    accountId: string;
    createdAt: string | null;
  }>;
  sessions: Array<{
    id: string;
    tokenPrefix: string;
    isCurrent: boolean;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: string | null;
    expiresAt: string | null;
  }>;
  deletionRequest: {
    id: string;
    status: string;
    requestedAt: string;
    scheduledPurgeAt: string;
    reason: string | null;
  } | null;
}

export interface AdminActorMeDto {
  user: SessionUserSummaryDto;
  actor: {
    userId: string;
    platformRole: Exclude<PlatformRole, "site_admin"> | null;
    effectiveRole: "super_admin" | "operator" | "auditor" | "tenant_admin" | "site_admin" | "user";
    isAnyAdmin: boolean;
    isPlatformAdmin: boolean;
    isReadOnly: boolean;
    tenantGrants: Array<{
      id: string;
      tenantId: string;
      siteId: string | null;
      role: TenantRole;
    }>;
    clientGrants: Array<{
      id: string;
      clientId: string;
      visibleFields: string[];
    }>;
  };
  twoFactorRequired: boolean;
  twoFactorEnrolled: boolean;
  stepUpActive: boolean;
  stepUpExpiresAt: string | null;
  capabilities: Record<string, boolean>;
  appName: string;
}

export interface CursorPageMetaDto {
  nextCursor: string | null;
  hasMore: boolean;
  total?: number;
}

export interface GovernancePolicyDraftDto {
  loginMethods?: LoginMethod[] | null;
  requireRealEmail?: boolean | null;
  sessionTtl?: number | null;
  claimPolicy?: Record<string, unknown> | null;
  silentSso?: SilentSso | null;
  subScope?: SubScope | null;
}

/** R2-1 管理员更新用户资料 DTO（PATCH /platform/users/:userId） */
export interface AdminUserUpdateInput {
  name?: string;
  email?: string;
  role?: string;
  emailVerified?: boolean;
  reason?: string;
  totpCode?: string;
}

/** R2-1 管理员重置用户密码 DTO（POST /platform/users/:userId/set-password） */
export interface AdminUserSetPasswordInput {
  password: string;
  reason?: string;
  totpCode?: string;
}

/** R2-1 管理员删除用户 DTO（DELETE /platform/users/:userId） */
export interface AdminUserDeleteInput {
  reason?: string;
  totpCode?: string;
}

/** R2-1 管理员更新用户返回摘要 */
export interface AdminUserSummaryDto {
  id: string;
  poolId: string | null;
  name: string;
  email: string;
  role: string;
  emailVerified: boolean;
  banned: boolean;
  createdAt: string;
  updatedAt?: string;
}

export type {
  BrandingResponseDto,
  EffectiveBrandIdentity,
  SiteUiConfigInfo,
  TenantBrandingConfig,
  TenantBrandingCopy,
  TenantBrandingDarkMode,
  TenantBrandingLegalLinks,
  TenantBrandingPatch,
  TenantDomainDto,
  TenantDomainKind,
  TenantDomainStatus,
  TenantDomainVerificationRecord,
  TenantLoadingConfig,
  TenantLoadingConfigPatch,
  TenantLoadingPreset,
} from "./branding.ts";

/**
 * 租户 / 用户池 / 应用三层白标品牌与自定义域名契约（ADR-004 Phase 2）。
 * 零服务端依赖，供 @idp/governance、@idp/auth、@idp/mailer 与前端门户共享。
 */
import type { LoginUiMode, PoolMode } from "./pool-context.ts";

/** 门户明暗主题偏好 */
export type TenantBrandingDarkMode = "auto" | "light" | "dark";

/** 可自定义的界面文案映射 */
export interface TenantBrandingCopy {
  loginTitle?: string;
  loginSubtitle?: string;
  signUpTitle?: string;
  signUpSubtitle?: string;
  footerText?: string;
  [key: string]: string | undefined;
}

/** 租户法律协议链接 */
export interface TenantBrandingLegalLinks {
  termsUrl?: string | null;
  privacyUrl?: string | null;
}

/** 白标品牌配置结构（租户模板 / 用户池 / 应用覆盖共用） */
export interface TenantBrandingConfig {
  brandName?: string | null;
  logoUrl?: string | null;
  darkLogoUrl?: string | null;
  faviconUrl?: string | null;
  primaryColor?: string | null;
  borderRadius?: string | null;
  darkMode?: TenantBrandingDarkMode;
  customCss?: string | null;
  copy?: TenantBrandingCopy | null;
  legalLinks?: TenantBrandingLegalLinks | null;
  mailFromName?: string | null;
  mailFromEmail?: string | null;
  hidePlatformBrand: boolean;
}

/** 局部品牌覆盖补丁（用于用户池或站点配置保存） */
export type TenantBrandingPatch = Partial<TenantBrandingConfig>;

/** 认证域名类型与状态 */
export type TenantDomainKind = "custom" | "platform_subdomain";
export type TenantDomainStatus = "pending" | "active" | "failed";

/** DNS 验证指引记录 */
export interface TenantDomainVerificationRecord {
  type: "cname" | "txt";
  name: string;
  value: string;
  reason?: string;
}

/** 租户认证域名 DTO */
export interface TenantDomainDto {
  id: string;
  hostname: string;
  tenantId: string;
  poolId: string;
  poolSlug?: string;
  poolName?: string;
  kind: TenantDomainKind;
  status: TenantDomainStatus;
  cfHostnameId?: string | null;
  sslStatus?: string | null;
  cnameTarget?: string | null;
  verificationRecords?: TenantDomainVerificationRecord[];
  verification?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

/** 站点登录界面配置快照 */
export interface SiteUiConfigInfo {
  mode: LoginUiMode;
  customLoginUrl: string | null;
  customAccountUrl: string | null;
}

/** 公开品牌解析响应 DTO（GET /platform/branding 与 /api/platform/branding） */
export interface BrandingResponseDto {
  mode: PoolMode;
  tenantId: string;
  tenantSlug: string;
  poolId: string;
  poolSlug: string;
  signupEnabled: boolean;
  loginUiMode: LoginUiMode;
  customLoginUrl?: string | null;
  customAccountUrl?: string | null;
  ui: SiteUiConfigInfo;
  client: {
    clientId: string;
    siteId: string;
    displayName: string;
  } | null;
  branding: TenantBrandingConfig;
}

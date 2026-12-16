export type BandAuthModalLocale = "zh-CN" | "en-US";

export type BandAuthModalThemeMode = "auto" | "light" | "dark";

export type BandAuthModalView =
  | "sign-in"
  | "sign-up"
  | "forgot-password"
  | "reset-password"
  | "magic-link"
  | "email-otp"
  | "phone"
  | "two-factor"
  | "recover"
  | "callback";

export interface BandAuthModalAppearance {
  variables?: {
    primaryColor?: string;
    primaryForeground?: string;
    borderRadius?: string;
    background?: string;
    foreground?: string;
    borderColor?: string;
    mutedColor?: string;
  };
  className?: string;
}

export interface BandAuthModalBrandingConfigLike {
  brandName?: string | null;
  logoUrl?: string | null;
  darkLogoUrl?: string | null;
  primaryColor?: string | null;
  borderRadius?: string | null;
  darkMode?: "auto" | "light" | "dark" | null;
  customCss?: string | null;
  hidePlatformBrand?: boolean;
  loading?: {
    preset?: "bar" | "skeleton" | "ring";
    message?: string | null;
    showTopProgress?: boolean;
  } | null;
  theme?: Record<string, unknown> | null;
  [key: string]: unknown;
}

export interface BandAuthModalBrandingResponseLike {
  mode?: string;
  tenantId?: string;
  tenantSlug?: string;
  poolId?: string;
  poolSlug?: string;
  signupEnabled?: boolean;
  loginUiMode?: string;
  client?: { clientId?: string; siteId?: string; displayName?: string } | null;
  branding?: BandAuthModalBrandingConfigLike | null;
  [key: string]: unknown;
}

export interface BandAuthModalSessionPayloadLike {
  session?: Record<string, unknown> | null;
  user?: Record<string, unknown> | null;
  extensions?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface BandAuthModalSuccessDetail {
  user: Record<string, unknown> | null;
  session: Record<string, unknown> | null;
  returnTo: string | null;
  bridgeResult?: Record<string, unknown> | null;
}

export interface BandAuthModalErrorDetail {
  name: string;
  message: string;
  code: string;
  category: string;
  retryable: boolean;
  status?: number;
  requestId?: string;
  i18nKey: string;
  hostedFallbackUrl: string | null;
}

export interface BandAuthModalOptions {
  /** Auth 服务 Origin 或同源代理前缀；默认 `${bffBasePath}/band` */
  baseUrl?: string;
  clientId?: string;
  /** BFF 路由前缀，默认 `/api/auth` */
  bffBasePath?: string;
  returnTo?: string;
  /** 重置密码邮件回跳地址（透传 AuthView） */
  redirectTo?: string;
  /** 重置密码 / 邮箱验证回调令牌（透传 AuthView） */
  token?: string;
  callbackURL?: string;
  locale?: BandAuthModalLocale;
  view?: BandAuthModalView;
  /** 租户场景默认 true（白标） */
  hidePlatformBrand?: boolean;
  themeMode?: BandAuthModalThemeMode;
  /** 默认 true */
  closeOnBackdrop?: boolean;
  autoOpen?: boolean;
  initialBranding?: BandAuthModalBrandingResponseLike | null;
  initialSession?: BandAuthModalSessionPayloadLike | null;
  appearance?: BandAuthModalAppearance;
  copy?: Record<string, string>;
  cspNonce?: string;
  onOpenChange?: (open: boolean) => void;
  onSuccess?: (detail: BandAuthModalSuccessDetail) => void;
  onError?: (detail: BandAuthModalErrorDetail) => void;
  /** 会话过期重验成功后回调（此时弹窗已关闭，页面草稿保持不变） */
  onSessionRecovered?: () => void | Promise<void>;
}

export interface BandAuthModalController {
  element: HTMLElement & {
    open(): void;
    close(): void;
    destroy(): void;
    refreshSession(): Promise<void>;
    signOut(): Promise<void>;
    openSessionExpired(): Promise<void>;
  };
  open(): void;
  close(): void;
  destroy(): void;
  refreshSession(): Promise<void>;
  signOut(): Promise<void>;
  openSessionExpired(): Promise<void>;
}

export interface BandAuthModalBootstrapOptions {
  host: HTMLElement;
  container: HTMLElement;
  getOptions: () => BandAuthModalOptions;
  onOpenChange: (open: boolean) => void;
  onSuccess: (detail: BandAuthModalSuccessDetail) => void;
  onError: (detail: BandAuthModalErrorDetail) => void;
}

export interface BandAuthModalBootstrapHandle {
  setOpen(open: boolean): void;
  updateOptions(): void;
  refreshSession(): Promise<void>;
  signOut(): Promise<void>;
  openSessionExpired(): void;
  destroy(): void;
}

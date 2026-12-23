/**
 * @band-auth/js — 浏览器与无头客户端 SDK 类型契约。
 * 零运行时第三方依赖，覆盖 Experience API、Account API 与平台插件模块。
 */

import type { ApiKeyApi } from "./api-key.js";
import type { DeviceApi } from "./device.js";
import type { OrganizationApi } from "./organization.js";
import type { SendPhoneOtpInput, VerifyPhoneOtpInput } from "./phone.js";
import type { SsoApi } from "./sso.js";
import type { BandAuthTransport, HttpRequestOptions } from "./transport.js";
import type { BrandingThemeInput } from "./theme/tokens.js";

export const LOGIN_METHODS = {
  email_password: "",
  username_password: "",
  phone_otp: "",
  wechat_qr: "",
  email_otp: "",
  magic_link: "",
  passkey: "",
  social_google: "google",
  social_github: "github",
  social_microsoft: "microsoft",
  social_discord: "discord",
  social_facebook: "facebook",
  social_twitch: "twitch",
  social_twitter: "twitter",
  social_paypal: "paypal",
  social_vercel: "vercel",
} as const;
export type LoginMethod = keyof typeof LOGIN_METHODS;

export type PoolMode = "platform" | "custom_domain" | "path_fallback";
export type LoginUiMode = "hosted" | "embedded" | "custom";
export type AccountUiMode = "hosted" | "embedded" | "custom";
export type BrandingDarkMode = "auto" | "light" | "dark";
export type TenantLoadingPreset = "bar" | "skeleton" | "ring";

export interface TenantLoadingConfig {
  preset: TenantLoadingPreset;
  message?: string | null;
  showTopProgress: boolean;
}

export interface BrandingCopy {
  loginTitle?: string;
  loginSubtitle?: string;
  signUpTitle?: string;
  signUpSubtitle?: string;
  footerText?: string;
  [key: string]: string | undefined;
}

export interface BrandingLegalLinks {
  termsUrl?: string | null;
  privacyUrl?: string | null;
}

export interface BrandingConfig extends BrandingThemeInput {
  logoType?: "auto" | "wordmark" | "icon";
  loginTitleMode?: "auto" | "branded";
  loginSubtitleMode?: "auto" | "hidden";
  defaultLocale?: "zh-CN" | "en-US";
  localizedCopy?: Partial<Record<"zh-CN" | "en-US", { loginTitle?: string; loginSubtitle?: string }>>;
  brandName?: string | null;
  logoUrl?: string | null;
  darkLogoUrl?: string | null;
  faviconUrl?: string | null;
  primaryColor?: string | null;
  borderRadius?: string | null;
  darkMode?: BrandingDarkMode;
  copy?: BrandingCopy | null;
  legalLinks?: BrandingLegalLinks | null;
  loading?: TenantLoadingConfig | null;
  mailFromName?: string | null;
  mailFromEmail?: string | null;
  hidePlatformBrand: boolean;
}

export interface BrandingResponse {
  mode: PoolMode;
  tenantId: string;
  tenantSlug: string;
  poolId: string;
  poolSlug: string;
  signupEnabled: boolean;
  loginUiMode: LoginUiMode;
  customLoginUrl?: string | null;
  customAccountUrl?: string | null;
  accountUiMode?: AccountUiMode;
  siteUrl?: string | null;
  ui?: {
    mode: LoginUiMode;
    customLoginUrl: string | null;
    customAccountUrl: string | null;
    accountMode?: AccountUiMode;
    siteUrl?: string | null;
  };
  client: {
    clientId: string;
    siteId: string;
    displayName: string;
  } | null;
  branding: BrandingConfig;
}

export interface SocialProviderStatusItem {
  id: string;
  label: string;
  methodKey: LoginMethod;
  configured: boolean;
  enabled: boolean;
}

export interface PublicLoginMethodsResponse {
  clientMatched?: boolean;
  clientId: string | null;
  siteName: string | null;
  appName: string;
  effectiveMethods: LoginMethod[];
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
  /** 对齐后端返回结构的扩展字段（可选） */
  capabilities?: Record<string, boolean>;
  ssoDomains?: Array<{
    providerId: string;
    domains?: string[];
    domain?: string;
    displayName?: string | null;
  }>;
  turnstileSiteKey?: string | null;
  oneTapClientId?: string | null;
  otpExpiresInSec?: number;
  otpResendCooldownSec?: number;
  ui?: {
    mode: LoginUiMode;
    customLoginUrl: string | null;
    customAccountUrl: string | null;
    accountMode?: AccountUiMode;
    siteUrl?: string | null;
  };
}

export interface SessionUser {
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
  isAnonymous?: boolean | null;
  locale?: string | null;
  department?: string | null;
}

export interface SessionRecord {
  id: string;
  token?: string;
  userId: string;
  expiresAt: string;
  createdAt?: string;
  updatedAt?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
  activeOrganizationId?: string | null;
  activeTeamId?: string | null;
  isCurrent?: boolean;
  impersonatedBy?: string | null;
}

export interface SessionPayload {
  session: SessionRecord;
  user: SessionUser;
  extensions?: {
    impersonatedBy?: string | null;
  } & Record<string, unknown>;
}

export interface AuthSessionResult {
  user?: SessionUser | null;
  session?: SessionRecord | null;
  token?: string | null;
  url?: string;
  redirect?: boolean;
  twoFactorRedirect?: boolean;
  [key: string]: unknown;
}

export interface AccountProfileMethod {
  id: string;
  providerId: string;
  accountId: string;
  label: string;
  canUnlink: boolean;
  createdAt: string;
}

export interface AccountProfileSession {
  id: string;
  isCurrent: boolean;
  ipAddress: string | null;
  userAgent: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface AccountAuthorizedSite {
  siteId: string;
  clientId: string;
  displayName: string;
  domain: string | null;
  tenantName: string | null;
  grantedAt: string;
}

export interface AccountProfileResponse {
  user: {
    id: string;
    name: string;
    email: string | null;
    isSyntheticEmail: boolean;
    emailVerified: boolean;
    twoFactorEnabled: boolean;
    role: string;
  };
  methods: AccountProfileMethod[];
  sessions: AccountProfileSession[];
  authorizedSites: AccountAuthorizedSite[];
  memberships: Array<{
    id: string;
    tenantId: string;
    tenantName: string;
    tenantSlug: string;
    status: string;
    joinedAt: string | null;
  }>;
  deletionRequest: {
    id: string;
    status: string;
    reason: string | null;
    requestedAt: string;
    scheduledDeleteAt: string;
  } | null;
  pendingEmailChange: {
    id: string;
    currentEmail: string;
    newEmail: string;
    status: string;
    requiresMergeConfirmation: boolean;
    expiresAt: string;
    createdAt: string;
  } | null;
  passkey: {
    enabled: boolean;
    stageHint: string;
  };
}

export interface UserPasskeyItem {
  id: string;
  name?: string | null;
  credentialID: string;
  deviceType: string;
  backedUp: boolean;
  createdAt?: string | null;
}

export interface PasskeyCredentialsAdapter {
  create?: (options?: CredentialCreationOptions) => Promise<Credential | null>;
  get?: (options?: CredentialRequestOptions) => Promise<Credential | null>;
}

export interface BandAuthClientCommonOptions {
  /** 可选默认 OAuth client_id */
  clientId?: string;
  /** 可选自定义 Better Auth Cookie 前缀（用于解析 last_used_login_method 等前端可读 Cookie） */
  cookiePrefix?: string;
  /** 自定义 fetch 实现（默认使用全局 fetch） */
  fetch?: typeof fetch;
  /** 附加到所有请求的默认请求头 */
  headers?: Record<string, string>;
  /** Cookie 携带策略（session / console 模式默认 "include"，widget 模式默认不强制携带） */
  credentials?: RequestCredentials;
  /** 可选自定义 WebAuthn credentials 适配器（便于测试或特殊运行时注入） */
  credentialsContainer?: PasskeyCredentialsAdapter;
}

export type BandAuthClientOptions =
  | (BandAuthClientCommonOptions & {
      /** 三态传输配置（session / console / widget） */
      transport: BandAuthTransport;
      /** 仅在未传 transport 时使用 */
      baseUrl?: string;
    })
  | (BandAuthClientCommonOptions & {
      /** 认证服务基地址，如 https://auth.example.com 或 https://auth.example.com/t/acme */
      baseUrl: string;
      transport?: undefined;
    });

export type IdpClientOptions = BandAuthClientOptions;

export interface SignInWithEmailInput {
  email: string;
  password: string;
  rememberMe?: boolean;
  callbackURL?: string;
  captchaToken?: string;
}

export interface SignInWithUsernameInput {
  username: string;
  password: string;
  rememberMe?: boolean;
  captchaToken?: string;
}

export interface SignUpWithEmailInput {
  email: string;
  password: string;
  name: string;
  clientId?: string;
  tenantSlug?: string;
  callbackURL?: string;
  locale?: string;
  captchaToken?: string;
}

export interface SendEmailOtpInput {
  email: string;
  type?: "sign-in" | "email-verification" | "forget-password";
  captchaToken?: string;
}

export interface VerifyEmailOtpInput {
  email: string;
  otp: string;
  type?: "sign-in" | "email-verification";
}

export interface SendMagicLinkInput {
  email: string;
  callbackURL?: string;
  name?: string;
  captchaToken?: string;
}

export interface RequestPasswordResetInput {
  email: string;
  redirectTo?: string;
  captchaToken?: string;
}

export interface ResetPasswordInput {
  newPassword: string;
  token: string;
}

export interface VerifyEmailInput {
  token: string;
  callbackURL?: string;
}

export interface SocialSignInInput {
  provider: string;
  callbackURL: string;
  /** Original provider-signed continuation; verified by the server, never edited by the client. */
  oauthQuery?: string;
  errorCallbackURL?: string;
  scopes?: string[];
  disableRedirect?: boolean;
}

export interface SignInWithOneTapInput {
  idToken: string;
  callbackURL?: string;
}

export interface ContinueOAuthResult {
  url?: string;
  uri?: string;
  redirect?: boolean;
}

export interface UpdateProfileInput {
  name: string;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
  revokeOtherSessions?: boolean;
}

export interface RequestEmailChangeInput {
  newEmail: string;
}

export interface ConfirmEmailChangeInput {
  token: string;
}

export interface ConfirmEmailMergeInput {
  token?: string;
  confirmMerge: boolean;
}

export interface RequestAccountDeletionInput {
  reason?: string;
  password?: string;
  totpCode?: string;
}

export interface UnlinkAccountInput {
  accountId?: string;
  providerId?: string;
}

export interface RegisterPasskeyInput {
  name?: string;
}

export interface EnableTwoFactorInput {
  password: string;
  issuer?: string;
}

export type DisableTwoFactorInput =
  | { password: string; code?: never }
  | { code: string; password?: never };

export interface GenerateBackupCodesInput {
  password: string;
}

export interface IdpClient {
  readonly kind: BandAuthTransport["kind"];
  readonly baseUrl: string;
  readonly clientId?: string;
  /** 统一 HTTP 传输请求入口（保留 401 自动续期与自定义请求头） */
  request<T>(method: string, path: string, options?: HttpRequestOptions): Promise<T>;

  // Experience API
  getBranding(clientId?: string): Promise<BrandingResponse>;
  /** Drop pending and recently loaded public login policies for this issuer. */
  invalidateLoginMethods?(): void;
  getLoginMethods(clientId?: string, options?: { force?: boolean }): Promise<PublicLoginMethodsResponse>;
  signInWithEmail(input: SignInWithEmailInput): Promise<AuthSessionResult>;
  signInWithUsername(input: SignInWithUsernameInput): Promise<AuthSessionResult>;
  signUpWithEmail(input: SignUpWithEmailInput): Promise<AuthSessionResult>;
  sendEmailOtp(input: SendEmailOtpInput): Promise<{ success?: boolean; status?: boolean }>;
  verifyEmailOtp(input: VerifyEmailOtpInput): Promise<AuthSessionResult>;
  sendMagicLink(input: SendMagicLinkInput): Promise<{ status?: boolean }>;
  sendPhoneOtp(input: SendPhoneOtpInput): Promise<{ status?: boolean; message?: string }>;
  verifyPhoneOtp(input: VerifyPhoneOtpInput): Promise<AuthSessionResult>;
  requestPasswordReset(input: RequestPasswordResetInput): Promise<{ status?: boolean }>;
  resetPassword(input: ResetPasswordInput): Promise<{ status?: boolean }>;
  verifyEmail(input: VerifyEmailInput | string): Promise<{ status?: boolean; user?: SessionUser | null }>;
  resendVerificationEmail(input: { email: string; callbackURL?: string }): Promise<{ status?: boolean }>;
  getSocialSignInUrl(input: Omit<SocialSignInInput, "disableRedirect">): Promise<string>;
  signInSocial(input: SocialSignInInput): Promise<{ url?: string; redirect?: boolean; token?: string; user?: SessionUser }>;
  signInWithOneTap(input: SignInWithOneTapInput): Promise<AuthSessionResult>;
  signInWithPasskey(input?: { autoFill?: boolean; signal?: AbortSignal }): Promise<AuthSessionResult>;
  verifyTotp(input: { code: string; trustDevice?: boolean }): Promise<AuthSessionResult>;
  verifyBackupCode(input: {
    code: string;
    disableSession?: boolean;
    trustDevice?: boolean;
  }): Promise<AuthSessionResult>;
  continueOAuthAuthorization(
    oauthQuery: string | URLSearchParams | { oauthQuery: string; selected?: boolean },
  ): Promise<ContinueOAuthResult>;

  // Account API
  getSession(): Promise<SessionPayload | null>;
  signOut(): Promise<{ success?: boolean }>;
  getAccountProfile(): Promise<AccountProfileResponse>;
  updateProfile(input: UpdateProfileInput): Promise<{ updated: boolean; user: { id: string; name: string } }>;
  changePassword(input: ChangePasswordInput): Promise<{
    changed?: boolean;
    revokedOtherSessions?: number;
    outboxEventsEnqueued?: number;
  }>;
  requestEmailChange(input: RequestEmailChangeInput): Promise<{
    status: string;
    requestId: string;
    expiresAt: string;
  }>;
  confirmEmailChange(input: ConfirmEmailChangeInput | string): Promise<{
    changed: boolean;
    email: string;
    emailVerified?: boolean;
  }>;
  confirmEmailMerge(input: ConfirmEmailMergeInput): Promise<{
    merged: boolean;
    email: string;
  }>;
  listAuthorizedSites(): Promise<AccountAuthorizedSite[]>;
  revokeAuthorizedSite(siteId: string | { siteId: string }): Promise<{
    revoked: boolean;
    siteId?: string;
    clientId?: string;
    outboxEventsEnqueued?: number;
  }>;
  requestAccountDeletion(input?: RequestAccountDeletionInput): Promise<{
    status: string;
    requestId?: string;
    requestedAt?: string;
    scheduledDeleteAt: string;
    coolingOffDays?: number;
  }>;
  cancelAccountDeletion(): Promise<{
    status: string;
    cancelledAt: string;
  }>;
  listSessions(): Promise<SessionRecord[]>;
  revokeSession(input: { token?: string; sessionId?: string } | string): Promise<{
    status?: boolean;
    revoked?: boolean;
  }>;
  revokeOtherSessions(): Promise<{ status?: boolean }>;
  listDeviceSessions(): Promise<SessionPayload[]>;
  setActiveSession(sessionToken: string | { sessionToken: string }): Promise<SessionPayload>;
  revokeDeviceSession(sessionToken: string | { sessionToken: string }): Promise<{ status?: boolean }>;
  signInAnonymous(): Promise<AuthSessionResult>;
  getLastLoginMethod(): Promise<string | null>;
  linkSocial(input: SocialSignInInput): Promise<{ url?: string; redirect?: boolean; status?: boolean }>;
  unlinkAccount(input: UnlinkAccountInput): Promise<{
    unlinked: boolean;
    providerId?: string;
    remainingMethods: number;
  }>;
  listPasskeys(): Promise<UserPasskeyItem[]>;
  registerPasskey(input?: RegisterPasskeyInput): Promise<Record<string, unknown>>;
  deletePasskey(input: { id: string } | string): Promise<Record<string, unknown>>;
  enableTwoFactor(input: EnableTwoFactorInput): Promise<{ totpURI: string; backupCodes: string[] }>;
  disableTwoFactor(input: DisableTwoFactorInput): Promise<{ status?: boolean; twoFactorEnabled?: boolean }>;
  generateBackupCodes(input: GenerateBackupCodesInput): Promise<{ backupCodes: string[] }>;
  setupAccountTwoFactor(input?: { totpCode?: string }): Promise<{
    secret: string;
    otpauthUri: string;
    backupCodes: string[];
  }>;
  verifyAccountTwoFactor(input: { code: string }): Promise<{ twoFactorEnabled: boolean }>;

  // 插件模块命名空间
  readonly organization: OrganizationApi;
  readonly apiKey: ApiKeyApi;
  readonly device: DeviceApi;
  readonly sso: SsoApi;
}

export type BandAuthClient = IdpClient;

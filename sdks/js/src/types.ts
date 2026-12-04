/**
 * @idp/js — 浏览器 Headless SDK 类型契约。
 * 零运行时第三方依赖，覆盖 Experience API 与 Account API。
 */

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

export type PoolMode = "platform" | "custom_domain" | "path_fallback";
export type LoginUiMode = "hosted" | "embedded" | "custom";
export type BrandingDarkMode = "auto" | "light" | "dark";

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

export interface BrandingConfig {
  brandName?: string | null;
  logoUrl?: string | null;
  darkLogoUrl?: string | null;
  faviconUrl?: string | null;
  primaryColor?: string | null;
  borderRadius?: string | null;
  darkMode?: BrandingDarkMode;
  customCss?: string | null;
  copy?: BrandingCopy | null;
  legalLinks?: BrandingLegalLinks | null;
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
  ui?: {
    mode: LoginUiMode;
    customLoginUrl: string | null;
    customAccountUrl: string | null;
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
  ui?: {
    mode: LoginUiMode;
    customLoginUrl: string | null;
    customAccountUrl: string | null;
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
  isCurrent?: boolean;
}

export interface SessionPayload {
  session: SessionRecord;
  user: SessionUser;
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

export interface IdpApiErrorPayload {
  code?: string;
  error?: string;
  message?: string;
  errorDescription?: string;
  error_description?: string;
  requestId?: string;
}

/**
 * 统一规范化错误实例：自动提取 { code, error, message, errorDescription }。
 */
export class IdpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly error: string;
  readonly errorDescription?: string;
  readonly requestId?: string;
  readonly payload: Record<string, unknown> | null;

  constructor(params: {
    status: number;
    code: string;
    error: string;
    message: string;
    errorDescription?: string;
    requestId?: string;
    payload?: Record<string, unknown> | null;
  }) {
    super(params.message);
    this.name = "IdpError";
    this.status = params.status;
    this.code = params.code;
    this.error = params.error;
    this.errorDescription = params.errorDescription;
    this.requestId = params.requestId;
    this.payload = params.payload ?? null;
  }
}

export interface PasskeyCredentialsAdapter {
  create?: (options?: CredentialCreationOptions) => Promise<Credential | null>;
  get?: (options?: CredentialRequestOptions) => Promise<Credential | null>;
}

export interface IdpClientOptions {
  /** 认证服务基地址，如 https://auth.b.com 或 https://auth.api.band/t/acme */
  baseUrl: string;
  /** 可选默认 OAuth client_id */
  clientId?: string;
  /** 自定义 fetch 实现（默认使用全局 fetch） */
  fetch?: typeof fetch;
  /** 附加到所有请求的默认请求头 */
  headers?: Record<string, string>;
  /** Cookie 携带策略，默认 "include" */
  credentials?: RequestCredentials;
  /** 可选自定义 WebAuthn credentials 适配器（便于测试或特殊运行时注入） */
  credentialsContainer?: PasskeyCredentialsAdapter;
}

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
  errorCallbackURL?: string;
  scopes?: string[];
  disableRedirect?: boolean;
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
  readonly baseUrl: string;
  readonly clientId?: string;

  // Experience API
  getBranding(clientId?: string): Promise<BrandingResponse>;
  getLoginMethods(clientId?: string): Promise<PublicLoginMethodsResponse>;
  signInWithEmail(input: SignInWithEmailInput): Promise<AuthSessionResult>;
  signInWithUsername(input: SignInWithUsernameInput): Promise<AuthSessionResult>;
  signUpWithEmail(input: SignUpWithEmailInput): Promise<AuthSessionResult>;
  sendEmailOtp(input: SendEmailOtpInput): Promise<{ success?: boolean; status?: boolean }>;
  verifyEmailOtp(input: VerifyEmailOtpInput): Promise<AuthSessionResult>;
  sendMagicLink(input: SendMagicLinkInput): Promise<{ status?: boolean }>;
  sendPhoneOtp(input: { phoneNumber: string }): Promise<{ status?: boolean; message?: string }>;
  verifyPhoneOtp(input: { phoneNumber: string; code: string }): Promise<AuthSessionResult>;
  requestPasswordReset(input: RequestPasswordResetInput): Promise<{ status?: boolean }>;
  resetPassword(input: ResetPasswordInput): Promise<{ status?: boolean }>;
  verifyEmail(input: VerifyEmailInput | string): Promise<{ status?: boolean; user?: SessionUser | null }>;
  resendVerificationEmail(input: { email: string; callbackURL?: string }): Promise<{ status?: boolean }>;
  getSocialSignInUrl(input: Omit<SocialSignInInput, "disableRedirect">): Promise<string>;
  signInSocial(input: SocialSignInInput): Promise<{ url?: string; redirect?: boolean; token?: string; user?: SessionUser }>;
  signInWithPasskey(input?: { autoFill?: boolean }): Promise<AuthSessionResult>;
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
  listSessions(): Promise<SessionRecord[]>;
  revokeSession(input: { token?: string; sessionId?: string } | string): Promise<{
    status?: boolean;
    revoked?: boolean;
  }>;
  revokeOtherSessions(): Promise<{ status?: boolean }>;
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
}

import type { ReactNode } from "react";
import type {
  AuthSessionResult,
  BandAuthClient,
  BandAuthTransport,
  BrandingConfig,
  BrandingResponse,
  IdpClient,
  LoginMethod,
  PublicLoginMethodsResponse,
  SessionPayload,
  SessionRecord,
  SessionUser,
  ThemeSpecMode,
  ThemeSpecV1,
} from "@band-auth/js";
import type { BandAuthClassNames } from "./class-names.js";
import type {
  BandAuthLocale,
  BandAuthLocalizationOverrides,
  BandAuthResolvedLocalization,
} from "./i18n.js";

export type TenantLoadingConfig = NonNullable<BrandingResponse["branding"]["loading"]>;

export type { BandAuthTransport, ThemeSpecMode, ThemeSpecV1 };

export interface BandAuthAppearance {
  variables?: {
    primaryColor?: string;
    primaryForeground?: string;
    borderRadius?: string;
    background?: string;
    foreground?: string;
    borderColor?: string;
    mutedColor?: string;
  };
  /** 自定义主题 className */
  className?: string;
}

/** `BandAuthAppearance` 的向后兼容别名 */
export type IdpAppearance = BandAuthAppearance;

export interface SsoDomainInfo {
  providerId: string;
  domains?: string[];
  /** 兼容单域名字段（后端对齐后返回 domains?: string[]） */
  domain?: string;
  displayName?: string | null;
}

export interface BandAuthCapabilities {
  emailPassword: boolean;
  username: boolean;
  phoneNumber: boolean;
  emailOtp: boolean;
  magicLink: boolean;
  passkey: boolean;
  wechatQr: boolean;
  socialProviders: boolean;
  anonymous: boolean;
  oneTap: boolean;
  oneTapClientId: string | null;
  lastLoginMethod: boolean;
  captcha: boolean;
  turnstileSiteKey: string | null;
  sso: boolean;
  ssoDomains: SsoDomainInfo[];
  organization: boolean;
  apiKey: boolean;
  deviceAuthorization: boolean;
  twoFactor: boolean;
  signupEnabled: boolean;
}

export interface UseCapabilitiesResult extends BandAuthCapabilities {
  loaded: boolean;
  effectiveMethods: readonly LoginMethod[];
}

export interface BandAuthProviderProps {
  children: ReactNode;
  /** 外部注入的 @band-auth/js 客户端实例 */
  client?: BandAuthClient | IdpClient;
  /** 显式传输模式配置（session / console / widget） */
  transport?: BandAuthTransport;
  /** 若未传 client 与 transport，可通过 baseUrl 与可选 clientId 自动创建客户端 */
  baseUrl?: string;
  clientId?: string;
  /** 可选自定义 Better Auth Cookie 前缀（用于读取 last_used_login_method 等前端 Cookie） */
  cookiePrefix?: string;
  /** 外观与主题 CSS 变量配置 */
  appearance?: BandAuthAppearance;
  /** 运行时品牌配置覆盖（高于服务端 /platform/branding 返回值，适用于宿主后台统一管理品牌、文案与主题） */
  brandingOverride?: Partial<BrandingConfig> | null;
  /** 强制覆盖白标隐藏平台品牌（undefined 时沿用品牌配置） */
  hidePlatformBrand?: boolean;
  /** 强制覆盖明暗主题（auto 时跟随品牌配置与宿主环境） */
  themeMode?: "auto" | "light" | "dark";
  /** 界面语言（默认 "zh-CN"） */
  locale?: BandAuthLocale;
  /** 局部文案覆盖（支持深层部分字段覆盖） */
  localization?: BandAuthLocalizationOverrides;
  /** 全局组件样式插槽覆写 */
  classNames?: BandAuthClassNames;
  /** 覆写池级能力开关（默认由 loginMethods 与 branding 自动推导） */
  capabilities?: Partial<BandAuthCapabilities>;
  /** 客户端路由导航回调（用于 SPA 无刷新跳转） */
  navigate?: (url: string) => void;
  /** SSR 或预取场景下可传入初始数据，避免首屏闪烁 */
  initialSession?: SessionPayload | null;
  initialBranding?: BrandingResponse | null;
  initialLoginMethods?: PublicLoginMethodsResponse | null;
  /** 是否在挂载时自动拉取 branding、loginMethods 与 session（默认 true） */
  autoLoad?: boolean;
  /** 策略或会话加载超过 150ms 时的自定义加载占位插槽 */
  loadingFallback?: ReactNode;
}

/** `BandAuthProviderProps` 的向后兼容别名 */
export type IdpAuthProviderProps = BandAuthProviderProps;

export interface BandAuthContextValue {
  client: BandAuthClient;
  clientId?: string;
  transport?: BandAuthTransport;
  session: SessionPayload | null;
  user: SessionUser | null;
  sessionLoaded: boolean;
  branding: BrandingResponse | null;
  brandingLoaded: boolean;
  loginMethods: PublicLoginMethodsResponse | null;
  loginMethodsLoaded: boolean;
  capabilitiesOverride?: Partial<BandAuthCapabilities>;
  lastLoginMethod: string | null;
  appearance?: BandAuthAppearance;
  hidePlatformBrandOverride?: boolean;
  themeModeOverride?: "auto" | "light" | "dark";
  isDarkTheme?: boolean;
  locale: BandAuthLocale;
  localization: BandAuthResolvedLocalization;
  classNames?: BandAuthClassNames;
  navigate?: (url: string) => void;
  loadingFallback?: ReactNode;
  error: Error | null;
  refreshSession: () => Promise<SessionPayload | null>;
  refreshBranding: () => Promise<BrandingResponse | null>;
  refreshLoginMethods: () => Promise<PublicLoginMethodsResponse | null>;
  signOut: () => Promise<void>;
}

/** `BandAuthContextValue` 的向后兼容别名 */
export type IdpAuthContextValue = BandAuthContextValue;

export interface UseSessionResult {
  loaded: boolean;
  isAuthenticated: boolean;
  session: SessionRecord | null;
  user: SessionUser | null;
  refresh: () => Promise<SessionPayload | null>;
  signOut: () => Promise<void>;
}

export interface UseBrandingResult {
  loaded: boolean;
  data: BrandingResponse | null;
  brandName: string;
  logoUrl: string | null;
  signupEnabled: boolean;
  primaryColor: string | null;
  borderRadius: string | null;
  hidePlatformBrand: boolean;
  copy: NonNullable<BrandingResponse["branding"]["copy"]>;
  loading?: TenantLoadingConfig;
  refresh: () => Promise<BrandingResponse | null>;
}

export interface AuthHeaderSlotProps {
  loading?: boolean;
  authenticated?: boolean;
  signedInFallback?: ReactNode;
  signedOutFallback?: ReactNode;
  width?: number | string;
  height?: number | string;
  label?: string;
  className?: string;
}

export interface AppShellSkeletonProps {
  label?: string;
  showTopProgress?: boolean;
  delayMs?: number;
  minDisplayMs?: number;
  timeoutMs?: number;
  timeoutMessage?: string;
  timeoutRetryLabel?: string;
  timeoutDirectLoginLabel?: string;
  onRetry?: () => void;
  onDirectLogin?: () => void;
  directLoginHref?: string;
  className?: string;
}

export interface SignInSuccessPayload {
  result: AuthSessionResult;
  session: SessionPayload | null;
  redirectUrl?: string;
}

export interface SignInProps {
  onSuccess?: (payload: SignInSuccessPayload) => void | Promise<void>;
  onError?: (error: Error) => void;
  /** 透传 OAuth2 授权查询串（完成后自动调用 POST /oauth2/continue） */
  oauthQuery?: string;
  /** Hosted social provider continuation, forwarded unchanged for server verification. */
  socialQuery?: string;
  /** 覆盖社交登录或 Magic Link 回跳地址 */
  callbackURL?: string;
  /** 忘记密码跳转地址或点击回调 */
  forgotPasswordUrl?: string;
  onForgotPasswordClick?: () => void;
  /** 注册页跳转地址或点击回调 */
  signUpUrl?: string;
  onSignUpClick?: () => void;
  /** 隐藏卡片内置 Logo 与标题（外层页面壳层已展示标题时使用，避免重复） */
  hideHeader?: boolean;
  /** 隐藏卡片底部法律协议栏（外层壳层/弹窗已渲染时使用，避免重复） */
  hideLegalLinks?: boolean;
  /** 是否在弹窗保草稿模式下通过 Popup 窗口发起社交/SSO 认证 */
  oauthPopup?: boolean;
  /** BFF 路由前缀（配合 oauthPopup 走同源顶层回调种 Cookie） */
  bffBasePath?: string;
  className?: string;
  classNames?: BandAuthClassNames;
}

export interface SignUpSuccessPayload {
  result: AuthSessionResult;
  email: string;
}

export interface SignUpProps {
  onSuccess?: (payload: SignUpSuccessPayload) => void | Promise<void>;
  onError?: (error: Error) => void;
  /** 覆盖是否允许展示注册表单（默认跟随 branding.signupEnabled） */
  allowSignup?: boolean;
  callbackURL?: string;
  signInUrl?: string;
  onSignInClick?: () => void;
  /** 隐藏卡片内置标题（外层页面壳层已展示标题时使用，避免重复） */
  hideHeader?: boolean;
  className?: string;
  classNames?: BandAuthClassNames;
}

export type AuthViewSuccessPayload = SignInSuccessPayload | SignUpSuccessPayload | { verified?: boolean };

export type AuthViewName =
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

export interface AuthViewProps {
  /** 当前认证视图（非受控初始视图或受控视图） */
  view?: AuthViewName;
  defaultView?: AuthViewName;
  onViewChange?: (nextView: AuthViewName) => void;
  /** 重置密码或邮箱验证回调 token */
  token?: string;
  oauthQuery?: string;
  /** Hosted social provider continuation, forwarded unchanged for server verification. */
  socialQuery?: string;
  callbackURL?: string;
  redirectTo?: string;
  signInUrl?: string;
  signUpUrl?: string;
  forgotPasswordUrl?: string;
  onForgotPasswordClick?: () => void;
  onSignUpClick?: () => void;
  allowSignup?: boolean;
  /** 隐藏内嵌表单卡片内置标题（外层页面壳层已展示标题时使用） */
  hideHeader?: boolean;
  /** 隐藏内嵌登录卡片底部法律协议栏（外层壳层已渲染时使用，避免重复） */
  hideLegalLinks?: boolean;
  oauthPopup?: boolean;
  bffBasePath?: string;
  onSuccess?: (payload: AuthViewSuccessPayload) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

export type AccountViewTab = "profile" | "security" | "sessions" | "api-keys" | "danger";

/** `<AccountView />` 内可单独隐藏的卡片标识 */
export type AccountViewCard =
  | "avatar"
  | "profile"
  | "email"
  | "phone"
  | "password"
  | "connectedAccounts"
  | "twoFactor"
  | "passkeys"
  | "sessions"
  | "authorizedApps"
  | "apiKeys"
  | "deleteAccount";

export interface AccountViewProps {
  /** 默认或受控选中的导航标签 */
  view?: AccountViewTab;
  defaultView?: AccountViewTab;
  onViewChange?: (next: AccountViewTab) => void;
  /** 布局模式：card 为内嵌卡片（默认），workspace 为全屏壳层双栏工作区 */
  layout?: "card" | "workspace";
  /** 是否隐藏内置导航栏与外层卡片标题（由外层壳层接管导航时使用） */
  hideNav?: boolean;
  /** 隐藏指定卡片（如内嵌在非认证域时隐藏不可用的 passkeys） */
  hiddenCards?: readonly AccountViewCard[];
  /** 覆盖跳转升级匿名账号的登录/注册地址 */
  upgradeUrl?: string;
  onUpgradeClick?: () => void;
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

export interface AccountSwitcherProps {
  onAccountSwitch?: (session: SessionPayload) => void | Promise<void>;
  onAddAccount?: () => void;
  addAccountUrl?: string;
  className?: string;
  classNames?: BandAuthClassNames;
}

export interface SignedInProps {
  children: ReactNode;
  fallback?: ReactNode;
}

export interface SignedOutProps {
  children: ReactNode;
  fallback?: ReactNode;
}

export interface RedirectToSignInProps {
  signInUrl?: string;
  redirectTo?: string;
  children?: ReactNode;
}

export interface UserButtonProps {
  /** 跳转个人中心回调 */
  onProfileClick?: () => void;
  /** 个人中心链接（缺省回落至 branding.customAccountUrl） */
  accountUrl?: string;
  /** 退出登录后回调 */
  onSignOut?: () => void | Promise<void>;
  /** 未登录时点击登录回调 */
  onSignInClick?: () => void;
  /** 未登录时登录链接 */
  signInUrl?: string;
  /** 点击添加/登录其他账号回调 */
  onAddAccountClick?: () => void;
  /** 是否在下拉菜单内展示 multiSession 多账号切换（默认 true） */
  enableAccountSwitcher?: boolean;
  showEmail?: boolean;
  className?: string;
  classNames?: BandAuthClassNames;
}

export interface UserProfileProps {
  /** 触发账号数据更新后的回调 */
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

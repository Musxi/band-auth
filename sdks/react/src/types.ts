import type { ReactNode } from "react";
import type {
  AuthSessionResult,
  BrandingResponse,
  IdpClient,
  PublicLoginMethodsResponse,
  SessionPayload,
  SessionRecord,
  SessionUser,
} from "@idp/js";

export interface IdpAppearance {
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

export interface IdpAuthProviderProps {
  children: ReactNode;
  /** 外部注入的 @idp/js 客户端实例 */
  client?: IdpClient;
  /** 若未传 client，可通过 baseUrl 与可选 clientId 自动创建客户端 */
  baseUrl?: string;
  clientId?: string;
  /** 外观与主题 CSS 变量配置 */
  appearance?: IdpAppearance;
  /** SSR 或预取场景下可传入初始数据，避免首屏闪烁 */
  initialSession?: SessionPayload | null;
  initialBranding?: BrandingResponse | null;
  initialLoginMethods?: PublicLoginMethodsResponse | null;
  /** 是否在挂载时自动拉取 branding、loginMethods 与 session（默认 true） */
  autoLoad?: boolean;
}

export interface IdpAuthContextValue {
  client: IdpClient;
  clientId?: string;
  session: SessionPayload | null;
  user: SessionUser | null;
  sessionLoaded: boolean;
  branding: BrandingResponse | null;
  brandingLoaded: boolean;
  loginMethods: PublicLoginMethodsResponse | null;
  loginMethodsLoaded: boolean;
  appearance?: IdpAppearance;
  error: Error | null;
  refreshSession: () => Promise<SessionPayload | null>;
  refreshBranding: () => Promise<BrandingResponse | null>;
  refreshLoginMethods: () => Promise<PublicLoginMethodsResponse | null>;
  signOut: () => Promise<void>;
}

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
  refresh: () => Promise<BrandingResponse | null>;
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
  /** 覆盖社交登录或 Magic Link 回跳地址 */
  callbackURL?: string;
  /** 忘记密码跳转地址或点击回调 */
  forgotPasswordUrl?: string;
  onForgotPasswordClick?: () => void;
  /** 注册页跳转地址或点击回调 */
  signUpUrl?: string;
  onSignUpClick?: () => void;
  className?: string;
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
  className?: string;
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
  showEmail?: boolean;
  className?: string;
}

export interface UserProfileProps {
  /** 触发账号数据更新后的回调 */
  onUpdate?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
}

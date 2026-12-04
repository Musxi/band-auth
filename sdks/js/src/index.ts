import { createAccountApi } from "./account.js";
import { createExperienceApi } from "./experience.js";
import { createHttpTransport } from "./http.js";
import type { IdpClient, IdpClientOptions } from "./types.js";

/**
 * 创建浏览器 Headless 认证客户端实例（@idp/js）。
 * 自动携带 Cookie（`credentials: "include"`），支持租户前缀地址（如 `/t/acme`）与独立域名。
 */
export function createIdpClient(options: IdpClientOptions): IdpClient {
  const transport = createHttpTransport(options);
  const experience = createExperienceApi(transport, options.credentialsContainer);
  const account = createAccountApi(transport, options.credentialsContainer);

  return {
    baseUrl: transport.baseUrl,
    clientId: transport.clientId,
    ...experience,
    ...account,
  };
}

/** `createIdpClient` 的兼容别名 */
export const createAuthClient = createIdpClient;

export { buildEndpointUrl, normalizeBaseUrl, parseIdpError } from "./http.js";
export {
  IdpError,
  type AccountAuthorizedSite,
  type AccountProfileMethod,
  type AccountProfileResponse,
  type AccountProfileSession,
  type AuthSessionResult,
  type BrandingConfig,
  type BrandingCopy,
  type BrandingDarkMode,
  type BrandingLegalLinks,
  type BrandingResponse,
  type ChangePasswordInput,
  type ContinueOAuthResult,
  type DisableTwoFactorInput,
  type EnableTwoFactorInput,
  type GenerateBackupCodesInput,
  type IdpApiErrorPayload,
  type IdpClient,
  type IdpClientOptions,
  type LoginMethod,
  type LoginUiMode,
  type PasskeyCredentialsAdapter,
  type PoolMode,
  type PublicLoginMethodsResponse,
  type RegisterPasskeyInput,
  type RequestPasswordResetInput,
  type ResetPasswordInput,
  type SendEmailOtpInput,
  type SendMagicLinkInput,
  type SessionPayload,
  type SessionRecord,
  type SessionUser,
  type SignInWithEmailInput,
  type SignInWithUsernameInput,
  type SignUpWithEmailInput,
  type SocialProviderStatusItem,
  type SocialSignInInput,
  type UnlinkAccountInput,
  type UpdateProfileInput,
  type UserPasskeyItem,
  type VerifyEmailInput,
  type VerifyEmailOtpInput,
} from "./types.js";

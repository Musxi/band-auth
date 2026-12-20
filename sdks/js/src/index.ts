import { createAccountApi } from "./account.js";
import { createApiKeyApi } from "./api-key.js";
import { createDeviceApi } from "./device.js";
import { createExperienceApi } from "./experience.js";
import { createHttpTransport } from "./http.js";
import { createOrganizationApi } from "./organization.js";
import { createSsoApi } from "./sso.js";
import type { BandAuthClient, BandAuthClientOptions } from "./types.js";

/**
 * 创建浏览器与无头应用认证客户端实例（@band-auth/js）。
 * 支持三态传输模式：`session`（默认 Cookie 会话）、`console`（控制台会话）与 `widget`（Bearer Token + 401 自动续期重试）。
 */
export function createBandAuthClient(options: BandAuthClientOptions): BandAuthClient {
  const transport = createHttpTransport(options, () => experience.invalidateLoginMethods?.());
  const experience = createExperienceApi(transport, options.credentialsContainer);
  const account = createAccountApi(transport, options.credentialsContainer, options.cookiePrefix);
  const organization = createOrganizationApi(transport);
  const apiKey = createApiKeyApi(transport);
  const device = createDeviceApi(transport);
  const sso = createSsoApi(transport);

  return {
    kind: transport.kind,
    baseUrl: transport.baseUrl,
    clientId: transport.clientId,
    request: transport.request.bind(transport),
    ...experience,
    ...account,
    async signOut() {
      try {
        return await account.signOut();
      } finally {
        experience.invalidateLoginMethods?.();
      }
    },
    organization,
    apiKey,
    device,
    sso,
  };
}

/** 向后兼容别名：`createIdpClient` */
export const createIdpClient = createBandAuthClient;

/** 通用别名：`createAuthClient` */
export const createAuthClient = createBandAuthClient;

export { applyBrandingOverride, mergeBrandingWithFallback } from "./theme/branding.js";
export { isValidLoginPolicy, withPolicyDeadline } from "./experience.js";

export {
  BandAuthError,
  BandAuthErrorCode,
  IdpError,
  isBandAuthError,
  parseBandAuthError,
  parseIdpError,
  type BandAuthApiErrorPayload,
  type IdpApiErrorPayload,
} from "./errors.js";
export {
  buildEndpointUrl,
  createHttpTransport,
  normalizeBaseUrl,
  type HttpRequestOptions,
  type HttpTransport,
} from "./http.js";
export type { BandAuthTransport } from "./transport.js";
export { abortPendingPasskeyRequest } from "./passkey.js";
export {
  createPhoneApi,
  type PhoneApi,
  type SendPhoneOtpInput,
  type VerifyPhoneOtpInput,
} from "./phone.js";
export {
  createOrganizationApi,
  type CreateOrganizationInput,
  type CreateOrganizationRoleInput,
  type CreateTeamInput,
  type DeleteOrganizationRoleInput,
  type FullOrganizationRecord,
  type GetFullOrganizationQuery,
  type HasPermissionInput,
  type InviteMemberInput,
  type OrganizationApi,
  type OrganizationInvitationRecord,
  type OrganizationMemberRecord,
  type OrganizationRecord,
  type OrganizationRoleRecord,
  type OrganizationTeamMemberRecord,
  type OrganizationTeamRecord,
  type RemoveMemberInput,
  type RemoveTeamInput,
  type SetActiveOrganizationInput,
  type TeamMemberInput,
  type UpdateMemberRoleInput,
  type UpdateOrganizationInput,
  type UpdateOrganizationRoleInput,
  type UpdateTeamInput,
} from "./organization.js";
export {
  createApiKeyApi,
  type ApiKeyApi,
  type ApiKeyCreatedRecord,
  type ApiKeyRecord,
  type CreateApiKeyInput,
  type DeleteApiKeyInput,
  type GetApiKeyInput,
  type ListApiKeysQuery,
  type ListApiKeysResponse,
  type UpdateApiKeyInput,
} from "./api-key.js";
export {
  createDeviceApi,
  type DeviceApi,
  type DeviceCodeInput,
  type DeviceCodeResponse,
  type DeviceInfoResponse,
  type DevicePollTokenInput,
} from "./device.js";
export {
  createSsoApi,
  type SsoApi,
  type SsoDiscoverInput,
  type SsoDiscoverResponse,
  type SsoSignInInput,
  type SsoSignInResponse,
} from "./sso.js";
export type {
  AccountAuthorizedSite,
  AccountProfileMethod,
  AccountProfileResponse,
  AccountProfileSession,
  AuthSessionResult,
  BandAuthClient,
  BandAuthClientCommonOptions,
  BandAuthClientOptions,
  BrandingConfig,
  BrandingCopy,
  BrandingDarkMode,
  BrandingLegalLinks,
  BrandingResponse,
  ChangePasswordInput,
  ConfirmEmailChangeInput,
  ConfirmEmailMergeInput,
  ContinueOAuthResult,
  DisableTwoFactorInput,
  EnableTwoFactorInput,
  GenerateBackupCodesInput,
  IdpClient,
  IdpClientOptions,
  LoginMethod,
  LoginUiMode,
  PasskeyCredentialsAdapter,
  PoolMode,
  PublicLoginMethodsResponse,
  RegisterPasskeyInput,
  RequestAccountDeletionInput,
  RequestEmailChangeInput,
  RequestPasswordResetInput,
  ResetPasswordInput,
  SendEmailOtpInput,
  SendMagicLinkInput,
  SessionPayload,
  SessionRecord,
  SessionUser,
  SignInWithEmailInput,
  SignInWithOneTapInput,
  SignInWithUsernameInput,
  SignUpWithEmailInput,
  SocialProviderStatusItem,
  SocialSignInInput,
  UpdateProfileInput,
  UserPasskeyItem,
  VerifyEmailInput,
  VerifyEmailOtpInput,
} from "./types.js";
export type {
  BrandingThemeInput,
  NormalizedTenantThemeTokens,
  TenantThemeColorTokens,
  TenantThemeDensity,
  TenantThemeFont,
  TenantThemePreset,
  TenantThemeShadow,
  TenantThemeTokens,
  ThemeSpecMode,
  ThemeSpecV1,
} from "./theme/tokens.js";

export * from "./login-presentation.js";

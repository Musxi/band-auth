/**
 * @band-auth/react 国际化词典与本地化解析器。
 * 内置 zh-CN 与 en-US 完整词典，覆盖登录、注册、账户中心、组织、设备授权与管理端通用文案，
 * 支持通过 `localization` 进行任意深度的局部覆盖。
 */

import { enUS as baseEnUS } from "./i18n-en-us.js";
import { zhCN as baseZhCN } from "./i18n-zh-cn.js";

export type BandAuthLocale = "zh-CN" | "en-US";

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends Record<string, unknown> ? DeepPartial<T[K]> : T[K];
};

export interface BandAuthLocalization {
  common: {
    loading: string;
    submit: string;
    cancel: string;
    save: string;
    saving: string;
    delete: string;
    confirm: string;
    back: string;
    close: string;
    copy: string;
    copied: string;
    or: string;
    retry: string;
    unknownError: string;
    loadingTimeoutMessage: string;
    loginOptionsFailed: string;
    loadingOptionsTimeoutMessage: string;
    loadingRetry: string;
    loadingRetrying: string;
    loadingDirectLogin: string;
  };
  /** 第三方登录服务商显示名覆写（键为 provider id，如 google / github / wechat） */
  providers: Record<string, string>;
  /** 按错误码覆写用户可见错误提示（键为 API/客户端错误码，如 invalid_request / rate_limited） */
  errors: Record<string, string>;
  signIn: {
    title: string;
    subtitle: string;
    redirectingTo: string;
    accountLinkConflictNotice: string;
    termsDisclosureButton: string;
    termsDisclosureBody: string;
    tabsLabel: string;
    tabs: {
      email_password: string;
      username_password: string;
      email_otp: string;
      phone_otp: string;
      magic_link: string;
    };
    emailLabel: string;
    emailPlaceholder: string;
    usernameLabel: string;
    usernamePlaceholder: string;
    identifierLabel: string;
    identifierPlaceholder: string;
    emailOrPhoneLabel: string;
    emailOrPhonePlaceholder: string;
    identifierInputLabel: string;
    identifierInputPlaceholder: string;
    passwordTab: string;
    otpTab: string;
    continueButton: string;
    changeAccount: string;
    getCode: string;
    resendCode: string;
    resendInSeconds: string;
    detectedEmail: string;
    detectedPhone: string;
    detectedUsername: string;
    smsCodeLabel: string;
    emailCodeLabel: string;
    otpCodeLabel: string;
    accountPasswordTab: string;
    phoneLabel: string;
    phonePlaceholder: string;
    passwordLabel: string;
    passwordPlaceholder: string;
    forgotPassword: string;
    otpLabel: string;
    otpPlaceholder: string;
    sendCode: string;
    sending: string;
    signingIn: string;
    signInButton: string;
    verifyAndSignInButton: string;
    magicLinkButton: string;
    magicLinkSecondaryAction: string;
    magicLinkSent: string;
    emailOtpSent: string;
    phoneOtpSent: string;
    otpSentWithExpiry: string;
    incompleteOtpError: string;
    crossTabPhoneHint: string;
    crossTabEmailHint: string;
    crossTabPasswordHint: string;
    invalidEmailError: string;
    invalidPhoneError: string;
    invalidEmailOrPhoneError: string;
    unsupportedIdentifierError: string;
    termsConsentPrefix: string;
    termsOfService: string;
    privacyPolicy: string;
    termsConsentAnd: string;
    showPassword: string;
    hidePassword: string;
    passkeyButton: string;
    socialButton: string;
    wechatButton: string;
    lastUsedBadge: string;
    noAccount: string;
    signUpLink: string;
    twoFactorTitle: string;
    twoFactorTotpHint: string;
    twoFactorBackupHint: string;
    twoFactorTotpLabel: string;
    twoFactorBackupLabel: string;
    useBackupCode: string;
    useTotpCode: string;
    backToSignIn: string;
    verifyAndContinue: string;
    verifying: string;
    defaultError: string;
  };
  signUp: {
    title: string;
    subtitle: string;
    disabledTitle: string;
    disabledDescription: string;
    backToSignIn: string;
    nameLabel: string;
    namePlaceholder: string;
    emailLabel: string;
    emailPlaceholder: string;
    passwordLabel: string;
    confirmPasswordLabel: string;
    submitButton: string;
    submitting: string;
    verificationSentPrefix: string;
    verificationSentSuffix: string;
    resendButton: string;
    resendingButton: string;
    resendSuccess: string;
    resendError: string;
    resendCooldown: string;
    hasAccount: string;
    signInLink: string;
    nameRequiredError: string;
    passwordLengthError: string;
    passwordMismatchError: string;
    defaultError: string;
  };
  auth: {
    forgotPasswordTitle: string;
    forgotPasswordSubtitle: string;
    sendResetLink: string;
    resetLinkSent: string;
    resetPasswordTitle: string;
    resetPasswordSubtitle: string;
    resetPasswordButton: string;
    resetPasswordSuccess: string;
    missingTokenError: string;
    callbackTitle: string;
    callbackVerifying: string;
    callbackSuccess: string;
    callbackError: string;
    verifyEmailReservedError: string;
    verifyEmailResendInstruction: string;
    ssoTitle: string;
    ssoSubtitle: string;
    ssoButton: string;
    ssoRedirecting: string;
    ssoNotMatched: string;
    anonymousButton: string;
    anonymousUpgradeTitle: string;
    anonymousUpgradeHint: string;
    anonymousUpgradeAction: string;
    oneTapHint: string;
    turnstileLabel: string;
    turnstilePlaceholder: string;
    turnstileLoading: string;
    turnstileFailed: string;
    turnstileTimeout: string;
    turnstileUnsupported: string;
    turnstileRequired: string;
    sessionExpiredTitle: string;
    sessionExpiredSubtitle: string;
    sessionRecoveredNotice: string;
    oauthPopupBlocked: string;
    sessionAccountChangedNotice: string;
  };
  userButton: {
    signIn: string;
    profile: string;
    switchAccount: string;
    addAccount: string;
    signOut: string;
    signingOut: string;
  };
  userProfile: {
    unauthenticatedHint: string;
    title: string;
    basicInfoTitle: string;
    profileDescription: string;
    displayNameLabel: string;
    saveProfile: string;
    savingProfile: string;
    profileUpdated: string;
    profileUpdateFailed: string;
    activeSessionsTitle: string;
    revokeOthers: string;
    unknownIp: string;
    currentSessionBadge: string;
    revoke: string;
    revoking: string;
    noSessions: string;
    sessionRevoked: string;
    sessionRevokeFailed: string;
    othersRevoked: string;
    othersRevokeFailed: string;
    changePasswordTitle: string;
    currentPasswordPlaceholder: string;
    newPasswordPlaceholder: string;
    confirmPasswordPlaceholder: string;
    updatePassword: string;
    updatingPassword: string;
    passwordUpdated: string;
    passwordLengthError: string;
    passwordMismatchError: string;
    passwordUpdateFailed: string;
    twoFactorTitle: string;
    enabled: string;
    disabled: string;
    enableTwoFactor: string;
    generating: string;
    secretPrefix: string;
    totpCodePlaceholder: string;
    activateTwoFactor: string;
    activating: string;
    twoFactorEnabledNotice: string;
    twoFactorSetupFailed: string;
    twoFactorActivateFailed: string;
    disablePlaceholder: string;
    disableTwoFactor: string;
    twoFactorDisabledNotice: string;
    twoFactorDisableFailed: string;
    passkeyTitle: string;
    deviceNamePlaceholder: string;
    addPasskey: string;
    binding: string;
    passkeyAdded: string;
    passkeyAddFailed: string;
    deletePasskey: string;
    passkeyDeleted: string;
    passkeyDeleteFailed: string;
  };
  account: {
    navProfile: string;
    navSecurity: string;
    navSessions: string;
    navApiKeys: string;
    navDanger: string;
    avatarTitle: string;
    avatarHint: string;
    emailTitle: string;
    emailVerifiedBadge: string;
    emailUnverifiedBadge: string;
    syntheticEmailHint: string;
    newEmailPlaceholder: string;
    requestEmailChange: string;
    emailChangeTokenPlaceholder: string;
    confirmEmailChange: string;
    mergeConflictTitle: string;
    mergeConflictHint: string;
    confirmMergeButton: string;
    cancelMergeButton: string;
    phoneTitle: string;
    phoneUnbound: string;
    phoneVerifiedBadge: string;
    bindPhoneButton: string;
    connectedAccountsTitle: string;
    linkSocialButton: string;
    unlinkButton: string;
    lastMethodLockedHint: string;
    backupCodesTitle: string;
    backupCodesDescription: string;
    regenerateBackupCodes: string;
    authorizedAppsTitle: string;
    noAuthorizedApps: string;
    revokeGrant: string;
    apiKeysTitle: string;
    apiKeysHint: string;
    apiKeyNamePlaceholder: string;
    createApiKey: string;
    createdKeyWarning: string;
    noApiKeys: string;
    apiKeyEnabled: string;
    apiKeyDisabled: string;
    toggleApiKey: string;
    deleteAccountTitle: string;
    deleteAccountWarning: string;
    deleteReasonPlaceholder: string;
    deletePasswordPlaceholder: string;
    deleteTotpPlaceholder: string;
    requestDeleteButton: string;
    coolingOffNotice: string;
    cancelDeleteButton: string;
    emailConflictMergeHint: string;
    emailMergeTokenRequired: string;
    emailMergeCancelled: string;
    emailMergeCancelMissingToken: string;
  };
  organization: {
    title: string;
    switchOrg: string;
    createOrg: string;
    orgName: string;
    orgSlug: string;
    members: string;
    teams: string;
    roles: string;
    invitations: string;
    apiKeys: string;
    settings: string;
    inviteMember: string;
    acceptInvitation: string;
    rejectInvitation: string;
    leaveOrg: string;
    deleteOrg: string;
    noOrgs: string;
  };
  device: {
    title: string;
    subtitle: string;
    userCodeLabel: string;
    userCodePlaceholder: string;
    verifyButton: string;
    approveButton: string;
    denyButton: string;
    approvedNotice: string;
    deniedNotice: string;
  };
  admin: {
    title: string;
    subtitle: string;
    users: string;
    organizations: string;
    clients: string;
    sessions: string;
    auditLogs: string;
    searchPlaceholder: string;
    emptyState: string;
    placeholderNotice: string;
  };
}

export type BandAuthResolvedLocalization = BandAuthLocalization & {
  signIn: {
    [K in keyof BandAuthLocalization["signIn"]]-?: BandAuthLocalization["signIn"][K];
  };
  auth: {
    [K in keyof BandAuthLocalization["auth"]]-?: BandAuthLocalization["auth"][K];
  };
};

export type BandAuthLocalizationOverrides = DeepPartial<BandAuthResolvedLocalization>;

export const zhCN: BandAuthResolvedLocalization = baseZhCN;
export const enUS: BandAuthResolvedLocalization = baseEnUS;

export const BAND_AUTH_LOCALIZATIONS: Record<BandAuthLocale, BandAuthResolvedLocalization> = {
  "zh-CN": zhCN,
  "en-US": enUS,
};

const isPlain = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function deepMerge<T extends Record<string, unknown>>(base: T, override?: DeepPartial<T>): T {
  if (!override) return base;
  const result: Record<string, unknown> = { ...base };
  for (const [key, val] of Object.entries(override)) {
    if (val === undefined) continue;
    const baseVal = result[key];
    result[key] = isPlain(baseVal) && isPlain(val) ? deepMerge(baseVal, val) : val;
  }
  return result as T;
}

/**
 * 解析最终本地化词典：先选取内置语言（默认 `zh-CN`），再深度合并 `localization` 覆盖项。
 */
export function resolveLocalization(
  locale: BandAuthLocale = "zh-CN",
  overrides?: BandAuthLocalizationOverrides,
): BandAuthResolvedLocalization {
  const base = BAND_AUTH_LOCALIZATIONS[locale] ?? zhCN;
  return deepMerge(
    base as unknown as Record<string, unknown>,
    overrides as unknown as DeepPartial<Record<string, unknown>>,
  ) as unknown as BandAuthResolvedLocalization;
}

/**
 * 解析用户可见错误文案：优先按错误码命中 `localization.errors`，否则保留原始 message，最后回退到本地化兜底文案。
 */
export function resolveLocalizedError(
  error: unknown,
  localization: BandAuthResolvedLocalization,
  fallback?: string,
): string {
  const record =
    error && typeof error === "object"
      ? (error as { code?: unknown; error?: unknown; message?: unknown })
      : null;
  const keys: string[] = [];
  if (record) {
    if (typeof record.code === "string" && record.code.trim()) keys.push(record.code);
    if (typeof record.error === "string" && record.error.trim()) keys.push(record.error);
  }
  for (const key of keys) {
    const mapped = localization.errors?.[key];
    if (typeof mapped === "string" && mapped.trim()) return mapped;
  }
  if (record && typeof record.message === "string" && record.message.trim()) return record.message;
  if (error instanceof Error && error.message.trim()) return error.message;
  return fallback || localization.common.unknownError;
}

/** 解析第三方登录服务商显示名：优先 localization.providers 覆写，其次服务端 label。 */
export function resolveProviderLabel(
  localization: BandAuthResolvedLocalization,
  providerId: string,
  fallback?: string | null,
): string {
  const override = localization.providers?.[providerId];
  if (typeof override === "string" && override.trim()) return override;
  return fallback || providerId;
}

/**
 * 简单模板插值工具，将 `{key}` 替换为对应变量。
 */
export function formatMessage(
  template: string,
  variables?: Record<string, string | number | undefined | null>,
): string {
  if (!variables) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const val = variables[key];
    return val === undefined || val === null ? "" : String(val);
  });
}

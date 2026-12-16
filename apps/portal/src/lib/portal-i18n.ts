import type { BandAuthLocale } from "@band-auth/react";

export const SYNTHETIC_EMAIL_DOMAIN = "@no-reply.idp.internal";

export interface PortalOAuthErrorResolution {
  summary: string;
  guidance: string;
}

export interface PortalMessages {
  branding: {
    fallbackBrandName: string;
  };
  loading: {
    confirmingSession: string;
  };
  accountNav: {
    profile: string;
    security: string;
    sessions: string;
    apiKeys: string;
    danger: string;
  };
  shell: {
    accountSelfCenter: string;
    accountNavMenuTitle: string;
    accountNavMenuDescription: string;
    accountSidebarNavLabel: string;
    quickLinks: string;
    adminConsole: string;
    returnToSite: string;
    skipToMain: string;
    closeDrawer: string;
    openNavMenu: string;
    breadcrumbLabel: string;
    darkModeSwitchToLight: string;
    lightModeSwitchToDark: string;
    accountFallbackName: string;
  };
  common: {
    returnToAccountHome: string;
    backToAccountCenter: string;
    accountCenterButton: string;
    goToAccountCenter: string;
  };
  accountCenter: {
    orgDisabledTitle: string;
    orgDisabledDescription: string;
  };
  impersonation: {
    prefix: string;
    userSuffix: string;
    suffix: string;
    stopping: string;
    stopAndRestore: string;
  };
  selectAccount: {
    title: string;
    description: string;
    loading: string;
    unnamed: string;
    empty: string;
    loadError: string;
    selectError: string;
    reload: string;
    useAnother: string;
  };
  device: {
    pageTitle: string;
  };
  acceptInvitation: {
    title: string;
    pageTitle: string;
  };
  workspaceInvitation: {
    titleJoined: string;
    titleInvite: string;
    pageTitle: string;
    confirmIdentity: string;
    joinedDescription: string;
    prompt: string;
    currentAccount: string;
    emailVerifyRequired: string;
    permissionsActive: string;
    missingToken: string;
    invalid: string;
    acceptFailed: string;
    accepting: string;
    acceptInvitation: string;
  };
  errorPage: {
    title: string;
    pageTitle: string;
    intro: string;
    errorCodeLabel: string;
    detailsLabel: string;
    goToLogin: string;
    goBack: string;
    fallback: PortalOAuthErrorResolution;
    oauth: Record<string, PortalOAuthErrorResolution>;
  };
  consent: {
    title: string;
    appFallback: string;
    requestAuthTitle: string;
    invalidTitle: string;
    invalidDescription: string;
    invalidAlert: string;
    clientScopeLabel: string;
    processing: string;
    accept: string;
    deny: string;
    decisionFailed: string;
    networkError: string;
    scopes: Record<string, string>;
  };
  http: {
    defaultError: string;
    networkError: string;
    tooManyRequests: string;
    requestFailedHttp: string;
  };
  authErrors: Record<string, string>;
}

const zhCNMessages: PortalMessages = {
  branding: {
    fallbackBrandName: "认证中心",
  },
  loading: {
    confirmingSession: "正在确认登录状态…",
  },
  accountNav: {
    profile: "个人资料",
    security: "安全设置",
    sessions: "设备与授权",
    apiKeys: "API Keys",
    danger: "账号注销",
  },
  shell: {
    accountSelfCenter: "账号自助中心",
    accountNavMenuTitle: "账户导航菜单",
    accountNavMenuDescription: "切换账号自助中心功能模块",
    accountSidebarNavLabel: "账户中心导航",
    quickLinks: "快捷入口",
    adminConsole: "管理控制台",
    returnToSite: "返回网站",
    skipToMain: "跳至主内容",
    closeDrawer: "关闭抽屉",
    openNavMenu: "打开导航菜单",
    breadcrumbLabel: "当前位置",
    darkModeSwitchToLight: "深色模式（点击切换浅色）",
    lightModeSwitchToDark: "浅色模式（点击切换深色）",
    accountFallbackName: "{brandName} 账号",
  },
  common: {
    returnToAccountHome: "返回账号首页",
    backToAccountCenter: "返回账号中心",
    accountCenterButton: "账号中心",
    goToAccountCenter: "前往账号中心",
  },
  accountCenter: {
    orgDisabledTitle: "未开启组织管理功能",
    orgDisabledDescription:
      "当前用户池未启用组织协同（organization）能力，如需使用请联系租户管理员。",
  },
  impersonation: {
    prefix: "正在以管理员受控冒充身份访问（操作管理员 ID：",
    userSuffix: "，当前视角用户：{email}",
    suffix: "），全部操作将记入审计日志。",
    stopping: "正在退出冒充…",
    stopAndRestore: "退出冒充并恢复管理员会话",
  },
  selectAccount: {
    title: "选择账号",
    description: "请选择用于登录此网站的账号",
    loading: "正在获取已登录账号…",
    unnamed: "未命名账号",
    empty: "当前没有已登录账号",
    loadError: "无法获取已登录账号，请检查网络或重新登录",
    selectError: "选择账号失败，请重试或使用其他账号登录",
    reload: "重新加载",
    useAnother: "使用其他账号",
  },
  device: {
    pageTitle: "设备授权",
  },
  acceptInvitation: {
    title: "组织邀请确认",
    pageTitle: "接受组织邀请",
  },
  workspaceInvitation: {
    titleJoined: "已加入工作空间",
    titleInvite: "工作空间管理员邀请",
    pageTitle: "工作空间邀请",
    confirmIdentity: "确认工作空间管理员身份",
    joinedDescription: "你已作为管理员加入工作空间（{slug}）。",
    prompt: "请使用受邀邮箱登录。接受后，此账号将获得该工作空间的管理员权限。",
    currentAccount: "当前账号：",
    emailVerifyRequired: "请先完成此账号的邮箱验证，再回来接受邀请。",
    permissionsActive: "工作空间管理员权限已生效。",
    missingToken: "邀请链接缺少安全令牌，请使用管理员重新发送的邀请。",
    invalid: "邀请无效、已过期或已被处理",
    acceptFailed: "接受邀请失败，请稍后重试",
    accepting: "正在确认…",
    acceptInvitation: "接受邀请",
  },
  errorPage: {
    title: "认证请求无法完成",
    pageTitle: "认证请求异常",
    intro: "请核对下方原因说明后再继续操作。",
    errorCodeLabel: "错误代码",
    detailsLabel: "详细信息",
    goToLogin: "前往登录页",
    goBack: "返回上一页",
    fallback: {
      summary: "认证请求未能正常完成",
      guidance:
        "本次登录或授权流程已被中断，可能是由于请求参数无效、链接已过期或应用配置异常。请返回原应用重新发起，或前往登录页继续。",
    },
    oauth: {
      invalid_redirect: {
        summary: "回调地址无效或未在应用白名单中配置",
        guidance:
          "发起登录的应用提供了无效的回调地址。请联系应用管理员核对应用的回调地址（Redirect URI）白名单配置，或回到原应用重新发起登录。",
      },
      invalid_redirect_uri: {
        summary: "回调地址（Redirect URI）校验未通过",
        guidance:
          "请求中的 redirect_uri 与应用登记的回调地址不匹配。请联系应用管理员确认协议、域名和路径完全一致后重试。",
      },
      invalid_client: {
        summary: "应用标识无效或尚未启用",
        guidance:
          "未能识别发起本次认证请求的应用（client_id 无效或已停用）。请确认应用配置无误后重新发起登录。",
      },
      unauthorized_client: {
        summary: "当前应用无权执行此授权操作",
        guidance:
          "该应用未被允许使用当前的授权流程或请求类型。请联系应用管理员检查应用权限与授权方式配置。",
      },
      access_denied: {
        summary: "授权请求已被拒绝或取消",
        guidance:
          "你已取消本次授权，或当前账号暂不符合该应用的访问条件。如需继续使用，请返回原应用重新发起登录。",
      },
      invalid_request: {
        summary: "认证请求参数缺失或格式有误",
        guidance:
          "本次认证请求缺少必要参数、参数重复或格式不被支持。请关闭当前异常页面，回到原应用重新发起请求。",
      },
      server_error: {
        summary: "认证服务暂时遇到内部异常",
        guidance:
          "认证服务在处理本次请求时发生内部错误。请稍后返回重试；如果问题持续存在，请联系站点管理员。",
      },
      temporarily_unavailable: {
        summary: "认证服务当前暂时不可用",
        guidance: "认证服务当前可能正处于维护或高负载状态。请等待片刻后返回重试。",
      },
    },
  },
  consent: {
    title: "授权登录",
    appFallback: "已接入应用",
    requestAuthTitle: "{appName}请求授权",
    invalidTitle: "授权请求无效",
    invalidDescription: "缺少必要的应用标识参数，无法继续授权",
    invalidAlert: "授权请求参数不完整（缺少 client_id），请返回原应用重新发起登录。",
    clientScopeLabel: "应用标识：{clientId} · 将获得以下访问权限",
    processing: "处理中…",
    accept: "同意并继续",
    deny: "拒绝",
    decisionFailed: "授权处理失败或跳转地址无效，请返回重试",
    networkError: "无法连接认证服务，请检查网络",
    scopes: {
      openid: "确认你的身份",
      profile: "读取你的姓名与头像",
      email: "读取你的邮箱地址",
    },
  },
  http: {
    defaultError: "操作失败，请稍后再试",
    networkError: "无法连接认证服务，请检查网络",
    tooManyRequests: "尝试次数过多，请稍后再试",
    requestFailedHttp: "请求失败（HTTP {status}）",
  },
  authErrors: {
    INVALID_EMAIL_OR_PASSWORD: "邮箱或密码不正确",
    EMAIL_NOT_VERIFIED: "邮箱尚未验证，请先查收验证邮件",
    INVALID_EMAIL: "邮箱格式不正确",
    TOO_MANY_REQUESTS: "尝试次数过多，请稍后再试",
    BANNED_USER: "该账号已被停用",
    INVALID_TOKEN: "链接无效或已过期，请重新发起申请",
    TOKEN_EXPIRED: "链接已过期，请重新发起申请",
    PASSWORD_TOO_SHORT: "密码长度不能少于 8 位",
    PASSWORD_TOO_LONG: "密码长度不能超过 128 位",
    USER_NOT_FOUND: "账号不存在或链接已失效",
    USER_ALREADY_EXISTS: "该邮箱已注册，请直接登录或找回密码",
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "该邮箱已注册，请直接登录或更换其他邮箱",
    RESET_PASSWORD_DISABLED: "当前未开启邮件重置密码功能",
    INVALID_CODE: "双因素验证码不正确或已过期",
    INVALID_BACKUP_CODE: "一次性备份码无效或已使用",
    TWO_FACTOR_NOT_ENABLED: "该账号尚未启用双因素认证",
    TOTP_NOT_ENABLED: "该账号尚未启用 TOTP 认证",
    TOO_MANY_ATTEMPTS: "验证失败次数过多，账号双因素校验已临时锁定，请稍后再试",
    RESERVED_EMAIL_DOMAIN: `禁止使用平台保留合成邮箱域（${SYNTHETIC_EMAIL_DOMAIN}）`,
    reserved_email_domain: `禁止使用平台保留合成邮箱域（${SYNTHETIC_EMAIL_DOMAIN}）`,
    IDENTITY_TOMBSTONED: "该邮箱处于 365 天注销墓碑保护期，禁止重新注册复活",
    identity_tombstoned: "该邮箱处于 365 天注销墓碑保护期，禁止重新注册复活",
    EMAIL_DOMAIN_NOT_ALLOWED: "当前站点仅允许指定域名邮箱注册或访问",
    email_domain_not_allowed: "当前站点仅允许指定域名邮箱注册或访问",
    TENANT_BLOCKED: "当前账号在该租户已被阻断访问",
    tenant_blocked: "当前账号在该租户已被阻断访问",
    SYNTHETIC_EMAIL_FORBIDDEN: "合成占位邮箱不支持密码登录或找回密码",
    email_conflict_requires_confirmation:
      "目标邮箱已被占用，平台不会静默覆盖，请完成本人确认合并流程",
    last_login_method_cannot_unlink: "至少必须保留一种可用登录方式，不能解绑最后一种登录方式",
    account_deleting: "该账号已处于注销冷静期中",
    LOGIN_METHOD_DISABLED: "当前站点或平台策略未开放该登录方式",
    login_method_disabled: "当前站点或平台策略未开放该登录方式",
    WECHAT_UNIONID_MISSING: "微信账号未返回 unionid，平台安全策略已拒绝登录",
    wechat_unionid_missing: "微信账号未返回 unionid，平台安全策略已拒绝登录",
    RESERVED_USERNAME: "该用户名属于平台保留字，禁止使用",
    SMS_COOLDOWN: "短信验证码发送过于频繁，请稍后重试",
    SMS_DAILY_LIMIT: "今日短信验证码发送已达上限，请明日再试",
    PASSWORD_COMPROMISED: "该密码已在公开泄露库中出现，请更换强度更高的密码",
    VERIFICATION_FAILED: "人机验证失败，请重试",
    MISSING_RESPONSE: "请先完成人机验证",
    PASSKEY_NOT_FOUND: "Passkey 凭证不存在",
    AUTHENTICATION_FAILED: "Passkey 验证失败，请重试",
    SIGNUP_DISABLED: "当前用户池未开放自主注册",
    POOL_MISMATCH: "该应用不属于当前认证域名或用户池",
  },
};

const enUSMessages: PortalMessages = {
  branding: {
    fallbackBrandName: "Auth Center",
  },
  loading: {
    confirmingSession: "Checking your sign-in status…",
  },
  accountNav: {
    profile: "Profile",
    security: "Security",
    sessions: "Devices & authorizations",
    apiKeys: "API Keys",
    danger: "Delete account",
  },
  shell: {
    accountSelfCenter: "Account Center",
    accountNavMenuTitle: "Account navigation",
    accountNavMenuDescription: "Switch between account center sections",
    accountSidebarNavLabel: "Account center navigation",
    quickLinks: "Quick links",
    adminConsole: "Admin Console",
    returnToSite: "Back to site",
    skipToMain: "Skip to main content",
    closeDrawer: "Close drawer",
    openNavMenu: "Open navigation menu",
    breadcrumbLabel: "Breadcrumb",
    darkModeSwitchToLight: "Dark mode (click to switch to light)",
    lightModeSwitchToDark: "Light mode (click to switch to dark)",
    accountFallbackName: "{brandName} account",
  },
  common: {
    returnToAccountHome: "Back to account home",
    backToAccountCenter: "Back to Account Center",
    accountCenterButton: "Account Center",
    goToAccountCenter: "Go to Account Center",
  },
  accountCenter: {
    orgDisabledTitle: "Organizations are not enabled",
    orgDisabledDescription:
      "Organization collaboration is not enabled for this user pool. Contact your tenant administrator to enable it.",
  },
  impersonation: {
    prefix: "Accessing as a controlled admin impersonation (acting admin ID: ",
    userSuffix: ", viewing as: {email}",
    suffix: "). All actions will be written to the audit log.",
    stopping: "Stopping impersonation…",
    stopAndRestore: "Stop impersonation & restore admin session",
  },
  selectAccount: {
    title: "Choose an account",
    description: "Choose an account to sign in to this site",
    loading: "Loading signed-in accounts…",
    unnamed: "Unnamed account",
    empty: "No signed-in accounts",
    loadError: "Unable to load signed-in accounts. Check your network or sign in again.",
    selectError: "Failed to choose account. Try again or use another account.",
    reload: "Reload",
    useAnother: "Use another account",
  },
  device: {
    pageTitle: "Device Authorization",
  },
  acceptInvitation: {
    title: "Confirm organization invitation",
    pageTitle: "Accept organization invitation",
  },
  workspaceInvitation: {
    titleJoined: "Workspace joined",
    titleInvite: "Workspace admin invitation",
    pageTitle: "Workspace invitation",
    confirmIdentity: "Confirm workspace admin identity",
    joinedDescription: "You joined the workspace as an administrator ({slug}).",
    prompt:
      "Sign in with the invited email. Once accepted, this account will receive administrator access to the workspace.",
    currentAccount: "Current account: ",
    emailVerifyRequired: "Verify this account's email before accepting the invitation.",
    permissionsActive: "Workspace administrator access is now active.",
    missingToken:
      "The invitation link is missing a security token. Use an invitation resent by an administrator.",
    invalid: "The invitation is invalid, expired, or already processed",
    acceptFailed: "Failed to accept invitation. Please try again later.",
    accepting: "Confirming…",
    acceptInvitation: "Accept invitation",
  },
  errorPage: {
    title: "Authentication request could not be completed",
    pageTitle: "Authentication request error",
    intro: "Review the details below before continuing.",
    errorCodeLabel: "Error code",
    detailsLabel: "Details",
    goToLogin: "Go to sign-in page",
    goBack: "Go back",
    fallback: {
      summary: "The authentication request could not be completed",
      guidance:
        "The sign-in or authorization flow was interrupted, possibly because of invalid request parameters, an expired link, or an app configuration error. Return to the app and try again, or continue to the sign-in page.",
    },
    oauth: {
      invalid_redirect: {
        summary: "The callback URL is invalid or not on the app allowlist",
        guidance:
          "The app that started sign-in provided an invalid callback URL. Ask the app administrator to check the Redirect URI allowlist, or return to the app and start sign-in again.",
      },
      invalid_redirect_uri: {
        summary: "The callback URL (Redirect URI) failed validation",
        guidance:
          "The redirect_uri in the request does not match the app's registered callback URL. Ask the app administrator to verify the scheme, domain, and path match exactly, then try again.",
      },
      invalid_client: {
        summary: "The client ID is invalid or the app is disabled",
        guidance:
          "The app that started this authentication request could not be identified (invalid or disabled client_id). Check the app configuration and start sign-in again.",
      },
      unauthorized_client: {
        summary: "This app is not allowed to perform this authorization",
        guidance:
          "The app is not allowed to use this authorization flow or request type. Ask the app administrator to check its permissions and allowed grant configuration.",
      },
      access_denied: {
        summary: "The authorization request was denied or canceled",
        guidance:
          "You canceled this authorization, or this account does not currently meet the app's access requirements. Return to the app and start sign-in again if you want to continue.",
      },
      invalid_request: {
        summary: "Authentication request parameters are missing or malformed",
        guidance:
          "This authentication request is missing required parameters, has duplicate parameters, or uses an unsupported format. Close this page and start a new request from the app.",
      },
      server_error: {
        summary: "The authentication service encountered an internal error",
        guidance:
          "An internal error occurred while processing this request. Return and try again later; contact the site administrator if the problem persists.",
      },
      temporarily_unavailable: {
        summary: "The authentication service is temporarily unavailable",
        guidance:
          "The authentication service may be under maintenance or high load. Wait a moment, then return and try again.",
      },
    },
  },
  consent: {
    title: "Authorize sign-in",
    appFallback: "Connected app",
    requestAuthTitle: "{appName} requests authorization",
    invalidTitle: "Invalid authorization request",
    invalidDescription:
      "Missing the required client ID; authorization cannot continue.",
    invalidAlert:
      "The authorization request is incomplete (missing client_id). Return to the app and start sign-in again.",
    clientScopeLabel: "Client ID: {clientId} · Requested permissions",
    processing: "Processing…",
    accept: "Allow and continue",
    deny: "Deny",
    decisionFailed: "Authorization failed or the redirect URL is invalid. Go back and try again.",
    networkError: "Unable to reach the authentication service. Check your network.",
    scopes: {
      openid: "Verify your identity",
      profile: "Read your name and profile picture",
      email: "Read your email address",
    },
  },
  http: {
    defaultError: "Operation failed. Please try again later.",
    networkError: "Unable to reach the authentication service. Check your network.",
    tooManyRequests: "Too many attempts. Please try again later.",
    requestFailedHttp: "Request failed (HTTP {status})",
  },
  authErrors: {
    INVALID_EMAIL_OR_PASSWORD: "Incorrect email or password",
    EMAIL_NOT_VERIFIED: "Email not verified. Please check your verification email first.",
    INVALID_EMAIL: "Invalid email address",
    TOO_MANY_REQUESTS: "Too many attempts. Please try again later.",
    BANNED_USER: "This account has been disabled",
    INVALID_TOKEN: "The link is invalid or expired. Please request a new one.",
    TOKEN_EXPIRED: "The link has expired. Please request a new one.",
    PASSWORD_TOO_SHORT: "Password must be at least 8 characters",
    PASSWORD_TOO_LONG: "Password must be at most 128 characters",
    USER_NOT_FOUND: "Account not found or the link is no longer valid",
    USER_ALREADY_EXISTS: "This email is already registered. Sign in or reset your password.",
    USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
      "This email is already registered. Sign in or use another email.",
    RESET_PASSWORD_DISABLED: "Password reset by email is currently disabled",
    INVALID_CODE: "The two-factor verification code is incorrect or expired",
    INVALID_BACKUP_CODE: "The backup code is invalid or has already been used",
    TWO_FACTOR_NOT_ENABLED: "Two-factor authentication is not enabled for this account",
    TOTP_NOT_ENABLED: "TOTP authentication is not enabled for this account",
    TOO_MANY_ATTEMPTS:
      "Too many failed verification attempts. Two-factor verification is temporarily locked. Please try again later.",
    RESERVED_EMAIL_DOMAIN: `Reserved synthetic email domain (${SYNTHETIC_EMAIL_DOMAIN}) cannot be used`,
    reserved_email_domain: `Reserved synthetic email domain (${SYNTHETIC_EMAIL_DOMAIN}) cannot be used`,
    IDENTITY_TOMBSTONED:
      "This email is protected by the 365-day deletion tombstone window and cannot be re-registered",
    identity_tombstoned:
      "This email is protected by the 365-day deletion tombstone window and cannot be re-registered",
    EMAIL_DOMAIN_NOT_ALLOWED:
      "Only email addresses from allowed domains can register or sign in on this site",
    email_domain_not_allowed:
      "Only email addresses from allowed domains can register or sign in on this site",
    TENANT_BLOCKED: "This account is blocked from accessing this tenant",
    tenant_blocked: "This account is blocked from accessing this tenant",
    SYNTHETIC_EMAIL_FORBIDDEN:
      "Synthetic placeholder emails cannot be used for password sign-in or password recovery",
    email_conflict_requires_confirmation:
      "The target email is already in use. It will not be overwritten silently; complete the account merge confirmation flow.",
    last_login_method_cannot_unlink:
      "At least one sign-in method must remain. You cannot unlink the last method.",
    account_deleting: "This account is in the deletion cooling-off period",
    LOGIN_METHOD_DISABLED: "This sign-in method is disabled by site or platform policy",
    login_method_disabled: "This sign-in method is disabled by site or platform policy",
    WECHAT_UNIONID_MISSING:
      "WeChat did not return a unionid; platform security policy rejected the sign-in",
    wechat_unionid_missing:
      "WeChat did not return a unionid; platform security policy rejected the sign-in",
    RESERVED_USERNAME: "This username is reserved by the platform and cannot be used",
    SMS_COOLDOWN: "SMS verification codes are being sent too frequently. Please try again later.",
    SMS_DAILY_LIMIT: "Daily SMS verification limit reached. Please try again tomorrow.",
    PASSWORD_COMPROMISED:
      "This password has appeared in a public breach. Choose a stronger password.",
    VERIFICATION_FAILED: "Human verification failed. Please try again.",
    MISSING_RESPONSE: "Please complete the human verification first.",
    PASSKEY_NOT_FOUND: "Passkey credential not found",
    AUTHENTICATION_FAILED: "Passkey verification failed. Please try again.",
    SIGNUP_DISABLED: "Self-registration is not enabled for this user pool",
    POOL_MISMATCH: "This app does not belong to the current auth domain or user pool",
  },
};

export const PORTAL_MESSAGES: Record<BandAuthLocale, PortalMessages> = {
  "zh-CN": zhCNMessages,
  "en-US": enUSMessages,
};

export function getPortalMessages(locale: BandAuthLocale = "zh-CN"): PortalMessages {
  return PORTAL_MESSAGES[locale] ?? zhCNMessages;
}

export function formatPortalMessage(
  template: string,
  vars: Record<string, string | number>,
): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match,
  );
}

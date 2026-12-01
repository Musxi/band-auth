/**
 * 平台能力开关框架（PLAN v1.6 §三 / P1）。
 *
 * 规则：
 * 1. 能力开关 = 代码接入 ≠ 生产默认暴露；
 * 2. 迁移生成器始终使用 ALL_CAPABILITIES_ENABLED（全开模式），开启能力时无需临时改表；
 * 3. 关闭某个插件开关后，buildAuthOptions 不注册该插件，端点网关也不再放行该插件路径（返回 404）。
 */

export interface PlatformCapabilities {
  /** 邮箱 + 密码内核 */
  emailPassword: boolean;
  /** 邮箱验证 */
  emailVerification: boolean;
  /** 多账号会话（multiSession 插件，供 prompt=select_account 使用） */
  multiSession: boolean;
  /** JWT / JWKS 发布（jwt 插件） */
  jwt: boolean;
  /** OAuth 2.1 / OIDC 授权服务器（@better-auth/oauth-provider） */
  oauthProvider: boolean;
  /** 官方管理插件（admin + access RBAC，危险内置端点仍由 allowlist 拦截） */
  admin: boolean;
  /** 官方双因素认证插件（TOTP / 备份码，FR-B31 / FR-B33） */
  twoFactor: boolean;
  /** 平台治理插件（/platform/*） */
  governance: boolean;
  /** P4: 9 大官方社交登录 */
  socialProviders: boolean;
  /** P4: Google One Tap */
  oneTap: boolean;
  /** P4: OAuth Proxy（预发/分支预览回调代理） */
  oAuthProxy: boolean;
  /** P4: 微信扫码登录（genericOAuth + unionid 严格守卫） */
  wechatQr: boolean;
  /** P4: 用户名登录（含保留字黑名单） */
  username: boolean;
  /** P4: 手机号 OTP 登录 */
  phoneNumber: boolean;
  /** P4: 邮箱验证码登录 */
  emailOtp: boolean;
  /** P4: 免密魔法链接 */
  magicLink: boolean;
  /** P4: Passkey / WebAuthn（@better-auth/passkey） */
  passkey: boolean;
  /** P4: 匿名临时会话（仅平台级可开） */
  anonymous: boolean;
  /** P4: Turnstile 人机验证 */
  captcha: boolean;
  /** P4: Have I Been Pwned 泄露密码拦截 */
  haveIBeenPwned: boolean;
  /** P4: 上次登录方式提示 */
  lastLoginMethod: boolean;
  /** P5: 管理员受控冒充（必须经 /platform/admin/impersonate 并留存审计） */
  adminImpersonation: boolean;
  /** P5: 协作组织（与平台多租户 cidTenant 正交隔离） */
  organization: boolean;
  /** P5: 企业级联邦单点登录（OIDC / SAML 2.0 SSO） */
  sso: boolean;
  /** P5: SCIM 2.0 用户与群组目录同步 */
  scim: boolean;
  /** P5: API Key 签发与校验 */
  apiKey: boolean;
  /** P5: OAuth Device Authorization Grant（RFC 8628） */
  deviceAuthorization: boolean;
  /** P5: Bearer Token 会话中间件 */
  bearer: boolean;
  /** P5: OpenAPI Schema 与交互文档（仅平台管理员可读且隐藏治理面） */
  openAPI: boolean;
  /** P5: 跨端一次性传输令牌（One-Time Token） */
  oneTimeToken: boolean;
  /** P5: 受控扩展会话字段（Custom Session，禁止泄露 user_id） */
  customSession: boolean;
  /** P5: Stripe 计费 Webhook（@better-auth/stripe） */
  stripe: boolean;
  /** P5: Electron 桌面客户端授权交接（@better-auth/electron） */
  electron: boolean;
}

export type CapabilityKey = keyof PlatformCapabilities;

export const CAPABILITY_KEYS: readonly CapabilityKey[] = [
  "emailPassword",
  "emailVerification",
  "multiSession",
  "jwt",
  "oauthProvider",
  "admin",
  "twoFactor",
  "governance",
  "socialProviders",
  "oneTap",
  "oAuthProxy",
  "wechatQr",
  "username",
  "phoneNumber",
  "emailOtp",
  "magicLink",
  "passkey",
  "anonymous",
  "captcha",
  "haveIBeenPwned",
  "lastLoginMethod",
  "adminImpersonation",
  "organization",
  "sso",
  "scim",
  "apiKey",
  "deviceAuthorization",
  "bearer",
  "openAPI",
  "oneTimeToken",
  "customSession",
  "stripe",
  "electron",
] as const;

/** 生产默认开关（安全优先：未配凭据或高风险/可选认证能力默认关闭，全开生成器另用 ALL_CAPABILITIES_ENABLED） */
export const DEFAULT_PLATFORM_CAPABILITIES: Readonly<PlatformCapabilities> = Object.freeze({
  emailPassword: true,
  emailVerification: true,
  multiSession: true,
  jwt: true,
  oauthProvider: true,
  admin: true,
  twoFactor: true,
  governance: true,
  socialProviders: false,
  oneTap: false,
  oAuthProxy: false,
  wechatQr: false,
  username: false,
  phoneNumber: false,
  emailOtp: false,
  magicLink: false,
  passkey: false,
  anonymous: false,
  captcha: false,
  haveIBeenPwned: false,
  lastLoginMethod: false,
  adminImpersonation: false,
  organization: false,
  sso: false,
  scim: false,
  apiKey: false,
  deviceAuthorization: false,
  bearer: false,
  openAPI: false,
  oneTimeToken: false,
  customSession: false,
  stripe: false,
  electron: false,
});

/** 全开模式：专供官方迁移生成器 packages/auth/scripts/generate-d1-sql.ts 使用 */
export const ALL_CAPABILITIES_ENABLED: Readonly<PlatformCapabilities> = Object.freeze({
  emailPassword: true,
  emailVerification: true,
  multiSession: true,
  jwt: true,
  oauthProvider: true,
  admin: true,
  twoFactor: true,
  governance: true,
  socialProviders: true,
  oneTap: true,
  oAuthProxy: true,
  wechatQr: true,
  username: true,
  phoneNumber: true,
  emailOtp: true,
  magicLink: true,
  passkey: true,
  anonymous: true,
  captcha: true,
  haveIBeenPwned: true,
  lastLoginMethod: true,
  adminImpersonation: true,
  organization: true,
  sso: true,
  scim: true,
  apiKey: true,
  deviceAuthorization: true,
  bearer: true,
  openAPI: true,
  oneTimeToken: true,
  customSession: true,
  stripe: true,
  electron: true,
});

export interface CapabilitiesEnv {
  /**
   * 可选 JSON 对象覆盖，例如 '{"multiSession":false}'。
   * 未识别的键会被忽略，保证 fail-safe。
   */
  PLATFORM_CAPABILITIES?: string;
  /**
   * 逗号分隔的禁用能力列表，例如 'multiSession'。
   * 优先级高于 PLATFORM_CAPABILITIES，便于紧急熔断关闭单项能力。
   */
  DISABLED_CAPABILITIES?: string;
}

function isCapabilityKey(value: string): value is CapabilityKey {
  return (CAPABILITY_KEYS as readonly string[]).includes(value);
}

/**
 * 解析当前生效的平台能力开关。
 * 优先级：overrides > DISABLED_CAPABILITIES > PLATFORM_CAPABILITIES > DEFAULT_PLATFORM_CAPABILITIES
 */
export function resolveCapabilities(
  env?: CapabilitiesEnv,
  overrides?: Partial<PlatformCapabilities>,
): PlatformCapabilities {
  const result: PlatformCapabilities = { ...DEFAULT_PLATFORM_CAPABILITIES };

  const rawJson = env?.PLATFORM_CAPABILITIES?.trim();
  if (rawJson) {
    try {
      const parsed: unknown = JSON.parse(rawJson);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
          if (isCapabilityKey(key) && typeof value === "boolean") {
            result[key] = value;
          }
        }
      }
    } catch {
      // 非法 JSON 忽略，保持安全默认值，不因配置笔误导致启动崩溃
    }
  }

  const disabledRaw = env?.DISABLED_CAPABILITIES?.trim();
  if (disabledRaw) {
    for (const token of disabledRaw.split(",")) {
      const key = token.trim();
      if (isCapabilityKey(key)) {
        result[key] = false;
      }
    }
  }

  if (overrides) {
    for (const [key, value] of Object.entries(overrides)) {
      if (isCapabilityKey(key) && typeof value === "boolean") {
        result[key] = value;
      }
    }
  }

  return result;
}

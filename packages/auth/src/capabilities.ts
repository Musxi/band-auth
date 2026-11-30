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
  /** Zeph 平台治理插件（/zeph/*） */
  zephGovernance: boolean;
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
  "zephGovernance",
] as const;

/** 生产默认开关（P2 基线） */
export const DEFAULT_PLATFORM_CAPABILITIES: Readonly<PlatformCapabilities> = Object.freeze({
  emailPassword: true,
  emailVerification: true,
  multiSession: true,
  jwt: true,
  oauthProvider: true,
  admin: true,
  twoFactor: true,
  zephGovernance: true,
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
  zephGovernance: true,
});

export interface CapabilitiesEnv {
  /**
   * 可选 JSON 对象覆盖，例如 '{"multiSession":false}'。
   * 未识别的键会被忽略，保证 fail-safe。
   */
  ZEPH_CAPABILITIES?: string;
  /**
   * 逗号分隔的禁用能力列表，例如 'multiSession'。
   * 优先级高于 ZEPH_CAPABILITIES，便于紧急熔断关闭单项能力。
   */
  ZEPH_DISABLED_CAPABILITIES?: string;
}

function isCapabilityKey(value: string): value is CapabilityKey {
  return (CAPABILITY_KEYS as readonly string[]).includes(value);
}

/**
 * 解析当前生效的平台能力开关。
 * 优先级：overrides > ZEPH_DISABLED_CAPABILITIES > ZEPH_CAPABILITIES > DEFAULT_PLATFORM_CAPABILITIES
 */
export function resolveCapabilities(
  env?: CapabilitiesEnv,
  overrides?: Partial<PlatformCapabilities>,
): PlatformCapabilities {
  const result: PlatformCapabilities = { ...DEFAULT_PLATFORM_CAPABILITIES };

  const rawJson = env?.ZEPH_CAPABILITIES?.trim();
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

  const disabledRaw = env?.ZEPH_DISABLED_CAPABILITIES?.trim();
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

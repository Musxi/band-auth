/**
 * 用户池级能力合成模块（M2）：
 * - 定义允许用户池在平台上限范围内自主开关的能力集合 POOL_TOGGLEABLE_CAPABILITIES；
 * - 实现 resolveEffectiveCapabilities(platformCaps, poolCapsJson)，始终满足「有效能力 <= 平台上限」。
 */
import type { PlatformCapabilities } from "./capabilities.ts";

export const POOL_TOGGLEABLE_CAPABILITIES = [
  "organization",
  "apiKey",
  "deviceAuthorization",
  "sso",
  "oneTap",
  "anonymous",
  "lastLoginMethod",
  "captcha",
  "passkey",
  "emailOtp",
  "magicLink",
  "username",
  "phoneNumber",
  "socialProviders",
] as const;

export type PoolToggleableCapability = (typeof POOL_TOGGLEABLE_CAPABILITIES)[number];

const POOL_TOGGLEABLE_SET = new Set<string>(POOL_TOGGLEABLE_CAPABILITIES);

/**
 * 安全解析用户池 capabilitiesJson（或布尔映射对象），忽略非布尔字段与损坏 JSON。
 */
export function parsePoolCapabilitiesJson(
  raw?: string | Record<string, boolean> | null,
): Record<string, boolean> | undefined {
  let candidate: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return undefined;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return undefined;
    }
  }
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return undefined;
  }

  const parsed: Record<string, boolean> = {};
  let hasEntry = false;
  for (const [key, value] of Object.entries(candidate as Record<string, unknown>)) {
    if (typeof value === "boolean") {
      parsed[key] = value;
      hasEntry = true;
    }
  }
  return hasEntry ? parsed : undefined;
}

/**
 * 计算当前用户池的最终生效能力：
 * - 平台上限（platformCaps）为绝对天花板，池配置永远无法开启平台关闭的能力；
 * - 仅 POOL_TOGGLEABLE_CAPABILITIES 中的能力允许由用户池在平台上限内关闭或保持开启；
 * - 未传 poolCapsJson 时原样返回 platformCaps 副本，确保与现有测试完全兼容。
 */
export function resolveEffectiveCapabilities(
  platformCaps: PlatformCapabilities,
  poolCapsJson?: string | Record<string, boolean> | null,
): PlatformCapabilities {
  const result: PlatformCapabilities = { ...platformCaps };
  const poolOverrides = parsePoolCapabilitiesJson(poolCapsJson);
  if (!poolOverrides) {
    return result;
  }

  for (const [key, value] of Object.entries(poolOverrides)) {
    if (!POOL_TOGGLEABLE_SET.has(key)) continue;
    const capKey = key as PoolToggleableCapability;
    result[capKey] = Boolean(platformCaps[capKey]) && value;
  }
  return result;
}

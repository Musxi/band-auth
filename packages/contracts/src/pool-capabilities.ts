/**
 * 用户池级可配置能力白名单（M2 / R1-13）：
 * 仅白名单内的能力允许由用户池在平台上限范围内关闭或保持开启。
 * 归属于 @idp/contracts 以便前后端共享单一真相源。
 */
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

export const POOL_TOGGLEABLE_CAPABILITY_SET = new Set<string>(POOL_TOGGLEABLE_CAPABILITIES);

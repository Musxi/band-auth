/**
 * 用户池上下文与隔离模式契约（ADR-004）。
 * 供 @idp/auth、@idp/governance、apps/idp 与前端配置共享。
 */

/** 认证入口运行模式：平台主域名 / 租户自定义域名 / 平台兜底子路径 */
export type PoolMode = "platform" | "custom_domain" | "path_fallback";

/** 应用登录界面承载模式：平台托管 / 嵌入式 / 租户自定义页面 */
export type LoginUiMode = "hosted" | "embedded" | "custom";

/**
 * 账户中心界面承载模式（与登录承载模式解耦）：
 * - hosted：跳转平台托管账户中心；
 * - embedded：在租户业务站以内嵌 SDK 组件承载账户中心；
 * - custom：跳转租户自定义账户页（customAccountUrl）。
 * 登录走 embedded 时账户中心仍可独立选择 hosted/custom，反之亦然。
 */
export type AccountUiMode = "hosted" | "embedded" | "custom";

/** 规范化 pairwise sub 作用域（pool = 同用户池共享；app = 每应用独立） */
export type CanonicalSubScope = "pool" | "app";

/** pairwise `sub` 的作用域（兼容历史 tenant / site 取值） */
export type SubScope = CanonicalSubScope | "tenant" | "site";

/** 默认平台租户与平台用户池常量 */
export const PLATFORM_TENANT_ID = "platform";
export const PLATFORM_POOL_ID = "platform";

/** 请求级用户池运行时上下文 */
export interface PoolContext {
  mode: PoolMode;
  tenantId: string;
  tenantSlug: string;
  poolId: string;
  poolSlug: string;
  hostname: string;
  baseURL: string;
  basePath: string;
  issuer: string;
  cookiePrefix: string;
  passkeyEnabled: boolean;
  signupEnabled: boolean;
  subScope: CanonicalSubScope;
  uniqueBrandSiteId?: string;
  brandName?: string;
  logoUrl?: string | null;
  /** 当前池生效能力开关（平台上限 ∧ 用户池裁剪） */
  capabilities?: Record<string, boolean>;
}

/**
 * 将历史或新版 SubScope 规范化为标准取值：
 * - "pool" / "tenant" -> "pool"
 * - "app" / "site" -> "app"
 */
export function normalizeSubScope(
  raw: unknown,
  fallback: CanonicalSubScope = "pool",
): CanonicalSubScope {
  if (raw === "pool" || raw === "tenant") return "pool";
  if (raw === "app" || raw === "site") return "app";
  return fallback;
}

/**
 * 根据平台根地址构建默认平台池上下文。
 * 注意：平台主域名默认关闭路人自助注册（signupEnabled: false）。
 */
export function buildDefaultPlatformPoolContext(baseUrl: string): PoolContext {
  let parsed: URL;
  try {
    parsed = new URL((baseUrl || "").trim() || "https://localhost");
  } catch {
    parsed = new URL("https://localhost");
  }
  const normalizedBaseUrl = parsed.origin;
  return {
    mode: "platform",
    tenantId: PLATFORM_TENANT_ID,
    tenantSlug: PLATFORM_TENANT_ID,
    poolId: PLATFORM_POOL_ID,
    poolSlug: PLATFORM_POOL_ID,
    hostname: parsed.hostname || "localhost",
    baseURL: normalizedBaseUrl,
    basePath: "/",
    issuer: normalizedBaseUrl,
    cookiePrefix: "idp-platform",
    passkeyEnabled: true,
    signupEnabled: false,
    subScope: "pool",
  };
}

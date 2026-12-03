/**
 * 交互层部署拓扑、可配置前端路径、受信任子域与跨子域会话 Cookie 解析契约。
 * 保持纯函数与零运行时依赖，供核心引擎、边缘网关、构建脚本与前端配置共享。
 */
import { isLocalhostHostname, sanitizeReturnTo } from "./url-guard.ts";

export type UiHostingMode = "embedded" | "external";

export interface UiRouteMap {
  login: string;
  signUp: string;
  account: string;
  consent: string;
  selectAccount: string;
  forgotPassword: string;
  resetPassword: string;
  verifyEmail: string;
  adminBase: string;
}

export const DEFAULT_UI_ROUTES: UiRouteMap = {
  login: "/login",
  signUp: "/sign-up",
  account: "/account",
  consent: "/consent",
  selectAccount: "/select-account",
  forgotPassword: "/forgot-password",
  resetPassword: "/reset-password",
  verifyEmail: "/verify-email",
  adminBase: "/admin",
};

/** 核心协议与平台治理保留路径前缀，严禁前端自定义路由覆盖 */
const RESERVED_PROTOCOL_PREFIXES = [
  "/oauth2",
  "/.well-known",
  "/jwks",
  "/api",
  "/platform",
  "/sign-in",
  "/sign-out",
  "/scim",
  "/sso",
  "/stripe",
  "/passkey",
  "/two-factor",
  "/multi-session",
  "/organization",
  "/device",
  "/one-time-token",
  "/email-otp",
  "/phone-number",
  "/magic-link",
  "/reference",
  "/open-api",
  "/health",
  "/assets",
] as const;

/** 多租户共享托管平台公共后缀：禁止设为跨站 Cookie 父域，不同子域绝不自动视为同站 */
const SHARED_HOSTING_SUFFIXES = new Set([
  "workers.dev",
  "pages.dev",
  "vercel.app",
  "netlify.app",
  "github.io",
  "gitlab.io",
  "onrender.com",
  "fly.dev",
  "railway.app",
  "herokuapp.com",
]);

/** 常见多级国别公共后缀（eTLD）：禁止直接作为 Cookie 父域，同站推导至少需向下一级注册域 */
const MULTI_LABEL_PUBLIC_SUFFIXES = new Set([
  "co.uk",
  "org.uk",
  "ac.uk",
  "gov.uk",
  "com.cn",
  "net.cn",
  "org.cn",
  "gov.cn",
  "edu.cn",
  "com.hk",
  "edu.hk",
  "com.tw",
  "org.tw",
  "co.jp",
  "ne.jp",
  "or.jp",
  "ac.jp",
  "com.au",
  "net.au",
  "org.au",
  "edu.au",
  "co.nz",
  "com.sg",
  "edu.sg",
  "co.kr",
  "com.br",
]);

export function isPublicSuffixDomain(domain: string): boolean {
  const clean = domain.trim().toLowerCase().replace(/^\.+|\.+$/g, "");
  if (!clean || !clean.includes(".")) return true;
  return SHARED_HOSTING_SUFFIXES.has(clean) || MULTI_LABEL_PUBLIC_SUFFIXES.has(clean);
}

export interface DeploymentEnvLike {
  ENVIRONMENT?: "dev" | "staging" | "prod";
  BETTER_AUTH_URL?: string;
  UI_HOSTING_MODE?: string;
  /** 用户认证与账户门户 Origin（推荐主配置） */
  PORTAL_ORIGIN?: string;
  /** 历史兼容别名，未配置 PORTAL_ORIGIN 时自动回退 */
  AUTH_UI_ORIGIN?: string;
  ADMIN_UI_ORIGIN?: string;
  TRUSTED_ORIGINS?: string;
  COOKIE_DOMAIN?: string;
  UI_LOGIN_PATH?: string;
  UI_SIGN_UP_PATH?: string;
  UI_ACCOUNT_PATH?: string;
  UI_CONSENT_PATH?: string;
  UI_SELECT_ACCOUNT_PATH?: string;
  UI_FORGOT_PASSWORD_PATH?: string;
  UI_RESET_PASSWORD_PATH?: string;
  UI_VERIFY_EMAIL_PATH?: string;
  UI_ADMIN_BASE_PATH?: string;
}

export function normalizeUiRoutePath(raw: string | undefined, fallback: string): string {
  const trimmed = raw?.trim();
  if (!trimmed) return fallback;
  if (trimmed.includes("?") || trimmed.includes("#") || trimmed.includes("\\")) return fallback;
  if (!/^\/(?![/\\])[\x21-\x7E]*$/.test(trimmed)) return fallback;
  const sanitized = sanitizeReturnTo(trimmed, "");
  if (!sanitized || sanitized.includes("?")) return fallback;
  const cleaned = sanitized.length > 1 ? sanitized.replace(/\/+$/, "") : sanitized;
  if (!cleaned || cleaned === "/") return fallback;
  const lower = cleaned.toLowerCase();
  if (lower === "/sign-up/email") return fallback;
  if (RESERVED_PROTOCOL_PREFIXES.some((prefix) => lower === prefix || lower.startsWith(`${prefix}/`))) {
    return fallback;
  }
  return cleaned;
}

export function resolvePortalOriginInput(
  env: Pick<DeploymentEnvLike, "PORTAL_ORIGIN" | "AUTH_UI_ORIGIN">,
): string | undefined {
  return env.PORTAL_ORIGIN?.trim() || env.AUTH_UI_ORIGIN?.trim() || undefined;
}

export function resolveUiHostingMode(env: Pick<DeploymentEnvLike, "UI_HOSTING_MODE">): UiHostingMode {
  return env.UI_HOSTING_MODE?.trim().toLowerCase() === "external" ? "external" : "embedded";
}

export function resolveUiRoutes(env: DeploymentEnvLike): UiRouteMap {
  return {
    login: normalizeUiRoutePath(env.UI_LOGIN_PATH, DEFAULT_UI_ROUTES.login),
    signUp: normalizeUiRoutePath(env.UI_SIGN_UP_PATH, DEFAULT_UI_ROUTES.signUp),
    account: normalizeUiRoutePath(env.UI_ACCOUNT_PATH, DEFAULT_UI_ROUTES.account),
    consent: normalizeUiRoutePath(env.UI_CONSENT_PATH, DEFAULT_UI_ROUTES.consent),
    selectAccount: normalizeUiRoutePath(env.UI_SELECT_ACCOUNT_PATH, DEFAULT_UI_ROUTES.selectAccount),
    forgotPassword: normalizeUiRoutePath(env.UI_FORGOT_PASSWORD_PATH, DEFAULT_UI_ROUTES.forgotPassword),
    resetPassword: normalizeUiRoutePath(env.UI_RESET_PASSWORD_PATH, DEFAULT_UI_ROUTES.resetPassword),
    verifyEmail: normalizeUiRoutePath(env.UI_VERIFY_EMAIL_PATH, DEFAULT_UI_ROUTES.verifyEmail),
    adminBase: normalizeUiRoutePath(env.UI_ADMIN_BASE_PATH, DEFAULT_UI_ROUTES.adminBase),
  };
}

/**
 * 解析前端构建期注入的 VITE_UI_*_PATH 环境变量，返回与服务端一致的路由映射表。
 */
export function resolveClientUiRoutes(
  viteEnv: Record<string, string | undefined> = {},
): UiRouteMap {
  return resolveUiRoutes({
    UI_LOGIN_PATH: viteEnv.VITE_UI_LOGIN_PATH,
    UI_SIGN_UP_PATH: viteEnv.VITE_UI_SIGN_UP_PATH,
    UI_ACCOUNT_PATH: viteEnv.VITE_UI_ACCOUNT_PATH,
    UI_CONSENT_PATH: viteEnv.VITE_UI_CONSENT_PATH,
    UI_SELECT_ACCOUNT_PATH: viteEnv.VITE_UI_SELECT_ACCOUNT_PATH,
    UI_FORGOT_PASSWORD_PATH: viteEnv.VITE_UI_FORGOT_PASSWORD_PATH,
    UI_RESET_PASSWORD_PATH: viteEnv.VITE_UI_RESET_PASSWORD_PATH,
    UI_VERIFY_EMAIL_PATH: viteEnv.VITE_UI_VERIFY_EMAIL_PATH,
    UI_ADMIN_BASE_PATH: viteEnv.VITE_UI_ADMIN_BASE_PATH,
  });
}

function parseSafeFrontendOrigin(rawOrigin: string): string | null {
  try {
    const parsed = new URL(rawOrigin);
    if (
      !parsed.username &&
      !parsed.password &&
      (parsed.protocol === "https:" ||
        (parsed.protocol === "http:" && isLocalhostHostname(parsed.hostname)))
    ) {
      return parsed.origin;
    }
  } catch {
    // invalid url
  }
  return null;
}

/**
 * 解析跨端跳转至用户门户（portal）的安全绝对或站内地址，兼容同源内嵌与独立子域部署。
 */
export function resolvePortalTargetUrl(
  routePath: string,
  opts: {
    portalOrigin?: string;
    legacyAuthUiOrigin?: string;
    currentOrigin?: string;
  } = {},
): string {
  const safePath =
    routePath === "/" ? "/" : normalizeUiRoutePath(routePath, DEFAULT_UI_ROUTES.login);
  const rawOrigin = opts.portalOrigin?.trim() || opts.legacyAuthUiOrigin?.trim() || "";
  if (rawOrigin) {
    const validOrigin = parseSafeFrontendOrigin(rawOrigin);
    if (validOrigin && (!opts.currentOrigin || validOrigin !== opts.currentOrigin)) {
      return `${validOrigin}${safePath}`;
    }
  }
  return safePath;
}

/**
 * 解析跨端跳转至管理控制台（admin）的安全绝对或站内地址，兼容同源 /adminBase 与独立管理子域。
 */
export function resolveAdminTargetUrl(
  subPath = "/",
  opts: {
    adminUiOrigin?: string;
    adminBase?: string;
    currentOrigin?: string;
  } = {},
): string {
  const cleanSub = sanitizeReturnTo(subPath.startsWith("/") ? subPath : `/${subPath}`, "/");
  const normalizedBase = normalizeUiRoutePath(opts.adminBase, DEFAULT_UI_ROUTES.adminBase);
  const rawOrigin = opts.adminUiOrigin?.trim() || "";
  if (rawOrigin) {
    const validOrigin = parseSafeFrontendOrigin(rawOrigin);
    if (validOrigin && (!opts.currentOrigin || validOrigin !== opts.currentOrigin)) {
      return `${validOrigin}${cleanSub}`;
    }
  }
  return cleanSub === "/" ? `${normalizedBase}/` : `${normalizedBase}${cleanSub}`;
}

/**
 * 校验登录完成后的 return_to 目标：
 * - 站内相对路径经 sanitizeReturnTo 过滤并排除登录页自身；
 * - 跨子域绝对地址仅在精确命中显式受信任前端 Origin 白名单时放行。
 */
export function sanitizePostLoginReturnTarget(
  rawReturnTo: unknown,
  opts: {
    currentOrigin?: string;
    trustedOrigins?: Iterable<string>;
    loginPath?: string;
    fallback?: string;
  } = {},
): string {
  const fallback = opts.fallback ?? "/";
  const loginPath = normalizeUiRoutePath(opts.loginPath, DEFAULT_UI_ROUTES.login);
  if (typeof rawReturnTo !== "string") return fallback;
  const trimmed = rawReturnTo.trim();
  if (!trimmed) return fallback;

  const isLoginTarget = (pathname: string): boolean => {
    const stripped = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
    return stripped === loginPath || stripped.startsWith(`${loginPath}/`);
  };

  if (trimmed.startsWith("/")) {
    const safeRel = sanitizeReturnTo(trimmed, "");
    if (!safeRel) return fallback;
    try {
      const checkUrl = new URL(safeRel, "https://placeholder.invalid");
      if (isLoginTarget(checkUrl.pathname)) return fallback;
      return safeRel;
    } catch {
      return fallback;
    }
  }

  try {
    const parsed = new URL(trimmed);
    const validOrigin = parseSafeFrontendOrigin(parsed.origin);
    if (!validOrigin || parsed.username || parsed.password) return fallback;

    const allowed = new Set<string>();
    if (opts.currentOrigin) {
      const safeCurrent = parseSafeFrontendOrigin(opts.currentOrigin);
      if (safeCurrent) allowed.add(safeCurrent);
    }
    for (const item of opts.trustedOrigins ?? []) {
      const safeItem = parseSafeFrontendOrigin(item.trim());
      if (safeItem) allowed.add(safeItem);
    }
    if (!allowed.has(validOrigin)) return fallback;

    const safePathAndQuery = sanitizeReturnTo(`${parsed.pathname}${parsed.search}`, "");
    if (!safePathAndQuery) return fallback;
    const checkUrl = new URL(safePathAndQuery, validOrigin);
    if (opts.currentOrigin && validOrigin === opts.currentOrigin) {
      if (isLoginTarget(checkUrl.pathname)) return fallback;
      return safePathAndQuery;
    }
    return `${validOrigin}${safePathAndQuery}`;
  } catch {
    return fallback;
  }
}

/**
 * 解析并校验受信任前端 Origin（非 dev 环境严格限制为 https）。
 */
export function normalizeTrustedOrigin(
  raw: string | undefined,
  environment: "dev" | "staging" | "prod" = "prod",
): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === "https:") return parsed.origin;
    if (parsed.protocol === "http:" && environment === "dev" && isLocalhostHostname(parsed.hostname)) {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function resolveTrustedOriginsList(env: DeploymentEnvLike): string[] {
  const environment = env.ENVIRONMENT ?? "prod";
  const origins = new Set<string>();
  const extra = (env.TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  for (const candidate of [
    env.BETTER_AUTH_URL,
    env.PORTAL_ORIGIN,
    env.AUTH_UI_ORIGIN,
    env.ADMIN_UI_ORIGIN,
    ...extra,
  ]) {
    const normalized = normalizeTrustedOrigin(candidate, environment);
    if (normalized) origins.add(normalized);
  }
  return [...origins];
}

/**
 * 校验并解析跨子域共享 Cookie 域名（如 `.example.com`），拦截公共后缀（PSL）。
 */
export function resolveCrossSubDomainCookieDomain(
  env: Pick<DeploymentEnvLike, "BETTER_AUTH_URL" | "COOKIE_DOMAIN" | "ENVIRONMENT">,
): string | null {
  const rawDomain = env.COOKIE_DOMAIN?.trim().toLowerCase();
  if (!rawDomain || !env.BETTER_AUTH_URL?.trim()) return null;

  let baseUrl: URL;
  try {
    baseUrl = new URL(env.BETTER_AUTH_URL.trim());
  } catch {
    return null;
  }

  if (baseUrl.protocol !== "https:") return null;
  const baseHost = baseUrl.hostname.toLowerCase();
  if (isLocalhostHostname(baseHost) || /^\d+\.\d+\.\d+\.\d+$/.test(baseHost) || baseHost.includes(":")) {
    return null;
  }

  const normalizedDomain = rawDomain.replace(/^\.+|\.+$/g, "");
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(normalizedDomain)) {
    return null;
  }
  if (isPublicSuffixDomain(normalizedDomain)) {
    return null;
  }
  const lastTwo = normalizedDomain.split(".").slice(-2).join(".");
  if (SHARED_HOSTING_SUFFIXES.has(lastTwo) && normalizedDomain.split(".").length <= 2) {
    return null;
  }

  if (baseHost !== normalizedDomain && !baseHost.endsWith(`.${normalizedDomain}`)) {
    return null;
  }

  return `.${normalizedDomain}`;
}

/**
 * 判断候选 Origin 与核心服务是否同属一个受控共享父域（用于放行同站跨子域写请求）。
 */
export function isTrustedSameSiteSubdomain(
  origin: string,
  baseUrl: string | undefined,
  cookieDomain?: string | null,
): boolean {
  if (!baseUrl) return false;
  try {
    const reqOrigin = new URL(origin);
    const core = new URL(baseUrl);
    if (reqOrigin.origin === core.origin) return true;
    if (reqOrigin.protocol !== core.protocol) return false;

    if (cookieDomain) {
      const suffix = cookieDomain.replace(/^\.+|\.+$/g, "").toLowerCase();
      if (isPublicSuffixDomain(suffix)) return false;
      const host = reqOrigin.hostname.toLowerCase();
      return host === suffix || host.endsWith(`.${suffix}`);
    }

    const reqParts = reqOrigin.hostname.toLowerCase().split(".");
    const coreParts = core.hostname.toLowerCase().split(".");
    if (reqParts.length < 2 || coreParts.length < 2) return false;

    const reqTail2 = reqParts.slice(-2).join(".");
    const coreTail2 = coreParts.slice(-2).join(".");
    if (reqTail2 !== coreTail2) return false;
    if (SHARED_HOSTING_SUFFIXES.has(reqTail2)) return false;

    if (MULTI_LABEL_PUBLIC_SUFFIXES.has(reqTail2)) {
      if (reqParts.length < 3 || coreParts.length < 3) return false;
      return reqParts.slice(-3).join(".") === coreParts.slice(-3).join(".");
    }
    return true;
  } catch {
    return false;
  }
}

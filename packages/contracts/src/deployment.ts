/**
 * 交互层部署拓扑、可配置前端路径、受信任子域与跨子域会话 Cookie 解析契约。
 * 保持纯函数与零运行时依赖，供核心引擎、边缘网关与前端配置共享。
 */
import { isLocalhostHostname } from "./url-guard.ts";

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
  if (!/^\/(?![/\\])[\x21-\x7E]*$/.test(trimmed)) return fallback;
  const cleaned = trimmed.length > 1 ? trimmed.replace(/\/+$/, "") : trimmed;
  return cleaned || fallback;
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
  const safePath = normalizeUiRoutePath(routePath, DEFAULT_UI_ROUTES.login);
  const rawOrigin = opts.portalOrigin?.trim() || opts.legacyAuthUiOrigin?.trim() || "";
  if (rawOrigin) {
    try {
      const parsed = new URL(rawOrigin);
      if (
        !parsed.username &&
        !parsed.password &&
        (parsed.protocol === "https:" ||
          (parsed.protocol === "http:" && isLocalhostHostname(parsed.hostname)))
      ) {
        if (!opts.currentOrigin || parsed.origin !== opts.currentOrigin) {
          return `${parsed.origin}${safePath}`;
        }
      }
    } catch {
      // fall through to relative safePath
    }
  }
  return safePath;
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
 * 校验并解析跨子域共享 Cookie 域名（如 `.api.band`）。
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

  const normalizedDomain = rawDomain.replace(/^\.+/, "");
  if (!/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(normalizedDomain)) {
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
    if (cookieDomain) {
      if (reqOrigin.protocol !== core.protocol) return false;
      const suffix = cookieDomain.replace(/^\.+/, "").toLowerCase();
      const host = reqOrigin.hostname.toLowerCase();
      return host === suffix || host.endsWith(`.${suffix}`);
    }
    const reqParts = reqOrigin.hostname.toLowerCase().split(".");
    const coreParts = core.hostname.toLowerCase().split(".");
    if (reqParts.length >= 2 && coreParts.length >= 2) {
      return (
        reqParts.slice(-2).join(".") === coreParts.slice(-2).join(".") &&
        reqOrigin.protocol === core.protocol
      );
    }
    return false;
  } catch {
    return false;
  }
}

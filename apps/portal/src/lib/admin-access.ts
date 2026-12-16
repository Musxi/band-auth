import { resolveAdminTargetUrl } from "@idp/contracts";
import {
  buildCustomAccountRedirectUrl,
  resolveCustomAccountTarget,
  type AccountUiBrandingLike,
} from "./custom-account-redirect.ts";
import { getAuthBaseUrl } from "./http.ts";
import { getPortalBasePath, PORTAL_ROUTES, withPortalPrefix } from "./routes.ts";

/**
 * 仅在平台主入口（非 `/t/:tenant` 兜底路径、且未隐藏平台品牌）下开放管理控制台跳转。
 */
export function isPlatformPortalEntry(hidePlatformBrand: boolean): boolean {
  return !getPortalBasePath() && !hidePlatformBrand;
}

/**
 * 计算管理控制台目标 URL，兼容同源 `/admin/` 与独立管理台子域配置。
 */
export function resolveAdminConsoleUrl(): string {
  const adminUiOrigin =
    String(import.meta.env?.VITE_ADMIN_UI_ORIGIN ?? "").trim() || getAuthBaseUrl();
  return resolveAdminTargetUrl("/", {
    adminUiOrigin,
    adminBase: PORTAL_ROUTES.adminBase,
    currentOrigin: typeof window !== "undefined" ? window.location.origin : undefined,
  });
}

/**
 * 探测当前已登录会话是否具备任意平台、租户或站点管理员权限。
 */
export async function fetchHasAdminAccess(): Promise<boolean> {
  try {
    const res = await fetch(`${getAuthBaseUrl()}/platform/me`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return false;
    const payload = (await res.json().catch(() => null)) as {
      access?: { isAnyAdmin?: boolean };
    } | null;
    return Boolean(payload?.access?.isAnyAdmin);
  } catch {
    return false;
  }
}

/**
 * 解析已登录用户的默认落地页：具备管理权限的平台入口用户直达管理控制台，
 * 其次按站点 accountUiMode=custom 跳转 customAccountUrl，其余前往托管账号自助中心。
 */
export async function resolveAuthenticatedLandingUrl(
  hidePlatformBrand: boolean,
  customAccountTarget?: string | null,
): Promise<string> {
  if (isPlatformPortalEntry(hidePlatformBrand) && (await fetchHasAdminAccess())) {
    return resolveAdminConsoleUrl();
  }
  if (customAccountTarget) {
    return customAccountTarget;
  }
  return withPortalPrefix(PORTAL_ROUTES.account);
}

/**
 * 基于品牌响应计算已登录落地页（含 custom/customAccountUrl 分流与当前页参数透传）。
 */
export async function resolveAuthenticatedLandingUrlFromBranding(
  branding: AccountUiBrandingLike | null | undefined,
  hidePlatformBrand: boolean,
  currentHref?: string,
): Promise<string> {
  const customTarget = buildCustomAccountRedirectUrl(
    resolveCustomAccountTarget(branding),
    currentHref ?? (typeof window !== "undefined" ? window.location.href : null),
  );
  return resolveAuthenticatedLandingUrl(hidePlatformBrand, customTarget);
}

import { resolveClientUiRoutes, type UiRouteMap } from "@idp/contracts";

/**
 * 门户端统一路由表：
 * 支持通过 VITE_UI_*_PATH 与后端 UI_*_PATH 对齐配置，默认保持标准短路径。
 */
export const PORTAL_ROUTES: UiRouteMap = resolveClientUiRoutes(
  (import.meta.env ?? {}) as Record<string, string | undefined>,
);

export type PortalRouteKey = Exclude<keyof UiRouteMap, "adminBase"> | "home";

function stripTrailingSlash(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

export function matchesConfiguredPath(
  pathname: string,
  routePath: string,
  allowSubPath = false,
): boolean {
  const current = stripTrailingSlash(pathname);
  const expected = stripTrailingSlash(routePath);
  if (current === expected) return true;
  if (allowSubPath && expected !== "/" && current.startsWith(`${expected}/`)) {
    return true;
  }
  return false;
}

export function resolveActivePortalRoute(pathname: string): PortalRouteKey {
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.consent)) return "consent";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.selectAccount)) return "selectAccount";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.forgotPassword)) return "forgotPassword";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.resetPassword, true)) return "resetPassword";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.verifyEmail)) return "verifyEmail";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.signUp)) return "signUp";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.account)) return "account";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.login)) return "login";
  return "home";
}

import { resolveClientUiRoutes, type UiRouteMap } from "@idp/contracts";

/**
 * 门户端统一路由表：
 * 支持通过 VITE_UI_*_PATH 与后端 UI_*_PATH 对齐配置，默认保持标准短路径。
 */
export const PORTAL_ROUTES: UiRouteMap = resolveClientUiRoutes(
  (import.meta.env ?? {}) as Record<string, string | undefined>,
);

export type PortalRouteKey =
  | Exclude<keyof UiRouteMap, "adminBase">
  | "home"
  | "organization"
  | "acceptInvitation"
  | "workspaceInvitations"
  | "device"
  | "error";

export interface ResolvedPortalLocation {
  route: PortalRouteKey;
  /** 兜底路径前缀（如 `/t/demo` 或 `/t/demo/b2b`），标准根入口为空字符串 */
  basePath: string;
  /** 剥离兜底前缀后的门户相对路由路径 */
  effectivePathname: string;
}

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

function matchKnownPortalRoute(pathname: string): PortalRouteKey | null {
  if (matchesConfiguredPath(pathname, "/organization")) return "organization";
  if (matchesConfiguredPath(pathname, "/accept-invitation")) return "acceptInvitation";
  if (matchesConfiguredPath(pathname, "/workspace-invitations")) return "workspaceInvitations";
  if (matchesConfiguredPath(pathname, "/device")) return "device";
  if (matchesConfiguredPath(pathname, "/error")) return "error";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.consent)) return "consent";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.selectAccount)) return "selectAccount";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.forgotPassword)) return "forgotPassword";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.resetPassword, true)) return "resetPassword";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.verifyEmail)) return "verifyEmail";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.signUp)) return "signUp";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.account)) return "account";
  if (matchesConfiguredPath(pathname, PORTAL_ROUTES.login)) return "login";
  return null;
}

/**
 * 解析当前浏览器路径：支持标准路径与 `/t/:tenantSlug/:poolSlug?/...` 兜底路径前缀。
 */
export function resolvePortalLocation(pathname: string): ResolvedPortalLocation {
  const cleaned = stripTrailingSlash(pathname);
  const direct = matchKnownPortalRoute(cleaned);
  if (direct) {
    return { route: direct, basePath: "", effectivePathname: cleaned };
  }
  if (cleaned === "/") {
    return { route: "home", basePath: "", effectivePathname: "/" };
  }

  const segments = cleaned.split("/").filter(Boolean);
  if (segments[0] === "t" && segments.length >= 2) {
    if (segments.length === 2) {
      return {
        route: "home",
        basePath: `/t/${segments[1]}`,
        effectivePathname: "/",
      };
    }

    const restAfterTenant = `/${segments.slice(2).join("/")}`;
    const tenantLevelRoute = matchKnownPortalRoute(restAfterTenant);
    if (tenantLevelRoute) {
      return {
        route: tenantLevelRoute,
        basePath: `/t/${segments[1]}`,
        effectivePathname: restAfterTenant,
      };
    }

    const poolBasePath = `/t/${segments[1]}/${segments[2]}`;
    const restAfterPool =
      segments.length === 3 ? "/" : `/${segments.slice(3).join("/")}`;
    const poolLevelRoute =
      restAfterPool === "/" ? "home" : (matchKnownPortalRoute(restAfterPool) ?? "home");
    return {
      route: poolLevelRoute,
      basePath: poolBasePath,
      effectivePathname: restAfterPool,
    };
  }

  return { route: "home", basePath: "", effectivePathname: cleaned };
}

export function resolveActivePortalRoute(pathname: string): PortalRouteKey {
  return resolvePortalLocation(pathname).route;
}

export function getPortalBasePath(): string {
  if (typeof window === "undefined") return "";
  return resolvePortalLocation(window.location.pathname).basePath;
}

/**
 * 为站内相对跳转路径自动附加当前兜底前缀（如 `/login` -> `/t/demo/login`）。
 */
export function withPortalPrefix(path: string, basePath = getPortalBasePath()): string {
  const normalizedBase = basePath.replace(/\/+$/, "");
  if (!normalizedBase) return path;
  if (!path || path === "/") return `${normalizedBase}/`;
  if (path === normalizedBase || path.startsWith(`${normalizedBase}/`)) return path;
  return path.startsWith("/") ? `${normalizedBase}${path}` : `${normalizedBase}/${path}`;
}

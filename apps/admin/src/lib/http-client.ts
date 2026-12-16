import {
  resolveClientUiRoutes,
  resolvePortalOriginInput,
  resolvePortalTargetUrl,
  sanitizeReturnTo,
} from "@idp/contracts";
import type { AdminMeResponse, SessionCheckResult } from "./admin-types.ts";
import { formatAdminAuthCopy, getAdminAuthCopy } from "./admin-auth-copy.ts";

/**
 * 管理台 API 传输与跨子域门户跳转配置：
 * - VITE_AUTH_API_ORIGIN（推荐）或 VITE_AUTH_BASE_URL 指向核心认证服务域名
 * - VITE_PORTAL_ORIGIN（兼容 VITE_AUTH_UI_ORIGIN）指向独立用户门户子域（未配置时默认同 API_BASE）
 * - VITE_UI_LOGIN_PATH / VITE_UI_ACCOUNT_PATH 指向门户路由
 */
const VITE_ENV = (import.meta.env ?? {}) as Record<string, string | undefined>;

export const API_BASE = (
  import.meta.env?.VITE_AUTH_API_ORIGIN ||
  import.meta.env?.VITE_AUTH_BASE_URL ||
  (typeof window !== "undefined" ? window.location.origin : "")
).replace(/\/$/, "");

const CONFIGURED_PORTAL_ORIGIN = resolvePortalOriginInput({
  PORTAL_ORIGIN: VITE_ENV.VITE_PORTAL_ORIGIN,
  AUTH_UI_ORIGIN: VITE_ENV.VITE_AUTH_UI_ORIGIN,
});

const CLIENT_ROUTES = resolveClientUiRoutes(VITE_ENV);

export class AdminApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "AdminApiError";
    this.status = status;
    this.code = code;
  }
}

export function buildAdminLoginUrl(currentHref?: string): string {
  const defaultAdminPath = `${CLIENT_ROUTES.adminBase}/`;
  let currentOrigin: string | undefined;
  let returnTo = defaultAdminPath;

  try {
    const parsed = new URL(
      currentHref || (typeof window !== "undefined" ? window.location.href : `https://idp.example.com${defaultAdminPath}`),
    );
    currentOrigin = parsed.origin;
    const safeRel = sanitizeReturnTo(`${parsed.pathname}${parsed.search}`, defaultAdminPath);
    const loginTarget = resolvePortalTargetUrl(CLIENT_ROUTES.login, {
      portalOrigin: CONFIGURED_PORTAL_ORIGIN || API_BASE,
      currentOrigin,
    });
    if (loginTarget.startsWith("http://") || loginTarget.startsWith("https://")) {
      returnTo = `${parsed.origin}${safeRel}`;
    } else {
      returnTo = safeRel;
    }
    return `${loginTarget}?return_to=${encodeURIComponent(returnTo)}`;
  } catch {
    const loginTarget = resolvePortalTargetUrl(CLIENT_ROUTES.login, {
      portalOrigin: CONFIGURED_PORTAL_ORIGIN || API_BASE,
    });
    return `${loginTarget}?return_to=${encodeURIComponent(defaultAdminPath)}`;
  }
}

export function resolvePortalAccountUrl(currentOrigin?: string): string {
  return resolvePortalTargetUrl(CLIENT_ROUTES.account, {
    portalOrigin: CONFIGURED_PORTAL_ORIGIN || API_BASE,
    currentOrigin: currentOrigin ?? (typeof window !== "undefined" ? window.location.origin : undefined),
  });
}

export function resolvePortalHomeUrl(currentOrigin?: string): string {
  return resolvePortalTargetUrl("/", {
    portalOrigin: CONFIGURED_PORTAL_ORIGIN || API_BASE,
    currentOrigin: currentOrigin ?? (typeof window !== "undefined" ? window.location.origin : undefined),
  });
}

export async function apiFetch<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }

  const response = await fetch(`${API_BASE}${path}`, {
    method,
    credentials: "include",
    headers,
    body,
  });

  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const code = typeof payload?.error === "string" ? payload.error : "request_failed";
    const copy = getAdminAuthCopy();
    const desc =
      typeof payload?.errorDescription === "string"
        ? payload.errorDescription
        : typeof payload?.message === "string"
          ? payload.message
          : formatAdminAuthCopy(copy.requestFailedHttp, { status: response.status });
    throw new AdminApiError(response.status, code, desc);
  }

  return payload as T;
}

export async function fetchAdminSession(locale: "zh-CN" | "en-US" = "zh-CN"): Promise<SessionCheckResult> {
  const copy = getAdminAuthCopy(locale);
  try {
    const sessionRes = await fetch(`${API_BASE}/get-session`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });

    if (sessionRes.status === 401 || sessionRes.status === 403) {
      return { status: "unauthenticated" };
    }
    if (!sessionRes.ok) {
      return {
        status: "error",
        message: formatAdminAuthCopy(copy.sessionCheckFailedHttp, { status: sessionRes.status }),
      };
    }

    const sessionPayload = (await sessionRes.json().catch(() => null)) as
      | { user?: { id?: string } }
      | null;
    if (!sessionPayload?.user?.id) {
      return { status: "unauthenticated" };
    }

    const meRes = await fetch(`${API_BASE}/platform/me`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });

    if (meRes.status === 401) {
      return { status: "unauthenticated" };
    }
    if (!meRes.ok) {
      return {
        status: "error",
        message: formatAdminAuthCopy(copy.adminPermissionCheckFailedHttp, { status: meRes.status }),
      };
    }

    const me = (await meRes.json().catch(() => null)) as AdminMeResponse | null;
    if (!me || !me.user || !me.user.id) {
      return { status: "unauthenticated" };
    }

    return { status: "authenticated", me };
  } catch {
    return { status: "error", message: copy.networkError };
  }
}

export async function signOutAdmin(): Promise<boolean> {
  try {
    const response = await fetch(`${API_BASE}/sign-out`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function fetchImpersonatedBy(): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE}/get-session`, {
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      session?: { impersonatedBy?: string | null };
      extensions?: { impersonatedBy?: string | null };
    } | null;
    const val = data?.session?.impersonatedBy || data?.extensions?.impersonatedBy || null;
    return typeof val === "string" && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

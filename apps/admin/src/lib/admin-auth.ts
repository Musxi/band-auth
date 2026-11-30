/**
 * 管理台同源会话适配层（PLAN v1.6 P1 / TC-P1-19）。
 *
 * 与登录页同源挂在 auth.api.band（/admin/*），直接复用平台会话 Cookie，
 * 不需要第三方 Cookie 或额外 CORS。
 */

export interface AdminUser {
  id: string;
  email: string;
  name?: string | null;
  emailVerified?: boolean;
}

export type SessionCheckResult =
  | { status: "authenticated"; user: AdminUser }
  | { status: "unauthenticated" }
  | { status: "error"; message: string };

const API_BASE = (
  import.meta.env.VITE_AUTH_BASE_URL ||
  (typeof window !== "undefined" ? window.location.origin : "")
).replace(/\/$/, "");

export function buildAdminLoginUrl(currentHref?: string): string {
  let returnTo = "/admin/";
  try {
    const parsed = new URL(
      currentHref || (typeof window !== "undefined" ? window.location.href : "https://auth.api.band/admin/"),
    );
    const candidate = `${parsed.pathname}${parsed.search}`;
    if (candidate.startsWith("/") && !candidate.startsWith("//")) {
      returnTo = candidate;
    }
  } catch {
    returnTo = "/admin/";
  }
  return `${API_BASE}/login?return_to=${encodeURIComponent(returnTo)}`;
}

export async function fetchAdminSession(): Promise<SessionCheckResult> {
  try {
    const response = await fetch(`${API_BASE}/get-session`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });

    if (response.status === 401 || response.status === 403) {
      return { status: "unauthenticated" };
    }
    if (!response.ok) {
      return { status: "error", message: `会话状态校验失败（HTTP ${response.status}）` };
    }

    const payload = (await response.json().catch(() => null)) as
      | { user?: AdminUser; session?: { id?: string } }
      | null;

    if (!payload || !payload.user || !payload.user.id) {
      return { status: "unauthenticated" };
    }

    return { status: "authenticated", user: payload.user };
  } catch {
    return { status: "error", message: "无法连接认证服务，请检查网络或服务状态" };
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

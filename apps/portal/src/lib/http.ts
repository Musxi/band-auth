import type { BandAuthLocale } from "@band-auth/react";
import { resolvePortalOriginInput, sanitizePostLoginReturnTarget } from "@idp/contracts";
import { formatPortalMessage, getPortalMessages, SYNTHETIC_EMAIL_DOMAIN } from "./portal-i18n.ts";
import { getPortalBasePath, PORTAL_ROUTES, withPortalPrefix } from "./routes.ts";

export { SYNTHETIC_EMAIL_DOMAIN };

/**
 * 浏览器侧认证 HTTP 基础传输与错误映射层。
 * 优先读取 VITE_AUTH_API_ORIGIN（独立子域部署），兼容 VITE_AUTH_BASE_URL 与同源默认；
 * 若处于同源 `/t/{tenant}[/{pool}]` 兜底路径下，自动拼接对应用户池路径前缀。
 */
function computeAuthBaseUrl(): string {
  const configured = (
    import.meta.env?.VITE_AUTH_API_ORIGIN ||
    import.meta.env?.VITE_AUTH_BASE_URL ||
    ""
  )
    .trim()
    .replace(/\/$/, "");
  const browserOrigin =
    typeof window !== "undefined" ? window.location.origin.replace(/\/$/, "") : "";
  const prefix = getPortalBasePath();

  if (configured) {
    if (prefix && browserOrigin && configured === browserOrigin) {
      return `${configured}${prefix}`;
    }
    return configured;
  }
  return `${browserOrigin}${prefix}`;
}

export const AUTH_BASE_URL = computeAuthBaseUrl();

export const PORTAL_BASE_URL = (
  resolvePortalOriginInput((import.meta.env ?? {}) as Record<string, string | undefined>) ||
  (typeof window !== "undefined" ? `${window.location.origin}${getPortalBasePath()}` : AUTH_BASE_URL)
).replace(/\/$/, "");

export interface ApiSuccess {
  ok: true;
  twoFactorRedirect?: boolean;
}

export interface ApiFailure {
  ok: false;
  message: string;
  code?: string;
}

export type ApiResult = ApiSuccess | ApiFailure;

export function isReservedSyntheticEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN);
}

export function translateAuthErrorCode(
  code?: string | null,
  fallback?: string,
  locale: BandAuthLocale = "zh-CN",
): string {
  const messages = getPortalMessages(locale);
  if (code && messages.authErrors[code]) return messages.authErrors[code];
  return fallback ?? messages.http.defaultError;
}

export function normalizeAuthMessage(
  payload: unknown,
  status: number,
  fallback: string,
  locale: BandAuthLocale = "zh-CN",
): string {
  const messages = getPortalMessages(locale);
  if (payload && typeof payload === "object") {
    const data = payload as { code?: string; error?: string; errorDescription?: string; message?: string };
    if (data.code && messages.authErrors[data.code]) return messages.authErrors[data.code];
    if (data.error && messages.authErrors[data.error]) return messages.authErrors[data.error];
    if (data.errorDescription && status < 500) return data.errorDescription;
    if (data.message && status < 500) return data.message;
  }
  if (status === 429) return messages.http.tooManyRequests;
  return fallback;
}

export async function postAuthJson(
  path: string,
  body: Record<string, unknown>,
  fallbackError: string,
  extraHeaders?: Record<string, string>,
  locale: BandAuthLocale = "zh-CN",
): Promise<ApiResult> {
  let response: Response;
  try {
    response = await fetch(`${AUTH_BASE_URL}${path}`, {
      method: "POST",
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(extraHeaders ?? {}),
      },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: getPortalMessages(locale).http.networkError };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const code =
      payload && typeof payload === "object"
        ? ((payload as { code?: string; error?: string }).code ??
          (payload as { error?: string }).error)
        : undefined;
    return {
      ok: false,
      message: normalizeAuthMessage(payload, response.status, fallbackError, locale),
      code,
    };
  }
  const twoFactorRedirect = Boolean(
    payload &&
      typeof payload === "object" &&
      (payload as { twoFactorRedirect?: unknown }).twoFactorRedirect === true,
  );
  return { ok: true, ...(twoFactorRedirect ? { twoFactorRedirect: true } : {}) };
}

export class AccountApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly payload: Record<string, unknown> | null;

  constructor(status: number, code: string, message: string, payload: Record<string, unknown> | null = null) {
    super(message);
    this.name = "AccountApiError";
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

export async function accountFetch<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
  locale: BandAuthLocale = "zh-CN",
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = { Accept: "application/json" };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.body);
  }
  const response = await fetch(`${AUTH_BASE_URL}${path}`, {
    method,
    credentials: "include",
    headers,
    body,
  });
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const code = typeof payload?.error === "string" ? payload.error : "request_failed";
    const fallback = formatPortalMessage(getPortalMessages(locale).http.requestFailedHttp, {
      status: response.status,
    });
    const msg = normalizeAuthMessage(payload, response.status, fallback, locale);
    throw new AccountApiError(response.status, code, msg, payload);
  }
  return payload as T;
}

const LAST_LOGIN_STORAGE_KEY = "idp_last_login_method";

export function getStoredLastLoginMethod(): string | null {
  try {
    return window.localStorage.getItem(LAST_LOGIN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredLastLoginMethod(method: string): void {
  try {
    window.localStorage.setItem(LAST_LOGIN_STORAGE_KEY, method);
  } catch {
    // ignore
  }
}

const EXTRA_TRUSTED_RETURN_ORIGINS = String(import.meta.env?.VITE_TRUSTED_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

export function resolvePostLoginUrl(
  search = typeof window !== "undefined" ? window.location.search : "",
  origin = typeof window !== "undefined" ? window.location.origin : AUTH_BASE_URL,
): string {
  const params = new URLSearchParams(search);
  if (params.has("client_id") && params.has("response_type") && params.has("redirect_uri")) {
    return `${AUTH_BASE_URL}/oauth2/authorize${search}`;
  }
  const returnTo = params.get("return_to") ?? params.get("redirect");
  const trustedOrigins = [
    AUTH_BASE_URL,
    String(import.meta.env?.VITE_ADMIN_UI_ORIGIN ?? "").trim(),
    ...EXTRA_TRUSTED_RETURN_ORIGINS,
  ].filter(Boolean);

  return sanitizePostLoginReturnTarget(returnTo, {
    currentOrigin: origin || undefined,
    trustedOrigins,
    loginPath: withPortalPrefix(PORTAL_ROUTES.login),
    fallback: withPortalPrefix("/"),
  });
}

export function getAuthBaseUrl(): string {
  return AUTH_BASE_URL;
}

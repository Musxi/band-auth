import type { BandAuthModalErrorDetail } from "./types.js";

function isAbsoluteHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

export function sanitizeReturnTo(raw: string | undefined | null, fallback = "/"): string {
  if (typeof raw !== "string") return fallback;
  const value = raw.trim();
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  return value;
}

export function normalizeBffBasePath(raw?: string | null): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/u, "");
  if (!trimmed) return "";
  if (/[\u0000-\u001F\u007F\\]/.test(trimmed)) return "";
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return "";
  if (!trimmed.startsWith("/")) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return "";
    return `/${trimmed}`;
  }
  return trimmed;
}

export function buildHostedFallbackUrl(options: {
  bffBasePath?: string;
  baseUrl?: string;
  clientId?: string;
  returnTo?: string;
}): string | null {
  const returnTo = sanitizeReturnTo(options.returnTo, "/");
  const q = `return_to=${encodeURIComponent(returnTo)}`;
  const rawBff = (options.bffBasePath ?? "").trim();
  if (rawBff) {
    const bff = normalizeBffBasePath(rawBff);
    return bff ? `${bff}/start?${q}` : null;
  }
  const base = (options.baseUrl ?? "").trim().replace(/\/+$/, "");
  if (base && isAbsoluteHttpUrl(base)) {
    return `${base}/login?return_to=${encodeURIComponent(returnTo)}${options.clientId ? `&client_id=${encodeURIComponent(options.clientId)}` : ""}`;
  }
  return null;
}

export function normalizeErrorDetail(
  error: unknown,
  context: { bffBasePath?: string; baseUrl?: string; clientId?: string; returnTo?: string },
): BandAuthModalErrorDetail {
  const err = (error && typeof error === "object" ? error : {}) as {
    name?: string; message?: string; code?: string; category?: string; retryable?: boolean; status?: number; requestId?: string; i18nKey?: string;
  };
  const message =
    typeof err.message === "string" && err.message.trim()
      ? err.message.trim()
      : error instanceof Error && error.message.trim()
        ? error.message.trim()
        : "Authentication failed";
  const category = typeof err.category === "string" && err.category.trim() ? err.category.trim() : "unknown";
  return {
    name: typeof err.name === "string" && err.name.trim() ? err.name.trim() : "AuthFlowError",
    message,
    code: typeof err.code === "string" && err.code.trim() ? err.code.trim() : "unknown",
    category,
    retryable: typeof err.retryable === "boolean" ? err.retryable : false,
    status: typeof err.status === "number" ? err.status : undefined,
    requestId: typeof err.requestId === "string" ? err.requestId : undefined,
    i18nKey: typeof err.i18nKey === "string" && err.i18nKey.trim() ? err.i18nKey.trim() : `errors.${category}`,
    hostedFallbackUrl: buildHostedFallbackUrl(context),
  };
}

export function sanitizeSessionPayload(payload: unknown): {
  user: Record<string, unknown> | null;
  session: Record<string, unknown> | null;
} {
  if (!payload || typeof payload !== "object") return { user: null, session: null };
  const raw = payload as { user?: Record<string, unknown>; session?: Record<string, unknown> };
  const u = raw.user && typeof raw.user === "object" ? raw.user : null;
  const s = raw.session && typeof raw.session === "object" ? raw.session : null;
  return {
    user: u ? { id: u.id, email: u.email, name: u.name, username: u.username, image: u.image } : null,
    session: s
      ? {
          id: s.id,
          userId: s.userId,
          expiresAt: s.expiresAt,
          createdAt: s.createdAt,
          activeOrganizationId: s.activeOrganizationId,
        }
      : null,
  };
}

export function errorText(category: string, locale: "zh-CN" | "en-US"): string {
  const zh: Record<string, string> = {
    network: "网络连接失败，请检查网络或跨域/Cookie 配置后重试",
    rate_limited: "请求过于频繁，请稍候重试",
    server: "服务暂时不可用，请稍后重试",
    oauth_state_expired: "登录状态已过期，请重新发起登录",
    oauth_denied: "已取消授权",
    popup_blocked: "弹窗被浏览器拦截，请允许弹窗或改用托管登录页",
    invalid_credentials: "账号或凭据不正确",
    verification_required: "需要完成额外验证",
    email_unverified: "邮箱尚未验证，请查收验证邮件",
    account_disabled: "账号已被禁用，请联系管理员",
    signup_forbidden: "当前站点未开放注册",
    session_expired: "会话已过期，请重新登录",
    unknown: "登录失败，请重试",
  };
  const en: Record<string, string> = {
    network: "Network request failed. Check connectivity or CORS/Cookie settings and retry.",
    rate_limited: "Too many requests. Please wait and retry.",
    server: "Service is temporarily unavailable. Please retry.",
    oauth_state_expired: "Sign-in state expired. Please restart sign-in.",
    oauth_denied: "Authorization was cancelled.",
    popup_blocked: "Popup was blocked by the browser. Allow popups or use the hosted login page.",
    invalid_credentials: "Invalid credentials.",
    verification_required: "Additional verification is required.",
    email_unverified: "Email is not verified. Check your inbox.",
    account_disabled: "This account is disabled. Contact your administrator.",
    signup_forbidden: "Sign-up is not enabled for this site.",
    session_expired: "Session expired. Please sign in again.",
    unknown: "Sign-in failed. Please retry.",
  };
  const dict = locale === "en-US" ? en : zh;
  return dict[category] ?? dict.unknown!;
}

const FORBIDDEN_COPY_SEGMENTS = new Set(["__proto__", "constructor", "prototype"]);

export function expandCopy(copy: Record<string, string> | undefined): Record<string, unknown> | undefined {
  if (!copy || typeof copy !== "object") return undefined;
  const root: Record<string, Record<string, unknown>> = Object.create(null);
  const flat: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(copy)) {
    if (typeof value !== "string") continue;
    const parts = key.split(".");
    if (parts.some((part) => !part || FORBIDDEN_COPY_SEGMENTS.has(part))) continue;
    if (parts.length === 1) {
      flat[parts[0]!] = value;
      continue;
    }
    let cursor: Record<string, unknown> = root;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i]!;
      const existing = Object.prototype.hasOwnProperty.call(cursor, part) ? cursor[part] : undefined;
      if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
        const next = Object.create(null) as Record<string, unknown>;
        Object.defineProperty(cursor, part, { value: next, enumerable: true, writable: true, configurable: true });
        cursor = next;
      } else {
        cursor = existing as Record<string, unknown>;
      }
    }
    cursor[parts[parts.length - 1]!] = value;
  }
  return { ...root, ...flat };
}

export function mapCustomCssToShadow(css: string): string {
  return css.replace(/(^|[{},]\s*)(:root|html|body)(?=[\s,{.:#[>+~]|$)/g, "$1.band-auth");
}

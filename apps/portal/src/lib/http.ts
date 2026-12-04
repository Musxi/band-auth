import { resolvePortalOriginInput, sanitizePostLoginReturnTarget } from "@idp/contracts";
import { getPortalBasePath, PORTAL_ROUTES, withPortalPrefix } from "./routes.ts";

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

export const SYNTHETIC_EMAIL_DOMAIN = "@no-reply.idp.internal";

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

const ERROR_MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "邮箱或密码不正确",
  EMAIL_NOT_VERIFIED: "邮箱尚未验证，请先查收验证邮件",
  INVALID_EMAIL: "邮箱格式不正确",
  TOO_MANY_REQUESTS: "尝试次数过多，请稍后再试",
  BANNED_USER: "该账号已被停用",
  INVALID_TOKEN: "链接无效或已过期，请重新发起申请",
  TOKEN_EXPIRED: "链接已过期，请重新发起申请",
  PASSWORD_TOO_SHORT: "密码长度不能少于 12 位",
  PASSWORD_TOO_LONG: "密码长度不能超过 128 位",
  USER_NOT_FOUND: "账号不存在或链接已失效",
  USER_ALREADY_EXISTS: "该邮箱已注册，请直接登录或找回密码",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "该邮箱已注册，请直接登录或更换其他邮箱",
  RESET_PASSWORD_DISABLED: "当前未开启邮件重置密码功能",
  INVALID_CODE: "双因素验证码不正确或已过期",
  INVALID_BACKUP_CODE: "一次性备份码无效或已使用",
  TWO_FACTOR_NOT_ENABLED: "该账号尚未启用双因素认证",
  TOTP_NOT_ENABLED: "该账号尚未启用 TOTP 认证",
  TOO_MANY_ATTEMPTS: "验证失败次数过多，账号双因素校验已临时锁定，请稍后再试",
  RESERVED_EMAIL_DOMAIN: `禁止使用平台保留合成邮箱域（${SYNTHETIC_EMAIL_DOMAIN}）`,
  reserved_email_domain: `禁止使用平台保留合成邮箱域（${SYNTHETIC_EMAIL_DOMAIN}）`,
  IDENTITY_TOMBSTONED: "该邮箱处于 365 天注销墓碑保护期，禁止重新注册复活",
  identity_tombstoned: "该邮箱处于 365 天注销墓碑保护期，禁止重新注册复活",
  EMAIL_DOMAIN_NOT_ALLOWED: "当前站点仅允许指定域名邮箱注册或访问",
  email_domain_not_allowed: "当前站点仅允许指定域名邮箱注册或访问",
  TENANT_BLOCKED: "当前账号在该租户已被阻断访问",
  tenant_blocked: "当前账号在该租户已被阻断访问",
  SYNTHETIC_EMAIL_FORBIDDEN: "合成占位邮箱不支持密码登录或找回密码",
  email_conflict_requires_confirmation: "目标邮箱已被占用，平台不会静默覆盖，请完成本人确认合并流程",
  last_login_method_cannot_unlink: "至少必须保留一种可用登录方式，不能解绑最后一种登录方式",
  account_deleting: "该账号已处于注销冷静期中",
  LOGIN_METHOD_DISABLED: "当前站点或平台策略未开放该登录方式",
  login_method_disabled: "当前站点或平台策略未开放该登录方式",
  WECHAT_UNIONID_MISSING: "微信账号未返回 unionid，平台安全策略已拒绝登录",
  wechat_unionid_missing: "微信账号未返回 unionid，平台安全策略已拒绝登录",
  RESERVED_USERNAME: "该用户名属于平台保留字，禁止使用",
  SMS_COOLDOWN: "短信验证码发送过于频繁，请稍后重试",
  SMS_DAILY_LIMIT: "今日短信验证码发送已达上限，请明日再试",
  PASSWORD_COMPROMISED: "该密码已在公开泄露库中出现，请更换强度更高的密码",
  VERIFICATION_FAILED: "人机验证失败，请重试",
  MISSING_RESPONSE: "请先完成人机验证",
  PASSKEY_NOT_FOUND: "Passkey 凭证不存在",
  AUTHENTICATION_FAILED: "Passkey 验证失败，请重试",
  SIGNUP_DISABLED: "当前用户池未开放自主注册",
  POOL_MISMATCH: "该应用不属于当前认证域名或用户池",
};

export function isReservedSyntheticEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN);
}

export function translateAuthErrorCode(code?: string | null, fallback = "操作失败，请稍后再试"): string {
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  return fallback;
}

export function normalizeAuthMessage(payload: unknown, status: number, fallback: string): string {
  if (payload && typeof payload === "object") {
    const data = payload as { code?: string; error?: string; errorDescription?: string; message?: string };
    if (data.code && ERROR_MESSAGES[data.code]) return ERROR_MESSAGES[data.code];
    if (data.error && ERROR_MESSAGES[data.error]) return ERROR_MESSAGES[data.error];
    if (data.errorDescription && status < 500) return data.errorDescription;
    if (data.message && status < 500) return data.message;
  }
  if (status === 429) return "尝试次数过多，请稍后再试";
  return fallback;
}

export async function postAuthJson(
  path: string,
  body: Record<string, unknown>,
  fallbackError: string,
  extraHeaders?: Record<string, string>,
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
    return { ok: false, message: "无法连接认证服务，请检查网络" };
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
      message: normalizeAuthMessage(payload, response.status, fallbackError),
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
    const msg = normalizeAuthMessage(payload, response.status, `请求失败（HTTP ${response.status}）`);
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

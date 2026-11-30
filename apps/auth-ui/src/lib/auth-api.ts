import { isSafeNavigateUrl } from "./safe-navigate.ts";

/**
 * 浏览器侧认证适配层。
 *
 * 只调用平台公开的 HTTP 端点，不 import 服务端 @zeph/auth。
 */
const AUTH_BASE_URL = (
  import.meta.env?.VITE_AUTH_BASE_URL ||
  (typeof window !== "undefined" ? window.location.origin : "")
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

const ERROR_MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "邮箱或密码不正确",
  EMAIL_NOT_VERIFIED: "邮箱尚未验证，请先查收验证邮件",
  INVALID_EMAIL: "邮箱格式不正确",
  TOO_MANY_REQUESTS: "尝试次数过多，请稍后再试",
  BANNED_USER: "该账号已被停用",
  INVALID_TOKEN: "链接无效或已过期，请重新发起申请",
  TOKEN_EXPIRED: "链接已过期，请重新发起申请",
  PASSWORD_TOO_SHORT: "新密码长度不能少于 12 位",
  PASSWORD_TOO_LONG: "新密码长度不能超过 128 位",
  USER_NOT_FOUND: "账号不存在或链接已失效",
  RESET_PASSWORD_DISABLED: "当前未开启邮件重置密码功能",
  INVALID_CODE: "双因素验证码不正确或已过期",
  INVALID_BACKUP_CODE: "一次性备份码无效或已使用",
  TWO_FACTOR_NOT_ENABLED: "该账号尚未启用双因素认证",
  TOTP_NOT_ENABLED: "该账号尚未启用 TOTP 认证",
  TOO_MANY_ATTEMPTS: "验证失败次数过多，账号双因素校验已临时锁定，请稍后再试",
};

export function translateAuthErrorCode(code?: string | null, fallback = "操作失败，请稍后再试"): string {
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  return fallback;
}

function normalizeMessage(payload: unknown, status: number, fallback: string): string {
  if (payload && typeof payload === "object") {
    const data = payload as { code?: string; message?: string };
    if (data.code && ERROR_MESSAGES[data.code]) return ERROR_MESSAGES[data.code];
    if (data.message && status < 500) return data.message;
  }
  if (status === 429) return "尝试次数过多，请稍后再试";
  return fallback;
}

async function postAuthJson(
  path: string,
  body: Record<string, unknown>,
  fallbackError: string,
): Promise<ApiResult> {
  let response: Response;
  try {
    response = await fetch(`${AUTH_BASE_URL}${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    return { ok: false, message: "无法连接认证服务，请检查网络" };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    return {
      ok: false,
      message: normalizeMessage(payload, response.status, fallbackError),
      code: payload && typeof payload === "object" ? (payload as { code?: string }).code : undefined,
    };
  }
  const twoFactorRedirect = Boolean(
    payload &&
      typeof payload === "object" &&
      (payload as { twoFactorRedirect?: unknown }).twoFactorRedirect === true,
  );
  return { ok: true, ...(twoFactorRedirect ? { twoFactorRedirect: true } : {}) };
}

export function signInWithEmail(email: string, password: string): Promise<ApiResult> {
  return postAuthJson("/sign-in/email", { email, password }, "登录失败，请稍后再试");
}

export function verifyTwoFactorTotp(code: string): Promise<ApiResult> {
  return postAuthJson(
    "/two-factor/verify-totp",
    { code: code.trim() },
    "双因素验证码校验失败，请重试",
  );
}

export function verifyTwoFactorBackupCode(code: string): Promise<ApiResult> {
  return postAuthJson(
    "/two-factor/verify-backup-code",
    { code: code.trim() },
    "备份码校验失败，请检查后重试",
  );
}

export function requestPasswordReset(email: string, redirectTo: string): Promise<ApiResult> {
  return postAuthJson(
    "/request-password-reset",
    { email, redirectTo },
    "请求发送失败，请稍后再试",
  );
}

export function submitPasswordReset(newPassword: string, token: string): Promise<ApiResult> {
  return postAuthJson(
    "/reset-password",
    { newPassword, token },
    "重置密码失败，请重新申请链接",
  );
}

export async function verifyEmailToken(token: string): Promise<ApiResult> {
  let response: Response;
  try {
    const query = new URLSearchParams({ token });
    response = await fetch(`${AUTH_BASE_URL}/verify-email?${query.toString()}`, {
      method: "GET",
      credentials: "include",
    });
  } catch {
    return { ok: false, message: "无法连接认证服务，请检查网络" };
  }

  const contentType = response.headers.get("Content-Type") ?? "";
  if (contentType.includes("text/html")) {
    return { ok: false, message: "认证接口未就绪，请稍后再试" };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    return {
      ok: false,
      message: normalizeMessage(payload, response.status, "验证失败或链接已过期"),
      code: payload && typeof payload === "object" ? (payload as { code?: string }).code : undefined,
    };
  }
  return { ok: true };
}

export function resolvePostLoginUrl(
  search = typeof window !== "undefined" ? window.location.search : "",
  origin = typeof window !== "undefined" ? window.location.origin : AUTH_BASE_URL,
): string {
  const params = new URLSearchParams(search);
  if (params.has("client_id")) {
    return `${AUTH_BASE_URL}/oauth2/authorize${search}`;
  }
  const returnTo = params.get("return_to")?.trim();
  if (
    returnTo &&
    returnTo.startsWith("/") &&
    !returnTo.startsWith("//") &&
    isSafeNavigateUrl(returnTo, origin || undefined)
  ) {
    try {
      const target = new URL(returnTo, origin || "https://placeholder.invalid");
      // 防止登录后跳回 /login 形成无效循环
      if (target.pathname !== "/login" && !target.pathname.startsWith("/login/")) {
        return returnTo;
      }
    } catch {
      return "/";
    }
  }
  return "/";
}

export function getAuthBaseUrl(): string {
  return AUTH_BASE_URL;
}

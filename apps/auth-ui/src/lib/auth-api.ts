/**
 * 浏览器侧认证适配层。
 *
 * 只调用平台公开的 HTTP 端点，不 import 服务端 @zeph/auth。
 * 端点契约来自 Better Auth：POST /sign-in/email。
 */
const AUTH_BASE_URL = (
  import.meta.env.VITE_AUTH_BASE_URL ||
  (typeof window !== "undefined" ? window.location.origin : "")
).replace(/\/$/, "");

export interface SignInSuccess {
  ok: true;
}

export interface SignInFailure {
  ok: false;
  message: string;
  code?: string;
}

export type SignInResult = SignInSuccess | SignInFailure;

const ERROR_MESSAGES: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "邮箱或密码不正确",
  EMAIL_NOT_VERIFIED: "邮箱尚未验证，请先查收验证邮件",
  INVALID_EMAIL: "邮箱格式不正确",
  TOO_MANY_REQUESTS: "尝试次数过多，请稍后再试",
  BANNED_USER: "该账号已被停用",
};

function normalizeMessage(payload: unknown, status: number): string {
  if (payload && typeof payload === "object") {
    const data = payload as { code?: string; message?: string };
    if (data.code && ERROR_MESSAGES[data.code]) return ERROR_MESSAGES[data.code];
    if (data.message) return data.message;
  }
  if (status === 429) return "尝试次数过多，请稍后再试";
  return "登录失败，请稍后再试";
}

export async function signInWithEmail(email: string, password: string): Promise<SignInResult> {
  let response: Response;
  try {
    response = await fetch(`${AUTH_BASE_URL}/sign-in/email`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    return { ok: false, message: "无法连接认证服务，请检查网络" };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    return {
      ok: false,
      message: normalizeMessage(payload, response.status),
      code: payload && typeof payload === "object" ? (payload as { code?: string }).code : undefined,
    };
  }
  return { ok: true };
}

/**
 * 登录成功后的去处：
 * 1. 若 URL 带 OAuth 授权参数（loginPage 由 /oauth2/authorize 跳转而来），
 *    带上原参数回到 authorize，由平台签发授权码；
 * 2. 否则回平台首页。
 */
export function resolvePostLoginUrl(): string {
  const search = window.location.search;
  if (search && new URLSearchParams(search).has("client_id")) {
    return `${AUTH_BASE_URL}/oauth2/authorize${search}`;
  }
  return "/";
}

export function getAuthBaseUrl(): string {
  return AUTH_BASE_URL;
}

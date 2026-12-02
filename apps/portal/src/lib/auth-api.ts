import type { PublicLoginMethodsResponse } from "@idp/contracts";
import {
  AUTH_BASE_URL,
  PORTAL_BASE_URL,
  normalizeAuthMessage,
  postAuthJson,
  type ApiFailure,
  type ApiResult,
} from "./http.ts";
import { PORTAL_ROUTES } from "./routes.ts";

export {
  AccountApiError,
  SYNTHETIC_EMAIL_DOMAIN,
  getAuthBaseUrl,
  getStoredLastLoginMethod,
  isReservedSyntheticEmail,
  resolvePostLoginUrl,
  setStoredLastLoginMethod,
  translateAuthErrorCode,
  type ApiFailure,
  type ApiResult,
  type ApiSuccess,
} from "./http.ts";

export {
  deletePasskeyCredential,
  listUserPasskeys,
  registerPasskeyCredential,
  signInWithPasskeyCredential,
  type UserPasskeyItem,
} from "./passkey-client.ts";

export { accountApi, type AccountProfileResponse } from "./account-api.ts";

export type PublicLoginMethodsConfig = PublicLoginMethodsResponse;

export function signInWithEmail(
  email: string,
  password: string,
  captchaToken?: string,
): Promise<ApiResult> {
  return postAuthJson(
    "/sign-in/email",
    { email, password },
    "登录失败，请稍后再试",
    captchaToken ? { "x-captcha-response": captchaToken } : undefined,
  );
}

export function signInWithUsername(username: string, password: string): Promise<ApiResult> {
  return postAuthJson(
    "/sign-in/username",
    { username: username.trim(), password },
    "用户名或密码不正确",
  );
}

export function sendPhoneOtp(phoneNumber: string): Promise<ApiResult> {
  return postAuthJson(
    "/phone-number/send-otp",
    { phoneNumber: phoneNumber.trim() },
    "发送手机验证码失败，请稍后再试",
  );
}

export function verifyPhoneOtp(phoneNumber: string, code: string): Promise<ApiResult> {
  return postAuthJson(
    "/phone-number/verify",
    { phoneNumber: phoneNumber.trim(), code: code.trim() },
    "手机验证码校验失败",
  );
}

export function sendEmailOtp(email: string): Promise<ApiResult> {
  return postAuthJson(
    "/email-otp/send-verification-otp",
    { email: email.trim(), type: "sign-in" },
    "发送邮箱验证码失败，请稍后再试",
  );
}

export function signInWithEmailOtp(email: string, otp: string): Promise<ApiResult> {
  return postAuthJson(
    "/sign-in/email-otp",
    { email: email.trim(), otp: otp.trim() },
    "邮箱验证码登录失败，请检查验证码",
  );
}

export function sendMagicLink(email: string, callbackURL: string): Promise<ApiResult> {
  return postAuthJson(
    "/sign-in/magic-link",
    { email: email.trim(), callbackURL },
    "发送免密登录链接失败，请稍后再试",
  );
}

export function signInWithAnonymous(): Promise<ApiResult> {
  return postAuthJson("/sign-in/anonymous", {}, "匿名登录失败");
}

export async function signInWithSocialProvider(
  provider: string,
  callbackURL: string,
): Promise<{ ok: true; url?: string } | ApiFailure> {
  let response: Response;
  try {
    response = await fetch(`${AUTH_BASE_URL}/sign-in/social`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider, callbackURL }),
    });
  } catch {
    return { ok: false, message: "无法连接认证服务，请检查网络" };
  }
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok) {
    const code =
      typeof payload?.code === "string"
        ? payload.code
        : typeof payload?.error === "string"
          ? payload.error
          : undefined;
    return {
      ok: false,
      message: normalizeAuthMessage(payload, response.status, "无法启动第三方登录"),
      code,
    };
  }
  const url = typeof payload?.url === "string" ? payload.url : undefined;
  return { ok: true, url };
}

export async function fetchPublicLoginMethods(
  clientId?: string | null,
): Promise<PublicLoginMethodsConfig | null> {
  const qs = clientId ? `?client_id=${encodeURIComponent(clientId)}` : "";
  try {
    const res = await fetch(`${AUTH_BASE_URL}/platform/login-methods${qs}`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    return (await res.json()) as PublicLoginMethodsConfig;
  } catch {
    return null;
  }
}

export function signUpWithEmail(params: {
  email: string;
  password: string;
  name: string;
  querySearch?: string;
}): Promise<ApiResult> {
  const qs = params.querySearch && params.querySearch.startsWith("?") ? params.querySearch : "";
  const searchParams = new URLSearchParams(qs);
  const clientId = searchParams.get("client_id") ?? undefined;
  const tenant = searchParams.get("tenant") ?? searchParams.get("tenantSlug") ?? undefined;
  const path = qs ? `/sign-up/email${qs}` : "/sign-up/email";
  return postAuthJson(
    path,
    {
      email: params.email,
      password: params.password,
      name: params.name,
      ...(clientId ? { clientId } : {}),
      ...(tenant ? { tenantSlug: tenant } : {}),
    },
    "注册失败，请检查输入信息后重试",
  );
}

export function resendVerificationEmail(email: string, callbackURL?: string): Promise<ApiResult> {
  return postAuthJson(
    "/send-verification-email",
    {
      email: email.trim(),
      callbackURL: callbackURL || `${PORTAL_BASE_URL}${PORTAL_ROUTES.verifyEmail}?verified=1`,
    },
    "发送验证邮件失败，请稍后再试",
  );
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
      message: normalizeAuthMessage(payload, response.status, "验证失败或链接已过期"),
      code: payload && typeof payload === "object" ? (payload as { code?: string }).code : undefined,
    };
  }
  return { ok: true };
}

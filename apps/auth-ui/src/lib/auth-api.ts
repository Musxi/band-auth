import { isSafeNavigateUrl } from "./safe-navigate.ts";

/**
 * 浏览器侧认证与自助中心适配层。
 *
 * 只调用平台公开的 HTTP 端点，不 import 服务端 @idp/auth。
 */
const AUTH_BASE_URL = (
  import.meta.env?.VITE_AUTH_BASE_URL ||
  (typeof window !== "undefined" ? window.location.origin : "")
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
};

export function isReservedSyntheticEmail(email: string): boolean {
  return email.trim().toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN);
}

export function translateAuthErrorCode(code?: string | null, fallback = "操作失败，请稍后再试"): string {
  if (code && ERROR_MESSAGES[code]) return ERROR_MESSAGES[code];
  return fallback;
}

function normalizeMessage(payload: unknown, status: number, fallback: string): string {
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

async function postAuthJson(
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
      message: normalizeMessage(payload, response.status, fallbackError),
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
      message: normalizeMessage(payload, response.status, "无法启动第三方登录"),
      code,
    };
  }
  const url = typeof payload?.url === "string" ? payload.url : undefined;
  return { ok: true, url };
}

export interface PublicLoginMethodsConfig {
  clientId: string | null;
  siteName: string | null;
  appName: string;
  effectiveMethods: string[];
  anonymousEnabled: boolean;
  oneTapEnabled: boolean;
  lastLoginMethodEnabled: boolean;
  socialProviders: Array<{
    id: string;
    label: string;
    methodKey: string;
    configured: boolean;
    enabled: boolean;
  }>;
  wechat: {
    configured: boolean;
    enabled: boolean;
    fallbackEnabled: boolean;
  };
  turnstile: {
    enabled: boolean;
    siteKey: string | null;
  };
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

function b64uToBytes(input: string): Uint8Array {
  const pad = input.length % 4 === 0 ? "" : "=".repeat(4 - (input.length % 4));
  const b64 = input.replaceAll("-", "+").replaceAll("_", "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToB64u(buf: ArrayBuffer | null | undefined): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let str = "";
  for (let i = 0; i < bytes.length; i++) str += String.fromCharCode(bytes[i]!);
  return btoa(str).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export interface UserPasskeyItem {
  id: string;
  name?: string | null;
  credentialID: string;
  deviceType: string;
  backedUp: boolean;
  createdAt?: string | null;
}

export async function listUserPasskeys(): Promise<UserPasskeyItem[]> {
  try {
    const res = await fetch(`${AUTH_BASE_URL}/passkey/list-user-passkeys`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return [];
    const data = (await res.json().catch(() => null)) as UserPasskeyItem[] | { passkeys?: UserPasskeyItem[] } | null;
    if (Array.isArray(data)) return data;
    if (data && Array.isArray(data.passkeys)) return data.passkeys;
    return [];
  } catch {
    return [];
  }
}

export async function registerPasskeyCredential(name?: string): Promise<ApiResult> {
  if (typeof navigator === "undefined" || !navigator.credentials?.create) {
    return { ok: false, message: "当前浏览器不支持 WebAuthn / Passkey" };
  }
  const qs = name ? `?name=${encodeURIComponent(name)}` : "";
  const optRes = await fetch(`${AUTH_BASE_URL}/passkey/generate-register-options${qs}`, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const opts = (await optRes.json().catch(() => null)) as Record<string, unknown> | null;
  if (!optRes.ok || !opts || typeof opts.challenge !== "string") {
    return {
      ok: false,
      message: normalizeMessage(opts, optRes.status, "无法生成 Passkey 注册参数"),
    };
  }

  const userObj = (opts.user ?? {}) as Record<string, unknown>;
  const excludeList = Array.isArray(opts.excludeCredentials)
    ? (opts.excludeCredentials as Array<Record<string, unknown>>)
    : [];
  const publicKey: PublicKeyCredentialCreationOptions = {
    ...(opts as unknown as PublicKeyCredentialCreationOptions),
    challenge: b64uToBytes(opts.challenge) as BufferSource,
    user: {
      ...(userObj as unknown as PublicKeyCredentialUserEntity),
      id: b64uToBytes(String(userObj.id ?? "")) as BufferSource,
    },
    excludeCredentials: excludeList.map((item) => ({
      ...(item as unknown as PublicKeyCredentialDescriptor),
      id: b64uToBytes(String(item.id ?? "")) as BufferSource,
    })),
  };

  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Passkey 创建已取消" };
  }
  if (!credential) return { ok: false, message: "未获取到 Passkey 凭证" };

  const att = credential.response as AuthenticatorAttestationResponse;
  const transports = typeof att.getTransports === "function" ? att.getTransports() : undefined;
  const payload = {
    name: name?.trim() || undefined,
    response: {
      id: credential.id,
      rawId: bytesToB64u(credential.rawId),
      type: credential.type,
      authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
      response: {
        clientDataJSON: bytesToB64u(att.clientDataJSON),
        attestationObject: bytesToB64u(att.attestationObject),
        ...(transports ? { transports } : {}),
      },
    },
  };
  return postAuthJson("/passkey/verify-registration", payload, "Passkey 注册校验失败");
}

export async function signInWithPasskeyCredential(): Promise<ApiResult> {
  if (typeof navigator === "undefined" || !navigator.credentials?.get) {
    return { ok: false, message: "当前浏览器不支持 WebAuthn / Passkey" };
  }
  const optRes = await fetch(`${AUTH_BASE_URL}/passkey/generate-authenticate-options`, {
    method: "GET",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  const opts = (await optRes.json().catch(() => null)) as Record<string, unknown> | null;
  if (!optRes.ok || !opts || typeof opts.challenge !== "string") {
    return {
      ok: false,
      message: normalizeMessage(opts, optRes.status, "无法生成 Passkey 登录质询"),
    };
  }

  const allowList = Array.isArray(opts.allowCredentials)
    ? (opts.allowCredentials as Array<Record<string, unknown>>)
    : [];
  const publicKey: PublicKeyCredentialRequestOptions = {
    ...(opts as unknown as PublicKeyCredentialRequestOptions),
    challenge: b64uToBytes(opts.challenge) as BufferSource,
    ...(allowList.length > 0
      ? {
          allowCredentials: allowList.map((item) => ({
            ...(item as unknown as PublicKeyCredentialDescriptor),
            id: b64uToBytes(String(item.id ?? "")) as BufferSource,
          })),
        }
      : {}),
  };

  let credential: PublicKeyCredential | null;
  try {
    credential = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : "Passkey 登录已取消" };
  }
  if (!credential) return { ok: false, message: "未选择 Passkey 凭证" };

  const assertion = credential.response as AuthenticatorAssertionResponse;
  const payload = {
    response: {
      id: credential.id,
      rawId: bytesToB64u(credential.rawId),
      type: credential.type,
      authenticatorAttachment: credential.authenticatorAttachment ?? undefined,
      response: {
        clientDataJSON: bytesToB64u(assertion.clientDataJSON),
        authenticatorData: bytesToB64u(assertion.authenticatorData),
        signature: bytesToB64u(assertion.signature),
        ...(assertion.userHandle ? { userHandle: bytesToB64u(assertion.userHandle) } : {}),
      },
    },
  };
  return postAuthJson("/passkey/verify-authentication", payload, "Passkey 验证失败");
}

export async function deletePasskeyCredential(id: string): Promise<ApiResult> {
  return postAuthJson("/passkey/delete-passkey", { id }, "删除 Passkey 失败");
}

const LAST_LOGIN_STORAGE_KEY = "band_auth_last_login_method";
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
      callbackURL: callbackURL || `${AUTH_BASE_URL}/verify-email?verified=1`,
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
  if (params.has("client_id") && params.has("response_type") && params.has("redirect_uri")) {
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

// ---------------------------------------------------------------------------
// 终端用户自助中心 API（/platform/account/*，FR-B45）
// ---------------------------------------------------------------------------

export interface AccountProfileResponse {
  user: {
    id: string;
    name: string;
    email: string | null;
    isSyntheticEmail: boolean;
    emailVerified: boolean;
    twoFactorEnabled: boolean;
    role: string;
  };
  methods: Array<{
    id: string;
    providerId: string;
    accountId: string;
    label: string;
    canUnlink: boolean;
    createdAt: string;
  }>;
  sessions: Array<{
    id: string;
    isCurrent: boolean;
    ipAddress: string | null;
    userAgent: string | null;
    createdAt: string;
    expiresAt: string;
  }>;
  authorizedSites: Array<{
    siteId: string;
    clientId: string;
    displayName: string;
    domain: string | null;
    tenantName: string | null;
    grantedAt: string;
  }>;
  memberships: Array<{
    id: string;
    tenantId: string;
    tenantName: string;
    tenantSlug: string;
    status: string;
    joinedAt: string | null;
  }>;
  deletionRequest: {
    id: string;
    status: string;
    reason: string | null;
    requestedAt: string;
    scheduledDeleteAt: string;
  } | null;
  pendingEmailChange: {
    id: string;
    currentEmail: string;
    newEmail: string;
    status: string;
    requiresMergeConfirmation: boolean;
    expiresAt: string;
    createdAt: string;
  } | null;
  passkey: {
    enabled: boolean;
    stageHint: string;
  };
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

async function accountFetch<T>(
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
    const msg = normalizeMessage(payload, response.status, `请求失败（HTTP ${response.status}）`);
    throw new AccountApiError(response.status, code, msg, payload);
  }
  return payload as T;
}

export const accountApi = {
  getProfile: () => accountFetch<AccountProfileResponse>("/platform/account/profile"),
  updateProfile: (name: string) =>
    accountFetch<{ updated: boolean; user: { id: string; name: string } }>("/platform/account/profile", {
      method: "PATCH",
      body: { name },
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    accountFetch<{ changed: boolean; revokedOtherSessions: number; outboxEventsEnqueued: number }>(
      "/platform/account/change-password",
      { method: "POST", body: { currentPassword, newPassword } },
    ),
  requestEmailChange: (newEmail: string) =>
    accountFetch<{ status: string; requestId: string; expiresAt: string }>(
      "/platform/account/email/request-change",
      { method: "POST", body: { newEmail } },
    ),
  confirmEmailChange: (token: string) =>
    accountFetch<{ changed: boolean; email: string }>("/platform/account/email/confirm-change", {
      method: "POST",
      body: { token },
    }),
  confirmEmailMerge: (token: string, confirmMerge: boolean) =>
    accountFetch<{ merged: boolean; email: string }>("/platform/account/email/confirm-merge", {
      method: "POST",
      body: { token, confirmMerge },
    }),
  unlinkMethod: (accountId: string) =>
    accountFetch<{ unlinked: boolean; remainingMethods: number }>("/platform/account/methods/unlink", {
      method: "POST",
      body: { accountId },
    }),
  revokeSession: (sessionId: string) =>
    accountFetch<{ revoked: boolean }>(`/platform/account/sessions/${encodeURIComponent(sessionId)}/revoke`, {
      method: "POST",
      body: {},
    }),
  revokeGrant: (siteId: string) =>
    accountFetch<{ revoked: boolean }>(`/platform/account/grants/${encodeURIComponent(siteId)}/revoke`, {
      method: "POST",
      body: {},
    }),
  requestDeletion: (reason?: string) =>
    accountFetch<{ status: string; scheduledDeleteAt: string; coolingOffDays: number }>(
      "/platform/account/deletion/request",
      { method: "POST", body: { reason } },
    ),
  cancelDeletion: () =>
    accountFetch<{ status: string; cancelledAt: string }>("/platform/account/deletion/cancel", {
      method: "POST",
      body: {},
    }),
  setup2fa: (totpCode?: string) =>
    accountFetch<{ secret: string; otpauthUri: string; backupCodes: string[] }>(
      "/platform/account/2fa/setup",
      { method: "POST", body: totpCode ? { totpCode } : {} },
    ),
  verify2fa: (code: string) =>
    accountFetch<{ twoFactorEnabled: boolean }>("/platform/account/2fa/verify", {
      method: "POST",
      body: { code },
    }),
  disable2fa: (code: string) =>
    accountFetch<{ twoFactorEnabled: boolean }>("/platform/account/2fa/disable", {
      method: "POST",
      body: { code },
    }),
};

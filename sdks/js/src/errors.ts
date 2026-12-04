/**
 * @band-auth/js — 统一错误码定义与规范化错误类。
 * 兼容旧版 `IdpError` / `parseIdpError` 导出，并新增 `BandAuthError` / `BandAuthErrorCode`。
 */

/**
 * 平台及客户端标准错误码常量集合。
 * 同时覆盖平台治理层（大小写风格）与 Better Auth 插件层常见错误码。
 */
export const BandAuthErrorCode = {
  // 平台核心治理与用户池隔离
  POOL_MISMATCH: "POOL_MISMATCH",
  SIGNUP_DISABLED: "SIGNUP_DISABLED",
  CAPABILITY_DISABLED: "CAPABILITY_DISABLED",
  RATE_LIMITED: "RATE_LIMITED",
  invalid_origin: "invalid_origin",
  last_login_method_cannot_unlink: "last_login_method_cannot_unlink",
  step_up_required: "step_up_required",
  widget_token_expired: "widget_token_expired",

  // 通用与策略错误码
  invalid_request: "invalid_request",
  unauthorized: "unauthorized",
  forbidden: "forbidden",
  not_found: "not_found",
  conflict: "conflict",
  rate_limited: "rate_limited",
  invalid_redirect_uri: "invalid_redirect_uri",
  client_management_forbidden: "client_management_forbidden",
  tenant_mismatch: "tenant_mismatch",
  pool_mismatch: "pool_mismatch",
  site_mismatch: "site_mismatch",
  signup_disabled: "signup_disabled",
  tenant_self_signup_disabled: "tenant_self_signup_disabled",
  reserved_email_domain: "reserved_email_domain",
  email_domain_not_allowed: "email_domain_not_allowed",
  identity_tombstoned: "identity_tombstoned",
  account_deleting: "account_deleting",
  tenant_blocked: "tenant_blocked",
  email_conflict_requires_confirmation: "email_conflict_requires_confirmation",
  login_method_disabled: "login_method_disabled",
  wechat_unionid_missing: "wechat_unionid_missing",
  account_claim_required: "account_claim_required",
  captcha_failed: "captcha_failed",
  password_compromised: "password_compromised",
  anonymous_platform_only: "anonymous_platform_only",
  sms_cooldown: "sms_cooldown",
  sms_daily_limit: "sms_daily_limit",
  two_factor_required: "two_factor_required",
  internal_error: "internal_error",

  // 客户端本地校验错误码
  missing_redirect_url: "missing_redirect_url",
  webauthn_unsupported: "webauthn_unsupported",
  passkey_options_invalid: "passkey_options_invalid",
  passkey_cancelled: "passkey_cancelled",
  passkey_empty: "passkey_empty",
} as const;

/** 已知错误码字面量联合类型（保留任意字符串扩展兼容）。 */
export type BandAuthErrorCode =
  | (typeof BandAuthErrorCode)[keyof typeof BandAuthErrorCode]
  | (string & {});

export interface IdpApiErrorPayload {
  code?: string;
  error?: string;
  message?: string;
  errorDescription?: string;
  error_description?: string;
  requestId?: string;
}

export type BandAuthApiErrorPayload = IdpApiErrorPayload;

/**
 * 统一规范化错误实例：自动提取 `{ code, error, message, errorDescription, requestId }`。
 */
export class IdpError extends Error {
  readonly status: number;
  readonly code: BandAuthErrorCode;
  readonly error: string;
  readonly errorDescription?: string;
  readonly requestId?: string;
  readonly payload: Record<string, unknown> | null;

  constructor(params: {
    status: number;
    code: string;
    error: string;
    message: string;
    errorDescription?: string;
    requestId?: string;
    payload?: Record<string, unknown> | null;
  }) {
    super(params.message);
    this.name = "IdpError";
    this.status = params.status;
    this.code = params.code;
    this.error = params.error;
    this.errorDescription = params.errorDescription;
    this.requestId = params.requestId;
    this.payload = params.payload ?? null;
  }
}

/** 推荐使用的错误类别名（与 `IdpError` 指向同一个类，支持 `instanceof` 检查）。 */
export const BandAuthError = IdpError;
export type BandAuthError = IdpError;

/** 判断未知错误是否为 `BandAuthError` / `IdpError` 实例。 */
export function isBandAuthError(err: unknown): err is BandAuthError {
  return err instanceof IdpError;
}

/**
 * 统一解析后端标准错误体 `{ code, error, message, errorDescription }`。
 */
export function parseIdpError(status: number, payload: unknown): IdpError {
  const obj =
    payload && typeof payload === "object" && !Array.isArray(payload)
      ? (payload as IdpApiErrorPayload & Record<string, unknown>)
      : null;

  const rawCode = typeof obj?.code === "string" && obj.code.trim() ? obj.code.trim() : undefined;
  const rawError = typeof obj?.error === "string" && obj.error.trim() ? obj.error.trim() : undefined;
  const rawDesc =
    typeof obj?.errorDescription === "string" && obj.errorDescription.trim()
      ? obj.errorDescription.trim()
      : typeof obj?.error_description === "string" && obj.error_description.trim()
        ? obj.error_description.trim()
        : undefined;
  const rawMessage =
    typeof obj?.message === "string" && obj.message.trim() ? obj.message.trim() : undefined;
  const requestId =
    typeof obj?.requestId === "string" && obj.requestId.trim() ? obj.requestId.trim() : undefined;

  const code = rawCode ?? rawError ?? `http_${status}`;
  const error = rawError ?? rawCode ?? `http_${status}`;
  const message = rawDesc ?? rawMessage ?? rawError ?? rawCode ?? `Request failed (HTTP ${status})`;

  return new IdpError({
    status,
    code,
    error,
    message,
    errorDescription: rawDesc,
    requestId,
    payload: obj,
  });
}

/** `parseIdpError` 的推荐别名 */
export const parseBandAuthError = parseIdpError;

import { BandAuthErrorCode, isBandAuthError, parseBandAuthError } from "../errors.js";

export type AuthErrorCategory =
  | "network"
  | "rate_limited"
  | "server"
  | "oauth_state_expired"
  | "oauth_denied"
  | "popup_blocked"
  | "invalid_credentials"
  | "verification_required"
  | "email_unverified"
  | "account_disabled"
  | "signup_forbidden"
  | "session_expired"
  | "unknown";

export type AuthErrorCode = string & {};

export interface AuthFlowErrorInit {
  message: string;
  code?: string;
  category?: AuthErrorCategory;
  retryable?: boolean;
  status?: number;
  requestId?: string;
  i18nKey?: string;
  cause?: unknown;
}

export class AuthFlowError extends Error {
  readonly code: AuthErrorCode;
  readonly category: AuthErrorCategory;
  readonly retryable: boolean;
  readonly status?: number;
  readonly requestId?: string;
  readonly i18nKey: string;

  constructor(init: AuthFlowErrorInit) {
    super(init.message, init.cause === undefined ? undefined : { cause: init.cause });
    this.name = "AuthFlowError";
    this.code = init.code ?? "unknown";
    this.category = init.category ?? "unknown";
    this.retryable = init.retryable ?? false;
    this.status = init.status;
    this.requestId = init.requestId;
    this.i18nKey = init.i18nKey ?? `errors.${this.category}`;
  }
}

export interface NormalizedAuthError {
  name: string;
  message: string;
  code: string;
  category: AuthErrorCategory;
  retryable: boolean;
  status?: number;
  requestId?: string;
  i18nKey: string;
}

export interface NormalizeAuthErrorOptions {
  status?: number;
  code?: string;
  message?: string;
  requestId?: string;
  fallbackTag?: string;
}

const CODE_CATEGORY: Record<string, { category: AuthErrorCategory; retryable: boolean }> = {
  invalid_state: { category: "oauth_state_expired", retryable: true },
  state_mismatch: { category: "oauth_state_expired", retryable: true },
  state_expired: { category: "oauth_state_expired", retryable: true },
  oauth_state_expired: { category: "oauth_state_expired", retryable: true },
  access_denied: { category: "oauth_denied", retryable: false },
  oauth_denied: { category: "oauth_denied", retryable: false },
  popup_blocked: { category: "popup_blocked", retryable: false },
  popup_closed: { category: "popup_blocked", retryable: false },
  invalid_credentials: { category: "invalid_credentials", retryable: false },
  invalid_password: { category: "invalid_credentials", retryable: false },
  invalid_email: { category: "invalid_credentials", retryable: false },
  user_not_found: { category: "invalid_credentials", retryable: false },
  captcha_failed: { category: "verification_required", retryable: true },
  two_factor_required: { category: "verification_required", retryable: false },
  invalid_code: { category: "verification_required", retryable: false },
  email_not_verified: { category: "email_unverified", retryable: false },
  email_unverified: { category: "email_unverified", retryable: false },
  account_disabled: { category: "account_disabled", retryable: false },
  banned: { category: "account_disabled", retryable: false },
  tenant_blocked: { category: "account_disabled", retryable: false },
  signup_disabled: { category: "signup_forbidden", retryable: false },
  signup_forbidden: { category: "signup_forbidden", retryable: false },
  tenant_self_signup_disabled: { category: "signup_forbidden", retryable: false },
  email_domain_not_allowed: { category: "signup_forbidden", retryable: false },
  reserved_email_domain: { category: "signup_forbidden", retryable: false },
  email_conflict_requires_confirmation: { category: "signup_forbidden", retryable: false },
  invalid_redirect_uri: { category: "unknown", retryable: false },
  tenant_mismatch: { category: "unknown", retryable: false },
  pool_mismatch: { category: "unknown", retryable: false },
  POOL_MISMATCH: { category: "unknown", retryable: false },
  session_expired: { category: "session_expired", retryable: true },
  unauthorized: { category: "session_expired", retryable: true },
  rate_limited: { category: "rate_limited", retryable: true },
  RATE_LIMITED: { category: "rate_limited", retryable: true },
  sms_cooldown: { category: "rate_limited", retryable: true },
  sms_daily_limit: { category: "rate_limited", retryable: true },
  internal_error: { category: "server", retryable: true },
};

function extractStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" && Number.isFinite(status) ? status : undefined;
}

function extractCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && code.trim()) return code.trim();
  const errorField = (error as { error?: unknown }).error;
  return typeof errorField === "string" && errorField.trim() ? errorField.trim() : undefined;
}

function extractRequestId(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const id = (error as { requestId?: unknown }).requestId;
  return typeof id === "string" && id.trim() ? id.trim() : undefined;
}

function extractMessage(error: unknown): string | undefined {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error === "object") {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message.trim()) return message.trim();
  }
  return undefined;
}

function classify(status: number | undefined, code: string | undefined, message: string): { category: AuthErrorCategory; retryable: boolean } {
  if (code && CODE_CATEGORY[code]) return CODE_CATEGORY[code]!;
  if (code === "session_expired") return { category: "session_expired", retryable: true };
  if (status === 429) return { category: "rate_limited", retryable: true };
  if (status !== undefined && status >= 500) return { category: "server", retryable: true };
  if (status === 401) {
    if (/email.*verif|验证/i.test(message)) return { category: "email_unverified", retryable: false };
    return { category: "invalid_credentials", retryable: false };
  }
  if (status === 403) return { category: "signup_forbidden", retryable: false };
  if (/popup/i.test(code ?? "") || /popup|弹窗/i.test(message)) return { category: "popup_blocked", retryable: false };
  return { category: "unknown", retryable: false };
}

export function toAuthFlowError(error: unknown, options: NormalizeAuthErrorOptions = {}): AuthFlowError {
  if (error instanceof AuthFlowError) return error;
  const status = options.status ?? extractStatus(error);
  const rawCode = options.code ?? extractCode(error);
  const code = rawCode ?? (status !== undefined ? `http_${status}` : undefined);
  const message = options.message ?? extractMessage(error) ?? (options.fallbackTag ? `${options.fallbackTag} failed` : "Authentication request failed");
  const classified = classify(status, rawCode, message);
  return new AuthFlowError({
    message,
    code,
    category: classified.category,
    retryable: classified.retryable,
    status,
    requestId: options.requestId ?? extractRequestId(error),
    cause: error,
  });
}

/** 将任意异常归一化为可展示、可判断重试与降级的错误对象；绝不吞掉原始错误。 */
export function normalizeAuthError(error: unknown, options: NormalizeAuthErrorOptions = {}): NormalizedAuthError {
  if (
    error &&
    typeof error === "object" &&
    (error as { name?: unknown }).name === "TypeError" &&
    /fetch|network|failed|load/i.test(String((error as { message?: unknown }).message ?? "fetch"))
  ) {
    const flow = new AuthFlowError({
      message: extractMessage(error) ?? "Network request failed",
      code: "network_error",
      category: "network",
      retryable: true,
      cause: error,
    });
    return toNormalized(flow);
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return toNormalized(new AuthFlowError({
      message: error.message || "Request aborted",
      code: "aborted",
      category: "unknown",
      retryable: true,
      cause: error,
    }));
  }
  return toNormalized(toAuthFlowError(error, options));
}

function toNormalized(error: AuthFlowError): NormalizedAuthError {
  return {
    name: error.name,
    message: error.message,
    code: error.code,
    category: error.category,
    retryable: error.retryable,
    status: error.status,
    requestId: error.requestId,
    i18nKey: error.i18nKey,
  };
}

export function createAuthFlowErrorFromResponse(status: number, payload: unknown, fallbackTag: string): AuthFlowError {
  const parsed = isBandAuthError(payload)
    ? payload
    : parseBandAuthError(status, payload);
  const obj = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : null;
  const message =
    (typeof obj?.message === "string" && obj.message.trim()) ||
    (typeof obj?.errorDescription === "string" && obj.errorDescription.trim()) ||
    parsed.message ||
    `${fallbackTag} (${status})`;
  const flow = toAuthFlowError(parsed, { status, code: parsed.code, message, requestId: parsed.requestId });
  if (status === 401 && parsed.code === BandAuthErrorCode.unauthorized) {
    return new AuthFlowError({
      message: flow.message,
      code: flow.code,
      category: "session_expired",
      retryable: true,
      status,
      requestId: flow.requestId,
      cause: flow,
    });
  }
  return flow;
}

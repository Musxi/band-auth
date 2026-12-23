import { LOGIN_METHODS } from "./types.js";
import { IdpError } from "./errors.js";
import { performPasskeyAuthentication } from "./passkey.js";
import { createPhoneApi } from "./phone.js";
import type { HttpTransport } from "./transport.js";
import type {
  AuthSessionResult,
  BrandingResponse,
  ContinueOAuthResult,
  IdpClient,
  PasskeyCredentialsAdapter,
  PublicLoginMethodsResponse,
  RequestPasswordResetInput,
  ResetPasswordInput,
  SendEmailOtpInput,
  SendMagicLinkInput,
  SessionUser,
  SignInWithEmailInput,
  SignInWithOneTapInput,
  SignInWithUsernameInput,
  SignUpWithEmailInput,
  SocialSignInInput,
  VerifyEmailInput,
  VerifyEmailOtpInput,
} from "./types.js";

function normalizeOAuthQueryInput(
  input: string | URLSearchParams | { oauthQuery: string; selected?: boolean },
): { oauthQuery: string; selected: boolean } {
  if (typeof input === "string") {
    return { oauthQuery: input.replace(/^\?/, ""), selected: true };
  }
  if (input instanceof URLSearchParams) {
    return { oauthQuery: input.toString(), selected: true };
  }
  return {
    oauthQuery: (input.oauthQuery ?? "").replace(/^\?/, ""),
    selected: input.selected ?? true,
  };
}

export type ExperienceApi = Pick<
  IdpClient,
  | "getBranding"
  | "invalidateLoginMethods"
  | "getLoginMethods"
  | "signInWithEmail"
  | "signInWithUsername"
  | "signUpWithEmail"
  | "sendEmailOtp"
  | "verifyEmailOtp"
  | "sendMagicLink"
  | "sendPhoneOtp"
  | "verifyPhoneOtp"
  | "requestPasswordReset"
  | "resetPassword"
  | "verifyEmail"
  | "resendVerificationEmail"
  | "getSocialSignInUrl"
  | "signInSocial"
  | "signInWithOneTap"
  | "signInWithPasskey"
  | "verifyTotp"
  | "verifyBackupCode"
  | "continueOAuthAuthorization"
>;

export function createExperienceApi(
  transport: HttpTransport,
  credentialsContainer?: PasskeyCredentialsAdapter,
): ExperienceApi {
  // Each instance is bound to one transport (issuer including tenant path).
  const pending = new Map<string, { promise: Promise<PublicLoginMethodsResponse>; cancel: () => void }>();
  let recent: { key: string; expires: number; data: PublicLoginMethodsResponse } | undefined;
  const phoneApi = createPhoneApi(transport);

  const resolveClientId = (override?: string): string | undefined => {
    const trimmed = (override ?? transport.clientId)?.trim();
    return trimmed || undefined;
  };

  const signInSocial: ExperienceApi["signInSocial"] = (input: SocialSignInInput) =>
    transport.request<{ url?: string; redirect?: boolean; token?: string; user?: SessionUser }>(
      "POST",
      "/sign-in/social",
      {
        body: {
          provider: input.provider.trim(),
          callbackURL: input.callbackURL,
          ...(input.oauthQuery ? { oauth_query: input.oauthQuery } : {}),
          ...(input.errorCallbackURL ? { errorCallbackURL: input.errorCallbackURL } : {}),
          ...(input.scopes?.length ? { scopes: input.scopes } : {}),
          ...(input.disableRedirect !== undefined ? { disableRedirect: input.disableRedirect } : {}),
        },
      },
    );

  return {
    getBranding(clientId?: string) {
      const cid = resolveClientId(clientId);
      return withPolicyDeadline((signal) => transport.request<BrandingResponse>("GET", "/platform/branding", {
        query: cid ? { client_id: cid } : undefined, signal,
      }), "BRANDING_TIMEOUT");
    },

    invalidateLoginMethods() {
      recent = undefined;
      for (const entry of pending.values()) entry.cancel();
      pending.clear();
    },

    getLoginMethods(clientId?: string, options?: { force?: boolean }) {
      const key = resolveClientId(clientId) ?? "";
      if (options?.force && recent?.key === key) recent = undefined;
      if (recent?.key === key && recent.expires > Date.now()) {
        return Promise.resolve(structuredClone(recent.data));
      }
      const existing = pending.get(key);
      if (existing) return existing.promise;
      const controller = new AbortController();
      const cancel = () => controller.abort();
      const promise = withPolicyDeadline((signal) =>
        transport.request<PublicLoginMethodsResponse>("GET", "/platform/login-methods", {
          query: key ? { client_id: key } : undefined, signal,
        }), "LOGIN_METHODS_TIMEOUT", controller).then((data) => {
        if (controller.signal.aborted) throw controller.signal.reason;
        if (!isValidLoginPolicy(data, key) || (!key && data.clientId)) throw new Error("INVALID_LOGIN_METHODS");
        if (transport.kind === "session") {
          recent = { key, expires: Date.now() + 5000, data: structuredClone(data) };
        }
        return data;
      }).finally(() => {
        if (pending.get(key)?.promise === promise) pending.delete(key);
      });
      pending.set(key, { promise, cancel });
      return promise;
    },

    signInWithEmail(input: SignInWithEmailInput) {
      return transport.request<AuthSessionResult>("POST", "/sign-in/email", {
        body: {
          email: input.email.trim(),
          password: input.password,
          ...(input.rememberMe !== undefined ? { rememberMe: input.rememberMe } : {}),
          ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
        },
        headers: input.captchaToken ? { "x-captcha-response": input.captchaToken } : undefined,
      });
    },

    signInWithUsername(input: SignInWithUsernameInput) {
      return transport.request<AuthSessionResult>("POST", "/sign-in/username", {
        body: {
          username: input.username.trim(),
          password: input.password,
          ...(input.rememberMe !== undefined ? { rememberMe: input.rememberMe } : {}),
        },
        headers: input.captchaToken ? { "x-captcha-response": input.captchaToken } : undefined,
      });
    },

    signUpWithEmail(input: SignUpWithEmailInput) {
      const cid = resolveClientId(input.clientId);
      return transport.request<AuthSessionResult>("POST", "/sign-up/email", {
        query: cid ? { client_id: cid } : undefined,
        body: {
          email: input.email.trim(),
          password: input.password,
          name: input.name.trim(),
          ...(cid ? { clientId: cid } : {}),
          ...(input.tenantSlug ? { tenantSlug: input.tenantSlug } : {}),
          ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
          ...(input.locale ? { locale: input.locale } : {}),
        },
        headers: input.captchaToken ? { "x-captcha-response": input.captchaToken } : undefined,
      });
    },

    sendEmailOtp(input: SendEmailOtpInput) {
      return transport.request<{ success?: boolean; status?: boolean }>(
        "POST",
        "/email-otp/send-verification-otp",
        {
          body: {
            email: input.email.trim(),
            type: input.type ?? "sign-in",
          },
        },
      );
    },

    verifyEmailOtp(input: VerifyEmailOtpInput) {
      const endpoint =
        input.type === "email-verification" ? "/email-otp/verify-email" : "/sign-in/email-otp";
      return transport.request<AuthSessionResult>("POST", endpoint, {
        body: {
          email: input.email.trim(),
          otp: input.otp.trim(),
        },
      });
    },

    sendMagicLink(input: SendMagicLinkInput) {
      return transport.request<{ status?: boolean }>("POST", "/sign-in/magic-link", {
        body: {
          email: input.email.trim(),
          ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
          ...(input.name ? { name: input.name } : {}),
        },
      });
    },

    ...phoneApi,

    requestPasswordReset(input: RequestPasswordResetInput) {
      return transport.request<{ status?: boolean }>("POST", "/request-password-reset", {
        body: {
          email: input.email.trim(),
          ...(input.redirectTo ? { redirectTo: input.redirectTo } : {}),
        },
        headers: input.captchaToken ? { "x-captcha-response": input.captchaToken } : undefined,
      });
    },

    resetPassword(input: ResetPasswordInput) {
      return transport.request<{ status?: boolean }>("POST", "/reset-password", {
        body: {
          newPassword: input.newPassword,
          token: input.token,
        },
      });
    },

    verifyEmail(input: VerifyEmailInput | string) {
      const params = typeof input === "string" ? { token: input } : input;
      return transport.request<{ status?: boolean; user?: SessionUser | null }>(
        "GET",
        "/verify-email",
        {
          query: {
            token: params.token,
            ...(params.callbackURL ? { callbackURL: params.callbackURL } : {}),
          },
        },
      );
    },

    resendVerificationEmail(input: { email: string; callbackURL?: string }) {
      return transport.request<{ status?: boolean }>("POST", "/send-verification-email", {
        body: {
          email: input.email.trim(),
          ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
        },
      });
    },

    signInSocial,

    async getSocialSignInUrl(input) {
      const res = await signInSocial({ ...input, disableRedirect: true });
      if (!res.url) {
        throw new IdpError({
          status: 500,
          code: "missing_redirect_url",
          error: "missing_redirect_url",
          message: "社交登录接口未返回跳转地址",
        });
      }
      return res.url;
    },

    signInWithOneTap(input: SignInWithOneTapInput) {
      return transport.request<AuthSessionResult>("POST", "/one-tap/callback", {
        body: {
          idToken: input.idToken,
          ...(input.callbackURL ? { callbackURL: input.callbackURL } : {}),
        },
      });
    },

    signInWithPasskey(input?: { autoFill?: boolean; signal?: AbortSignal }) {
      return performPasskeyAuthentication(transport, credentialsContainer, input);
    },

    verifyTotp(input: { code: string; trustDevice?: boolean }) {
      return transport.request<AuthSessionResult>("POST", "/two-factor/verify-totp", {
        body: {
          code: input.code.trim(),
          ...(input.trustDevice !== undefined ? { trustDevice: input.trustDevice } : {}),
        },
      });
    },

    verifyBackupCode(input: { code: string; disableSession?: boolean; trustDevice?: boolean }) {
      return transport.request<AuthSessionResult>("POST", "/two-factor/verify-backup-code", {
        body: {
          code: input.code.trim(),
          ...(input.disableSession !== undefined ? { disableSession: input.disableSession } : {}),
          ...(input.trustDevice !== undefined ? { trustDevice: input.trustDevice } : {}),
        },
      });
    },

    continueOAuthAuthorization(oauthQuery) {
      const normalized = normalizeOAuthQueryInput(oauthQuery);
      return transport.request<ContinueOAuthResult>("POST", "/oauth2/continue", {
        body: {
          selected: normalized.selected,
          oauth_query: normalized.oauthQuery,
        },
      });
    },
  };
}

export async function withPolicyDeadline<T>(
  read: (signal: AbortSignal) => Promise<T>,
  error: string,
  controller = new AbortController(),
): Promise<T> {
  const { signal } = controller;
  const deadline = new Promise<never>((_, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
  });
  const timer = setTimeout(() => controller.abort(new Error(error)), 5000);
  try {
    return await Promise.race([read(signal), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export function isValidLoginPolicy(
  data: PublicLoginMethodsResponse | null | undefined,
  clientId?: string,
): data is PublicLoginMethodsResponse {
  if (!data || data.clientMatched === false || (clientId && data.clientId !== clientId)) return false;
  const { effectiveMethods: methods, socialProviders: providers, turnstile } = data;
  if (!Array.isArray(methods) || !Array.isArray(providers) ||
      !methods.every((m) => typeof m === "string" && m.trim()) ||
      typeof turnstile?.enabled !== "boolean") return false;
  const key = turnstile.siteKey ?? data.turnstileSiteKey;
  if (turnstile.enabled && (typeof key !== "string" || !key.trim() ||
      (data.turnstileSiteKey != null && key !== data.turnstileSiteKey))) return false;
  if (!providers.every((p) => typeof p?.enabled === "boolean" &&
      (!p.enabled || (p.configured === true && !!p.id && Object.hasOwn(LOGIN_METHODS, p.methodKey) &&
        LOGIN_METHODS[p.methodKey] === p.id && methods.includes(p.methodKey))))) return false;
  return methods.some((m) => {
    if (!Object.hasOwn(LOGIN_METHODS, m)) return false;
    if (m === "wechat_qr") return data.wechat?.configured === true && data.wechat.enabled === true;
    return !LOGIN_METHODS[m] || providers.some((p) => p.enabled && p.methodKey === m);
  });
}

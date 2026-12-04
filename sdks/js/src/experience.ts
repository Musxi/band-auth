import type { HttpTransport } from "./http.js";
import { performPasskeyAuthentication } from "./passkey.js";
import {
  IdpError,
  type AuthSessionResult,
  type BrandingResponse,
  type ContinueOAuthResult,
  type IdpClient,
  type PasskeyCredentialsAdapter,
  type PublicLoginMethodsResponse,
  type RequestPasswordResetInput,
  type ResetPasswordInput,
  type SendEmailOtpInput,
  type SendMagicLinkInput,
  type SessionUser,
  type SignInWithEmailInput,
  type SignInWithUsernameInput,
  type SignUpWithEmailInput,
  type SocialSignInInput,
  type VerifyEmailInput,
  type VerifyEmailOtpInput,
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
  | "signInWithPasskey"
  | "verifyTotp"
  | "verifyBackupCode"
  | "continueOAuthAuthorization"
>;

export function createExperienceApi(
  transport: HttpTransport,
  credentialsContainer?: PasskeyCredentialsAdapter,
): ExperienceApi {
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
          ...(input.errorCallbackURL ? { errorCallbackURL: input.errorCallbackURL } : {}),
          ...(input.scopes?.length ? { scopes: input.scopes } : {}),
          ...(input.disableRedirect !== undefined ? { disableRedirect: input.disableRedirect } : {}),
        },
      },
    );

  return {
    getBranding(clientId?: string) {
      const cid = resolveClientId(clientId);
      return transport.request<BrandingResponse>("GET", "/platform/branding", {
        query: cid ? { client_id: cid } : undefined,
      });
    },

    getLoginMethods(clientId?: string) {
      const cid = resolveClientId(clientId);
      return transport.request<PublicLoginMethodsResponse>("GET", "/platform/login-methods", {
        query: cid ? { client_id: cid } : undefined,
      });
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

    sendPhoneOtp(input: { phoneNumber: string }) {
      return transport.request<{ status?: boolean; message?: string }>(
        "POST",
        "/phone-number/send-otp",
        {
          body: { phoneNumber: input.phoneNumber.trim() },
        },
      );
    },

    verifyPhoneOtp(input: { phoneNumber: string; code: string }) {
      return transport.request<AuthSessionResult>("POST", "/phone-number/verify", {
        body: {
          phoneNumber: input.phoneNumber.trim(),
          code: input.code.trim(),
        },
      });
    },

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

    signInWithPasskey(input?: { autoFill?: boolean }) {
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

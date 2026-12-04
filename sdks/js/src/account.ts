import { performPasskeyRegistration } from "./passkey.js";
import type { HttpTransport } from "./transport.js";
import type {
  AccountAuthorizedSite,
  AccountProfileResponse,
  AuthSessionResult,
  ChangePasswordInput,
  ConfirmEmailChangeInput,
  ConfirmEmailMergeInput,
  DisableTwoFactorInput,
  EnableTwoFactorInput,
  GenerateBackupCodesInput,
  IdpClient,
  PasskeyCredentialsAdapter,
  RegisterPasskeyInput,
  RequestAccountDeletionInput,
  RequestEmailChangeInput,
  SessionPayload,
  SessionRecord,
  SocialSignInInput,
  UnlinkAccountInput,
  UpdateProfileInput,
  UserPasskeyItem,
} from "./types.js";

export type AccountApi = Pick<
  IdpClient,
  | "getSession"
  | "signOut"
  | "getAccountProfile"
  | "updateProfile"
  | "changePassword"
  | "requestEmailChange"
  | "confirmEmailChange"
  | "confirmEmailMerge"
  | "listAuthorizedSites"
  | "revokeAuthorizedSite"
  | "requestAccountDeletion"
  | "cancelAccountDeletion"
  | "listSessions"
  | "revokeSession"
  | "revokeOtherSessions"
  | "listDeviceSessions"
  | "setActiveSession"
  | "revokeDeviceSession"
  | "signInAnonymous"
  | "getLastLoginMethod"
  | "linkSocial"
  | "unlinkAccount"
  | "listPasskeys"
  | "registerPasskey"
  | "deletePasskey"
  | "enableTwoFactor"
  | "disableTwoFactor"
  | "generateBackupCodes"
  | "setupAccountTwoFactor"
  | "verifyAccountTwoFactor"
>;

function extractLastLoginMethodCookie(cookiePrefix?: string): string | null {
  if (typeof document === "undefined" || typeof document.cookie !== "string") {
    return null;
  }
  const normalizedPrefix = cookiePrefix?.trim().replace(/\.+$/, "");
  const suffix = ".last_used_login_method";
  const cookies = document.cookie.split(";");
  for (const item of cookies) {
    const idx = item.indexOf("=");
    if (idx === -1) continue;
    const key = item.slice(0, idx).trim();
    const matched = normalizedPrefix
      ? key === `${normalizedPrefix}${suffix}` ||
        key === `__Secure-${normalizedPrefix}${suffix}` ||
        key === `__Host-${normalizedPrefix}${suffix}`
      : key === "last_used_login_method" || key.endsWith(suffix);
    if (matched) {
      const value = item.slice(idx + 1).trim();
      if (!value) return null;
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}

export function createAccountApi(
  transport: HttpTransport,
  credentialsContainer?: PasskeyCredentialsAdapter,
  cookiePrefix?: string,
): AccountApi {
  const getAccountProfile = () =>
    transport.request<AccountProfileResponse>("GET", "/platform/account/profile");

  return {
    async getSession() {
      const payload = await transport.request<SessionPayload | null>("GET", "/get-session", {
        allowUnauthorizedAsNull: true,
      });
      if (!payload || !payload.user?.id) return null;
      return payload;
    },

    signOut() {
      return transport.request<{ success?: boolean }>("POST", "/sign-out", {
        body: {},
      });
    },

    getAccountProfile,

    updateProfile(input: UpdateProfileInput) {
      return transport.request<{ updated: boolean; user: { id: string; name: string } }>(
        "PATCH",
        "/platform/account/profile",
        {
          body: { name: input.name.trim() },
        },
      );
    },

    changePassword(input: ChangePasswordInput) {
      return transport.request<{
        changed?: boolean;
        revokedOtherSessions?: number;
        outboxEventsEnqueued?: number;
      }>("POST", "/platform/account/change-password", {
        body: {
          currentPassword: input.currentPassword,
          newPassword: input.newPassword,
          ...(input.revokeOtherSessions !== undefined
            ? { revokeOtherSessions: input.revokeOtherSessions }
            : {}),
        },
      });
    },

    requestEmailChange(input: RequestEmailChangeInput) {
      return transport.request<{ status: string; requestId: string; expiresAt: string }>(
        "POST",
        "/platform/account/email/request-change",
        {
          body: { newEmail: input.newEmail.trim() },
        },
      );
    },

    confirmEmailChange(input: ConfirmEmailChangeInput | string) {
      const token = typeof input === "string" ? input : input.token;
      return transport.request<{ changed: boolean; email: string; emailVerified?: boolean }>(
        "POST",
        "/platform/account/email/confirm-change",
        {
          body: { token: token.trim() },
        },
      );
    },

    confirmEmailMerge(input: ConfirmEmailMergeInput) {
      const trimmedToken = (input.token ?? "").trim();
      return transport.request<{ merged: boolean; email: string }>(
        "POST",
        "/platform/account/email/confirm-merge",
        {
          body: {
            ...(trimmedToken ? { token: trimmedToken } : {}),
            confirmMerge: input.confirmMerge,
          },
        },
      );
    },

    async listAuthorizedSites(): Promise<AccountAuthorizedSite[]> {
      const profile = await getAccountProfile();
      return Array.isArray(profile?.authorizedSites) ? profile.authorizedSites : [];
    },

    revokeAuthorizedSite(siteId: string | { siteId: string }) {
      const id = typeof siteId === "string" ? siteId : siteId.siteId;
      return transport.request<{
        revoked: boolean;
        siteId?: string;
        clientId?: string;
        outboxEventsEnqueued?: number;
      }>("POST", `/platform/account/grants/${encodeURIComponent(id)}/revoke`, {
        body: {},
      });
    },

    requestAccountDeletion(input: RequestAccountDeletionInput = {}) {
      return transport.request<{
        status: string;
        requestId?: string;
        requestedAt?: string;
        scheduledDeleteAt: string;
        coolingOffDays?: number;
      }>("POST", "/platform/account/deletion/request", {
        body: {
          ...(input.reason !== undefined ? { reason: input.reason } : {}),
          ...(input.password !== undefined ? { password: input.password } : {}),
          ...(input.totpCode !== undefined ? { totpCode: input.totpCode.trim() } : {}),
        },
      });
    },

    cancelAccountDeletion() {
      return transport.request<{ status: string; cancelledAt: string }>(
        "POST",
        "/platform/account/deletion/cancel",
        { body: {} },
      );
    },

    async listSessions() {
      const res = await transport.request<SessionRecord[] | { sessions?: SessionRecord[] }>(
        "GET",
        "/list-sessions",
      );
      if (Array.isArray(res)) return res;
      if (res && Array.isArray(res.sessions)) return res.sessions;
      return [];
    },

    revokeSession(input: { token?: string; sessionId?: string } | string) {
      if (typeof input === "string") {
        return transport.request<{ status?: boolean; revoked?: boolean }>(
          "POST",
          "/revoke-session",
          { body: { token: input } },
        );
      }
      if (input.sessionId && !input.token) {
        return transport.request<{ status?: boolean; revoked?: boolean }>(
          "POST",
          `/platform/account/sessions/${encodeURIComponent(input.sessionId)}/revoke`,
          { body: {} },
        );
      }
      return transport.request<{ status?: boolean; revoked?: boolean }>(
        "POST",
        "/revoke-session",
        { body: { token: input.token } },
      );
    },

    revokeOtherSessions() {
      return transport.request<{ status?: boolean }>("POST", "/revoke-other-sessions", {
        body: {},
      });
    },

    async listDeviceSessions() {
      const res = await transport.request<SessionPayload[] | { sessions?: SessionPayload[] }>(
        "GET",
        "/multi-session/list-device-sessions",
      );
      if (Array.isArray(res)) return res;
      if (res && Array.isArray(res.sessions)) return res.sessions;
      return [];
    },

    setActiveSession(sessionToken: string | { sessionToken: string }) {
      const token = typeof sessionToken === "string" ? sessionToken : sessionToken.sessionToken;
      return transport.request<SessionPayload>("POST", "/multi-session/set-active", {
        body: { sessionToken: token },
      });
    },

    revokeDeviceSession(sessionToken: string | { sessionToken: string }) {
      const token = typeof sessionToken === "string" ? sessionToken : sessionToken.sessionToken;
      return transport.request<{ status?: boolean }>("POST", "/multi-session/revoke", {
        body: { sessionToken: token },
      });
    },

    signInAnonymous() {
      return transport.request<AuthSessionResult>("POST", "/sign-in/anonymous", {
        body: {},
      });
    },

    async getLastLoginMethod() {
      // 仅从浏览器 Cookie 读取上次登录方式，避免每次挂载向服务端发送无效的 GET /last-login-method
      return extractLastLoginMethodCookie(cookiePrefix);
    },

    linkSocial(input: SocialSignInInput) {
      return transport.request<{ url?: string; redirect?: boolean; status?: boolean }>(
        "POST",
        "/link-social",
        {
          body: {
            provider: input.provider.trim(),
            callbackURL: input.callbackURL,
            ...(input.errorCallbackURL ? { errorCallbackURL: input.errorCallbackURL } : {}),
            ...(input.scopes?.length ? { scopes: input.scopes } : {}),
            ...(input.disableRedirect !== undefined
              ? { disableRedirect: input.disableRedirect }
              : {}),
          },
        },
      );
    },

    unlinkAccount(input: UnlinkAccountInput) {
      return transport.request<{
        unlinked: boolean;
        providerId?: string;
        remainingMethods: number;
      }>("POST", "/platform/account/methods/unlink", {
        body: {
          ...(input.accountId ? { accountId: input.accountId } : {}),
          ...(input.providerId ? { providerId: input.providerId } : {}),
        },
      });
    },

    async listPasskeys() {
      const res = await transport.request<UserPasskeyItem[] | { passkeys?: UserPasskeyItem[] }>(
        "GET",
        "/passkey/list-user-passkeys",
      );
      if (Array.isArray(res)) return res;
      if (res && Array.isArray(res.passkeys)) return res.passkeys;
      return [];
    },

    registerPasskey(input?: RegisterPasskeyInput) {
      return performPasskeyRegistration(transport, credentialsContainer, input?.name);
    },

    deletePasskey(input: { id: string } | string) {
      const id = typeof input === "string" ? input : input.id;
      return transport.request<Record<string, unknown>>("POST", "/passkey/delete-passkey", {
        body: { id },
      });
    },

    enableTwoFactor(input: EnableTwoFactorInput) {
      return transport.request<{ totpURI: string; backupCodes: string[] }>(
        "POST",
        "/two-factor/enable",
        {
          body: {
            password: input.password,
            ...(input.issuer ? { issuer: input.issuer } : {}),
          },
        },
      );
    },

    disableTwoFactor(input: DisableTwoFactorInput) {
      if ("code" in input && typeof input.code === "string") {
        return transport.request<{ status?: boolean; twoFactorEnabled?: boolean }>(
          "POST",
          "/platform/account/2fa/disable",
          { body: { code: input.code.trim() } },
        );
      }
      return transport.request<{ status?: boolean; twoFactorEnabled?: boolean }>(
        "POST",
        "/two-factor/disable",
        { body: { password: input.password } },
      );
    },

    generateBackupCodes(input: GenerateBackupCodesInput) {
      return transport.request<{ backupCodes: string[] }>(
        "POST",
        "/two-factor/generate-backup-codes",
        {
          body: { password: input.password },
        },
      );
    },

    setupAccountTwoFactor(input?: { totpCode?: string }) {
      return transport.request<{ secret: string; otpauthUri: string; backupCodes: string[] }>(
        "POST",
        "/platform/account/2fa/setup",
        {
          body: input?.totpCode ? { totpCode: input.totpCode.trim() } : {},
        },
      );
    },

    verifyAccountTwoFactor(input: { code: string }) {
      return transport.request<{ twoFactorEnabled: boolean }>(
        "POST",
        "/platform/account/2fa/verify",
        {
          body: { code: input.code.trim() },
        },
      );
    },
  };
}

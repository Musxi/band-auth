import type { HttpTransport } from "./http.js";
import { performPasskeyRegistration } from "./passkey.js";
import type {
  AccountProfileResponse,
  ChangePasswordInput,
  DisableTwoFactorInput,
  EnableTwoFactorInput,
  GenerateBackupCodesInput,
  IdpClient,
  PasskeyCredentialsAdapter,
  RegisterPasskeyInput,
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
  | "listSessions"
  | "revokeSession"
  | "revokeOtherSessions"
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

export function createAccountApi(
  transport: HttpTransport,
  credentialsContainer?: PasskeyCredentialsAdapter,
): AccountApi {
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

    getAccountProfile() {
      return transport.request<AccountProfileResponse>("GET", "/platform/account/profile");
    },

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

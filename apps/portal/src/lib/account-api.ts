import { accountFetch } from "./http.ts";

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

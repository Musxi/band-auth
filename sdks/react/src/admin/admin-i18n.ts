// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useMemo } from "react";
import { useBandAuth } from "../auth-context.js";
import type { BandAuthLocale, DeepPartial } from "../i18n.js";
import { zhCNAdmin } from "./admin-i18n-zh.js";

export interface AdminLocalization {
  common: {
    refresh: string;
    create: string;
    invite: string;
    edit: string;
    save: string;
    saving: string;
    cancel: string;
    delete: string;
    confirm: string;
    close: string;
    copy: string;
    copied: string;
    searchPlaceholder: string;
    all: string;
    actions: string;
    status: string;
    createdAt: string;
    prevPage: string;
    nextPage: string;
    emptyState: string;
    loading: string;
    retry: string;
    consoleOnlyNotice: string;
    stepUpReasonPlaceholder: string;
    reasonRequired: string;
  };
  tabs: {
    users: string;
    roles: string;
    organizations: string;
    teams: string;
    invitations: string;
    apiKeys: string;
    sso: string;
    sessions: string;
    auditLogs: string;
    webhooks: string;
  };
  users: {
    title: string;
    description: string;
    createUser: string;
    inviteUser: string;
    searchPlaceholder: string;
    filterAll: string;
    filterActive: string;
    filterBanned: string;
    filterDeleting: string;
    email: string;
    name: string;
    password: string;
    passwordHint: string;
    emailVerified: string;
    poolId: string;
    tenantId: string;
    role: string;
    activeStatus: string;
    bannedStatus: string;
    deletingStatus: string;
    verifiedBadge: string;
    unverifiedBadge: string;
    twoFactorBadge: string;
    syntheticEmailBadge: string;
    activeSessionsCount: string;
    details: string;
    editProfile: string;
    setPassword: string;
    newPassword: string;
    banUser: string;
    unbanUser: string;
    banReason: string;
    banDurationDays: string;
    banDurationHint: string;
    revokeSessions: string;
    deleteUser: string;
    deleteConfirmHint: string;
    impersonate: string;
    impersonatingBanner: string;
    stopImpersonating: string;
    noUsers: string;
    userCreated: string;
    userInvited: string;
    userUpdated: string;
    passwordUpdated: string;
    userBanned: string;
    userUnbanned: string;
    sessionsRevoked: string;
    userDeleted: string;
    impersonateStarted: string;
    impersonateStopped: string;
  };
  roles: {
    title: string;
    description: string;
    matrixTab: string;
    claimsTab: string;
    assignTab: string;
    orgIdLabel: string;
    siteIdLabel: string;
    createRole: string;
    editRole: string;
    roleName: string;
    noRoles: string;
    claimName: string;
    claimType: string;
    claimMaxLength: string;
    tenantWritable: string;
    defineClaim: string;
    noClaims: string;
    targetSub: string;
    targetUserId: string;
    loadClaims: string;
    writeClaim: string;
    assignOrgRole: string;
    assignPlatformRole: string;
    roleSaved: string;
    roleDeleted: string;
    claimSaved: string;
    claimWritten: string;
  };
  orgs: {
    title: string;
    description: string;
    createOrg: string;
    orgName: string;
    orgSlug: string;
    orgLogo: string;
    members: string;
    addMember: string;
    updateRole: string;
    removeMember: string;
    deleteOrg: string;
    deleteOrgConfirm: string;
    noOrgs: string;
    noMembers: string;
  };
  teams: {
    title: string;
    description: string;
    createTeam: string;
    teamName: string;
    manageMembers: string;
    addMember: string;
    removeMember: string;
    deleteTeam: string;
    noTeams: string;
    noMembers: string;
  };
  invitations: {
    title: string;
    description: string;
    sendInvitation: string;
    email: string;
    role: string;
    teamOptional: string;
    resend: string;
    cancelInvitation: string;
    pending: string;
    accepted: string;
    rejected: string;
    canceled: string;
    noInvitations: string;
  };
  apiKeys: {
    title: string;
    description: string;
    personalScope: string;
    orgScope: string;
    createKey: string;
    keyName: string;
    expiresDays: string;
    neverExpires: string;
    createdBanner: string;
    enabled: string;
    disabled: string;
    toggle: string;
    revoke: string;
    revokeConfirm: string;
    noKeys: string;
  };
  sso: {
    title: string;
    description: string;
    providersTab: string;
    domainsTab: string;
    scimTab: string;
    registerProvider: string;
    providerId: string;
    providerType: string;
    issuer: string;
    domain: string;
    discoveryEndpoint: string;
    clientId: string;
    clientSecret: string;
    entryPoint: string;
    cert: string;
    idpMetadata: string;
    spMetadata: string;
    verified: string;
    unverified: string;
    requestVerification: string;
    verifyDomain: string;
    txtHost: string;
    txtValue: string;
    bindTenantSso: string;
    createScim: string;
    scimConnId: string;
    scimTokenWarning: string;
    revokeScim: string;
    noProviders: string;
    noScim: string;
  };
  sessions: {
    title: string;
    description: string;
    searchPlaceholder: string;
    userIdFilter: string;
    currentBadge: string;
    revokeSession: string;
    revokeAllByUser: string;
    targetSubOrUserId: string;
    noSessions: string;
    revokedNotice: string;
  };
  audit: {
    title: string;
    description: string;
    searchPlaceholder: string;
    resultAll: string;
    resultSuccess: string;
    resultDenied: string;
    resultError: string;
    actionPlaceholder: string;
    actorPlaceholder: string;
    exportCsv: string;
    exportJson: string;
    viewSnapshot: string;
    noLogs: string;
    exportedNotice: string;
  };
  webhooks: {
    title: string;
    description: string;
    createWebhook: string;
    endpointUrl: string;
    eventsLabel: string;
    customEventsPlaceholder: string;
    active: string;
    disabled: string;
    testSend: string;
    rotateSecret: string;
    deliveries: string;
    deleteWebhook: string;
    secretBanner: string;
    overlapUntil: string;
    noWebhooks: string;
    noDeliveries: string;
    requireTenantHint: string;
  };
}

export type AdminLocalizationOverrides = DeepPartial<AdminLocalization>;

export { zhCNAdmin };

export const enUSAdmin: AdminLocalization = {
  ...zhCNAdmin,
  common: {
    ...zhCNAdmin.common,
    refresh: "Refresh",
    create: "Create",
    invite: "Invite",
    edit: "Edit",
    save: "Save",
    saving: "Saving…",
    cancel: "Cancel",
    delete: "Delete",
    confirm: "Confirm",
    close: "Close",
    copy: "Copy",
    copied: "Copied",
    searchPlaceholder: "Search…",
    all: "All",
    actions: "Actions",
    status: "Status",
    createdAt: "Created",
    prevPage: "Previous",
    nextPage: "Next",
    emptyState: "No matching records",
    loading: "Loading…",
    retry: "Retry",
    consoleOnlyNotice: "Widget transport is restricted; this action requires console transport.",
    stepUpReasonPlaceholder: "Reason for audit log",
    reasonRequired: "Please provide a reason",
  },
  tabs: {
    users: "Users",
    roles: "Roles & Claims",
    organizations: "Organizations",
    teams: "Teams",
    invitations: "Invitations",
    apiKeys: "API Keys",
    sso: "SSO / SCIM",
    sessions: "Sessions",
    auditLogs: "Audit Logs",
    webhooks: "Webhooks",
  },
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function mergeDeep<T extends Record<string, unknown>>(base: T, override?: DeepPartial<T>): T {
  if (!override) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue;
    const prev = out[k];
    out[k] = isPlainObject(prev) && isPlainObject(v) ? mergeDeep(prev, v) : v;
  }
  return out as T;
}

export function resolveAdminLocalization(
  locale: BandAuthLocale = "zh-CN",
  overrides?: AdminLocalizationOverrides,
): AdminLocalization {
  const base = locale === "en-US" ? enUSAdmin : zhCNAdmin;
  return mergeDeep(
    base as unknown as Record<string, unknown>,
    overrides as unknown as DeepPartial<Record<string, unknown>>,
  ) as unknown as AdminLocalization;
}

export function useAdminLocalization(overrides?: AdminLocalizationOverrides): AdminLocalization {
  const { locale, localization } = useBandAuth();
  return useMemo(() => {
    const base = resolveAdminLocalization(locale, overrides);
    if (!localization?.admin) return base;
    return mergeDeep(base as unknown as Record<string, unknown>, {
      tabs: {
        users: overrides?.tabs?.users ?? localization.admin.users,
        organizations: overrides?.tabs?.organizations ?? localization.admin.organizations,
        sessions: overrides?.tabs?.sessions ?? localization.admin.sessions,
        auditLogs: overrides?.tabs?.auditLogs ?? localization.admin.auditLogs,
      },
    }) as unknown as AdminLocalization;
  }, [locale, localization, overrides]);
}

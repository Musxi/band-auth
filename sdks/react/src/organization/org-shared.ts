/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import {
  buildEndpointUrl,
  parseBandAuthError,
  type BandAuthClient,
  type BandAuthTransport,
  type OrganizationInvitationRecord,
} from "@band-auth/js";
import type { BandAuthLocale, BandAuthLocalization } from "../i18n.js";

/**
 * Better Auth 将成员或邀请的角色存为逗号分隔字符串（如 `"admin,member"`），
 * 所有比较、过滤与展示逻辑均需先拆分为数组。
 */
export function parseMemberRoles(role: string | null | undefined): string[] {
  if (!role) return [];
  return role
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/** 将角色数组拼接为 Better Auth 持久化的逗号分隔字符串。 */
export function formatMemberRoles(roles: readonly string[]): string {
  return roles.join(",");
}

/** 判断成员是否持有指定角色（兼容多角色组合）。 */
export function hasMemberRole(role: string | null | undefined, candidate: string): boolean {
  return parseMemberRoles(role).includes(candidate);
}

/** 将成员角色解析为本地化显示名称列表。 */
export function memberRoleLabels(
  role: string | null | undefined,
  labels: Record<string, string> | undefined,
): string[] {
  return parseMemberRoles(role).map((entry) => labels?.[entry] ?? entry);
}

/** 合并内置角色标签与动态角色名称。 */
export function mergeOrganizationRoleLabels(
  labels: Record<string, string> | undefined,
  dynamicRoles: readonly { role: string }[] | null | undefined,
): Record<string, string> {
  const merged = { ...labels };
  for (const dynamicRole of dynamicRoles ?? []) {
    if (!Object.hasOwn(merged, dynamicRole.role)) {
      merged[dynamicRole.role] = dynamicRole.role;
    }
  }
  return merged;
}

/** 根据组织名称自动生成合法的 URL slug 候选值。 */
export function generateOrganizationSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replaceAll(/[\u0300-\u036F]/gu, "")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replaceAll(/^-|-$/gu, "");
  return slug;
}

/** 判断邀请是否仍处于待处理且未过期状态。 */
export function isPendingInvitation(invitation: OrganizationInvitationRecord | null | undefined): boolean {
  if (!invitation || invitation.status !== "pending") return false;
  if (!invitation.expiresAt) return true;
  return new Date(invitation.expiresAt).getTime() > Date.now();
}

/** Better Auth 组织插件内置权限资源与动作矩阵。 */
export const DEFAULT_PERMISSION_STATEMENTS: Record<string, readonly string[]> = {
  organization: ["update", "delete"],
  member: ["create", "update", "delete"],
  invitation: ["create", "cancel"],
  team: ["create", "update", "delete"],
  ac: ["create", "read", "update", "delete"],
  apiKey: ["create", "read", "update", "delete"],
};

/**
 * 面向尚未在 `@band-auth/js` OrganizationApi 显式封装的端点（如 get-invitation / list-team-members）
 * 提供与三态传输模式（session / console / widget）一致的 JSON 请求封装。
 */
export async function requestOrgJson<T>(
  client: BandAuthClient,
  transport: BandAuthTransport | undefined,
  method: "GET" | "POST",
  path: string,
  options?: {
    query?: Record<string, string | number | boolean | undefined | null>;
    body?: unknown;
  },
): Promise<T> {
  const url = buildEndpointUrl(client.baseUrl, path, options?.query);
  const headers: Record<string, string> = { Accept: "application/json" };

  if (transport?.kind === "widget") {
    const token = (await transport.getToken())?.trim();
    if (token) headers.Authorization = `Bearer ${token}`;
  }

  let bodyStr: string | undefined;
  if (options?.body !== undefined) {
    headers["Content-Type"] = "application/json";
    bodyStr = JSON.stringify(options.body);
  }

  const response = await fetch(url, {
    method,
    headers,
    ...(transport?.kind === "widget" ? {} : { credentials: "include" as RequestCredentials }),
    ...(bodyStr !== undefined ? { body: bodyStr } : {}),
  });

  const text = await response.text().catch(() => "");
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = { message: text };
    }
  }

  if (!response.ok) {
    throw parseBandAuthError(response.status, parsed);
  }
  return parsed as T;
}

export interface OrgTextBundle {
  title: string;
  switchOrg: string;
  createOrg: string;
  createOrgDesc: string;
  orgName: string;
  orgNamePlaceholder: string;
  orgSlug: string;
  orgSlugPlaceholder: string;
  orgLogo: string;
  orgLogoPlaceholder: string;
  personalAccount: string;
  settings: string;
  members: string;
  invitations: string;
  teams: string;
  roles: string;
  apiKeys: string;
  inviteMember: string;
  inviteMemberDesc: string;
  email: string;
  emailPlaceholder: string;
  role: string;
  status: string;
  actions: string;
  leaveOrg: string;
  leaveOrgDesc: string;
  deleteOrg: string;
  deleteOrgDesc: string;
  deleteConfirmHint: string;
  noOrgs: string;
  noOrgsDesc: string;
  unauthenticatedHint: string;
  profileTitle: string;
  profileDesc: string;
  profileSaved: string;
  dangerZoneTitle: string;
  dangerZoneDesc: string;
  editRole: string;
  removeMember: string;
  removeMemberConfirm: string;
  memberRoleUpdated: string;
  memberRemoved: string;
  invitationSent: string;
  invitationCanceled: string;
  cancelInvitation: string;
  noMembers: string;
  noInvitations: string;
  all: string;
  pending: string;
  accepted: string;
  rejected: string;
  canceled: string;
  searchPlaceholder: string;
  createTeam: string;
  editTeam: string;
  deleteTeam: string;
  teamName: string;
  teamMembers: string;
  addTeamMember: string;
  removeTeamMember: string;
  noTeams: string;
  noTeamMembers: string;
  teamCreated: string;
  teamUpdated: string;
  teamDeleted: string;
  createRole: string;
  editRoleTitle: string;
  deleteRole: string;
  roleName: string;
  roleNamePlaceholder: string;
  permissions: string;
  noRoles: string;
  noPermissionReadRoles: string;
  roleCreated: string;
  roleUpdated: string;
  roleDeleted: string;
  createApiKey: string;
  apiKeyName: string;
  apiKeyNamePlaceholder: string;
  apiKeyExpiration: string;
  neverExpires: string;
  daysUnit: string;
  apiKeyCreatedTitle: string;
  apiKeyCreatedWarning: string;
  copyKey: string;
  copied: string;
  revokeApiKey: string;
  revokeApiKeyConfirm: string;
  enableKey: string;
  disableKey: string;
  enabled: string;
  disabled: string;
  noApiKeys: string;
  acceptInvitationTitle: string;
  acceptInvitationDesc: string;
  acceptButton: string;
  rejectButton: string;
  invitationUnavailable: string;
  invitationUnavailableDesc: string;
  invitationAccepted: string;
  invitationRejected: string;
  signInToAccept: string;
  returnHome: string;
  expiresAt: string;
  prefixLabel: string;
  lastUsedLabel: string;
  builtInRoles: Record<string, string>;
  resourceLabels: Record<string, string>;
  actionLabels: Record<string, string>;
}

/** 根据当前语言与宿主覆盖词典生成组织模块完整文案。 */
export function getOrgText(
  locale: BandAuthLocale,
  localization: BandAuthLocalization,
): OrgTextBundle {
  const org = localization.organization;
  const isEn = locale === "en-US";

  return {
    title: org.title,
    switchOrg: org.switchOrg,
    createOrg: org.createOrg,
    createOrgDesc: isEn
      ? "Create a new organization workspace to collaborate with members and teams."
      : "创建新的组织工作区，以便与成员和团队协作管理权限与资源。",
    orgName: org.orgName,
    orgNamePlaceholder: isEn ? "Acme Inc." : "例如：星云科技",
    orgSlug: org.orgSlug,
    orgSlugPlaceholder: "acme-inc",
    orgLogo: isEn ? "Logo URL" : "组织 Logo 地址",
    orgLogoPlaceholder: "https://example.com/logo.png",
    personalAccount: isEn ? "Personal account" : "个人工作区",
    settings: isEn ? "Settings" : "基本设置",
    members: org.members,
    invitations: isEn ? "Invitations" : "邀请记录",
    teams: org.teams,
    roles: org.roles,
    apiKeys: isEn ? "API Keys" : "组织 API Key",
    inviteMember: org.inviteMember,
    inviteMemberDesc: isEn
      ? "Send an email invitation to join this organization."
      : "向指定邮箱发送邀请，加入当前组织并分配初始角色。",
    email: isEn ? "Email" : "邮箱地址",
    emailPlaceholder: "member@example.com",
    role: isEn ? "Role" : "角色",
    status: isEn ? "Status" : "状态",
    actions: isEn ? "Actions" : "操作",
    leaveOrg: org.leaveOrg,
    leaveOrgDesc: isEn
      ? "Leave this organization and revoke your access to its teams and resources."
      : "退出当前组织后，您将失去对该组织及内部团队资源的访问权限。",
    deleteOrg: org.deleteOrg,
    deleteOrgDesc: isEn
      ? "Permanently delete this organization, its members, invitations, and teams."
      : "永久解散当前组织并清空其成员、邀请与团队数据，此操作不可撤销。",
    deleteConfirmHint: isEn
      ? "Enter the organization slug to confirm deletion:"
      : "请输入组织标识（Slug）以确认解散：",
    noOrgs: org.noOrgs,
    noOrgsDesc: isEn
      ? "Create an organization to manage members, teams, roles, and API keys."
      : "您尚未加入任何组织，立即创建一个组织开始协作。",
    unauthenticatedHint: isEn
      ? "Please sign in to manage your organizations."
      : "请先登录后再查看和管理组织。",
    profileTitle: isEn ? "Organization Profile" : "组织资料",
    profileDesc: isEn
      ? "Update the display name, slug, and logo for this organization."
      : "更新当前组织的名称、URL 标识（Slug）与品牌 Logo。",
    profileSaved: isEn ? "Organization settings saved" : "组织设置已保存",
    dangerZoneTitle: isEn ? "Danger Zone" : "危险操作",
    dangerZoneDesc: isEn
      ? "Irreversible or access-removing actions for this organization."
      : "退出或永久解散组织的相关操作，请谨慎确认。",
    editRole: isEn ? "Edit roles" : "修改角色",
    removeMember: isEn ? "Remove" : "移除",
    removeMemberConfirm: isEn
      ? "Are you sure you want to remove this member from the organization?"
      : "确定将该成员从组织中移除吗？",
    memberRoleUpdated: isEn ? "Member roles updated" : "成员角色已更新",
    memberRemoved: isEn ? "Member removed" : "已移除该成员",
    invitationSent: isEn ? "Invitation sent" : "邀请已发送",
    invitationCanceled: isEn ? "Invitation canceled" : "已取消该邀请",
    cancelInvitation: isEn ? "Cancel" : "取消邀请",
    noMembers: isEn ? "No members found." : "暂无成员记录。",
    noInvitations: isEn ? "No invitations found." : "暂无邀请记录。",
    all: isEn ? "All" : "全部",
    pending: isEn ? "Pending" : "待接受",
    accepted: isEn ? "Accepted" : "已接受",
    rejected: isEn ? "Rejected" : "已拒绝",
    canceled: isEn ? "Canceled" : "已取消",
    searchPlaceholder: isEn ? "Search…" : "搜索…",
    createTeam: isEn ? "Create team" : "新建团队",
    editTeam: isEn ? "Manage team" : "管理团队",
    deleteTeam: isEn ? "Delete team" : "删除团队",
    teamName: isEn ? "Team name" : "团队名称",
    teamMembers: isEn ? "Team members" : "团队成员",
    addTeamMember: isEn ? "Add member" : "添加成员",
    removeTeamMember: isEn ? "Remove from team" : "移出团队",
    noTeams: isEn ? "No teams yet." : "暂无团队。",
    noTeamMembers: isEn ? "No members in this team yet." : "该团队暂无成员。",
    teamCreated: isEn ? "Team created" : "团队创建成功",
    teamUpdated: isEn ? "Team updated" : "团队信息已更新",
    teamDeleted: isEn ? "Team deleted" : "团队已删除",
    createRole: isEn ? "Create role" : "新建角色",
    editRoleTitle: isEn ? "Edit role" : "编辑角色",
    deleteRole: isEn ? "Delete role" : "删除角色",
    roleName: isEn ? "Role name" : "角色名称",
    roleNamePlaceholder: "e.g. billing_reviewer",
    permissions: isEn ? "Permissions" : "权限集",
    noRoles: isEn ? "No custom roles yet." : "暂无自定义动态角色。",
    noPermissionReadRoles: isEn
      ? "You do not have permission to view dynamic roles."
      : "您当前无权查看组织的动态角色列表。",
    roleCreated: isEn ? "Role created" : "动态角色已创建",
    roleUpdated: isEn ? "Role updated" : "动态角色已更新",
    roleDeleted: isEn ? "Role deleted" : "动态角色已删除",
    createApiKey: isEn ? "Create API Key" : "创建 API Key",
    apiKeyName: isEn ? "Key name" : "密钥名称",
    apiKeyNamePlaceholder: isEn ? "e.g. CI Runner" : "例如：CI 构建密钥",
    apiKeyExpiration: isEn ? "Expiration" : "有效期",
    neverExpires: isEn ? "Never expires" : "永不过期",
    daysUnit: isEn ? "days" : "天",
    apiKeyCreatedTitle: isEn ? "API Key Created" : "API Key 已生成",
    apiKeyCreatedWarning: isEn
      ? "Copy this key now. For security, it will not be shown again."
      : "请立即复制并妥善保存此密钥，关闭弹窗后将无法再次查看完整明文。",
    copyKey: isEn ? "Copy" : "复制",
    copied: isEn ? "Copied" : "已复制",
    revokeApiKey: isEn ? "Revoke" : "吊销",
    revokeApiKeyConfirm: isEn
      ? "Revoking this API key immediately invalidates any client using it."
      : "吊销后使用该密钥的服务将立即失效，确定继续吗？",
    enableKey: isEn ? "Enable" : "启用",
    disableKey: isEn ? "Disable" : "停用",
    enabled: isEn ? "Enabled" : "已启用",
    disabled: isEn ? "Disabled" : "已停用",
    noApiKeys: isEn ? "No organization API keys yet." : "暂无组织级 API Key。",
    acceptInvitationTitle: isEn ? "Organization Invitation" : "组织加入邀请",
    acceptInvitationDesc: isEn
      ? "You have been invited to join this organization."
      : "您收到一条加入以下组织的邀请：",
    acceptButton: isEn ? "Accept invitation" : "接受邀请",
    rejectButton: isEn ? "Decline" : "拒绝邀请",
    invitationUnavailable: isEn ? "Invitation unavailable" : "邀请无效或已过期",
    invitationUnavailableDesc: isEn
      ? "This invitation may have expired, been canceled, or already been processed."
      : "未找到该邀请记录，可能已过期、被取消或已被处理。",
    invitationAccepted: isEn ? "Invitation accepted! Redirecting…" : "已加入组织！",
    invitationRejected: isEn ? "Invitation declined." : "已拒绝该邀请。",
    signInToAccept: isEn ? "Sign in to respond" : "登录后处理邀请",
    returnHome: isEn ? "Back" : "返回",
    expiresAt: isEn ? "Expires" : "过期时间",
    prefixLabel: isEn ? "Prefix" : "前缀",
    lastUsedLabel: isEn ? "Requests" : "调用次数",
    builtInRoles: isEn
      ? { owner: "Owner", admin: "Admin", member: "Member" }
      : { owner: "所有者", admin: "管理员", member: "成员" },
    resourceLabels: isEn
      ? {
          organization: "Organization",
          member: "Member",
          invitation: "Invitation",
          team: "Team",
          ac: "Access Control",
          apiKey: "API Key",
        }
      : {
          organization: "组织设置",
          member: "成员管理",
          invitation: "成员邀请",
          team: "团队管理",
          ac: "动态权限",
          apiKey: "API Key",
        },
    actionLabels: isEn
      ? { create: "Create", read: "Read", update: "Update", delete: "Delete", cancel: "Cancel" }
      : { create: "创建", read: "查看", update: "更新", delete: "删除", cancel: "取消" },
  };
}

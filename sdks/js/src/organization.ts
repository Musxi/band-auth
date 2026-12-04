/**
 * @band-auth/js — 业务组织（Organization）、团队（Teams）与动态权限（Dynamic Access Control）数据层。
 * 对应 Better Auth `organization` 插件端点。
 */

import type { HttpTransport } from "./transport.js";

export interface OrganizationRecord {
  id: string;
  name: string;
  slug: string;
  logo?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface OrganizationMemberRecord {
  id: string;
  userId: string;
  organizationId: string;
  role: string;
  createdAt?: string;
  user?: {
    id: string;
    name?: string | null;
    email?: string | null;
    image?: string | null;
  };
}

export interface OrganizationInvitationRecord {
  id: string;
  email: string;
  role: string;
  organizationId: string;
  inviterId: string;
  status: string;
  teamId?: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface OrganizationTeamRecord {
  id: string;
  name: string;
  organizationId: string;
  createdAt: string;
  updatedAt?: string;
}

export interface OrganizationTeamMemberRecord {
  id: string;
  userId: string;
  teamId: string;
  createdAt: string;
}

export interface OrganizationRoleRecord {
  id: string;
  organizationId: string;
  role: string;
  permission: Record<string, string[]>;
  createdAt?: string;
  updatedAt?: string;
}

export interface FullOrganizationRecord extends OrganizationRecord {
  members: OrganizationMemberRecord[];
  invitations: OrganizationInvitationRecord[];
  teams?: OrganizationTeamRecord[];
}

export interface CreateOrganizationInput {
  name: string;
  slug: string;
  logo?: string | null;
  metadata?: Record<string, unknown>;
  keepCurrentActiveOrganization?: boolean;
}

export interface SetActiveOrganizationInput {
  organizationId?: string | null;
  organizationSlug?: string;
}

export interface GetFullOrganizationQuery {
  organizationId?: string;
  organizationSlug?: string;
  membersLimit?: number;
}

export interface UpdateOrganizationInput {
  organizationId?: string;
  data: {
    name?: string;
    slug?: string;
    logo?: string | null;
    metadata?: Record<string, unknown>;
  };
}

export interface InviteMemberInput {
  email: string;
  role: string | string[];
  organizationId?: string;
  resend?: boolean;
  teamId?: string | string[];
}

export interface UpdateMemberRoleInput {
  memberId: string;
  role: string | string[];
  organizationId?: string;
}

export interface RemoveMemberInput {
  memberIdOrEmail: string;
  organizationId?: string;
}

export interface CreateTeamInput {
  name: string;
  organizationId?: string;
}

export interface UpdateTeamInput {
  teamId: string;
  data: {
    name?: string;
    organizationId?: string;
  };
}

export interface RemoveTeamInput {
  teamId: string;
  organizationId?: string;
}

export interface TeamMemberInput {
  teamId: string;
  userId: string;
  organizationId?: string;
}

export interface CreateOrganizationRoleInput {
  organizationId?: string;
  role: string;
  permission: Record<string, string[]>;
  additionalFields?: Record<string, unknown>;
}

export type UpdateOrganizationRoleInput = {
  organizationId?: string;
  data: {
    permission?: Record<string, string[]>;
    roleName?: string;
    [key: string]: unknown;
  };
} & ({ roleName: string; roleId?: never } | { roleId: string; roleName?: never });

export type DeleteOrganizationRoleInput = {
  organizationId?: string;
} & ({ roleName: string; roleId?: never } | { roleId: string; roleName?: never });

export interface HasPermissionInput {
  organizationId?: string;
  permissions?: Record<string, string[]>;
  permission?: Record<string, string[]>;
}

export interface OrganizationApi {
  create(input: CreateOrganizationInput): Promise<OrganizationRecord & { members?: OrganizationMemberRecord[] }>;
  list(): Promise<OrganizationRecord[]>;
  setActive(input: SetActiveOrganizationInput): Promise<OrganizationRecord | null>;
  getFull(query?: GetFullOrganizationQuery): Promise<FullOrganizationRecord | null>;
  update(input: UpdateOrganizationInput): Promise<OrganizationRecord>;
  delete(input: string | { organizationId: string }): Promise<OrganizationRecord | string>;
  inviteMember(input: InviteMemberInput): Promise<OrganizationInvitationRecord>;
  acceptInvitation(
    input: string | { invitationId: string },
  ): Promise<{ invitation: OrganizationInvitationRecord; member: OrganizationMemberRecord }>;
  cancelInvitation(
    input: string | { invitationId: string },
  ): Promise<{ invitation?: OrganizationInvitationRecord } & Record<string, unknown>>;
  rejectInvitation(
    input: string | { invitationId: string },
  ): Promise<{ invitation: OrganizationInvitationRecord | null; member: null }>;
  updateMemberRole(
    input: UpdateMemberRoleInput,
  ): Promise<OrganizationMemberRecord | { member: OrganizationMemberRecord }>;
  removeMember(input: RemoveMemberInput): Promise<{ member: OrganizationMemberRecord }>;
  leave(input: string | { organizationId: string }): Promise<Record<string, unknown>>;
  createTeam(input: CreateTeamInput): Promise<OrganizationTeamRecord>;
  listTeams(query?: { organizationId?: string }): Promise<OrganizationTeamRecord[]>;
  updateTeam(input: UpdateTeamInput): Promise<OrganizationTeamRecord>;
  removeTeam(input: RemoveTeamInput): Promise<{ message: string }>;
  addTeamMember(input: TeamMemberInput): Promise<OrganizationTeamMemberRecord>;
  removeTeamMember(input: TeamMemberInput): Promise<{ message: string }>;
  createRole(input: CreateOrganizationRoleInput): Promise<{
    success: boolean;
    roleData: OrganizationRoleRecord;
    statements: Record<string, string[]>;
  }>;
  listRoles(query?: { organizationId?: string }): Promise<OrganizationRoleRecord[]>;
  updateRole(input: UpdateOrganizationRoleInput): Promise<{
    success?: boolean;
    roleData?: OrganizationRoleRecord;
  } & Record<string, unknown>>;
  deleteRole(input: DeleteOrganizationRoleInput): Promise<{ success: boolean }>;
  hasPermission(input: HasPermissionInput): Promise<{ error: string | null; success: boolean }>;
}

/** 创建组织、团队与动态权限控制 API 集合。 */
export function createOrganizationApi(transport: HttpTransport): OrganizationApi {
  return {
    create(input) {
      return transport.request("POST", "/organization/create", {
        body: {
          name: input.name.trim(),
          slug: input.slug.trim(),
          ...(input.logo !== undefined ? { logo: input.logo } : {}),
          ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
          ...(input.keepCurrentActiveOrganization !== undefined
            ? { keepCurrentActiveOrganization: input.keepCurrentActiveOrganization }
            : {}),
        },
      });
    },

    list() {
      return transport.request("GET", "/organization/list");
    },

    setActive(input) {
      return transport.request("POST", "/organization/set-active", { body: input });
    },

    getFull(query) {
      return transport.request("GET", "/organization/get-full-organization", {
        query: query
          ? {
              organizationId: query.organizationId,
              organizationSlug: query.organizationSlug,
              membersLimit: query.membersLimit,
            }
          : undefined,
      });
    },

    update(input) {
      return transport.request("POST", "/organization/update", { body: input });
    },

    delete(input) {
      const organizationId = typeof input === "string" ? input : input.organizationId;
      return transport.request("POST", "/organization/delete", {
        body: { organizationId },
      });
    },

    inviteMember(input) {
      return transport.request("POST", "/organization/invite-member", {
        body: {
          email: input.email.trim(),
          role: input.role,
          ...(input.organizationId ? { organizationId: input.organizationId } : {}),
          ...(input.resend !== undefined ? { resend: input.resend } : {}),
          ...(input.teamId !== undefined ? { teamId: input.teamId } : {}),
        },
      });
    },

    acceptInvitation(input) {
      const invitationId = typeof input === "string" ? input : input.invitationId;
      return transport.request("POST", "/organization/accept-invitation", {
        body: { invitationId },
      });
    },

    cancelInvitation(input) {
      const invitationId = typeof input === "string" ? input : input.invitationId;
      return transport.request("POST", "/organization/cancel-invitation", {
        body: { invitationId },
      });
    },

    rejectInvitation(input) {
      const invitationId = typeof input === "string" ? input : input.invitationId;
      return transport.request("POST", "/organization/reject-invitation", {
        body: { invitationId },
      });
    },

    updateMemberRole(input) {
      return transport.request("POST", "/organization/update-member-role", { body: input });
    },

    removeMember(input) {
      return transport.request("POST", "/organization/remove-member", { body: input });
    },

    leave(input) {
      const organizationId = typeof input === "string" ? input : input.organizationId;
      return transport.request("POST", "/organization/leave", { body: { organizationId } });
    },

    createTeam(input) {
      return transport.request("POST", "/organization/create-team", {
        body: {
          name: input.name.trim(),
          ...(input.organizationId ? { organizationId: input.organizationId } : {}),
        },
      });
    },

    listTeams(query) {
      return transport.request("GET", "/organization/list-teams", {
        query: query?.organizationId ? { organizationId: query.organizationId } : undefined,
      });
    },

    updateTeam(input) {
      return transport.request("POST", "/organization/update-team", { body: input });
    },

    removeTeam(input) {
      return transport.request("POST", "/organization/remove-team", { body: input });
    },

    addTeamMember(input) {
      return transport.request("POST", "/organization/add-team-member", { body: input });
    },

    removeTeamMember(input) {
      return transport.request("POST", "/organization/remove-team-member", { body: input });
    },

    createRole(input) {
      return transport.request("POST", "/organization/create-role", { body: input });
    },

    listRoles(query) {
      return transport.request("GET", "/organization/list-roles", {
        query: query?.organizationId ? { organizationId: query.organizationId } : undefined,
      });
    },

    updateRole(input) {
      return transport.request("POST", "/organization/update-role", { body: input });
    },

    deleteRole(input) {
      return transport.request("POST", "/organization/delete-role", { body: input });
    },

    hasPermission(input) {
      const permissions = input.permissions ?? input.permission ?? {};
      return transport.request("POST", "/organization/has-permission", {
        body: {
          ...(input.organizationId ? { organizationId: input.organizationId } : {}),
          permissions,
        },
      });
    },
  };
}

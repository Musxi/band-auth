/**
 * 基于 Better Auth 官方 access 插件（better-auth/plugins/access）的四层 RBAC 角色声明（FR-B30 / PLAN v1.6 P2）。
 *
 * - 平台级角色：super_admin / operator / auditor（存于官方 user.role 字段）
 * - 租户/站点级角色：tenant_admin / site_admin（与 cidTenantAdmin / cidClientAdminGrant 复合键联用）
 * - 危险内置端点（impersonate / removeUser 等）在 endpoint-guard allowlist 层保持物理禁用（FR-B46 / FR-B63）。
 */
import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/admin/access";

export const zephAccessStatements = {
  ...defaultStatements,
  tenant: ["read", "create", "update", "status", "policy"],
  site: ["read", "create", "update", "status", "policy", "rotate_secret", "blind_match", "claims"],
  platformPolicy: ["read", "update"],
  audit: ["read"],
  adminGrant: ["read", "manage"],
} as const;

export const zephAccessControl = createAccessControl(zephAccessStatements);

export const zephRoles = {
  super_admin: zephAccessControl.newRole({
    user: ["create", "list", "set-role", "ban", "get", "update", "set-password"],
    session: ["list", "revoke"],
    tenant: ["read", "create", "update", "status", "policy"],
    site: ["read", "create", "update", "status", "policy", "rotate_secret", "blind_match", "claims"],
    platformPolicy: ["read", "update"],
    audit: ["read"],
    adminGrant: ["read", "manage"],
  }),
  operator: zephAccessControl.newRole({
    user: ["list", "ban", "get"],
    session: ["list", "revoke"],
    tenant: ["read"],
    site: ["read", "update", "policy"],
    platformPolicy: ["read"],
    audit: ["read"],
    adminGrant: ["read"],
  }),
  auditor: zephAccessControl.newRole({
    user: ["list", "get"],
    session: ["list"],
    tenant: ["read"],
    site: ["read"],
    platformPolicy: ["read"],
    audit: ["read"],
    adminGrant: ["read"],
  }),
  tenant_admin: zephAccessControl.newRole({
    tenant: ["read", "policy"],
    site: ["read", "create", "update", "status", "policy", "rotate_secret", "blind_match", "claims"],
    audit: ["read"],
  }),
  site_admin: zephAccessControl.newRole({
    tenant: ["read"],
    site: ["read", "update", "policy", "blind_match", "claims"],
    audit: ["read"],
  }),
  user: zephAccessControl.newRole({}),
} as const;

export const PLATFORM_ADMIN_ROLES = ["super_admin", "operator"] as const;

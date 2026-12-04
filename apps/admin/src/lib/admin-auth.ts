/**
 * 管理台治理 API 聚合出口（保持所有既有导入路径兼容）。
 */
export * from "./admin-types.ts";
export {
  AdminApiError,
  apiFetch,
  buildAdminLoginUrl,
  fetchAdminSession,
  fetchImpersonatedBy,
  resolvePortalAccountUrl,
  resolvePortalHomeUrl,
  signOutAdmin,
} from "./http-client.ts";
export {
  LOGIN_METHOD_LABELS,
  POLICY_SOURCE_LABELS,
  ROLE_LABELS,
  adminApi,
} from "./admin-api.ts";
export {
  adminTenantApi,
  type CreateTenantDomainInput,
  type CreateTenantPoolInput,
  type UpdatePoolInput,
} from "./admin-tenant-api.ts";

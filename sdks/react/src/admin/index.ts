/**
 * `@band-auth/react/admin` 完整管理端组件套件与双传输层客户端导出入口。
 */

export {
  BandAuthAdminConsole,
  type AdminConsoleTab,
  type BandAuthAdminProps,
} from "./admin-console.js";
export {
  UsersManagement,
  type UsersManagementProps,
} from "./users-management.js";
export {
  UserDetailSheet,
  type UserDetailSheetProps,
} from "./user-detail-sheet.js";
export {
  CreateUserDialog,
  type CreateUserDialogProps,
} from "./create-user-dialog.js";
export {
  InviteUserDialog,
  type InviteUserDialogProps,
} from "./invite-user-dialog.js";
export {
  RolesPermissions,
  type RolesPermissionsProps,
} from "./roles-permissions.js";
export {
  OrganizationsManagement,
  type OrganizationsManagementProps,
} from "./organizations-management.js";
export {
  TeamsManagement,
  type TeamsManagementProps,
} from "./teams-management.js";
export {
  InvitationsManagement,
  type InvitationsManagementProps,
} from "./invitations-management.js";
export {
  ApiKeysManagement,
  type ApiKeysManagementProps,
} from "./api-keys-management.js";
export {
  SsoScimPortal,
  type SsoScimPortalProps,
} from "./sso-scim-portal.js";
export {
  SessionsManagement,
  type SessionsManagementProps,
} from "./sessions-management.js";
export {
  AuditLogViewer,
  buildAuditLogsCsv,
  buildAuditLogsJson,
  escapeCsvCell,
  type AuditLogViewerProps,
} from "./audit-log-viewer.js";
export {
  WebhooksManagement,
  type WebhooksManagementProps,
} from "./webhooks-management.js";
export {
  createAdminClient,
  isStepUpRequiredError,
  mapAdminErrorMessage,
  useAdminClient,
  type BandAuthAdminClient,
  type CreateAdminClientOptions,
} from "./widget-client.js";
export {
  enUSAdmin,
  resolveAdminLocalization,
  useAdminLocalization,
  zhCNAdmin,
  type AdminLocalization,
  type AdminLocalizationOverrides,
} from "./admin-i18n.js";
export {
  AdminConfirmModal,
  AdminNoticeBanner,
  AdminPaginationBar,
  copyTextSafely,
  useAdminEnv,
  useDebouncedValue,
  useStepUpRunner,
} from "./admin-shared.js";
export type {
  AdminAuditLogRecord,
  AdminAuditLogsResponse,
  AdminClaimDefinition,
  AdminClaimValueType,
  AdminComponentBaseProps,
  AdminImpersonationResult,
  AdminScimConnectionRecord,
  AdminSessionRecord,
  AdminSiteUserSummary,
  AdminSsoProviderRecord,
  AdminTenantSsoBinding,
  AdminTransportKind,
  AdminUserMembership,
  AdminUserRecord,
  AdminWebhookDeliveryRecord,
  AdminWebhookRecord,
  AdminWidgetMeInfo,
  AdminWidgetScope,
} from "./admin-types.js";

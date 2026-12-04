// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import type { BandAuthTransport } from "@band-auth/js";
import type { BandAuthClassNames } from "../class-names.js";
import type { AdminLocalizationOverrides } from "./admin-i18n.js";

export type AdminTransportKind = "console" | "widget";

export type AdminWidgetScope =
  | "widgets:users:read"
  | "widgets:users:manage"
  | "widgets:claims:write"
  | "widgets:orgs:manage"
  | "widgets:sso:manage"
  | "widgets:audit:read";

export interface AdminUserMembership {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  status: string;
}

export interface AdminUserRecord {
  id: string;
  sub?: string;
  poolId?: string | null;
  poolSlug?: string | null;
  tenantId?: string | null;
  name: string;
  email: string | null;
  isSyntheticEmail?: boolean;
  emailVerified: boolean;
  role?: string;
  banned: boolean;
  banReason?: string | null;
  banExpires?: string | null;
  twoFactorEnabled?: boolean;
  lifecycleStatus?: "active" | "banned" | "deleting";
  scheduledDeleteAt?: string | null;
  activeSessions?: number;
  memberships?: AdminUserMembership[];
  createdAt: string;
}

export interface AdminSessionRecord {
  id: string;
  poolId?: string | null;
  userId: string;
  userEmail: string;
  userName: string;
  ipAddress: string | null;
  userAgent: string | null;
  isCurrent: boolean;
  createdAt: string;
  expiresAt: string;
}

export interface AdminAuditLogRecord {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  tenantId?: string | null;
  poolId?: string | null;
  siteId?: string | null;
  targetType: string;
  targetId: string | null;
  result: "success" | "denied" | "error" | string;
  reason: string | null;
  targetSnapshot?: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminAuditLogsResponse {
  items: AdminAuditLogRecord[];
  nextCursor: string | null;
  hasMore: boolean;
  limit: number;
}

export type AdminClaimValueType = "string" | "number" | "boolean" | "string[]";

export interface AdminClaimDefinition {
  id: string;
  clientId?: string;
  claimName: string;
  valueType: AdminClaimValueType;
  maxLength: number;
  tenantWritable: boolean;
}

export interface AdminSiteUserSummary {
  sub: string;
  authorizedAt?: string;
  email?: string | null;
  name?: string | null;
  claims?: Record<string, unknown>;
}

export interface AdminSsoProviderRecord {
  id?: string;
  providerId: string;
  issuer: string;
  domain: string;
  domainVerified?: boolean;
  domainVerificationToken?: string;
  organizationId?: string | null;
  spMetadataUrl?: string;
  oidcConfig?: Record<string, unknown>;
  samlConfig?: Record<string, unknown>;
  createdAt?: string;
}

export interface AdminTenantSsoBinding {
  id: string;
  tenantId?: string;
  poolId?: string | null;
  providerId: string;
  organizationId: string | null;
  enabled: boolean;
  createdBy?: string;
  createdAt?: string;
}

export interface AdminScimConnectionRecord {
  id: string;
  tenantId: string;
  connectionId: string;
  provisioningDomainId?: string;
  tokenPrefix: string;
  scopes: string[];
  enabled: boolean;
  createdBy?: string;
  createdAt?: string;
  revokedAt?: string | null;
}

export interface AdminWebhookRecord {
  id: string;
  tenantId: string;
  poolId: string;
  siteId?: string | null;
  url: string;
  events: string[];
  status: "active" | "disabled";
  hasSecret: boolean;
  prevSecretExpiresAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminWebhookDeliveryRecord {
  id: string;
  webhookId: string;
  eventType: string;
  status: "pending" | "delivered" | "failed" | "dead_letter";
  attempts: number;
  nextAttemptAt: string;
  createdAt: string;
}

export interface AdminWidgetMeInfo {
  poolId: string;
  siteId: string;
  clientId: string;
  actorSub: string;
  scopes: AdminWidgetScope[];
  expiresAt: string;
}

export interface AdminImpersonationResult {
  ok: boolean;
  impersonating: {
    sessionId: string;
    impersonatedBy: string;
    targetUser: { id: string; email: string; name: string };
    expiresAt: string;
  };
}

export interface AdminComponentBaseProps {
  /** 可选外部传输配置（支持 console / widget，省略时继承 BandAuthProvider） */
  transport?: BandAuthTransport;
  /** 只读视角（例如 Auditor 审计员模式，隐藏所有写操作按钮与表单） */
  readOnly?: boolean;
  /** 可选自定义容器类名 */
  className?: string;
  /** 可选插槽类名覆写 */
  classNames?: BandAuthClassNames;
  /** 局部管理端文案覆盖 */
  localization?: AdminLocalizationOverrides;
  /** 错误回调 */
  onError?: (error: Error) => void;
}

/**
 * M2M 服务端授权作用域、Embeddable Widget Token、池短信网关与租户 Webhook 契约（ADR-005 / M2）。
 * 零服务端依赖，供 @idp/governance、@idp/auth、前端 SDK 与管理台共享。
 */

/** M2M 机对机授权作用域全集 */
export const M2M_SCOPES = [
  "users:read",
  "users:manage",
  "claims:write",
  "audit:read",
  "orgs:manage",
  "sso:manage",
  "webhooks:manage",
  "widgets:issue",
] as const;

export type M2mScope = (typeof M2M_SCOPES)[number];

/** 可嵌入 Widget 短期令牌作用域（严格受限于单租户/单池/指定管理员视角） */
export const WIDGET_SCOPES = [
  "widgets:users:read",
  "widgets:users:manage",
  "widgets:claims:write",
  "widgets:orgs:manage",
  "widgets:sso:manage",
  "widgets:audit:read",
] as const;

export type WidgetScope = (typeof WIDGET_SCOPES)[number];

/** 池级自定义短信网关配置 DTO（明文密钥永不回显） */
export interface SmsGatewayConfigDto {
  enabled: boolean;
  endpointUrl: string | null;
  verified: boolean;
  verifiedAt?: string | null;
  hasSecret: boolean;
  secretPrefix?: string | null;
  cooldownSeconds?: number;
  dailyLimit?: number;
  updatedAt?: string | null;
}

/** 租户 Webhook 订阅配置 DTO（明文密钥永不回显） */
export interface TenantWebhookDto {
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

/** 租户 Webhook 投递回执 DTO */
export interface TenantWebhookDeliveryDto {
  id: string;
  webhookId: string;
  eventType: string;
  status: "pending" | "delivered" | "failed" | "dead_letter";
  attempts: number;
  nextAttemptAt: string;
  createdAt: string;
}

/** Widget 短期令牌签发响应 DTO */
export interface WidgetTokenResponseDto {
  token: string;
  tokenType: "Bearer";
  expiresIn: number;
  expiresAt: string;
  scopes: WidgetScope[];
  poolId: string;
  siteId: string;
}

/** 企业 SSO 域名探测结果 */
export interface SsoDiscoveryResultDto {
  matched: boolean;
  providerId?: string;
  displayName?: string;
  organizationId?: string | null;
}

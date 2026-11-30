/**
 * @zeph/zeph-auth-plugin — 自有插件，承载治理差异（§5.8）
 *
 * 边界纪律：
 * - 只通过官方 BetterAuthPlugin 契约扩展（endpoints / schema / hooks）
 * - 不改 Better Auth 核心；端点统一前缀 /zeph/
 * - 自定义表统一 cid_ 前缀；不把平台领域模型塞进 user 扩展字段
 * - 协议层（PKCE/JWKS/back-channel/pairwise/prompt=none）用
 *   @better-auth/oauth-provider 原生能力，不在本插件重造
 */
import type { BetterAuthPlugin } from "@better-auth/core";

const now = () => new Date();

/**
 * 自建表（cid_ 前缀）。Better Auth core 表与 oauthClient 等由官方插件生成，
 * 本插件只声明平台差异表。字段口径见 PRD §10.2。
 *
 * 注意：Better Auth 的字段默认 required=true，可选字段必须显式 required:false。
 */
export const zephSchema = {
  /**
   * 机构层（ADR-001 / FR-C10）：全局用户池 + 租户成员关系。
   * 约束：复合唯一键在数据库层保证，不能只靠应用层过滤。
   */
  cidTenant: {
    fields: {
      name: { type: "string", required: true },
      slug: { type: "string", unique: true, required: true },
      status: { type: "string", required: true, defaultValue: "active" },
      createdBy: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  cidTenantSite: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      clientId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      displayName: { type: "string", required: true },
      status: { type: "string", required: true, defaultValue: "active" },
      // 原 cidSiteRegistry 的 client 级配置已合并到此表（一个 site = 一个 client）：
      // sub 派生策略与回跳 host 白名单必须归属租户站点，不能留有第二来源。
      subStrategy: { type: "string", required: true, defaultValue: "pairwise" },
      allowlistedRedirectHosts: { type: "string", required: true },
      deletedAt: { type: "date", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["tenantId"] }],
  },
  cidTenantMembership: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      status: { type: "string", required: true, defaultValue: "pending" },
      joinedAt: { type: "date", required: false },
      removedAt: { type: "date", required: false },
    },
    // 不放租户业务 profile（ADR-001）
    indexes: [
      { fields: ["tenantId", "userId"], unique: true },
      { fields: ["userId"] },
    ],
  },
  cidSiteGrant: {
    fields: {
      siteId: {
        type: "string",
        required: true,
        references: { model: "cidTenantSite", field: "id" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      status: { type: "string", required: true, defaultValue: "active" },
      grantedAt: { type: "date", required: true, defaultValue: now },
      revokedAt: { type: "date", required: false },
    },
    // 降为 oauthConsent 的只读投影：不放 roles/claims（ADR-001）
    indexes: [{ fields: ["siteId", "userId"], unique: true }],
  },
  cidTenantPolicy: {
    fields: {
      tenantId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      loginMethodsJson: { type: "string", required: false },
      requireRealEmail: { type: "boolean", required: true, defaultValue: false },
      sessionTtl: { type: "number", required: false },
      claimPolicyJson: { type: "string", required: false },
      silentSso: { type: "string", required: true, defaultValue: "off" },
      subScope: { type: "string", required: true, defaultValue: "tenant" },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  cidSitePolicy: {
    fields: {
      siteId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "cidTenantSite", field: "id" },
      },
      loginMethodsJson: { type: "string", required: false },
      redirectUris: { type: "string", required: false },
      brandingJson: { type: "string", required: false },
      // 可空 = 继承租户；非空 = 覆盖
      silentSso: { type: "string", required: false },
      subScope: { type: "string", required: false },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  cidClientAdminGrant: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      grantedBy: { type: "string", required: true },
      revokedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["clientId", "userId"], unique: true }],
  },
  cidClientUserBlock: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      blockedBy: { type: "string", required: true },
      reason: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      revokedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["clientId", "userId"], unique: true }],
  },
  cidLoginMethod: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      method: { type: "string", required: true },
      enabled: { type: "boolean", required: true, defaultValue: false },
      configJson: { type: "string", required: false },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["clientId", "method"], unique: true }],
  },
  /**
   * 安全事件 outbox：有意不对 clientId 声明 on delete cascade 外键，
   * 确保站点注销或删除后仍完整保留事件投递审计记录。
   */
  cidEventOutbox: {
    fields: {
      eventType: { type: "string", required: true },
      clientId: { type: "string", required: true },
      payloadJson: { type: "string", required: true },
      attempts: { type: "number", required: true, defaultValue: 0 },
      nextAttemptAt: { type: "date", required: true, defaultValue: now },
      status: { type: "string", required: true, defaultValue: "pending" },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["status", "nextAttemptAt"] }],
  },
  cidEventReceipt: {
    fields: {
      outboxId: {
        type: "string",
        required: true,
        references: { model: "cidEventOutbox", field: "id" },
      },
      clientId: { type: "string", required: true },
      status: { type: "string", required: true },
      latencyMs: { type: "number", required: false },
      receivedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["outboxId"] }],
  },
  cidDeletedIdentityTombstone: {
    fields: {
      identifierType: { type: "string", required: true },
      identifierHmac: { type: "string", unique: true, required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
      expiresAt: { type: "date", required: true },
    },
  },
} as const;

export function zephAuthPlugin(): BetterAuthPlugin {
  return {
    id: "zeph-auth",
    schema: zephSchema,
    endpoints: {},
    hooks: { before: [], after: [] },
  };
}

export type ZephAuthPluginType = ReturnType<typeof zephAuthPlugin>;

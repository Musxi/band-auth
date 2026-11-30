/**
 * @zeph/zeph-auth-plugin — 自有插件，承载治理差异（§5.8 / PLAN v1.6 P2）
 *
 * 边界纪律：
 * - 只通过官方 BetterAuthPlugin 契约扩展（endpoints / schema / onRequest / hooks）
 * - 不改 Better Auth 核心；端点统一前缀 /zeph/
 * - 自定义表统一 cid_ 前缀；不把平台领域模型塞进 user 扩展字段
 * - 协议层（PKCE/JWKS/back-channel/pairwise/prompt=none）用
 *   @better-auth/oauth-provider 原生能力，不在本插件重造
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { writeAuditLog } from "./audit.ts";
import { buildZephEndpoints } from "./endpoints.ts";
import {
  getClientIp,
  parseBasicCredentials,
  validateWriteOrigin,
  type GenericAdapter,
  type ZephAuthPluginOptions,
} from "./security.ts";

const now = () => new Date();

/**
 * 自建表（cid_ 前缀）。Better Auth core 表与 oauthClient/twoFactor 等由官方插件生成，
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
      domain: { type: "string", required: false },
      logoUrl: { type: "string", required: false },
      contactEmail: { type: "string", required: false },
      verified: { type: "boolean", required: true, defaultValue: false },
      requireRealEmail: { type: "boolean", required: true, defaultValue: false },
      allowedEmailDomainsJson: { type: "string", required: false },
      introspectionMode: { type: "string", required: true, defaultValue: "off" },
      secretOverlapExpiresAt: { type: "date", required: false },
      deletedAt: { type: "date", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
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
  cidPlatformPolicy: {
    fields: {
      policyKey: { type: "string", unique: true, required: true },
      loginMethodsJson: { type: "string", required: true },
      requireRealEmail: { type: "boolean", required: true, defaultValue: false },
      sessionTtl: { type: "number", required: true, defaultValue: 900 },
      silentSso: { type: "string", required: true, defaultValue: "off" },
      subScope: { type: "string", required: true, defaultValue: "tenant" },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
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
      requireRealEmail: { type: "boolean", required: false },
      sessionTtl: { type: "number", required: false },
      claimPolicyJson: { type: "string", required: false },
      // 可空 = 继承租户；非空 = 覆盖
      silentSso: { type: "string", required: false },
      subScope: { type: "string", required: false },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
  },
  cidTenantAdmin: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      siteId: {
        type: "string",
        required: false,
        references: { model: "cidTenantSite", field: "id" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      role: { type: "string", required: true },
      grantedBy: { type: "string", required: true },
      revokedAt: { type: "date", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["tenantId", "userId"] }, { fields: ["userId"] }],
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
      visibleFieldsJson: { type: "string", required: false },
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
  cidPreviewTicket: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      siteId: {
        type: "string",
        required: true,
        references: { model: "cidTenantSite", field: "id" },
      },
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      issuer: { type: "string", required: true },
      redirectUri: { type: "string", required: true },
      requestedBy: { type: "string", required: true },
      status: { type: "string", required: true, defaultValue: "pending" },
      verifiedAt: { type: "date", required: false },
      expiresAt: { type: "date", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["siteId"] }, { fields: ["clientId"] }],
  },
  cidClaimDefinition: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      claimName: { type: "string", required: true },
      valueType: { type: "string", required: true, defaultValue: "string" },
      maxLength: { type: "number", required: true, defaultValue: 1024 },
      tenantWritable: { type: "boolean", required: true, defaultValue: false },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["clientId", "claimName"], unique: true }],
  },
  cidUserSiteClaim: {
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
      claimName: { type: "string", required: true },
      valueJson: { type: "string", required: true },
      source: { type: "string", required: true, defaultValue: "platform" },
      updatedBy: { type: "string", required: false },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["clientId", "userId", "claimName"], unique: true }],
  },
  cidAdminStepUp: {
    fields: {
      sessionId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "session", field: "id" },
      },
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      verifiedAt: { type: "date", required: true, defaultValue: now },
      expiresAt: { type: "date", required: true },
    },
    indexes: [{ fields: ["userId"] }],
  },
  cidBlindMatchQuota: {
    fields: {
      clientId: {
        type: "string",
        required: true,
        references: { model: "oauthClient", field: "clientId" },
      },
      dayKey: { type: "string", required: true },
      count: { type: "number", required: true, defaultValue: 0 },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["clientId", "dayKey"], unique: true }],
  },
  /**
   * 审计日志（FR-B29）：只读追加，不设级联删除外键以确保租户/站点删除后审计完整留存。
   */
  cidAuditLog: {
    fields: {
      actorId: { type: "string", required: false },
      actorRole: { type: "string", required: false },
      action: { type: "string", required: true },
      tenantId: { type: "string", required: false },
      siteId: { type: "string", required: false },
      targetType: { type: "string", required: true },
      targetId: { type: "string", required: false },
      result: { type: "string", required: true },
      reason: { type: "string", required: false },
      targetSnapshotJson: { type: "string", required: false },
      ipHash: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [
      { fields: ["createdAt"] },
      { fields: ["tenantId", "createdAt"] },
      { fields: ["siteId", "createdAt"] },
      { fields: ["actorId", "createdAt"] },
    ],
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

const M2M_BASIC_PATHS_RE = /^\/zeph\/sites\/[^/]+\/(?:claims|blind-match)\/?$/;

export function zephAuthPlugin(options: ZephAuthPluginOptions = {}): BetterAuthPlugin {
  return {
    id: "zeph-auth",
    schema: zephSchema,
    endpoints: buildZephEndpoints(options),
    async onRequest(request, ctx) {
      const url = new URL(request.url);
      if (!url.pathname.startsWith("/zeph/")) return;

      const method = request.method.toUpperCase();
      if (method === "GET" || method === "HEAD") return;

      // 机对机 HTTP Basic 认证端点（FR-B44 claims / FR-B24 blind-match）豁免浏览器 Origin 头
      if (M2M_BASIC_PATHS_RE.test(url.pathname) && parseBasicCredentials(request.headers)) {
        return;
      }

      const originCheck = validateWriteOrigin(request.headers, options, request.url);
      if (!originCheck.ok) {
        await writeAuditLog(ctx.adapter as unknown as GenericAdapter, {
          action: "security.origin_check",
          targetType: "http_request",
          targetId: `${method} ${url.pathname}`,
          result: "denied",
          reason: originCheck.reason,
          ipAddress: getClientIp(request.headers),
        }).catch(() => {});

        return {
          response: new Response(
            JSON.stringify({
              error: "invalid_origin",
              errorDescription: "写请求来源校验失败（Origin / Sec-Fetch-Site 不被信任）",
            }),
            {
              status: 403,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store",
              },
            },
          ),
        };
      }
      return;
    },
    hooks: { before: [], after: [] },
  };
}

export type ZephAuthPluginType = ReturnType<typeof zephAuthPlugin>;
export type { ZephAuthPluginOptions } from "./security.ts";
export {
  derivePairwiseSub,
  encodeDualSecret,
  encryptTotpSecret,
  generateTotpCode,
  generateTotpSecret,
  parseDualSecret,
  resolveSectorIdentifier,
  sha256Base64Url,
  verifyStoredClientSecretValue,
  verifyTotpCode,
} from "./crypto.ts";
export {
  ALL_LOGIN_METHODS,
  DEFAULT_PLATFORM_POLICY,
  assertValidLoginMethods,
  isPrivateOrReservedHost,
  normalizePreviewConfig,
  resolveEffectivePolicy,
  validateOptionalHttpsUrl,
  validateRedirectUris,
} from "./policy.ts";
export { sanitizeAuditSnapshot } from "./audit.ts";

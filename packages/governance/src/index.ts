/**
 * @idp/governance — 自有插件，承载平台治理差异（§5.8 / PLAN v1.6 P2）
 *
 * 边界纪律：
 * - 只通过官方 BetterAuthPlugin 契约扩展（endpoints / schema / onRequest / hooks）
 * - 不改 Better Auth 核心；端点统一前缀 /platform/
 * - 自定义表统一 cid_ 前缀；不把平台领域模型塞进 user 扩展字段
 * - 协议层（PKCE/JWKS/back-channel/pairwise/prompt=none）用
 *   @better-auth/oauth-provider 原生能力，不在本插件重造
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import { writeAuditLog } from "./audit.ts";
import { isSyntheticEmailAddress, sha256Base64Url } from "./crypto.ts";
import { buildGovernanceEndpoints } from "./endpoints.ts";
import {
  activatePendingMemberships,
  enqueueUserSecurityEvents,
  ensureTenantMembership,
  getTombstoneSecret,
  isEmailAllowedByDomains,
  isIdentifierTombstoned,
  isUserBlockedForSite,
  parseSiteAllowedEmailDomains,
  resolveSiteRequireRealEmail,
  revokeUserAccessTokens,
  revokeUserSessionsInD1,
} from "./lifecycle.ts";
import {
  buildP4PublicAndAdminEndpoints,
  checkAndConsumeSmsQuota,
  checkEmailIsSyntheticUser,
  checkHibpCompromisedPassword,
  isMethodAllowedByRuntimeConfig,
  isReservedUsername,
  recordDeniedLoginMethodAudit,
  resolveRequestedLoginDescriptor,
} from "./p4-policy-enforcement.ts";
import {
  getClientIp,
  parseBasicCredentials,
  resolveActorAccess,
  resolveAuthenticatedSession,
  validateWriteOrigin,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";
import { buildUpgradeEndpoints } from "./upgrade-endpoints.ts";

const now = () => new Date();

/**
 * 自建表（cid_ 前缀）。Better Auth core 表与 oauthClient/twoFactor 等由官方插件生成，
 * 本插件只声明平台差异表。字段口径见 PRD §10.2。
 *
 * 注意：Better Auth 的字段默认 required=true，可选字段必须显式 required:false。
 */
export const governanceSchema = {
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
      wechatAllowOpenidFallback: { type: "boolean", required: true, defaultValue: false },
      anonymousEnabled: { type: "boolean", required: true, defaultValue: false },
      securityConfigJson: { type: "string", required: false },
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
  /** 账号注销冷静期申请表（FR-B09）：默认 7 天冷静期，期内可撤销，到期由 Cron 删除并写墓碑 */
  cidAccountDeletionRequest: {
    fields: {
      userId: {
        type: "string",
        unique: true,
        required: true,
        references: { model: "user", field: "id" },
      },
      status: { type: "string", required: true, defaultValue: "cooling_down" },
      reason: { type: "string", required: false },
      requestedAt: { type: "date", required: true, defaultValue: now },
      scheduledDeleteAt: { type: "date", required: true },
      cancelledAt: { type: "date", required: false },
      completedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["status", "scheduledDeleteAt"] }],
  },
  /** 更改邮箱确认与撞库合并申请表（FR-B37a / FR-B62）：撞库不静默覆盖，必须本人确认 */
  cidEmailChangeRequest: {
    fields: {
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      currentEmail: { type: "string", required: true },
      newEmail: { type: "string", required: true },
      conflictUserId: { type: "string", required: false },
      tokenHash: { type: "string", unique: true, required: true },
      status: { type: "string", required: true, defaultValue: "pending" },
      expiresAt: { type: "date", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
      confirmedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["userId"] }],
  },
  /** 短信 OTP 发送冷却与单日配额表（P4 / TC-P4-08） */
  cidSmsQuota: {
    fields: {
      phoneHash: { type: "string", required: true },
      dayKey: { type: "string", required: true },
      count: { type: "number", required: true, defaultValue: 0 },
      lastSentAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["phoneHash", "dayKey"], unique: true }],
  },
  /** 跨 Provider 同邮箱防隐式合并认领记录表（P4 / TC-P4-04） */
  cidAccountClaim: {
    fields: {
      userId: {
        type: "string",
        required: true,
        references: { model: "user", field: "id" },
      },
      providerId: { type: "string", required: true },
      email: { type: "string", required: true },
      status: { type: "string", required: true, defaultValue: "pending" },
      expiresAt: { type: "date", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
      resolvedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["userId"] }],
  },
  /** 企业 SSO 租户授权绑定表（P5 / TC-P5-05） */
  cidSsoTenantBinding: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      providerId: { type: "string", required: true, unique: true },
      organizationId: { type: "string", required: false },
      enabled: { type: "boolean", required: true, defaultValue: true },
      createdBy: { type: "string", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
    },
    indexes: [{ fields: ["tenantId"] }],
  },
  /** 企业 SCIM 2.0 租户级 Bearer 令牌与连接绑定表（P5 / TC-P5-06） */
  cidScimTenantToken: {
    fields: {
      tenantId: {
        type: "string",
        required: true,
        references: { model: "cidTenant", field: "id" },
      },
      connectionId: { type: "string", required: true },
      tokenHash: { type: "string", required: true, unique: true },
      tokenPrefix: { type: "string", required: true },
      scopesJson: { type: "string", required: true },
      enabled: { type: "boolean", required: true, defaultValue: true },
      createdBy: { type: "string", required: true },
      createdAt: { type: "date", required: true, defaultValue: now },
      revokedAt: { type: "date", required: false },
    },
    indexes: [{ fields: ["tenantId", "connectionId"] }],
  },
  /** P6 管理后台一键升级与自动校验任务台账表 */
  cidUpgradeRun: {
    fields: {
      fromVersion: { type: "string", required: true },
      toVersion: { type: "string", required: true },
      status: { type: "string", required: true, defaultValue: "queued" },
      branchName: { type: "string", required: true },
      prNumber: { type: "number", required: false },
      prUrl: { type: "string", required: false },
      reusedRenovatePr: { type: "boolean", required: true, defaultValue: false },
      workflowRunId: { type: "string", required: false },
      headSha: { type: "string", required: false },
      triggeredBy: { type: "string", required: true },
      triggeredReason: { type: "string", required: true },
      bypassCooldown: { type: "boolean", required: true, defaultValue: false },
      approvedBy: { type: "string", required: false },
      approvedAt: { type: "date", required: false },
      acknowledgedSchemaDiff: { type: "boolean", required: true, defaultValue: false },
      checksJson: { type: "string", required: true },
      schemaDiffSql: { type: "string", required: false },
      hasDestructiveDdl: { type: "boolean", required: true, defaultValue: false },
      oidcJtiUsed: { type: "string", required: false },
      errorMessage: { type: "string", required: false },
      createdAt: { type: "date", required: true, defaultValue: now },
      updatedAt: { type: "date", required: true, defaultValue: now },
      expiresAt: { type: "date", required: true },
    },
    indexes: [{ fields: ["status", "createdAt"] }, { fields: ["toVersion", "createdAt"] }],
  },
} as const;

const M2M_BASIC_PATHS_RE = /^\/platform\/sites\/[^/]+\/(?:claims|blind-match)\/?$/;
const UPGRADE_OIDC_SYNC_PATH_RE = /^\/platform\/upgrades\/[^/]+\/sync\/?$/;

interface ResolvedSiteInfo {
  id: string;
  tenantId: string;
  clientId: string;
  allowedEmailDomainsJson?: string | null;
  requireRealEmail?: boolean | number | null;
}

function parseOAuthQueryParams(raw: unknown): URLSearchParams | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const cleaned = raw.trim().replace(/^\?/, "");
    return new URLSearchParams(cleaned);
  } catch {
    return null;
  }
}

async function resolveSiteForRequest(
  adapter: GenericAdapter,
  req: Request | undefined,
  body?: Record<string, unknown> | null,
): Promise<ResolvedSiteInfo | null> {
  const url = req ? new URL(req.url) : null;
  const oauthParams = parseOAuthQueryParams(body?.oauth_query);
  const clientId =
    (typeof body?.clientId === "string" ? body.clientId.trim() : "") ||
    (typeof body?.client_id === "string" ? body.client_id.trim() : "") ||
    oauthParams?.get("client_id")?.trim() ||
    url?.searchParams.get("client_id")?.trim() ||
    url?.searchParams.get("clientId")?.trim() ||
    req?.headers.get("x-idp-client-id")?.trim() ||
    "";

  if (clientId) {
    return adapter.findOne<ResolvedSiteInfo>({
      model: "cidTenantSite",
      where: [{ field: "clientId", value: clientId }],
    });
  }

  const tenantSlug =
    (typeof body?.tenantSlug === "string" ? body.tenantSlug.trim() : "") ||
    (typeof body?.tenant === "string" ? body.tenant.trim() : "") ||
    oauthParams?.get("tenant")?.trim() ||
    oauthParams?.get("tenantSlug")?.trim() ||
    url?.searchParams.get("tenant")?.trim() ||
    url?.searchParams.get("tenantSlug")?.trim() ||
    req?.headers.get("x-idp-tenant")?.trim() ||
    "";

  if (tenantSlug) {
    const tenant = await adapter.findOne<{ id: string }>({
      model: "cidTenant",
      where: [{ field: "slug", value: tenantSlug }],
    });
    if (tenant) {
      return adapter.findOne<ResolvedSiteInfo>({
        model: "cidTenantSite",
        where: [{ field: "tenantId", value: tenant.id }],
      });
    }
  }

  return null;
}

async function upsertActiveSiteGrant(
  adapter: GenericAdapter,
  siteId: string,
  userId: string,
): Promise<void> {
  const existing = await adapter.findOne<{ id: string; status: string }>({
    model: "cidSiteGrant",
    where: [
      { field: "siteId", value: siteId },
      { field: "userId", value: userId },
    ],
  });
  const nowDate = new Date();
  if (existing) {
    if (existing.status !== "active") {
      await adapter.update({
        model: "cidSiteGrant",
        where: [{ field: "id", value: existing.id }],
        update: { status: "active", grantedAt: nowDate, revokedAt: null },
      });
    }
  } else {
    await adapter.create({
      model: "cidSiteGrant",
      data: {
        siteId,
        userId,
        status: "active",
        grantedAt: nowDate,
        revokedAt: null,
      },
    });
  }
}

/**
 * 统一站点 OIDC 访问控制守卫（覆写 /oauth2/authorize、/oauth2/continue、/oauth2/consent、
 * 带 oauth_query 的 /sign-in/email 及 /oauth2/token 换票全链路，彻底防绕过）。
 */
async function enforceSiteAccessForUser(
  adapter: GenericAdapter,
  user: { id: string; email: string; emailVerified?: boolean | number | null; banned?: boolean | number | null },
  site: ResolvedSiteInfo,
  opts: { ensureMembership?: boolean } = {},
): Promise<void> {
  if (Boolean(user.banned)) {
    throw APIError.fromStatus("FORBIDDEN", {
      code: "ACCOUNT_BANNED",
      message: "当前账号已被全局封禁，禁止访问",
    });
  }

  const synthetic = isSyntheticEmailAddress(user.email);
  const verified = Boolean(user.emailVerified);

  if (opts.ensureMembership !== false) {
    await ensureTenantMembership(adapter, {
      tenantId: site.tenantId,
      userId: user.id,
      emailVerified: verified,
      isSynthetic: synthetic,
    });
  }

  // 1. 租户级 / 站点级阻断拦截（FR-B47）
  const block = await isUserBlockedForSite(adapter, {
    userId: user.id,
    tenantId: site.tenantId,
    clientId: site.clientId,
  });
  if (block.blocked) {
    throw APIError.fromStatus("FORBIDDEN", {
      code: "TENANT_BLOCKED",
      message: "当前账号在该租户或站点已被阻断访问",
    });
  }

  // 2. 真实邮箱未验证不得授权（FR-B02）
  if (!synthetic && !verified) {
    throw APIError.fromStatus("FORBIDDEN", {
      code: "EMAIL_NOT_VERIFIED",
      message: "邮箱尚未验证，请先完成邮箱验证后再授权访问",
    });
  }

  // 3. 合成邮箱在要求真实邮箱的站点被拦截（FR-B37a）
  if (synthetic) {
    const requireReal = await resolveSiteRequireRealEmail(
      adapter,
      site.id,
      site.tenantId,
      site.requireRealEmail,
    );
    if (requireReal) {
      throw APIError.fromStatus("FORBIDDEN", {
        code: "REAL_EMAIL_REQUIRED",
        message: "该站点要求绑定已验证的真实邮箱后方可访问",
      });
    }
  } else {
    // 4. 站点邮箱域白名单（FR-B05）
    const allowedDomains = parseSiteAllowedEmailDomains(site.allowedEmailDomainsJson);
    if (!isEmailAllowedByDomains(user.email, allowedDomains)) {
      throw APIError.fromStatus("FORBIDDEN", {
        code: "EMAIL_DOMAIN_NOT_ALLOWED",
        message: "当前账号邮箱域名不在该站点允许的白名单范围内",
      });
    }
  }
}

async function readTokenRequestFields(
  ctxBody: unknown,
  req: Request | undefined,
): Promise<{ grantType: string; code: string }> {
  if (ctxBody && typeof ctxBody === "object" && !Array.isArray(ctxBody)) {
    const rec = ctxBody as Record<string, unknown>;
    const grantType = typeof rec.grant_type === "string" ? rec.grant_type.trim() : "";
    const code = typeof rec.code === "string" ? rec.code.trim() : "";
    if (grantType || code) return { grantType, code };
  }
  if (!req) return { grantType: "", code: "" };
  try {
    const ct = (req.headers.get("content-type") ?? "").toLowerCase();
    if (ct.includes("application/json")) {
      const parsed = (await req.clone().json()) as Record<string, unknown>;
      return {
        grantType: typeof parsed.grant_type === "string" ? parsed.grant_type.trim() : "",
        code: typeof parsed.code === "string" ? parsed.code.trim() : "",
      };
    }
    const text = await req.clone().text();
    const params = new URLSearchParams(text);
    return {
      grantType: params.get("grant_type")?.trim() ?? "",
      code: params.get("code")?.trim() ?? "",
    };
  } catch {
    return { grantType: "", code: "" };
  }
}

export function governancePlugin(options: GovernancePluginOptions = {}): BetterAuthPlugin {
  const pairwiseSecret = options.pairwiseSecret || "";

  return {
    id: "governance",
    schema: governanceSchema,
    init(ctx) {
      // Cloudflare D1 无原生跨 await 交互事务；为官方 @better-auth/scim 提供请求内串行事务桥接
      const cfg = (
        ctx.adapter as {
          options?: { adapterConfig?: { transaction?: unknown } };
        }
      )?.options?.adapterConfig;
      if (cfg && typeof cfg.transaction !== "function" && options.capabilities?.scim) {
        cfg.transaction = async <R>(cb: (trx: typeof ctx.adapter) => Promise<R>): Promise<R> =>
          cb(ctx.adapter);
      }
    },
    endpoints: {
      ...buildGovernanceEndpoints(options),
      ...buildP4PublicAndAdminEndpoints(options),
      ...buildUpgradeEndpoints(options),
    },
    async onRequest(request, ctx) {
      const url = new URL(request.url);
      if (!url.pathname.startsWith("/platform/")) return;

      const method = request.method.toUpperCase();
      if (method === "GET" || method === "HEAD") return;

      // 机对机 HTTP Basic 认证端点（FR-B44 claims / FR-B24 blind-match）豁免浏览器 Origin 头
      if (M2M_BASIC_PATHS_RE.test(url.pathname) && parseBasicCredentials(request.headers)) {
        return;
      }

      // GitHub Actions OIDC JWT 状态回写端点豁免浏览器 Origin 头（由端点内 RS256/ES256 验签 + jti 防重放守卫）
      const authHeader = request.headers.get("authorization")?.trim() || "";
      if (
        UPGRADE_OIDC_SYNC_PATH_RE.test(url.pathname) &&
        authHeader.toLowerCase().startsWith("bearer ")
      ) {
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
    hooks: {
      before: [
        // 1. 注册前置守卫：禁注保留域、墓碑防复活、站点邮箱域白名单（FR-B01 / FR-B05 / FR-B09 / FR-B37a）
        {
          matcher: (ctx) => ctx.path === "/sign-up/email",
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const ipAddress = getClientIp(ctx.headers ?? ctx.request?.headers);

            if (isSyntheticEmailAddress(rawEmail)) {
              await writeAuditLog(adapter, {
                action: "account.signup.blocked",
                targetType: "email",
                result: "denied",
                reason: "reserved_email_domain",
                ipAddress,
              }).catch(() => {});
              throw APIError.fromStatus("BAD_REQUEST", {
                code: "RESERVED_EMAIL_DOMAIN",
                message: "禁止注册平台保留合成邮箱域（@no-reply.idp.internal）",
              });
            }

            // FR-B57 fail closed：开启邮箱验证但发信通道未配置时拒绝注册并写审计，防止 Better Auth 吞发信异常
            if (options.mailerConfigured === false && options.capabilities?.emailVerification !== false) {
              await writeAuditLog(adapter, {
                actorId: "system:mailer",
                actorRole: "system",
                action: "mail.send",
                targetType: "mail",
                targetId: "verify_email",
                result: "error",
                reason: "mailer_not_configured",
                snapshot: rawEmail ? { email: rawEmail } : undefined,
                ipAddress,
              }).catch(() => {});
              throw APIError.fromStatus("SERVICE_UNAVAILABLE", {
                code: "MAIL_SERVICE_UNAVAILABLE",
                message: "发信服务未配置，无法发送验证邮件，已拒绝注册",
              });
            }

            const secret = getTombstoneSecret(options, String(ctx.context.secret || ""));
            if (rawEmail && secret) {
              const tomb = await isIdentifierTombstoned(adapter, {
                identifierType: "email",
                rawValue: rawEmail,
                secret,
              });
              if (tomb.tombstoned) {
                await writeAuditLog(adapter, {
                  action: "account.signup.blocked",
                  targetType: "tombstone",
                  result: "denied",
                  reason: "identity_tombstoned",
                  snapshot: { expiresAt: tomb.expiresAt },
                  ipAddress,
                }).catch(() => {});
                throw APIError.fromStatus("FORBIDDEN", {
                  code: "IDENTITY_TOMBSTONED",
                  message: "该邮箱处于 365 天注销墓碑保护期，禁止重新注册复活",
                });
              }
            }

            // P4：若注册时同时传入 username，拒绝平台保留字
            if (isReservedUsername(body.username)) {
              await writeAuditLog(adapter, {
                action: "account.signup.blocked",
                targetType: "username",
                result: "denied",
                reason: "reserved_username",
                ipAddress,
              }).catch(() => {});
              throw APIError.fromStatus("BAD_REQUEST", {
                code: "RESERVED_USERNAME",
                message: "该用户名属于平台保留字，请更换其他用户名",
              });
            }

            // P4：Test Mock HIBP k-anonymity 泄露密码拦截
            const rawPassword = typeof body.password === "string" ? body.password : "";
            if (rawPassword && options.hibpApiUrl && options.capabilities?.haveIBeenPwned !== false) {
              const compromised = await checkHibpCompromisedPassword(
                rawPassword,
                options.hibpApiUrl,
              );
              if (compromised) {
                throw APIError.fromStatus("BAD_REQUEST", {
                  code: "PASSWORD_COMPROMISED",
                  message: "该密码已在公开泄露库中出现，请更换强度更高的密码",
                });
              }
            }

            // 站点邮箱域白名单校验（FR-B05）
            if (rawEmail) {
              const site = await resolveSiteForRequest(adapter, ctx.request, body);
              if (site) {
                const allowedDomains = parseSiteAllowedEmailDomains(site.allowedEmailDomainsJson);
                if (!isEmailAllowedByDomains(rawEmail, allowedDomains)) {
                  await writeAuditLog(adapter, {
                    action: "account.signup.blocked",
                    tenantId: site.tenantId,
                    siteId: site.id,
                    targetType: "site",
                    targetId: site.id,
                    result: "denied",
                    reason: "email_domain_not_allowed",
                    ipAddress,
                  }).catch(() => {});
                  throw APIError.fromStatus("FORBIDDEN", {
                    code: "EMAIL_DOMAIN_NOT_ALLOWED",
                    message: "当前站点仅允许指定域名邮箱注册",
                  });
                }
              }
            }
          }),
        },

        // 2. 合成邮箱禁止密码登录/找回密码/发验证邮件；未配置发信通道时发信端点严格 fail closed 并落审计（FR-B37a / FR-B57）
        {
          matcher: (ctx) =>
            ctx.path === "/sign-in/email" ||
            ctx.path === "/request-password-reset" ||
            ctx.path === "/send-verification-email",
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const ipAddress = getClientIp(ctx.headers ?? ctx.request?.headers);

            if (isSyntheticEmailAddress(rawEmail)) {
              throw APIError.fromStatus("FORBIDDEN", {
                code: "SYNTHETIC_EMAIL_FORBIDDEN",
                message: "合成占位邮箱不支持邮箱密码登录、发送验证邮件或找回密码",
              });
            }

            if (
              (ctx.path === "/send-verification-email" || ctx.path === "/request-password-reset") &&
              options.mailerConfigured === false
            ) {
              const targetTemplate =
                ctx.path === "/send-verification-email" ? "verify_email" : "reset_password";
              await writeAuditLog(adapter, {
                actorId: "system:mailer",
                actorRole: "system",
                action: "mail.send",
                targetType: "mail",
                targetId: targetTemplate,
                result: "error",
                reason: "mailer_not_configured",
                snapshot: rawEmail ? { email: rawEmail } : undefined,
                ipAddress,
              }).catch(() => {});
              throw APIError.fromStatus("SERVICE_UNAVAILABLE", {
                code: "MAIL_SERVICE_UNAVAILABLE",
                message: "发信服务未配置，无法投递邮件",
              });
            }

            // 登录时若携带 OIDC oauth_query，提前校验目标站点准入策略，防止绕过 /oauth2/authorize 守卫直接签发 code
            if (ctx.path === "/sign-in/email" && typeof body.oauth_query === "string" && rawEmail) {
              const site = await resolveSiteForRequest(adapter, ctx.request, body);
              if (site) {
                const candidate = await adapter.findOne<{
                  id: string;
                  email: string;
                  emailVerified?: boolean | number | null;
                  banned?: boolean | number | null;
                }>({
                  model: "user",
                  where: [{ field: "email", value: rawEmail }],
                });
                if (candidate) {
                  await enforceSiteAccessForUser(adapter, candidate, site, {
                    ensureMembership: false,
                  });
                }
              }
            }
          }),
        },

        // 3. OIDC /oauth2/authorize、/oauth2/continue、/oauth2/consent 前置守卫（FR-B02 / FR-B05 / FR-B47 / FR-B51）
        {
          matcher: (ctx) =>
            ctx.path === "/oauth2/authorize" ||
            ctx.path === "/oauth2/continue" ||
            ctx.path === "/oauth2/consent",
          handler: createAuthMiddleware(async (ctx) => {
            const authCtx = await resolveAuthenticatedSession(ctx as never);
            if (!authCtx) return; // 未登录由 oauthProvider 原生跳转 /login 或 prompt=none 回 login_required

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const site = await resolveSiteForRequest(
              adapter,
              ctx.request,
              (ctx.body as Record<string, unknown> | undefined) ?? null,
            );
            if (!site) return;

            await enforceSiteAccessForUser(adapter, authCtx.user, site, {
              ensureMembership: true,
            });
          }),
        },

        // 4.5 P4 全量登录方式三层策略服务端强制、合成邮箱禁发 OTP/MagicLink、保留字与短信 OTP 熔断
        {
          matcher: (ctx) => {
            if (!ctx.path) return false;
            if (resolveRequestedLoginDescriptor(ctx.path, (ctx.body as Record<string, unknown>) ?? null)) {
              return true;
            }
            return (
              ctx.path === "/email-otp/request-password-reset" ||
              ctx.path === "/phone-number/request-password-reset" ||
              ctx.path === "/change-password" ||
              ctx.path === "/reset-password" ||
              ctx.path === "/passkey/delete-passkey"
            );
          },
          handler: createAuthMiddleware(async (ctx) => {
            const body = ((ctx.body ?? {}) as Record<string, unknown>);
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const headers = ctx.headers ?? ctx.request?.headers;
            const ipAddress = getClientIp(headers);
            const site = await resolveSiteForRequest(adapter, ctx.request, body);

            // A. 三层登录策略与凭据就绪强制（关闭或未配置凭据直调 403 + 审计）
            const descriptor = resolveRequestedLoginDescriptor(ctx.path, body);
            if (descriptor) {
              const allowed = await isMethodAllowedByRuntimeConfig(
                descriptor,
                adapter,
                options,
                site?.clientId ?? null,
              );
              if (!allowed.ok) {
                const methodKey =
                  descriptor.kind === "anonymous" ? "anonymous" : descriptor.method ?? ctx.path;
                await recordDeniedLoginMethodAudit(adapter, headers, {
                  path: ctx.path,
                  methodKey,
                  reason: allowed.reason,
                  clientId: site?.clientId ?? null,
                });
                throw APIError.fromStatus("FORBIDDEN", {
                  code: "LOGIN_METHOD_DISABLED",
                  message: allowed.message,
                });
              }
            }

            // B. 用户名保留字黑名单（TC-P4-07）
            if (ctx.path === "/is-username-available" || ctx.path === "/sign-in/username") {
              if (ctx.path === "/is-username-available" && isReservedUsername(body.username)) {
                throw APIError.fromStatus("BAD_REQUEST", {
                  code: "RESERVED_USERNAME",
                  message: "该用户名属于平台保留字，禁止注册",
                });
              }
            }

            // C. 合成邮箱拦截 Email OTP / Magic Link（TC-P4-10：绝不发信）
            if (
              ctx.path === "/email-otp/send-verification-otp" ||
              ctx.path === "/sign-in/email-otp" ||
              ctx.path === "/email-otp/request-password-reset" ||
              ctx.path === "/sign-in/magic-link"
            ) {
              const targetEmail =
                typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
              if (await checkEmailIsSyntheticUser(adapter, targetEmail)) {
                throw APIError.fromStatus("FORBIDDEN", {
                  code: "SYNTHETIC_EMAIL_FORBIDDEN",
                  message: "合成占位邮箱不支持 Email OTP 或 Magic Link 登录",
                });
              }
              if (
                (ctx.path === "/email-otp/send-verification-otp" ||
                  ctx.path === "/email-otp/request-password-reset" ||
                  ctx.path === "/sign-in/magic-link") &&
                options.mailerConfigured === false
              ) {
                throw APIError.fromStatus("SERVICE_UNAVAILABLE", {
                  code: "MAIL_SERVICE_UNAVAILABLE",
                  message: "发信服务未配置，无法投递登录邮件",
                });
              }
            }

            // D. 手机 OTP 墓碑阻断 + 60s 冷却 + 单日总量熔断（TC-P4-08）
            if (
              ctx.path === "/phone-number/send-otp" ||
              ctx.path === "/phone-number/request-password-reset"
            ) {
              const phoneNumber =
                typeof body.phoneNumber === "string" ? body.phoneNumber.trim() : "";
              if (!phoneNumber) {
                throw APIError.fromStatus("BAD_REQUEST", {
                  code: "INVALID_PHONE_NUMBER",
                  message: "请输入有效手机号",
                });
              }
              const secret = getTombstoneSecret(options, String(ctx.context.secret || ""));
              if (secret) {
                const tomb = await isIdentifierTombstoned(adapter, {
                  identifierType: "phone",
                  rawValue: phoneNumber,
                  secret,
                });
                if (tomb.tombstoned) {
                  throw APIError.fromStatus("FORBIDDEN", {
                    code: "IDENTITY_TOMBSTONED",
                    message: "该手机号处于 365 天注销墓碑保护期，禁止使用",
                  });
                }
              }
              await checkAndConsumeSmsQuota(adapter, {
                phoneNumber,
                secret: secret || getClientIp(headers) || "band-auth-sms",
                cooldownSeconds: options.smsCooldownSeconds ?? 60,
                dailyLimit: options.smsDailyLimit ?? 5,
              });
            }

            // E. HIBP Mock 检查（改密/重置密码）
            if (
              (ctx.path === "/change-password" || ctx.path === "/reset-password") &&
              options.hibpApiUrl &&
              options.capabilities?.haveIBeenPwned !== false
            ) {
              const newPwd =
                typeof body.newPassword === "string" ? body.newPassword : "";
              if (newPwd && (await checkHibpCompromisedPassword(newPwd, options.hibpApiUrl))) {
                throw APIError.fromStatus("BAD_REQUEST", {
                  code: "PASSWORD_COMPROMISED",
                  message: "该密码已在公开泄露库中出现，请更换强度更高的密码",
                });
              }
            }

            // F. 删除最后一种 Passkey/凭证防锁死提示
            if (ctx.path === "/passkey/delete-passkey") {
              const authCtx = await resolveAuthenticatedSession(ctx as never);
              if (authCtx) {
                const [accounts, passkeys] = await Promise.all([
                  adapter.findMany<{ id: string }>({
                    model: "account",
                    where: [{ field: "userId", value: authCtx.user.id }],
                    limit: 50,
                  }),
                  adapter.findMany<{ id: string }>({
                    model: "passkey",
                    where: [{ field: "userId", value: authCtx.user.id }],
                    limit: 50,
                  }),
                ]);
                if (accounts.length === 0 && passkeys.length <= 1) {
                  await writeAuditLog(adapter, {
                    actorId: authCtx.user.id,
                    actorRole: "user",
                    action: "account.passkey.delete_blocked",
                    targetType: "passkey",
                    result: "denied",
                    reason: "last_login_method_cannot_unlink",
                    ipAddress,
                  }).catch(() => {});
                  throw APIError.fromStatus("CONFLICT", {
                    code: "last_login_method_cannot_unlink",
                    message: "至少保留一种登录方式（或先绑定邮箱密码与 2FA）后方可删除最后一个 Passkey",
                  });
                }
              }
            }
          }),
        },

        // 4. OIDC /oauth2/token 换票实时二次复核：防止签发 code 后在换票前被全局封禁或租户阻断的竞态绕过（FR-B47）
        {
          matcher: (ctx) => ctx.path === "/oauth2/token",
          handler: createAuthMiddleware(async (ctx) => {
            const { grantType, code } = await readTokenRequestFields(ctx.body, ctx.request);
            if (grantType !== "authorization_code" || !code) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const codeHash = await sha256Base64Url(code);
            const verification = await adapter.findOne<{
              id: string;
              value: string;
            }>({
              model: "verification",
              where: [{ field: "identifier", value: codeHash }],
            });
            if (!verification?.value) return;

            let parsed: { type?: string; userId?: string; query?: { client_id?: string } } | null =
              null;
            try {
              parsed = JSON.parse(verification.value) as {
                type?: string;
                userId?: string;
                query?: { client_id?: string };
              };
            } catch {
              return;
            }
            if (!parsed || parsed.type !== "authorization_code" || !parsed.userId) return;

            const clientId = parsed.query?.client_id?.trim() || "";
            const [user, site] = await Promise.all([
              adapter.findOne<{
                id: string;
                email: string;
                emailVerified?: boolean | number | null;
                banned?: boolean | number | null;
              }>({
                model: "user",
                where: [{ field: "id", value: parsed.userId }],
              }),
              clientId
                ? adapter.findOne<ResolvedSiteInfo>({
                    model: "cidTenantSite",
                    where: [{ field: "clientId", value: clientId }],
                  })
                : Promise.resolve(null),
            ]);

            if (!user || Boolean(user.banned)) {
              await adapter.delete({
                model: "verification",
                where: [{ field: "id", value: verification.id }],
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                error: "access_denied",
                code: "ACCOUNT_BANNED",
                message: "账号已失效或已被全局封禁，拒绝签发令牌",
              });
            }

            if (site) {
              try {
                await enforceSiteAccessForUser(adapter, user, site, { ensureMembership: true });
                await upsertActiveSiteGrant(adapter, site.id, user.id).catch(() => {});
              } catch (err) {
                // 销毁已失效授权码防止重放
                await adapter.delete({
                  model: "verification",
                  where: [{ field: "id", value: verification.id }],
                }).catch(() => {});
                throw err;
              }
            }
          }),
        },

        // P5-1. 禁止绕过治理直接调用内置 /admin/impersonate-user，强制经 /platform/admin/impersonate 完成 2FA + reason + 审计
        {
          matcher: (ctx) => ctx.path === "/admin/impersonate-user",
          handler: createAuthMiddleware(async (ctx) => {
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const authCtx = await resolveAuthenticatedSession(ctx as never);
            await writeAuditLog(adapter, {
              actorId: authCtx?.user.id ?? null,
              actorRole: authCtx?.user.role ?? "anonymous",
              action: "admin.impersonate_bypass_blocked",
              targetType: "endpoint",
              targetId: ctx.path,
              result: "denied",
              reason: "must_use_platform_impersonate",
              ipAddress: getClientIp(ctx.headers ?? ctx.request?.headers),
            }).catch(() => {});
            throw APIError.fromStatus("FORBIDDEN", {
              code: "STEP_UP_REQUIRED",
              message: "禁止绕过治理直接调用冒充接口，请使用 /platform/admin/impersonate 并完成 2FA step-up",
            });
          }),
        },

        // P5-2. SSO 注册与修改必须具备平台或租户管理员身份（TC-P5-05）
        {
          matcher: (ctx) =>
            ctx.path === "/sso/register" ||
            ctx.path === "/sso/update-provider" ||
            ctx.path === "/sso/delete-provider",
          handler: createAuthMiddleware(async (ctx) => {
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const authCtx = await resolveAuthenticatedSession(ctx as never);
            const headers = ctx.headers ?? ctx.request?.headers;
            if (!authCtx) {
              throw APIError.fromStatus("UNAUTHORIZED", {
                code: "UNAUTHORIZED",
                message: "注册或变更企业 SSO 配置必须先登录管理员账号",
              });
            }
            const actor = await resolveActorAccess(adapter, authCtx.user);
            if (!actor.isPlatformAdmin && !actor.tenantGrants.some((g: { role: string }) => g.role === "tenant_admin")) {
              await writeAuditLog(adapter, {
                actorId: authCtx.user.id,
                actorRole: actor.effectiveRole,
                action: "tenant.sso.manage_denied",
                targetType: "sso_provider",
                result: "denied",
                reason: "admin_required",
                ipAddress: getClientIp(headers),
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                code: "FORBIDDEN",
                message: "仅平台管理员或租户管理员可管理企业 SSO 配置",
              });
            }
          }),
        },

        // P5-3. SSO 登录与回调强制校验 cidSsoTenantBinding 租户授权边界（TC-P5-05）
        {
          matcher: (ctx) =>
            Boolean(
              ctx.path &&
                (ctx.path === "/sign-in/sso" ||
                  ctx.path.startsWith("/sso/callback") ||
                  ctx.path.startsWith("/sso/saml2/sp/acs")),
            ),
          handler: createAuthMiddleware(async (ctx) => {
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const headers = ctx.headers ?? ctx.request?.headers;
            const req = ctx.request;
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const url = req ? new URL(req.url) : null;

            let providerId =
              (typeof body.providerId === "string" ? body.providerId.trim() : "") ||
              url?.searchParams.get("providerId")?.trim() ||
              "";
            if (!providerId && ctx.path) {
              const m = ctx.path.match(/^\/sso\/(?:callback|saml2\/sp\/acs)\/([^/]+)$/);
              if (m?.[1]) providerId = decodeURIComponent(m[1]);
            }

            if (!providerId) return;

            const binding = await adapter.findOne<{
              id: string;
              tenantId: string;
              providerId: string;
              enabled: boolean | number;
            }>({
              model: "cidSsoTenantBinding",
              where: [{ field: "providerId", value: providerId }],
            });

            const site = await resolveSiteForRequest(adapter, req, body);
            const requestedTenantId =
              (typeof body.tenantId === "string" ? body.tenantId.trim() : "") ||
              url?.searchParams.get("tenantId")?.trim() ||
              headers?.get("x-idp-tenant")?.trim() ||
              site?.tenantId ||
              "";

            if (
              !binding ||
              !binding.enabled ||
              (requestedTenantId && binding.tenantId !== requestedTenantId)
            ) {
              await writeAuditLog(adapter, {
                actorRole: "anonymous",
                action: "tenant.sso.blocked",
                tenantId: requestedTenantId || binding?.tenantId || null,
                targetType: "sso_provider",
                targetId: providerId,
                result: "denied",
                reason: !binding
                  ? "sso_tenant_binding_missing"
                  : !binding.enabled
                    ? "sso_tenant_binding_disabled"
                    : "sso_tenant_mismatch",
                ipAddress: getClientIp(headers),
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                code: "TENANT_MISMATCH",
                message: "该企业 SSO 通道未授权当前租户访问或已被停用",
              });
            }
          }),
        },

        // P5-4. SCIM 2.0 请求若显式携带租户头，强制校验与 Bearer 令牌所属租户一致（TC-P5-06）
        {
          matcher: (ctx) => Boolean(ctx.path && ctx.path.startsWith("/scim/v2/")),
          handler: createAuthMiddleware(async (ctx) => {
            const headers = ctx.headers ?? ctx.request?.headers;
            const requestedTenant =
              headers?.get("x-idp-tenant")?.trim() ||
              headers?.get("x-tenant-id")?.trim() ||
              "";
            if (!requestedTenant) return;

            const authHeader = headers?.get("authorization")?.trim() || "";
            if (!authHeader.toLowerCase().startsWith("bearer ")) return;
            const token = authHeader.slice(7).trim();
            if (!token) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const tokenHash = await sha256Base64Url(token);
            const row = await adapter.findOne<{
              tenantId: string;
              enabled: boolean | number;
            }>({
              model: "cidScimTenantToken",
              where: [{ field: "tokenHash", value: tokenHash }],
            });
            if (row && row.enabled && row.tenantId !== requestedTenant) {
              await writeAuditLog(adapter, {
                actorRole: "system",
                action: "tenant.scim.cross_tenant_blocked",
                tenantId: requestedTenant,
                targetType: "scim_connection",
                result: "denied",
                reason: "scim_tenant_mismatch",
                snapshot: { tokenTenantId: row.tenantId, requestedTenant },
                ipAddress: getClientIp(headers),
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                code: "TENANT_MISMATCH",
                message: "SCIM 令牌与目标租户不一致，已拒绝跨租户同步",
              });
            }
          }),
        },
      ],
      after: [
        // 1. 注册成功后写入租户 membership（未验证前为 pending，FR-B02 / FR-B51）
        {
          matcher: (ctx) => ctx.path === "/sign-up/email",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned as { user?: { id?: string; emailVerified?: boolean } } | undefined;
            const userId = returned?.user?.id;
            if (!userId) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const site = await resolveSiteForRequest(
              adapter,
              ctx.request,
              (ctx.body as Record<string, unknown> | undefined) ?? null,
            );
            let tenantId = site?.tenantId ?? "";
            if (!tenantId) {
              const url = ctx.request ? new URL(ctx.request.url) : null;
              const body = (ctx.body ?? {}) as Record<string, unknown>;
              const slug =
                (typeof body.tenantSlug === "string" ? body.tenantSlug.trim() : "") ||
                (typeof body.tenant === "string" ? body.tenant.trim() : "") ||
                url?.searchParams.get("tenant")?.trim() ||
                url?.searchParams.get("tenantSlug")?.trim() ||
                "";
              if (slug) {
                const tenant = await adapter.findOne<{ id: string }>({
                  model: "cidTenant",
                  where: [{ field: "slug", value: slug }],
                });
                tenantId = tenant?.id ?? "";
              }
            }
            if (tenantId) {
              await ensureTenantMembership(adapter, {
                tenantId,
                userId,
                emailVerified: Boolean(returned?.user?.emailVerified),
                isSynthetic: false,
              }).catch(() => {});
            }
          }),
        },

        // 2. 邮箱验证通过后自动将 pending 租户 membership 转为 active（FR-B02 / FR-B51）
        {
          matcher: (ctx) => ctx.path === "/verify-email",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned as
              | { user?: { id?: string; emailVerified?: boolean }; status?: boolean }
              | Response
              | undefined;
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            let userId =
              returned && !(returned instanceof Response) && returned.user?.id
                ? returned.user.id
                : "";

            if (!userId) {
              // 兜底：若 verify-email 返回 302 跳转，查出所有已验证但仍为 pending 的 membership 并激活
              const pendingRows = await adapter.findMany<{ id: string; userId: string }>({
                model: "cidTenantMembership",
                where: [{ field: "status", value: "pending" }],
                limit: 100,
              });
              for (const row of pendingRows) {
                const u = await adapter.findOne<{ id: string; emailVerified?: boolean | number }>({
                  model: "user",
                  where: [{ field: "id", value: row.userId }],
                });
                if (u?.emailVerified) {
                  await activatePendingMemberships(adapter, u.id);
                }
              }
              return;
            }
            await activatePendingMemberships(adapter, userId).catch(() => {});
          }),
        },

        // 3. 合成邮箱全链路隔离：/oauth2/userinfo 严格删除 email 与 email_verified 字段（不返 null，FR-B13 / FR-B37a）
        {
          matcher: (ctx) => ctx.path === "/oauth2/userinfo",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            if (!returned) return;

            if (returned instanceof Response) {
              const ct = (returned.headers.get("content-type") ?? "").toLowerCase();
              if (!ct.includes("application/json")) return;
              const data = (await returned.clone().json().catch(() => null)) as Record<
                string,
                unknown
              > | null;
              if (data && isSyntheticEmailAddress(data.email)) {
                delete data.email;
                delete data.email_verified;
                const headers = new Headers(returned.headers);
                headers.delete("content-length");
                return new Response(JSON.stringify(data), {
                  status: returned.status,
                  statusText: returned.statusText,
                  headers,
                });
              }
              return;
            }

            if (typeof returned === "object" && !Array.isArray(returned)) {
              const record = returned as Record<string, unknown>;
              if (isSyntheticEmailAddress(record.email)) {
                const cleaned = { ...record };
                delete cleaned.email;
                delete cleaned.email_verified;
                return ctx.json(cleaned);
              }
            }
          }),
        },

        // 4. 官方 /change-password 改密成功后：踢其他设备会话、写 password_changed outbox（省略 sid）、发通知邮件
        {
          matcher: (ctx) => ctx.path === "/change-password",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            if (!returned || returned instanceof APIError) return;
            if (returned instanceof Response && returned.status >= 400) return;

            const authCtx = await resolveAuthenticatedSession(ctx as never);
            if (!authCtx) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const revokedOtherSessions = await revokeUserSessionsInD1(
              adapter,
              authCtx.user.id,
              authCtx.session.id,
            );
            await revokeUserAccessTokens(adapter, authCtx.user.id);
            const outboxIds = await enqueueUserSecurityEvents(adapter, {
              userId: authCtx.user.id,
              eventType: "password_changed",
              pairwiseSecret,
              reason: "password_changed",
            });

            if (options.mailer && !isSyntheticEmailAddress(authCtx.user.email)) {
              await options.mailer
                .send({
                  to: authCtx.user.email,
                  template: "password_changed_notice",
                  data: { userName: authCtx.user.name },
                })
                .catch(() => {});
            }

            await writeAuditLog(adapter, {
              actorId: authCtx.user.id,
              actorRole: "user",
              action: "account.password.change",
              targetType: "user",
              targetId: authCtx.user.id,
              result: "success",
              snapshot: {
                revokedOtherSessions,
                outboxEventsEnqueued: outboxIds.length,
              },
              ipAddress: getClientIp(ctx.headers ?? ctx.request?.headers),
            }).catch(() => {});
          }),
        },

        // 5. /oauth2/authorize、/oauth2/continue、/oauth2/consent 签发授权后同步 cidSiteGrant（供自助中心已授权站点与盲匹配实时可见）
        {
          matcher: (ctx) =>
            ctx.path === "/oauth2/authorize" ||
            ctx.path === "/oauth2/continue" ||
            ctx.path === "/oauth2/consent",
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            const location =
              returned instanceof Response
                ? returned.headers.get("location")
                : returned && typeof returned === "object" && "url" in returned
                  ? String((returned as { url?: unknown }).url ?? "")
                  : "";
            if (!location || !location.includes("code=")) return;

            const authCtx = await resolveAuthenticatedSession(ctx as never);
            if (!authCtx) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const site = await resolveSiteForRequest(
              adapter,
              ctx.request,
              (ctx.body as Record<string, unknown> | undefined) ?? null,
            );
            if (!site) return;

            await upsertActiveSiteGrant(adapter, site.id, authCtx.user.id);
          }),
        },

        // 6. OAuth 回调阻止同邮箱隐式合并审计（TC-P4-04）
        {
          matcher: (ctx) => Boolean(ctx.path && ctx.path.startsWith("/callback/")),
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            const headers = ctx.headers ?? ctx.request?.headers;
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const location =
              ctx.context.responseHeaders?.get("location") ||
              (returned instanceof Response
                ? returned.headers.get("location")
                : returned && typeof returned === "object" && "url" in returned
                  ? String((returned as { url?: unknown }).url ?? "")
                  : "");
            if (location && location.includes("account_not_linked")) {
              await writeAuditLog(adapter, {
                actorRole: "anonymous",
                action: "auth.account_linking.blocked",
                targetType: "oauth_callback",
                targetId: ctx.path,
                result: "denied",
                reason: "account_not_linked_claim_required",
                ipAddress: getClientIp(headers),
              }).catch(() => {});
            }
          }),
        },
      ],
    },
  };
}

export type GovernancePluginType = ReturnType<typeof governancePlugin>;
export type { GovernancePluginOptions } from "./security.ts";
export {
  SYNTHETIC_EMAIL_DOMAIN,
  computeTombstoneHmac,
  derivePairwiseSub,
  encodeDualSecret,
  encryptTotpSecret,
  generateTotpCode,
  generateTotpSecret,
  isSyntheticEmailAddress,
  normalizeTombstoneIdentifier,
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
export { sanitizeAuditSnapshot, writeAuditLog } from "./audit.ts";
export {
  RESERVED_USERNAMES,
  SOCIAL_PROVIDERS,
  isReservedUsername,
  loadPlatformPolicyDetails,
} from "./p4-policy-enforcement.ts";
export {
  DEFAULT_AUDIT_RETENTION_DAYS,
  DEFAULT_DELETION_COOLING_OFF_DAYS,
  MAX_AUDIT_RETENTION_DAYS,
  MIN_AUDIT_RETENTION_DAYS,
  TOMBSTONE_RETENTION_DAYS,
  clampAuditRetentionDays,
  computeSubjectForClient,
  enqueueUserSecurityEvents,
  ensureTenantMembership,
  executePermanentUserDeletion,
  getTombstoneSecret,
  isEmailAllowedByDomains,
  isIdentifierTombstoned,
  isUserBlockedForSite,
  upsertTombstone,
} from "./lifecycle.ts";

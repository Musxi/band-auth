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
import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import { writeAuditLog } from "./audit.ts";
import { isSyntheticEmailAddress } from "./crypto.ts";
import { buildZephEndpoints } from "./endpoints.ts";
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
  getClientIp,
  parseBasicCredentials,
  resolveAuthenticatedSession,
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
} as const;

const M2M_BASIC_PATHS_RE = /^\/zeph\/sites\/[^/]+\/(?:claims|blind-match)\/?$/;

async function resolveSiteForRequest(
  adapter: GenericAdapter,
  req: Request | undefined,
  body?: Record<string, unknown> | null,
): Promise<{
  id: string;
  tenantId: string;
  clientId: string;
  allowedEmailDomainsJson?: string | null;
  requireRealEmail?: boolean | number | null;
} | null> {
  const url = req ? new URL(req.url) : null;
  const clientId =
    (typeof body?.clientId === "string" ? body.clientId.trim() : "") ||
    (typeof body?.client_id === "string" ? body.client_id.trim() : "") ||
    url?.searchParams.get("client_id")?.trim() ||
    url?.searchParams.get("clientId")?.trim() ||
    req?.headers.get("x-zeph-client-id")?.trim() ||
    "";

  if (clientId) {
    return adapter.findOne({
      model: "cidTenantSite",
      where: [{ field: "clientId", value: clientId }],
    });
  }

  const tenantSlug =
    (typeof body?.tenantSlug === "string" ? body.tenantSlug.trim() : "") ||
    (typeof body?.tenant === "string" ? body.tenant.trim() : "") ||
    url?.searchParams.get("tenant")?.trim() ||
    url?.searchParams.get("tenantSlug")?.trim() ||
    req?.headers.get("x-zeph-tenant")?.trim() ||
    "";

  if (tenantSlug) {
    const tenant = await adapter.findOne<{ id: string }>({
      model: "cidTenant",
      where: [{ field: "slug", value: tenantSlug }],
    });
    if (tenant) {
      return adapter.findOne({
        model: "cidTenantSite",
        where: [{ field: "tenantId", value: tenant.id }],
      });
    }
  }

  return null;
}

export function zephAuthPlugin(options: ZephAuthPluginOptions = {}): BetterAuthPlugin {
  const pairwiseSecret = options.pairwiseSecret || "";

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
                message: "禁止注册平台保留合成邮箱域（@no-reply.zeph-auth.internal）",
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

        // 2. 合成邮箱禁止走密码登录或找回密码（FR-B37a / FR-B57）
        {
          matcher: (ctx) =>
            ctx.path === "/sign-in/email" || ctx.path === "/request-password-reset",
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
            if (isSyntheticEmailAddress(rawEmail)) {
              throw APIError.fromStatus("FORBIDDEN", {
                code: "SYNTHETIC_EMAIL_FORBIDDEN",
                message: "合成占位邮箱不支持邮箱密码登录或找回密码",
              });
            }
          }),
        },

        // 3. OIDC /oauth2/authorize 前置守卫：租户阻断、未验证邮箱阻断、合成邮箱 requireRealEmail 校验、邮箱域白名单、跨租户 membership（FR-B02 / FR-B05 / FR-B47 / FR-B51）
        {
          matcher: (ctx) => ctx.path === "/oauth2/authorize",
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

            const synthetic = isSyntheticEmailAddress(authCtx.user.email);
            const verified = Boolean(authCtx.user.emailVerified);

            // 跨租户自动写入/同步 cidTenantMembership（未验证前为 pending，已验证为 active，被阻断保持 suspended）
            await ensureTenantMembership(adapter, {
              tenantId: site.tenantId,
              userId: authCtx.user.id,
              emailVerified: verified,
              isSynthetic: synthetic,
            });

            // 1. 租户级阻断拦截（FR-B47）
            const block = await isUserBlockedForSite(adapter, {
              userId: authCtx.user.id,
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
              if (!isEmailAllowedByDomains(authCtx.user.email, allowedDomains)) {
                throw APIError.fromStatus("FORBIDDEN", {
                  code: "EMAIL_DOMAIN_NOT_ALLOWED",
                  message: "当前账号邮箱域名不在该站点允许的白名单范围内",
                });
              }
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

        // 5. /oauth2/authorize 签发授权后同步 cidSiteGrant（供自助中心已授权站点与盲匹配实时可见）
        {
          matcher: (ctx) => ctx.path === "/oauth2/authorize",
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

            const existing = await adapter.findOne<{ id: string; status: string }>({
              model: "cidSiteGrant",
              where: [
                { field: "siteId", value: site.id },
                { field: "userId", value: authCtx.user.id },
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
                  siteId: site.id,
                  userId: authCtx.user.id,
                  status: "active",
                  grantedAt: nowDate,
                  revokedAt: null,
                },
              });
            }
          }),
        },
      ],
    },
  };
}

export type ZephAuthPluginType = ReturnType<typeof zephAuthPlugin>;
export type { ZephAuthPluginOptions } from "./security.ts";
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

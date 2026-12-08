/**
 * @idp/governance — 平台治理插件主入口（按业务领域垂直拆分的装配层）。
 *
 * 边界纪律：
 * - 只通过官方 BetterAuthPlugin 契约扩展（endpoints / schema / onRequest / hooks）
 * - 不改 Better Auth 核心；端点统一前缀 /platform/
 * - 自定义表统一 cid_ 前缀，集中声明于 schema.ts
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { writeAuditLog } from "./audit.ts";
import { buildAllGovernanceEndpoints } from "./domains/index.ts";
import {
  M2M_BASIC_PATHS_RE,
  PUBLIC_SSO_DISCOVER_PATH_RE,
  UPGRADE_OIDC_SYNC_PATH_RE,
  WIDGET_BEARER_PATH_RE,
} from "./hook-helpers.ts";
import { buildGovernanceAfterHooks } from "./hooks-after.ts";
import { buildGovernanceBeforeHooks } from "./hooks-before.ts";
import { governanceSchema } from "./schema.ts";
import {
  getClientIp,
  parseBasicCredentials,
  validateAccountWriteOrigin,
  validateWriteOrigin,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";

export { governanceSchema } from "./schema.ts";

export function governancePlugin(options: GovernancePluginOptions = {}): BetterAuthPlugin {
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
    endpoints: buildAllGovernanceEndpoints(options),
    async onRequest(request, ctx) {
      const url = new URL(request.url);
      const basePath =
        options.poolContext?.basePath && options.poolContext.basePath !== "/"
          ? options.poolContext.basePath.replace(/\/$/, "")
          : "";
      const effectivePath =
        basePath && url.pathname.startsWith(`${basePath}/`)
          ? url.pathname.slice(basePath.length)
          : url.pathname;
      if (!effectivePath.startsWith("/platform/")) return;

      const method = request.method.toUpperCase();
      if (method === "GET" || method === "HEAD") return;

      // 机对机 HTTP Basic 认证端点（claims / blind-match）豁免浏览器 Origin 头
      if (M2M_BASIC_PATHS_RE.test(effectivePath) && parseBasicCredentials(request.headers)) {
        return;
      }

      // GitHub Actions OIDC JWT 状态回写端点豁免浏览器 Origin 头（由端点内验签 + jti 防重放守卫）
      const authHeader = request.headers.get("authorization")?.trim() || "";
      if (
        UPGRADE_OIDC_SYNC_PATH_RE.test(effectivePath) &&
        authHeader.toLowerCase().startsWith("bearer ") &&
        authHeader.length > 20
      ) {
        return;
      }

      // Widget Bearer 令牌 API（自带短期 JWKS JWT 校验，不依赖管理会话 Cookie）
      if (
        WIDGET_BEARER_PATH_RE.test(effectivePath) &&
        authHeader.toLowerCase().startsWith("bearer ") &&
        authHeader.length > 20
      ) {
        return;
      }

      // 公开 SSO 域名探测端点（防枚举限流，不依赖管理会话 Cookie）
      if (PUBLIC_SSO_DISCOVER_PATH_RE.test(effectivePath)) {
        return;
      }

      const originCheck = effectivePath.startsWith("/platform/account/")
        ? await validateAccountWriteOrigin(request.headers, options, request.url, request)
        : validateWriteOrigin(request.headers, options, request.url);
      if (!originCheck.ok) {
        const adapter = ctx?.adapter as unknown as GenericAdapter | undefined;
        if (adapter) {
          await writeAuditLog(adapter, {
            action: "security.origin_check",
            tenantId: options.poolContext?.tenantId ?? null,
            poolId: options.poolContext?.poolId ?? null,
            targetType: "http_request",
            targetId: `${method} ${effectivePath}`,
            result: "denied",
            reason: originCheck.reason,
            ipAddress: getClientIp(request.headers),
          }).catch(() => {});
        }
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
    },
    hooks: {
      before: buildGovernanceBeforeHooks(options),
      after: buildGovernanceAfterHooks(options),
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
} from "./policy-enforcement.ts";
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
  finalizeUserBanEffects,
  getTombstoneSecret,
  isEmailAllowedByDomains,
  isIdentifierTombstoned,
  isUserBlockedForSite,
  resolveClientSubject,
  upsertTombstone,
  type ResolvedClientSubject,
} from "./lifecycle.ts";
export {
  MAX_CUSTOM_CSS_LENGTH,
  resolveEffectiveBranding,
  sanitizeBrandingPatch,
  sanitizeCustomCss,
} from "./domains/branding.ts";
export {
  normalizeCorsOrigins,
  parseLoginUiMode,
  resolveSafeSiteUiInfo,
  validateAndNormalizeSiteUiConfig,
  validateSiteUiUrl,
} from "./domains/site-ui-config.ts";
export {
  hasVerifiedPoolSmsGateway,
  sendPoolSmsViaGateway,
} from "./domains/sms-gateway.ts";
export {
  deliverTenantWebhookEvent,
  enqueueTenantWebhookEvents,
  type TenantWebhookRow,
} from "./domains/tenant-webhooks.ts";
export type { TenantDomainRow } from "./domains/tenant-domains.ts";

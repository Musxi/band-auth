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
import { M2M_BASIC_PATHS_RE, UPGRADE_OIDC_SYNC_PATH_RE } from "./hook-helpers.ts";
import { buildGovernanceAfterHooks } from "./hooks-after.ts";
import { buildGovernanceBeforeHooks } from "./hooks-before.ts";
import { governanceSchema } from "./schema.ts";
import {
  getClientIp,
  parseBasicCredentials,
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
      if (!url.pathname.startsWith("/platform/")) return;

      const method = request.method.toUpperCase();
      if (method === "GET" || method === "HEAD") return;

      // 机对机 HTTP Basic 认证端点（claims / blind-match）豁免浏览器 Origin 头
      if (M2M_BASIC_PATHS_RE.test(url.pathname) && parseBasicCredentials(request.headers)) {
        return;
      }

      // GitHub Actions OIDC JWT 状态回写端点豁免浏览器 Origin 头（由端点内验签 + jti 防重放守卫）
      const authHeader = request.headers.get("authorization")?.trim() || "";
      if (
        UPGRADE_OIDC_SYNC_PATH_RE.test(url.pathname) &&
        authHeader.toLowerCase().startsWith("bearer ") &&
        authHeader.length > 20
      ) {
        return;
      }

      const originCheck = validateWriteOrigin(request.headers, options, request.url);
      if (!originCheck.ok) {
        const adapter = ctx?.adapter as unknown as GenericAdapter | undefined;
        if (adapter) {
          await writeAuditLog(adapter, {
            action: "security.origin_check",
            targetType: "http_request",
            targetId: `${method} ${url.pathname}`,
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
  getTombstoneSecret,
  isEmailAllowedByDomains,
  isIdentifierTombstoned,
  isUserBlockedForSite,
  upsertTombstone,
} from "./lifecycle.ts";

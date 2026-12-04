/**
 * 用户池自定义短信网关域（ADR-005 / M2）：
 * - GET/PUT /platform/pools/:poolId/sms-gateway
 * - POST /platform/pools/:poolId/sms-gateway/test
 * - POST /platform/pools/:poolId/sms-gateway/rotate-secret
 * - 导出 sendPoolSmsViaGateway(options, { poolId, phoneNumber, code }) 供 @idp/auth phoneNumber 插件调用
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError, PLATFORM_POOL_ID, type SmsGatewayConfigDto } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { generateRandomId } from "../crypto.ts";
import { hasVerifiedPoolSmsGatewayJson } from "../policy.ts";
import { checkAndConsumeSmsQuota } from "../policy-enforcement.ts";
import {
  canAccessTenant,
  getClientIp,
  safeParseJsonObject,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import {
  errorResponse,
  getAdapter,
  getAppSecret,
  getRequestHeaders,
  guardWriteRequest,
  jsonResponse,
  readJsonBody,
  readParam,
  requireSessionAndActor,
  type PoolRow,
} from "./shared.ts";
import {
  decryptStoredSecret,
  encryptStoredSecret,
  executeSignedWebhookRequest,
  generateWebhookSecret,
  validateOutboundEndpointUrl,
} from "./standard-webhook.ts";

interface StoredSmsGatewayConfig {
  enabled: boolean;
  endpointUrl: string | null;
  secretEnc: string | null;
  secretPrefix: string | null;
  verified: boolean;
  verifiedAt: string | null;
  cooldownSeconds?: number;
  dailyLimit?: number;
  updatedAt: string;
}

function parseStoredGateway(raw?: string | null): StoredSmsGatewayConfig | null {
  const obj = safeParseJsonObject(raw);
  if (!obj) return null;
  return {
    enabled: Boolean(obj.enabled),
    endpointUrl: typeof obj.endpointUrl === "string" ? obj.endpointUrl : null,
    secretEnc: typeof obj.secretEnc === "string" ? obj.secretEnc : null,
    secretPrefix: typeof obj.secretPrefix === "string" ? obj.secretPrefix : null,
    verified: Boolean(obj.verified),
    verifiedAt: typeof obj.verifiedAt === "string" ? obj.verifiedAt : null,
    cooldownSeconds:
      typeof obj.cooldownSeconds === "number" && Number.isFinite(obj.cooldownSeconds)
        ? obj.cooldownSeconds
        : undefined,
    dailyLimit:
      typeof obj.dailyLimit === "number" && Number.isFinite(obj.dailyLimit)
        ? obj.dailyLimit
        : undefined,
    updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : new Date().toISOString(),
  };
}

export function formatSmsGatewayDto(stored: StoredSmsGatewayConfig | null): SmsGatewayConfigDto {
  return {
    enabled: Boolean(stored?.enabled),
    endpointUrl: stored?.endpointUrl ?? null,
    verified: Boolean(stored?.verified),
    verifiedAt: stored?.verifiedAt ?? null,
    hasSecret: Boolean(stored?.secretEnc),
    secretPrefix: stored?.secretPrefix ?? null,
    ...(stored?.cooldownSeconds ? { cooldownSeconds: stored.cooldownSeconds } : {}),
    ...(stored?.dailyLimit ? { dailyLimit: stored.dailyLimit } : {}),
    updatedAt: stored?.updatedAt ?? null,
  };
}

/** 校验池是否已配置且测通自定义短信网关（供策略开启 phone_otp 防呆调用） */
export function hasVerifiedPoolSmsGateway(pool?: Pick<PoolRow, "smsGatewayJson"> | null): boolean {
  return hasVerifiedPoolSmsGatewayJson(pool?.smsGatewayJson);
}

/** 统一校验开启 phone_otp 前短信通道是否就绪（平台通道就绪或目标池自定义短信网关已测通） */
export async function assertPhoneOtpChannelReady(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  poolOrPoolId?: Pick<PoolRow, "id" | "smsGatewayJson"> | string | null,
  errorMessage = "平台短信通道与当前用户池自定义短信网关均未就绪，无法开启手机验证码登录（phone_otp）",
): Promise<void> {
  if (options.smsConfigured !== false) return;
  let smsGatewayJson: string | null | undefined;
  if (poolOrPoolId && typeof poolOrPoolId === "object") {
    smsGatewayJson = poolOrPoolId.smsGatewayJson;
  } else if (typeof poolOrPoolId === "string" && poolOrPoolId.trim() && poolOrPoolId !== PLATFORM_POOL_ID) {
    const poolRow = await adapter.findOne<PoolRow>({
      model: "cidUserPool",
      where: [{ field: "id", value: poolOrPoolId.trim() }],
    });
    smsGatewayJson = poolRow?.smsGatewayJson;
  }
  if (!hasVerifiedPoolSmsGatewayJson(smsGatewayJson)) {
    throw new AppError("invalid_request", errorMessage);
  }
}

function maskPhoneForAudit(phone: string): string {
  const clean = phone.trim();
  if (clean.length <= 4) return "****";
  return `${clean.slice(0, 3)}****${clean.slice(-2)}`;
}

async function loadPoolRowForSms(
  options: GovernancePluginOptions,
  poolId: string,
  adapter?: GenericAdapter,
): Promise<PoolRow | null> {
  if (adapter) {
    return adapter.findOne<PoolRow>({
      model: "cidUserPool",
      where: [{ field: "id", value: poolId }],
    });
  }
  if (options.getPoolAdapter) {
    return options.getPoolAdapter(poolId).findOne<PoolRow>({
      model: "cidUserPool",
      where: [{ field: "id", value: poolId }],
    });
  }
  if (options.db) {
    const res = await options.db
      .prepare(
        `SELECT "id", "tenantId", "slug", "name", "isDefault", "signupEnabled", "subScope", "smsGatewayJson" FROM "cidUserPool" WHERE "id" = ? LIMIT 1`,
      )
      .bind(poolId)
      .all<PoolRow>();
    return res.results?.[0] ?? null;
  }
  return null;
}

/**
 * 供 @idp/auth phoneNumber({ sendOTP }) 调用的池级自定义短信网关发送入口：
 * - 检查池短信网关是否启用且 verified=true；
 * - 强制执行 cidSmsQuota 冷却与单日配额限流；
 * - 使用 Standard Webhooks HMAC-SHA256 签名向客户网关端点发送 OTP（不记录明文验证码）。
 */
export async function sendPoolSmsViaGateway(
  options: GovernancePluginOptions,
  params: {
    poolId: string;
    phoneNumber: string;
    code: string;
    adapter?: GenericAdapter;
  },
): Promise<{ ok: true; messageId?: string } | { ok: false; reason: string }> {
  const poolAdapter =
    params.adapter ?? (options.getPoolAdapter ? options.getPoolAdapter(params.poolId) : undefined);
  const pool = await loadPoolRowForSms(options, params.poolId, poolAdapter);
  const gateway = parseStoredGateway(pool?.smsGatewayJson);
  if (!pool || !gateway || !gateway.enabled || !gateway.verified || !gateway.endpointUrl || !gateway.secretEnc) {
    return { ok: false, reason: "pool_sms_gateway_not_ready" };
  }

  const secretMaterial = options.appSecret || options.pairwiseSecret || "";
  const webhookSecret = await decryptStoredSecret(gateway.secretEnc, options, secretMaterial);
  if (!webhookSecret) {
    return { ok: false, reason: "pool_sms_gateway_secret_invalid" };
  }

  if (poolAdapter) {
    await checkAndConsumeSmsQuota(poolAdapter, {
      poolId: params.poolId,
      phoneNumber: params.phoneNumber,
      secret: secretMaterial || "sms-quota-secret",
      cooldownSeconds: gateway.cooldownSeconds ?? options.smsCooldownSeconds,
      dailyLimit: gateway.dailyLimit ?? options.smsDailyLimit,
    });
  }

  const msgId = generateRandomId("sms", 12);
  const payloadJson = JSON.stringify({
    event: "sms.otp.send",
    poolId: pool.id,
    tenantId: pool.tenantId,
    phoneNumber: params.phoneNumber,
    code: params.code,
    timestamp: new Date().toISOString(),
  });

  const outcome = await executeSignedWebhookRequest(options, {
    url: gateway.endpointUrl,
    secret: webhookSecret,
    payloadJson,
    msgId,
  });

  if (poolAdapter) {
    await writeAuditLog(poolAdapter, {
      actorRole: "system",
      action: "pool.sms_gateway.send",
      tenantId: pool.tenantId,
      poolId: pool.id,
      targetType: "sms_gateway",
      targetId: pool.id,
      result: outcome.ok ? "success" : "error",
      reason: outcome.errorReason ?? null,
      snapshot: {
        phoneMasked: maskPhoneForAudit(params.phoneNumber),
        statusCode: outcome.statusCode ?? null,
        latencyMs: outcome.latencyMs,
      },
    }).catch(() => {});
  }

  if (!outcome.ok) {
    return { ok: false, reason: outcome.errorReason ?? "gateway_delivery_failed" };
  }
  return { ok: true, messageId: msgId };
}

export function buildSmsGatewayEndpoints(options: GovernancePluginOptions = {}) {
  return {
    getPoolSmsGateway: createAuthEndpoint(
      "/platform/pools/:poolId/sms-gateway",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const { actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");
          if (!canAccessTenant(actor, pool.tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该用户池的短信网关配置");
          }
          return jsonResponse({
            poolId,
            tenantId: pool.tenantId,
            gateway: formatSmsGatewayDto(parseStoredGateway(pool.smsGatewayJson)),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updatePoolSmsGateway: createAuthEndpoint(
      "/platform/pools/:poolId/sms-gateway",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "pool.sms_gateway.update",
            targetType: "sms_gateway",
            targetId: poolId,
            tenantId: pool.tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, pool.tenantId, "manage"),
          });

          const prev = parseStoredGateway(pool.smsGatewayJson);
          const enabled = typeof body.enabled === "boolean" ? body.enabled : (prev?.enabled ?? true);
          const endpointUrl =
            body.endpointUrl === null
              ? null
              : body.endpointUrl !== undefined
                ? validateOutboundEndpointUrl(body.endpointUrl, options, "endpointUrl")
                : (prev?.endpointUrl ?? null);

          if (enabled && !endpointUrl) {
            throw new AppError("invalid_request", "启用短信网关时必须提供合法的 endpointUrl");
          }

          let issuedSecret: string | undefined;
          let secretEnc = prev?.secretEnc ?? null;
          let secretPrefix = prev?.secretPrefix ?? null;

          if (typeof body.secret === "string" && body.secret.trim()) {
            const plain = body.secret.trim();
            if (plain.length < 16) {
              throw new AppError("invalid_request", "网关签名密钥长度不得少于 16 个字符");
            }
            secretEnc = await encryptStoredSecret(plain, options, getAppSecret(ctx, options));
            secretPrefix = `${plain.slice(0, 8)}…`;
          } else if (!secretEnc && endpointUrl) {
            issuedSecret = generateWebhookSecret();
            secretEnc = await encryptStoredSecret(issuedSecret, options, getAppSecret(ctx, options));
            secretPrefix = `${issuedSecret.slice(0, 10)}…`;
          }

          const urlChanged = endpointUrl !== prev?.endpointUrl;
          const nowIso = new Date().toISOString();
          const nextStored: StoredSmsGatewayConfig = {
            enabled,
            endpointUrl,
            secretEnc,
            secretPrefix,
            verified: urlChanged ? false : Boolean(prev?.verified),
            verifiedAt: urlChanged ? null : (prev?.verifiedAt ?? null),
            cooldownSeconds:
              typeof body.cooldownSeconds === "number" && body.cooldownSeconds >= 10
                ? Math.floor(body.cooldownSeconds)
                : prev?.cooldownSeconds,
            dailyLimit:
              typeof body.dailyLimit === "number" && body.dailyLimit >= 1
                ? Math.floor(body.dailyLimit)
                : prev?.dailyLimit,
            updatedAt: nowIso,
          };

          await adapter.update({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
            update: { smsGatewayJson: JSON.stringify(nextStored), updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "pool.sms_gateway.update",
            tenantId: pool.tenantId,
            poolId,
            targetType: "sms_gateway",
            targetId: poolId,
            result: "success",
            snapshot: { enabled, endpointUrl, verified: nextStored.verified },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            poolId,
            tenantId: pool.tenantId,
            gateway: formatSmsGatewayDto(nextStored),
            ...(issuedSecret ? { secret: issuedSecret, shownOnce: true } : {}),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    testPoolSmsGateway: createAuthEndpoint(
      "/platform/pools/:poolId/sms-gateway/test",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "pool.sms_gateway.test",
            targetType: "sms_gateway",
            targetId: poolId,
            tenantId: pool.tenantId,
            requireStepUp: false,
            checkRole: (a) => canAccessTenant(a, pool.tenantId, "manage"),
          });

          const stored = parseStoredGateway(pool.smsGatewayJson);
          if (!stored?.endpointUrl || !stored.secretEnc) {
            throw new AppError("invalid_request", "请先保存短信网关地址后再测试连通性");
          }
          const secret = await decryptStoredSecret(stored.secretEnc, options, getAppSecret(ctx, options));
          if (!secret) {
            throw new AppError("internal_error", "无法解密短信网关签名密钥");
          }

          const phoneNumber =
            typeof body.phoneNumber === "string" && body.phoneNumber.trim()
              ? body.phoneNumber.trim()
              : "+15550000000";
          const payloadJson = JSON.stringify({
            event: "sms.gateway.test",
            poolId,
            tenantId: pool.tenantId,
            phoneNumber,
            code: "000000",
            timestamp: new Date().toISOString(),
          });
          const outcome = await executeSignedWebhookRequest(options, {
            url: stored.endpointUrl,
            secret,
            payloadJson,
          });

          const nowIso = new Date().toISOString();
          const nextStored: StoredSmsGatewayConfig = {
            ...stored,
            verified: outcome.ok ? true : false,
            verifiedAt: outcome.ok ? nowIso : stored.verifiedAt,
            updatedAt: nowIso,
          };
          await adapter.update({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
            update: { smsGatewayJson: JSON.stringify(nextStored), updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "pool.sms_gateway.test",
            tenantId: pool.tenantId,
            poolId,
            targetType: "sms_gateway",
            targetId: poolId,
            result: outcome.ok ? "success" : "error",
            reason: outcome.errorReason ?? null,
            snapshot: { statusCode: outcome.statusCode ?? null, latencyMs: outcome.latencyMs },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          if (!outcome.ok) {
            throw new AppError(
              "invalid_request",
              `短信网关测试请求失败：${outcome.errorReason ?? "unknown"}`,
            );
          }

          return jsonResponse({
            ok: true,
            statusCode: outcome.statusCode,
            latencyMs: outcome.latencyMs,
            gateway: formatSmsGatewayDto(nextStored),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    rotatePoolSmsGatewaySecret: createAuthEndpoint(
      "/platform/pools/:poolId/sms-gateway/rotate-secret",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "pool.sms_gateway.rotate_secret",
            targetType: "sms_gateway",
            targetId: poolId,
            tenantId: pool.tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, pool.tenantId, "manage"),
          });

          const stored = parseStoredGateway(pool.smsGatewayJson);
          if (!stored) {
            throw new AppError("not_found", "该用户池尚未配置自定义短信网关");
          }

          const newSecret = generateWebhookSecret();
          const secretEnc = await encryptStoredSecret(newSecret, options, getAppSecret(ctx, options));
          const nextStored: StoredSmsGatewayConfig = {
            ...stored,
            secretEnc,
            secretPrefix: `${newSecret.slice(0, 10)}…`,
            updatedAt: new Date().toISOString(),
          };
          await adapter.update({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
            update: { smsGatewayJson: JSON.stringify(nextStored), updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "pool.sms_gateway.rotate_secret",
            tenantId: pool.tenantId,
            poolId,
            targetType: "sms_gateway",
            targetId: poolId,
            result: "success",
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            poolId,
            secret: newSecret,
            shownOnce: true,
            gateway: formatSmsGatewayDto(nextStored),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

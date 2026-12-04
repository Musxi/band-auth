/**
 * @band-auth/server — Standard Webhooks & 短信网关入站验签。
 */

import { BandAuthServerError, constantTimeEqualBytes, fromBase64 } from "./crypto.js";

const textEncoder = new TextEncoder();
const DEFAULT_TOLERANCE_SEC = 300;

export type WebhookHeadersLike =
  | Request
  | Headers
  | Record<string, string | string[] | undefined>;

export interface WebhookReplayStore {
  has(id: string): boolean | Promise<boolean>;
  add(id: string, ttlSec?: number): void | Promise<void>;
}

export interface VerifyWebhookOptions {
  /** 允许的时钟偏差（秒），默认 300（±5 分钟） */
  toleranceSec?: number;
  /** 可选当前 Unix 时间戳（秒），便于测试注入 */
  nowSec?: number;
  /** 可选重放检测回调：返回 true 表示 msgId 已被处理过 */
  isDuplicateId?: (id: string) => boolean | Promise<boolean>;
  /** 可选内置防重放存储对象 */
  replayStore?: WebhookReplayStore;
}

export interface VerifiedWebhookEvent<TPayload = Record<string, unknown>> {
  id: string;
  timestamp: number;
  payload: TPayload;
}

function readHeaderValue(source: WebhookHeadersLike, name: string): string | null {
  const target = name.toLowerCase();
  if (typeof Request !== "undefined" && source instanceof Request) {
    return source.headers.get(name);
  }
  if (typeof Headers !== "undefined" && source instanceof Headers) {
    return source.get(name);
  }
  const obj = source as Record<string, string | string[] | undefined>;
  for (const [key, val] of Object.entries(obj)) {
    if (key.toLowerCase() !== target) continue;
    if (Array.isArray(val)) return val[0] ?? null;
    return val ?? null;
  }
  return null;
}

function getHeader(source: WebhookHeadersLike, name: string): string | null {
  if (source && typeof (source as Request).headers?.get === "function") {
    return (source as Request).headers.get(name);
  }
  if (source && typeof (source as Headers).get === "function") {
    return (source as Headers).get(name);
  }
  return readHeaderValue(source, name);
}

function decodeWebhookSecretBytes(secret: string): Uint8Array<ArrayBuffer> {
  const trimmed = secret.trim();
  if (trimmed.startsWith("whsec_")) {
    try {
      return fromBase64(trimmed.slice(6));
    } catch {
      // 回退到原始 UTF-8 字节
    }
  }
  return new Uint8Array(textEncoder.encode(trimmed));
}

function parseV1Signatures(headerValue: string): Uint8Array<ArrayBuffer>[] {
  const list: Uint8Array<ArrayBuffer>[] = [];
  for (const part of headerValue.trim().split(/\s+/)) {
    if (!part.startsWith("v1,")) continue;
    const b64 = part.slice(3).trim();
    if (!b64) continue;
    try {
      list.push(fromBase64(b64));
    } catch {
      // 忽略无效的 base64 项
    }
  }
  return list;
}

/** 校验 Standard Webhooks 请求签名、时间窗与防重放，返回解析载荷。 */
export async function verifyWebhook<TPayload = Record<string, unknown>>(
  requestOrHeaders: WebhookHeadersLike,
  rawBody: string,
  secretOrSecrets: string | readonly string[],
  options: VerifyWebhookOptions = {},
): Promise<VerifiedWebhookEvent<TPayload>> {
  const msgId = getHeader(requestOrHeaders, "webhook-id")?.trim();
  const timestampRaw = getHeader(requestOrHeaders, "webhook-timestamp")?.trim();
  const sigHeader = getHeader(requestOrHeaders, "webhook-signature")?.trim();

  if (!msgId || !timestampRaw || !sigHeader) {
    throw new BandAuthServerError("missing_webhook_headers", "缺少 Webhook 签名头", 401);
  }

  const timestampSec = Number(timestampRaw);
  if (!Number.isInteger(timestampSec) || timestampSec <= 0) {
    throw new BandAuthServerError("invalid_webhook_timestamp", "webhook-timestamp 格式无效", 401);
  }

  const toleranceSec = options.toleranceSec ?? DEFAULT_TOLERANCE_SEC;
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestampSec) > toleranceSec) {
    throw new BandAuthServerError("webhook_timestamp_expired", "Webhook 时间戳超出允许窗口", 401);
  }

  const candidates = parseV1Signatures(sigHeader);
  if (candidates.length === 0) {
    throw new BandAuthServerError("invalid_webhook_signature", "webhook-signature 缺少有效 v1 签名", 401);
  }

  const secrets = (Array.isArray(secretOrSecrets) ? secretOrSecrets : [secretOrSecrets]).filter(
    (s): s is string => typeof s === "string" && s.trim().length > 0,
  );
  if (secrets.length === 0) {
    throw new BandAuthServerError("invalid_config", "缺少 Webhook 验签密钥", 500);
  }

  const signedContent = textEncoder.encode(`${msgId}.${timestampSec}.${rawBody}`);
  let matched = false;
  for (const secret of secrets) {
    const key = await crypto.subtle.importKey(
      "raw",
      decodeWebhookSecretBytes(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const expectedSig = new Uint8Array(await crypto.subtle.sign("HMAC", key, signedContent));
    for (const candidate of candidates) {
      if (constantTimeEqualBytes(expectedSig, candidate)) {
        matched = true;
      }
    }
  }

  if (!matched) {
    throw new BandAuthServerError("invalid_webhook_signature", "Webhook HMAC-SHA256 签名校验失败", 401);
  }

  if (options.isDuplicateId && (await options.isDuplicateId(msgId))) {
    throw new BandAuthServerError("webhook_replay_detected", "重复 webhook-id（重放拦截）", 409);
  }
  if (options.replayStore && (await options.replayStore.has(msgId))) {
    throw new BandAuthServerError("webhook_replay_detected", "重复 webhook-id（重放拦截）", 409);
  }

  if (options.replayStore) {
    await options.replayStore.add(msgId, toleranceSec * 2);
  }

  let payload: TPayload;
  try {
    payload = JSON.parse(rawBody) as TPayload;
  } catch {
    throw new BandAuthServerError("invalid_webhook_payload", "Webhook 请求体不是合法 JSON", 400);
  }

  return {
    id: msgId,
    timestamp: timestampSec,
    payload,
  };
}

export interface SmsGatewayPayload {
  event: "sms.otp.send" | "sms.gateway.test" | string;
  poolId: string;
  tenantId: string;
  phoneNumber: string;
  code: string;
  purpose?: string;
  timestamp: string;
}

export interface VerifiedSmsGatewayRequest {
  id: string;
  timestamp: number;
  event: string;
  phone: string;
  phoneNumber: string;
  code: string;
  purpose: string;
  poolId: string;
  tenantId: string;
  rawTimestamp: string;
}

/** 校验平台自定义短信网关入站回调签名。 */
export async function verifySmsGatewayRequest(
  requestOrHeaders: WebhookHeadersLike,
  rawBody: string,
  secretOrSecrets: string | readonly string[],
  options?: VerifyWebhookOptions,
): Promise<VerifiedSmsGatewayRequest> {
  const verified = await verifyWebhook<Partial<SmsGatewayPayload>>(
    requestOrHeaders,
    rawBody,
    secretOrSecrets,
    options,
  );
  const p = verified.payload;
  const phone = typeof p?.phoneNumber === "string" ? p.phoneNumber.trim() : "";
  const code = typeof p?.code === "string" ? p.code.trim() : "";
  const poolId = typeof p?.poolId === "string" ? p.poolId.trim() : "";
  const event = typeof p?.event === "string" ? p.event.trim() : "";

  if (!phone || !code || !poolId || !event) {
    throw new BandAuthServerError(
      "invalid_sms_gateway_payload",
      "短信网关载荷缺少必需字段（event/poolId/phoneNumber/code）",
      400,
    );
  }

  const purpose =
    typeof p?.purpose === "string" && p.purpose.trim()
      ? p.purpose.trim()
      : event === "sms.gateway.test"
        ? "gateway_test"
        : "otp";

  return {
    id: verified.id,
    timestamp: verified.timestamp,
    event,
    phone,
    phoneNumber: phone,
    code,
    purpose,
    poolId,
    tenantId: typeof p?.tenantId === "string" ? p.tenantId : "",
    rawTimestamp: typeof p?.timestamp === "string" ? p.timestamp : new Date().toISOString(),
  };
}

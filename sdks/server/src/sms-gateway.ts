/**
 * @band-auth/server — 池级自定义短信网关入站请求验签与解析器。
 * 100% 匹配 `packages/governance/src/domains/sms-gateway.ts` 发送的 Standard Webhooks 签名与载荷格式。
 */

import { BandAuthServerError } from "./crypto.js";
import { verifyWebhook, type VerifyWebhookOptions, type WebhookHeadersLike } from "./webhook.js";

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

/**
 * 校验平台自定义短信网关入站回调签名，并返回标准 `{ phone, code, purpose, poolId, ... }`。
 */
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
      "短信网关回调载荷缺少必需字段（event / poolId / phoneNumber / code）",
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

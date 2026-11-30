/**
 * @zeph/events — 可靠性层（FR-B42/B43）
 * Better Auth 原生 back-channel：5s 超时、不重试、无回执、无 outbox。
 * 本包补：outbox 持久化、指数退避重试、回执采集、手动重投、M1/M2 指标。
 *
 * 注意：不重造 back-channel 协议本身，只在原生下发之上加可靠性。
 */

export type DeliveryStatus = "pending" | "delivered" | "failed" | "dead_letter";

export interface OutboxEvent {
  id: string;
  eventType: "account_deleted" | "account_banned" | "session_revoked" | "tenant_blocked" | "authorization_revoked";
  clientId: string;
  payloadJson: string;
  attempts: number;
  nextAttemptAt: Date;
  status: DeliveryStatus;
  createdAt: Date;
}

/** 重试节奏：立即 → 1min → 5min → 25min → 死信 */
export const RETRY_SCHEDULE_MS = [0, 60_000, 300_000, 1_500_000] as const;

export function nextRetryDelay(attempts: number): number | null {
  if (attempts >= RETRY_SCHEDULE_MS.length) return null;
  return RETRY_SCHEDULE_MS[attempts];
}

/**
 * logout token 事件语义（P2-7）：
 * - 全局封禁 / 改密 / 删除：省略 sid，只带 sub → 踢该用户全部设备
 * - 会话级撤销：带 sid → 只踢指定会话
 * 校验由租户端完成：typ、签名、iss、aud、events、jti 去重。
 */
export interface LogoutTokenPolicy {
  scope: "all_sessions" | "single_session";
  includeSid: boolean;
}

export function logoutTokenPolicy(event: OutboxEvent["eventType"]): LogoutTokenPolicy {
  const single = event === "session_revoked";
  return { scope: single ? "single_session" : "all_sessions", includeSid: single };
}

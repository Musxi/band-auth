/**
 * @zeph/events — 安全事件可靠传播层（FR-B16 / FR-B42 / FR-B43 / PLAN v1.6 P3）
 *
 * Better Auth 原生 back-channel：5s 超时、不重试、无回执、无 outbox。
 * 本包补齐：
 * - outbox 持久化与指数退避重试节奏（0 → 1m → 5m → 25m → dead_letter）
 * - 标准 OIDC Back-Channel Logout Token payload 规范（typ="logout+jwt"，无 nonce，单会话带 sid，全局省略 sid）
 * - 强制走 lib/url-guard.mjs + redirect: "manual" 的 SSRF 安全出站投递（阻断私网与 302 跳转私网）
 * - 回执采集与 M1（P95 延迟）/ M2（投递成功率）指标计算
 */
import { assertResolvedPublicHost, isSafePublicUrl } from "../../../lib/url-guard.mjs";

export const BACKCHANNEL_LOGOUT_EVENT_URI =
  "http://schemas.openid.net/event/backchannel-logout" as const;

export const LOGOUT_TOKEN_TYP = "logout+jwt" as const;

export type DeliveryStatus = "pending" | "delivered" | "failed" | "dead_letter";

export type OutboxEventType =
  | "account_deleted"
  | "account_banned"
  | "session_revoked"
  | "tenant_blocked"
  | "authorization_revoked"
  | "password_changed";

export interface OutboxEvent {
  id: string;
  eventType: OutboxEventType;
  clientId: string;
  payloadJson: string;
  attempts: number;
  nextAttemptAt: Date;
  status: DeliveryStatus;
  createdAt: Date;
}

/** 重试节奏：立即(0) → 1min → 5min → 25min → 死信（4 次投递均失败进入 dead_letter） */
export const RETRY_SCHEDULE_MS = [0, 60_000, 300_000, 1_500_000] as const;

export function nextRetryDelay(attempts: number): number | null {
  if (attempts >= RETRY_SCHEDULE_MS.length) return null;
  return RETRY_SCHEDULE_MS[attempts] ?? null;
}

/**
 * 投递失败后的状态推进：
 * - 当前 attempts=0（第 1 次失败）→ attempts=1, status="pending", delay=60_000 (1m)
 * - 当前 attempts=1（第 2 次失败）→ attempts=2, status="pending", delay=300_000 (5m)
 * - 当前 attempts=2（第 3 次失败）→ attempts=3, status="pending", delay=1_500_000 (25m)
 * - 当前 attempts=3（第 4 次失败）→ attempts=4, status="dead_letter"
 */
export function computeRetryTransition(
  currentAttempts: number,
  nowMs = Date.now(),
): {
  attempts: number;
  status: "pending" | "dead_letter";
  nextAttemptAt: Date;
  delayMs: number | null;
} {
  const nextAttempts = Math.max(0, Math.floor(currentAttempts)) + 1;
  const delayMs = nextRetryDelay(nextAttempts);
  if (delayMs === null) {
    return {
      attempts: nextAttempts,
      status: "dead_letter",
      nextAttemptAt: new Date(nowMs),
      delayMs: null,
    };
  }
  return {
    attempts: nextAttempts,
    status: "pending",
    nextAttemptAt: new Date(nowMs + delayMs),
    delayMs,
  };
}

/**
 * logout token 事件语义（P2-7 / FR-B42）：
 * - 全局封禁 / 改密 / 删除 / 租户阻断 / 撤销授权：省略 sid，只带 sub → 踢该用户全部设备
 * - 会话级撤销（session_revoked）：带 sid → 只踢指定会话
 */
export interface LogoutTokenPolicy {
  scope: "all_sessions" | "single_session";
  includeSid: boolean;
}

export function logoutTokenPolicy(event: OutboxEvent["eventType"]): LogoutTokenPolicy {
  const single = event === "session_revoked";
  return { scope: single ? "single_session" : "all_sessions", includeSid: single };
}

export interface LogoutTokenPayload {
  iss: string;
  aud: string;
  sub: string;
  iat: number;
  exp: number;
  jti: string;
  events: {
    [BACKCHANNEL_LOGOUT_EVENT_URI]: Record<string, never>;
  };
  sid?: string;
}

function generateJti(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

/**
 * 构造符合 OIDC Back-Channel Logout 1.0 规范的 logout_token payload（FR-B42）：
 * - 含 iss / aud / sub / iat / exp / jti / events
 * - 严格禁止出现 nonce
 * - 仅 session_revoked 带 sid；全局封禁/删号/改密/租户阻断严格省略 sid
 */
export function buildLogoutTokenPayload(params: {
  issuer: string;
  audience: string;
  subject: string;
  eventType: OutboxEventType;
  sid?: string | null;
  nowSec?: number;
  ttlSec?: number;
  jti?: string;
}): LogoutTokenPayload {
  const iat = params.nowSec ?? Math.floor(Date.now() / 1000);
  const exp = iat + (params.ttlSec ?? 120);
  const policy = logoutTokenPolicy(params.eventType);

  const payload: LogoutTokenPayload = {
    iss: params.issuer.replace(/\/$/, ""),
    aud: params.audience,
    sub: params.subject,
    iat,
    exp,
    jti: params.jti ?? `bcl_${generateJti()}`,
    events: {
      [BACKCHANNEL_LOGOUT_EVENT_URI]: {},
    },
  };

  if (policy.includeSid && typeof params.sid === "string" && params.sid.trim()) {
    payload.sid = params.sid.trim();
  }

  return payload;
}

/** 校验 logout_token 头部与声明是否满足 FR-B42 规范 */
export function validateLogoutTokenClaims(
  header: Record<string, unknown>,
  payload: Record<string, unknown>,
): { ok: true } | { ok: false; reason: string } {
  if (header.typ !== LOGOUT_TOKEN_TYP) {
    return { ok: false, reason: "invalid_typ" };
  }
  if ("nonce" in payload && payload.nonce !== undefined) {
    return { ok: false, reason: "forbidden_nonce" };
  }
  if (typeof payload.iss !== "string" || !payload.iss) {
    return { ok: false, reason: "missing_iss" };
  }
  if (typeof payload.aud !== "string" && !Array.isArray(payload.aud)) {
    return { ok: false, reason: "missing_aud" };
  }
  if (typeof payload.sub !== "string" && typeof payload.sid !== "string") {
    return { ok: false, reason: "missing_sub_and_sid" };
  }
  if (typeof payload.jti !== "string" || !payload.jti) {
    return { ok: false, reason: "missing_jti" };
  }
  const events = payload.events as Record<string, unknown> | undefined;
  if (!events || typeof events !== "object" || !(BACKCHANNEL_LOGOUT_EVENT_URI in events)) {
    return { ok: false, reason: "missing_backchannel_event" };
  }
  return { ok: true };
}

export interface BackchannelDeliveryResult {
  ok: boolean;
  statusCode: number | null;
  status: string;
  latencyMs: number;
  errorReason?: string;
}

export interface BackchannelDeliveryOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  /** 可选 DNS 解析校验器，用于防 DNS rebinding / nip.io 指向私网 */
  dnsResolver?: (
    hostname: string,
  ) => Promise<string | { address: string } | Array<string | { address: string }>>;
  /**
   * 仅限本地 E2E 开发环境（ENVIRONMENT=dev）显式允许向 127.0.0.1/localhost 投递；
   * 生产环境永远保持 false，严格执行 lib/url-guard.mjs。
   */
  allowDevLocalhost?: boolean;
}

function isDevLocalhostUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost";
  } catch {
    return false;
  }
}

/**
 * 出站 Back-Channel Logout 投递（FR-B43 / FR-B48）：
 * 1. 出站前强制经 lib/url-guard.mjs 校验目标 URL（拦截私网/环回/非 HTTPS/userinfo/.internal）；
 * 2. 如注入 dnsResolver，解析后再次校验全部 IP 均为公网；
 * 3. 强制 `redirect: "manual"`，绝不跟随任何 3xx 重定向（防止 302 跳转到私网 SSRF）；
 * 4. 5 秒超时（默认），返回精确耗时与状态用于写入 cidEventReceipt。
 */
export async function deliverBackchannelLogout(
  targetUrl: string,
  logoutToken: string,
  options: BackchannelDeliveryOptions = {},
): Promise<BackchannelDeliveryResult> {
  const startedAt = Date.now();
  const trimmedUrl = targetUrl.trim();
  const allowedByDevLocal = Boolean(options.allowDevLocalhost) && isDevLocalhostUrl(trimmedUrl);

  if (!allowedByDevLocal && !isSafePublicUrl(trimmedUrl)) {
    return {
      ok: false,
      statusCode: null,
      status: "blocked_ssrf",
      latencyMs: Date.now() - startedAt,
      errorReason: "ssrf_blocked_url",
    };
  }

  if (!allowedByDevLocal && options.dnsResolver) {
    try {
      const host = new URL(trimmedUrl).hostname;
      await assertResolvedPublicHost(host, options.dnsResolver);
    } catch (err) {
      return {
        ok: false,
        statusCode: null,
        status: "blocked_ssrf_dns",
        latencyMs: Date.now() - startedAt,
        errorReason: err instanceof Error ? err.message : "dns_ssrf_blocked",
      };
    }
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5_000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const body = new URLSearchParams({ logout_token: logoutToken }).toString();
    const response = await fetchImpl(trimmedUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Cache-Control": "no-store",
      },
      body,
      redirect: "manual",
      signal: controller.signal,
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    await response.body?.cancel().catch(() => {});

    // 强制拦截全部 3xx 重定向，防止 302 跳转至内网/私网 SSRF
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location") ?? "";
      const pointsToUnsafe = location ? !isSafePublicUrl(location) : true;
      return {
        ok: false,
        statusCode: response.status,
        status: pointsToUnsafe ? "blocked_ssrf_redirect" : "blocked_redirect",
        latencyMs,
        errorReason: pointsToUnsafe
          ? `ssrf_redirect_blocked:${response.status}`
          : `redirect_not_followed:${response.status}`,
      };
    }

    if (response.status >= 200 && response.status < 300) {
      return {
        ok: true,
        statusCode: response.status,
        status: "delivered",
        latencyMs,
      };
    }

    return {
      ok: false,
      statusCode: response.status,
      status: `http_${response.status}`,
      latencyMs,
      errorReason: `upstream_http_${response.status}`,
    };
  } catch (err) {
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      statusCode: null,
      status: isAbort ? "timeout" : "network_error",
      latencyMs,
      errorReason: isAbort ? "delivery_timeout" : "network_error",
    };
  } finally {
    clearTimeout(timer);
  }
}

/** 计算安全事件回执 M1（P95 延迟）与 M2（成功率，0~1）指标（FR-B16 / FR-B27） */
export function computeOutboxMetrics(
  receipts: ReadonlyArray<{ status: string; latencyMs?: number | null }>,
): {
  p95LatencyMs: number | null;
  successRate: number | null;
  deliveredCount: number;
  totalCount: number;
} {
  if (receipts.length === 0) {
    return { p95LatencyMs: null, successRate: null, deliveredCount: 0, totalCount: 0 };
  }
  const delivered = receipts.filter((r) => r.status === "delivered");
  const latencies = delivered
    .map((r) => r.latencyMs)
    .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0)
    .sort((a, b) => a - b);

  let p95LatencyMs: number | null = null;
  if (latencies.length > 0) {
    const idx = Math.min(latencies.length - 1, Math.max(0, Math.ceil(latencies.length * 0.95) - 1));
    p95LatencyMs = latencies[idx]!;
  }

  return {
    p95LatencyMs,
    successRate: Number((delivered.length / receipts.length).toFixed(4)),
    deliveredCount: delivered.length,
    totalCount: receipts.length,
  };
}

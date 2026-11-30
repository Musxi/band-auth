/**
 * Cloudflare Cron 定时维护与安全事件 Outbox 可靠投递调度器（FR-B09 / FR-B29 / FR-B42 / FR-B43 / PLAN v1.6 P3）。
 *
 * 定时执行：
 * 1. 冷静期到期账号永久删除 + 365 天多标识符 HMAC 墓碑写入 + account_deleted outbox 入队；
 * 2. 扫描到期 cidEventOutbox，使用 JWKS 非对称私钥签发标准 logout+jwt（无 nonce），
 *    强制经 lib/url-guard.mjs + redirect: "manual" 出站投递，写入 cidEventReceipt，
 *    失败严格按 0 → 1m → 5m → 25m → dead_letter 推进；
 * 3. 清理过期墓碑记录（expiresAt <= now）；
 * 4. 清理超过留存期（180–400 天，默认 365 天）的过期审计日志。
 */
import { signJWT } from "better-auth/plugins";
import {
  buildLogoutTokenPayload,
  computeRetryTransition,
  deliverBackchannelLogout,
  LOGOUT_TOKEN_TYP,
  type BackchannelDeliveryOptions,
  type OutboxEventType,
} from "@zeph/events";
import {
  clampAuditRetentionDays,
  computeSubjectForClient,
  executePermanentUserDeletion,
  getTombstoneSecret,
  type ZephAuthPluginOptions,
} from "@zeph/zeph-auth-plugin";
import { createAuth, resolveMailer, type ZephAuthEnv } from "./index.ts";

interface GenericAdapter {
  findOne<T = Record<string, unknown>>(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
  }): Promise<T | null>;
  findMany<T = Record<string, unknown>>(args: {
    model: string;
    where?: Array<{ field: string; value: unknown; operator?: string }>;
    limit?: number;
  }): Promise<T[]>;
  create<T = Record<string, unknown>>(args: {
    model: string;
    data: Record<string, unknown>;
  }): Promise<T>;
  update<T = Record<string, unknown>>(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
    update: Record<string, unknown>;
  }): Promise<T | null>;
  updateMany(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
    update: Record<string, unknown>;
  }): Promise<number>;
  delete(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
  }): Promise<void>;
  count(args: {
    model: string;
    where?: Array<{ field: string; value: unknown; operator?: string }>;
  }): Promise<number>;
}

const VALID_EVENT_TYPES = new Set<OutboxEventType>([
  "account_deleted",
  "account_banned",
  "session_revoked",
  "tenant_blocked",
  "authorization_revoked",
  "password_changed",
]);

function toEpochMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const num = Number(value);
    if (Number.isFinite(num) && /^\d+$/.test(value.trim())) return num;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

function parseJsonRecord(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // ignore malformed json
  }
  return {};
}

export interface OutboxDeliveryRunOptions extends BackchannelDeliveryOptions {
  /** 强制立即投递（用于后台一键手动重投 dead_letter/failed/pending 事件） */
  force?: boolean;
  /** 覆盖当前时间戳（毫秒），便于确定性单测退避窗口与到期清理 */
  nowMs?: number;
}

export interface SingleDeliveryOutcome {
  outboxId: string;
  status: string;
  receiptStatus: string;
  latencyMs: number;
  attempts: number;
  errorReason?: string;
}

/**
 * 投递单条 cidEventOutbox 记录：
 * - 使用 Better Auth 官方 signJWT 与 D1 JWKS 私钥签发 typ="logout+jwt" 的标准 logout_token（无 nonce）；
 * - 出站严格经过 lib/url-guard.mjs 与 redirect: "manual"；
 * - 写入 cidEventReceipt（含 latencyMs 与 status）；
 * - 失败时严格按 0 → 1m → 5m → 25m → dead_letter 更新 attempts 与 nextAttemptAt。
 */
export async function deliverSingleOutboxEvent(
  env: ZephAuthEnv,
  outboxId: string,
  opts: OutboxDeliveryRunOptions = {},
): Promise<SingleDeliveryOutcome> {
  const nowMs = opts.nowMs ?? Date.now();
  const auth = createAuth(env);
  const authCtx = await auth.$context;
  const adapter = authCtx.adapter as unknown as GenericAdapter;

  const row = await adapter.findOne<{
    id: string;
    eventType: string;
    clientId: string;
    payloadJson: string;
    attempts: number;
    nextAttemptAt: Date | string;
    status: string;
  }>({
    model: "cidEventOutbox",
    where: [{ field: "id", value: outboxId }],
  });

  if (!row) {
    throw new Error(`Outbox event ${outboxId} not found`);
  }

  const client = await adapter.findOne<{
    clientId: string;
    backchannelLogoutUri?: string | null;
  }>({
    model: "oauthClient",
    where: [{ field: "clientId", value: row.clientId }],
  });

  const targetUri = client?.backchannelLogoutUri?.trim() || "";
  if (!targetUri) {
    await adapter.create({
      model: "cidEventReceipt",
      data: {
        outboxId: row.id,
        clientId: row.clientId,
        status: "skipped_no_uri",
        latencyMs: 0,
        receivedAt: new Date(nowMs),
      },
    });
    await adapter.update({
      model: "cidEventOutbox",
      where: [{ field: "id", value: row.id }],
      update: { status: "delivered" },
    });
    return {
      outboxId: row.id,
      status: "delivered",
      receiptStatus: "skipped_no_uri",
      latencyMs: 0,
      attempts: row.attempts,
    };
  }

  const payloadData = parseJsonRecord(row.payloadJson);
  const eventType: OutboxEventType = VALID_EVENT_TYPES.has(row.eventType as OutboxEventType)
    ? (row.eventType as OutboxEventType)
    : "tenant_blocked";

  let subject = typeof payloadData.sub === "string" ? payloadData.sub.trim() : "";
  if (!subject && typeof payloadData.userId === "string" && payloadData.userId.trim()) {
    subject = await computeSubjectForClient(adapter, {
      userId: payloadData.userId.trim(),
      clientId: row.clientId,
      pairwiseSecret: env.PAIRWISE_SECRET,
    });
  }
  if (!subject) {
    const tenantRef =
      typeof payloadData.tenantId === "string" && payloadData.tenantId.trim()
        ? payloadData.tenantId.trim()
        : row.clientId;
    subject = `tenant:${tenantRef}`;
  }

  const sid = typeof payloadData.sid === "string" && payloadData.sid.trim() ? payloadData.sid.trim() : null;
  const logoutPayload = buildLogoutTokenPayload({
    issuer: env.BETTER_AUTH_URL,
    audience: row.clientId,
    subject,
    eventType,
    sid,
    nowSec: Math.floor(nowMs / 1000),
  });

  // 使用 Better Auth 官方 signJWT（与 /jwks 同一密钥对），头部显式声明 typ="logout+jwt"
  const signedLogoutToken = await signJWT(
    { context: authCtx } as never,
    {
      options: {},
      header: { typ: LOGOUT_TOKEN_TYP },
      payload: logoutPayload as unknown as Record<string, unknown>,
    },
  );

  const delivery = await deliverBackchannelLogout(targetUri, signedLogoutToken, {
    fetchImpl: opts.fetchImpl ?? env.OUTBOX_FETCH,
    timeoutMs: opts.timeoutMs,
    dnsResolver: opts.dnsResolver,
    allowDevLocalhost: opts.allowDevLocalhost ?? (env.ENVIRONMENT === "dev"),
  });

  await adapter.create({
    model: "cidEventReceipt",
    data: {
      outboxId: row.id,
      clientId: row.clientId,
      status: delivery.status,
      latencyMs: delivery.latencyMs,
      receivedAt: new Date(nowMs),
    },
  });

  if (delivery.ok) {
    const nextAttempts = row.attempts + 1;
    await adapter.update({
      model: "cidEventOutbox",
      where: [{ field: "id", value: row.id }],
      update: {
        status: "delivered",
        attempts: nextAttempts,
      },
    });
    return {
      outboxId: row.id,
      status: "delivered",
      receiptStatus: delivery.status,
      latencyMs: delivery.latencyMs,
      attempts: nextAttempts,
    };
  }

  const currentAttemptsForRetry = opts.force && row.status === "dead_letter" ? 0 : row.attempts;
  const transition = computeRetryTransition(currentAttemptsForRetry, nowMs);
  await adapter.update({
    model: "cidEventOutbox",
    where: [{ field: "id", value: row.id }],
    update: {
      attempts: transition.attempts,
      status: transition.status,
      nextAttemptAt: transition.nextAttemptAt,
    },
  });

  return {
    outboxId: row.id,
    status: transition.status,
    receiptStatus: delivery.status,
    latencyMs: delivery.latencyMs,
    attempts: transition.attempts,
    errorReason: delivery.errorReason,
  };
}

export interface ScheduledMaintenanceResult {
  processedDeletions: number;
  deliveredEvents: number;
  retriedEvents: number;
  deadLetteredEvents: number;
  purgedTombstones: number;
  purgedAuditLogs: number;
}

/**
 * Cloudflare Workers scheduled() Cron 入口统一执行的定时维护任务。
 */
export async function runScheduledMaintenance(
  env: ZephAuthEnv,
  opts: OutboxDeliveryRunOptions = {},
): Promise<ScheduledMaintenanceResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const auth = createAuth(env);
  const authCtx = await auth.$context;
  const adapter = authCtx.adapter as unknown as GenericAdapter;
  const mailer = resolveMailer(env);

  const pluginOpts: ZephAuthPluginOptions = {
    tombstoneSecret: env.TOMBSTONE_SECRET,
    appSecret: env.BETTER_AUTH_SECRET,
  };
  const tombstoneSecret = getTombstoneSecret(pluginOpts, env.BETTER_AUTH_SECRET);

  // 1. 执行到期冷静期的永久注销 + 写 365 天多标识符 HMAC 墓碑 + 入队 account_deleted outbox
  let processedDeletions = 0;
  const coolingRequests = await adapter.findMany<{
    id: string;
    userId: string;
    status: string;
    reason?: string | null;
    scheduledDeleteAt: Date | string;
  }>({
    model: "cidAccountDeletionRequest",
    where: [{ field: "status", value: "cooling_down" }],
    limit: 100,
  });

  for (const req of coolingRequests) {
    if (toEpochMs(req.scheduledDeleteAt) > nowMs) continue;
    const outcome = await executePermanentUserDeletion(adapter, {
      userId: req.userId,
      tombstoneSecret,
      pairwiseSecret: env.PAIRWISE_SECRET,
      reason: req.reason,
      mailer: {
        send: (msg) =>
          mailer.send({
            to: msg.to,
            template: msg.template as never,
            data: msg.data as never,
            locale: msg.locale,
            idempotencyKey: msg.idempotencyKey,
          }),
      },
      nowMs,
    });
    if (outcome.deleted) processedDeletions++;
  }

  // 2. 扫描到期 pending Outbox 并可靠投递
  let deliveredEvents = 0;
  let retriedEvents = 0;
  let deadLetteredEvents = 0;

  const pendingOutbox = await adapter.findMany<{
    id: string;
    status: string;
    nextAttemptAt: Date | string;
  }>({
    model: "cidEventOutbox",
    where: [{ field: "status", value: "pending" }],
    limit: 100,
  });

  for (const event of pendingOutbox) {
    if (toEpochMs(event.nextAttemptAt) > nowMs) continue;
    const outcome = await deliverSingleOutboxEvent(env, event.id, {
      ...opts,
      nowMs,
    });
    if (outcome.status === "delivered") deliveredEvents++;
    else if (outcome.status === "dead_letter") deadLetteredEvents++;
    else retriedEvents++;
  }

  // 3. 清理已过期的墓碑记录（FR-B09）
  let purgedTombstones = 0;
  const tombstones = await adapter.findMany<{ id: string; expiresAt: Date | string }>({
    model: "cidDeletedIdentityTombstone",
    limit: 500,
  });
  for (const t of tombstones) {
    if (toEpochMs(t.expiresAt) <= nowMs) {
      await adapter.delete({
        model: "cidDeletedIdentityTombstone",
        where: [{ field: "id", value: t.id }],
      });
      purgedTombstones++;
    }
  }

  // 4. 清理超过留存期（180–400 天，默认 365 天）的审计日志（FR-B29）
  const parsedRetention = Number(env.AUDIT_RETENTION_DAYS);
  const retentionDays = clampAuditRetentionDays(
    Number.isFinite(parsedRetention) ? parsedRetention : undefined,
  );
  const auditCutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
  let purgedAuditLogs = 0;

  const auditRows = await adapter.findMany<{ id: string; createdAt: Date | string }>({
    model: "cidAuditLog",
    limit: 500,
  });
  for (const row of auditRows) {
    if (toEpochMs(row.createdAt) <= auditCutoffMs) {
      await adapter.delete({
        model: "cidAuditLog",
        where: [{ field: "id", value: row.id }],
      });
      purgedAuditLogs++;
    }
  }

  return {
    processedDeletions,
    deliveredEvents,
    retriedEvents,
    deadLetteredEvents,
    purgedTombstones,
    purgedAuditLogs,
  };
}

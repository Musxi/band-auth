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
  buildDefaultPlatformPoolContext,
  normalizeSubScope,
  type DnsResolver,
  type PoolContext,
} from "@idp/contracts";
import {
  buildLogoutTokenPayload,
  computeRetryTransition,
  deliverBackchannelLogout,
  LOGOUT_TOKEN_TYP,
  type BackchannelDeliveryOptions,
  type OutboxEventType,
} from "@idp/events";
import {
  clampAuditRetentionDays,
  computeSubjectForClient,
  executePermanentUserDeletion,
  getTombstoneSecret,
  type GovernancePluginOptions,
} from "@idp/governance";
import { pollPendingCustomDomains } from "./custom-domains-cron.ts";
import { deliverWebhookOutboxRow } from "./env.ts";
import { createAuth, resolveMailer, type AuthEnv } from "./index.ts";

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
  /** 是否按分钟取模降频执行低频清理与域名轮询（生产 Cron 启用，默认 false 全量执行以兼容测试） */
  respectScheduleCadence?: boolean;
  /** 可选覆盖当前时间戳（毫秒），便于确定性单测退避窗口与到期清理 */
  nowMs?: number;
  /** 可选注入 Cloudflare for SaaS fetch 实现（便于测试自定义域名轮询） */
  cfSaasFetch?: typeof fetch;
  /** 可选 DNS 解析器（用于 Webhook 出站 SSRF 防护与测试注入） */
  dnsResolver?: DnsResolver;
}

export interface SingleDeliveryOutcome {
  outboxId: string;
  status: string;
  receiptStatus: string;
  latencyMs: number;
  attempts: number;
  errorReason?: string;
}

function hasD1Database(env: AuthEnv): boolean {
  return Boolean(env.DB && typeof env.DB.prepare === "function");
}

function buildProtocolOrigin(baseUrl: string): string {
  try {
    return new URL(baseUrl).origin;
  } catch {
    return "https://localhost";
  }
}

function buildProtocolScheme(baseUrl: string): "http" | "https" {
  return baseUrl.trim().startsWith("http://") ? "http" : "https";
}

async function resolvePoolContextByIds(
  env: AuthEnv,
  poolId: string,
  hintTenantId?: string | null,
  hintDomainId?: string | null,
): Promise<PoolContext> {
  const baseCtx = buildDefaultPlatformPoolContext(env.BETTER_AUTH_URL);
  const normalizedPoolId = poolId.trim() || "platform";
  if (normalizedPoolId === "platform" || !hasD1Database(env)) {
    return baseCtx;
  }

  const origin = buildProtocolOrigin(env.BETTER_AUTH_URL);
  const scheme = buildProtocolScheme(env.BETTER_AUTH_URL);

  try {
    const poolRow = await env.DB.prepare(
      `SELECT "id", "tenantId", "slug", "name", "isDefault", "signupEnabled", "subScope"
       FROM "cidUserPool" WHERE "id" = ? LIMIT 1`,
    )
      .bind(normalizedPoolId)
      .first<{
        id: string;
        tenantId: string;
        slug: string;
        name: string;
        isDefault: number | boolean;
        signupEnabled: number | boolean;
        subScope?: string | null;
      }>();

    const tenantId = poolRow?.tenantId || hintTenantId?.trim() || "platform";
    const tenantRow =
      tenantId !== "platform"
        ? await env.DB.prepare(`SELECT "slug", "name" FROM "cidTenant" WHERE "id" = ? LIMIT 1`)
            .bind(tenantId)
            .first<{ slug: string; name: string }>()
        : null;

    const domainRow = hintDomainId
      ? await env.DB.prepare(
          `SELECT "hostname" FROM "cidTenantDomain" WHERE "id" = ? AND "status" = 'active' LIMIT 1`,
        )
          .bind(hintDomainId)
          .first<{ hostname: string }>()
      : await env.DB.prepare(
          `SELECT "hostname" FROM "cidTenantDomain" WHERE "poolId" = ? AND "status" = 'active' LIMIT 1`,
        )
          .bind(normalizedPoolId)
          .first<{ hostname: string }>();

    const tenantSlug = tenantRow?.slug || tenantId;
    const poolSlug = poolRow?.slug || normalizedPoolId;
    const subScope = normalizeSubScope(poolRow?.subScope, "pool");
    const signupEnabled = Boolean(poolRow?.signupEnabled);
    const brandName = poolRow?.name || tenantRow?.name;

    if (domainRow?.hostname) {
      const domainBaseUrl = `${scheme}://${domainRow.hostname}`;
      return {
        mode: "custom_domain",
        tenantId,
        tenantSlug,
        poolId: normalizedPoolId,
        poolSlug,
        hostname: domainRow.hostname.split(":")[0] || domainRow.hostname,
        baseURL: domainBaseUrl,
        basePath: "/",
        issuer: domainBaseUrl,
        cookiePrefix: `idp_${normalizedPoolId.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
        passkeyEnabled: true,
        signupEnabled,
        subScope,
        ...(brandName ? { brandName } : {}),
      };
    }

    const isDefault = Boolean(poolRow?.isDefault) || poolSlug === "main";
    const basePath = isDefault ? `/t/${tenantSlug}` : `/t/${tenantSlug}/${poolSlug}`;
    const fullIssuer = `${origin}${basePath}`;
    return {
      mode: "path_fallback",
      tenantId,
      tenantSlug,
      poolId: normalizedPoolId,
      poolSlug,
      hostname: baseCtx.hostname,
      baseURL: fullIssuer,
      basePath,
      issuer: fullIssuer,
      cookiePrefix: `idp_${normalizedPoolId.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
      passkeyEnabled: false,
      signupEnabled,
      subScope,
      ...(brandName ? { brandName } : {}),
    };
  } catch {
    return { ...baseCtx, poolId: normalizedPoolId };
  }
}

async function resolvePoolContextForClient(env: AuthEnv, clientId: string): Promise<PoolContext> {
  const baseCtx = buildDefaultPlatformPoolContext(env.BETTER_AUTH_URL);
  if (!hasD1Database(env)) return baseCtx;
  try {
    const site = await env.DB.prepare(
      `SELECT "tenantId", "poolId", "authDomainId" FROM "cidTenantSite" WHERE "clientId" = ? LIMIT 1`,
    )
      .bind(clientId)
      .first<{ tenantId?: string | null; poolId?: string | null; authDomainId?: string | null }>();
    const client = await env.DB.prepare(
      `SELECT "poolId" FROM "oauthClient" WHERE "clientId" = ? LIMIT 1`,
    )
      .bind(clientId)
      .first<{ poolId?: string | null }>();
    const poolId = site?.poolId?.trim() || client?.poolId?.trim() || baseCtx.poolId;
    if (poolId === "platform") return baseCtx;
    return resolvePoolContextByIds(env, poolId, site?.tenantId, site?.authDomainId);
  } catch {
    return baseCtx;
  }
}

async function claimOutboxRowAtomically(
  env: AuthEnv,
  outboxId: string,
  force: boolean,
): Promise<boolean> {
  if (!hasD1Database(env)) return true;
  const sql = force
    ? `UPDATE "cidEventOutbox" SET "status" = 'delivering' WHERE "id" = ? AND "status" != 'delivering'`
    : `UPDATE "cidEventOutbox" SET "status" = 'delivering' WHERE "id" = ? AND "status" = 'pending'`;
  const res = await env.DB.prepare(sql).bind(outboxId).run();
  const changes = typeof res.meta?.changes === "number" ? res.meta.changes : 1;
  return changes > 0;
}

/**
 * 投递单条 cidEventOutbox 记录：
 * - 通过 D1 条件更新原子认领（pending → delivering），防 Cron 与手动重投并发重复投递；
 * - 使用 Better Auth 官方 signJWT 与 D1 JWKS 私钥签发 typ="logout+jwt" 的标准 logout_token（无 nonce）；
 * - 出站严格经过 lib/url-guard.mjs 与 redirect: "manual"；
 * - 写入 cidEventReceipt（含 latencyMs 与 status）；
 * - 失败时严格按 0 → 1m → 5m → 25m → dead_letter 更新 attempts 与 nextAttemptAt。
 */
export async function deliverSingleOutboxEvent(
  env: AuthEnv,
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
    poolId?: string | null;
    webhookId?: string | null;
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

  const claimed = await claimOutboxRowAtomically(env, row.id, Boolean(opts.force));
  if (!claimed) {
    return {
      outboxId: row.id,
      status: row.status,
      receiptStatus: "skipped_concurrent",
      latencyMs: 0,
      attempts: row.attempts,
    };
  }

  try {
    if (Boolean(row.webhookId?.trim()) || row.eventType.startsWith("webhook:")) {
      return await deliverWebhookOutboxRow({
        adapter: adapter as never,
        env,
        row,
        force: opts.force,
        nowMs,
        fetchImpl: opts.fetchImpl,
        dnsResolver: opts.dnsResolver,
      });
    }

    const poolContext = await resolvePoolContextForClient(env, row.clientId);
    const poolAuth =
      poolContext.poolId === "platform" ? auth : createAuth(env, { poolContext });
    const poolAuthCtx = poolContext.poolId === "platform" ? authCtx : await poolAuth.$context;
    const poolAdapter = poolAuthCtx.adapter as unknown as GenericAdapter;

    const client = await poolAdapter.findOne<{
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
      subject = await computeSubjectForClient(poolAdapter, {
        userId: payloadData.userId.trim(),
        clientId: row.clientId,
        pairwiseSecret: env.PAIRWISE_SECRET,
        poolContext,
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
      issuer: poolContext.issuer,
      audience: row.clientId,
      subject,
      eventType,
      sid,
      nowSec: Math.floor(nowMs / 1000),
    });

    // 使用 Better Auth 官方 signJWT（与所属池 /jwks 同一密钥对），头部显式声明 typ="logout+jwt"
    const signedLogoutToken = await signJWT(
      { context: poolAuthCtx } as never,
      {
        options: {},
        header: { typ: LOGOUT_TOKEN_TYP },
        payload: logoutPayload as unknown as Record<string, unknown>,
      },
    );

    const delivery = await deliverBackchannelLogout(targetUri, signedLogoutToken, {
      fetchImpl: opts.fetchImpl ?? env.OUTBOX_FETCH,
      timeoutMs: opts.timeoutMs,
      dnsResolver: opts.dnsResolver ?? env.OUTBOUND_DNS_RESOLVER,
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
  } catch (err) {
    // 投递前异常回滚状态，防止记录永久卡死在 delivering
    await adapter
      .update({
        model: "cidEventOutbox",
        where: [{ field: "id", value: row.id }],
        update: { status: row.status === "delivering" ? "pending" : row.status },
      })
      .catch(() => {});
    throw err;
  }
}

export interface ScheduledMaintenanceResult {
  processedDeletions: number;
  deliveredEvents: number;
  retriedEvents: number;
  deadLetteredEvents: number;
  purgedTombstones: number;
  purgedAuditLogs: number;
  checkedDomains: number;
  activatedDomains: number;
  failedDomains: number;
}

/**
 * Cloudflare Workers scheduled() Cron 入口统一执行的定时维护任务。
 */
export async function runScheduledMaintenance(
  env: AuthEnv,
  opts: OutboxDeliveryRunOptions = {},
): Promise<ScheduledMaintenanceResult> {
  const nowMs = opts.nowMs ?? Date.now();
  const auth = createAuth(env);
  const authCtx = await auth.$context;
  const adapter = authCtx.adapter as unknown as GenericAdapter;
  const mailer = resolveMailer(env);

  const pluginOpts: GovernancePluginOptions = {
    tombstoneSecret: env.TOMBSTONE_SECRET,
    appSecret: env.BETTER_AUTH_SECRET,
  };
  const tombstoneSecret = getTombstoneSecret(pluginOpts, env.BETTER_AUTH_SECRET);

  const nowIso = new Date(nowMs).toISOString();
  const useSql = hasD1Database(env);
  const minuteOfHour = Math.floor(nowMs / 60_000) % 60;
  const runEvery5Min = !opts.respectScheduleCadence || minuteOfHour % 5 === 0;
  const runHourly = !opts.respectScheduleCadence || minuteOfHour === 0;

  // 1. 执行到期冷静期的永久注销 + 写 365 天多标识符 HMAC 墓碑 + 入队 account_deleted outbox（生产 Cron 每 5 分钟执行）
  let processedDeletions = 0;
  if (runEvery5Min) {
    let dueDeletions: Array<{
      id: string;
      userId: string;
      poolId?: string | null;
      status: string;
      reason?: string | null;
      scheduledDeleteAt: Date | string;
    }>;

    if (useSql) {
      const q = await env.DB.prepare(
        `SELECT r."id", r."userId", u."poolId" AS "poolId", r."status", r."reason", r."scheduledDeleteAt"
         FROM "cidAccountDeletionRequest" r
         LEFT JOIN "user" u ON u."id" = r."userId"
         WHERE r."status" = 'cooling_down'
           AND ((typeof(r."scheduledDeleteAt") = 'text' AND r."scheduledDeleteAt" <= ?)
             OR (typeof(r."scheduledDeleteAt") IN ('integer', 'real') AND r."scheduledDeleteAt" <= ?))
         ORDER BY r."scheduledDeleteAt" ASC
         LIMIT 100`,
      )
        .bind(nowIso, nowMs)
        .all<{
          id: string;
          userId: string;
          poolId?: string | null;
          status: string;
          reason?: string | null;
          scheduledDeleteAt: string;
        }>();
      dueDeletions = q.results ?? [];
    } else {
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
      dueDeletions = coolingRequests.filter((req) => toEpochMs(req.scheduledDeleteAt) <= nowMs);
    }

    const poolAdapterCache = new Map<
      string,
      { adapter: GenericAdapter; poolContext: PoolContext }
    >([["platform", { adapter, poolContext: buildDefaultPlatformPoolContext(env.BETTER_AUTH_URL) }]]);
    for (const req of dueDeletions) {
      const targetPoolId = req.poolId?.trim() || "platform";
      let targetEntry = poolAdapterCache.get(targetPoolId);
      if (!targetEntry) {
        const poolContext = await resolvePoolContextByIds(env, targetPoolId);
        const poolAuth = createAuth(env, { poolContext });
        const targetAdapter = (await poolAuth.$context).adapter as unknown as GenericAdapter;
        targetEntry = { adapter: targetAdapter, poolContext };
        poolAdapterCache.set(targetPoolId, targetEntry);
      }
      // 兼容直接 SQL 插入且未指定 poolId 的历史/测试 account 行（poolId IS NULL），确保 unionid/phone 墓碑不遗漏
      const extraIdentifiers: Array<{ type: "email" | "phone" | "unionid"; value: string }> = [];
      if (useSql && targetPoolId === "platform") {
        try {
          const legacyAccounts = await env.DB.prepare(
            `SELECT "providerId", "accountId" FROM "account" WHERE "userId" = ? AND "poolId" IS NULL LIMIT 50`,
          )
            .bind(req.userId)
            .all<{ providerId: string; accountId: string }>();
          for (const acc of legacyAccounts.results ?? []) {
            const provider = String(acc.providerId || "").toLowerCase();
            const accountId = String(acc.accountId || "").trim();
            if (!accountId) continue;
            if (provider === "wechat" || provider === "weixin") {
              extraIdentifiers.push({ type: "unionid", value: accountId });
            } else if (provider === "phone" || provider === "phone-number") {
              extraIdentifiers.push({ type: "phone", value: accountId });
            }
          }
        } catch {
          // ignore if schema/mock db lacks column
        }
      }

      const poolMailer =
        targetEntry.poolContext.mode === "platform"
          ? mailer
          : resolveMailer(env, {
              tenantId: targetEntry.poolContext.tenantId,
              appName: targetEntry.poolContext.brandName?.trim() || undefined,
              brandName: targetEntry.poolContext.brandName,
              logoUrl: targetEntry.poolContext.logoUrl,
              hidePlatformBrand: true,
              poolMode: targetEntry.poolContext.mode,
              poolHostname: targetEntry.poolContext.hostname,
              baseUrl: targetEntry.poolContext.baseURL,
            });

      const outcome = await executePermanentUserDeletion(targetEntry.adapter, {
        userId: req.userId,
        tombstoneSecret,
        pairwiseSecret: env.PAIRWISE_SECRET,
        poolId: targetPoolId,
        poolContext: targetEntry.poolContext,
        reason: req.reason,
        ...(extraIdentifiers.length > 0 ? { extraIdentifiers } : {}),
        mailer: {
          send: (msg) =>
            poolMailer.send({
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
  }

  // 2. 扫描到期 pending Outbox 并可靠投递（SQL 下推 nextAttemptAt <= now + ASC 排序，彻底防止未来退避事件饿死新事件）
  let deliveredEvents = 0;
  let retriedEvents = 0;
  let deadLetteredEvents = 0;

  let dueOutboxIds: string[];
  if (useSql) {
    const q = await env.DB.prepare(
      `SELECT "id"
       FROM "cidEventOutbox"
       WHERE "status" = 'pending'
         AND ((typeof("nextAttemptAt") = 'text' AND "nextAttemptAt" <= ?)
           OR (typeof("nextAttemptAt") IN ('integer', 'real') AND "nextAttemptAt" <= ?))
       ORDER BY "nextAttemptAt" ASC
       LIMIT 100`,
    )
      .bind(nowIso, nowMs)
      .all<{ id: string }>();
    dueOutboxIds = (q.results ?? []).map((r) => r.id);
  } else {
    const pendingOutbox = await adapter.findMany<{
      id: string;
      status: string;
      nextAttemptAt: Date | string;
    }>({
      model: "cidEventOutbox",
      where: [{ field: "status", value: "pending" }],
      limit: 100,
    });
    dueOutboxIds = pendingOutbox
      .filter((event) => toEpochMs(event.nextAttemptAt) <= nowMs)
      .map((event) => event.id);
  }

  for (const eventId of dueOutboxIds) {
    const outcome = await deliverSingleOutboxEvent(env, eventId, {
      ...opts,
      nowMs,
    });
    if (outcome.receiptStatus === "skipped_concurrent") continue;
    if (outcome.status === "delivered") deliveredEvents++;
    else if (outcome.status === "dead_letter") deadLetteredEvents++;
    else retriedEvents++;
  }

  // 3. 清理已过期的墓碑记录（生产 Cron 每小时执行，FR-B09）
  let purgedTombstones = 0;
  if (runHourly) {
    if (useSql) {
      const delRes = await env.DB.prepare(
        `DELETE FROM "cidDeletedIdentityTombstone"
         WHERE (typeof("expiresAt") = 'text' AND "expiresAt" <= ?)
            OR (typeof("expiresAt") IN ('integer', 'real') AND "expiresAt" <= ?)`,
      )
        .bind(nowIso, nowMs)
        .run();
      purgedTombstones = typeof delRes.meta?.changes === "number" ? delRes.meta.changes : 0;
    } else {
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
    }
  }

  // 4. 清理超过留存期（180–400 天，默认 365 天）的审计日志（生产 Cron 每小时执行，FR-B29）
  let purgedAuditLogs = 0;
  if (runHourly) {
    const parsedRetention = Number(env.AUDIT_RETENTION_DAYS);
    const retentionDays = clampAuditRetentionDays(
      Number.isFinite(parsedRetention) ? parsedRetention : undefined,
    );
    const auditCutoffMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
    const auditCutoffIso = new Date(auditCutoffMs).toISOString();

    if (useSql) {
      const delAudit = await env.DB.prepare(
        `DELETE FROM "cidAuditLog"
         WHERE (typeof("createdAt") = 'text' AND "createdAt" <= ?)
            OR (typeof("createdAt") IN ('integer', 'real') AND "createdAt" <= ?)`,
      )
        .bind(auditCutoffIso, auditCutoffMs)
        .run();
      purgedAuditLogs = typeof delAudit.meta?.changes === "number" ? delAudit.meta.changes : 0;
    } else {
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
    }
  }

  // 5. 轮询 pending 的 Cloudflare for SaaS 自定义域名验证与 SSL 签发状态（生产 Cron 每 5 分钟执行）
  const domainPoll = runEvery5Min
    ? await pollPendingCustomDomains({
        env,
        adapter,
        useSql,
        nowMs,
        fetchImpl: opts.cfSaasFetch,
      })
    : { checkedDomains: 0, activatedDomains: 0, failedDomains: 0 };

  return {
    processedDeletions,
    deliveredEvents,
    retriedEvents,
    deadLetteredEvents,
    purgedTombstones,
    purgedAuditLogs,
    checkedDomains: domainPoll.checkedDomains,
    activatedDomains: domainPoll.activatedDomains,
    failedDomains: domainPoll.failedDomains,
  };
}

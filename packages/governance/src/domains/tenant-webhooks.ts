/**
 * 租户级 Webhook 订阅治理与可靠投递域（ADR-005 / M2）：
 * - GET/POST  /platform/tenants/:tenantId/webhooks
 * - PATCH/DEL /platform/webhooks/:webhookId
 * - POST      /platform/webhooks/:webhookId/rotate-secret（24h 双密钥平滑轮换）
 * - POST      /platform/webhooks/:webhookId/test（即时 Standard Webhooks 签名测试）
 * - GET       /platform/webhooks/:webhookId/deliveries（投递历史查询）
 * - 导出 enqueueTenantWebhookEvents 与 deliverTenantWebhookEvent(adapter, options, event) 供 hooks-after 与 Cron 调用
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import {
  AppError,
  type PoolContext,
  type TenantWebhookDeliveryDto,
  type TenantWebhookDto,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
  canAccessTenant,
  getClientIp,
  safeParseJsonArray,
  toIsoString,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import { ensureTenantDefaultPool } from "./pools.ts";
import {
  errorResponse,
  getAdapter,
  getAppSecret,
  getRequestHeaders,
  guardWriteRequest,
  jsonResponse,
  readJsonBody,
  readParam,
  readQueryParam,
  requireSessionAndActor,
  type PoolRow,
  type SiteRow,
  type TenantRow,
} from "./shared.ts";
import {
  encryptStoredSecret,
  executeSignedWebhookRequest,
  generateWebhookSecret,
  resolveWebhookSecrets,
  resolveWebhookSubForHook,
  validateOutboundEndpointUrl,
} from "./standard-webhook.ts";

export interface TenantWebhookRow {
  id: string;
  tenantId: string;
  poolId: string;
  siteId?: string | null;
  url: string;
  eventsJson: string;
  secretEnc: string;
  prevSecretEnc?: string | null;
  prevSecretExpiresAt?: Date | string | null;
  status: string;
  createdAt: Date | string;
  updatedAt: Date | string;
}

const RETRY_DELAYS_MS = [0, 60_000, 300_000, 1_500_000] as const;
const SECRET_OVERLAP_MS = 24 * 3600 * 1000;

function normalizeWebhookEvents(raw: unknown): string[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new AppError("invalid_request", "events 必须为非空事件名数组");
  }
  const set = new Set<string>();
  for (const item of raw.slice(0, 30)) {
    if (typeof item !== "string" || !/^[a-z0-9._*-]{2,64}$/i.test(item.trim())) {
      throw new AppError("invalid_request", `非法 Webhook 事件名: ${String(item)}`);
    }
    set.add(item.trim());
  }
  return [...set];
}

function formatWebhookDto(row: TenantWebhookRow): TenantWebhookDto {
  return {
    id: row.id,
    tenantId: row.tenantId,
    poolId: row.poolId,
    siteId: row.siteId ?? null,
    url: row.url,
    events: safeParseJsonArray(row.eventsJson),
    status: row.status === "disabled" ? "disabled" : "active",
    hasSecret: Boolean(row.secretEnc),
    prevSecretExpiresAt: row.prevSecretExpiresAt ? toIsoString(row.prevSecretExpiresAt) : null,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

/** 将池内关键安全事件入队至已订阅该事件的所有活跃 Webhook */
export async function enqueueTenantWebhookEvents(
  adapter: GenericAdapter,
  params: {
    poolId?: string | null;
    tenantId?: string | null;
    siteId?: string | null;
    eventType: string;
    clientId?: string | null;
    payload: Record<string, unknown>;
    userId?: string | null;
    pairwiseSecret?: string | null;
    poolContext?: PoolContext;
    getPoolAdapter?: (poolId: string) => GenericAdapter;
    resolveSubjectForSite?: (target: {
      siteId: string | null;
      clientId: string | null;
    }) => Promise<string | null>;
  },
): Promise<string[]> {
  if (!params.poolId) return [];
  const hooks = await adapter
    .findMany<TenantWebhookRow>({
      model: "cidTenantWebhook",
      where: [{ field: "poolId", value: params.poolId }],
      limit: 100,
    })
    .catch(() => []);

  let resolvedSiteId = params.siteId?.trim() || null;
  if (!resolvedSiteId && params.clientId?.trim() && hooks.some((h) => Boolean(h.siteId))) {
    const siteRow = await adapter
      .findOne<{ id: string }>({
        model: "cidTenantSite",
        where: [{ field: "clientId", value: params.clientId.trim() }],
      })
      .catch(() => null);
    resolvedSiteId = siteRow?.id ?? null;
  }

  const hasExplicitSiteScope = Boolean(resolvedSiteId || params.clientId?.trim());
  const matched = hooks.filter((h) => {
    if (h.status !== "active") return false;
    if (h.siteId && hasExplicitSiteScope) {
      const matchesSite = Boolean(resolvedSiteId && h.siteId === resolvedSiteId);
      const matchesClient = Boolean(params.clientId && h.siteId === params.clientId);
      if (!matchesSite && !matchesClient) return false;
    }
    const events = safeParseJsonArray(h.eventsJson);
    return events.includes("*") || events.includes(params.eventType);
  });
  if (matched.length === 0) return [];

  const needsPerSiteSub = Boolean(params.userId || params.resolveSubjectForSite);
  const poolSites = needsPerSiteSub
    ? await adapter
        .findMany<SiteRow>({
          model: "cidTenantSite",
          where: [{ field: "poolId", value: params.poolId }],
          limit: 100,
        })
        .catch(() => [] as SiteRow[])
    : [];
  const activePoolSites = poolSites.filter((s) => !s.deletedAt && s.status !== "disabled");
  const soleActiveSite = activePoolSites.length === 1 ? activePoolSites[0]! : null;
  const subCache = new Map<string, string | null>();
  const now = new Date();
  const staticPayloadJson = !needsPerSiteSub
    ? JSON.stringify({
        event: params.eventType,
        poolId: params.poolId,
        tenantId: params.tenantId ?? null,
        timestamp: now.toISOString(),
        data: params.payload,
      })
    : "";

  const createdIds: string[] = [];
  for (const wh of matched) {
    let payloadJson = staticPayloadJson;
    let outboxClientId = params.clientId || wh.siteId || "pool";
    if (needsPerSiteSub && params.userId) {
      let targetSite: { id: string; clientId: string; tenantId?: string | null } | null = null;
      if (wh.siteId) {
        targetSite =
          poolSites.find((s) => s.id === wh.siteId || s.clientId === wh.siteId) ??
          (await adapter
            .findOne<SiteRow>({ model: "cidTenantSite", where: [{ field: "id", value: wh.siteId }] })
            .catch(() => null));
      } else if (params.clientId) {
        targetSite =
          poolSites.find((s) => s.clientId === params.clientId) ??
          ({ id: resolvedSiteId || "", clientId: params.clientId } as SiteRow);
      } else if (soleActiveSite) {
        targetSite = soleActiveSite;
      }
      if (targetSite?.clientId) outboxClientId = targetSite.clientId;
      const cacheKey = targetSite?.clientId || "__pool__";
      let derivedSub = subCache.get(cacheKey);
      if (derivedSub === undefined) {
        derivedSub = await resolveWebhookSubForHook(
          adapter,
          {
            userId: params.userId,
            poolId: params.poolId,
            tenantId: params.tenantId ?? wh.tenantId,
            pairwiseSecret: params.pairwiseSecret,
            poolContext: params.poolContext,
            getPoolAdapter: params.getPoolAdapter,
            resolveSubjectForSite: params.resolveSubjectForSite,
          },
          targetSite,
        ).catch(() => null);
        subCache.set(cacheKey, derivedSub);
      }
      const data = derivedSub ? { ...params.payload, sub: derivedSub } : params.payload;
      payloadJson = JSON.stringify({
        event: params.eventType,
        poolId: params.poolId,
        tenantId: params.tenantId ?? wh.tenantId ?? null,
        timestamp: now.toISOString(),
        data,
      });
    }
    const row = await adapter
      .create<{ id: string }>({
        model: "cidEventOutbox",
        data: {
          eventType: `webhook:${params.eventType}`,
          clientId: outboxClientId,
          poolId: wh.poolId,
          webhookId: wh.id,
          payloadJson,
          attempts: 0,
          nextAttemptAt: now,
          status: "pending",
          createdAt: now,
        },
      })
      .catch(() => null);
    if (row?.id) createdIds.push(row.id);
  }
  return createdIds;
}

/**
 * 供 @idp/auth Cron 调度器调用的单条租户 Webhook Outbox 投递执行器：
 * - 自动解密当前密钥及 24h 重叠期内的旧密钥并附带 Standard Webhooks 签名；
 * - 强制走 SSRF 守卫，按 0 → 1m → 5m → 25m → dead_letter 退避推进并写入回执。
 */
export async function deliverTenantWebhookEvent(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  event: {
    id: string;
    eventType: string;
    clientId: string;
    poolId?: string | null;
    webhookId?: string | null;
    payloadJson: string;
    attempts: number;
  },
  nowMs = Date.now(),
): Promise<{
  status: "delivered" | "pending" | "dead_letter";
  statusCode?: number;
  latencyMs: number;
  errorReason?: string;
}> {
  if (!event.webhookId) {
    return { status: "dead_letter", latencyMs: 0, errorReason: "missing_webhook_id" };
  }
  const wh = await adapter.findOne<TenantWebhookRow>({
    model: "cidTenantWebhook",
    where: [{ field: "id", value: event.webhookId }],
  });
  if (!wh || wh.status !== "active") {
    await adapter.update({
      model: "cidEventOutbox",
      where: [{ field: "id", value: event.id }],
      update: { status: "dead_letter" },
    });
    return { status: "dead_letter", latencyMs: 0, errorReason: "webhook_inactive_or_deleted" };
  }

  const secretMaterial = options.appSecret || options.pairwiseSecret || "";
  const { primarySecret, prevSecret } = await resolveWebhookSecrets(wh, options, secretMaterial, nowMs);
  if (!primarySecret) {
    return { status: "dead_letter", latencyMs: 0, errorReason: "webhook_secret_decrypt_failed" };
  }

  const outcome = await executeSignedWebhookRequest(options, {
    url: wh.url,
    secret: primarySecret,
    prevSecret,
    payloadJson: event.payloadJson,
    msgId: event.id,
  });

  await adapter
    .create({
      model: "cidEventReceipt",
      data: {
        outboxId: event.id,
        clientId: event.clientId || wh.id,
        status: outcome.ok ? "delivered" : "failed",
        latencyMs: outcome.latencyMs,
        receivedAt: new Date(nowMs),
      },
    })
    .catch(() => {});

  if (outcome.ok) {
    await adapter.update({
      model: "cidEventOutbox",
      where: [{ field: "id", value: event.id }],
      update: { status: "delivered", attempts: event.attempts + 1 },
    });
    return { status: "delivered", statusCode: outcome.statusCode, latencyMs: outcome.latencyMs };
  }

  const nextAttempts = Math.max(0, event.attempts) + 1;
  const nextDelay = RETRY_DELAYS_MS[nextAttempts];
  if (nextDelay === undefined) {
    await adapter.update({
      model: "cidEventOutbox",
      where: [{ field: "id", value: event.id }],
      update: { status: "dead_letter", attempts: nextAttempts },
    });
    return {
      status: "dead_letter",
      statusCode: outcome.statusCode,
      latencyMs: outcome.latencyMs,
      errorReason: outcome.errorReason,
    };
  }

  await adapter.update({
    model: "cidEventOutbox",
    where: [{ field: "id", value: event.id }],
    update: {
      status: "pending",
      attempts: nextAttempts,
      nextAttemptAt: new Date(nowMs + nextDelay),
    },
  });
  return {
    status: "pending",
    statusCode: outcome.statusCode,
    latencyMs: outcome.latencyMs,
    errorReason: outcome.errorReason,
  };
}

export function buildTenantWebhookEndpoints(options: GovernancePluginOptions = {}) {
  return {
    listTenantWebhooks: createAuthEndpoint(
      "/platform/tenants/:tenantId/webhooks",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const { actor } = await requireSessionAndActor(ctx);
          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该租户的 Webhook 列表");
          }
          const adapter = getAdapter(ctx);
          const poolFilter = readQueryParam(ctx, "poolId");
          const rows = await adapter.findMany<TenantWebhookRow>({
            model: "cidTenantWebhook",
            where: [{ field: "tenantId", value: tenantId }],
            limit: 200,
            sortBy: { field: "createdAt", direction: "desc" },
          });
          const filtered = poolFilter ? rows.filter((r) => r.poolId === poolFilter) : rows;
          return jsonResponse({ webhooks: filtered.map(formatWebhookDto) });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    createTenantWebhook: createAuthEndpoint(
      "/platform/tenants/:tenantId/webhooks",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.webhook.create",
            targetType: "tenant_webhook",
            tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          let pool: PoolRow | null = null;
          if (typeof body.poolId === "string" && body.poolId.trim()) {
            pool = await adapter.findOne<PoolRow>({
              model: "cidUserPool",
              where: [{ field: "id", value: body.poolId.trim() }],
            });
            if (!pool) throw new AppError("not_found", "指定的用户池不存在");
            if (pool.tenantId !== tenantId) throw new AppError("pool_mismatch", "用户池不属于当前租户");
          } else {
            pool = await ensureTenantDefaultPool(adapter, tenantId);
          }

          let siteId: string | null = null;
          if (typeof body.siteId === "string" && body.siteId.trim()) {
            const site = await adapter.findOne<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "id", value: body.siteId.trim() }],
            });
            if (!site || site.tenantId !== tenantId || (site.poolId && site.poolId !== pool.id)) {
              throw new AppError("pool_mismatch", "站点不存在或不属于当前租户与用户池");
            }
            siteId = site.id;
          }

          const url = validateOutboundEndpointUrl(body.url, options, "url");
          const events = normalizeWebhookEvents(body.events);
          const plainSecret = generateWebhookSecret();
          const secretEnc = await encryptStoredSecret(plainSecret, options, getAppSecret(ctx, options));

          const now = new Date();
          const created = await adapter.create<TenantWebhookRow>({
            model: "cidTenantWebhook",
            data: {
              tenantId,
              poolId: pool.id,
              siteId,
              url,
              eventsJson: JSON.stringify(events),
              secretEnc,
              prevSecretEnc: null,
              prevSecretExpiresAt: null,
              status: "active",
              createdAt: now,
              updatedAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.webhook.create",
            tenantId,
            poolId: pool.id,
            siteId,
            targetType: "tenant_webhook",
            targetId: created.id,
            result: "success",
            snapshot: { url, events },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            { webhook: formatWebhookDto(created), secret: plainSecret, shownOnce: true },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateTenantWebhook: createAuthEndpoint(
      "/platform/webhooks/:webhookId",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const webhookId = readParam(ctx, "webhookId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const wh = await adapter.findOne<TenantWebhookRow>({
            model: "cidTenantWebhook",
            where: [{ field: "id", value: webhookId }],
          });
          if (!wh) throw new AppError("not_found", "Webhook 订阅不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.webhook.update",
            targetType: "tenant_webhook",
            targetId: webhookId,
            tenantId: wh.tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, wh.tenantId, "manage"),
          });

          const nextUrl =
            body.url !== undefined ? validateOutboundEndpointUrl(body.url, options, "url") : wh.url;
          const nextEvents =
            body.events !== undefined
              ? normalizeWebhookEvents(body.events)
              : safeParseJsonArray(wh.eventsJson);
          const nextEventsJson =
            body.events !== undefined ? JSON.stringify(nextEvents) : wh.eventsJson;
          const nextStatus =
            body.status === "disabled" || body.status === "active" ? body.status : wh.status;
          const now = new Date();
          const updated = await adapter.update<TenantWebhookRow>({
            model: "cidTenantWebhook",
            where: [{ field: "id", value: webhookId }],
            update: { url: nextUrl, eventsJson: nextEventsJson, status: nextStatus, updatedAt: now },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.webhook.update",
            tenantId: wh.tenantId,
            poolId: wh.poolId,
            siteId: wh.siteId ?? null,
            targetType: "tenant_webhook",
            targetId: webhookId,
            result: "success",
            snapshot: { url: nextUrl, events: nextEvents, status: nextStatus },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            webhook: formatWebhookDto(
              updated ?? { ...wh, url: nextUrl, eventsJson: nextEventsJson, status: nextStatus, updatedAt: now },
            ),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    deleteTenantWebhook: createAuthEndpoint(
      "/platform/webhooks/:webhookId",
      { method: "DELETE", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const webhookId = readParam(ctx, "webhookId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const wh = await adapter.findOne<TenantWebhookRow>({
            model: "cidTenantWebhook",
            where: [{ field: "id", value: webhookId }],
          });
          if (!wh) throw new AppError("not_found", "Webhook 订阅不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.webhook.delete",
            targetType: "tenant_webhook",
            targetId: webhookId,
            tenantId: wh.tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, wh.tenantId, "manage"),
          });

          await adapter.delete({ model: "cidTenantWebhook", where: [{ field: "id", value: webhookId }] });
          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.webhook.delete",
            tenantId: wh.tenantId,
            poolId: wh.poolId,
            targetType: "tenant_webhook",
            targetId: webhookId,
            result: "success",
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ deleted: true, webhookId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    rotateTenantWebhookSecret: createAuthEndpoint(
      "/platform/webhooks/:webhookId/rotate-secret",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const webhookId = readParam(ctx, "webhookId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const wh = await adapter.findOne<TenantWebhookRow>({
            model: "cidTenantWebhook",
            where: [{ field: "id", value: webhookId }],
          });
          if (!wh) throw new AppError("not_found", "Webhook 订阅不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.webhook.rotate_secret",
            targetType: "tenant_webhook",
            targetId: webhookId,
            tenantId: wh.tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, wh.tenantId, "manage"),
          });

          const nextPlain = generateWebhookSecret();
          const nextEnc = await encryptStoredSecret(nextPlain, options, getAppSecret(ctx, options));
          const now = new Date();
          const prevExpiresAt = new Date(now.getTime() + SECRET_OVERLAP_MS);

          const updated = await adapter.update<TenantWebhookRow>({
            model: "cidTenantWebhook",
            where: [{ field: "id", value: webhookId }],
            update: {
              secretEnc: nextEnc,
              prevSecretEnc: wh.secretEnc,
              prevSecretExpiresAt: prevExpiresAt,
              updatedAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.webhook.rotate_secret",
            tenantId: wh.tenantId,
            poolId: wh.poolId,
            targetType: "tenant_webhook",
            targetId: webhookId,
            result: "success",
            snapshot: { prevSecretExpiresAt: prevExpiresAt.toISOString() },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            webhook: formatWebhookDto(
              updated ?? {
                ...wh,
                secretEnc: nextEnc,
                prevSecretEnc: wh.secretEnc,
                prevSecretExpiresAt: prevExpiresAt,
                updatedAt: now,
              },
            ),
            secret: nextPlain,
            shownOnce: true,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    testTenantWebhook: createAuthEndpoint(
      "/platform/webhooks/:webhookId/test",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const webhookId = readParam(ctx, "webhookId");
          const adapter = getAdapter(ctx);
          const wh = await adapter.findOne<TenantWebhookRow>({
            model: "cidTenantWebhook",
            where: [{ field: "id", value: webhookId }],
          });
          if (!wh) throw new AppError("not_found", "Webhook 订阅不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.webhook.test",
            targetType: "tenant_webhook",
            targetId: webhookId,
            tenantId: wh.tenantId,
            checkRole: (a) => canAccessTenant(a, wh.tenantId, "manage"),
          });

          const secretMaterial = getAppSecret(ctx, options);
          const nowMs = Date.now();
          const { primarySecret, prevSecret } = await resolveWebhookSecrets(wh, options, secretMaterial, nowMs);
          if (!primarySecret) throw new AppError("internal_error", "无法解密 Webhook 签名密钥");

          const payloadJson = JSON.stringify({
            event: "webhook.test",
            webhookId: wh.id,
            tenantId: wh.tenantId,
            poolId: wh.poolId,
            timestamp: new Date(nowMs).toISOString(),
          });
          const outcome = await executeSignedWebhookRequest(options, {
            url: wh.url,
            secret: primarySecret,
            prevSecret,
            payloadJson,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.webhook.test",
            tenantId: wh.tenantId,
            poolId: wh.poolId,
            targetType: "tenant_webhook",
            targetId: webhookId,
            result: outcome.ok ? "success" : "error",
            reason: outcome.errorReason ?? null,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(outcome, outcome.ok ? 200 : 400);
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    listTenantWebhookDeliveries: createAuthEndpoint(
      "/platform/webhooks/:webhookId/deliveries",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const webhookId = readParam(ctx, "webhookId");
          const { actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const wh = await adapter.findOne<TenantWebhookRow>({
            model: "cidTenantWebhook",
            where: [{ field: "id", value: webhookId }],
          });
          if (!wh) throw new AppError("not_found", "Webhook 订阅不存在");
          if (!canAccessTenant(actor, wh.tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该 Webhook 投递历史");
          }

          const rows = await adapter.findMany<{
            id: string;
            webhookId?: string | null;
            eventType: string;
            status: string;
            attempts: number;
            nextAttemptAt: Date | string;
            createdAt: Date | string;
          }>({
            model: "cidEventOutbox",
            where: [{ field: "webhookId", value: webhookId }],
            limit: 100,
            sortBy: { field: "createdAt", direction: "desc" },
          });

          const deliveries: TenantWebhookDeliveryDto[] = rows.map((r) => ({
            id: r.id,
            webhookId,
            eventType: r.eventType,
            status: (r.status as TenantWebhookDeliveryDto["status"]) || "pending",
            attempts: Number(r.attempts ?? 0),
            nextAttemptAt: toIsoString(r.nextAttemptAt),
            createdAt: toIsoString(r.createdAt),
          }));
          return jsonResponse({ deliveries });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

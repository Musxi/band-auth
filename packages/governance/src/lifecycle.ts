/**
 * 账号生命周期、多标识符墓碑、跨租户 membership 与安全事件入队核心原语（PLAN v1.6 P3）。
 *
 * 覆盖 FR-B01, FR-B02, FR-B05, FR-B09, FR-B37a, FR-B42, FR-B43, FR-B47, FR-B51, FR-B57。
 */
import type {
  PoolContext,
  TombstoneIdentifierType,
} from "@idp/contracts";
import { writeAuditLog } from "./audit.ts";
import { enqueueTenantWebhookEvents } from "./domains/tenant-webhooks.ts";
import {
  computeTombstoneHmac,
  isSyntheticEmailAddress,
} from "./crypto.ts";
import { resolveEffectivePolicy } from "./policy.ts";
import {
  safeParseJsonArray,
  safeParseJsonObject,
  toEpochMs,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";
import {
  computeSubjectForClient,
  loadPlatformPolicyQuick,
  resolveClientSubject,
  type ResolvedClientSubject,
} from "./subject.ts";

export { computeSubjectForClient, resolveClientSubject, type ResolvedClientSubject };

export const TOMBSTONE_RETENTION_DAYS = 365;
export const DEFAULT_DELETION_COOLING_OFF_DAYS = 7;
export const MIN_AUDIT_RETENTION_DAYS = 180;
export const MAX_AUDIT_RETENTION_DAYS = 400;
export const DEFAULT_AUDIT_RETENTION_DAYS = 365;

export function getTombstoneSecret(options: GovernancePluginOptions, fallbackSecret: string): string {
  return options.tombstoneSecret || options.appSecret || fallbackSecret;
}

export function clampAuditRetentionDays(raw?: number): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_AUDIT_RETENTION_DAYS;
  return Math.max(MIN_AUDIT_RETENTION_DAYS, Math.min(MAX_AUDIT_RETENTION_DAYS, Math.floor(raw)));
}

/** 校验邮箱域名是否满足站点白名单（FR-B05）；白名单为空时不限制 */
export function isEmailAllowedByDomains(email: string, allowedDomains: readonly string[]): boolean {
  if (!allowedDomains.length) return true;
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return false;
  const domain = trimmed.slice(at + 1);
  return allowedDomains.some((rawRule) => {
    const rule = rawRule.trim().toLowerCase().replace(/^@/, "");
    if (!rule) return false;
    if (rule.startsWith("*.")) {
      const suffix = rule.slice(1); // ".example.edu"
      return domain.endsWith(suffix) && domain.length > suffix.length;
    }
    return domain === rule;
  });
}

/** 检查指定标识符是否命中未过期的墓碑记录（FR-B09，按 poolId 隔离并兼容无 poolId 历史记录） */
export async function isIdentifierTombstoned(
  adapter: GenericAdapter,
  params: {
    identifierType: TombstoneIdentifierType;
    rawValue: string;
    secret: string;
    poolId?: string | null;
    nowMs?: number;
  },
): Promise<{ tombstoned: boolean; hmac: string; expiresAt?: string }> {
  const hmac = await computeTombstoneHmac(params.identifierType, params.rawValue, params.secret);
  const rows = await adapter.findMany<{
    id: string;
    poolId?: string | null;
    identifierType: string;
    identifierHmac: string;
    expiresAt: Date | string;
  }>({
    model: "cidDeletedIdentityTombstone",
    where: [{ field: "identifierHmac", value: hmac }],
    limit: 20,
  });
  if (!rows.length) return { tombstoned: false, hmac };
  const nowMs = params.nowMs ?? Date.now();
  for (const row of rows) {
    if (params.poolId && row.poolId && row.poolId !== params.poolId) {
      continue;
    }
    const expMs = toEpochMs(row.expiresAt);
    if (expMs > nowMs) {
      return {
        tombstoned: true,
        hmac,
        expiresAt: new Date(expMs).toISOString(),
      };
    }
  }
  return { tombstoned: false, hmac };
}

/** 写入单条 365 天多标识符墓碑（幂等更新过期时间，绝不存明文 PII） */
export async function upsertTombstone(
  adapter: GenericAdapter,
  params: {
    identifierType: TombstoneIdentifierType;
    rawValue: string;
    secret: string;
    poolId?: string | null;
    nowMs?: number;
    retentionDays?: number;
  },
): Promise<string | null> {
  const cleaned = params.rawValue.trim();
  if (!cleaned) return null;
  if (params.identifierType === "email" && isSyntheticEmailAddress(cleaned)) {
    return null;
  }

  const hmac = await computeTombstoneHmac(params.identifierType, cleaned, params.secret);
  const nowMs = params.nowMs ?? Date.now();
  const days = params.retentionDays ?? TOMBSTONE_RETENTION_DAYS;
  const now = new Date(nowMs);
  const expiresAt = new Date(nowMs + days * 24 * 60 * 60 * 1000);

  const candidates = await adapter.findMany<{ id: string; poolId?: string | null }>({
    model: "cidDeletedIdentityTombstone",
    where: [{ field: "identifierHmac", value: hmac }],
    limit: 20,
  });
  const existing = candidates.find((row) =>
    params.poolId ? row.poolId === params.poolId : !row.poolId,
  );

  if (existing) {
    await adapter.update({
      model: "cidDeletedIdentityTombstone",
      where: [{ field: "id", value: existing.id }],
      update: { expiresAt },
    });
    return hmac;
  }

  await adapter.create({
    model: "cidDeletedIdentityTombstone",
    data: {
      poolId: params.poolId ?? null,
      identifierType: params.identifierType,
      identifierHmac: hmac,
      createdAt: now,
      expiresAt,
    },
  });
  return hmac;
}

/**
 * 写入或升级租户成员关系（FR-B02 / FR-B51）：
 * - 未验证真实邮箱前 membership 为 pending；
 * - 验证后或合成邮箱（豁免验证）升级为 active；
 * - 已被租户阻断（suspended）时绝不自动改回 active。
 */
export async function ensureTenantMembership(
  adapter: GenericAdapter,
  params: {
    tenantId: string;
    userId: string;
    emailVerified: boolean;
    isSynthetic: boolean;
  },
): Promise<{ status: string; created: boolean }> {
  const existing = await adapter.findOne<{
    id: string;
    status: string;
    joinedAt?: Date | string | null;
  }>({
    model: "cidTenantMembership",
    where: [
      { field: "tenantId", value: params.tenantId },
      { field: "userId", value: params.userId },
    ],
  });

  const canBeActive = params.emailVerified || params.isSynthetic;
  const now = new Date();

  if (!existing) {
    const status = canBeActive ? "active" : "pending";
    await adapter.create({
      model: "cidTenantMembership",
      data: {
        tenantId: params.tenantId,
        userId: params.userId,
        status,
        joinedAt: canBeActive ? now : null,
        removedAt: null,
      },
    });
    return { status, created: true };
  }

  if (existing.status === "suspended") {
    return { status: "suspended", created: false };
  }

  if (existing.status === "pending" && canBeActive) {
    await adapter.update({
      model: "cidTenantMembership",
      where: [{ field: "id", value: existing.id }],
      update: { status: "active", joinedAt: existing.joinedAt ?? now },
    });
    return { status: "active", created: false };
  }

  return { status: existing.status, created: false };
}

/** 将用户全部 pending 状态的租户成员关系激活为 active（邮箱验证通过后调用） */
export async function activatePendingMemberships(
  adapter: GenericAdapter,
  userId: string,
): Promise<number> {
  const rows = await adapter.findMany<{ id: string; status: string }>({
    model: "cidTenantMembership",
    where: [{ field: "userId", value: userId }],
    limit: 200,
  });
  let activated = 0;
  const now = new Date();
  for (const row of rows) {
    if (row.status === "pending") {
      await adapter.update({
        model: "cidTenantMembership",
        where: [{ field: "id", value: row.id }],
        update: { status: "active", joinedAt: now },
      });
      activated++;
    }
  }
  return activated;
}

/** 检查用户是否在指定站点或租户被阻断（FR-B47） */
export async function isUserBlockedForSite(
  adapter: GenericAdapter,
  params: { userId: string; tenantId: string; clientId: string },
): Promise<{ blocked: boolean; reason?: string }> {
  const membership = await adapter.findOne<{ status: string }>({
    model: "cidTenantMembership",
    where: [
      { field: "tenantId", value: params.tenantId },
      { field: "userId", value: params.userId },
    ],
  });
  if (membership?.status === "suspended") {
    return { blocked: true, reason: "tenant_membership_suspended" };
  }

  const clientBlock = await adapter.findOne<{
    id: string;
    reason?: string | null;
    revokedAt?: Date | string | null;
  }>({
    model: "cidClientUserBlock",
    where: [
      { field: "clientId", value: params.clientId },
      { field: "userId", value: params.userId },
    ],
  });
  if (clientBlock && !clientBlock.revokedAt) {
    return { blocked: true, reason: clientBlock.reason || "client_user_blocked" };
  }

  return { blocked: false };
}

/** 收集用户关联的所有 OAuth Client ID（可按租户或指定 clientId 过滤） */
export async function collectUserClientIds(
  adapter: GenericAdapter,
  userId: string,
  filter?: { tenantId?: string; clientId?: string },
): Promise<string[]> {
  if (filter?.clientId) return [filter.clientId];

  if (filter?.tenantId) {
    const sites = await adapter.findMany<{ clientId: string; deletedAt?: Date | string | null }>({
      model: "cidTenantSite",
      where: [{ field: "tenantId", value: filter.tenantId }],
      limit: 200,
    });
    return sites.filter((s) => !s.deletedAt).map((s) => s.clientId);
  }

  const [grants, consents, tokens] = await Promise.all([
    adapter.findMany<{ siteId: string; status: string }>({
      model: "cidSiteGrant",
      where: [{ field: "userId", value: userId }],
      limit: 200,
    }),
    adapter.findMany<{ clientId: string }>({
      model: "oauthConsent",
      where: [{ field: "userId", value: userId }],
      limit: 200,
    }),
    adapter.findMany<{ clientId: string }>({
      model: "oauthAccessToken",
      where: [{ field: "userId", value: userId }],
      limit: 200,
    }),
  ]);

  const clientIds = new Set<string>();
  for (const c of consents) clientIds.add(c.clientId);
  for (const t of tokens) clientIds.add(t.clientId);

  if (grants.length > 0) {
    const allSites = await adapter.findMany<{ id: string; clientId: string }>({
      model: "cidTenantSite",
      limit: 500,
    });
    const siteMap = new Map(allSites.map((s) => [s.id, s.clientId]));
    for (const g of grants) {
      if (g.status === "active") {
        const cid = siteMap.get(g.siteId);
        if (cid) clientIds.add(cid);
      }
    }
  }

  return [...clientIds];
}

export type SecurityEventType =
  | "account_deleted"
  | "account_banned"
  | "session_revoked"
  | "tenant_blocked"
  | "authorization_revoked"
  | "password_changed";

/**
 * 批量向 cidEventOutbox 写入安全事件（FR-B42 / FR-B43）：
 * - 预先按目标站点策略派生 pairwise/global `sub`，确保删号后 Cron 仍可签发准确 logout_token；
 * - 仅 `session_revoked` 写入 `sid`，其余事件（封禁/删号/改密/租户阻断/撤销授权）严格省略 `sid`。
 */
export async function enqueueUserSecurityEvents(
  adapter: GenericAdapter,
  params: {
    userId: string;
    eventType: SecurityEventType;
    pairwiseSecret: string;
    sid?: string | null;
    reason?: string;
    tenantId?: string;
    poolId?: string | null;
    clientId?: string;
    poolContext?: PoolContext;
    getPoolAdapter?: (poolId: string) => GenericAdapter;
  },
): Promise<string[]> {
  const clientAdapter =
    params.poolId && params.getPoolAdapter ? params.getPoolAdapter(params.poolId) : adapter;
  const clientIds = await collectUserClientIds(clientAdapter, params.userId, {
    tenantId: params.tenantId,
    clientId: params.clientId,
  });

  const outboxIds: string[] = [];
  const now = new Date();
  const includeSid = params.eventType === "session_revoked" && Boolean(params.sid?.trim());

  for (const clientId of clientIds) {
    const resolved = await resolveClientSubject(adapter, {
      userId: params.userId,
      clientId,
      pairwiseSecret: params.pairwiseSecret,
      poolContext: params.poolContext,
      getPoolAdapter: params.getPoolAdapter,
    });
    const payload: Record<string, unknown> = {
      userId: params.userId,
      sub: resolved.sub,
      eventType: params.eventType,
      reason: params.reason ?? params.eventType,
    };
    if (includeSid && params.sid) {
      payload.sid = params.sid.trim();
    }
    if (params.tenantId) {
      payload.tenantId = params.tenantId;
    }

    const created = await adapter.create<{ id: string }>({
      model: "cidEventOutbox",
      data: {
        eventType: params.eventType,
        clientId,
        poolId: params.poolId ?? resolved.poolId ?? params.poolContext?.poolId ?? null,
        payloadJson: JSON.stringify(payload),
        attempts: 0,
        nextAttemptAt: now,
        status: "pending",
        createdAt: now,
      },
    });
    if (created?.id) outboxIds.push(created.id);
  }

  return outboxIds;
}

/** 撤销用户在 D1 中的全部或除当前外的其他会话（FR-B07） */
export async function revokeUserSessionsInD1(
  adapter: GenericAdapter,
  userId: string,
  excludeSessionId?: string,
): Promise<number> {
  const sessions = await adapter.findMany<{ id: string }>({
    model: "session",
    where: [{ field: "userId", value: userId }],
    limit: 500,
  });
  let removed = 0;
  for (const s of sessions) {
    if (excludeSessionId && s.id === excludeSessionId) continue;
    await adapter.delete({
      model: "session",
      where: [{ field: "id", value: s.id }],
    });
    removed++;
  }
  return removed;
}

/** 撤销用户的 OAuth Access Tokens（可选限定 clientId） */
export async function revokeUserAccessTokens(
  adapter: GenericAdapter,
  userId: string,
  clientId?: string,
): Promise<number> {
  const where: Array<{ field: string; value: unknown }> = [{ field: "userId", value: userId }];
  if (clientId) where.push({ field: "clientId", value: clientId });
  const now = new Date();
  return adapter.updateMany({
    model: "oauthAccessToken",
    where,
    update: { revoked: now },
  });
}

/** 统一执行用户全局封禁后的会话吊销、Back-Channel Logout 与租户 Standard Webhooks 入队 */
export async function finalizeUserBanEffects(
  adapter: GenericAdapter,
  params: {
    userId: string;
    poolId?: string | null;
    tenantId?: string | null;
    reason: string;
    pairwiseSecret: string;
    poolContext?: PoolContext;
    getPoolAdapter?: (poolId: string) => GenericAdapter;
    poolAdapter: GenericAdapter;
    db?: GovernancePluginOptions["db"];
    crossPoolNoFactory?: boolean;
    now?: Date;
  },
): Promise<{ revokedSessions: number; outboxIds: string[] }> {
  const now = params.now ?? new Date();
  let revokedSessions = 0;
  if (params.crossPoolNoFactory && params.db) {
    const delRes = await params.db
      .prepare(`DELETE FROM "session" WHERE "userId" = ?`)
      .bind(params.userId)
      .run?.();
    revokedSessions = delRes?.meta?.changes ?? 0;
    await params.db
      .prepare(`UPDATE "oauthAccessToken" SET "revoked" = ? WHERE "userId" = ?`)
      .bind(now.toISOString(), params.userId)
      .run?.();
  } else {
    revokedSessions = await revokeUserSessionsInD1(params.poolAdapter, params.userId);
    await revokeUserAccessTokens(params.poolAdapter, params.userId);
  }

  const outboxIds = await enqueueUserSecurityEvents(adapter, {
    userId: params.userId,
    eventType: "account_banned",
    pairwiseSecret: params.pairwiseSecret,
    poolId: params.poolId ?? null,
    poolContext: params.poolContext,
    getPoolAdapter: params.getPoolAdapter,
    reason: params.reason,
  });

  await enqueueTenantWebhookEvents(adapter, {
    poolId: params.poolId ?? null,
    tenantId: params.tenantId ?? null,
    eventType: "user.banned",
    userId: params.userId,
    pairwiseSecret: params.pairwiseSecret,
    poolContext: params.poolContext,
    getPoolAdapter: params.getPoolAdapter,
    payload: { reason: params.reason },
  }).catch(() => {
    // 租户 Webhook 入队异常不阻断管理员封禁主流程
  });

  return { revokedSessions, outboxIds };
}

/**
 * 执行单个用户的永久注销（冷静期到期由 Cron 调用，FR-B09）：
 * 1. 收集用户多标识符（真实 email / phone / wechat unionid）写入 365 天 HMAC 墓碑；
 * 2. 向全部已授权站点入队 `account_deleted` outbox（预派生 pairwise sub，省略 sid），并触发租户 `user.deleted` Webhook；
 * 3. 踢全部 D1 会话与撤销 access tokens；
 * 4. 永久删除 `user` 记录（外键级联清理 session/account/consent/deletionRequest）；
 * 5. 发送注销完成通知（非阻塞，失败写审计）并写不可篡改审计日志。
 */
export async function executePermanentUserDeletion(
  adapter: GenericAdapter,
  params: {
    userId: string;
    tombstoneSecret: string;
    pairwiseSecret: string;
    poolId?: string | null;
    tenantId?: string | null;
    poolContext?: PoolContext;
    getPoolAdapter?: (poolId: string) => GenericAdapter;
    reason?: string | null;
    mailer?: GovernancePluginOptions["mailer"];
    extraIdentifiers?: Array<{ type: TombstoneIdentifierType; value: string }>;
    nowMs?: number;
  },
): Promise<{ deleted: boolean; tombstoneTypes: TombstoneIdentifierType[]; outboxCount: number }> {
  const nowMs = params.nowMs ?? Date.now();
  const initialAdapter =
    params.poolId && params.getPoolAdapter ? params.getPoolAdapter(params.poolId) : adapter;
  const user = await initialAdapter.findOne<{
    id: string;
    poolId?: string | null;
    email: string;
    name: string;
    phoneNumber?: string | null;
  }>({
    model: "user",
    where: [{ field: "id", value: params.userId }],
  });

  if (!user) {
    return { deleted: false, tombstoneTypes: [], outboxCount: 0 };
  }

  const effectivePoolId = params.poolId ?? user.poolId ?? params.poolContext?.poolId ?? null;
  const poolAdapter =
    effectivePoolId && params.getPoolAdapter ? params.getPoolAdapter(effectivePoolId) : adapter;
  const tombstoneTypes: TombstoneIdentifierType[] = [];

  // 1. 写入多标识符 365 天 HMAC 墓碑（email / phone / unionid）
  if (user.email && !isSyntheticEmailAddress(user.email)) {
    const written = await upsertTombstone(adapter, {
      identifierType: "email",
      rawValue: user.email,
      secret: params.tombstoneSecret,
      poolId: effectivePoolId,
      nowMs,
    });
    if (written) tombstoneTypes.push("email");
  }

  if (typeof user.phoneNumber === "string" && user.phoneNumber.trim()) {
    const written = await upsertTombstone(adapter, {
      identifierType: "phone",
      rawValue: user.phoneNumber,
      secret: params.tombstoneSecret,
      poolId: effectivePoolId,
      nowMs,
    });
    if (written) tombstoneTypes.push("phone");
  }

  const accounts = await poolAdapter.findMany<{
    providerId: string;
    accountId: string;
    idToken?: string | null;
  }>({
    model: "account",
    where: [{ field: "userId", value: user.id }],
    limit: 50,
  });

  for (const acc of accounts) {
    const provider = acc.providerId.toLowerCase();
    if ((provider === "wechat" || provider === "weixin") && acc.accountId?.trim()) {
      const written = await upsertTombstone(adapter, {
        identifierType: "unionid",
        rawValue: acc.accountId,
        secret: params.tombstoneSecret,
        poolId: effectivePoolId,
        nowMs,
      });
      if (written && !tombstoneTypes.includes("unionid")) tombstoneTypes.push("unionid");
    }
    if ((provider === "phone" || provider === "phone-number") && acc.accountId?.trim()) {
      const written = await upsertTombstone(adapter, {
        identifierType: "phone",
        rawValue: acc.accountId,
        secret: params.tombstoneSecret,
        poolId: effectivePoolId,
        nowMs,
      });
      if (written && !tombstoneTypes.includes("phone")) tombstoneTypes.push("phone");
    }
  }

  for (const extra of params.extraIdentifiers ?? []) {
    if (!extra.value?.trim()) continue;
    const written = await upsertTombstone(adapter, {
      identifierType: extra.type,
      rawValue: extra.value,
      secret: params.tombstoneSecret,
      poolId: effectivePoolId,
      nowMs,
    });
    if (written && !tombstoneTypes.includes(extra.type)) tombstoneTypes.push(extra.type);
  }

  // 2. 在删 user 之前预派生 sub 并入队 account_deleted outbox（省略 sid）与租户 user.deleted Webhook
  const deletionReason = params.reason || "cooling_off_expired";
  const outboxIds = await enqueueUserSecurityEvents(adapter, {
    userId: user.id,
    eventType: "account_deleted",
    pairwiseSecret: params.pairwiseSecret,
    poolId: effectivePoolId,
    poolContext: params.poolContext,
    getPoolAdapter: params.getPoolAdapter,
    reason: deletionReason,
  });
  await enqueueTenantWebhookEvents(adapter, {
    poolId: effectivePoolId,
    tenantId:
      params.tenantId ??
      (params.poolContext?.tenantId && params.poolContext.tenantId !== "platform"
        ? params.poolContext.tenantId
        : null),
    eventType: "user.deleted",
    userId: user.id,
    pairwiseSecret: params.pairwiseSecret,
    poolContext: params.poolContext,
    getPoolAdapter: params.getPoolAdapter,
    payload: { reason: deletionReason },
  }).catch(() => {
    // 租户 Webhook 入队异常不阻断永久删号流程
  });

  // 3. 撤销全部会话与访问令牌
  await revokeUserSessionsInD1(poolAdapter, user.id);
  await revokeUserAccessTokens(poolAdapter, user.id);

  // 4. 删除用户（外键级联清理关联数据，cidAuditLog 与 cidEventOutbox 独立留存）
  await poolAdapter.delete({
    model: "user",
    where: [{ field: "id", value: user.id }],
  });

  // 5. 写不可篡改审计
  await writeAuditLog(adapter, {
    actorId: "system:cron",
    actorRole: "system",
    action: "account.deletion.completed",
    targetType: "user",
    targetId: user.id,
    result: "success",
    reason: params.reason || "cooling_off_expired",
    snapshot: {
      tombstoneTypes,
      outboxEventsEnqueued: outboxIds.length,
    },
  });

  // 6. 尝试向真实邮箱发送永久注销完成通知（删除已完成，发信异常仅记审计不回滚）
  if (params.mailer && user.email && !isSyntheticEmailAddress(user.email)) {
    try {
      await params.mailer.send({
        to: user.email,
        template: "account_deleted_notice",
        data: { userName: user.name },
      });
    } catch {
      await writeAuditLog(adapter, {
        actorId: "system:cron",
        actorRole: "system",
        action: "mail.send",
        targetType: "user",
        targetId: user.id,
        result: "error",
        reason: "account_deleted_notice_failed",
      }).catch(() => {});
    }
  }

  return { deleted: true, tombstoneTypes, outboxCount: outboxIds.length };
}

/** 读取站点有效策略中的 requireRealEmail（兼容站表与三层策略） */
export async function resolveSiteRequireRealEmail(
  adapter: GenericAdapter,
  siteId: string,
  tenantId: string,
  siteDirectFlag?: boolean | number | null,
): Promise<boolean> {
  if (siteDirectFlag) return true;
  const [platform, tenantRow, siteRow] = await Promise.all([
    loadPlatformPolicyQuick(adapter),
    adapter.findOne<{ requireRealEmail?: boolean | number | null }>({
      model: "cidTenantPolicy",
      where: [{ field: "tenantId", value: tenantId }],
    }),
    adapter.findOne<{ requireRealEmail?: boolean | number | null }>({
      model: "cidSitePolicy",
      where: [{ field: "siteId", value: siteId }],
    }),
  ]);
  const effective = resolveEffectivePolicy({
    platform,
    tenant:
      tenantRow && tenantRow.requireRealEmail !== null && tenantRow.requireRealEmail !== undefined
        ? { requireRealEmail: Boolean(tenantRow.requireRealEmail) }
        : null,
    site:
      siteRow && siteRow.requireRealEmail !== null && siteRow.requireRealEmail !== undefined
        ? { requireRealEmail: Boolean(siteRow.requireRealEmail) }
        : null,
  });
  return effective.requireRealEmail;
}

export function parseSiteAllowedEmailDomains(raw: unknown): string[] {
  return safeParseJsonArray(raw).map((d) => d.trim().toLowerCase()).filter(Boolean);
}

export function extractJsonField(raw: unknown, key: string): string | null {
  const obj = safeParseJsonObject(raw);
  if (!obj) return null;
  const val = obj[key];
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

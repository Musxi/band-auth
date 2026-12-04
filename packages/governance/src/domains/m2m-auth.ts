/**
 * M2M 机对机 Basic Auth 鉴权与跨端共享治理服务层（ADR-005 / M2）：
 * - 校验应用 client_id + client_secret（支持双密钥旋转期）、池归属与 m2mScopesJson 授权；
 * - 强制所有 M2M 调用写入审计日志（actorRole: "m2m"）；
 * - 导出池隔离的用户/Claim/组织/审计共享服务函数供 m2m.ts、widgets.ts 与 users-create.ts 复用。
 */
import {
  AppError,
  M2M_SCOPES,
  PLATFORM_POOL_ID,
  normalizeSubScope,
  type M2mScope,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
  derivePairwiseSub,
  generateRandomId,
  isSyntheticEmailAddress,
  resolveSectorIdentifier,
  toBase64,
  verifyStoredClientSecretValue,
} from "../crypto.ts";
import {
  enqueueUserSecurityEvents,
  getTombstoneSecret,
  isIdentifierTombstoned,
  revokeUserAccessTokens,
  revokeUserSessionsInD1,
} from "../lifecycle.ts";
import { resolveEffectivePoolCapabilities } from "../policy.ts";
import {
  getClientIp,
  parseBasicCredentials,
  resolveActorAccess,
  safeParseJsonArray,
  safeParseJsonObject,
  toIsoString,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import { enqueueTenantWebhookEvents } from "./tenant-webhooks.ts";
import {
  EMAIL_FORMAT_RE,
  getAdapter,
  getAppSecret,
  getPairwiseSecret,
  getRequestHeaders,
  loadSiteBundle,
  resolveTargetPoolAdapter,
  type AnyEndpointCtx,
  type OAuthClientRow,
  type PoolRow,
  type SiteRow,
  type TenantRow,
} from "./shared.ts";

export interface M2mAuthorizedContext {
  adapter: GenericAdapter;
  poolAdapter: GenericAdapter;
  site: SiteRow;
  tenant: TenantRow;
  pool: PoolRow | null;
  client: OAuthClientRow;
  tenantId: string;
  poolId: string;
  poolSlug: string;
  subScope: "pool" | "app";
  scopes: Set<string>;
  effectiveCapabilities: Record<string, boolean>;
  actorId: string;
  actorRole: "m2m" | "widget";
  ipAddress: string | null;
}

export interface PoolUserRecord {
  id: string;
  email: string;
  name: string;
  role?: string | null;
  emailVerified?: boolean | number | null;
  banned?: boolean | number | null;
  banReason?: string | null;
  createdAt: Date | string;
}

const M2M_SCOPE_SET = new Set<string>(M2M_SCOPES);
const BASE_ORG_ROLES = new Set(["owner", "admin", "member"]);
const ORG_ROLE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,48}$/i;
const SUB_SCAN_BATCH_SIZE = 200;
const SUB_SCAN_MAX_BUDGET = 5000;
const textEncoder = new TextEncoder();

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** 构造标准 Base64 与 Base64url 等价候选集，兼容含 `/` 的 pairwise sub 在路径参数中转码传入 */
function buildSubCandidates(rawSub: string): string[] {
  const clean = rawSub.trim();
  if (!clean) return [];
  const candidates = new Set<string>([clean]);
  if (/^[A-Za-z0-9_-]+=*$/.test(clean) && !clean.includes("+") && !clean.includes("/")) {
    const std = clean.replace(/-/g, "+").replace(/_/g, "/");
    const padLen = (4 - (std.length % 4)) % 4;
    candidates.add(`${std}${"=".repeat(padLen)}`);
  }
  return [...candidates];
}

/** 优先从路径参数 :sub 读取，未提供时从 body.sub 读取（避免含 / 的 sub 被路由器拆段） */
export function resolveTargetSubInput(ctx: AnyEndpointCtx, body?: Record<string, unknown>): string {
  const paramSub = typeof ctx.params?.sub === "string" ? ctx.params.sub.trim() : "";
  if (paramSub) return decodeURIComponent(paramSub);
  const bodySub = typeof body?.sub === "string" ? body.sub.trim() : "";
  if (bodySub) return bodySub;
  throw new AppError("invalid_request", "缺少目标用户 sub");
}

/** 根据授权上下文与内部 userId 派生对外 pairwise/global sub（绝不对外暴露原始 user_id） */
export async function deriveSubjectForAuthContext(
  auth: Pick<M2mAuthorizedContext, "site" | "tenant" | "poolSlug" | "client" | "subScope">,
  options: GovernancePluginOptions,
  userId: string,
): Promise<string> {
  if (auth.site.subStrategy === "global") return userId;
  const redirectUris = safeParseJsonArray(auth.client.redirectUris);
  const firstUri = redirectUris[0] ?? `https://${auth.site.domain || "app.invalid"}/callback`;
  const sector = resolveSectorIdentifier({
    tenantSlug: auth.tenant.slug,
    poolSlug: auth.poolSlug,
    redirectUri: firstUri,
    subScope: auth.subScope,
  });
  return derivePairwiseSub(userId, sector, getPairwiseSecret(options));
}

/** 从当前用户池反向匹配目标 sub 对应的内部用户（支持 global 直查与 pairwise 预导入密钥游标分批扫描） */
export async function resolvePoolUserBySub(
  auth: M2mAuthorizedContext,
  options: GovernancePluginOptions,
  targetSub: string,
): Promise<PoolUserRecord> {
  const candidates = buildSubCandidates(targetSub);
  if (candidates.length === 0) throw new AppError("invalid_request", "缺少目标用户 sub");

  if (auth.site.subStrategy === "global") {
    for (const candidate of candidates) {
      const direct = await auth.poolAdapter.findOne<PoolUserRecord>({
        model: "user",
        where: [{ field: "id", value: candidate }],
      });
      if (direct) return direct;
    }
    throw new AppError("not_found", "当前用户池下未找到对应 sub 的用户");
  }

  const redirectUris = safeParseJsonArray(auth.client.redirectUris);
  const firstUri = redirectUris[0] ?? `https://${auth.site.domain || "app.invalid"}/callback`;
  const sector = resolveSectorIdentifier({
    tenantSlug: auth.tenant.slug,
    poolSlug: auth.poolSlug,
    redirectUri: firstUri,
    subScope: auth.subScope,
  });
  const pairwiseKey = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(getPairwiseSecret(options)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  let scanned = 0;
  let offset = 0;
  let lastId = "";
  let matched: PoolUserRecord | null = null;
  const useSqlCursor = Boolean(options.db && !options.getPoolAdapter);

  while (scanned < SUB_SCAN_MAX_BUDGET) {
    const batchSize = Math.min(SUB_SCAN_BATCH_SIZE, SUB_SCAN_MAX_BUDGET - scanned);
    let batch: PoolUserRecord[];
    if (useSqlCursor && options.db) {
      const sql = lastId
        ? `SELECT "id", "email", "name", "role", "emailVerified", "banned", "banReason", "createdAt" FROM "user" WHERE "poolId" = ? AND "id" > ? ORDER BY "id" ASC LIMIT ?`
        : `SELECT "id", "email", "name", "role", "emailVerified", "banned", "banReason", "createdAt" FROM "user" WHERE "poolId" = ? ORDER BY "id" ASC LIMIT ?`;
      const stmt = options.db.prepare(sql);
      const res = lastId
        ? await stmt.bind(auth.poolId, lastId, batchSize).all<PoolUserRecord>()
        : await stmt.bind(auth.poolId, batchSize).all<PoolUserRecord>();
      batch = res.results ?? [];
    } else {
      batch = await auth.poolAdapter.findMany<PoolUserRecord>({
        model: "user",
        limit: batchSize,
        offset,
        sortBy: { field: "id", direction: "asc" },
      });
    }

    if (batch.length === 0) break;
    for (const user of batch) {
      const sig = await crypto.subtle.sign(
        "HMAC",
        pairwiseKey,
        textEncoder.encode(`${sector}.${user.id}`),
      );
      const derived = toBase64(new Uint8Array(sig));
      for (const candidate of candidates) {
        if (constantTimeEqual(derived, candidate)) {
          matched = user;
        }
      }
    }
    if (matched) return matched;
    scanned += batch.length;
    offset += batch.length;
    lastId = batch[batch.length - 1]!.id;
    if (batch.length < batchSize) break;
  }

  throw new AppError("not_found", "当前用户池下未找到对应 sub 的用户");
}

/** 校验 Basic Auth、站点池隔离与 M2M scope 授权 */
export async function authenticateM2mClient(
  ctx: AnyEndpointCtx,
  options: GovernancePluginOptions,
  requiredScope: M2mScope,
): Promise<M2mAuthorizedContext> {
  const headers = getRequestHeaders(ctx);
  const ipAddress = getClientIp(headers);
  const adapter = getAdapter(ctx);
  const basic = parseBasicCredentials(headers);
  if (!basic) {
    throw new AppError("unauthorized", "缺少 M2M HTTP Basic Auth 凭据");
  }

  let bundle: Awaited<ReturnType<typeof loadSiteBundle>>;
  try {
    bundle = await loadSiteBundle(adapter, basic.clientId, options);
  } catch {
    throw new AppError("unauthorized", "无效的 M2M 客户端凭据");
  }

  const poolContext = options.poolContext;
  const sitePoolId = bundle.site.poolId || PLATFORM_POOL_ID;
  if (
    poolContext &&
    (poolContext.mode !== "platform" || Boolean(bundle.site.poolId)) &&
    sitePoolId !== poolContext.poolId
  ) {
    throw new AppError("pool_mismatch", "M2M 客户端不属于当前用户池，禁止跨池调用");
  }

  const secretOk = await verifyStoredClientSecretValue(
    basic.clientSecret,
    bundle.client.clientSecret ?? "",
  );
  if (!secretOk || bundle.client.disabled || bundle.site.status !== "active" || bundle.site.deletedAt) {
    await writeAuditLog(adapter, {
      actorId: `client:${bundle.site.clientId}`,
      actorRole: "m2m",
      action: `m2m.auth.${requiredScope}`,
      tenantId: bundle.tenant.id,
      poolId: sitePoolId,
      siteId: bundle.site.id,
      targetType: "m2m",
      result: "denied",
      reason: secretOk ? "client_disabled" : "invalid_client_secret",
      ipAddress,
    }).catch(() => {});
    throw new AppError("unauthorized", "M2M 客户端密钥无效或站点已停用");
  }

  const grantedScopes = new Set(
    safeParseJsonArray(bundle.site.m2mScopesJson).filter((s) => M2M_SCOPE_SET.has(s)),
  );
  if (!grantedScopes.has(requiredScope)) {
    await writeAuditLog(adapter, {
      actorId: `client:${bundle.site.clientId}`,
      actorRole: "m2m",
      action: `m2m.scope.${requiredScope}`,
      tenantId: bundle.tenant.id,
      poolId: sitePoolId,
      siteId: bundle.site.id,
      targetType: "m2m",
      result: "denied",
      reason: "missing_m2m_scope",
      ipAddress,
    }).catch(() => {});
    throw new AppError("forbidden", `当前站点未获授权 M2M Scope "${requiredScope}"`);
  }

  const effectiveCapabilities = resolveEffectivePoolCapabilities({
    platformCapabilities: options.capabilities,
    contextCapabilities: options.poolContext?.capabilities,
    poolCapabilitiesJson: bundle.pool?.capabilitiesJson,
  });

  return {
    adapter,
    poolAdapter: resolveTargetPoolAdapter(options, adapter, sitePoolId),
    site: bundle.site,
    tenant: bundle.tenant,
    pool: bundle.pool,
    client: bundle.client,
    tenantId: bundle.tenant.id,
    poolId: sitePoolId,
    poolSlug: bundle.pool?.slug ?? options.poolContext?.poolSlug ?? "main",
    subScope: normalizeSubScope(bundle.effectivePolicy.subScope),
    scopes: grantedScopes,
    effectiveCapabilities,
    actorId: `client:${bundle.site.clientId}`,
    actorRole: "m2m",
    ipAddress,
  };
}

export async function m2mListUsers(
  auth: M2mAuthorizedContext,
  options: GovernancePluginOptions,
  query: { q?: string; limit?: number },
) {
  const limit = Math.min(Math.max(1, query.limit ?? 50), 200);
  const q = (query.q ?? "").trim().toLowerCase();
  const rows = await auth.poolAdapter.findMany<PoolUserRecord>({
    model: "user",
    limit: 500,
    sortBy: { field: "createdAt", direction: "desc" },
  });
  const filtered = q
    ? rows.filter((u) => u.email.toLowerCase().includes(q) || u.name.toLowerCase().includes(q))
    : rows;

  const users = await Promise.all(
    filtered.slice(0, limit).map(async (u) => ({
      sub: await deriveSubjectForAuthContext(auth, options, u.id),
      name: u.name,
      email: isSyntheticEmailAddress(u.email) ? null : u.email,
      emailVerified: Boolean(u.emailVerified),
      banned: Boolean(u.banned),
      createdAt: toIsoString(u.createdAt),
    })),
  );
  return { users, total: filtered.length };
}

export async function m2mGetUserBySub(
  auth: M2mAuthorizedContext,
  options: GovernancePluginOptions,
  sub: string,
) {
  const user = await resolvePoolUserBySub(auth, options, sub);
  return {
    user: {
      sub,
      name: user.name,
      email: isSyntheticEmailAddress(user.email) ? null : user.email,
      emailVerified: Boolean(user.emailVerified),
      banned: Boolean(user.banned),
      banReason: user.banReason ?? null,
      createdAt: toIsoString(user.createdAt),
    },
  };
}

/** 统一池内用户创建/邀请助手（供 M2M、Widget 与控制台 POST /platform/users 共用） */
export async function createPoolUserAccount(params: {
  ctx: AnyEndpointCtx;
  options: GovernancePluginOptions;
  adapter: GenericAdapter;
  poolAdapter: GenericAdapter;
  poolId: string;
  email: string;
  name: string;
  password?: string | null;
  emailVerified?: boolean;
}): Promise<{ user: PoolUserRecord; created: boolean }> {
  const email = params.email.trim().toLowerCase();
  if (!EMAIL_FORMAT_RE.test(email)) {
    throw new AppError("invalid_request", "邮箱格式不合法");
  }
  if (isSyntheticEmailAddress(email)) {
    throw new AppError("reserved_email_domain", "不允许使用平台保留合成邮箱域");
  }
  const name = params.name.trim();
  if (name.length < 1 || name.length > 80) {
    throw new AppError("invalid_request", "用户名称长度需在 1~80 个字符之间");
  }

  let passwordHash: string | null = null;
  if (params.password !== undefined && params.password !== null && params.password !== "") {
    if (
      typeof params.password !== "string" ||
      params.password.length < 12 ||
      params.password.length > 128
    ) {
      throw new AppError("invalid_request", "初始或临时密码长度需为 12–128 个字符");
    }
    const ctxHash = params.ctx?.context?.password?.hash as ((p: string) => Promise<string>) | undefined;
    if (typeof ctxHash !== "function") {
      throw new AppError("internal_error", "密码哈希引擎不可用");
    }
    passwordHash = await ctxHash(params.password);
  }

  const tombstoneSecret = getTombstoneSecret(
    params.options,
    getAppSecret(params.ctx, params.options),
  );
  const tombstoneCheck = await isIdentifierTombstoned(params.adapter, {
    identifierType: "email",
    rawValue: email,
    secret: tombstoneSecret,
    poolId: params.poolId,
  });
  if (tombstoneCheck.tombstoned) {
    throw new AppError("identity_tombstoned", "该邮箱仍处于注销冻结墓碑期内，暂不可重新创建");
  }

  const existing = await params.poolAdapter.findOne<PoolUserRecord>({
    model: "user",
    where: [{ field: "email", value: email }],
  });
  if (existing) {
    throw new AppError("conflict", "当前用户池内该邮箱已存在");
  }

  const now = new Date();
  const userId = generateRandomId("usr", 14);
  const createdUser = await params.poolAdapter.create<PoolUserRecord>({
    model: "user",
    data: {
      id: userId,
      poolId: params.poolId,
      email,
      name,
      emailVerified: Boolean(params.emailVerified),
      role: "user",
      banned: false,
      createdAt: now,
      updatedAt: now,
    },
  });

  if (passwordHash) {
    try {
      await params.poolAdapter.create({
        model: "account",
        data: {
          id: generateRandomId("acc", 14),
          poolId: params.poolId,
          accountId: createdUser.id,
          providerId: "credential",
          userId: createdUser.id,
          password: passwordHash,
          createdAt: now,
          updatedAt: now,
        },
      });
    } catch (err) {
      await params.poolAdapter
        .delete({
          model: "user",
          where: [{ field: "id", value: createdUser.id }],
        })
        .catch(() => {});
      throw err;
    }
  }

  return { user: createdUser, created: true };
}

export async function m2mSetUserBan(
  auth: M2mAuthorizedContext,
  options: GovernancePluginOptions,
  sub: string,
  banned: boolean,
  reason: string,
) {
  const user = await resolvePoolUserBySub(auth, options, sub);
  const targetAccess = await resolveActorAccess(auth.adapter, {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role ?? null,
  });
  if (
    targetAccess.isPlatformAdmin ||
    targetAccess.tenantGrants.some((g) => g.tenantId === auth.tenantId && g.role === "tenant_admin")
  ) {
    throw new AppError("forbidden", "安全红线：禁止通过 M2M 或 Widget 封禁/解封平台管理员或目标租户管理员");
  }
  await auth.poolAdapter.update({
    model: "user",
    where: [{ field: "id", value: user.id }],
    update: { banned, banReason: banned ? reason : null, updatedAt: new Date() },
  });
  let revokedSessions = 0;
  let outboxEventsEnqueued = 0;
  if (banned) {
    revokedSessions = await revokeUserSessionsInD1(auth.poolAdapter, user.id);
    await revokeUserAccessTokens(auth.poolAdapter, user.id);
    const outboxIds = await enqueueUserSecurityEvents(auth.adapter, {
      userId: user.id,
      eventType: "account_banned",
      pairwiseSecret: getPairwiseSecret(options),
      poolId: auth.poolId,
      poolContext: options.poolContext,
      getPoolAdapter: options.getPoolAdapter,
      reason,
    });
    outboxEventsEnqueued = outboxIds.length;
    await enqueueTenantWebhookEvents(auth.adapter, {
      poolId: auth.poolId,
      tenantId: auth.tenantId,
      siteId: auth.site.id,
      clientId: auth.site.clientId,
      eventType: "user.banned",
      payload: { sub, reason },
    }).catch(() => {});
  }
  return { sub, banned, revokedSessions, outboxEventsEnqueued };
}

export async function m2mRevokeUserSessions(
  auth: M2mAuthorizedContext,
  options: GovernancePluginOptions,
  sub: string,
) {
  const user = await resolvePoolUserBySub(auth, options, sub);
  const revokedCount = await revokeUserSessionsInD1(auth.poolAdapter, user.id);
  await revokeUserAccessTokens(auth.poolAdapter, user.id);
  return { sub, revokedCount };
}

export async function m2mWriteSiteClaim(
  auth: M2mAuthorizedContext,
  options: GovernancePluginOptions,
  body: Record<string, unknown>,
) {
  const sub = typeof body.sub === "string" ? body.sub.trim() : "";
  const claimName = typeof body.claimName === "string" ? body.claimName.trim() : "";
  if (!sub || !claimName) {
    throw new AppError("invalid_request", "必须提供 sub 与 claimName");
  }
  const user = await resolvePoolUserBySub(auth, options, sub);
  const def = await auth.adapter.findOne<{
    id: string;
    valueType: string;
    maxLength: number;
    tenantWritable: boolean | number;
  }>({
    model: "cidClaimDefinition",
    where: [
      { field: "clientId", value: auth.site.clientId },
      { field: "claimName", value: claimName },
    ],
  });
  if (!def || !Boolean(def.tenantWritable)) {
    throw new AppError("forbidden", `Claim "${claimName}" 未定义或未开放租户可写权限`);
  }
  const valueJson = JSON.stringify(body.value ?? null);
  if (valueJson.length > (def.maxLength || 1024)) {
    throw new AppError("invalid_request", `Claim 值超过长度上限 ${def.maxLength}`);
  }
  const now = new Date();
  const existing = await auth.adapter.findOne<{ id: string }>({
    model: "cidUserSiteClaim",
    where: [
      { field: "clientId", value: auth.site.clientId },
      { field: "userId", value: user.id },
      { field: "claimName", value: claimName },
    ],
  });
  if (existing) {
    await auth.adapter.update({
      model: "cidUserSiteClaim",
      where: [{ field: "id", value: existing.id }],
      update: { valueJson, source: "tenant", updatedBy: auth.actorId, updatedAt: now },
    });
  } else {
    await auth.adapter.create({
      model: "cidUserSiteClaim",
      data: {
        clientId: auth.site.clientId,
        userId: user.id,
        claimName,
        valueJson,
        source: "tenant",
        updatedBy: auth.actorId,
        updatedAt: now,
      },
    });
  }
  return { clientId: auth.site.clientId, sub, claimName, value: body.value ?? null, updatedAt: now.toISOString() };
}

export async function m2mManageOrganizations(
  auth: M2mAuthorizedContext,
  action: "list" | "create" | "set_role" | "add_member",
  options: GovernancePluginOptions,
  body: Record<string, unknown> = {},
) {
  if (auth.effectiveCapabilities.organization === false) {
    throw new AppError("capability_disabled", "当前用户池未启用组织（organization）能力");
  }
  if (action === "list") {
    const orgs = await auth.poolAdapter.findMany<{
      id: string;
      name: string;
      slug: string;
      metadata?: string | null;
      createdAt: Date | string;
    }>({ model: "organization", limit: 200 });
    return {
      organizations: orgs.map((o) => ({
        id: o.id,
        name: o.name,
        slug: o.slug,
        metadata: safeParseJsonObject(o.metadata),
        createdAt: toIsoString(o.createdAt),
      })),
    };
  }

  if (action === "create") {
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
    if (name.length < 2 || !/^[a-z0-9][a-z0-9-]{0,48}[a-z0-9]$/.test(slug)) {
      throw new AppError("invalid_request", "组织 name 或 slug 不合法");
    }
    const existing = await auth.poolAdapter.findOne<{ id: string }>({
      model: "organization",
      where: [{ field: "slug", value: slug }],
    });
    if (existing) throw new AppError("conflict", `组织 slug "${slug}" 已存在`);
    const now = new Date();
    const org = await auth.poolAdapter.create<{ id: string; name: string; slug: string }>({
      model: "organization",
      data: {
        id: generateRandomId("org", 12),
        poolId: auth.poolId,
        name,
        slug,
        metadata: body.metadata ? JSON.stringify(body.metadata) : null,
        createdAt: now,
      },
    });
    return { organization: org };
  }

  const organizationId = typeof body.organizationId === "string" ? body.organizationId.trim() : "";
  const sub = typeof body.sub === "string" ? body.sub.trim() : "";
  const role = typeof body.role === "string" && body.role.trim() ? body.role.trim() : "member";
  if (!organizationId || !sub) {
    throw new AppError("invalid_request", "必须提供 organizationId 与 sub");
  }
  if (!ORG_ROLE_NAME_RE.test(role)) {
    throw new AppError("invalid_request", "组织角色名称格式非法");
  }
  const org = await auth.poolAdapter.findOne<{ id: string }>({
    model: "organization",
    where: [{ field: "id", value: organizationId }],
  });
  if (!org) {
    throw new AppError("not_found", "当前用户池下未找到目标组织");
  }
  if (!BASE_ORG_ROLES.has(role)) {
    const customRole = await auth.poolAdapter.findOne<{ id: string }>({
      model: "organizationRole",
      where: [
        { field: "organizationId", value: organizationId },
        { field: "role", value: role },
      ],
    });
    if (!customRole) {
      throw new AppError("invalid_request", `当前组织不存在角色 "${role}"`);
    }
  }
  const user = await resolvePoolUserBySub(auth, options, sub);
  const existingMember = await auth.poolAdapter.findOne<{ id: string }>({
    model: "member",
    where: [
      { field: "organizationId", value: organizationId },
      { field: "userId", value: user.id },
    ],
  });
  if (existingMember) {
    await auth.poolAdapter.update({
      model: "member",
      where: [{ field: "id", value: existingMember.id }],
      update: { role },
    });
    return { organizationId, sub, role, updated: true };
  }
  await auth.poolAdapter.create({
    model: "member",
    data: {
      id: generateRandomId("mem", 12),
      poolId: auth.poolId,
      organizationId,
      userId: user.id,
      role,
      createdAt: new Date(),
    },
  });
  return { organizationId, sub, role, created: true };
}

export async function m2mListAuditLogs(
  auth: M2mAuthorizedContext,
  limitParam = 50,
) {
  const limit = Math.min(Math.max(1, limitParam), 200);
  const rows = await auth.adapter.findMany<{
    id: string;
    actorId?: string | null;
    actorRole?: string | null;
    action: string;
    tenantId?: string | null;
    poolId?: string | null;
    siteId?: string | null;
    targetType: string;
    targetId?: string | null;
    result: string;
    reason?: string | null;
    createdAt: Date | string;
  }>({
    model: "cidAuditLog",
    where: [{ field: "tenantId", value: auth.tenantId }],
    limit: 500,
    sortBy: { field: "createdAt", direction: "desc" },
  });
  const scoped = rows.filter((r) => r.poolId === auth.poolId).slice(0, limit);
  return {
    items: scoped.map((r) => ({
      id: r.id,
      actorId: r.actorId ?? null,
      actorRole: r.actorRole ?? null,
      action: r.action,
      tenantId: r.tenantId ?? null,
      poolId: r.poolId ?? null,
      siteId: r.siteId ?? null,
      targetType: r.targetType,
      targetId: r.targetId ?? null,
      result: r.result,
      reason: r.reason ?? null,
      createdAt: toIsoString(r.createdAt),
    })),
  };
}

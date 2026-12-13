/**
 * 平台治理安全中间件：
 * 1. 写请求 Origin / Sec-Fetch-Site 校验（FR-B25 / FR-B48）
 * 2. D1 权威会话读取（FR-B07）
 * 3. 四层 RBAC + 租户/站点复合键隔离（FR-B30 / FR-C10）
 * 4. 管理员强制 2FA 与 5 分钟 TOTP Step-Up 守卫（FR-B31 / FR-B33）
 */
import {
  AppError,
  isTrustedSameSiteSubdomain,
  type DnsResolver,
  type PlatformRole,
  type PoolContext,
  type TenantRole,
} from "@idp/contracts";
import {
  decodeTwoFactorSecretMaterial,
  decryptTotpSecret,
  verifyTotpCode,
  type TwoFactorCryptoProvider,
} from "./crypto.ts";

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  all<T = Record<string, unknown>>(): Promise<{ results?: T[] }>;
  first?<T = Record<string, unknown>>(): Promise<T | null>;
  run?(): Promise<{ success?: boolean; meta?: { changes?: number } }>;
}

export interface D1ResultLike<T = Record<string, unknown>> {
  success?: boolean;
  results?: T[];
  meta?: { changes?: number };
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch?<T = Record<string, unknown>>(
    statements: D1PreparedStatementLike[],
  ): Promise<D1ResultLike<T>[]>;
}

export interface PluginMailerLike {
  send(message: {
    to: string;
    template: string;
    data: Record<string, unknown>;
    locale?: "zh-CN" | "en-US";
    idempotencyKey?: string;
  }): Promise<{ ok: true; id: string } | { ok: false; skipped: "synthetic" }>;
}

export interface OutboxRedeliverResult {
  outboxId: string;
  status: string;
  receiptStatus: string;
  latencyMs: number;
  attempts: number;
  errorReason?: string;
}

export interface GovernancePluginOptions {
  /** 展示给用户的应用名称（用于 TOTP issuer 等展示，默认 DEFAULT_APP_NAME） */
  appName?: string;
  /** IdP issuer / baseURL，如 https://auth.example.com */
  baseUrl?: string;
  /** 当前请求的用户池运行时上下文（ADR-004） */
  poolContext?: PoolContext;
  /** 运行环境：dev 允许 localhost HTTP 回调与同站调试 */
  environment?: "dev" | "staging" | "prod";
  /** OIDC pairwise HMAC 密钥 */
  pairwiseSecret?: string;
  /** 主应用密钥（用于兼容回退路径） */
  appSecret?: string;
  /** 墓碑多标识符 HMAC 密钥（默认回退 appSecret） */
  tombstoneSecret?: string;
  /** Better Auth 官方 twoFactor 对称加解密器（确保与官方 /two-factor/* 100% 互通） */
  twoFactorCrypto?: TwoFactorCryptoProvider;
  /** 可选 D1 实例，用于真 SQL 游标分页、原子配额自增与高效过滤下推 */
  db?: D1DatabaseLike;
  /** 工作空间管理员邀请邮件落地的用户门户接受页 */
  workspaceInviteBaseUrl?: string;
  /** 按目标 poolId 获取绑定该池作用域的适配器（供平台治理跨池操作目标池内数据） */
  getPoolAdapter?: (poolId: string) => GenericAdapter;
  /** P2/ADR-004: Cloudflare for SaaS 自定义域名签发与状态轮询配置 */
  cfSaas?: {
    zoneId?: string;
    apiToken?: string;
    fallbackOrigin?: string;
    /** 可选 Cloudflare API 基地址覆盖（测试 Mock 注入） */
    apiBaseUrl?: string;
    /** 可选出站 fetch 覆盖（测试 Mock 注入） */
    fetch?: typeof fetch;
  };
  /** 允许的浏览器 Origin 白名单 */
  trustedOrigins?: readonly string[];
  /** 用户自助端（/platform/account/*）可选动态 Origin 解析器（如当前池活跃站点的白名单源） */
  resolveAccountTrustedOrigins?: (request?: Request) => Promise<readonly string[]> | readonly string[];
  /** 可选跨子域共享 Cookie 父域（如 .example.com），用于在生产放行受信任同站子域写请求 */
  cookieDomain?: string | null;
  /** 当前平台能力开关快照 */
  capabilities?: Record<string, boolean>;
  /** 管理员写操作强制 2FA（默认 true） */
  requireAdmin2FA?: boolean;
  /** 盲匹配单站每日配额（默认 200） */
  blindMatchDailyQuota?: number;
  /** client_secret 轮换默认重叠窗口小时数（默认 24） */
  defaultSecretOverlapHours?: number;
  /** 账号注销冷静期天数（默认 7） */
  deletionCoolingOffDays?: number;
  /** 审计日志留存天数（180-400，默认 365） */
  auditRetentionDays?: number;
  /** 平台发信器（含 fail-closed 与审计记录） */
  mailer?: PluginMailerLike;
  /** 明确标识发信通道是否已配置（用于在注册入口提前 fail closed，避免 Better Auth 异步吞错） */
  mailerConfigured?: boolean;
  /** 明确标识短信通道是否已配置（用于策略防呆与后台通道健康状态展示） */
  smsConfigured?: boolean;
  /** 注入的单条 outbox 投递函数（供手动一键重投端点使用） */
  deliverOutboxById?: (outboxId: string, opts?: { force?: boolean }) => Promise<OutboxRedeliverResult>;
  /** P4: 已配置凭据的社交 provider ID 列表（用于运行时拦截未配置 provider 并渲染登录页） */
  configuredSocialProviders?: readonly string[];
  /** P4: 微信扫码是否已配置 AppId / Secret */
  wechatConfigured?: boolean;
  /** P4: Turnstile Site Key（公开渲染登录页用；不包含 Secret） */
  turnstileSiteKey?: string | null;
  /** M2: Google One Tap Client ID（公开渲染登录页用） */
  oneTapClientId?: string | null;
  /** M2: 出站 Webhook / 短信网关可注入 fetch（测试 Mock 用） */
  outboundFetch?: typeof fetch;
  /** M2: 可选 DNS 解析器注入（出站 SSRF 防护与测试 Mock 用） */
  outboundDnsResolver?: DnsResolver;
  /** P4: 短信单日同手机号最大发送次数（默认 5） */
  smsDailyLimit?: number;
  /** P4: 短信重发冷却秒数（默认 60） */
  smsCooldownSeconds?: number;
  /** P4: 可选 HIBP k-anonymity 范围检查 API 前缀（测试 Mock 注入） */
  hibpApiUrl?: string;
  /** P4: 触发 JWKS 密钥轮换（由 @idp/auth 注入 Better Auth 官方 createJwk 实现） */
  rotateJwkKey?: (ctx: {
    adapter: GenericAdapter;
    secret: string;
  }) => Promise<{ id: string; alg: string; crv: string | null; createdAt: string }>;
  /** P6: 当前锁定 Better Auth 核心版本（默认 1.7.29） */
  upgradeCurrentVersion?: string;
  /** P6: 必须保持版本齐平的官方包列表 */
  upgradePackages?: readonly string[];
  /** P6: 目标 GitHub 仓库（owner/repo） */
  upgradeGithubRepo?: string;
  /** P6: 最小权限 GitHub 令牌（仅限触发 workflow / 读 CheckRuns 与 PR / 关闭 PR） */
  upgradeGithubToken?: string;
  /** P6: npm 新版本发布后默认观察期天数（3-7 天，默认 5） */
  upgradeCooldownDays?: number;
  /** P6: GitHub Actions OIDC Issuer（默认 https://token.actions.githubusercontent.com） */
  upgradeOidcIssuer?: string;
  /** P6: GitHub Actions OIDC 期望受众（aud，默认回退至 baseUrl） */
  upgradeOidcAudience?: string;
  /** P6: GitHub Actions OIDC JWKS URL */
  upgradeOidcJwksUrl?: string;
  /** P6: npm registry 基地址 */
  upgradeNpmRegistryUrl?: string;
  /** P6: GitHub REST API 基地址 */
  upgradeGithubApiUrl?: string;
  /** P6: 允许 dev 测试模式下使用本地 Mock HTTP 地址 */
  upgradeAllowDevLocalhost?: boolean;
  /** P6: 可选出站 fetch 覆盖（测试注入） */
  upgradeFetch?: typeof fetch;
  /** P6: 可选 OIDC JWT 验签器覆盖（测试注入） */
  verifyOidcJwt?: (token: string) => Promise<{
    iss?: string;
    aud?: string | string[];
    sub?: string;
    repository?: string;
    workflow_ref?: string;
    job_workflow_ref?: string;
    run_id?: string | number;
    sha?: string;
    jti?: string;
    ref?: string;
  }>;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  emailVerified?: boolean;
  role?: string | null;
  banned?: boolean | null;
  twoFactorEnabled?: boolean | null;
}

export interface SessionRecord {
  id: string;
  userId: string;
  token: string;
  expiresAt: Date | string | number;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuthenticatedContext {
  user: SessionUser;
  session: SessionRecord;
}

export interface TenantScopeGrant {
  id: string;
  tenantId: string;
  siteId: string | null;
  role: TenantRole;
}

export interface ClientAdminGrantRecord {
  id: string;
  clientId: string;
  userId: string;
  visibleFields: string[];
}

export interface ActorAccess {
  userId: string;
  platformRole: Exclude<PlatformRole, "site_admin"> | null;
  tenantGrants: TenantScopeGrant[];
  clientGrants: ClientAdminGrantRecord[];
  /** 最高代表角色名，用于审计与前端视角 */
  effectiveRole: "super_admin" | "operator" | "auditor" | "tenant_admin" | "site_admin" | "user";
  isAnyAdmin: boolean;
  isPlatformAdmin: boolean;
  isReadOnly: boolean;
}

export interface GenericAdapter {
  findOne<T = Record<string, unknown>>(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
  }): Promise<T | null>;
  findMany<T = Record<string, unknown>>(args: {
    model: string;
    where?: Array<{ field: string; value: unknown; operator?: string }>;
    limit?: number;
    offset?: number;
    sortBy?: { field: string; direction: "asc" | "desc" };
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

export const STEP_UP_WINDOW_MS = 5 * 60 * 1000;

export function toEpochMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const asNum = Number(value);
    if (Number.isFinite(asNum) && /^\d+$/.test(value.trim())) return asNum;
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function toIsoString(value: unknown): string {
  const ms = toEpochMs(value);
  return ms > 0 ? new Date(ms).toISOString() : new Date().toISOString();
}

export function safeParseJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((v): v is string => typeof v === "string");
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((v): v is string => typeof v === "string");
      }
    } catch {
      return [];
    }
  }
  return [];
}

export function safeParseJsonObject(raw: unknown): Record<string, unknown> | null {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    return raw as Record<string, unknown>;
  }
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function getClientIp(headers: Headers | undefined): string | null {
  if (!headers) return null;
  return headers.get("cf-connecting-ip")?.trim() || null;
}

export function resolveAllowedOrigins(options: GovernancePluginOptions, requestUrl?: string): Set<string> {
  const allowed = new Set<string>();
  const candidates = [
    options.poolContext?.baseURL,
    options.poolContext?.issuer,
    options.baseUrl,
    ...(options.trustedOrigins ?? []),
  ];
  for (const raw of candidates) {
    if (!raw?.trim()) continue;
    try {
      allowed.add(new URL(raw.trim()).origin);
    } catch {
      // ignore invalid
    }
  }
  if (allowed.size === 0 && requestUrl) {
    try {
      allowed.add(new URL(requestUrl).origin);
    } catch {
      // ignore
    }
  }
  return allowed;
}

/**
 * 写请求 Origin / Sec-Fetch-Site 校验（FR-B25 / FR-B48）：
 * - 拒绝缺失或格式非法的 Origin；
 * - 拒绝不在 trustedOrigins 白名单中的 Origin；
 * - 始终拒绝 Sec-Fetch-Site=cross-site；
 * - 仅在 dev 环境或 Origin 已精确命中受信任同父域子域白名单时放行 Sec-Fetch-Site=same-site。
 */
export function validateWriteOrigin(
  headers: Headers,
  options: GovernancePluginOptions,
  requestUrl?: string,
): { ok: true } | { ok: false; reason: string } {
  const origin = headers.get("origin")?.trim();
  if (!origin) {
    return { ok: false, reason: "missing_origin" };
  }

  let normalizedOrigin: string;
  try {
    normalizedOrigin = new URL(origin).origin;
  } catch {
    return { ok: false, reason: "malformed_origin" };
  }

  const allowed = resolveAllowedOrigins(options, requestUrl);
  if (!allowed.has(normalizedOrigin)) {
    return { ok: false, reason: `untrusted_origin:${normalizedOrigin}` };
  }

  const secFetchSite = headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (secFetchSite) {
    if (secFetchSite === "same-origin" || secFetchSite === "none") {
      return { ok: true };
    }
    if (secFetchSite === "same-site") {
      const sameSiteAllowed =
        options.environment === "dev" ||
        isTrustedSameSiteSubdomain(
          normalizedOrigin,
          options.poolContext?.baseURL ?? options.baseUrl ?? requestUrl,
          options.cookieDomain,
        );
      if (sameSiteAllowed) {
        return { ok: true };
      }
    }
    return { ok: false, reason: `disallowed_sec_fetch_site:${secFetchSite}` };
  }

  return { ok: true };
}

/** 仅用于用户自助端（/platform/account/*）：合并静态 trustedOrigins 与当前池动态信任源 */
export async function validateAccountWriteOrigin(
  headers: Headers,
  options: GovernancePluginOptions,
  requestUrl?: string,
  request?: Request,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  if (!options.resolveAccountTrustedOrigins) {
    return validateWriteOrigin(headers, options, requestUrl);
  }
  const extraOrigins = await Promise.resolve(options.resolveAccountTrustedOrigins(request)).catch(
    () => [],
  );
  if (!extraOrigins || extraOrigins.length === 0) {
    return validateWriteOrigin(headers, options, requestUrl);
  }
  const mergedOptions: GovernancePluginOptions = {
    ...options,
    trustedOrigins: [...(options.trustedOrigins ?? []), ...extraOrigins],
  };
  return validateWriteOrigin(headers, mergedOptions, requestUrl);
}

/**
 * 从签名 Cookie 读取会话 Token 并经 internalAdapter 强制查询 D1 验证（FR-B07）。
 */
export async function resolveAuthenticatedSession(ctx: {
  getSignedCookie: (name: string, secret: string) => Promise<string | false | null>;
  context: {
    secret: string;
    authCookies: { sessionToken: { name: string } };
    internalAdapter: {
      findSession: (token: string) => Promise<{ session: SessionRecord; user: SessionUser } | null>;
    };
  };
}): Promise<AuthenticatedContext | null> {
  const token = await ctx.getSignedCookie(
    ctx.context.authCookies.sessionToken.name,
    ctx.context.secret,
  );
  if (!token) return null;

  const found = await ctx.context.internalAdapter.findSession(token);
  if (!found || !found.session || !found.user) return null;

  const expMs = toEpochMs(found.session.expiresAt);
  if (expMs > 0 && expMs <= Date.now()) {
    return null;
  }

  if (found.user.banned) {
    return null;
  }

  return {
    session: found.session,
    user: found.user,
  };
}

function normalizePlatformRole(raw: string | null | undefined): Exclude<PlatformRole, "site_admin"> | null {
  if (!raw) return null;
  const tokens = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (tokens.includes("super_admin") || tokens.includes("admin")) return "super_admin";
  if (tokens.includes("operator")) return "operator";
  if (tokens.includes("auditor")) return "auditor";
  return null;
}

/** 聚合用户的平台级角色与租户/站点级复合键授权 */
export async function resolveActorAccess(
  adapter: GenericAdapter,
  user: SessionUser,
): Promise<ActorAccess> {
  const platformRole = normalizePlatformRole(user.role);

  const rawTenantAdmins = await adapter.findMany<{
    id: string;
    tenantId: string;
    siteId?: string | null;
    role: string;
    revokedAt?: Date | string | null;
  }>({
    model: "cidTenantAdmin",
    where: [{ field: "userId", value: user.id }],
    limit: 200,
  });

  const tenantGrants: TenantScopeGrant[] = rawTenantAdmins
    .filter((row) => !row.revokedAt)
    .filter((row) => row.role === "tenant_admin" || row.role === "site_admin")
    .map((row) => ({
      id: row.id,
      tenantId: row.tenantId,
      siteId: row.siteId ?? null,
      role: row.role as TenantRole,
    }));

  const rawClientGrants = await adapter.findMany<{
    id: string;
    clientId: string;
    userId: string;
    visibleFieldsJson?: string | null;
    revokedAt?: Date | string | null;
  }>({
    model: "cidClientAdminGrant",
    where: [{ field: "userId", value: user.id }],
    limit: 200,
  });

  const clientGrants: ClientAdminGrantRecord[] = rawClientGrants
    .filter((row) => !row.revokedAt)
    .map((row) => ({
      id: row.id,
      clientId: row.clientId,
      userId: row.userId,
      visibleFields: safeParseJsonArray(row.visibleFieldsJson),
    }));

  let effectiveRole: ActorAccess["effectiveRole"] = "user";
  if (platformRole) {
    effectiveRole = platformRole;
  } else if (tenantGrants.some((g) => g.role === "tenant_admin")) {
    effectiveRole = "tenant_admin";
  } else if (tenantGrants.some((g) => g.role === "site_admin") || clientGrants.length > 0) {
    effectiveRole = "site_admin";
  }

  const isPlatformAdmin = platformRole !== null;
  const isAnyAdmin = effectiveRole !== "user";
  const isReadOnly = effectiveRole === "auditor";

  return {
    userId: user.id,
    platformRole,
    tenantGrants,
    clientGrants,
    effectiveRole,
    isAnyAdmin,
    isPlatformAdmin,
    isReadOnly,
  };
}

/** 复合键校验：判断 actor 是否有权访问某个租户（只读或管理） */
export function canAccessTenant(
  actor: ActorAccess,
  tenantId: string,
  mode: "read" | "manage",
): boolean {
  if (actor.platformRole === "super_admin") return true;
  if (mode === "read" && (actor.platformRole === "operator" || actor.platformRole === "auditor")) {
    return true;
  }
  if (
    actor.tenantGrants.some(
      (g) => g.tenantId === tenantId && g.role === "tenant_admin" && g.siteId === null,
    )
  ) {
    return true;
  }
  if (mode === "read" && actor.tenantGrants.some((g) => g.tenantId === tenantId && g.role === "site_admin")) {
    return true;
  }
  return false;
}

/**
 * 复合键校验（FR-B30 / FR-C10）：必须同时核对 tenantId + siteId（及 clientId），
 * 防止同租户跨站越权或跨租户越权。
 */
export function canAccessSite(
  actor: ActorAccess,
  target: { tenantId: string; siteId: string; clientId: string },
  mode: "read" | "write" | "rotate_secret" | "manage_lifecycle",
): boolean {
  if (actor.platformRole === "super_admin") return true;

  if (actor.platformRole === "auditor") {
    return mode === "read";
  }

  if (actor.platformRole === "operator") {
    // PRD §11.1：Operator 可读与日常运维非敏感字段，严禁轮换 secret 或变更租户生命周期
    return mode === "read" || mode === "write";
  }

  const isTenantAdmin = actor.tenantGrants.some(
    (g) => g.tenantId === target.tenantId && g.role === "tenant_admin" && g.siteId === null,
  );
  if (isTenantAdmin) {
    // PRD §11.1 v2.3 补充：tenant_admin 可管理本租户全部站点与轮换 secret（高危需 step-up）
    return mode === "read" || mode === "write" || mode === "rotate_secret";
  }

  const isSiteAdminByTenantGrant = actor.tenantGrants.some(
    (g) =>
      g.tenantId === target.tenantId &&
      g.role === "site_admin" &&
      g.siteId === target.siteId,
  );
  const isSiteAdminByClientGrant = actor.clientGrants.some((g) => g.clientId === target.clientId);

  if (isSiteAdminByTenantGrant || isSiteAdminByClientGrant) {
    // site_admin 仅限本站读写配置，禁止轮换 secret 与生命周期停用/删除
    return mode === "read" || mode === "write";
  }

  return false;
}

export async function getActiveStepUp(
  adapter: GenericAdapter,
  sessionId: string,
): Promise<{ verifiedAt: string; expiresAt: string } | null> {
  const row = await adapter.findOne<{
    id: string;
    sessionId: string;
    verifiedAt: Date | string;
    expiresAt: Date | string;
  }>({
    model: "cidAdminStepUp",
    where: [{ field: "sessionId", value: sessionId }],
  });
  if (!row) return null;
  if (toEpochMs(row.expiresAt) <= Date.now()) return null;
  return {
    verifiedAt: toIsoString(row.verifiedAt),
    expiresAt: toIsoString(row.expiresAt),
  };
}

export async function recordStepUp(
  adapter: GenericAdapter,
  sessionId: string,
  userId: string,
): Promise<{ verifiedAt: string; expiresAt: string }> {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + STEP_UP_WINDOW_MS);
  const existing = await adapter.findOne<{ id: string }>({
    model: "cidAdminStepUp",
    where: [{ field: "sessionId", value: sessionId }],
  });
  if (existing) {
    await adapter.update({
      model: "cidAdminStepUp",
      where: [{ field: "sessionId", value: sessionId }],
      update: { verifiedAt: now, expiresAt },
    });
  } else {
    try {
      await adapter.create({
        model: "cidAdminStepUp",
        data: {
          sessionId,
          userId,
          verifiedAt: now,
          expiresAt,
        },
      });
    } catch {
      // 并发写入撞 UNIQUE(sessionId) 时回落更新
      await adapter.update({
        model: "cidAdminStepUp",
        where: [{ field: "sessionId", value: sessionId }],
        update: { verifiedAt: now, expiresAt },
      });
    }
  }
  return { verifiedAt: now.toISOString(), expiresAt: expiresAt.toISOString() };
}

/** 校验用户 TOTP 6 位动态码（从官方 twoFactor 表读取密钥，兼容 Better Auth 原生对称加密与历史格式） */
export async function verifyUserTotp(
  adapter: GenericAdapter,
  userId: string,
  totpCode: string,
  appSecret: string,
  opts: {
    requireVerified?: boolean;
    twoFactorCrypto?: TwoFactorCryptoProvider;
  } = {},
): Promise<boolean> {
  const tf = await adapter.findOne<{
    id: string;
    secret: string;
    verified?: boolean | number | null;
  }>({
    model: "twoFactor",
    where: [{ field: "userId", value: userId }],
  });
  if (!tf || !tf.secret) return false;
  if (opts.requireVerified && !tf.verified) return false;

  // 1. 优先用 Better Auth 官方 symmetricDecrypt 解密（与 /two-factor/verify-totp 完全一致）
  if (opts.twoFactorCrypto) {
    try {
      const decrypted = await opts.twoFactorCrypto.decrypt(tf.secret);
      if (decrypted) {
        const material = decodeTwoFactorSecretMaterial(decrypted);
        return verifyTotpCode(material, totpCode);
      }
    } catch {
      // 回退到兼容 idp-aes / Base32 路径
    }
  }

  // 2. 兼容 idp-aes 与测试种子直接写入的 Base32 密钥
  const plainSecret = await decryptTotpSecret(tf.secret, appSecret);
  if (!plainSecret) return false;
  return verifyTotpCode(plainSecret, totpCode);
}

/**
 * 管理员写操作强制 2FA 与高危 Step-Up 守卫（FR-B31 / FR-B33）。
 * - 若调用方显式传入 totpCode，始终严格核验该验证码（无效直接拒绝，不因旧窗口静默放行）；
 * - 若未传入 totpCode，则复用 5 分钟内有效的 step-up 窗口。
 */
export async function assertAdminWriteSecurity(params: {
  adapter: GenericAdapter;
  authCtx: AuthenticatedContext;
  options: GovernancePluginOptions;
  requireStepUp: boolean;
  totpCode?: string;
  appSecret: string;
}): Promise<void> {
  const { adapter, authCtx, options, requireStepUp, totpCode, appSecret } = params;
  const require2FA = options.requireAdmin2FA !== false;

  if (require2FA && !authCtx.user.twoFactorEnabled) {
    throw new AppError("two_factor_required", "管理员必须先启用 2FA（TOTP）才能执行写操作");
  }

  if (!requireStepUp) return;

  const trimmedCode = typeof totpCode === "string" ? totpCode.trim() : "";
  if (trimmedCode) {
    const valid = await verifyUserTotp(adapter, authCtx.user.id, trimmedCode, appSecret, {
      requireVerified: true,
      twoFactorCrypto: options.twoFactorCrypto,
    });
    if (!valid) {
      throw new AppError("step_up_required", "TOTP 验证码无效或已过期，高危操作已拒绝");
    }
    await recordStepUp(adapter, authCtx.session.id, authCtx.user.id);
    return;
  }

  // 可选 2FA 模式下（requireAdmin2FA=false 且管理员本人未绑定 2FA），高危确认无需 TOTP step-up；
  // 已自主绑定 2FA 的管理员或开启强制模式时，仍严格要求 5 分钟内有效的 TOTP step-up。
  if (!require2FA && !authCtx.user.twoFactorEnabled) {
    return;
  }

  const active = await getActiveStepUp(adapter, authCtx.session.id);
  if (active) return;

  throw new AppError("step_up_required", "高危操作需要 5 分钟内完成 TOTP 二次认证（step-up）");
}

/** 解析 HTTP Basic 凭据（供 FR-B44 租户机对机调用） */
export function parseBasicCredentials(headers: Headers): { clientId: string; clientSecret: string } | null {
  const authHeader = headers.get("authorization")?.trim();
  if (!authHeader || !authHeader.toLowerCase().startsWith("basic ")) return null;
  const encoded = authHeader.slice(6).trim();
  if (!encoded) return null;
  try {
    const decoded = atob(encoded);
    const sep = decoded.indexOf(":");
    if (sep <= 0) return null;
    const clientId = decodeURIComponent(decoded.slice(0, sep));
    const clientSecret = decodeURIComponent(decoded.slice(sep + 1));
    if (!clientId || !clientSecret) return null;
    return { clientId, clientSecret };
  } catch {
    return null;
  }
}

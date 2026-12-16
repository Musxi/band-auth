/**
 * 平台治理领域端点共享基础工具：
 * 统一收口错误码状态映射、JSON 响应构建、入参读取、站点上下文加载与安全守卫，
 * 消除各领域端点之间的重复样板代码。
 */
import { NO_STORE_HEADERS } from "@better-auth/core/api";
import {
isAppError,
normalizeSubScope,
AppError,
type AppErrorCode,
type LoginMethod,
type PlatformPolicy,
type SubScope,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { derivePairwiseSub,resolveSectorIdentifier } from "../crypto.ts";
import {
ALL_LOGIN_METHODS,
DEFAULT_PLATFORM_POLICY,
isSilentSso,
isSubScope,
parseLoginMethodsJson,
resolveEffectivePolicy,
} from "../policy.ts";
import {
assertAdminWriteSecurity,
getClientIp,
resolveActorAccess,
resolveAuthenticatedSession,
safeParseJsonArray,
safeParseJsonObject,
toIsoString,
validateAccountWriteOrigin,
validateWriteOrigin,
type ActorAccess,
type AuthenticatedContext,
type GenericAdapter,
type GovernancePluginOptions,
} from "../security.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyEndpointCtx = any;

export const ERROR_STATUS_MAP: Record<AppErrorCode, number> = {
  invalid_request: 400,
  invalid_redirect_uri: 400,
  preview_config_mismatch: 400,
  preview_not_verified: 400,
  sub_scope_not_allowed: 400,
  reserved_email_domain: 400,
  captcha_failed: 400,
  password_compromised: 400,
  unauthorized: 401,
  forbidden: 403,
  invalid_origin: 403,
  client_management_forbidden: 403,
  tenant_mismatch: 403,
  pool_mismatch: 403,
  site_mismatch: 403,
  signup_disabled: 403,
  tenant_self_signup_disabled: 403,
  email_domain_not_allowed: 403,
  identity_tombstoned: 403,
  tenant_blocked: 403,
  login_method_disabled: 403,
  wechat_unionid_missing: 403,
  anonymous_platform_only: 403,
  two_factor_required: 403,
  step_up_required: 403,
  not_found: 404,
  conflict: 409,
  account_deleting: 409,
  account_claim_required: 409,
  email_conflict_requires_confirmation: 409,
  last_login_method_cannot_unlink: 409,
  sms_cooldown: 429,
  sms_daily_limit: 429,
  rate_limited: 429,
  widget_token_expired: 401,
  capability_disabled: 403,
  cf_saas_not_configured: 503,
  internal_error: 500,
};

export const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const PROVIDER_LABELS: Record<string, string> = {
  credential: "邮箱 + 密码",
  google: "Google",
  github: "GitHub",
  microsoft: "Microsoft",
  discord: "Discord",
  facebook: "Facebook",
  twitch: "Twitch",
  twitter: "X (Twitter)",
  paypal: "PayPal",
  vercel: "Vercel",
  wechat: "微信",
  phone: "手机号",
  passkey: "Passkey 通行密钥",
};

export function jsonResponse(
  body: unknown,
  status = 200,
  noStoreOrHeaders: boolean | Headers = true,
): Response {
  const headers = new Headers(noStoreOrHeaders === false ? undefined : NO_STORE_HEADERS);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (noStoreOrHeaders instanceof Headers) {
    const rawWithCookies = noStoreOrHeaders as unknown as { getSetCookie?: () => string[] };
    const cookies =
      typeof rawWithCookies.getSetCookie === "function" ? rawWithCookies.getSetCookie() : [];
    for (const c of cookies) {
      headers.append("Set-Cookie", c);
    }
  }
  return new Response(JSON.stringify(body), { status, headers });
}

export function errorResponse(err: unknown, fallbackMessage = "平台治理接口内部错误"): Response {
  if (isAppError(err)) {
    return jsonResponse(err.toBody(), ERROR_STATUS_MAP[err.code] ?? 500);
  }
  return jsonResponse(new AppError("internal_error", fallbackMessage).toBody(), 500);
}

export function getAdapter(ctx: AnyEndpointCtx): GenericAdapter {
  return ctx.context.adapter as GenericAdapter;
}

/** 按目标 poolId 解析对应的池级适配器（未配置 getPoolAdapter 或无 poolId 时回落原适配器） */
export function resolveTargetPoolAdapter(
  options: GovernancePluginOptions,
  fallbackAdapter: GenericAdapter,
  poolId?: string | null,
): GenericAdapter {
  if (poolId && options.getPoolAdapter) {
    return options.getPoolAdapter(poolId);
  }
  return fallbackAdapter;
}

export function getAppSecret(ctx: AnyEndpointCtx, options: GovernancePluginOptions): string {
  return options.appSecret || String(ctx.context.secret || "");
}

export function getPairwiseSecret(options: GovernancePluginOptions): string {
  const secret = options.pairwiseSecret?.trim() || "";
  if (!secret) {
    throw new AppError("internal_error", "PAIRWISE_SECRET 未配置");
  }
  return secret;
}

export function getBaseUrl(ctx: AnyEndpointCtx, options: GovernancePluginOptions): string {
  return (options.baseUrl || String(ctx.context.baseURL || "https://auth.example.com")).replace(/\/$/, "");
}

export async function readJsonBody(ctx: AnyEndpointCtx): Promise<Record<string, unknown>> {
  if (ctx.body && typeof ctx.body === "object" && !Array.isArray(ctx.body)) {
    return ctx.body as Record<string, unknown>;
  }
  const req = ctx.request as Request | undefined;
  if (!req) return {};
  try {
    const parsed: unknown = await req.clone().json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

export function readQueryParam(ctx: AnyEndpointCtx, key: string): string | null {
  if (ctx.query && typeof ctx.query === "object" && key in ctx.query) {
    const val = (ctx.query as Record<string, unknown>)[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  const req = ctx.request as Request | undefined;
  if (req) {
    try {
      const val = new URL(req.url).searchParams.get(key);
      if (val && val.trim()) return val.trim();
    } catch {
      // ignore
    }
  }
  return null;
}

export function readParam(ctx: AnyEndpointCtx, key: string): string {
  const val = ctx.params?.[key];
  if (typeof val !== "string" || !val.trim()) {
    throw new AppError("invalid_request", `缺少路径参数 ${key}`);
  }
  return decodeURIComponent(val.trim());
}

export function getRequestHeaders(ctx: AnyEndpointCtx): Headers {
  if (ctx.headers instanceof Headers) return ctx.headers;
  if (ctx.request instanceof Request) return ctx.request.headers;
  return new Headers();
}

export interface TenantRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdBy?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface PoolRow {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
  isDefault: boolean | number;
  signupEnabled: boolean | number;
  subScope: string;
  loginMethodsJson?: string | null;
  brandingJson?: string | null;
  capabilitiesJson?: string | null;
  smsGatewayJson?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

export interface SiteRow {
  id: string;
  tenantId: string;
  poolId?: string | null;
  authDomainId?: string | null;
  clientId: string;
  displayName: string;
  status: string;
  subStrategy: string;
  allowlistedRedirectHosts: string;
  domain?: string | null;
  logoUrl?: string | null;
  contactEmail?: string | null;
  loginUiMode?: string | null;
  customLoginUrl?: string | null;
  customAccountUrl?: string | null;
  accountUiMode?: string | null;
  siteUrl?: string | null;
  allowedCorsOriginsJson?: string | null;
  m2mScopesJson?: string | null;
  verified?: boolean | number | null;
  requireRealEmail?: boolean | number | null;
  allowedEmailDomainsJson?: string | null;
  introspectionMode?: string | null;
  secretOverlapExpiresAt?: Date | string | null;
  deletedAt?: Date | string | null;
  createdAt: Date | string;
  updatedAt?: Date | string | null;
}

export interface OAuthClientRow {
  id: string;
  clientId: string;
  clientSecret?: string | null;
  disabled?: boolean | number | null;
  skipConsent?: boolean | number | null;
  enableEndSession?: boolean | number | null;
  subjectType?: string | null;
  scopes?: string[] | string | null;
  name?: string | null;
  redirectUris: string[] | string;
  postLogoutRedirectUris?: string[] | string | null;
  backchannelLogoutUri?: string | null;
  backchannelLogoutSessionRequired?: boolean | number | null;
  tokenEndpointAuthMethod?: string | null;
  grantTypes?: string[] | string | null;
  responseTypes?: string[] | string | null;
  requirePKCE?: boolean | number | null;
}

export interface TenantPolicyRow {
  id: string;
  tenantId: string;
  loginMethodsJson?: string | null;
  requireRealEmail?: boolean | number | null;
  sessionTtl?: number | null;
  claimPolicyJson?: string | null;
  silentSso?: string | null;
  subScope?: string | null;
  updatedBy?: string | null;
  updatedAt: Date | string;
}

export interface SitePolicyRow {
  id: string;
  siteId: string;
  loginMethodsJson?: string | null;
  redirectUris?: string | null;
  brandingJson?: string | null;
  requireRealEmail?: boolean | number | null;
  sessionTtl?: number | null;
  claimPolicyJson?: string | null;
  silentSso?: string | null;
  subScope?: string | null;
  updatedBy?: string | null;
  updatedAt: Date | string;
}

export interface AccountRow {
  id: string;
  accountId: string;
  providerId: string;
  userId: string;
  password?: string | null;
  createdAt: Date | string;
}

export async function loadPlatformPolicy(adapter: GenericAdapter): Promise<PlatformPolicy> {
  const row = await adapter.findOne<{
    loginMethodsJson: string;
    requireRealEmail: boolean | number;
    sessionTtl: number;
    silentSso: string;
    subScope: string;
  }>({
    model: "cidPlatformPolicy",
    where: [{ field: "policyKey", value: "default" }],
  });
  if (!row) return { ...DEFAULT_PLATFORM_POLICY };
  const methods = safeParseJsonArray(row.loginMethodsJson).filter((m): m is LoginMethod =>
    (ALL_LOGIN_METHODS as readonly string[]).includes(m),
  );
  return {
    loginMethods: methods.length > 0 ? methods : DEFAULT_PLATFORM_POLICY.loginMethods,
    requireRealEmail: Boolean(row.requireRealEmail),
    sessionTtl: typeof row.sessionTtl === "number" && row.sessionTtl > 0 ? row.sessionTtl : 900,
    silentSso: isSilentSso(row.silentSso) ? row.silentSso : "off",
    subScope: isSubScope(row.subScope) ? normalizeSubScope(row.subScope) : "pool",
  };
}

export function mapTenantPolicyRow(row: TenantPolicyRow | null) {
  if (!row) return null;
  const methods = row.loginMethodsJson
    ? (safeParseJsonArray(row.loginMethodsJson).filter((m): m is LoginMethod =>
        (ALL_LOGIN_METHODS as readonly string[]).includes(m),
      ) as LoginMethod[])
    : undefined;
  return {
    loginMethods: methods && methods.length > 0 ? methods : undefined,
    requireRealEmail:
      row.requireRealEmail === null || row.requireRealEmail === undefined
        ? undefined
        : Boolean(row.requireRealEmail),
    sessionTtl: typeof row.sessionTtl === "number" ? row.sessionTtl : undefined,
    claimPolicy: safeParseJsonObject(row.claimPolicyJson) ?? undefined,
    silentSso: isSilentSso(row.silentSso) ? row.silentSso : undefined,
    subScope: isSubScope(row.subScope) ? normalizeSubScope(row.subScope) : undefined,
  };
}

export function mapSitePolicyRow(row: SitePolicyRow | null) {
  if (!row) return null;
  const methods = row.loginMethodsJson
    ? (safeParseJsonArray(row.loginMethodsJson).filter((m): m is LoginMethod =>
        (ALL_LOGIN_METHODS as readonly string[]).includes(m),
      ) as LoginMethod[])
    : undefined;
  return {
    loginMethods: methods && methods.length > 0 ? methods : undefined,
    requireRealEmail:
      row.requireRealEmail === null || row.requireRealEmail === undefined
        ? undefined
        : Boolean(row.requireRealEmail),
    sessionTtl: typeof row.sessionTtl === "number" ? row.sessionTtl : undefined,
    claimPolicy: safeParseJsonObject(row.claimPolicyJson) ?? undefined,
    silentSso: isSilentSso(row.silentSso) ? row.silentSso : undefined,
    subScope: isSubScope(row.subScope) ? normalizeSubScope(row.subScope) : undefined,
    branding: safeParseJsonObject(row.brandingJson) ?? undefined,
  };
}

export async function loadSiteBundle(
  adapter: GenericAdapter,
  siteIdOrClientId: string,
  options?: GovernancePluginOptions,
) {
  let site = await adapter.findOne<SiteRow>({
    model: "cidTenantSite",
    where: [{ field: "id", value: siteIdOrClientId }],
  });
  if (!site) {
    site = await adapter.findOne<SiteRow>({
      model: "cidTenantSite",
      where: [{ field: "clientId", value: siteIdOrClientId }],
    });
  }
  if (!site) throw new AppError("not_found", "站点不存在");

  const tenant = await adapter.findOne<TenantRow>({
    model: "cidTenant",
    where: [{ field: "id", value: site.tenantId }],
  });
  if (!tenant) throw new AppError("not_found", "站点所属租户不存在");

  const clientAdapter = options
    ? resolveTargetPoolAdapter(options, adapter, site.poolId)
    : adapter;
  const client = await clientAdapter.findOne<OAuthClientRow>({
    model: "oauthClient",
    where: [{ field: "clientId", value: site.clientId }],
  });
  if (!client) throw new AppError("not_found", "站点关联的 OAuth Client 不存在");

  const [platformPolicy, tenantPolicyRow, sitePolicyRow, pool] = await Promise.all([
    loadPlatformPolicy(adapter),
    adapter.findOne<TenantPolicyRow>({
      model: "cidTenantPolicy",
      where: [{ field: "tenantId", value: tenant.id }],
    }),
    adapter.findOne<SitePolicyRow>({
      model: "cidSitePolicy",
      where: [{ field: "siteId", value: site.id }],
    }),
    site.poolId
      ? adapter.findOne<PoolRow>({
          model: "cidUserPool",
          where: [{ field: "id", value: site.poolId }],
        })
      : Promise.resolve(null),
  ]);

  const mappedTenant = mapTenantPolicyRow(tenantPolicyRow);
  const mappedSite = mapSitePolicyRow(sitePolicyRow);
  const poolLoginMethods = parseLoginMethodsJson(pool?.loginMethodsJson);
  const tenantSubScope =
    pool && !Boolean(pool.isDefault) && isSubScope(pool.subScope)
      ? normalizeSubScope(pool.subScope)
      : mappedTenant?.subScope ??
        (pool && isSubScope(pool.subScope) ? normalizeSubScope(pool.subScope) : undefined);

  const effectivePolicy = resolveEffectivePolicy({
    platform: platformPolicy,
    tenant:
      mappedTenant || tenantSubScope
        ? {
            ...(mappedTenant ?? {}),
            ...(tenantSubScope ? { subScope: tenantSubScope } : {}),
          }
        : null,
    pool: poolLoginMethods ? { loginMethods: poolLoginMethods } : null,
    site: mappedSite,
  });

  return {
    site,
    tenant,
    pool,
    client,
    platformPolicy,
    tenantPolicyRow,
    sitePolicyRow,
    effectivePolicy,
  };
}

export function formatSiteSummary(
  site: SiteRow,
  tenant: TenantRow,
  client: OAuthClientRow | null,
  effectivePolicy: ReturnType<typeof resolveEffectivePolicy>,
) {
  const redirectUris = client ? safeParseJsonArray(client.redirectUris) : [];
  const postLogoutRedirectUris = client ? safeParseJsonArray(client.postLogoutRedirectUris) : [];
  const scopes = client ? safeParseJsonArray(client.scopes) : ["openid", "profile", "email"];

  return {
    id: site.id,
    tenantId: site.tenantId,
    poolId: site.poolId ?? null,
    authDomainId: site.authDomainId ?? null,
    tenantName: tenant.name,
    tenantSlug: tenant.slug,
    clientId: site.clientId,
    displayName: site.displayName,
    status: site.status,
    subStrategy: site.subStrategy,
    domain: site.domain ?? null,
    logoUrl: site.logoUrl ?? null,
    contactEmail: site.contactEmail ?? null,
    loginUiMode: site.loginUiMode ?? "hosted",
    customLoginUrl: site.customLoginUrl ?? null,
    customAccountUrl: site.customAccountUrl ?? null,
    accountUiMode: site.accountUiMode ?? "hosted",
    siteUrl: site.siteUrl ?? null,
    allowedCorsOrigins: safeParseJsonArray(site.allowedCorsOriginsJson),
    m2mScopes: safeParseJsonArray(site.m2mScopesJson),
    verified: Boolean(site.verified),
    requireRealEmail: Boolean(site.requireRealEmail),
    allowedEmailDomains: safeParseJsonArray(site.allowedEmailDomainsJson),
    introspectionMode: site.introspectionMode ?? "off",
    allowlistedRedirectHosts: safeParseJsonArray(site.allowlistedRedirectHosts),
    redirectUris,
    postLogoutRedirectUris,
    backchannelLogoutUri: client?.backchannelLogoutUri ?? null,
    backchannelLogoutSessionRequired: Boolean(client?.backchannelLogoutSessionRequired),
    scopes,
    securityBaseline: {
      subjectType: client?.subjectType ?? site.subStrategy,
      enableEndSession: Boolean(client?.enableEndSession),
      skipConsent: Boolean(client?.skipConsent),
      requirePKCE: Boolean(client?.requirePKCE),
      disabled: Boolean(client?.disabled),
      tokenEndpointAuthMethod: client?.tokenEndpointAuthMethod ?? "client_secret_basic",
    },
    secretOverlapExpiresAt: site.secretOverlapExpiresAt
      ? toIsoString(site.secretOverlapExpiresAt)
      : null,
    effectivePolicy,
    createdAt: toIsoString(site.createdAt),
    updatedAt: site.updatedAt ? toIsoString(site.updatedAt) : toIsoString(site.createdAt),
  };
}

export async function syncLoginMethodTable(
  adapter: GenericAdapter,
  clientId: string,
  enabledMethods: readonly LoginMethod[],
  updatedBy: string,
): Promise<void> {
  const enabledSet = new Set<string>(enabledMethods);
  const existing = await adapter.findMany<{ id: string; method: string }>({
    model: "cidLoginMethod",
    where: [{ field: "clientId", value: clientId }],
    limit: 50,
  });
  const byMethod = new Map(existing.map((r) => [r.method, r]));
  const methodsToSync = new Set<string>([...enabledMethods, ...byMethod.keys()]);
  const now = new Date();
  for (const method of methodsToSync) {
    const enabled = enabledSet.has(method);
    const hit = byMethod.get(method);
    if (hit) {
      await adapter.update({
        model: "cidLoginMethod",
        where: [{ field: "id", value: hit.id }],
        update: { enabled, updatedBy, updatedAt: now },
      });
    } else {
      await adapter.create({
        model: "cidLoginMethod",
        data: {
          clientId,
          method,
          enabled,
          configJson: null,
          updatedBy,
          updatedAt: now,
        },
      });
    }
  }
}

export async function computeSubForSite(params: {
  userId: string;
  tenantSlug: string;
  poolSlug?: string | null;
  redirectUris: readonly string[];
  subStrategy: string;
  subScope: SubScope;
  pairwiseSecret: string;
}): Promise<{ sub: string; sector: string }> {
  if (params.subStrategy === "global" || params.subStrategy === "public") {
    return { sub: params.userId, sector: "global" };
  }
  const firstUri = params.redirectUris[0] ?? "https://localhost/callback";
  const sector = resolveSectorIdentifier({
    poolSlug: params.poolSlug,
    tenantSlug: params.tenantSlug,
    redirectUri: firstUri,
    subScope: params.subScope,
  });
  const sub = await derivePairwiseSub(params.userId, sector, params.pairwiseSecret);
  return { sub, sector };
}

export async function requireSessionAndActor(ctx: AnyEndpointCtx): Promise<{
  authCtx: AuthenticatedContext;
  actor: ActorAccess;
}> {
  const authCtx = await resolveAuthenticatedSession(ctx);
  if (!authCtx) {
    throw new AppError("unauthorized", "请先登录后再访问平台治理接口");
  }
  const actor = await resolveActorAccess(getAdapter(ctx), authCtx.user);
  return { authCtx, actor };
}

export async function requireUserSession(
  ctx: AnyEndpointCtx,
  options: GovernancePluginOptions,
  requireOrigin = false,
): Promise<AuthenticatedContext> {
  if (requireOrigin) {
    const check = await validateAccountWriteOrigin(
      getRequestHeaders(ctx),
      options,
      ctx.request?.url,
      ctx.request,
    );
    if (!check.ok) {
      throw new AppError("invalid_origin", "写请求来源校验失败");
    }
  }
  const authCtx = await resolveAuthenticatedSession(ctx);
  if (!authCtx) {
    throw new AppError("unauthorized", "请先登录后再操作");
  }
  return authCtx;
}

export async function guardWriteRequest(params: {
  ctx: AnyEndpointCtx;
  options: GovernancePluginOptions;
  action: string;
  targetType: string;
  targetId?: string | null;
  tenantId?: string | null;
  siteId?: string | null;
  requireStepUp?: boolean;
  totpCode?: string;
  checkRole: (actor: ActorAccess) => boolean;
}): Promise<{ authCtx: AuthenticatedContext; actor: ActorAccess }> {
  const { ctx, options } = params;
  const adapter = getAdapter(ctx);
  const headers = getRequestHeaders(ctx);
  const ipAddress = getClientIp(headers);

  const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
  if (!originCheck.ok) {
    await writeAuditLog(adapter, {
      action: "security.origin_check",
      tenantId: params.tenantId ?? null,
      poolId: options.poolContext?.poolId ?? null,
      siteId: params.siteId ?? null,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      result: "denied",
      reason: originCheck.reason,
      snapshot: { intendedAction: params.action },
      ipAddress,
    });
    throw new AppError("invalid_origin", "写请求来源校验失败（Origin / Sec-Fetch-Site 不被信任）");
  }

  const authCtx = await resolveAuthenticatedSession(ctx);
  if (!authCtx) {
    await writeAuditLog(adapter, {
      action: params.action,
      tenantId: params.tenantId ?? null,
      poolId: options.poolContext?.poolId ?? null,
      siteId: params.siteId ?? null,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      result: "denied",
      reason: "unauthenticated",
      ipAddress,
    });
    throw new AppError("unauthorized", "请先登录后再执行写操作");
  }

  const actor = await resolveActorAccess(adapter, authCtx.user);

  if (!params.checkRole(actor)) {
    await writeAuditLog(adapter, {
      actorId: actor.userId,
      actorRole: actor.effectiveRole,
      action: params.action,
      tenantId: params.tenantId ?? null,
      poolId: options.poolContext?.poolId ?? null,
      siteId: params.siteId ?? null,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      result: "denied",
      reason: "rbac_forbidden",
      ipAddress,
    });
    throw new AppError("forbidden", "当前角色无权执行此操作");
  }

  try {
    await assertAdminWriteSecurity({
      adapter,
      authCtx,
      options,
      requireStepUp: Boolean(params.requireStepUp),
      totpCode: params.totpCode,
      appSecret: getAppSecret(ctx, options),
    });
  } catch (err) {
    await writeAuditLog(adapter, {
      actorId: actor.userId,
      actorRole: actor.effectiveRole,
      action: params.action,
      tenantId: params.tenantId ?? null,
      poolId: options.poolContext?.poolId ?? null,
      siteId: params.siteId ?? null,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      result: "denied",
      reason: isAppError(err) ? err.code : "security_check_failed",
      ipAddress,
    });
    throw err;
  }

  return { authCtx, actor };
}

export function requireAdminWrite(
  params: Omit<Parameters<typeof guardWriteRequest>[0], "requireStepUp"> & {
    requireStepUp: boolean;
  },
): ReturnType<typeof guardWriteRequest> {
  return guardWriteRequest(params);
}

export function isUsableLoginMethod(acc: AccountRow): boolean {
  if (acc.providerId === "credential") {
    return typeof acc.password === "string" && acc.password.length > 0;
  }
  return Boolean(acc.providerId && acc.accountId);
}

export async function assertConflictAccountMergeable(
  adapter: GenericAdapter,
  conflictUser: { id: string; role?: string | null; banned?: boolean | number | null },
  actorId: string,
  ipAddress: string | null,
): Promise<void> {
  if (conflictUser.role && conflictUser.role !== "user") {
    throw new AppError("forbidden", "目标邮箱归属平台管理账号，禁止自助合并");
  }
  if (Boolean(conflictUser.banned)) {
    await writeAuditLog(adapter, {
      actorId,
      actorRole: "user",
      action: "account.email.merge_blocked",
      targetType: "user",
      targetId: conflictUser.id,
      result: "denied",
      reason: "conflict_account_banned",
      ipAddress,
    }).catch(() => {});
    throw new AppError("forbidden", "目标邮箱归属已被全局封禁的账号，禁止自助合并");
  }

  const [tenantAdminRows, deletionRow] = await Promise.all([
    adapter.findMany<{ id: string; revokedAt?: Date | string | null }>({
      model: "cidTenantAdmin",
      where: [{ field: "userId", value: conflictUser.id }],
      limit: 20,
    }),
    adapter.findOne<{ status: string }>({
      model: "cidAccountDeletionRequest",
      where: [{ field: "userId", value: conflictUser.id }],
    }),
  ]);

  if (tenantAdminRows.some((r) => !r.revokedAt)) {
    throw new AppError("forbidden", "目标邮箱归属租户或站点管理员账号，禁止自助合并");
  }
  if (deletionRow?.status === "cooling_down") {
    throw new AppError("account_deleting", "目标邮箱归属账号正处于注销冷静期，暂不可合并");
  }
}

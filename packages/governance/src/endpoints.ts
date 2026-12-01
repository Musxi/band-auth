/**
 * /platform/* 平台治理 API 端点集（PLAN v1.6 P2）。
 *
 * 覆盖 FR-B19~B31、FR-B44、FR-B50、FR-B54、FR-C01、FR-C10、FR-C11、FR-C13。
 */
import { createAuthEndpoint, NO_STORE_HEADERS } from "@better-auth/core/api";
import {
  assertPreviewRequestedBy,
  isAppError,
  normalizeAppName,
  resolveActorUserId,
  AppError,
  type BlindMatchResult,
  type LoginMethod,
  type PlatformPolicy,
  type PreviewTicket,
  type SilentSso,
  type SubScope,
  type AppErrorCode,
} from "@idp/contracts";
import {
  decodeAuditCursor,
  encodeAuditCursor,
  writeAuditLog,
} from "./audit.ts";
import {
  buildTotpUri,
  constantTimeEqual,
  derivePairwiseSub,
  encodeDualSecret,
  encryptTotpSecret,
  extractPrimarySecretHash,
  formatBase32TwoFactorSecret,
  generateBackupCodes,
  generateHighEntropySecret,
  generateRandomId,
  generateTotpSecret,
  resolveSectorIdentifier,
  sha256Base64Url,
  verifyStoredClientSecretValue,
} from "./crypto.ts";
import {
  ALL_LOGIN_METHODS,
  assertValidLoginMethods,
  DEFAULT_PLATFORM_POLICY,
  isSilentSso,
  isSubScope,
  normalizeLoginMethods,
  normalizePreviewConfig,
  resolveEffectivePolicy,
  validateOptionalHttpsUrl,
  validateRedirectUris,
} from "./policy.ts";
import {
  assertAdminWriteSecurity,
  canAccessSite,
  canAccessTenant,
  getActiveStepUp,
  getClientIp,
  parseBasicCredentials,
  recordStepUp,
  resolveActorAccess,
  resolveAuthenticatedSession,
  safeParseJsonArray,
  safeParseJsonObject,
  toEpochMs,
  toIsoString,
  validateWriteOrigin,
  verifyUserTotp,
  type ActorAccess,
  type AuthenticatedContext,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";
import { buildLifecycleEndpoints } from "./lifecycle-endpoints.ts";
import { buildP5Endpoints } from "./p5-endpoints.ts";
import {
  SOCIAL_PROVIDERS,
  formatJwksKeySummary,
  loadPlatformPolicyDetails,
} from "./p4-policy-enforcement.ts";

// ---------------------------------------------------------------------------
// 通用响应与输入解析工具
// ---------------------------------------------------------------------------

const ERROR_STATUS_MAP: Record<AppErrorCode, number> = {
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
  site_mismatch: 403,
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
  internal_error: 500,
};

function jsonResponse(body: unknown, status = 200, noStore = true): Response {
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    ...(noStore ? NO_STORE_HEADERS : {}),
  };
  return new Response(JSON.stringify(body), { status, headers });
}

function errorResponse(err: unknown): Response {
  if (isAppError(err)) {
    const status = ERROR_STATUS_MAP[err.code] ?? 500;
    return jsonResponse(err.toBody(), status, true);
  }
  const fallback = new AppError("internal_error", "平台治理接口内部错误");
  return jsonResponse(fallback.toBody(), 500, true);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEndpointCtx = any;

function getAdapter(ctx: AnyEndpointCtx): GenericAdapter {
  return ctx.context.adapter as GenericAdapter;
}

function getAppSecret(ctx: AnyEndpointCtx, options: GovernancePluginOptions): string {
  return options.appSecret || String(ctx.context.secret || "");
}

function getPairwiseSecret(options: GovernancePluginOptions): string {
  return options.pairwiseSecret || "";
}

function getBaseUrl(ctx: AnyEndpointCtx, options: GovernancePluginOptions): string {
  return (options.baseUrl || String(ctx.context.baseURL || "https://auth.api.band")).replace(/\/$/, "");
}

async function readJsonBody(ctx: AnyEndpointCtx): Promise<Record<string, unknown>> {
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

function readQueryParam(ctx: AnyEndpointCtx, key: string): string | null {
  if (ctx.query && typeof ctx.query === "object" && key in ctx.query) {
    const val = (ctx.query as Record<string, unknown>)[key];
    if (typeof val === "string") return val;
  }
  const req = ctx.request as Request | undefined;
  if (req) {
    try {
      return new URL(req.url).searchParams.get(key);
    } catch {
      return null;
    }
  }
  return null;
}

function readParam(ctx: AnyEndpointCtx, key: string): string {
  const val = ctx.params?.[key];
  if (typeof val !== "string" || !val.trim()) {
    throw new AppError("invalid_request", `缺少路径参数 ${key}`);
  }
  return decodeURIComponent(val.trim());
}

function getRequestHeaders(ctx: AnyEndpointCtx): Headers {
  if (ctx.headers instanceof Headers) return ctx.headers;
  if (ctx.request instanceof Request) return ctx.request.headers;
  return new Headers();
}

// ---------------------------------------------------------------------------
// 数据访问辅助函数
// ---------------------------------------------------------------------------

interface TenantRow {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdBy?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

interface SiteRow {
  id: string;
  tenantId: string;
  clientId: string;
  displayName: string;
  status: string;
  subStrategy: string;
  allowlistedRedirectHosts: string;
  domain?: string | null;
  logoUrl?: string | null;
  contactEmail?: string | null;
  verified?: boolean | number | null;
  requireRealEmail?: boolean | number | null;
  allowedEmailDomainsJson?: string | null;
  introspectionMode?: string | null;
  secretOverlapExpiresAt?: Date | string | null;
  deletedAt?: Date | string | null;
  createdAt: Date | string;
  updatedAt?: Date | string | null;
}

interface OAuthClientRow {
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

interface TenantPolicyRow {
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

interface SitePolicyRow {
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

async function loadPlatformPolicy(adapter: GenericAdapter): Promise<PlatformPolicy> {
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
    subScope: isSubScope(row.subScope) ? row.subScope : "tenant",
  };
}

function mapTenantPolicyRow(row: TenantPolicyRow | null) {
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
    subScope: isSubScope(row.subScope) ? row.subScope : undefined,
  };
}

function mapSitePolicyRow(row: SitePolicyRow | null) {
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
    subScope: isSubScope(row.subScope) ? row.subScope : undefined,
    branding: safeParseJsonObject(row.brandingJson) ?? undefined,
  };
}

async function loadSiteBundle(adapter: GenericAdapter, siteIdOrClientId: string) {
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

  const client = await adapter.findOne<OAuthClientRow>({
    model: "oauthClient",
    where: [{ field: "clientId", value: site.clientId }],
  });
  if (!client) throw new AppError("not_found", "站点关联的 OAuth Client 不存在");

  const [platformPolicy, tenantPolicyRow, sitePolicyRow] = await Promise.all([
    loadPlatformPolicy(adapter),
    adapter.findOne<TenantPolicyRow>({
      model: "cidTenantPolicy",
      where: [{ field: "tenantId", value: tenant.id }],
    }),
    adapter.findOne<SitePolicyRow>({
      model: "cidSitePolicy",
      where: [{ field: "siteId", value: site.id }],
    }),
  ]);

  const effectivePolicy = resolveEffectivePolicy({
    platform: platformPolicy,
    tenant: mapTenantPolicyRow(tenantPolicyRow),
    site: mapSitePolicyRow(sitePolicyRow),
  });

  return {
    site,
    tenant,
    client,
    platformPolicy,
    tenantPolicyRow,
    sitePolicyRow,
    effectivePolicy,
  };
}

function formatSiteSummary(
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
    tenantName: tenant.name,
    tenantSlug: tenant.slug,
    clientId: site.clientId,
    displayName: site.displayName,
    status: site.status,
    subStrategy: site.subStrategy,
    domain: site.domain ?? null,
    logoUrl: site.logoUrl ?? null,
    contactEmail: site.contactEmail ?? null,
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

async function syncLoginMethodTable(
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

async function computeSubForSite(params: {
  userId: string;
  tenantSlug: string;
  redirectUris: readonly string[];
  subStrategy: string;
  subScope: SubScope;
  pairwiseSecret: string;
}): Promise<{ sub: string; sector: string }> {
  if (params.subStrategy === "global") {
    return { sub: params.userId, sector: "global" };
  }
  const firstUri = params.redirectUris[0] ?? "https://localhost/callback";
  const sector = resolveSectorIdentifier({
    tenantSlug: params.tenantSlug,
    redirectUri: firstUri,
    subScope: params.subScope,
  });
  const sub = await derivePairwiseSub(params.userId, sector, params.pairwiseSecret);
  return { sub, sector };
}

async function requireSessionAndActor(ctx: AnyEndpointCtx): Promise<{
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

async function guardWriteRequest(params: {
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

  // 1. Origin & Sec-Fetch-Site 校验
  const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
  if (!originCheck.ok) {
    await writeAuditLog(adapter, {
      action: params.action,
      tenantId: params.tenantId ?? null,
      siteId: params.siteId ?? null,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      result: "denied",
      reason: originCheck.reason,
      ipAddress,
    });
    throw new AppError("invalid_origin", "写请求来源校验失败（Origin / Sec-Fetch-Site 不被信任）");
  }

  // 2. 会话校验
  const authCtx = await resolveAuthenticatedSession(ctx);
  if (!authCtx) {
    await writeAuditLog(adapter, {
      action: params.action,
      tenantId: params.tenantId ?? null,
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

  // 3. 四层 RBAC + 复合键校验
  if (!params.checkRole(actor)) {
    await writeAuditLog(adapter, {
      actorId: actor.userId,
      actorRole: actor.effectiveRole,
      action: params.action,
      tenantId: params.tenantId ?? null,
      siteId: params.siteId ?? null,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      result: "denied",
      reason: "rbac_forbidden",
      ipAddress,
    });
    throw new AppError("forbidden", "当前角色无权执行此操作");
  }

  // 4. 管理员强制 2FA + 高危 Step-Up 校验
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

// ---------------------------------------------------------------------------
// 构建全部 /platform/* 端点
// ---------------------------------------------------------------------------

export function buildGovernanceEndpoints(options: GovernancePluginOptions = {}) {
  const allowHttpLocalhost = (options.environment ?? "prod") === "dev";
  const dailyBlindQuota = options.blindMatchDailyQuota ?? 200;
  const defaultOverlapHours = options.defaultSecretOverlapHours ?? 24;

  return {
    // =========================================================================
    // 1. 当前管理员身份与权限视角（GET /platform/me）
    // =========================================================================
    getMe: createAuthEndpoint(
      "/platform/me",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { authCtx, actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const stepUp = await getActiveStepUp(adapter, authCtx.session.id);

          const visibleModules: string[] = [];
          if (actor.isPlatformAdmin) {
            visibleModules.push(
              "overview",
              "tenants",
              "users",
              "sessions",
              "policies",
              "audit",
              "admins",
              "upgrades",
            );
          } else if (actor.effectiveRole === "tenant_admin" || actor.effectiveRole === "site_admin") {
            visibleModules.push("overview", "tenants", "audit");
          }

          return jsonResponse({
            user: {
              id: authCtx.user.id,
              email: authCtx.user.email,
              name: authCtx.user.name,
              emailVerified: Boolean(authCtx.user.emailVerified),
              role: authCtx.user.role ?? "user",
              twoFactorEnabled: Boolean(authCtx.user.twoFactorEnabled),
            },
            access: {
              effectiveRole: actor.effectiveRole,
              platformRole: actor.platformRole,
              isAnyAdmin: actor.isAnyAdmin,
              isPlatformAdmin: actor.isPlatformAdmin,
              isReadOnly: actor.isReadOnly,
              tenantGrants: actor.tenantGrants,
              clientGrants: actor.clientGrants,
              visibleModules,
              canWriteTenants: actor.platformRole === "super_admin",
              canManageTenantPolicy:
                actor.platformRole === "super_admin" ||
                actor.tenantGrants.some((g) => g.role === "tenant_admin" && g.siteId === null),
              canCreateSites:
                actor.platformRole === "super_admin" ||
                actor.tenantGrants.some((g) => g.role === "tenant_admin" && g.siteId === null),
              canWriteSites:
                actor.platformRole === "super_admin" ||
                actor.platformRole === "operator" ||
                actor.effectiveRole === "tenant_admin" ||
                actor.effectiveRole === "site_admin",
              canRotateSecret:
                actor.platformRole === "super_admin" || actor.effectiveRole === "tenant_admin",
              canManagePlatformPolicy: actor.platformRole === "super_admin",
              canManageAdmins: actor.platformRole === "super_admin",
            },
            security: {
              requireAdmin2FA: options.requireAdmin2FA !== false,
              twoFactorEnabled: Boolean(authCtx.user.twoFactorEnabled),
              stepUpActive: Boolean(stepUp),
              stepUpExpiresAt: stepUp?.expiresAt ?? null,
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 2. 管理员 2FA 绑定与 5 分钟 Step-Up（FR-B31 / FR-B33）
    // =========================================================================
    setupAdmin2fa: createAuthEndpoint(
      "/platform/admin/2fa/setup",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const headers = getRequestHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", "写请求来源不被信任");
          }
          const { authCtx, actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "仅管理员可初始化后台 2FA");
          }

          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);

          // 安全防护：若管理员已启用 2FA，严禁未完成 step-up 就重置或覆写 TOTP 密钥
          if (authCtx.user.twoFactorEnabled) {
            try {
              await assertAdminWriteSecurity({
                adapter,
                authCtx,
                options,
                requireStepUp: true,
                totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
                appSecret: getAppSecret(ctx, options),
              });
            } catch (err) {
              await writeAuditLog(adapter, {
                actorId: actor.userId,
                actorRole: actor.effectiveRole,
                action: "admin.2fa.setup",
                targetType: "user",
                targetId: authCtx.user.id,
                result: "denied",
                reason: isAppError(err) ? err.code : "step_up_required",
                ipAddress: getClientIp(headers),
              });
              throw err;
            }
          }

          const plainSecret = generateTotpSecret();
          const backupCodes = generateBackupCodes(8);
          const appSecret = getAppSecret(ctx, options);

          // 使用 Better Auth 官方 symmetricEncrypt 加密存储（base32:<secret> 与加密 backupCodes），
          // 确保与官方 /two-factor/verify-totp 及 /two-factor/verify-backup-code 100% 互通。
          const encryptedSecret = options.twoFactorCrypto
            ? await options.twoFactorCrypto.encrypt(formatBase32TwoFactorSecret(plainSecret))
            : await encryptTotpSecret(plainSecret, appSecret);
          const encryptedBackupCodes = options.twoFactorCrypto
            ? await options.twoFactorCrypto.encrypt(JSON.stringify(backupCodes))
            : await encryptTotpSecret(JSON.stringify(backupCodes), appSecret);

          const existing = await adapter.findOne<{ id: string }>({
            model: "twoFactor",
            where: [{ field: "userId", value: authCtx.user.id }],
          });
          if (existing) {
            await adapter.update({
              model: "twoFactor",
              where: [{ field: "id", value: existing.id }],
              update: {
                secret: encryptedSecret,
                backupCodes: encryptedBackupCodes,
                verified: false,
                failedVerificationCount: 0,
                lockedUntil: null,
              },
            });
          } else {
            await adapter.create({
              model: "twoFactor",
              data: {
                userId: authCtx.user.id,
                secret: encryptedSecret,
                backupCodes: encryptedBackupCodes,
                verified: false,
                failedVerificationCount: 0,
                lockedUntil: null,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "admin.2fa.setup",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            ipAddress: getClientIp(headers),
          });

          return jsonResponse({
            secret: plainSecret,
            otpauthUri: buildTotpUri({
              issuer: normalizeAppName(options.appName),
              accountName: authCtx.user.email,
              secret: plainSecret,
            }),
            backupCodes,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    verifyAdmin2fa: createAuthEndpoint(
      "/platform/admin/2fa/verify",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const headers = getRequestHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", "写请求来源不被信任");
          }
          const { authCtx, actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "仅管理员可完成后台 2FA 绑定");
          }

          const body = await readJsonBody(ctx);
          const code = typeof body.code === "string" ? body.code.trim() : "";
          if (!/^\d{6}$/.test(code)) {
            throw new AppError("invalid_request", "请输入 6 位 TOTP 验证码");
          }

          const adapter = getAdapter(ctx);
          const ok = await verifyUserTotp(adapter, authCtx.user.id, code, getAppSecret(ctx, options), {
            requireVerified: false,
            twoFactorCrypto: options.twoFactorCrypto,
          });
          if (!ok) {
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "admin.2fa.verify",
              targetType: "user",
              targetId: authCtx.user.id,
              result: "denied",
              reason: "invalid_totp",
              ipAddress: getClientIp(headers),
            });
            throw new AppError("invalid_request", "TOTP 验证码错误或已过期");
          }

          await adapter.update({
            model: "twoFactor",
            where: [{ field: "userId", value: authCtx.user.id }],
            update: { verified: true, failedVerificationCount: 0, lockedUntil: null },
          });
          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { twoFactorEnabled: true, updatedAt: new Date() },
          });
          const stepUp = await recordStepUp(adapter, authCtx.session.id, authCtx.user.id);

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "admin.2fa.verify",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            ipAddress: getClientIp(headers),
          });

          return jsonResponse({
            twoFactorEnabled: true,
            stepUpExpiresAt: stepUp.expiresAt,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    verifyAdminStepUp: createAuthEndpoint(
      "/platform/admin/step-up",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const headers = getRequestHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", "写请求来源不被信任");
          }
          const { authCtx, actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "仅管理员可执行 step-up 验证");
          }
          if (!authCtx.user.twoFactorEnabled) {
            throw new AppError("two_factor_required", "请先启用 2FA 后再执行 step-up 验证");
          }

          const body = await readJsonBody(ctx);
          const code = typeof body.code === "string" ? body.code.trim() : "";
          const adapter = getAdapter(ctx);
          const valid = await verifyUserTotp(
            adapter,
            authCtx.user.id,
            code,
            getAppSecret(ctx, options),
            {
              requireVerified: true,
              twoFactorCrypto: options.twoFactorCrypto,
            },
          );
          if (!valid) {
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "admin.step_up",
              targetType: "session",
              targetId: authCtx.session.id,
              result: "denied",
              reason: "invalid_totp",
              ipAddress: getClientIp(headers),
            });
            throw new AppError("step_up_required", "TOTP 验证码错误或已过期");
          }

          const stepUp = await recordStepUp(adapter, authCtx.session.id, authCtx.user.id);
          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "admin.step_up",
            targetType: "session",
            targetId: authCtx.session.id,
            result: "success",
            ipAddress: getClientIp(headers),
          });

          return jsonResponse({
            stepUpActive: true,
            verifiedAt: stepUp.verifiedAt,
            expiresAt: stepUp.expiresAt,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 3. 总览指标（GET /platform/overview，FR-B27）
    // =========================================================================
    getOverview: createAuthEndpoint(
      "/platform/overview",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看管理总览");
          }
          const adapter = getAdapter(ctx);

          const [tenants, sites, platformPolicy] = await Promise.all([
            adapter.findMany<TenantRow>({ model: "cidTenant", limit: 500 }),
            adapter.findMany<SiteRow>({ model: "cidTenantSite", limit: 1000 }),
            loadPlatformPolicy(adapter),
          ]);

          const visibleTenants = actor.isPlatformAdmin
            ? tenants
            : tenants.filter((t) => canAccessTenant(actor, t.id, "read"));
          const visibleSites = actor.isPlatformAdmin
            ? sites
            : sites.filter((s) =>
                canAccessSite(
                  actor,
                  { tenantId: s.tenantId, siteId: s.id, clientId: s.clientId },
                  "read",
                ),
              );

          const totalUsers = actor.isPlatformAdmin ? await adapter.count({ model: "user" }) : 0;
          const allSessions = actor.isPlatformAdmin
            ? await adapter.findMany<{ createdAt: Date | string }>({ model: "session", limit: 500 })
            : [];
          const startOfToday = new Date();
          startOfToday.setUTCHours(0, 0, 0, 0);
          const todaySessions = allSessions.filter(
            (s) => toEpochMs(s.createdAt) >= startOfToday.getTime(),
          ).length;

          const [outboxRows, receiptRows] = actor.isPlatformAdmin
            ? await Promise.all([
                adapter.findMany<{ status: string }>({ model: "cidEventOutbox", limit: 500 }),
                adapter.findMany<{ status: string; latencyMs?: number | null }>({
                  model: "cidEventReceipt",
                  limit: 1000,
                }),
              ])
            : [[], []];
          const pendingOutboxEvents = outboxRows.filter((r) => r.status === "pending").length;
          const failedOutboxEvents = outboxRows.filter((r) => r.status === "failed").length;
          const deadLetterOutboxEvents = outboxRows.filter((r) => r.status === "dead_letter").length;
          const deliveredOutboxEvents = outboxRows.filter((r) => r.status === "delivered").length;

          const deliveredReceipts = receiptRows.filter((r) => r.status === "delivered");
          const latencies = deliveredReceipts
            .map((r) => r.latencyMs)
            .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0)
            .sort((a, b) => a - b);
          const outboxP95LatencyMs =
            latencies.length > 0
              ? latencies[
                  Math.min(latencies.length - 1, Math.max(0, Math.ceil(latencies.length * 0.95) - 1))
                ]!
              : null;
          const outboxSuccessRate =
            receiptRows.length > 0
              ? Number((deliveredReceipts.length / receiptRows.length).toFixed(4))
              : null;

          const recentAuditCount = await adapter.count({ model: "cidAuditLog" });

          return jsonResponse({
            scope: actor.isPlatformAdmin ? "platform" : actor.effectiveRole,
            metrics: {
              totalUsers,
              activeTenants: visibleTenants.filter((t) => t.status === "active").length,
              totalTenants: visibleTenants.length,
              activeSites: visibleSites.filter((s) => s.status === "active" && !s.deletedAt).length,
              totalSites: visibleSites.filter((s) => !s.deletedAt).length,
              todaySessions,
              pendingOutboxEvents,
              failedOutboxEvents,
              deadLetterOutboxEvents,
              deliveredOutboxEvents,
              outboxP95LatencyMs,
              outboxSuccessRate,
              recentAuditCount,
            },
            platformPolicy,
            capabilities: options.capabilities ?? {},
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 4. 平台级基线策略（GET/PUT /platform/policy）
    // =========================================================================
    getPlatformPolicy: createAuthEndpoint(
      "/platform/policy",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权读取平台策略");
          }
          const details = await loadPlatformPolicyDetails(getAdapter(ctx));
          const configuredSet = new Set(options.configuredSocialProviders ?? []);
          const { wechatAllowOpenidFallback, anonymousEnabled, ...policy } = details;
          return jsonResponse({
            policy,
            securitySettings: {
              wechatAllowOpenidFallback,
              anonymousEnabled,
            },
            channels: {
              socialProviders: SOCIAL_PROVIDERS.map((p) => ({
                id: p.id,
                label: p.label,
                methodKey: p.methodKey,
                configured: configuredSet.has(p.id),
              })),
              wechatConfigured: Boolean(options.wechatConfigured),
              turnstileConfigured: Boolean(options.turnstileSiteKey),
            },
            allLoginMethods: ALL_LOGIN_METHODS,
            capabilities: options.capabilities ?? {},
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updatePlatformPolicy: createAuthEndpoint(
      "/platform/policy",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "platform.policy.update",
            targetType: "platform_policy",
            targetId: "default",
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const adapter = getAdapter(ctx);
          const current = await loadPlatformPolicyDetails(adapter);

          const loginMethods =
            body.loginMethods !== undefined
              ? normalizeLoginMethods(body.loginMethods)
              : [...current.loginMethods];
          if (loginMethods.length === 0) {
            throw new AppError("invalid_request", "平台级至少必须开启一种登录方式");
          }

          const requireRealEmail =
            typeof body.requireRealEmail === "boolean"
              ? body.requireRealEmail
              : current.requireRealEmail;
          const sessionTtl =
            typeof body.sessionTtl === "number" && Number.isFinite(body.sessionTtl) && body.sessionTtl >= 60 && body.sessionTtl <= 86400
              ? Math.floor(body.sessionTtl)
              : body.sessionTtl === undefined
                ? current.sessionTtl
                : (() => {
                    throw new AppError("invalid_request", "sessionTtl 必须在 60~86400 秒之间");
                  })();

          const silentSso: SilentSso =
            body.silentSso !== undefined
              ? isSilentSso(body.silentSso)
                ? body.silentSso
                : (() => {
                    throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask");
                  })()
              : current.silentSso;

          const subScope: SubScope =
            body.subScope !== undefined
              ? isSubScope(body.subScope)
                ? body.subScope
                : (() => {
                    throw new AppError("invalid_request", "subScope 仅允许 tenant / site");
                  })()
              : current.subScope;

          const wechatAllowOpenidFallback =
            typeof body.wechatAllowOpenidFallback === "boolean"
              ? body.wechatAllowOpenidFallback
              : current.wechatAllowOpenidFallback;

          const anonymousEnabled =
            typeof body.anonymousEnabled === "boolean"
              ? body.anonymousEnabled
              : current.anonymousEnabled;

          const existing = await adapter.findOne<{ id: string }>({
            model: "cidPlatformPolicy",
            where: [{ field: "policyKey", value: "default" }],
          });
          const payload = {
            loginMethodsJson: JSON.stringify(loginMethods),
            requireRealEmail,
            sessionTtl,
            silentSso,
            subScope,
            wechatAllowOpenidFallback,
            anonymousEnabled,
            updatedBy: actor.userId,
            updatedAt: new Date(),
          };
          if (existing) {
            await adapter.update({
              model: "cidPlatformPolicy",
              where: [{ field: "policyKey", value: "default" }],
              update: payload,
            });
          } else {
            await adapter.create({
              model: "cidPlatformPolicy",
              data: { policyKey: "default", ...payload },
            });
          }

          const updated: PlatformPolicy = {
            loginMethods,
            requireRealEmail,
            sessionTtl,
            silentSso,
            subScope,
          };

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "platform.policy.update",
            targetType: "platform_policy",
            targetId: "default",
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              ...updated,
              wechatAllowOpenidFallback,
              anonymousEnabled,
            } as unknown as Record<string, unknown>,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          if (wechatAllowOpenidFallback !== current.wechatAllowOpenidFallback) {
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "platform.wechat_fallback.update",
              targetType: "platform_policy",
              targetId: "default",
              result: "success",
              reason: typeof body.reason === "string" ? body.reason : null,
              snapshot: { wechatAllowOpenidFallback },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
          }

          return jsonResponse({
            policy: updated,
            securitySettings: { wechatAllowOpenidFallback, anonymousEnabled },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 4.5 JWKS 密钥查看与无损轮换（GET /platform/jwks/status, POST /platform/jwks/rotate，TC-P4-21）
    // =========================================================================
    getJwksStatus: createAuthEndpoint(
      "/platform/jwks/status",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看 JWKS 密钥状态");
          }
          const adapter = getAdapter(ctx);
          const rows = await adapter.findMany<{
            id: string;
            alg?: string | null;
            crv?: string | null;
            createdAt: Date | string;
            expiresAt?: Date | string | null;
          }>({
            model: "jwks",
            limit: 100,
            sortBy: { field: "createdAt", direction: "desc" },
          });
          return jsonResponse({
            keys: rows.map((row) => formatJwksKeySummary(row)),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    rotateJwks: createAuthEndpoint(
      "/platform/jwks/rotate",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "platform.jwks.rotate",
            targetType: "jwks",
            targetId: "default",
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });
          if (typeof options.rotateJwkKey !== "function") {
            throw new AppError("forbidden", "当前运行态未启用 JWT/JWKS 轮换能力");
          }

          const adapter = getAdapter(ctx);
          const existingRows = await adapter.findMany<{
            id: string;
            expiresAt?: Date | string | null;
          }>({
            model: "jwks",
            limit: 100,
            sortBy: { field: "createdAt", direction: "desc" },
          });

          const nowDate = new Date();
          // 将旧的尚未标记过期的 active key 设为立即进入 30 天 gracePeriod（旧 token 在过渡期内仍可被 /jwks 验签）
          for (const oldRow of existingRows) {
            if (!oldRow.expiresAt) {
              await adapter.update({
                model: "jwks",
                where: [{ field: "id", value: oldRow.id }],
                update: { expiresAt: nowDate },
              });
            }
          }

          const created = await options.rotateJwkKey({
            adapter,
            secret: getAppSecret(ctx, options),
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "platform.jwks.rotate",
            targetType: "jwks",
            targetId: created.id,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              newKid: created.id,
              alg: created.alg,
              rotatedPreviousCount: existingRows.filter((r) => !r.expiresAt).length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ rotated: true, newKey: created });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 5. 租户 CRUD 与租户级策略（FR-B20 / FR-B22 / FR-C10 / FR-C13）
    // =========================================================================
    listTenants: createAuthEndpoint(
      "/platform/tenants",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看租户列表");
          }
          const adapter = getAdapter(ctx);
          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();

          const [tenants, sites, policies, platformPolicy] = await Promise.all([
            adapter.findMany<TenantRow>({
              model: "cidTenant",
              limit: 500,
              sortBy: { field: "createdAt", direction: "desc" },
            }),
            adapter.findMany<SiteRow>({ model: "cidTenantSite", limit: 1000 }),
            adapter.findMany<TenantPolicyRow>({ model: "cidTenantPolicy", limit: 500 }),
            loadPlatformPolicy(adapter),
          ]);

          const policyByTenant = new Map(policies.map((p) => [p.tenantId, p]));
          const filtered = tenants
            .filter((t) => canAccessTenant(actor, t.id, "read"))
            .filter((t) => !q || t.name.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q));

          return jsonResponse({
            tenants: filtered.map((t) => {
              const tenantSites = sites.filter((s) => s.tenantId === t.id && !s.deletedAt);
              const tPolicy = mapTenantPolicyRow(policyByTenant.get(t.id) ?? null);
              const effective = resolveEffectivePolicy({ platform: platformPolicy, tenant: tPolicy });
              return {
                id: t.id,
                name: t.name,
                slug: t.slug,
                status: t.status,
                siteCount: tenantSites.length,
                activeSiteCount: tenantSites.filter((s) => s.status === "active").length,
                effectivePolicy: effective,
                createdAt: toIsoString(t.createdAt),
                updatedAt: toIsoString(t.updatedAt),
              };
            }),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    createTenant: createAuthEndpoint(
      "/platform/tenants",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.create",
            targetType: "tenant",
            requireStepUp: false,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const name = typeof body.name === "string" ? body.name.trim() : "";
          const slug = typeof body.slug === "string" ? body.slug.trim().toLowerCase() : "";
          if (name.length < 2 || name.length > 80) {
            throw new AppError("invalid_request", "租户名称长度需在 2~80 个字符之间");
          }
          if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug)) {
            throw new AppError("invalid_request", "租户 slug 仅允许小写字母、数字与连字符（3~50 字符）");
          }

          const adapter = getAdapter(ctx);
          const dup = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "slug", value: slug }],
          });
          if (dup) {
            throw new AppError("conflict", `租户 slug "${slug}" 已存在`);
          }

          const platformPolicy = await loadPlatformPolicy(adapter);
          const subScope: SubScope =
            body.subScope !== undefined
              ? isSubScope(body.subScope)
                ? body.subScope
                : (() => {
                    throw new AppError("invalid_request", "subScope 仅允许 tenant / site");
                  })()
              : platformPolicy.subScope;
          const silentSso: SilentSso =
            body.silentSso !== undefined
              ? isSilentSso(body.silentSso)
                ? body.silentSso
                : (() => {
                    throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask");
                  })()
              : platformPolicy.silentSso;

          const now = new Date();
          const createdTenant = await adapter.create<{ id: string }>({
            model: "cidTenant",
            data: {
              name,
              slug,
              status: "active",
              createdBy: actor.userId,
              createdAt: now,
              updatedAt: now,
            },
          });
          const tenantId = createdTenant.id;

          await adapter.create({
            model: "cidTenantPolicy",
            data: {
              tenantId,
              loginMethodsJson: null,
              requireRealEmail: platformPolicy.requireRealEmail,
              sessionTtl: null,
              claimPolicyJson: null,
              silentSso,
              subScope,
              updatedBy: actor.userId,
              updatedAt: now,
            },
          });

          // 可选：指定初始 tenant_admin
          if (typeof body.initialAdminUserId === "string" && body.initialAdminUserId.trim()) {
            const adminUser = await adapter.findOne<{ id: string }>({
              model: "user",
              where: [{ field: "id", value: body.initialAdminUserId.trim() }],
            });
            if (adminUser) {
              await adapter.create({
                model: "cidTenantAdmin",
                data: {
                  tenantId,
                  siteId: null,
                  userId: adminUser.id,
                  role: "tenant_admin",
                  grantedBy: actor.userId,
                  revokedAt: null,
                  createdAt: now,
                },
              });
            }
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.create",
            tenantId,
            targetType: "tenant",
            targetId: tenantId,
            result: "success",
            snapshot: { name, slug, subScope, silentSso },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              tenant: {
                id: tenantId,
                name,
                slug,
                status: "active",
                createdAt: now.toISOString(),
                updatedAt: now.toISOString(),
              },
              policy: {
                tenantId,
                subScope,
                silentSso,
                requireRealEmail: platformPolicy.requireRealEmail,
                loginMethods: null,
              },
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getTenantDetail: createAuthEndpoint(
      "/platform/tenants/:tenantId",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const { actor } = await requireSessionAndActor(ctx);
          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该租户详情");
          }

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const [platformPolicy, tenantPolicyRow, sites] = await Promise.all([
            loadPlatformPolicy(adapter),
            adapter.findOne<TenantPolicyRow>({
              model: "cidTenantPolicy",
              where: [{ field: "tenantId", value: tenantId }],
            }),
            adapter.findMany<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 200,
            }),
          ]);

          const visibleSites = sites.filter(
            (s) =>
              !s.deletedAt &&
              canAccessSite(
                actor,
                { tenantId: s.tenantId, siteId: s.id, clientId: s.clientId },
                "read",
              ),
          );

          const siteDetails = await Promise.all(
            visibleSites.map(async (s) => {
              const [client, sitePolicyRow] = await Promise.all([
                adapter.findOne<OAuthClientRow>({
                  model: "oauthClient",
                  where: [{ field: "clientId", value: s.clientId }],
                }),
                adapter.findOne<SitePolicyRow>({
                  model: "cidSitePolicy",
                  where: [{ field: "siteId", value: s.id }],
                }),
              ]);
              const eff = resolveEffectivePolicy({
                platform: platformPolicy,
                tenant: mapTenantPolicyRow(tenantPolicyRow),
                site: mapSitePolicyRow(sitePolicyRow),
              });
              return formatSiteSummary(s, tenant, client, eff);
            }),
          );

          const tenantPolicy = mapTenantPolicyRow(tenantPolicyRow);
          const effectivePolicy = resolveEffectivePolicy({
            platform: platformPolicy,
            tenant: tenantPolicy,
          });

          return jsonResponse({
            tenant: {
              id: tenant.id,
              name: tenant.name,
              slug: tenant.slug,
              status: tenant.status,
              createdAt: toIsoString(tenant.createdAt),
              updatedAt: toIsoString(tenant.updatedAt),
            },
            policy: tenantPolicy,
            effectivePolicy,
            sites: siteDetails,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateTenant: createAuthEndpoint(
      "/platform/tenants/:tenantId",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const body = await readJsonBody(ctx);
          const statusChangeRequested = typeof body.status === "string";

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: statusChangeRequested ? "tenant.status.update" : "tenant.update",
            targetType: "tenant",
            targetId: tenantId,
            tenantId,
            requireStepUp: statusChangeRequested,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          let nextName = tenant.name;
          if (body.name !== undefined) {
            if (typeof body.name !== "string") {
              throw new AppError("invalid_request", "租户名称必须为字符串");
            }
            const trimmedName = body.name.trim();
            if (trimmedName.length < 2 || trimmedName.length > 80) {
              throw new AppError("invalid_request", "租户名称长度需在 2~80 个字符之间");
            }
            nextName = trimmedName;
          }
          const nextStatus =
            typeof body.status === "string" ? body.status.trim() : tenant.status;
          if (!["active", "suspended", "deleted"].includes(nextStatus)) {
            throw new AppError("invalid_request", "租户状态仅允许 active / suspended / deleted");
          }

          const now = new Date();
          await adapter.update({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
            update: { name: nextName, status: nextStatus, updatedAt: now },
          });

          // FR-B22 租户状态机联动：停用/删除时同步禁用 OAuth Client、撤销已发 token 并写入 outbox
          if (nextStatus !== tenant.status) {
            const tenantSites = await adapter.findMany<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 200,
            });

            for (const s of tenantSites) {
              if (nextStatus === "suspended" || nextStatus === "deleted") {
                await adapter.update({
                  model: "cidTenantSite",
                  where: [{ field: "id", value: s.id }],
                  update: {
                    status: "disabled",
                    ...(nextStatus === "deleted" ? { deletedAt: now } : {}),
                    updatedAt: now,
                  },
                });
                await adapter.update({
                  model: "oauthClient",
                  where: [{ field: "clientId", value: s.clientId }],
                  update: { disabled: true, updatedAt: now },
                });
                await adapter.updateMany({
                  model: "oauthAccessToken",
                  where: [{ field: "clientId", value: s.clientId }],
                  update: { revoked: now },
                });
                await adapter.create({
                  model: "cidEventOutbox",
                  data: {
                    eventType: nextStatus === "deleted" ? "tenant_deleted" : "tenant_suspended",
                    clientId: s.clientId,
                    payloadJson: JSON.stringify({ tenantId, siteId: s.id, status: nextStatus }),
                    attempts: 0,
                    nextAttemptAt: now,
                    status: "pending",
                    createdAt: now,
                  },
                });
              } else if (nextStatus === "active" && !s.deletedAt) {
                await adapter.update({
                  model: "cidTenantSite",
                  where: [{ field: "id", value: s.id }],
                  update: { status: "active", updatedAt: now },
                });
                await adapter.update({
                  model: "oauthClient",
                  where: [{ field: "clientId", value: s.clientId }],
                  update: { disabled: false, updatedAt: now },
                });
              }
            }
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: statusChangeRequested ? "tenant.status.update" : "tenant.update",
            tenantId,
            targetType: "tenant",
            targetId: tenantId,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: { previousStatus: tenant.status, status: nextStatus, name: nextName },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            tenant: {
              id: tenantId,
              name: nextName,
              slug: tenant.slug,
              status: nextStatus,
              createdAt: toIsoString(tenant.createdAt),
              updatedAt: now.toISOString(),
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getTenantPolicy: createAuthEndpoint(
      "/platform/tenants/:tenantId/policy",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const { actor } = await requireSessionAndActor(ctx);
          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该租户策略");
          }
          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const [platformPolicy, row] = await Promise.all([
            loadPlatformPolicy(adapter),
            adapter.findOne<TenantPolicyRow>({
              model: "cidTenantPolicy",
              where: [{ field: "tenantId", value: tenantId }],
            }),
          ]);
          const tenantPolicy = mapTenantPolicyRow(row);
          return jsonResponse({
            tenantId,
            policy: tenantPolicy,
            effectivePolicy: resolveEffectivePolicy({
              platform: platformPolicy,
              tenant: tenantPolicy,
            }),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateTenantPolicy: createAuthEndpoint(
      "/platform/tenants/:tenantId/policy",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.policy.update",
            targetType: "tenant_policy",
            targetId: tenantId,
            tenantId,
            checkRole: (a) => canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const platformPolicy = await loadPlatformPolicy(adapter);
          const existing = await adapter.findOne<TenantPolicyRow>({
            model: "cidTenantPolicy",
            where: [{ field: "tenantId", value: tenantId }],
          });

          let loginMethodsJson = existing?.loginMethodsJson ?? null;
          if (Array.isArray(body.loginMethods) && body.loginMethods.includes("anonymous")) {
            throw new AppError("anonymous_platform_only", "匿名登录（anonymous）仅允许平台级开启，禁止在租户策略中开启");
          }
          if (body.anonymousEnabled === true) {
            throw new AppError("anonymous_platform_only", "匿名登录（anonymous）仅允许平台级开启，禁止在租户策略中开启");
          }
          if (body.loginMethods === null) {
            loginMethodsJson = null;
          } else if (body.loginMethods !== undefined) {
            const methods = normalizeLoginMethods(body.loginMethods);
            assertValidLoginMethods(methods, platformPolicy.loginMethods);
            loginMethodsJson = JSON.stringify(methods);
          }

          const requireRealEmail =
            typeof body.requireRealEmail === "boolean"
              ? body.requireRealEmail
              : Boolean(existing?.requireRealEmail ?? platformPolicy.requireRealEmail);

          let sessionTtl = existing?.sessionTtl ?? null;
          if (body.sessionTtl === null) {
            sessionTtl = null;
          } else if (body.sessionTtl !== undefined) {
            if (
              typeof body.sessionTtl !== "number" ||
              !Number.isFinite(body.sessionTtl) ||
              body.sessionTtl < 60 ||
              body.sessionTtl > 86400
            ) {
              throw new AppError("invalid_request", "sessionTtl 必须在 60~86400 秒之间");
            }
            sessionTtl = Math.floor(body.sessionTtl);
          }

          let claimPolicyJson = existing?.claimPolicyJson ?? null;
          if (body.claimPolicy === null) {
            claimPolicyJson = null;
          } else if (body.claimPolicy !== undefined) {
            if (typeof body.claimPolicy !== "object" || Array.isArray(body.claimPolicy)) {
              throw new AppError("invalid_request", "claimPolicy 必须为对象");
            }
            claimPolicyJson = JSON.stringify(body.claimPolicy);
          }

          let silentSso = existing?.silentSso ?? platformPolicy.silentSso;
          if (body.silentSso !== undefined) {
            if (!isSilentSso(body.silentSso)) {
              throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask");
            }
            silentSso = body.silentSso;
          }

          let subScope = existing?.subScope ?? platformPolicy.subScope;
          if (body.subScope !== undefined) {
            if (!isSubScope(body.subScope)) {
              throw new AppError("invalid_request", "subScope 仅允许 tenant / site");
            }
            subScope = body.subScope;
          }

          const now = new Date();
          const updateData = {
            loginMethodsJson,
            requireRealEmail,
            sessionTtl,
            claimPolicyJson,
            silentSso,
            subScope,
            updatedBy: actor.userId,
            updatedAt: now,
          };
          if (existing) {
            await adapter.update({
              model: "cidTenantPolicy",
              where: [{ field: "tenantId", value: tenantId }],
              update: updateData,
            });
          } else {
            await adapter.create({
              model: "cidTenantPolicy",
              data: { tenantId, ...updateData },
            });
          }

          const saved = await adapter.findOne<TenantPolicyRow>({
            model: "cidTenantPolicy",
            where: [{ field: "tenantId", value: tenantId }],
          });
          const effectivePolicy = resolveEffectivePolicy({
            platform: platformPolicy,
            tenant: mapTenantPolicyRow(saved),
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.policy.update",
            tenantId,
            targetType: "tenant_policy",
            targetId: tenantId,
            result: "success",
            snapshot: {
              loginMethods: loginMethodsJson ? JSON.parse(loginMethodsJson) : null,
              requireRealEmail,
              sessionTtl,
              silentSso,
              subScope,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            tenantId,
            policy: mapTenantPolicyRow(saved),
            effectivePolicy,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 6. 站点（OIDC Client）CRUD、四字段直写与三层策略（FR-B19/B20/B23/B25/B50/C13）
    // =========================================================================
    listSites: createAuthEndpoint(
      "/platform/sites",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看站点列表");
          }

          const adapter = getAdapter(ctx);
          const filterTenantId = readQueryParam(ctx, "tenantId")?.trim() || null;
          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();

          const [tenants, sites, clients, tenantPolicies, sitePolicies, platformPolicy] =
            await Promise.all([
              adapter.findMany<TenantRow>({ model: "cidTenant", limit: 500 }),
              adapter.findMany<SiteRow>({
                model: "cidTenantSite",
                ...(filterTenantId ? { where: [{ field: "tenantId", value: filterTenantId }] } : {}),
                limit: 500,
                sortBy: { field: "createdAt", direction: "desc" },
              }),
              adapter.findMany<OAuthClientRow>({ model: "oauthClient", limit: 500 }),
              adapter.findMany<TenantPolicyRow>({ model: "cidTenantPolicy", limit: 500 }),
              adapter.findMany<SitePolicyRow>({ model: "cidSitePolicy", limit: 500 }),
              loadPlatformPolicy(adapter),
            ]);

          const tenantMap = new Map(tenants.map((t) => [t.id, t]));
          const clientMap = new Map(clients.map((c) => [c.clientId, c]));
          const tPolicyMap = new Map(tenantPolicies.map((p) => [p.tenantId, p]));
          const sPolicyMap = new Map(sitePolicies.map((p) => [p.siteId, p]));

          const results = [];
          for (const site of sites) {
            if (site.deletedAt) continue;
            if (
              !canAccessSite(
                actor,
                { tenantId: site.tenantId, siteId: site.id, clientId: site.clientId },
                "read",
              )
            ) {
              continue;
            }
            const tenant = tenantMap.get(site.tenantId);
            if (!tenant) continue;
            if (
              q &&
              !site.displayName.toLowerCase().includes(q) &&
              !site.clientId.toLowerCase().includes(q) &&
              !tenant.name.toLowerCase().includes(q)
            ) {
              continue;
            }
            const eff = resolveEffectivePolicy({
              platform: platformPolicy,
              tenant: mapTenantPolicyRow(tPolicyMap.get(site.tenantId) ?? null),
              site: mapSitePolicyRow(sPolicyMap.get(site.id) ?? null),
            });
            results.push(formatSiteSummary(site, tenant, clientMap.get(site.clientId) ?? null, eff));
          }

          return jsonResponse({ sites: results });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    createSite: createAuthEndpoint(
      "/platform/sites",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
          if (!tenantId) {
            throw new AppError("invalid_request", "缺少 tenantId");
          }

          const { authCtx, actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.create",
            targetType: "site",
            tenantId,
            checkRole: (a) => canAccessTenant(a, tenantId, "manage"),
          });

          // FR-B19：严格禁止注册 public client
          if (
            body.public === true ||
            body.clientType === "public" ||
            body.tokenEndpointAuthMethod === "none"
          ) {
            throw new AppError("invalid_request", "禁止注册 public client，所有站点必须为 confidential client");
          }

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "目标租户不存在");
          if (tenant.status !== "active") {
            throw new AppError("forbidden", "已停用或删除的租户不能创建新站点");
          }

          const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
          if (displayName.length < 2 || displayName.length > 80) {
            throw new AppError("invalid_request", "站点名称长度需在 2~80 个字符之间");
          }

          // FR-B23：默认 pairwise；仅 Super Admin 可显式配置 global
          let subStrategy: "pairwise" | "global" = "pairwise";
          if (body.subStrategy !== undefined) {
            if (body.subStrategy !== "pairwise" && body.subStrategy !== "global") {
              throw new AppError("invalid_request", "subStrategy 仅允许 pairwise / global");
            }
            if (body.subStrategy === "global" && actor.platformRole !== "super_admin") {
              throw new AppError("forbidden", "仅 Super Admin 允许将站点设为 global sub 策略");
            }
            subStrategy = body.subStrategy;
          }

          // FR-B14 / FR-B20 / FR-B23：redirect URI 严格校验
          const { uris: redirectUris, hosts } = validateRedirectUris(body.redirectUris, {
            allowHttpLocalhost,
            requireSameHost: subStrategy === "pairwise",
            fieldLabel: "redirectUris",
          });
          const { uris: postLogoutRedirectUris } = validateRedirectUris(
            body.postLogoutRedirectUris ?? [],
            {
              allowHttpLocalhost,
              requireSameHost: false,
              allowEmpty: true,
              fieldLabel: "postLogoutRedirectUris",
            },
          );
          const backchannelLogoutUri = validateOptionalHttpsUrl(body.backchannelLogoutUri, {
            allowHttpLocalhost,
            fieldLabel: "backchannelLogoutUri",
          });
          const logoUrl = validateOptionalHttpsUrl(body.logoUrl, {
            allowHttpLocalhost,
            fieldLabel: "logoUrl",
          });

          const platformPolicy = await loadPlatformPolicy(adapter);
          const tenantPolicyRow = await adapter.findOne<TenantPolicyRow>({
            model: "cidTenantPolicy",
            where: [{ field: "tenantId", value: tenantId }],
          });

          let siteLoginMethods: LoginMethod[] | null = null;
          if (body.loginMethods !== undefined && body.loginMethods !== null) {
            const parsed = normalizeLoginMethods(body.loginMethods);
            assertValidLoginMethods(parsed, platformPolicy.loginMethods);
            siteLoginMethods = parsed;
          }

          let siteSilentSso: SilentSso | null = null;
          if (body.silentSso !== undefined && body.silentSso !== null && body.silentSso !== "") {
            if (!isSilentSso(body.silentSso)) {
              throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask");
            }
            siteSilentSso = body.silentSso;
          }

          let siteSubScope: SubScope | null = null;
          if (body.subScope !== undefined && body.subScope !== null && body.subScope !== "") {
            if (!isSubScope(body.subScope)) {
              throw new AppError("invalid_request", "subScope 仅允许 tenant / site");
            }
            siteSubScope = body.subScope;
          }

          const tokenEndpointAuthMethod =
            body.tokenEndpointAuthMethod === "client_secret_post"
              ? "client_secret_post"
              : "client_secret_basic";

          const allowedEmailDomains = Array.isArray(body.allowedEmailDomains)
            ? body.allowedEmailDomains
                .filter((d): d is string => typeof d === "string" && d.trim().length > 0)
                .map((d) => d.trim().toLowerCase())
            : [];

          const introspectionMode = body.introspectionMode === "enabled" ? "enabled" : "off";
          const verified =
            actor.platformRole === "super_admin" ? Boolean(body.verified ?? true) : false;
          const skipConsent = body.skipConsent === false ? false : true;
          const requireRealEmail =
            typeof body.requireRealEmail === "boolean" ? body.requireRealEmail : undefined;
          const sessionTtl =
            typeof body.sessionTtl === "number" &&
            Number.isFinite(body.sessionTtl) &&
            body.sessionTtl >= 60 &&
            body.sessionTtl <= 86400
              ? Math.floor(body.sessionTtl)
              : undefined;

          // 单一服务函数生成凭据并直写四字段（FR-B19 / FR-B20 / FR-B25）
          const clientId =
            typeof body.clientId === "string" && /^[a-zA-Z0-9._-]{4,64}$/.test(body.clientId.trim())
              ? body.clientId.trim()
              : generateRandomId("client", 12);
          const dupClient = await adapter.findOne<{ id: string }>({
            model: "oauthClient",
            where: [{ field: "clientId", value: clientId }],
          });
          if (dupClient) {
            throw new AppError("conflict", `clientId "${clientId}" 已存在`);
          }

          const plainClientSecret = generateHighEntropySecret("cs", 32);
          const hashedClientSecret = await sha256Base64Url(plainClientSecret);
          const now = new Date();

          // 1. 写入 oauthClient（严格直写四字段：subjectType, enableEndSession=true, skipConsent, requirePKCE=true）
          await adapter.create({
            model: "oauthClient",
            data: {
              clientId,
              clientSecret: hashedClientSecret,
              disabled: false,
              skipConsent,
              enableEndSession: true,
              subjectType: subStrategy,
              scopes: ["openid", "profile", "email"],
              userId: authCtx.user.id,
              name: displayName,
              uri: typeof body.domain === "string" && body.domain.trim() ? body.domain.trim() : null,
              icon: logoUrl,
              redirectUris,
              postLogoutRedirectUris,
              backchannelLogoutUri,
              backchannelLogoutSessionRequired: Boolean(body.backchannelLogoutSessionRequired),
              tokenEndpointAuthMethod,
              applicationType: redirectUris.some((u) => u.startsWith("http://")) ? "native" : "web",
              grantTypes: ["authorization_code"],
              responseTypes: ["code"],
              requirePKCE: true,
              createdAt: now,
              updatedAt: now,
            },
          });

          // 2. 同步写入 cidTenantSite
          const domain =
            typeof body.domain === "string" && body.domain.trim()
              ? body.domain.trim()
              : hosts[0] ?? null;
          const contactEmail =
            typeof body.contactEmail === "string" && body.contactEmail.trim()
              ? body.contactEmail.trim()
              : null;

          const createdSiteRow = await adapter.create<{ id: string }>({
            model: "cidTenantSite",
            data: {
              tenantId,
              clientId,
              displayName,
              status: "active",
              subStrategy,
              allowlistedRedirectHosts: JSON.stringify(hosts),
              domain,
              logoUrl,
              contactEmail,
              verified,
              requireRealEmail: Boolean(requireRealEmail ?? false),
              allowedEmailDomainsJson:
                allowedEmailDomains.length > 0 ? JSON.stringify(allowedEmailDomains) : null,
              introspectionMode,
              secretOverlapExpiresAt: null,
              deletedAt: null,
              createdAt: now,
              updatedAt: now,
            },
          });
          const siteId = createdSiteRow.id;

          // 3. 同步写入 cidSitePolicy
          await adapter.create({
            model: "cidSitePolicy",
            data: {
              siteId,
              loginMethodsJson: siteLoginMethods ? JSON.stringify(siteLoginMethods) : null,
              redirectUris: JSON.stringify(redirectUris),
              brandingJson: logoUrl ? JSON.stringify({ logoUrl, displayName }) : null,
              requireRealEmail: requireRealEmail ?? null,
              sessionTtl: sessionTtl ?? null,
              claimPolicyJson:
                body.claimPolicy && typeof body.claimPolicy === "object"
                  ? JSON.stringify(body.claimPolicy)
                  : null,
              silentSso: siteSilentSso,
              subScope: siteSubScope,
              updatedBy: actor.userId,
              updatedAt: now,
            },
          });

          const effectivePolicy = resolveEffectivePolicy({
            platform: platformPolicy,
            tenant: mapTenantPolicyRow(tenantPolicyRow),
            site: {
              loginMethods: siteLoginMethods ?? undefined,
              requireRealEmail,
              sessionTtl,
              silentSso: siteSilentSso ?? undefined,
              subScope: siteSubScope ?? undefined,
            },
          });

          // 4. 同步写入 cidLoginMethod
          await syncLoginMethodTable(adapter, clientId, effectivePolicy.loginMethods, actor.userId);

          // 5. 全量审计（严禁含明文 clientSecret）
          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.create",
            tenantId,
            siteId,
            targetType: "site",
            targetId: siteId,
            result: "success",
            snapshot: {
              clientId,
              displayName,
              subStrategy,
              redirectUris,
              verified,
              contactEmail,
              effectivePolicy,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          const bundle = await loadSiteBundle(adapter, siteId);

          return jsonResponse(
            {
              site: formatSiteSummary(
                bundle.site,
                bundle.tenant,
                bundle.client,
                bundle.effectivePolicy,
              ),
              // FR-B19：明文 clientSecret 仅此一次返回，不落日志、不再返回
              credentials: {
                clientId,
                clientSecret: plainClientSecret,
                shownOnce: true,
              },
            },
            201,
            true,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getSiteDetail: createAuthEndpoint(
      "/platform/sites/:siteId",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const { actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          if (
            !canAccessSite(
              actor,
              {
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                clientId: bundle.site.clientId,
              },
              "read",
            )
          ) {
            throw new AppError("forbidden", "无权查看该站点详情");
          }

          const claimDefs = await adapter.findMany<{
            id: string;
            clientId: string;
            claimName: string;
            valueType: string;
            maxLength: number;
            tenantWritable: boolean | number;
            createdAt: Date | string;
          }>({
            model: "cidClaimDefinition",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            limit: 100,
          });

          return jsonResponse({
            site: formatSiteSummary(
              bundle.site,
              bundle.tenant,
              bundle.client,
              bundle.effectivePolicy,
            ),
            sitePolicy: mapSitePolicyRow(bundle.sitePolicyRow),
            tenantPolicy: mapTenantPolicyRow(bundle.tenantPolicyRow),
            platformPolicy: bundle.platformPolicy,
            claimDefinitions: claimDefs.map((d) => ({
              id: d.id,
              clientId: d.clientId,
              claimName: d.claimName,
              valueType: d.valueType,
              maxLength: d.maxLength,
              tenantWritable: Boolean(d.tenantWritable),
              createdAt: toIsoString(d.createdAt),
            })),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateSite: createAuthEndpoint(
      "/platform/sites/:siteId",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          const isLifecycleChange =
            typeof body.status === "string" && body.status !== bundle.site.status;
          const isSensitiveSubStrategyChange =
            typeof body.subStrategy === "string" && body.subStrategy !== bundle.site.subStrategy;

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: isLifecycleChange ? "site.status.update" : "site.update",
            targetType: "site",
            targetId: bundle.site.id,
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            requireStepUp: isLifecycleChange || isSensitiveSubStrategyChange,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => {
              if (isSensitiveSubStrategyChange) return a.platformRole === "super_admin";
              if (isLifecycleChange) {
                return (
                  a.platformRole === "super_admin" ||
                  canAccessTenant(a, bundle.site.tenantId, "manage")
                );
              }
              return canAccessSite(
                a,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "write",
              );
            },
          });

          const nextSubStrategy =
            body.subStrategy === "pairwise" || body.subStrategy === "global"
              ? body.subStrategy
              : (bundle.site.subStrategy as "pairwise" | "global");

          const currentRedirectUris = safeParseJsonArray(bundle.client.redirectUris);
          const nextRedirectsResult =
            body.redirectUris !== undefined
              ? validateRedirectUris(body.redirectUris, {
                  allowHttpLocalhost,
                  requireSameHost: nextSubStrategy === "pairwise",
                  fieldLabel: "redirectUris",
                })
              : {
                  uris: currentRedirectUris,
                  hosts: safeParseJsonArray(bundle.site.allowlistedRedirectHosts),
                };

          const nextPostLogoutUris =
            body.postLogoutRedirectUris !== undefined
              ? validateRedirectUris(body.postLogoutRedirectUris, {
                  allowHttpLocalhost,
                  requireSameHost: false,
                  allowEmpty: true,
                  fieldLabel: "postLogoutRedirectUris",
                }).uris
              : safeParseJsonArray(bundle.client.postLogoutRedirectUris);

          const nextBackchannelUri =
            body.backchannelLogoutUri !== undefined
              ? validateOptionalHttpsUrl(body.backchannelLogoutUri, {
                  allowHttpLocalhost,
                  fieldLabel: "backchannelLogoutUri",
                })
              : (bundle.client.backchannelLogoutUri ?? null);

          const nextLogoUrl =
            body.logoUrl !== undefined
              ? validateOptionalHttpsUrl(body.logoUrl, {
                  allowHttpLocalhost,
                  fieldLabel: "logoUrl",
                })
              : (bundle.site.logoUrl ?? null);

          let nextDisplayName = bundle.site.displayName;
          if (body.displayName !== undefined) {
            if (typeof body.displayName !== "string") {
              throw new AppError("invalid_request", "站点名称必须为字符串");
            }
            const trimmedDisplayName = body.displayName.trim();
            if (trimmedDisplayName.length < 2 || trimmedDisplayName.length > 80) {
              throw new AppError("invalid_request", "站点名称长度需在 2~80 个字符之间");
            }
            nextDisplayName = trimmedDisplayName;
          }
          let nextStatus = bundle.site.status;
          if (body.status !== undefined) {
            if (body.status !== "active" && body.status !== "disabled") {
              throw new AppError("invalid_request", "站点状态仅允许 active / disabled");
            }
            if (body.status === "active" && bundle.tenant.status !== "active") {
              throw new AppError("conflict", "所属租户未处于 active 状态，不能恢复站点");
            }
            nextStatus = body.status;
          }
          const nextDomain =
            body.domain !== undefined
              ? typeof body.domain === "string" && body.domain.trim()
                ? body.domain.trim()
                : null
              : (bundle.site.domain ?? null);
          const nextContactEmail =
            body.contactEmail !== undefined
              ? typeof body.contactEmail === "string" && body.contactEmail.trim()
                ? body.contactEmail.trim()
                : null
              : (bundle.site.contactEmail ?? null);
          const nextVerified =
            body.verified !== undefined && actor.platformRole === "super_admin"
              ? Boolean(body.verified)
              : Boolean(bundle.site.verified);
          const nextRequireRealEmail =
            typeof body.requireRealEmail === "boolean"
              ? body.requireRealEmail
              : Boolean(bundle.site.requireRealEmail);
          const nextAllowedEmailDomains =
            body.allowedEmailDomains !== undefined
              ? Array.isArray(body.allowedEmailDomains)
                ? body.allowedEmailDomains
                    .filter((d): d is string => typeof d === "string" && d.trim().length > 0)
                    .map((d) => d.trim().toLowerCase())
                : []
              : safeParseJsonArray(bundle.site.allowedEmailDomainsJson);
          const nextIntrospectionMode =
            body.introspectionMode === "enabled" || body.introspectionMode === "off"
              ? body.introspectionMode
              : (bundle.site.introspectionMode ?? "off");

          const now = new Date();
          await adapter.update({
            model: "cidTenantSite",
            where: [{ field: "id", value: bundle.site.id }],
            update: {
              displayName: nextDisplayName,
              status: nextStatus,
              subStrategy: nextSubStrategy,
              allowlistedRedirectHosts: JSON.stringify(nextRedirectsResult.hosts),
              domain: nextDomain,
              logoUrl: nextLogoUrl,
              contactEmail: nextContactEmail,
              verified: nextVerified,
              requireRealEmail: nextRequireRealEmail,
              allowedEmailDomainsJson:
                nextAllowedEmailDomains.length > 0 ? JSON.stringify(nextAllowedEmailDomains) : null,
              introspectionMode: nextIntrospectionMode,
              updatedAt: now,
            },
          });

          await adapter.update({
            model: "oauthClient",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            update: {
              name: nextDisplayName,
              disabled: nextStatus !== "active",
              subjectType: nextSubStrategy,
              enableEndSession: true,
              requirePKCE: true,
              redirectUris: nextRedirectsResult.uris,
              postLogoutRedirectUris: nextPostLogoutUris,
              backchannelLogoutUri: nextBackchannelUri,
              backchannelLogoutSessionRequired:
                body.backchannelLogoutSessionRequired !== undefined
                  ? Boolean(body.backchannelLogoutSessionRequired)
                  : Boolean(bundle.client.backchannelLogoutSessionRequired),
              icon: nextLogoUrl,
              uri: nextDomain,
              updatedAt: now,
            },
          });

          if (nextStatus === "disabled" && bundle.site.status !== "disabled") {
            await adapter.updateMany({
              model: "oauthAccessToken",
              where: [{ field: "clientId", value: bundle.site.clientId }],
              update: { revoked: now },
            });
            await adapter.create({
              model: "cidEventOutbox",
              data: {
                eventType: "site_disabled",
                clientId: bundle.site.clientId,
                payloadJson: JSON.stringify({
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  status: nextStatus,
                }),
                attempts: 0,
                nextAttemptAt: now,
                status: "pending",
                createdAt: now,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: isLifecycleChange ? "site.status.update" : "site.update",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "site",
            targetId: bundle.site.id,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              displayName: nextDisplayName,
              status: nextStatus,
              subStrategy: nextSubStrategy,
              redirectUris: nextRedirectsResult.uris,
              verified: nextVerified,
              contactEmail: nextContactEmail,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          const refreshed = await loadSiteBundle(adapter, bundle.site.id);
          return jsonResponse({
            site: formatSiteSummary(
              refreshed.site,
              refreshed.tenant,
              refreshed.client,
              refreshed.effectivePolicy,
            ),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getSitePolicy: createAuthEndpoint(
      "/platform/sites/:siteId/policy",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const { actor } = await requireSessionAndActor(ctx);
          const bundle = await loadSiteBundle(getAdapter(ctx), siteId);
          if (
            !canAccessSite(
              actor,
              {
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                clientId: bundle.site.clientId,
              },
              "read",
            )
          ) {
            throw new AppError("forbidden", "无权查看该站点策略");
          }

          return jsonResponse({
            siteId: bundle.site.id,
            platformPolicy: bundle.platformPolicy,
            tenantPolicy: mapTenantPolicyRow(bundle.tenantPolicyRow),
            sitePolicy: mapSitePolicyRow(bundle.sitePolicyRow),
            effectivePolicy: bundle.effectivePolicy,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateSitePolicy: createAuthEndpoint(
      "/platform/sites/:siteId/policy",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.policy.update",
            targetType: "site_policy",
            targetId: bundle.site.id,
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            checkRole: (a) =>
              canAccessSite(
                a,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "write",
              ),
          });

          const existing = bundle.sitePolicyRow;
          let loginMethodsJson = existing?.loginMethodsJson ?? null;
          if (Array.isArray(body.loginMethods) && body.loginMethods.includes("anonymous")) {
            throw new AppError("anonymous_platform_only", "匿名登录（anonymous）仅允许平台级开启，禁止在站点策略中开启");
          }
          if (body.anonymousEnabled === true) {
            throw new AppError("anonymous_platform_only", "匿名登录（anonymous）仅允许平台级开启，禁止在站点策略中开启");
          }
          if (body.loginMethods === null) {
            loginMethodsJson = null;
          } else if (body.loginMethods !== undefined) {
            const methods = normalizeLoginMethods(body.loginMethods);
            assertValidLoginMethods(methods, bundle.platformPolicy.loginMethods);
            loginMethodsJson = JSON.stringify(methods);
          }

          let requireRealEmail: boolean | null =
            existing?.requireRealEmail === null || existing?.requireRealEmail === undefined
              ? null
              : Boolean(existing.requireRealEmail);
          if (body.requireRealEmail === null) {
            requireRealEmail = null;
          } else if (typeof body.requireRealEmail === "boolean") {
            requireRealEmail = body.requireRealEmail;
          }

          let sessionTtl: number | null =
            typeof existing?.sessionTtl === "number" ? existing.sessionTtl : null;
          if (body.sessionTtl === null) {
            sessionTtl = null;
          } else if (body.sessionTtl !== undefined) {
            if (
              typeof body.sessionTtl !== "number" ||
              !Number.isFinite(body.sessionTtl) ||
              body.sessionTtl < 60 ||
              body.sessionTtl > 86400
            ) {
              throw new AppError("invalid_request", "sessionTtl 必须在 60~86400 秒之间");
            }
            sessionTtl = Math.floor(body.sessionTtl);
          }

          let claimPolicyJson = existing?.claimPolicyJson ?? null;
          if (body.claimPolicy === null) {
            claimPolicyJson = null;
          } else if (body.claimPolicy !== undefined) {
            if (typeof body.claimPolicy !== "object" || Array.isArray(body.claimPolicy)) {
              throw new AppError("invalid_request", "claimPolicy 必须为对象");
            }
            claimPolicyJson = JSON.stringify(body.claimPolicy);
          }

          let silentSso: string | null = existing?.silentSso ?? null;
          if (body.silentSso === null || body.silentSso === "") {
            silentSso = null;
          } else if (body.silentSso !== undefined) {
            if (!isSilentSso(body.silentSso)) {
              throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask 或 null（继承租户）");
            }
            silentSso = body.silentSso;
          }

          let subScope: string | null = existing?.subScope ?? null;
          if (body.subScope === null || body.subScope === "") {
            subScope = null;
          } else if (body.subScope !== undefined) {
            if (!isSubScope(body.subScope)) {
              throw new AppError("invalid_request", "subScope 仅允许 tenant / site 或 null（继承租户）");
            }
            subScope = body.subScope;
          }

          const now = new Date();
          const updatePayload = {
            loginMethodsJson,
            requireRealEmail,
            sessionTtl,
            claimPolicyJson,
            silentSso,
            subScope,
            updatedBy: actor.userId,
            updatedAt: now,
          };
          if (existing) {
            await adapter.update({
              model: "cidSitePolicy",
              where: [{ field: "siteId", value: bundle.site.id }],
              update: updatePayload,
            });
          } else {
            await adapter.create({
              model: "cidSitePolicy",
              data: { siteId: bundle.site.id, ...updatePayload },
            });
          }

          const refreshed = await loadSiteBundle(adapter, bundle.site.id);
          await syncLoginMethodTable(
            adapter,
            bundle.site.clientId,
            refreshed.effectivePolicy.loginMethods,
            actor.userId,
          );

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.policy.update",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "site_policy",
            targetId: bundle.site.id,
            result: "success",
            snapshot: {
              sitePolicy: mapSitePolicyRow(refreshed.sitePolicyRow),
              effectivePolicy: refreshed.effectivePolicy,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            siteId: bundle.site.id,
            sitePolicy: mapSitePolicyRow(refreshed.sitePolicyRow),
            effectivePolicy: refreshed.effectivePolicy,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 7. client_secret 非破坏性重叠窗口轮换（POST /platform/sites/:siteId/rotate-secret，FR-B21）
    // =========================================================================
    rotateSiteSecret: createAuthEndpoint(
      "/platform/sites/:siteId/rotate-secret",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.secret.rotate",
            targetType: "oauth_client",
            targetId: bundle.site.clientId,
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) =>
              canAccessSite(
                a,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "rotate_secret",
              ),
          });

          // 支持 overlapHours（默认 24h）与 overlapSeconds（方便精准控制短窗口测试）
          let overlapMs = defaultOverlapHours * 3600_000;
          if (typeof body.overlapSeconds === "number" && Number.isFinite(body.overlapSeconds)) {
            if (body.overlapSeconds < 0 || body.overlapSeconds > 168 * 3600) {
              throw new AppError("invalid_request", "overlapSeconds 必须在 0~604800 秒之间");
            }
            overlapMs = Math.floor(body.overlapSeconds * 1000);
          } else if (typeof body.overlapHours === "number" && Number.isFinite(body.overlapHours)) {
            if (body.overlapHours < 0 || body.overlapHours > 168) {
              throw new AppError("invalid_request", "overlapHours 必须在 0~168 小时之间");
            }
            overlapMs = Math.floor(body.overlapHours * 3600_000);
          }

          const newPlainSecret = generateHighEntropySecret("cs", 32);
          const newHash = await sha256Base64Url(newPlainSecret);
          const now = new Date();

          let storedValue = newHash;
          let overlapExpiresAt: Date | null = null;
          if (overlapMs > 0 && bundle.client.clientSecret) {
            const oldPrimaryHash = extractPrimarySecretHash(bundle.client.clientSecret);
            overlapExpiresAt = new Date(now.getTime() + overlapMs);
            storedValue = encodeDualSecret(newHash, oldPrimaryHash, overlapExpiresAt.getTime());
          }

          await adapter.update({
            model: "oauthClient",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            update: { clientSecret: storedValue, updatedAt: now },
          });
          await adapter.update({
            model: "cidTenantSite",
            where: [{ field: "id", value: bundle.site.id }],
            update: { secretOverlapExpiresAt: overlapExpiresAt, updatedAt: now },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.secret.rotate",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "oauth_client",
            targetId: bundle.site.clientId,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              clientId: bundle.site.clientId,
              overlapMs,
              overlapExpiresAt: overlapExpiresAt?.toISOString() ?? null,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              clientId: bundle.site.clientId,
              clientSecret: newPlainSecret,
              shownOnce: true,
              overlapExpiresAt: overlapExpiresAt?.toISOString() ?? null,
            },
            200,
            true,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 8. 6 步接入向导预演 Ticket 落 D1 与配置一致性守卫（FR-C11）
    // =========================================================================
    createPreviewTicket: createAuthEndpoint(
      "/platform/sites/:siteId/preview-tickets",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.preview_ticket.create",
            targetType: "preview_ticket",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            checkRole: (a) =>
              canAccessSite(
                a,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "write",
              ),
          });

          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
          const requestedRedirectUri =
            typeof body.redirectUri === "string" && body.redirectUri.trim()
              ? body.redirectUri.trim()
              : redirectUris[0] ?? "";
          if (!redirectUris.includes(requestedRedirectUri)) {
            throw new AppError("invalid_redirect_uri", "预演 redirectUri 必须在站点已登记的 redirectUris 列表中");
          }

          const issuer = getBaseUrl(ctx, options);
          const normalized = normalizePreviewConfig({
            issuer,
            clientId: bundle.site.clientId,
            redirectUri: requestedRedirectUri,
          });

          const now = new Date();
          const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

          const createdTicket = await adapter.create<{ id: string }>({
            model: "cidPreviewTicket",
            data: {
              tenantId: bundle.site.tenantId,
              siteId: bundle.site.id,
              clientId: normalized.clientId,
              issuer: normalized.issuer,
              redirectUri: normalized.redirectUri,
              requestedBy: actor.userId,
              status: "pending",
              verifiedAt: null,
              expiresAt,
              createdAt: now,
            },
          });
          const ticketId = createdTicket.id;

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.preview_ticket.create",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "preview_ticket",
            targetId: ticketId,
            result: "success",
            snapshot: normalized,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              ticket: {
                id: ticketId,
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                issuer: normalized.issuer,
                clientId: normalized.clientId,
                redirectUri: normalized.redirectUri,
                requestedBy: actor.userId,
                status: "pending",
                expiresAt: expiresAt.toISOString(),
                createdAt: now.toISOString(),
              },
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    verifyPreviewTicket: createAuthEndpoint(
      "/platform/sites/:siteId/preview-tickets/:ticketId/verify",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const ticketId = readParam(ctx, "ticketId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.preview_ticket.verify",
            targetType: "preview_ticket",
            targetId: ticketId,
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            checkRole: (a) =>
              canAccessSite(
                a,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "write",
              ),
          });

          const row = await adapter.findOne<{
            id: string;
            tenantId: string;
            siteId: string;
            clientId: string;
            issuer: string;
            redirectUri: string;
            requestedBy: string;
            status: string;
            expiresAt: Date | string;
            createdAt: Date | string;
          }>({
            model: "cidPreviewTicket",
            where: [{ field: "id", value: ticketId }],
          });
          if (!row || row.siteId !== bundle.site.id) {
            throw new AppError("not_found", "预演票据不存在");
          }

          const ticket: PreviewTicket = {
            id: row.id,
            issuer: row.issuer,
            clientId: row.clientId,
            redirectUri: row.redirectUri,
            requestedBy: row.requestedBy,
            status: row.status as PreviewTicket["status"],
            createdAt: toIsoString(row.createdAt),
          };
          // 强制核对票据归属发起者（FR-C11）
          assertPreviewRequestedBy(ticket, actor.userId);

          if (toEpochMs(row.expiresAt) <= Date.now()) {
            await adapter.update({
              model: "cidPreviewTicket",
              where: [{ field: "id", value: ticketId }],
              update: { status: "failed" },
            });
            throw new AppError("preview_not_verified", "预演票据已过期，请重新生成");
          }

          const actualRaw =
            body.actualConfig && typeof body.actualConfig === "object"
              ? (body.actualConfig as Record<string, unknown>)
              : body;

          const actual = normalizePreviewConfig({
            issuer: String(actualRaw.issuer ?? ""),
            clientId: String(actualRaw.clientId ?? ""),
            redirectUri: String(actualRaw.redirectUri ?? ""),
          });

          const expected = normalizePreviewConfig({
            issuer: row.issuer,
            clientId: row.clientId,
            redirectUri: row.redirectUri,
          });

          const mismatches: string[] = [];
          if (actual.issuer !== expected.issuer) mismatches.push("issuer");
          if (actual.clientId !== expected.clientId) mismatches.push("clientId");
          if (actual.redirectUri !== expected.redirectUri) mismatches.push("redirectUri");

          if (mismatches.length > 0) {
            await adapter.update({
              model: "cidPreviewTicket",
              where: [{ field: "id", value: ticketId }],
              update: { status: "failed" },
            });
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "site.preview_ticket.verify",
              tenantId: bundle.site.tenantId,
              siteId: bundle.site.id,
              targetType: "preview_ticket",
              targetId: ticketId,
              result: "denied",
              reason: `mismatch:${mismatches.join(",")}`,
              snapshot: { mismatches, expected, actual },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            throw new AppError(
              "preview_config_mismatch",
              `预演配置与落盘生效配置不一致：${mismatches.join(", ")}`,
            );
          }

          const now = new Date();
          await adapter.update({
            model: "cidPreviewTicket",
            where: [{ field: "id", value: ticketId }],
            update: { status: "verified", verifiedAt: now },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.preview_ticket.verify",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "preview_ticket",
            targetId: ticketId,
            result: "success",
            snapshot: expected,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            verified: true,
            ticket: {
              ...ticket,
              status: "verified",
              verifiedAt: now.toISOString(),
            },
            checks: [
              { name: "issuer 一致性", passed: true, value: expected.issuer },
              { name: "clientId 一致性", passed: true, value: expected.clientId },
              { name: "redirectUri 精确匹配", passed: true, value: expected.redirectUri },
              { name: "PKCE S256 强制开启", passed: Boolean(bundle.client.requirePKCE), value: "S256" },
              { name: "Subject 策略", passed: true, value: `${bundle.site.subStrategy} (${bundle.effectivePolicy.subScope})` },
            ],
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 9. 盲匹配（POST /platform/sites/:siteId/blind-match，FR-B24）
    // =========================================================================
    blindMatchSiteUser: createAuthEndpoint(
      "/platform/sites/:siteId/blind-match",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);
          const headers = getRequestHeaders(ctx);
          const ipAddress = getClientIp(headers);

          let auditActorId: string;
          let auditActorRole: string;

          // 支持两种认证方式：① 浏览器管理员会话（校验 Origin + RBAC + 2FA）；② 租户机对机 Basic Auth + actorSub 反查
          const basic = parseBasicCredentials(headers);
          if (basic) {
            if (basic.clientId !== bundle.site.clientId) {
              await writeAuditLog(adapter, {
                actorId: `client:${basic.clientId}`,
                actorRole: "tenant_client",
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: "cross_client_basic_auth",
                ipAddress,
              });
              throw new AppError("forbidden", "Basic 凭据与目标站点不匹配");
            }
            const secretOk = await verifyStoredClientSecretValue(
              basic.clientSecret,
              bundle.client.clientSecret ?? "",
            );
            if (!secretOk || bundle.client.disabled) {
              await writeAuditLog(adapter, {
                actorId: `client:${bundle.site.clientId}`,
                actorRole: "tenant_client",
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: bundle.client.disabled ? "client_disabled" : "invalid_client_secret",
                ipAddress,
              });
              throw new AppError("unauthorized", "客户端凭据无效或站点已停用");
            }
            const actorSub = typeof body.actorSub === "string" ? body.actorSub.trim() : "";
            if (!actorSub) {
              await writeAuditLog(adapter, {
                actorId: `client:${bundle.site.clientId}`,
                actorRole: "tenant_client",
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: "missing_actor_sub",
                ipAddress,
              });
              throw new AppError("unauthorized", "机对机调用盲匹配必须提供 actorSub");
            }
            // 使用 P0-1 候选集全量常量时间反查 actorSub 对应管理员（聚合站点管理员与租户管理员）
            const [grants, tenantAdmins] = await Promise.all([
              adapter.findMany<{ userId: string; revokedAt?: Date | string | null }>({
                model: "cidClientAdminGrant",
                where: [{ field: "clientId", value: bundle.site.clientId }],
                limit: 20,
              }),
              adapter.findMany<{
                userId: string;
                siteId?: string | null;
                role: string;
                revokedAt?: Date | string | null;
              }>({
                model: "cidTenantAdmin",
                where: [{ field: "tenantId", value: bundle.tenant.id }],
                limit: 20,
              }),
            ]);
            const candidateSet = new Set<string>();
            for (const g of grants) {
              if (!g.revokedAt) candidateSet.add(g.userId);
            }
            for (const ta of tenantAdmins) {
              if (
                !ta.revokedAt &&
                ((ta.role === "tenant_admin" && !ta.siteId) ||
                  (ta.role === "site_admin" && ta.siteId === bundle.site.id))
              ) {
                candidateSet.add(ta.userId);
              }
            }
            const activeUserIds = [...candidateSet];
            const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
            const sector = resolveSectorIdentifier({
              tenantSlug: bundle.tenant.slug,
              redirectUri: redirectUris[0] ?? "https://localhost/callback",
              subScope: bundle.effectivePolicy.subScope,
            });
            const precomputed = new Map<string, string>();
            for (const uid of activeUserIds) {
              const { sub } = await computeSubForSite({
                userId: uid,
                tenantSlug: bundle.tenant.slug,
                redirectUris,
                subStrategy: bundle.site.subStrategy,
                subScope: bundle.effectivePolicy.subScope,
                pairwiseSecret: getPairwiseSecret(options),
              });
              precomputed.set(uid, sub);
            }
            const resolvedUserId = resolveActorUserId(
              actorSub,
              activeUserIds.map((userId) => ({ userId, sector })),
              { derive: (uid) => precomputed.get(uid) ?? "" },
            );
            if (!resolvedUserId) {
              await writeAuditLog(adapter, {
                actorId: `client:${bundle.site.clientId}`,
                actorRole: "tenant_client",
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason:
                  activeUserIds.length > 10
                    ? "actor_candidates_exceed_limit"
                    : "actor_sub_not_authorized",
                ipAddress,
              });
              throw new AppError("forbidden", "actorSub 未被授予该站点管理员权限");
            }
            auditActorId = resolvedUserId;
            auditActorRole = "site_admin";
          } else {
            const { actor } = await guardWriteRequest({
              ctx,
              options,
              action: "site.blind_match",
              targetType: "site",
              targetId: bundle.site.id,
              tenantId: bundle.site.tenantId,
              siteId: bundle.site.id,
              checkRole: (a) =>
                canAccessSite(
                  a,
                  {
                    tenantId: bundle.site.tenantId,
                    siteId: bundle.site.id,
                    clientId: bundle.site.clientId,
                  },
                  "write",
                ),
            });
            auditActorId = actor.userId;
            auditActorRole = actor.effectiveRole;
          }

          const identifierType = body.identifierType === "phone" ? "phone" : "email";
          const value = typeof body.value === "string" ? body.value.trim() : "";
          if (!value) {
            throw new AppError("invalid_request", "请提供待匹配的邮箱或手机号");
          }

          // 每日配额原子自增与检查（默认 200 次/天，FR-B24；优先走 D1 SQL 原子 UPSERT 防并发超额）
          const dayKey = new Date().toISOString().slice(0, 10);
          const now = new Date();
          let usedQuota = 0;

          if (options.db) {
            const quotaRes = await options.db
              .prepare(
                `INSERT INTO "cidBlindMatchQuota" ("id", "clientId", "dayKey", "count", "updatedAt")
                 VALUES (?, ?, ?, 1, ?)
                 ON CONFLICT ("clientId", "dayKey") DO UPDATE
                 SET "count" = "cidBlindMatchQuota"."count" + 1,
                     "updatedAt" = excluded."updatedAt"
                 WHERE "cidBlindMatchQuota"."count" < ?
                 RETURNING "count"`,
              )
              .bind(
                generateRandomId("bmq"),
                bundle.site.clientId,
                dayKey,
                now.toISOString(),
                dailyBlindQuota,
              )
              .all<{ count: number }>();

            const row = quotaRes.results?.[0];
            if (!row || typeof row.count !== "number") {
              await writeAuditLog(adapter, {
                actorId: auditActorId,
                actorRole: auditActorRole,
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: "daily_quota_exceeded",
                snapshot: { dayKey, count: dailyBlindQuota, limit: dailyBlindQuota },
                ipAddress,
              });
              throw new AppError("rate_limited", "该站点今日盲匹配查询已达每日配额上限");
            }
            usedQuota = row.count;
          } else {
            const quotaRow = await adapter.findOne<{ id: string; count: number }>({
              model: "cidBlindMatchQuota",
              where: [
                { field: "clientId", value: bundle.site.clientId },
                { field: "dayKey", value: dayKey },
              ],
            });
            const currentCount = quotaRow?.count ?? 0;
            if (currentCount >= dailyBlindQuota) {
              await writeAuditLog(adapter, {
                actorId: auditActorId,
                actorRole: auditActorRole,
                action: "site.blind_match",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "site",
                targetId: bundle.site.id,
                result: "denied",
                reason: "daily_quota_exceeded",
                snapshot: { dayKey, count: currentCount, limit: dailyBlindQuota },
                ipAddress,
              });
              throw new AppError("rate_limited", "该站点今日盲匹配查询已达每日配额上限");
            }
            if (quotaRow) {
              await adapter.update({
                model: "cidBlindMatchQuota",
                where: [{ field: "id", value: quotaRow.id }],
                update: { count: currentCount + 1, updatedAt: now },
              });
            } else {
              await adapter.create({
                model: "cidBlindMatchQuota",
                data: {
                  clientId: bundle.site.clientId,
                  dayKey,
                  count: 1,
                  updatedAt: now,
                },
              });
            }
            usedQuota = currentCount + 1;
          }

          const user =
            identifierType === "email"
              ? await adapter.findOne<{ id: string; email: string }>({
                  model: "user",
                  where: [{ field: "email", value: value.toLowerCase() }],
                })
              : await adapter.findOne<{ id: string; phoneNumber?: string }>({
                  model: "user",
                  where: [{ field: "phoneNumber", value }],
                }).catch(() => null);

          let result: BlindMatchResult = { matched: false };

          if (user) {
            // 仅命中对本站有有效授权记录的用户
            const grant = await adapter.findOne<{
              status: string;
              grantedAt: Date | string;
              revokedAt?: Date | string | null;
            }>({
              model: "cidSiteGrant",
              where: [
                { field: "siteId", value: bundle.site.id },
                { field: "userId", value: user.id },
              ],
            });
            const consent =
              !grant || grant.status !== "active" || grant.revokedAt
                ? await adapter.findOne<{ createdAt: Date | string }>({
                    model: "oauthConsent",
                    where: [
                      { field: "clientId", value: bundle.site.clientId },
                      { field: "userId", value: user.id },
                    ],
                  })
                : null;

            const authorizedAt =
              grant && grant.status === "active" && !grant.revokedAt
                ? toIsoString(grant.grantedAt)
                : consent
                  ? toIsoString(consent.createdAt)
                  : null;

            if (authorizedAt) {
              const { sub } = await computeSubForSite({
                userId: user.id,
                tenantSlug: bundle.tenant.slug,
                redirectUris: safeParseJsonArray(bundle.client.redirectUris),
                subStrategy: bundle.site.subStrategy,
                subScope: bundle.effectivePolicy.subScope,
                pairwiseSecret: getPairwiseSecret(options),
              });
              result = {
                matched: true,
                sub,
                authorizedAt,
              };
            }
          }

          await writeAuditLog(adapter, {
            actorId: auditActorId,
            actorRole: auditActorRole,
            action: "site.blind_match",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "site",
            targetId: bundle.site.id,
            result: "success",
            snapshot: {
              identifierType,
              ...(identifierType === "email" ? { email: value } : { phone: value }),
              matched: result.matched,
            },
            ipAddress,
          });

          return jsonResponse({
            ...result,
            quota: { used: usedQuota, limit: dailyBlindQuota, dayKey },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 10. 站点授权用户脱敏视图（GET /platform/sites/:siteId/users，FR-B24）
    // =========================================================================
    listSiteUsers: createAuthEndpoint(
      "/platform/sites/:siteId/users",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const { actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          if (
            !canAccessSite(
              actor,
              {
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                clientId: bundle.site.clientId,
              },
              "read",
            )
          ) {
            throw new AppError("forbidden", "无权查看该站点授权用户");
          }

          const [grants, consents, allClaims] = await Promise.all([
            adapter.findMany<{
              userId: string;
              status: string;
              grantedAt: Date | string;
              revokedAt?: Date | string | null;
            }>({
              model: "cidSiteGrant",
              where: [{ field: "siteId", value: bundle.site.id }],
              limit: 200,
            }),
            adapter.findMany<{ userId?: string | null; createdAt: Date | string }>({
              model: "oauthConsent",
              where: [{ field: "clientId", value: bundle.site.clientId }],
              limit: 200,
            }),
            adapter.findMany<{ userId: string; claimName: string; valueJson: string }>({
              model: "cidUserSiteClaim",
              where: [{ field: "clientId", value: bundle.site.clientId }],
              limit: 1000,
            }),
          ]);

          const authMap = new Map<string, string>();
          for (const g of grants) {
            if (g.status === "active" && !g.revokedAt) {
              authMap.set(g.userId, toIsoString(g.grantedAt));
            }
          }
          for (const c of consents) {
            if (c.userId && !authMap.has(c.userId)) {
              authMap.set(c.userId, toIsoString(c.createdAt));
            }
          }

          const claimsByUser = new Map<string, Record<string, unknown>>();
          for (const row of allClaims) {
            const bucket = claimsByUser.get(row.userId) ?? {};
            try {
              bucket[row.claimName] = JSON.parse(row.valueJson);
            } catch {
              bucket[row.claimName] = row.valueJson;
            }
            claimsByUser.set(row.userId, bucket);
          }

          const isPairwiseMasked =
            bundle.site.subStrategy === "pairwise" && !actor.isPlatformAdmin;
          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);

          const users = [];
          for (const [userId, authorizedAt] of authMap.entries()) {
            const { sub } = await computeSubForSite({
              userId,
              tenantSlug: bundle.tenant.slug,
              redirectUris,
              subStrategy: bundle.site.subStrategy,
              subScope: bundle.effectivePolicy.subScope,
              pairwiseSecret: getPairwiseSecret(options),
            });

            if (isPairwiseMasked) {
              // FR-B24：pairwise 站点对站点/租户管理员严格脱敏，不返回 email/phone/name/userId
              users.push({
                sub,
                authorizedAt,
                claims: claimsByUser.get(userId) ?? {},
              });
            } else {
              const userRow = await adapter.findOne<{
                id: string;
                email: string;
                name: string;
                emailVerified?: boolean | number;
              }>({
                model: "user",
                where: [{ field: "id", value: userId }],
              });
              users.push({
                sub,
                authorizedAt,
                claims: claimsByUser.get(userId) ?? {},
                ...(actor.isPlatformAdmin && userRow
                  ? {
                      userId: userRow.id,
                      email: userRow.email,
                      name: userRow.name,
                      emailVerified: Boolean(userRow.emailVerified),
                    }
                  : {}),
              });
            }
          }

          return jsonResponse({
            siteId: bundle.site.id,
            subStrategy: bundle.site.subStrategy,
            subScope: bundle.effectivePolicy.subScope,
            masked: isPairwiseMasked,
            users,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 11. subScope 派生与候选集反查验证（POST /platform/sites/:siteId/sub-resolve，FR-B54 / P0-1）
    // =========================================================================
    resolveSiteSubject: createAuthEndpoint(
      "/platform/sites/:siteId/sub-resolve",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          const { actor } = await requireSessionAndActor(ctx);
          if (
            !canAccessSite(
              actor,
              {
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                clientId: bundle.site.clientId,
              },
              "read",
            )
          ) {
            throw new AppError("forbidden", "无权访问该站点 sub 派生接口");
          }

          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
          const subScope = bundle.effectivePolicy.subScope;

          if (typeof body.userId === "string" && body.userId.trim()) {
            // 仅平台管理员可按内部 userId 正向派生
            if (!actor.isPlatformAdmin) {
              throw new AppError("forbidden", "仅平台管理员允许按 userId 正向派生 sub");
            }
            const derived = await computeSubForSite({
              userId: body.userId.trim(),
              tenantSlug: bundle.tenant.slug,
              redirectUris,
              subStrategy: bundle.site.subStrategy,
              subScope,
              pairwiseSecret: getPairwiseSecret(options),
            });
            return jsonResponse({
              siteId: bundle.site.id,
              tenantId: bundle.tenant.id,
              subStrategy: bundle.site.subStrategy,
              subScope,
              sector: derived.sector,
              sub: derived.sub,
            });
          }

          if (typeof body.actorSub === "string" && body.actorSub.trim()) {
            // P0-1 候选集反查：取 cidClientAdminGrant + cidTenantAdmin 候选人（上限 10）全量常量时间比对
            const [clientGrants, tenantAdmins] = await Promise.all([
              adapter.findMany<{ userId: string; revokedAt?: Date | string | null }>({
                model: "cidClientAdminGrant",
                where: [{ field: "clientId", value: bundle.site.clientId }],
                limit: 20,
              }),
              adapter.findMany<{
                userId: string;
                siteId?: string | null;
                role: string;
                revokedAt?: Date | string | null;
              }>({
                model: "cidTenantAdmin",
                where: [{ field: "tenantId", value: bundle.tenant.id }],
                limit: 20,
              }),
            ]);
            const candidateIds = new Set<string>();
            for (const g of clientGrants) {
              if (!g.revokedAt) candidateIds.add(g.userId);
            }
            for (const ta of tenantAdmins) {
              if (!ta.revokedAt && (ta.role === "tenant_admin" || ta.siteId === bundle.site.id)) {
                candidateIds.add(ta.userId);
              }
            }
            const list = [...candidateIds];
            const sector = resolveSectorIdentifier({
              tenantSlug: bundle.tenant.slug,
              redirectUri: redirectUris[0] ?? "https://localhost/callback",
              subScope,
            });
            const derivedMap = new Map<string, string>();
            for (const uid of list) {
              const { sub } = await computeSubForSite({
                userId: uid,
                tenantSlug: bundle.tenant.slug,
                redirectUris,
                subStrategy: bundle.site.subStrategy,
                subScope,
                pairwiseSecret: getPairwiseSecret(options),
              });
              derivedMap.set(uid, sub);
            }
            const matchedUserId = resolveActorUserId(
              body.actorSub.trim(),
              list.map((userId) => ({ userId, sector })),
              { derive: (uid) => derivedMap.get(uid) ?? "" },
            );

            return jsonResponse({
              matched: matchedUserId !== null,
              candidateCount: list.length,
              subScope,
              // 仅平台管理员可见还原后的内部 userId，租户侧只返回是否匹配
              ...(actor.isPlatformAdmin && matchedUserId ? { userId: matchedUserId } : {}),
            });
          }

          throw new AppError("invalid_request", "请提供 userId 或 actorSub");
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 12. 站点 Claim 定义与租户机对机读写接口（FR-B44）
    // =========================================================================
    defineSiteClaim: createAuthEndpoint(
      "/platform/sites/:siteId/claims",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.claim_definition.upsert",
            targetType: "claim_definition",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            checkRole: (a) =>
              a.platformRole === "super_admin" ||
              canAccessTenant(a, bundle.site.tenantId, "manage"),
          });

          const claimName = typeof body.claimName === "string" ? body.claimName.trim() : "";
          if (!/^[a-z][a-z0-9_]{1,48}$/.test(claimName)) {
            throw new AppError("invalid_request", "claimName 必须为小写字母开头的字母/数字/下划线（2~49 字符）");
          }
          const RESERVED = new Set(["sub", "iss", "aud", "exp", "iat", "nonce", "user_id", "email", "email_verified"]);
          if (RESERVED.has(claimName)) {
            throw new AppError("invalid_request", `claimName "${claimName}" 为协议保留字段`);
          }

          const valueType =
            body.valueType === "boolean" ||
            body.valueType === "number" ||
            body.valueType === "string[]"
              ? body.valueType
              : "string";
          const maxLength =
            typeof body.maxLength === "number" && body.maxLength >= 1 && body.maxLength <= 1024
              ? Math.floor(body.maxLength)
              : 1024;
          const tenantWritable = Boolean(body.tenantWritable);

          const existing = await adapter.findOne<{ id: string }>({
            model: "cidClaimDefinition",
            where: [
              { field: "clientId", value: bundle.site.clientId },
              { field: "claimName", value: claimName },
            ],
          });
          const now = new Date();
          let defId = existing?.id ?? "";
          if (existing) {
            await adapter.update({
              model: "cidClaimDefinition",
              where: [{ field: "id", value: existing.id }],
              update: { valueType, maxLength, tenantWritable },
            });
          } else {
            const createdDef = await adapter.create<{ id: string }>({
              model: "cidClaimDefinition",
              data: {
                clientId: bundle.site.clientId,
                claimName,
                valueType,
                maxLength,
                tenantWritable,
                createdAt: now,
              },
            });
            defId = createdDef.id;
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.claim_definition.upsert",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "claim_definition",
            targetId: defId,
            result: "success",
            snapshot: { claimName, valueType, maxLength, tenantWritable },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              definition: {
                id: defId,
                clientId: bundle.site.clientId,
                claimName,
                valueType,
                maxLength,
                tenantWritable,
              },
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    readSiteClaims: createAuthEndpoint(
      "/platform/sites/:siteId/claims",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);
          const headers = getRequestHeaders(ctx);
          const basic = parseBasicCredentials(headers);

          if (basic) {
            if (basic.clientId !== bundle.site.clientId) {
              throw new AppError("forbidden", "跨 client 访问 claim 被拒绝");
            }
            const ok = await verifyStoredClientSecretValue(
              basic.clientSecret,
              bundle.client.clientSecret ?? "",
            );
            if (!ok || bundle.client.disabled) {
              throw new AppError("unauthorized", "客户端凭据无效或站点已停用");
            }
          } else {
            const { actor } = await requireSessionAndActor(ctx);
            if (
              !canAccessSite(
                actor,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "read",
              )
            ) {
              throw new AppError("forbidden", "无权读取该站点 claim");
            }
          }

          const targetSub = readQueryParam(ctx, "sub")?.trim() || null;
          const defs = await adapter.findMany<{
            id: string;
            claimName: string;
            valueType: string;
            maxLength: number;
            tenantWritable: boolean | number;
          }>({
            model: "cidClaimDefinition",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            limit: 100,
          });

          if (!targetSub) {
            return jsonResponse({
              clientId: bundle.site.clientId,
              definitions: defs.map((d) => ({
                ...d,
                tenantWritable: Boolean(d.tenantWritable),
              })),
            });
          }

          // 通过本站有效授权用户集合定位 sub 对应 userId（排除已撤销的 cidSiteGrant，常量时间全量扫描）
          const grants = await adapter.findMany<{
            userId: string;
            status: string;
            revokedAt?: Date | string | null;
          }>({
            model: "cidSiteGrant",
            where: [{ field: "siteId", value: bundle.site.id }],
            limit: 500,
          });
          const consents = await adapter.findMany<{ userId?: string | null }>({
            model: "oauthConsent",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            limit: 500,
          });
          const candidateIds = new Set<string>();
          for (const g of grants) {
            if (g.status === "active" && !g.revokedAt) candidateIds.add(g.userId);
          }
          for (const c of consents) if (c.userId) candidateIds.add(c.userId);

          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
          let matchedUserId: string | null = null;
          for (const uid of candidateIds) {
            const { sub } = await computeSubForSite({
              userId: uid,
              tenantSlug: bundle.tenant.slug,
              redirectUris,
              subStrategy: bundle.site.subStrategy,
              subScope: bundle.effectivePolicy.subScope,
              pairwiseSecret: getPairwiseSecret(options),
            });
            if (constantTimeEqual(sub, targetSub) && matchedUserId === null) {
              matchedUserId = uid;
            }
          }

          if (!matchedUserId) {
            return jsonResponse({ clientId: bundle.site.clientId, sub: targetSub, claims: {} });
          }

          const rows = await adapter.findMany<{
            claimName: string;
            valueJson: string;
            source: string;
            updatedAt: Date | string;
          }>({
            model: "cidUserSiteClaim",
            where: [
              { field: "clientId", value: bundle.site.clientId },
              { field: "userId", value: matchedUserId },
            ],
            limit: 100,
          });
          const claims: Record<string, unknown> = {};
          for (const r of rows) {
            try {
              claims[r.claimName] = JSON.parse(r.valueJson);
            } catch {
              claims[r.claimName] = r.valueJson;
            }
          }

          return jsonResponse({
            clientId: bundle.site.clientId,
            sub: targetSub,
            claims,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    writeSiteClaims: createAuthEndpoint(
      "/platform/sites/:siteId/claims",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId);
          const headers = getRequestHeaders(ctx);
          const basic = parseBasicCredentials(headers);

          let source: "tenant" | "platform" = "tenant";
          let actorId: string | null = null;
          let actorRole = "tenant_client";

          if (basic) {
            if (basic.clientId !== bundle.site.clientId) {
              await writeAuditLog(adapter, {
                actorId: `client:${basic.clientId}`,
                actorRole: "tenant_client",
                action: "site.claim.write",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "user_site_claim",
                targetId: bundle.site.clientId,
                result: "denied",
                reason: "cross_client_basic_auth",
                ipAddress: getClientIp(headers),
              });
              throw new AppError("forbidden", "跨 client 写入 claim 被拒绝");
            }
            const ok = await verifyStoredClientSecretValue(
              basic.clientSecret,
              bundle.client.clientSecret ?? "",
            );
            if (!ok || bundle.client.disabled) {
              await writeAuditLog(adapter, {
                actorId: `client:${bundle.site.clientId}`,
                actorRole: "tenant_client",
                action: "site.claim.write",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "user_site_claim",
                targetId: bundle.site.clientId,
                result: "denied",
                reason: bundle.client.disabled ? "client_disabled" : "invalid_client_secret",
                ipAddress: getClientIp(headers),
              });
              throw new AppError("unauthorized", "客户端凭据无效或站点已停用");
            }
            source = "tenant";
            actorId = `client:${bundle.site.clientId}`;
          } else {
            const { actor } = await guardWriteRequest({
              ctx,
              options,
              action: "site.claim.write",
              targetType: "user_site_claim",
              tenantId: bundle.site.tenantId,
              siteId: bundle.site.id,
              checkRole: (a) =>
                a.platformRole === "super_admin" ||
                canAccessSite(
                  a,
                  {
                    tenantId: bundle.site.tenantId,
                    siteId: bundle.site.id,
                    clientId: bundle.site.clientId,
                  },
                  "write",
                ),
            });
            source = actor.platformRole === "super_admin" ? "platform" : "tenant";
            actorId = actor.userId;
            actorRole = actor.effectiveRole;
          }

          const targetSub = typeof body.sub === "string" ? body.sub.trim() : "";
          const claimName = typeof body.claimName === "string" ? body.claimName.trim() : "";
          if (!targetSub || !claimName) {
            throw new AppError("invalid_request", "缺少 sub 或 claimName");
          }

          const def = await adapter.findOne<{
            id: string;
            valueType: string;
            maxLength: number;
            tenantWritable: boolean | number;
          }>({
            model: "cidClaimDefinition",
            where: [
              { field: "clientId", value: bundle.site.clientId },
              { field: "claimName", value: claimName },
            ],
          });
          if (!def) {
            throw new AppError("forbidden", `claim "${claimName}" 未在该站点登记`);
          }
          if (source === "tenant" && !def.tenantWritable) {
            throw new AppError("forbidden", `claim "${claimName}" 未开放 tenant_writable 权限`);
          }

          // 校验值类型与大小限制（FR-B44：单值 <= 1KB，数组 <= 20 项）
          const val = body.value;
          if (def.valueType === "string") {
            if (typeof val !== "string" || new TextEncoder().encode(val).length > def.maxLength) {
              throw new AppError("invalid_request", `claim "${claimName}" 必须为字符串且不超过 ${def.maxLength} 字节`);
            }
          } else if (def.valueType === "boolean") {
            if (typeof val !== "boolean") {
              throw new AppError("invalid_request", `claim "${claimName}" 必须为布尔值`);
            }
          } else if (def.valueType === "number") {
            if (typeof val !== "number" || !Number.isFinite(val)) {
              throw new AppError("invalid_request", `claim "${claimName}" 必须为有效数字`);
            }
          } else if (def.valueType === "string[]") {
            if (!Array.isArray(val) || val.length > 20 || val.some((x) => typeof x !== "string")) {
              throw new AppError("invalid_request", `claim "${claimName}" 必须为不超过 20 项的字符串数组`);
            }
            if (new TextEncoder().encode(JSON.stringify(val)).length > def.maxLength) {
              throw new AppError("invalid_request", `claim "${claimName}" 总大小超过 ${def.maxLength} 字节`);
            }
          }

          // 定位 sub 对应的有效授权 userId（排除已撤销的 cidSiteGrant，常量时间全量扫描）
          const grants = await adapter.findMany<{
            userId: string;
            status: string;
            revokedAt?: Date | string | null;
          }>({
            model: "cidSiteGrant",
            where: [{ field: "siteId", value: bundle.site.id }],
            limit: 500,
          });
          const consents = await adapter.findMany<{ userId?: string | null }>({
            model: "oauthConsent",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            limit: 500,
          });
          const candidateIds = new Set<string>();
          for (const g of grants) {
            if (g.status === "active" && !g.revokedAt) candidateIds.add(g.userId);
          }
          for (const c of consents) if (c.userId) candidateIds.add(c.userId);

          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
          let matchedUserId: string | null = null;
          for (const uid of candidateIds) {
            const { sub } = await computeSubForSite({
              userId: uid,
              tenantSlug: bundle.tenant.slug,
              redirectUris,
              subStrategy: bundle.site.subStrategy,
              subScope: bundle.effectivePolicy.subScope,
              pairwiseSecret: getPairwiseSecret(options),
            });
            if (constantTimeEqual(sub, targetSub) && matchedUserId === null) {
              matchedUserId = uid;
            }
          }
          if (!matchedUserId) {
            throw new AppError("not_found", "未找到该 sub 对应的本站授权用户");
          }

          const now = new Date();
          const existing = await adapter.findOne<{ id: string }>({
            model: "cidUserSiteClaim",
            where: [
              { field: "clientId", value: bundle.site.clientId },
              { field: "userId", value: matchedUserId },
              { field: "claimName", value: claimName },
            ],
          });
          const valueJson = JSON.stringify(val);
          if (existing) {
            await adapter.update({
              model: "cidUserSiteClaim",
              where: [{ field: "id", value: existing.id }],
              update: { valueJson, source, updatedBy: actorId, updatedAt: now },
            });
          } else {
            await adapter.create({
              model: "cidUserSiteClaim",
              data: {
                clientId: bundle.site.clientId,
                userId: matchedUserId,
                claimName,
                valueJson,
                source,
                updatedBy: actorId,
                updatedAt: now,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId,
            actorRole,
            action: "site.claim.write",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "user_site_claim",
            targetId: `${bundle.site.clientId}:${claimName}`,
            result: "success",
            snapshot: { claimName, source, sub: targetSub },
            ipAddress: getClientIp(headers),
          });

          return jsonResponse({
            clientId: bundle.site.clientId,
            sub: targetSub,
            claimName,
            value: val,
            source,
            updatedAt: now.toISOString(),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 13. 管理员与四层 RBAC 授权管理（GET/POST/DELETE /platform/admins，FR-B30）
    // =========================================================================
    listAdmins: createAuthEndpoint(
      "/platform/admins",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台角色可查看管理员与角色目录");
          }
          const adapter = getAdapter(ctx);
          const [users, tenantAdmins, tenants, sites] = await Promise.all([
            adapter.findMany<{
              id: string;
              email: string;
              name: string;
              role?: string | null;
              twoFactorEnabled?: boolean | number | null;
              createdAt: Date | string;
            }>({ model: "user", limit: 500 }),
            adapter.findMany<{
              id: string;
              tenantId: string;
              siteId?: string | null;
              userId: string;
              role: string;
              grantedBy: string;
              revokedAt?: Date | string | null;
              createdAt: Date | string;
            }>({ model: "cidTenantAdmin", limit: 500 }),
            adapter.findMany<TenantRow>({ model: "cidTenant", limit: 500 }),
            adapter.findMany<SiteRow>({ model: "cidTenantSite", limit: 500 }),
          ]);

          const userMap = new Map(users.map((u) => [u.id, u]));
          const tenantMap = new Map(tenants.map((t) => [t.id, t]));
          const siteMap = new Map(sites.map((s) => [s.id, s]));

          const platformAdmins = users
            .filter((u) => ["super_admin", "admin", "operator", "auditor"].includes((u.role ?? "").toLowerCase()))
            .map((u) => ({
              userId: u.id,
              email: u.email,
              name: u.name,
              role: u.role === "admin" ? "super_admin" : u.role,
              twoFactorEnabled: Boolean(u.twoFactorEnabled),
              createdAt: toIsoString(u.createdAt),
            }));

          const scopedAdmins = tenantAdmins
            .filter((g) => !g.revokedAt)
            .map((g) => {
              const u = userMap.get(g.userId);
              const t = tenantMap.get(g.tenantId);
              const s = g.siteId ? siteMap.get(g.siteId) : null;
              return {
                id: g.id,
                userId: g.userId,
                email: u?.email ?? "",
                name: u?.name ?? "",
                twoFactorEnabled: Boolean(u?.twoFactorEnabled),
                role: g.role,
                tenantId: g.tenantId,
                tenantName: t?.name ?? g.tenantId,
                siteId: g.siteId ?? null,
                siteName: s?.displayName ?? null,
                grantedBy: g.grantedBy,
                createdAt: toIsoString(g.createdAt),
              };
            });

          return jsonResponse({
            platformAdmins,
            scopedAdmins,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    grantAdmin: createAuthEndpoint(
      "/platform/admins",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "admin.role.grant",
            targetType: "admin_role",
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const adapter = getAdapter(ctx);
          const role = typeof body.role === "string" ? body.role.trim() : "";
          const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
          const userIdInput = typeof body.userId === "string" ? body.userId.trim() : "";

          const targetUser = userIdInput
            ? await adapter.findOne<{ id: string; email: string; role?: string | null }>({
                model: "user",
                where: [{ field: "id", value: userIdInput }],
              })
            : email
              ? await adapter.findOne<{ id: string; email: string; role?: string | null }>({
                  model: "user",
                  where: [{ field: "email", value: email }],
                })
              : null;

          if (!targetUser) {
            throw new AppError("not_found", "未找到目标用户，请先确保该用户已注册");
          }

          const now = new Date();
          if (["super_admin", "operator", "auditor", "user"].includes(role)) {
            // 防止降级最后一名 super_admin
            if (
              (targetUser.role === "super_admin" || targetUser.role === "admin") &&
              role !== "super_admin"
            ) {
              const allUsers = await adapter.findMany<{ id: string; role?: string | null }>({
                model: "user",
                limit: 500,
              });
              const superCount = allUsers.filter(
                (u) => u.role === "super_admin" || u.role === "admin",
              ).length;
              if (superCount <= 1) {
                throw new AppError("conflict", "不能降级平台最后一名 Super Admin");
              }
            }

            await adapter.update({
              model: "user",
              where: [{ field: "id", value: targetUser.id }],
              update: { role, updatedAt: now },
            });

            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "admin.role.grant",
              targetType: "user",
              targetId: targetUser.id,
              result: "success",
              reason: typeof body.reason === "string" ? body.reason : null,
              snapshot: { targetUserId: targetUser.id, role },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });

            return jsonResponse({ granted: true, scope: "platform", userId: targetUser.id, role }, 201);
          }

          if (role === "tenant_admin" || role === "site_admin") {
            const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
            const siteId = typeof body.siteId === "string" && body.siteId.trim() ? body.siteId.trim() : null;
            if (!tenantId) {
              throw new AppError("invalid_request", "授予租户或站点角色必须提供 tenantId");
            }
            const tenant = await adapter.findOne<TenantRow>({
              model: "cidTenant",
              where: [{ field: "id", value: tenantId }],
            });
            if (!tenant) throw new AppError("not_found", "目标租户不存在");

            let siteRow: SiteRow | null = null;
            if (role === "site_admin") {
              if (!siteId) {
                throw new AppError("invalid_request", "授予 site_admin 必须提供 siteId");
              }
              siteRow = await adapter.findOne<SiteRow>({
                model: "cidTenantSite",
                where: [{ field: "id", value: siteId }],
              });
              if (!siteRow || siteRow.tenantId !== tenantId) {
                throw new AppError("site_mismatch", "目标站点不存在或不属于指定租户");
              }
              // P0-1 约束：单站管理员候选集上限 10 人（含 tenant_admin + 本站 site_admin），防止反查超上限失效
              const [existingClientGrants, existingTenantAdmins] = await Promise.all([
                adapter.findMany<{ userId: string; revokedAt?: Date | string | null }>({
                  model: "cidClientAdminGrant",
                  where: [{ field: "clientId", value: siteRow.clientId }],
                  limit: 20,
                }),
                adapter.findMany<{
                  userId: string;
                  siteId?: string | null;
                  role: string;
                  revokedAt?: Date | string | null;
                }>({
                  model: "cidTenantAdmin",
                  where: [{ field: "tenantId", value: tenantId }],
                  limit: 20,
                }),
              ]);
              const activeCandidates = new Set<string>();
              for (const g of existingClientGrants) {
                if (!g.revokedAt) activeCandidates.add(g.userId);
              }
              for (const ta of existingTenantAdmins) {
                if (
                  !ta.revokedAt &&
                  ((ta.role === "tenant_admin" && !ta.siteId) ||
                    (ta.role === "site_admin" && ta.siteId === siteRow.id))
                ) {
                  activeCandidates.add(ta.userId);
                }
              }
              if (!activeCandidates.has(targetUser.id) && activeCandidates.size >= 10) {
                throw new AppError(
                  "conflict",
                  "该站点有效管理员候选集已达上限（10 人），请先撤销旧授权后再添加",
                );
              }
            }

            const createdGrant = await adapter.create<{ id: string }>({
              model: "cidTenantAdmin",
              data: {
                tenantId,
                siteId: role === "site_admin" ? siteId : null,
                userId: targetUser.id,
                role,
                grantedBy: actor.userId,
                revokedAt: null,
                createdAt: now,
              },
            });
            const grantId = createdGrant.id;

            // 若为 site_admin，同步写入 cidClientAdminGrant（支持 P0-1 候选集反查）
            if (role === "site_admin" && siteRow) {
              const existingClientGrant = await adapter.findOne<{ id: string }>({
                model: "cidClientAdminGrant",
                where: [
                  { field: "clientId", value: siteRow.clientId },
                  { field: "userId", value: targetUser.id },
                ],
              });
              if (existingClientGrant) {
                await adapter.update({
                  model: "cidClientAdminGrant",
                  where: [{ field: "id", value: existingClientGrant.id }],
                  update: { revokedAt: null, grantedBy: actor.userId },
                });
              } else {
                await adapter.create({
                  model: "cidClientAdminGrant",
                  data: {
                    clientId: siteRow.clientId,
                    userId: targetUser.id,
                    grantedBy: actor.userId,
                    visibleFieldsJson: null,
                    revokedAt: null,
                  },
                });
              }
            }

            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "admin.role.grant",
              tenantId,
              siteId: role === "site_admin" ? siteId : null,
              targetType: "tenant_admin",
              targetId: grantId,
              result: "success",
              reason: typeof body.reason === "string" ? body.reason : null,
              snapshot: { targetUserId: targetUser.id, role, tenantId, siteId },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });

            return jsonResponse(
              { granted: true, scope: role, grantId, userId: targetUser.id, tenantId, siteId },
              201,
            );
          }

          throw new AppError(
            "invalid_request",
            "role 仅允许 super_admin / operator / auditor / tenant_admin / site_admin / user",
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    revokeAdmin: createAuthEndpoint(
      "/platform/admins/:grantId",
      { method: "DELETE", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const grantId = readParam(ctx, "grantId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "admin.role.revoke",
            targetType: "tenant_admin",
            targetId: grantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const adapter = getAdapter(ctx);
          const grant = await adapter.findOne<{
            id: string;
            tenantId: string;
            siteId?: string | null;
            userId: string;
            role: string;
          }>({
            model: "cidTenantAdmin",
            where: [{ field: "id", value: grantId }],
          });
          if (!grant) {
            throw new AppError("not_found", "授权记录不存在");
          }

          const now = new Date();
          await adapter.update({
            model: "cidTenantAdmin",
            where: [{ field: "id", value: grantId }],
            update: { revokedAt: now },
          });

          if (grant.siteId) {
            const site = await adapter.findOne<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "id", value: grant.siteId }],
            });
            if (site) {
              await adapter.updateMany({
                model: "cidClientAdminGrant",
                where: [
                  { field: "clientId", value: site.clientId },
                  { field: "userId", value: grant.userId },
                ],
                update: { revokedAt: now },
              });
            }
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "admin.role.revoke",
            tenantId: grant.tenantId,
            siteId: grant.siteId ?? null,
            targetType: "tenant_admin",
            targetId: grantId,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: { revokedUserId: grant.userId, role: grant.role },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ revoked: true, grantId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 14. 审计日志只读游标分页（GET /platform/audit-logs，FR-B29）
    // =========================================================================
    listAuditLogs: createAuthEndpoint(
      "/platform/audit-logs",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看审计日志");
          }

          const adapter = getAdapter(ctx);
          const rawLimit = Number(readQueryParam(ctx, "limit") ?? 20);
          const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 20;
          const cursorRaw = readQueryParam(ctx, "cursor");
          const cursor = cursorRaw ? decodeAuditCursor(cursorRaw) : null;
          const actionFilter = readQueryParam(ctx, "action")?.trim() || null;
          const resultFilter = readQueryParam(ctx, "result")?.trim() || null;
          const tenantFilter = readQueryParam(ctx, "tenantId")?.trim() || null;
          const siteFilter = readQueryParam(ctx, "siteId")?.trim() || null;
          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();

          const allowedTenantIds = [
            ...new Set(
              actor.tenantGrants
                .filter((g) => g.role === "tenant_admin" && g.siteId === null)
                .map((g) => g.tenantId),
            ),
          ];
          const allowedSiteIds = [
            ...new Set(
              actor.tenantGrants
                .filter((g) => g.role === "site_admin" && g.siteId)
                .map((g) => g.siteId!),
            ),
          ];

          type AuditRow = {
            id: string;
            actorId?: string | null;
            actorRole?: string | null;
            action: string;
            tenantId?: string | null;
            siteId?: string | null;
            targetType: string;
            targetId?: string | null;
            result: string;
            reason?: string | null;
            targetSnapshotJson?: string | null;
            createdAt: Date | string;
          };

          let page: AuditRow[] = [];
          let hasMore = false;

          if (options.db) {
            // 真数据库参数化游标分页下推（支持任意数据规模，不截断历史记录）
            const whereClauses: string[] = [];
            const bindings: unknown[] = [];

            if (!actor.isPlatformAdmin) {
              const scopeParts: string[] = [];
              if (allowedTenantIds.length > 0) {
                scopeParts.push(`"tenantId" IN (${allowedTenantIds.map(() => "?").join(", ")})`);
                bindings.push(...allowedTenantIds);
              }
              if (allowedSiteIds.length > 0) {
                scopeParts.push(`"siteId" IN (${allowedSiteIds.map(() => "?").join(", ")})`);
                bindings.push(...allowedSiteIds);
              }
              if (scopeParts.length === 0) {
                return jsonResponse({ items: [], nextCursor: null, hasMore: false, limit });
              }
              whereClauses.push(`(${scopeParts.join(" OR ")})`);
            }

            if (actionFilter) {
              whereClauses.push(`"action" = ?`);
              bindings.push(actionFilter);
            }
            if (resultFilter) {
              whereClauses.push(`"result" = ?`);
              bindings.push(resultFilter);
            }
            if (tenantFilter) {
              whereClauses.push(`"tenantId" = ?`);
              bindings.push(tenantFilter);
            }
            if (siteFilter) {
              whereClauses.push(`"siteId" = ?`);
              bindings.push(siteFilter);
            }
            if (q) {
              const likePattern = `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
              whereClauses.push(
                `(lower("action") LIKE ? ESCAPE '\\' OR lower(coalesce("actorId", '')) LIKE ? ESCAPE '\\' OR lower(coalesce("actorRole", '')) LIKE ? ESCAPE '\\' OR lower("targetType") LIKE ? ESCAPE '\\' OR lower(coalesce("targetId", '')) LIKE ? ESCAPE '\\' OR lower(coalesce("reason", '')) LIKE ? ESCAPE '\\' OR lower(coalesce("targetSnapshotJson", '')) LIKE ? ESCAPE '\\')`,
              );
              bindings.push(
                likePattern,
                likePattern,
                likePattern,
                likePattern,
                likePattern,
                likePattern,
                likePattern,
              );
            }
            if (cursor) {
              whereClauses.push(`("createdAt" < ? OR ("createdAt" = ? AND "id" < ?))`);
              bindings.push(cursor.createdAtIso, cursor.createdAtIso, cursor.id);
            }

            const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(" AND ")}` : "";
            const sql = `SELECT "id", "actorId", "actorRole", "action", "tenantId", "siteId", "targetType", "targetId", "result", "reason", "targetSnapshotJson", "createdAt" FROM "cidAuditLog" ${whereSql} ORDER BY "createdAt" DESC, "id" DESC LIMIT ?`;
            bindings.push(limit + 1);

            const queryResult = await options.db.prepare(sql).bind(...bindings).all<AuditRow>();
            const rows = queryResult.results ?? [];
            hasMore = rows.length > limit;
            page = rows.slice(0, limit);
          } else {
            const allRows = await adapter.findMany<AuditRow>({
              model: "cidAuditLog",
              limit: 1000,
              sortBy: { field: "createdAt", direction: "desc" },
            });

            const sorted = [...allRows].sort((a, b) => {
              const diff = toEpochMs(b.createdAt) - toEpochMs(a.createdAt);
              if (diff !== 0) return diff;
              return b.id.localeCompare(a.id);
            });

            const allowedTenantSet = new Set(allowedTenantIds);
            const allowedSiteSet = new Set(allowedSiteIds);

            const filtered = sorted.filter((row) => {
              if (!actor.isPlatformAdmin) {
                const okByTenant = Boolean(row.tenantId && allowedTenantSet.has(row.tenantId));
                const okBySite = Boolean(row.siteId && allowedSiteSet.has(row.siteId));
                if (!okByTenant && !okBySite) return false;
              }
              if (actionFilter && row.action !== actionFilter) return false;
              if (resultFilter && row.result !== resultFilter) return false;
              if (tenantFilter && row.tenantId !== tenantFilter) return false;
              if (siteFilter && row.siteId !== siteFilter) return false;
              if (q) {
                const hay = [
                  row.action,
                  row.actorId ?? "",
                  row.actorRole ?? "",
                  row.targetType,
                  row.targetId ?? "",
                  row.reason ?? "",
                  row.targetSnapshotJson ?? "",
                ]
                  .join(" ")
                  .toLowerCase();
                if (!hay.includes(q)) return false;
              }
              if (cursor) {
                const rowIso = toIsoString(row.createdAt);
                if (rowIso > cursor.createdAtIso) return false;
                if (rowIso === cursor.createdAtIso && row.id.localeCompare(cursor.id) >= 0) return false;
              }
              return true;
            });

            page = filtered.slice(0, limit);
            hasMore = filtered.length > limit;
          }

          const last = page[page.length - 1];
          const nextCursor =
            hasMore && last
              ? encodeAuditCursor(
                  toEpochMs(last.createdAt),
                  last.id,
                  typeof last.createdAt === "string" ? last.createdAt : toIsoString(last.createdAt),
                )
              : null;

          return jsonResponse({
            items: page.map((r) => ({
              id: r.id,
              actorId: r.actorId ?? null,
              actorRole: r.actorRole ?? null,
              action: r.action,
              tenantId: r.tenantId ?? null,
              siteId: r.siteId ?? null,
              targetType: r.targetType,
              targetId: r.targetId ?? null,
              result: r.result,
              reason: r.reason ?? null,
              targetSnapshot: safeParseJsonObject(r.targetSnapshotJson),
              createdAt: toIsoString(r.createdAt),
            })),
            nextCursor,
            hasMore,
            limit,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    ...buildLifecycleEndpoints(options),
    ...buildP5Endpoints(options),
  };
}

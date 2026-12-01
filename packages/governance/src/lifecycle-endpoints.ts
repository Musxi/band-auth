/**
 * P3 账号生命周期、终端用户自助中心、用户治理与安全事件回执端点（PLAN v1.6 P3）。
 *
 * 端点族：
 * - /platform/account/*        终端用户自助中心（FR-B09, FR-B37a, FR-B45, FR-B57）
 * - /platform/users/*          全局封禁、租户阻断与用户检索（FR-B28, FR-B31, FR-B47）
 * - /platform/tombstones       365 天多标识符墓碑脱敏查询（FR-B09）
 * - /platform/sessions/*       后台活跃会话查看与强制下线（FR-B07, FR-B28, FR-B42）
 * - /platform/events/outbox/*  安全事件 Outbox 队列、回执筛选与手动一键重投（FR-B16, FR-B43）
 */
import { createAuthEndpoint, NO_STORE_HEADERS } from "@better-auth/core/api";
import {
  isAppError,
  normalizeAppName,
  AppError,
  type TombstoneIdentifierType,
  type AppErrorCode,
} from "@idp/contracts";
import { writeAuditLog } from "./audit.ts";
import {
  buildTotpUri,
  computeTombstoneHmac,
  encryptTotpSecret,
  formatBase32TwoFactorSecret,
  generateBackupCodes,
  generateHighEntropySecret,
  generateTotpSecret,
  isSyntheticEmailAddress,
  sha256Base64Url,
} from "./crypto.ts";
import {
  activatePendingMemberships,
  DEFAULT_DELETION_COOLING_OFF_DAYS,
  enqueueUserSecurityEvents,
  getTombstoneSecret,
  isIdentifierTombstoned,
  revokeUserAccessTokens,
  revokeUserSessionsInD1,
} from "./lifecycle.ts";
import {
  assertAdminWriteSecurity,
  canAccessTenant,
  getClientIp,
  recordStepUp,
  resolveActorAccess,
  resolveAuthenticatedSession,
  toEpochMs,
  toIsoString,
  validateWriteOrigin,
  verifyUserTotp,
  type ActorAccess,
  type AuthenticatedContext,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyEndpointCtx = any;

const ERROR_STATUS_MAP: Record<AppErrorCode, number> = {
  invalid_request: 400,
  invalid_redirect_uri: 400,
  preview_config_mismatch: 400,
  preview_not_verified: 400,
  sub_scope_not_allowed: 400,
  reserved_email_domain: 400,
  unauthorized: 401,
  forbidden: 403,
  invalid_origin: 403,
  client_management_forbidden: 403,
  tenant_mismatch: 403,
  site_mismatch: 403,
  email_domain_not_allowed: 403,
  identity_tombstoned: 403,
  tenant_blocked: 403,
  two_factor_required: 403,
  step_up_required: 403,
  not_found: 404,
  conflict: 409,
  account_deleting: 409,
  email_conflict_requires_confirmation: 409,
  last_login_method_cannot_unlink: 409,
  login_method_disabled: 403,
  wechat_unionid_missing: 403,
  account_claim_required: 409,
  captcha_failed: 400,
  password_compromised: 400,
  anonymous_platform_only: 403,
  sms_cooldown: 429,
  sms_daily_limit: 429,
  rate_limited: 429,
  internal_error: 500,
};

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      ...NO_STORE_HEADERS,
    },
  });
}

function errorResponse(err: unknown): Response {
  if (isAppError(err)) {
    return jsonResponse(err.toBody(), ERROR_STATUS_MAP[err.code] ?? 500);
  }
  const fallback = new AppError("internal_error", "平台生命周期接口内部错误");
  return jsonResponse(fallback.toBody(), 500);
}

function getAdapter(ctx: AnyEndpointCtx): GenericAdapter {
  return ctx.context.adapter as GenericAdapter;
}

function getAppSecret(ctx: AnyEndpointCtx, options: GovernancePluginOptions): string {
  return options.appSecret || String(ctx.context.secret || "");
}

function getBaseUrl(ctx: AnyEndpointCtx, options: GovernancePluginOptions): string {
  return (options.baseUrl || String(ctx.context.baseURL || "https://auth.api.band")).replace(/\/$/, "");
}

function getRequestHeaders(ctx: AnyEndpointCtx): Headers {
  if (ctx.headers instanceof Headers) return ctx.headers;
  if (ctx.request instanceof Request) return ctx.request.headers;
  return new Headers();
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

async function requireUserSession(
  ctx: AnyEndpointCtx,
  options: GovernancePluginOptions,
  requireOrigin = false,
): Promise<AuthenticatedContext> {
  if (requireOrigin) {
    const check = validateWriteOrigin(getRequestHeaders(ctx), options, ctx.request?.url);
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

async function requireAdminWrite(params: {
  ctx: AnyEndpointCtx;
  options: GovernancePluginOptions;
  action: string;
  targetType: string;
  targetId?: string | null;
  tenantId?: string | null;
  requireStepUp: boolean;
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
      action: params.action,
      tenantId: params.tenantId ?? null,
      targetType: params.targetType,
      targetId: params.targetId ?? null,
      result: "denied",
      reason: originCheck.reason,
      ipAddress,
    });
    throw new AppError("invalid_origin", "写请求来源校验失败");
  }

  const authCtx = await resolveAuthenticatedSession(ctx);
  if (!authCtx) {
    throw new AppError("unauthorized", "请先登录管理员账号");
  }
  const actor = await resolveActorAccess(adapter, authCtx.user);

  if (!params.checkRole(actor)) {
    await writeAuditLog(adapter, {
      actorId: actor.userId,
      actorRole: actor.effectiveRole,
      action: params.action,
      tenantId: params.tenantId ?? null,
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
      requireStepUp: params.requireStepUp,
      totpCode: params.totpCode,
      appSecret: getAppSecret(ctx, options),
    });
  } catch (err) {
    await writeAuditLog(adapter, {
      actorId: actor.userId,
      actorRole: actor.effectiveRole,
      action: params.action,
      tenantId: params.tenantId ?? null,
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

interface AccountRow {
  id: string;
  accountId: string;
  providerId: string;
  userId: string;
  password?: string | null;
  createdAt: Date | string;
}

function isUsableLoginMethod(acc: AccountRow): boolean {
  if (acc.providerId === "credential") {
    return typeof acc.password === "string" && acc.password.length > 0;
  }
  return Boolean(acc.providerId && acc.accountId);
}

/**
 * 校验冲突目标账号是否允许参与自助合并（防封禁洗白、防破坏租户/站点管理员角色、防合并冷静期账号）。
 */
async function assertConflictAccountMergeable(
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

const PROVIDER_LABELS: Record<string, string> = {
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

export function buildLifecycleEndpoints(options: GovernancePluginOptions = {}) {
  const pairwiseSecret = options.pairwiseSecret || "";
  const coolingOffDays = options.deletionCoolingOffDays ?? DEFAULT_DELETION_COOLING_OFF_DAYS;

  return {
    // =========================================================================
    // A. 终端用户自助中心（/platform/account/*，FR-B45 / FR-B37a / FR-B09）
    // =========================================================================

    getAccountProfile: createAuthEndpoint(
      "/platform/account/profile",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, false);
          const adapter = getAdapter(ctx);
          const userId = authCtx.user.id;

          const [accounts, sessions, grants, consents, memberships, deletionRow, emailChanges, sites, tenants] =
            await Promise.all([
              adapter.findMany<AccountRow>({
                model: "account",
                where: [{ field: "userId", value: userId }],
                limit: 50,
              }),
              adapter.findMany<{
                id: string;
                ipAddress?: string | null;
                userAgent?: string | null;
                createdAt: Date | string;
                expiresAt: Date | string;
              }>({
                model: "session",
                where: [{ field: "userId", value: userId }],
                limit: 100,
              }),
              adapter.findMany<{
                id: string;
                siteId: string;
                status: string;
                grantedAt: Date | string;
                revokedAt?: Date | string | null;
              }>({
                model: "cidSiteGrant",
                where: [{ field: "userId", value: userId }],
                limit: 100,
              }),
              adapter.findMany<{
                id: string;
                clientId: string;
                scopes: string;
                createdAt: Date | string;
              }>({
                model: "oauthConsent",
                where: [{ field: "userId", value: userId }],
                limit: 100,
              }),
              adapter.findMany<{
                id: string;
                tenantId: string;
                status: string;
                joinedAt?: Date | string | null;
              }>({
                model: "cidTenantMembership",
                where: [{ field: "userId", value: userId }],
                limit: 100,
              }),
              adapter.findOne<{
                id: string;
                status: string;
                reason?: string | null;
                requestedAt: Date | string;
                scheduledDeleteAt: Date | string;
                cancelledAt?: Date | string | null;
              }>({
                model: "cidAccountDeletionRequest",
                where: [{ field: "userId", value: userId }],
              }),
              adapter.findMany<{
                id: string;
                currentEmail: string;
                newEmail: string;
                status: string;
                expiresAt: Date | string;
                createdAt: Date | string;
              }>({
                model: "cidEmailChangeRequest",
                where: [{ field: "userId", value: userId }],
                limit: 20,
              }),
              adapter.findMany<{
                id: string;
                tenantId: string;
                clientId: string;
                displayName: string;
                domain?: string | null;
              }>({ model: "cidTenantSite", limit: 500 }),
              adapter.findMany<{ id: string; name: string; slug: string }>({
                model: "cidTenant",
                limit: 200,
              }),
            ]);

          const siteById = new Map(sites.map((s) => [s.id, s]));
          const siteByClientId = new Map(sites.map((s) => [s.clientId, s]));
          const tenantById = new Map(tenants.map((t) => [t.id, t]));

          const synthetic = isSyntheticEmailAddress(authCtx.user.email);
          const usableAccounts = accounts.filter(isUsableLoginMethod);
          const methods = usableAccounts.map((acc) => ({
            id: acc.id,
            providerId: acc.providerId,
            accountId:
              acc.providerId === "credential"
                ? synthetic
                  ? "未绑定真实邮箱"
                  : authCtx.user.email
                : acc.accountId,
            label: PROVIDER_LABELS[acc.providerId] ?? acc.providerId,
            canUnlink: usableAccounts.length > 1,
            createdAt: toIsoString(acc.createdAt),
          }));

          const nowMs = Date.now();
          const activeSessions = sessions
            .filter((s) => toEpochMs(s.expiresAt) > nowMs)
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))
            .map((s) => ({
              id: s.id,
              isCurrent: s.id === authCtx.session.id,
              ipAddress: s.ipAddress ?? null,
              userAgent: s.userAgent ?? null,
              createdAt: toIsoString(s.createdAt),
              expiresAt: toIsoString(s.expiresAt),
            }));

          // 合并 cidSiteGrant 与 oauthConsent 为已授权站点列表
          const authorizedMap = new Map<
            string,
            {
              siteId: string;
              clientId: string;
              displayName: string;
              domain: string | null;
              tenantName: string | null;
              grantedAt: string;
            }
          >();
          for (const g of grants) {
            if (g.status !== "active" || g.revokedAt) continue;
            const site = siteById.get(g.siteId);
            if (!site) continue;
            authorizedMap.set(site.id, {
              siteId: site.id,
              clientId: site.clientId,
              displayName: site.displayName,
              domain: site.domain ?? null,
              tenantName: tenantById.get(site.tenantId)?.name ?? null,
              grantedAt: toIsoString(g.grantedAt),
            });
          }
          for (const c of consents) {
            const site = siteByClientId.get(c.clientId);
            if (!site || authorizedMap.has(site.id)) continue;
            authorizedMap.set(site.id, {
              siteId: site.id,
              clientId: site.clientId,
              displayName: site.displayName,
              domain: site.domain ?? null,
              tenantName: tenantById.get(site.tenantId)?.name ?? null,
              grantedAt: toIsoString(c.createdAt),
            });
          }

          const pendingEmailChange = emailChanges
            .filter(
              (r) =>
                (r.status === "pending" || r.status === "conflict_pending") &&
                toEpochMs(r.expiresAt) > nowMs,
            )
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))[0];

          return jsonResponse({
            user: {
              id: authCtx.user.id,
              name: authCtx.user.name,
              email: synthetic ? null : authCtx.user.email,
              isSyntheticEmail: synthetic,
              emailVerified: Boolean(authCtx.user.emailVerified),
              twoFactorEnabled: Boolean(authCtx.user.twoFactorEnabled),
              role: authCtx.user.role ?? "user",
            },
            methods,
            sessions: activeSessions,
            authorizedSites: [...authorizedMap.values()],
            memberships: memberships.map((m) => ({
              id: m.id,
              tenantId: m.tenantId,
              tenantName: tenantById.get(m.tenantId)?.name ?? m.tenantId,
              tenantSlug: tenantById.get(m.tenantId)?.slug ?? "",
              status: m.status,
              joinedAt: m.joinedAt ? toIsoString(m.joinedAt) : null,
            })),
            deletionRequest:
              deletionRow && deletionRow.status === "cooling_down"
                ? {
                    id: deletionRow.id,
                    status: deletionRow.status,
                    reason: deletionRow.reason ?? null,
                    requestedAt: toIsoString(deletionRow.requestedAt),
                    scheduledDeleteAt: toIsoString(deletionRow.scheduledDeleteAt),
                  }
                : null,
            pendingEmailChange: pendingEmailChange
              ? {
                  id: pendingEmailChange.id,
                  currentEmail: pendingEmailChange.currentEmail,
                  newEmail: pendingEmailChange.newEmail,
                  status: pendingEmailChange.status,
                  requiresMergeConfirmation: pendingEmailChange.status === "conflict_pending",
                  expiresAt: toIsoString(pendingEmailChange.expiresAt),
                  createdAt: toIsoString(pendingEmailChange.createdAt),
                }
              : null,
            passkey: {
              enabled: Boolean(options.capabilities?.passkey),
              stageHint: options.capabilities?.passkey
                ? "您可在本页面绑定、查看与删除 Passkey 通行密钥；支持使用邮箱密码与 2FA 恢复访问。"
                : "Passkey 通行密钥能力尚未在当前环境变量启用，可启用 TOTP 双因素认证。",
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateAccountProfile: createAuthEndpoint(
      "/platform/account/profile",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const name = typeof body.name === "string" ? body.name.trim() : "";

          if (!name || name.length > 80) {
            throw new AppError("invalid_request", "显示名称长度必须为 1–80 个字符");
          }

          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { name, updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.profile.update",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { name },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            updated: true,
            user: { id: authCtx.user.id, name },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    changeAccountPassword: createAuthEndpoint(
      "/platform/account/change-password",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const currentPassword = typeof body.currentPassword === "string" ? body.currentPassword : "";
          const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";

          if (newPassword.length < 12 || newPassword.length > 128) {
            throw new AppError("invalid_request", "新密码长度必须为 12–128 位");
          }

          const credAccount = await adapter.findOne<AccountRow>({
            model: "account",
            where: [
              { field: "userId", value: authCtx.user.id },
              { field: "providerId", value: "credential" },
            ],
          });
          if (!credAccount || !credAccount.password) {
            throw new AppError("invalid_request", "当前账号尚未设置本地密码");
          }

          const passwordHelper = ctx.context.password as {
            verify: (args: { hash: string; password: string }) => Promise<boolean>;
            hash: (password: string) => Promise<string>;
          };
          const matched = await passwordHelper.verify({
            hash: credAccount.password,
            password: currentPassword,
          });
          if (!matched) {
            throw new AppError("forbidden", "当前密码不正确");
          }

          const nextHash = await passwordHelper.hash(newPassword);
          await adapter.update({
            model: "account",
            where: [{ field: "id", value: credAccount.id }],
            update: { password: nextHash, updatedAt: new Date() },
          });

          // 改密强制使其他设备会话失效（保留当前会话），撤销 OAuth token 并写 outbox（省略 sid）
          const revokedOtherSessions = await revokeUserSessionsInD1(
            adapter,
            authCtx.user.id,
            authCtx.session.id,
          );
          await revokeUserAccessTokens(adapter, authCtx.user.id);
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId: authCtx.user.id,
            eventType: "password_changed",
            pairwiseSecret,
            reason: "user_password_changed",
          });

          // 先写不可篡改改密审计，确保即使通知邮件发送异常也不丢失改密安全审计记录
          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.password.change",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: {
              revokedOtherSessions,
              outboxEventsEnqueued: outboxIds.length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          if (options.mailer && !isSyntheticEmailAddress(authCtx.user.email)) {
            await options.mailer.send({
              to: authCtx.user.email,
              template: "password_changed_notice",
              data: { userName: authCtx.user.name },
            });
          }

          return jsonResponse({
            changed: true,
            revokedOtherSessions,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    requestAccountEmailChange: createAuthEndpoint(
      "/platform/account/email/request-change",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const rawNewEmail = typeof body.newEmail === "string" ? body.newEmail.trim().toLowerCase() : "";

          if (!rawNewEmail || !EMAIL_FORMAT_RE.test(rawNewEmail)) {
            throw new AppError("invalid_request", "请输入有效的新邮箱地址");
          }
          if (isSyntheticEmailAddress(rawNewEmail)) {
            throw new AppError(
              "reserved_email_domain",
              "不允许使用平台保留合成邮箱域（@no-reply.idp.internal）",
            );
          }
          if (rawNewEmail === authCtx.user.email.trim().toLowerCase()) {
            throw new AppError("invalid_request", "新邮箱不能与当前邮箱相同");
          }

          // 墓碑防复活检查
          const tombstoneSecret = getTombstoneSecret(options, getAppSecret(ctx, options));
          const tomb = await isIdentifierTombstoned(adapter, {
            identifierType: "email",
            rawValue: rawNewEmail,
            secret: tombstoneSecret,
          });
          if (tomb.tombstoned) {
            throw new AppError("identity_tombstoned", "该邮箱处于 365 天注销墓碑保护期，暂不可使用");
          }

          const existingOwner = await adapter.findOne<{
            id: string;
            email: string;
            name: string;
            role?: string | null;
            banned?: boolean | number | null;
          }>({
            model: "user",
            where: [{ field: "email", value: rawNewEmail }],
          });

          const plainToken = generateHighEntropySecret("emc", 24);
          const tokenHash = await sha256Base64Url(plainToken);
          const now = new Date();
          const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);
          const baseUrl = getBaseUrl(ctx, options);

          if (existingOwner && existingOwner.id !== authCtx.user.id) {
            // 撞库不静默覆盖！必须进入本人确认合并流程（FR-B37a / FR-B62），且严禁合并封禁/管理员/冷静期账号
            await assertConflictAccountMergeable(
              adapter,
              existingOwner,
              authCtx.user.id,
              getClientIp(getRequestHeaders(ctx)),
            );
            const reqRow = await adapter.create<{ id: string }>({
              model: "cidEmailChangeRequest",
              data: {
                userId: authCtx.user.id,
                currentEmail: authCtx.user.email,
                newEmail: rawNewEmail,
                conflictUserId: existingOwner.id,
                tokenHash,
                status: "conflict_pending",
                expiresAt,
                createdAt: now,
                confirmedAt: null,
              },
            });

            if (options.mailer) {
              await options.mailer.send({
                to: rawNewEmail,
                template: "email_change_verify",
                data: {
                  userName: existingOwner.name || authCtx.user.name,
                  newEmail: rawNewEmail,
                  code: plainToken,
                  url: `${baseUrl}/account?merge_token=${encodeURIComponent(plainToken)}`,
                  conflictMerge: true,
                  expiresMinutes: 30,
                },
              });
            }

            await writeAuditLog(adapter, {
              actorId: authCtx.user.id,
              actorRole: "user",
              action: "account.email.change_conflict",
              targetType: "user",
              targetId: authCtx.user.id,
              result: "denied",
              reason: "email_conflict_requires_confirmation",
              snapshot: { requestId: reqRow.id, conflictUserId: existingOwner.id },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });

            return jsonResponse(
              {
                error: "email_conflict_requires_confirmation",
                errorDescription:
                  "目标邮箱已被其他账号使用，平台不会静默覆盖。已向目标邮箱发送本人确认合并口令，请完成本人确认合并流程。",
                requestId: reqRow.id,
                requiresMergeConfirmation: true,
                expiresAt: expiresAt.toISOString(),
              },
              409,
            );
          }

          // 正常改邮箱流程：发送验证邮件到新邮箱
          const reqRow = await adapter.create<{ id: string }>({
            model: "cidEmailChangeRequest",
            data: {
              userId: authCtx.user.id,
              currentEmail: authCtx.user.email,
              newEmail: rawNewEmail,
              conflictUserId: null,
              tokenHash,
              status: "pending",
              expiresAt,
              createdAt: now,
              confirmedAt: null,
            },
          });

          if (options.mailer) {
            await options.mailer.send({
              to: rawNewEmail,
              template: "email_change_verify",
              data: {
                userName: authCtx.user.name,
                newEmail: rawNewEmail,
                code: plainToken,
                url: `${baseUrl}/account?email_change_token=${encodeURIComponent(plainToken)}`,
                conflictMerge: false,
                expiresMinutes: 30,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.email.change_request",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { requestId: reqRow.id },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            status: "pending",
            requestId: reqRow.id,
            expiresAt: expiresAt.toISOString(),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    confirmAccountEmailChange: createAuthEndpoint(
      "/platform/account/email/confirm-change",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const token = typeof body.token === "string" ? body.token.trim() : "";
          if (!token) {
            throw new AppError("invalid_request", "请提供邮箱更改确认令牌");
          }

          const tokenHash = await sha256Base64Url(token);
          const reqRow = await adapter.findOne<{
            id: string;
            userId: string;
            currentEmail: string;
            newEmail: string;
            status: string;
            expiresAt: Date | string;
          }>({
            model: "cidEmailChangeRequest",
            where: [{ field: "tokenHash", value: tokenHash }],
          });

          if (!reqRow || reqRow.userId !== authCtx.user.id) {
            throw new AppError("not_found", "邮箱更改确认令牌无效");
          }
          if (reqRow.status === "conflict_pending") {
            throw new AppError(
              "email_conflict_requires_confirmation",
              "该邮箱存在撞库冲突，请走本人确认合并接口（confirm-merge）",
            );
          }
          if (reqRow.status !== "pending") {
            throw new AppError("conflict", "该邮箱更改请求已处理或已取消");
          }
          if (toEpochMs(reqRow.expiresAt) <= Date.now()) {
            await adapter.update({
              model: "cidEmailChangeRequest",
              where: [{ field: "id", value: reqRow.id }],
              update: { status: "expired" },
            });
            throw new AppError("invalid_request", "确认令牌已过期，请重新发起改邮箱申请");
          }

          // 二次防并发撞库校验
          const conflictNow = await adapter.findOne<{ id: string }>({
            model: "user",
            where: [{ field: "email", value: reqRow.newEmail }],
          });
          if (conflictNow && conflictNow.id !== authCtx.user.id) {
            throw new AppError(
              "email_conflict_requires_confirmation",
              "目标邮箱已被其他账号占用，请重新走本人确认合并流程",
            );
          }

          const now = new Date();
          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { email: reqRow.newEmail, emailVerified: true, updatedAt: now },
          });
          await activatePendingMemberships(adapter, authCtx.user.id);
          await adapter.update({
            model: "cidEmailChangeRequest",
            where: [{ field: "id", value: reqRow.id }],
            update: { status: "confirmed", confirmedAt: now },
          });

          if (options.mailer && !isSyntheticEmailAddress(reqRow.currentEmail)) {
            await options.mailer.send({
              to: reqRow.currentEmail,
              template: "email_changed_notice",
              data: { userName: authCtx.user.name, newEmail: reqRow.newEmail },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.email.changed",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { requestId: reqRow.id },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            changed: true,
            email: reqRow.newEmail,
            emailVerified: true,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    confirmAccountEmailMerge: createAuthEndpoint(
      "/platform/account/email/confirm-merge",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const token = typeof body.token === "string" ? body.token.trim() : "";
          const confirmMerge = body.confirmMerge === true;

          if (!token || !confirmMerge) {
            throw new AppError("invalid_request", "本人确认合并必须提供有效令牌并显式勾选确认（confirmMerge=true）");
          }

          const tokenHash = await sha256Base64Url(token);
          const reqRow = await adapter.findOne<{
            id: string;
            userId: string;
            currentEmail: string;
            newEmail: string;
            conflictUserId?: string | null;
            status: string;
            expiresAt: Date | string;
          }>({
            model: "cidEmailChangeRequest",
            where: [{ field: "tokenHash", value: tokenHash }],
          });

          if (!reqRow || reqRow.userId !== authCtx.user.id || reqRow.status !== "conflict_pending") {
            throw new AppError("not_found", "本人合并确认令牌无效或已失效");
          }
          if (toEpochMs(reqRow.expiresAt) <= Date.now()) {
            await adapter.update({
              model: "cidEmailChangeRequest",
              where: [{ field: "id", value: reqRow.id }],
              update: { status: "expired" },
            });
            throw new AppError("invalid_request", "合并确认令牌已过期");
          }

          const conflictUserId = reqRow.conflictUserId;
          if (!conflictUserId) {
            throw new AppError("invalid_request", "缺少冲突目标账号信息");
          }

          const conflictUser = await adapter.findOne<{
            id: string;
            email: string;
            role?: string | null;
            banned?: boolean | number | null;
          }>({
            model: "user",
            where: [{ field: "id", value: conflictUserId }],
          });
          if (conflictUser) {
            // TOCTOU 防护：合并执行瞬间再次复核封禁、管理员与注销冷静期状态
            await assertConflictAccountMergeable(
              adapter,
              conflictUser,
              authCtx.user.id,
              getClientIp(getRequestHeaders(ctx)),
            );
          }

          // 二次检查目标邮箱当前归属，防止并发改邮箱导致第三方冲突或数据库唯一约束 500
          const currentEmailOwner = await adapter.findOne<{ id: string }>({
            model: "user",
            where: [{ field: "email", value: reqRow.newEmail }],
          });
          if (
            currentEmailOwner &&
            currentEmailOwner.id !== authCtx.user.id &&
            currentEmailOwner.id !== conflictUser?.id
          ) {
            throw new AppError("conflict", "目标邮箱归属已发生变化，请重新发起更改邮箱申请");
          }

          const now = new Date();
          if (conflictUser) {
            // 将冲突账号上的非重复第三方登录方式迁移到当前主账号，再释放冲突账号邮箱
            const [primaryAccounts, secondaryAccounts] = await Promise.all([
              adapter.findMany<AccountRow>({
                model: "account",
                where: [{ field: "userId", value: authCtx.user.id }],
                limit: 50,
              }),
              adapter.findMany<AccountRow>({
                model: "account",
                where: [{ field: "userId", value: conflictUser.id }],
                limit: 50,
              }),
            ]);
            const existingProviders = new Set(primaryAccounts.map((a) => a.providerId));
            for (const sec of secondaryAccounts) {
              if (!existingProviders.has(sec.providerId)) {
                await adapter.update({
                  model: "account",
                  where: [{ field: "id", value: sec.id }],
                  update: { userId: authCtx.user.id, updatedAt: now },
                });
                existingProviders.add(sec.providerId);
              }
            }

            // 迁移租户成员关系：若被合并账号在某租户为 suspended，严格继承阻断状态防止合并洗白！
            const secondaryMemberships = await adapter.findMany<{
              id: string;
              tenantId: string;
              status: string;
              joinedAt?: Date | string | null;
              removedAt?: Date | string | null;
            }>({
              model: "cidTenantMembership",
              where: [{ field: "userId", value: conflictUser.id }],
              limit: 100,
            });
            for (const m of secondaryMemberships) {
              const primaryMem = await adapter.findOne<{ id: string; status: string }>({
                model: "cidTenantMembership",
                where: [
                  { field: "tenantId", value: m.tenantId },
                  { field: "userId", value: authCtx.user.id },
                ],
              });
              if (!primaryMem) {
                await adapter.create({
                  model: "cidTenantMembership",
                  data: {
                    tenantId: m.tenantId,
                    userId: authCtx.user.id,
                    status: m.status,
                    joinedAt: m.joinedAt ?? now,
                    removedAt: m.status === "suspended" ? (m.removedAt ?? now) : null,
                  },
                });
              } else if (m.status === "suspended" && primaryMem.status !== "suspended") {
                await adapter.update({
                  model: "cidTenantMembership",
                  where: [{ field: "id", value: primaryMem.id }],
                  update: { status: "suspended", removedAt: m.removedAt ?? now },
                });
              }
            }

            // 迁移被合并账号上生效中的站点级阻断（cidClientUserBlock），防止合并洗白站点阻断
            const secondaryBlocks = await adapter.findMany<{
              clientId: string;
              blockedBy: string;
              reason?: string | null;
              revokedAt?: Date | string | null;
            }>({
              model: "cidClientUserBlock",
              where: [{ field: "userId", value: conflictUser.id }],
              limit: 100,
            });
            for (const blk of secondaryBlocks) {
              if (blk.revokedAt) continue;
              const existingPrimaryBlock = await adapter.findOne<{ id: string }>({
                model: "cidClientUserBlock",
                where: [
                  { field: "clientId", value: blk.clientId },
                  { field: "userId", value: authCtx.user.id },
                ],
              });
              if (existingPrimaryBlock) {
                await adapter.update({
                  model: "cidClientUserBlock",
                  where: [{ field: "id", value: existingPrimaryBlock.id }],
                  update: { blockedBy: blk.blockedBy, reason: blk.reason ?? "merged_account_block", revokedAt: null },
                });
              } else {
                await adapter.create({
                  model: "cidClientUserBlock",
                  data: {
                    clientId: blk.clientId,
                    userId: authCtx.user.id,
                    blockedBy: blk.blockedBy,
                    reason: blk.reason ?? "merged_account_block",
                    createdAt: now,
                    revokedAt: null,
                  },
                });
              }
            }

            // 先向被合并账号关联站点入队 account_deleted 安全登出事件（省略 sid），再清理会话与旧壳账号
            await enqueueUserSecurityEvents(adapter, {
              userId: conflictUser.id,
              eventType: "account_deleted",
              pairwiseSecret,
              reason: "account_merged_by_owner",
            });
            await revokeUserSessionsInD1(adapter, conflictUser.id);
            await revokeUserAccessTokens(adapter, conflictUser.id);
            await adapter.delete({
              model: "user",
              where: [{ field: "id", value: conflictUser.id }],
            });
          }

          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { email: reqRow.newEmail, emailVerified: true, updatedAt: now },
          });
          await activatePendingMemberships(adapter, authCtx.user.id);
          await adapter.update({
            model: "cidEmailChangeRequest",
            where: [{ field: "id", value: reqRow.id }],
            update: { status: "confirmed", confirmedAt: now },
          });

          if (options.mailer && !isSyntheticEmailAddress(reqRow.currentEmail)) {
            await options.mailer.send({
              to: reqRow.currentEmail,
              template: "email_changed_notice",
              data: { userName: authCtx.user.name, newEmail: reqRow.newEmail },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.email.merge_confirmed",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { requestId: reqRow.id, mergedUserId: conflictUserId },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            merged: true,
            email: reqRow.newEmail,
            emailVerified: true,
            mergedUserId: conflictUserId,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    unlinkAccountMethod: createAuthEndpoint(
      "/platform/account/methods/unlink",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const targetAccountId = typeof body.accountId === "string" ? body.accountId.trim() : "";
          const targetProviderId = typeof body.providerId === "string" ? body.providerId.trim() : "";

          if (!targetAccountId && !targetProviderId) {
            throw new AppError("invalid_request", "请指定要解绑的登录方式（accountId 或 providerId）");
          }

          const accounts = await adapter.findMany<AccountRow>({
            model: "account",
            where: [{ field: "userId", value: authCtx.user.id }],
            limit: 50,
          });
          const usable = accounts.filter(isUsableLoginMethod);
          const target = usable.find(
            (a) =>
              (targetAccountId && a.id === targetAccountId) ||
              (targetProviderId && a.providerId === targetProviderId),
          );

          if (!target) {
            throw new AppError("not_found", "未找到对应的已绑定登录方式");
          }

          // FR-B37a / FR-B62：解绑防锁死
          if (usable.length <= 1) {
            await writeAuditLog(adapter, {
              actorId: authCtx.user.id,
              actorRole: "user",
              action: "account.method.unlink",
              targetType: "account",
              targetId: target.id,
              result: "denied",
              reason: "last_login_method_cannot_unlink",
              snapshot: { providerId: target.providerId },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            throw new AppError(
              "last_login_method_cannot_unlink",
              "至少必须保留一种可用登录方式，不能解绑最后一种登录方式",
            );
          }

          await adapter.delete({
            model: "account",
            where: [{ field: "id", value: target.id }],
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.method.unlink",
            targetType: "account",
            targetId: target.id,
            result: "success",
            snapshot: { providerId: target.providerId, remainingMethods: usable.length - 1 },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            unlinked: true,
            providerId: target.providerId,
            remainingMethods: usable.length - 1,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    revokeAccountSession: createAuthEndpoint(
      "/platform/account/sessions/:sessionId/revoke",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const sessionId = readParam(ctx, "sessionId");

          const target = await adapter.findOne<{ id: string; userId: string }>({
            model: "session",
            where: [{ field: "id", value: sessionId }],
          });
          if (!target || target.userId !== authCtx.user.id) {
            throw new AppError("not_found", "会话不存在或无权操作");
          }

          await adapter.delete({
            model: "session",
            where: [{ field: "id", value: sessionId }],
          });

          // 单会话撤销：带 sid 写 outbox（FR-B42）
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId: authCtx.user.id,
            eventType: "session_revoked",
            pairwiseSecret,
            sid: sessionId,
            reason: "user_session_revoked",
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.session.revoke",
            targetType: "session",
            targetId: sessionId,
            result: "success",
            snapshot: { outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            revoked: true,
            sessionId,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    revokeAccountGrant: createAuthEndpoint(
      "/platform/account/grants/:siteId/revoke",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const siteIdOrClientId = readParam(ctx, "siteId");

          let site = await adapter.findOne<{ id: string; tenantId: string; clientId: string; displayName: string }>({
            model: "cidTenantSite",
            where: [{ field: "id", value: siteIdOrClientId }],
          });
          if (!site) {
            site = await adapter.findOne<{ id: string; tenantId: string; clientId: string; displayName: string }>({
              model: "cidTenantSite",
              where: [{ field: "clientId", value: siteIdOrClientId }],
            });
          }
          if (!site) {
            throw new AppError("not_found", "目标站点不存在");
          }

          const now = new Date();
          const grant = await adapter.findOne<{ id: string }>({
            model: "cidSiteGrant",
            where: [
              { field: "siteId", value: site.id },
              { field: "userId", value: authCtx.user.id },
            ],
          });
          if (grant) {
            await adapter.update({
              model: "cidSiteGrant",
              where: [{ field: "id", value: grant.id }],
              update: { status: "revoked", revokedAt: now },
            });
          }

          const consents = await adapter.findMany<{ id: string }>({
            model: "oauthConsent",
            where: [
              { field: "clientId", value: site.clientId },
              { field: "userId", value: authCtx.user.id },
            ],
            limit: 20,
          });
          for (const c of consents) {
            await adapter.delete({ model: "oauthConsent", where: [{ field: "id", value: c.id }] });
          }

          await revokeUserAccessTokens(adapter, authCtx.user.id, site.clientId);

          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId: authCtx.user.id,
            eventType: "authorization_revoked",
            pairwiseSecret,
            clientId: site.clientId,
            reason: "user_revoked_site_grant",
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.grant.revoke",
            tenantId: site.tenantId,
            siteId: site.id,
            targetType: "site",
            targetId: site.id,
            result: "success",
            snapshot: { clientId: site.clientId, outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            revoked: true,
            siteId: site.id,
            clientId: site.clientId,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    requestAccountDeletion: createAuthEndpoint(
      "/platform/account/deletion/request",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 200) : "";

          const existing = await adapter.findOne<{
            id: string;
            status: string;
            scheduledDeleteAt: Date | string;
          }>({
            model: "cidAccountDeletionRequest",
            where: [{ field: "userId", value: authCtx.user.id }],
          });

          if (existing && existing.status === "cooling_down") {
            throw new AppError("account_deleting", "该账号已处于注销冷静期中");
          }

          const now = new Date();
          const scheduledDeleteAt = new Date(now.getTime() + coolingOffDays * 24 * 60 * 60 * 1000);

          let reqId = existing?.id ?? "";
          if (existing) {
            await adapter.update({
              model: "cidAccountDeletionRequest",
              where: [{ field: "id", value: existing.id }],
              update: {
                status: "cooling_down",
                reason: reason || null,
                requestedAt: now,
                scheduledDeleteAt,
                cancelledAt: null,
                completedAt: null,
              },
            });
          } else {
            const created = await adapter.create<{ id: string }>({
              model: "cidAccountDeletionRequest",
              data: {
                userId: authCtx.user.id,
                status: "cooling_down",
                reason: reason || null,
                requestedAt: now,
                scheduledDeleteAt,
                cancelledAt: null,
                completedAt: null,
              },
            });
            reqId = created.id;
          }

          const baseUrl = getBaseUrl(ctx, options);
          if (options.mailer && !isSyntheticEmailAddress(authCtx.user.email)) {
            await options.mailer.send({
              to: authCtx.user.email,
              template: "account_deletion_requested",
              data: {
                userName: authCtx.user.name,
                scheduledDeleteAt: scheduledDeleteAt.toISOString(),
                cancelUrl: `${baseUrl}/account#deletion`,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.deletion.request",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            reason: reason || "user_requested",
            snapshot: {
              requestId: reqId,
              coolingOffDays,
              scheduledDeleteAt: scheduledDeleteAt.toISOString(),
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            status: "cooling_down",
            requestId: reqId,
            requestedAt: now.toISOString(),
            scheduledDeleteAt: scheduledDeleteAt.toISOString(),
            coolingOffDays,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    cancelAccountDeletion: createAuthEndpoint(
      "/platform/account/deletion/cancel",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);

          const existing = await adapter.findOne<{ id: string; status: string }>({
            model: "cidAccountDeletionRequest",
            where: [{ field: "userId", value: authCtx.user.id }],
          });
          if (!existing || existing.status !== "cooling_down") {
            throw new AppError("not_found", "当前没有可撤销的注销冷静期申请");
          }

          const now = new Date();
          await adapter.update({
            model: "cidAccountDeletionRequest",
            where: [{ field: "id", value: existing.id }],
            update: { status: "cancelled", cancelledAt: now },
          });

          if (options.mailer && !isSyntheticEmailAddress(authCtx.user.email)) {
            await options.mailer.send({
              to: authCtx.user.email,
              template: "account_deletion_cancelled",
              data: { userName: authCtx.user.name },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.deletion.cancel",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { requestId: existing.id },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            status: "cancelled",
            cancelledAt: now.toISOString(),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    setupAccount2fa: createAuthEndpoint(
      "/platform/account/2fa/setup",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);

          if (authCtx.user.twoFactorEnabled) {
            const code = typeof body.totpCode === "string" ? body.totpCode.trim() : "";
            const valid =
              code &&
              (await verifyUserTotp(adapter, authCtx.user.id, code, getAppSecret(ctx, options), {
                requireVerified: true,
                twoFactorCrypto: options.twoFactorCrypto,
              }));
            if (!valid) {
              throw new AppError("step_up_required", "重置 2FA 密钥前请先验证当前 6 位 TOTP 动态码");
            }
          }

          const plainSecret = generateTotpSecret();
          const backupCodes = generateBackupCodes(8);
          const appSecret = getAppSecret(ctx, options);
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

          return jsonResponse({
            secret: plainSecret,
            otpauthUri: buildTotpUri({
              issuer: normalizeAppName(options.appName),
              accountName: isSyntheticEmailAddress(authCtx.user.email)
                ? authCtx.user.name || authCtx.user.id
                : authCtx.user.email,
              secret: plainSecret,
            }),
            backupCodes,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    verifyAccount2fa: createAuthEndpoint(
      "/platform/account/2fa/verify",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const code = typeof body.code === "string" ? body.code.trim() : "";

          const ok = await verifyUserTotp(adapter, authCtx.user.id, code, getAppSecret(ctx, options), {
            requireVerified: false,
            twoFactorCrypto: options.twoFactorCrypto,
          });
          if (!ok) {
            throw new AppError("invalid_request", "6 位 TOTP 验证码不正确或已过期");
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
          await recordStepUp(adapter, authCtx.session.id, authCtx.user.id);

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.2fa.enable",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ twoFactorEnabled: true });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    disableAccount2fa: createAuthEndpoint(
      "/platform/account/2fa/disable",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (actor.isAnyAdmin && options.requireAdmin2FA !== false) {
            throw new AppError("forbidden", "管理员账号受强制 2FA 策略保护，不能关闭双因素认证");
          }
          const body = await readJsonBody(ctx);
          const code = typeof body.code === "string" ? body.code.trim() : "";
          const valid = await verifyUserTotp(adapter, authCtx.user.id, code, getAppSecret(ctx, options), {
            requireVerified: true,
            twoFactorCrypto: options.twoFactorCrypto,
          });
          if (!valid) {
            throw new AppError("forbidden", "请输入当前有效的 6 位 TOTP 验证码以关闭 2FA");
          }

          await adapter.delete({
            model: "twoFactor",
            where: [{ field: "userId", value: authCtx.user.id }],
          });
          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { twoFactorEnabled: false, updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.2fa.disable",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ twoFactorEnabled: false });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // B. 管理员用户管理：全局用户池、全局封禁、租户阻断、墓碑查询（FR-B28 / FR-B47 / FR-B09）
    // =========================================================================

    listUsers: createAuthEndpoint(
      "/platform/users",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录");
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台级管理员可检索全局用户池");
          }

          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();
          const statusFilter = (readQueryParam(ctx, "status") ?? "").trim().toLowerCase();

          const [users, memberships, tenants, deletions, sessions] = await Promise.all([
            adapter.findMany<{
              id: string;
              name: string;
              email: string;
              emailVerified?: boolean | number;
              role?: string | null;
              banned?: boolean | number | null;
              banReason?: string | null;
              twoFactorEnabled?: boolean | number | null;
              createdAt: Date | string;
            }>({ model: "user", limit: 500 }),
            adapter.findMany<{
              id: string;
              tenantId: string;
              userId: string;
              status: string;
              joinedAt?: Date | string | null;
            }>({ model: "cidTenantMembership", limit: 1000 }),
            adapter.findMany<{ id: string; name: string; slug: string }>({
              model: "cidTenant",
              limit: 200,
            }),
            adapter.findMany<{
              id: string;
              userId: string;
              status: string;
              scheduledDeleteAt: Date | string;
            }>({ model: "cidAccountDeletionRequest", limit: 500 }),
            adapter.findMany<{ id: string; userId: string; expiresAt: Date | string }>({
              model: "session",
              limit: 1000,
            }),
          ]);

          const tenantMap = new Map(tenants.map((t) => [t.id, t]));
          const nowMs = Date.now();
          const activeSessionCount = new Map<string, number>();
          for (const s of sessions) {
            if (toEpochMs(s.expiresAt) > nowMs) {
              activeSessionCount.set(s.userId, (activeSessionCount.get(s.userId) ?? 0) + 1);
            }
          }
          const deletionByUser = new Map(
            deletions.filter((d) => d.status === "cooling_down").map((d) => [d.userId, d]),
          );
          const membershipsByUser = new Map<
            string,
            Array<{ tenantId: string; tenantName: string; tenantSlug: string; status: string }>
          >();
          for (const m of memberships) {
            const list = membershipsByUser.get(m.userId) ?? [];
            const t = tenantMap.get(m.tenantId);
            list.push({
              tenantId: m.tenantId,
              tenantName: t?.name ?? m.tenantId,
              tenantSlug: t?.slug ?? "",
              status: m.status,
            });
            membershipsByUser.set(m.userId, list);
          }

          let items = users
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))
            .map((u) => {
              const del = deletionByUser.get(u.id);
              const banned = Boolean(u.banned);
              const lifecycleStatus = banned ? "banned" : del ? "deleting" : "active";
              return {
                id: u.id,
                name: u.name,
                email: u.email,
                isSyntheticEmail: isSyntheticEmailAddress(u.email),
                emailVerified: Boolean(u.emailVerified),
                role: u.role ?? "user",
                banned,
                banReason: u.banReason ?? null,
                twoFactorEnabled: Boolean(u.twoFactorEnabled),
                lifecycleStatus,
                scheduledDeleteAt: del ? toIsoString(del.scheduledDeleteAt) : null,
                activeSessions: activeSessionCount.get(u.id) ?? 0,
                memberships: membershipsByUser.get(u.id) ?? [],
                createdAt: toIsoString(u.createdAt),
              };
            });

          if (q) {
            items = items.filter(
              (u) =>
                u.email.toLowerCase().includes(q) ||
                u.name.toLowerCase().includes(q) ||
                u.id.toLowerCase().includes(q),
            );
          }
          if (statusFilter && ["active", "banned", "deleting"].includes(statusFilter)) {
            items = items.filter((u) => u.lifecycleStatus === statusFilter);
          }

          return jsonResponse({ users: items, total: items.length });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    banUser: createAuthEndpoint(
      "/platform/users/:userId/ban",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { authCtx, actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.global.ban",
            targetType: "user",
            targetId: userId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          if (!reason) {
            throw new AppError("invalid_request", "全局封禁必须填写操作原因（记入不可篡改审计）");
          }
          if (userId === authCtx.user.id) {
            throw new AppError("conflict", "不能封禁当前正在操作的管理员本人");
          }

          const adapter = getAdapter(ctx);
          const targetUser = await adapter.findOne<{ id: string; role?: string | null }>({
            model: "user",
            where: [{ field: "id", value: userId }],
          });
          if (!targetUser) {
            throw new AppError("not_found", "目标用户不存在");
          }
          if (
            actor.platformRole === "operator" &&
            targetUser.role &&
            targetUser.role !== "user"
          ) {
            throw new AppError("forbidden", "Operator 无权封禁平台管理员账号");
          }

          await adapter.update({
            model: "user",
            where: [{ field: "id", value: userId }],
            update: { banned: true, banReason: reason, updatedAt: new Date() },
          });

          const revokedSessions = await revokeUserSessionsInD1(adapter, userId);
          await revokeUserAccessTokens(adapter, userId);
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId,
            eventType: "account_banned",
            pairwiseSecret,
            reason,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.global.ban",
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            snapshot: {
              revokedSessions,
              outboxEventsEnqueued: outboxIds.length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            banned: true,
            userId,
            reason,
            revokedSessions,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    unbanUser: createAuthEndpoint(
      "/platform/users/:userId/unban",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.global.unban",
            targetType: "user",
            targetId: userId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          if (!reason) {
            throw new AppError("invalid_request", "解除全局封禁必须填写操作原因");
          }

          const adapter = getAdapter(ctx);
          const targetUser = await adapter.findOne<{ id: string }>({
            model: "user",
            where: [{ field: "id", value: userId }],
          });
          if (!targetUser) throw new AppError("not_found", "目标用户不存在");

          await adapter.update({
            model: "user",
            where: [{ field: "id", value: userId }],
            update: { banned: false, banReason: null, banExpires: null, updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.global.unban",
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ banned: false, userId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    blockUserInTenant: createAuthEndpoint(
      "/platform/users/:userId/tenant-block",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          if (!tenantId) {
            throw new AppError("invalid_request", "租户级阻断必须指定 tenantId");
          }
          if (!reason) {
            throw new AppError("invalid_request", "租户级阻断必须填写操作原因");
          }

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.tenant.block",
            targetType: "user",
            targetId: userId,
            tenantId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) =>
              a.platformRole === "super_admin" ||
              a.platformRole === "operator" ||
              canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const [targetUser, tenant] = await Promise.all([
            adapter.findOne<{ id: string }>({ model: "user", where: [{ field: "id", value: userId }] }),
            adapter.findOne<{ id: string; name: string }>({
              model: "cidTenant",
              where: [{ field: "id", value: tenantId }],
            }),
          ]);
          if (!targetUser) throw new AppError("not_found", "目标用户不存在");
          if (!tenant) throw new AppError("not_found", "目标租户不存在");

          const now = new Date();
          // 1. 将租户成员置为 suspended
          const membership = await adapter.findOne<{ id: string }>({
            model: "cidTenantMembership",
            where: [
              { field: "tenantId", value: tenantId },
              { field: "userId", value: userId },
            ],
          });
          if (membership) {
            await adapter.update({
              model: "cidTenantMembership",
              where: [{ field: "id", value: membership.id }],
              update: { status: "suspended", removedAt: now },
            });
          } else {
            await adapter.create({
              model: "cidTenantMembership",
              data: {
                tenantId,
                userId,
                status: "suspended",
                joinedAt: null,
                removedAt: now,
              },
            });
          }

          // 2. 仅对该租户下所有站点写入 cidClientUserBlock 并撤销 access token
          const tenantSites = await adapter.findMany<{ id: string; clientId: string }>({
            model: "cidTenantSite",
            where: [{ field: "tenantId", value: tenantId }],
            limit: 200,
          });
          for (const site of tenantSites) {
            const existingBlock = await adapter.findOne<{ id: string }>({
              model: "cidClientUserBlock",
              where: [
                { field: "clientId", value: site.clientId },
                { field: "userId", value: userId },
              ],
            });
            if (existingBlock) {
              await adapter.update({
                model: "cidClientUserBlock",
                where: [{ field: "id", value: existingBlock.id }],
                update: { blockedBy: actor.userId, reason, revokedAt: null },
              });
            } else {
              await adapter.create({
                model: "cidClientUserBlock",
                data: {
                  clientId: site.clientId,
                  userId,
                  blockedBy: actor.userId,
                  reason,
                  createdAt: now,
                  revokedAt: null,
                },
              });
            }
            await revokeUserAccessTokens(adapter, userId, site.clientId);
          }

          // 3. 仅向目标租户下站点入队 tenant_blocked outbox（省略 sid，不影响其他租户！）
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId,
            eventType: "tenant_blocked",
            pairwiseSecret,
            tenantId,
            reason,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.tenant.block",
            tenantId,
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            snapshot: {
              affectedSites: tenantSites.length,
              outboxEventsEnqueued: outboxIds.length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            blocked: true,
            userId,
            tenantId,
            affectedSites: tenantSites.length,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    unblockUserInTenant: createAuthEndpoint(
      "/platform/users/:userId/tenant-unblock",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          if (!tenantId) throw new AppError("invalid_request", "缺少 tenantId");
          if (!reason) throw new AppError("invalid_request", "解除租户阻断必须填写操作原因");

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.tenant.unblock",
            targetType: "user",
            targetId: userId,
            tenantId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) =>
              a.platformRole === "super_admin" ||
              a.platformRole === "operator" ||
              canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const now = new Date();
          const membership = await adapter.findOne<{ id: string }>({
            model: "cidTenantMembership",
            where: [
              { field: "tenantId", value: tenantId },
              { field: "userId", value: userId },
            ],
          });
          if (membership) {
            await adapter.update({
              model: "cidTenantMembership",
              where: [{ field: "id", value: membership.id }],
              update: { status: "active", removedAt: null },
            });
          }

          const tenantSites = await adapter.findMany<{ clientId: string }>({
            model: "cidTenantSite",
            where: [{ field: "tenantId", value: tenantId }],
            limit: 200,
          });
          for (const site of tenantSites) {
            await adapter.updateMany({
              model: "cidClientUserBlock",
              where: [
                { field: "clientId", value: site.clientId },
                { field: "userId", value: userId },
              ],
              update: { revokedAt: now },
            });
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.tenant.unblock",
            tenantId,
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ blocked: false, userId, tenantId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    listTombstones: createAuthEndpoint(
      "/platform/tombstones",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录");
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台级管理员可查询墓碑记录");
          }

          const identifierTypeParam = (readQueryParam(ctx, "identifierType") ?? "").trim().toLowerCase();
          const probeValue = (readQueryParam(ctx, "value") ?? "").trim();

          const rows = await adapter.findMany<{
            id: string;
            identifierType: string;
            identifierHmac: string;
            createdAt: Date | string;
            expiresAt: Date | string;
          }>({ model: "cidDeletedIdentityTombstone", limit: 500 });

          const nowMs = Date.now();
          let filtered = rows.sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt));

          if (identifierTypeParam && ["email", "phone", "unionid"].includes(identifierTypeParam)) {
            filtered = filtered.filter((r) => r.identifierType === identifierTypeParam);
          }

          let probeResult: { matched: boolean; identifierType: string; expiresAt?: string } | null = null;
          if (probeValue) {
            const type: TombstoneIdentifierType =
              identifierTypeParam === "phone" || identifierTypeParam === "unionid"
                ? identifierTypeParam
                : "email";
            const secret = getTombstoneSecret(options, getAppSecret(ctx, options));
            const hmac = await computeTombstoneHmac(type, probeValue, secret);
            const hit = rows.find((r) => r.identifierHmac === hmac);
            probeResult = hit
              ? {
                  matched: toEpochMs(hit.expiresAt) > nowMs,
                  identifierType: hit.identifierType,
                  expiresAt: toIsoString(hit.expiresAt),
                }
              : { matched: false, identifierType: type };
            filtered = hit ? [hit] : [];
          }

          return jsonResponse({
            tombstones: filtered.map((r) => ({
              id: r.id,
              identifierType: r.identifierType,
              identifierHmacPrefix: `${r.identifierHmac.slice(0, 16)}…`,
              createdAt: toIsoString(r.createdAt),
              expiresAt: toIsoString(r.expiresAt),
              expired: toEpochMs(r.expiresAt) <= nowMs,
            })),
            probe: probeResult,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // C. 后台会话管理与安全事件 Outbox / 回执 / 手动重投（FR-B16 / FR-B28 / FR-B42 / FR-B43）
    // =========================================================================

    listSessions: createAuthEndpoint(
      "/platform/sessions",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录");
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台级管理员可查看全局活跃会话");
          }

          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();
          const userIdFilter = (readQueryParam(ctx, "userId") ?? "").trim();

          const [sessions, users] = await Promise.all([
            adapter.findMany<{
              id: string;
              userId: string;
              ipAddress?: string | null;
              userAgent?: string | null;
              createdAt: Date | string;
              expiresAt: Date | string;
            }>({ model: "session", limit: 500 }),
            adapter.findMany<{ id: string; email: string; name: string }>({
              model: "user",
              limit: 500,
            }),
          ]);

          const userMap = new Map(users.map((u) => [u.id, u]));
          const nowMs = Date.now();
          let items = sessions
            .filter((s) => toEpochMs(s.expiresAt) > nowMs)
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))
            .map((s) => {
              const u = userMap.get(s.userId);
              return {
                id: s.id,
                userId: s.userId,
                userEmail: u?.email ?? "",
                userName: u?.name ?? "",
                ipAddress: s.ipAddress ?? null,
                userAgent: s.userAgent ?? null,
                isCurrent: s.id === authCtx.session.id,
                createdAt: toIsoString(s.createdAt),
                expiresAt: toIsoString(s.expiresAt),
              };
            });

          if (userIdFilter) {
            items = items.filter((s) => s.userId === userIdFilter);
          }
          if (q) {
            items = items.filter(
              (s) =>
                s.id.toLowerCase().includes(q) ||
                s.userEmail.toLowerCase().includes(q) ||
                s.userName.toLowerCase().includes(q) ||
                (s.ipAddress ?? "").toLowerCase().includes(q),
            );
          }

          return jsonResponse({ sessions: items, total: items.length });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    forceRevokeSession: createAuthEndpoint(
      "/platform/sessions/:sessionId/revoke",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const sessionId = readParam(ctx, "sessionId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "admin_forced_logout";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "session.force_revoke",
            targetType: "session",
            targetId: sessionId,
            requireStepUp: false,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          const adapter = getAdapter(ctx);
          const session = await adapter.findOne<{ id: string; userId: string }>({
            model: "session",
            where: [{ field: "id", value: sessionId }],
          });
          if (!session) throw new AppError("not_found", "会话不存在或已失效");

          await adapter.delete({ model: "session", where: [{ field: "id", value: sessionId }] });

          // 单会话撤销：带 sid（FR-B42）
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId: session.userId,
            eventType: "session_revoked",
            pairwiseSecret,
            sid: sessionId,
            reason,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "session.force_revoke",
            targetType: "session",
            targetId: sessionId,
            result: "success",
            reason,
            snapshot: { targetUserId: session.userId, outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            revoked: true,
            sessionId,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    revokeAllUserSessions: createAuthEndpoint(
      "/platform/users/:userId/sessions/revoke-all",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const userId = readParam(ctx, "userId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "admin_revoke_all_sessions";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "user.sessions.revoke_all",
            targetType: "user",
            targetId: userId,
            requireStepUp: true,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          const adapter = getAdapter(ctx);
          const revokedCount = await revokeUserSessionsInD1(adapter, userId);
          await revokeUserAccessTokens(adapter, userId);
          // 全部会话撤销：不传 sid（省略 sid，踢全设备）
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId,
            eventType: "session_revoked",
            pairwiseSecret,
            sid: null,
            reason,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.sessions.revoke_all",
            targetType: "user",
            targetId: userId,
            result: "success",
            reason,
            snapshot: { revokedCount, outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            revoked: true,
            userId,
            revokedCount,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    listOutboxEvents: createAuthEndpoint(
      "/platform/events/outbox",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录");
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台级管理员可查看事件 Outbox 与回执");
          }

          const statusFilter = (readQueryParam(ctx, "status") ?? "").trim().toLowerCase();
          const eventTypeFilter = (readQueryParam(ctx, "eventType") ?? "").trim().toLowerCase();
          const clientIdFilter = (readQueryParam(ctx, "clientId") ?? "").trim();
          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();
          const minLatencyRaw = readQueryParam(ctx, "minLatencyMs");
          const minLatencyMs =
            minLatencyRaw !== null && minLatencyRaw !== "" && Number.isFinite(Number(minLatencyRaw))
              ? Number(minLatencyRaw)
              : null;

          const [outboxRows, receiptRows, sites] = await Promise.all([
            adapter.findMany<{
              id: string;
              eventType: string;
              clientId: string;
              payloadJson: string;
              attempts: number;
              nextAttemptAt: Date | string;
              status: string;
              createdAt: Date | string;
            }>({ model: "cidEventOutbox", limit: 500 }),
            adapter.findMany<{
              id: string;
              outboxId: string;
              clientId: string;
              status: string;
              latencyMs?: number | null;
              receivedAt: Date | string;
            }>({ model: "cidEventReceipt", limit: 1000 }),
            adapter.findMany<{ clientId: string; displayName: string }>({
              model: "cidTenantSite",
              limit: 500,
            }),
          ]);

          const siteNameMap = new Map(sites.map((s) => [s.clientId, s.displayName]));
          const receiptsByOutbox = new Map<
            string,
            Array<{
              id: string;
              outboxId: string;
              clientId: string;
              status: string;
              latencyMs: number | null;
              receivedAt: string;
            }>
          >();

          for (const r of receiptRows) {
            const list = receiptsByOutbox.get(r.outboxId) ?? [];
            list.push({
              id: r.id,
              outboxId: r.outboxId,
              clientId: r.clientId,
              status: r.status,
              latencyMs: typeof r.latencyMs === "number" ? r.latencyMs : null,
              receivedAt: toIsoString(r.receivedAt),
            });
            receiptsByOutbox.set(r.outboxId, list);
          }
          for (const list of receiptsByOutbox.values()) {
            list.sort((a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt));
          }

          // 计算 M1（P95 延迟）与 M2（成功率）汇总指标
          const deliveredReceipts = receiptRows.filter((r) => r.status === "delivered");
          const latencies = deliveredReceipts
            .map((r) => r.latencyMs)
            .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0)
            .sort((a, b) => a - b);
          const p95LatencyMs =
            latencies.length > 0
              ? latencies[Math.min(latencies.length - 1, Math.max(0, Math.ceil(latencies.length * 0.95) - 1))]!
              : null;
          const successRate =
            receiptRows.length > 0
              ? Number((deliveredReceipts.length / receiptRows.length).toFixed(4))
              : null;

          let items = outboxRows
            .sort((a, b) => toEpochMs(b.createdAt) - toEpochMs(a.createdAt))
            .map((row) => {
              const receipts = receiptsByOutbox.get(row.id) ?? [];
              const latestReceipt = receipts[0] ?? null;
              return {
                id: row.id,
                eventType: row.eventType,
                clientId: row.clientId,
                siteName: siteNameMap.get(row.clientId) ?? null,
                attempts: row.attempts,
                nextAttemptAt: toIsoString(row.nextAttemptAt),
                status: row.status,
                createdAt: toIsoString(row.createdAt),
                latestReceipt,
                receipts,
              };
            });

          if (statusFilter && ["pending", "delivered", "failed", "dead_letter"].includes(statusFilter)) {
            items = items.filter((i) => i.status === statusFilter);
          }
          if (eventTypeFilter) {
            items = items.filter((i) => i.eventType.toLowerCase() === eventTypeFilter);
          }
          if (clientIdFilter) {
            items = items.filter((i) => i.clientId === clientIdFilter);
          }
          if (minLatencyMs !== null) {
            items = items.filter(
              (i) => i.latestReceipt && (i.latestReceipt.latencyMs ?? 0) >= minLatencyMs,
            );
          }
          if (q) {
            items = items.filter(
              (i) =>
                i.id.toLowerCase().includes(q) ||
                i.clientId.toLowerCase().includes(q) ||
                (i.siteName ?? "").toLowerCase().includes(q) ||
                i.eventType.toLowerCase().includes(q),
            );
          }

          return jsonResponse({
            items,
            summary: {
              total: outboxRows.length,
              pending: outboxRows.filter((r) => r.status === "pending").length,
              delivered: outboxRows.filter((r) => r.status === "delivered").length,
              failed: outboxRows.filter((r) => r.status === "failed").length,
              deadLetter: outboxRows.filter((r) => r.status === "dead_letter").length,
              p95LatencyMs,
              successRate,
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    redeliverOutboxEvent: createAuthEndpoint(
      "/platform/events/outbox/:outboxId/redeliver",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const outboxId = readParam(ctx, "outboxId");
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim() : "manual_redeliver";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;

          const { actor } = await requireAdminWrite({
            ctx,
            options,
            action: "events.outbox.redeliver",
            targetType: "event_outbox",
            targetId: outboxId,
            requireStepUp: false,
            totpCode,
            checkRole: (a) => a.platformRole === "super_admin" || a.platformRole === "operator",
          });

          const adapter = getAdapter(ctx);
          const row = await adapter.findOne<{ id: string; clientId: string; status: string }>({
            model: "cidEventOutbox",
            where: [{ field: "id", value: outboxId }],
          });
          if (!row) {
            throw new AppError("not_found", "Outbox 事件不存在");
          }

          if (options.deliverOutboxById) {
            const delivery = await options.deliverOutboxById(outboxId, { force: true });
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "events.outbox.redeliver",
              targetType: "event_outbox",
              targetId: outboxId,
              result: delivery.status === "delivered" ? "success" : "error",
              reason: delivery.errorReason || reason,
              snapshot: {
                clientId: row.clientId,
                nextStatus: delivery.status,
                receiptStatus: delivery.receiptStatus,
                latencyMs: delivery.latencyMs,
              },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            return jsonResponse({ redelivered: true, ...delivery });
          }

          // 若未注入同步投递器，则重置为 pending 立即入队等待 Cron 投递
          await adapter.update({
            model: "cidEventOutbox",
            where: [{ field: "id", value: outboxId }],
            update: { status: "pending", attempts: 0, nextAttemptAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "events.outbox.redeliver",
            targetType: "event_outbox",
            targetId: outboxId,
            result: "success",
            reason,
            snapshot: { clientId: row.clientId, requeued: true },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            redelivered: true,
            outboxId,
            status: "pending",
            attempts: 0,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

/**
 * Governance Better Auth before 钩子链：注册准入、墓碑阻断、登录方式策略强制、换票复核与企业 SSO/SCIM 边界校验。
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import { PLATFORM_POOL_ID } from "@idp/contracts";
import { writeAuditLog } from "./audit.ts";
import { isSyntheticEmailAddress, sha256Base64Url } from "./crypto.ts";
import {
  getTombstoneSecret,
  isEmailAllowedByDomains,
  isIdentifierTombstoned,
  parseSiteAllowedEmailDomains,
} from "./lifecycle.ts";
import {
  checkAndConsumeSmsQuota,
  checkEmailIsSyntheticUser,
  checkHibpCompromisedPassword,
  isMethodAllowedByRuntimeConfig,
  isReservedUsername,
  recordDeniedLoginMethodAudit,
  resolveRequestedLoginDescriptor,
} from "./policy-enforcement.ts";
import {
  getClientIp,
  resolveActorAccess,
  resolveAuthenticatedSession,
  safeParseJsonObject,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";
import {
  enforceSiteAccessForUser,
  readTokenRequestFields,
  resolveSiteForRequest,
  upsertActiveSiteGrant,
  type ResolvedSiteInfo,
} from "./hook-helpers.ts";

export function buildGovernanceBeforeHooks(
  options: GovernancePluginOptions,
): NonNullable<NonNullable<BetterAuthPlugin["hooks"]>["before"]> {
  return [
        // 0. 用户池注册开关守卫（ADR-004：默认关闭公开注册，必须由池配置显式开启）
        {
          matcher: (ctx) =>
            Boolean(
              ctx.path && (ctx.path === "/sign-up/email" || ctx.path.startsWith("/sign-up/")),
            ),
          handler: createAuthMiddleware(async (ctx) => {
            if (options.poolContext && !options.poolContext.signupEnabled) {
              const adapter = ctx.context.adapter as unknown as GenericAdapter;
              await writeAuditLog(adapter, {
                action: "account.signup.blocked",
                tenantId: options.poolContext.tenantId,
                poolId: options.poolContext.poolId,
                targetType: "pool",
                targetId: options.poolContext.poolId,
                result: "denied",
                reason: "pool_signup_disabled",
                ipAddress: getClientIp(ctx.headers ?? ctx.request?.headers),
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                code: "SIGNUP_DISABLED",
                message: "当前用户池未开放自主注册",
              });
            }
          }),
        },

        // 0.5 租户自助开户开关守卫（默认 false；未开启且非平台管理员返回 403）
        {
          matcher: (ctx) => ctx.path === "/platform/tenants/self-signup",
          handler: createAuthMiddleware(async (ctx) => {
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const authCtx = await resolveAuthenticatedSession(ctx as never);
            if (!authCtx) {
              throw APIError.fromStatus("UNAUTHORIZED", {
                code: "UNAUTHORIZED",
                message: "请先登录后再申请开通租户",
              });
            }
            const actor = await resolveActorAccess(adapter, authCtx.user);
            if (actor.isPlatformAdmin) return;

            const settings = await adapter.findOne<{ tenantSelfSignup?: boolean | number | null }>({
              model: "cidPlatformSettings",
              where: [{ field: "key", value: "default" }],
            });
            if (!Boolean(settings?.tenantSelfSignup)) {
              await writeAuditLog(adapter, {
                actorId: actor.userId,
                actorRole: actor.effectiveRole,
                action: "tenant.self_signup.blocked",
                poolId: options.poolContext?.poolId ?? null,
                targetType: "platform_settings",
                targetId: "default",
                result: "denied",
                reason: "tenant_self_signup_disabled",
                ipAddress: getClientIp(ctx.headers ?? ctx.request?.headers),
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                code: "TENANT_SELF_SIGNUP_DISABLED",
                message: "平台未开放租户自助开户，仅平台管理员可创建租户",
              });
            }
          }),
        },

        // 1. 注册前置守卫：禁注保留域、墓碑防复活、站点邮箱域白名单（FR-B01 / FR-B05 / FR-B09 / FR-B37a）
        {
          matcher: (ctx) => ctx.path === "/sign-up/email",
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const ipAddress = getClientIp(ctx.headers ?? ctx.request?.headers);

            if (isSyntheticEmailAddress(rawEmail)) {
              await writeAuditLog(adapter, {
                action: "account.signup.blocked",
                targetType: "email",
                result: "denied",
                reason: "reserved_email_domain",
                ipAddress,
              }).catch(() => {});
              throw APIError.fromStatus("BAD_REQUEST", {
                code: "RESERVED_EMAIL_DOMAIN",
                message: "禁止注册平台保留合成邮箱域（@no-reply.idp.internal）",
              });
            }

            // FR-B57 fail closed：开启邮箱验证但发信通道未配置时拒绝注册并写审计，防止 Better Auth 吞发信异常
            if (options.mailerConfigured === false && options.capabilities?.emailVerification !== false) {
              await writeAuditLog(adapter, {
                actorId: "system:mailer",
                actorRole: "system",
                action: "mail.send",
                targetType: "mail",
                targetId: "verify_email",
                result: "error",
                reason: "mailer_not_configured",
                snapshot: rawEmail ? { email: rawEmail } : undefined,
                ipAddress,
              }).catch(() => {});
              throw APIError.fromStatus("SERVICE_UNAVAILABLE", {
                code: "MAIL_SERVICE_UNAVAILABLE",
                message: "发信服务未配置，无法发送验证邮件，已拒绝注册",
              });
            }

            const secret = getTombstoneSecret(options, String(ctx.context.secret || ""));
            if (rawEmail && secret) {
              const tomb = await isIdentifierTombstoned(adapter, {
                identifierType: "email",
                rawValue: rawEmail,
                secret,
                poolId: options.poolContext?.poolId,
              });
              if (tomb.tombstoned) {
                await writeAuditLog(adapter, {
                  action: "account.signup.blocked",
                  targetType: "tombstone",
                  result: "denied",
                  reason: "identity_tombstoned",
                  snapshot: { expiresAt: tomb.expiresAt },
                  ipAddress,
                }).catch(() => {});
                throw APIError.fromStatus("FORBIDDEN", {
                  code: "IDENTITY_TOMBSTONED",
                  message: "该邮箱处于 365 天注销墓碑保护期，禁止重新注册复活",
                });
              }
            }

            // P4：若注册时同时传入 username，拒绝平台保留字
            if (isReservedUsername(body.username)) {
              await writeAuditLog(adapter, {
                action: "account.signup.blocked",
                targetType: "username",
                result: "denied",
                reason: "reserved_username",
                ipAddress,
              }).catch(() => {});
              throw APIError.fromStatus("BAD_REQUEST", {
                code: "RESERVED_USERNAME",
                message: "该用户名属于平台保留字，请更换其他用户名",
              });
            }

            // P4：Test Mock HIBP k-anonymity 泄露密码拦截
            const rawPassword = typeof body.password === "string" ? body.password : "";
            if (rawPassword && options.hibpApiUrl && options.capabilities?.haveIBeenPwned !== false) {
              const compromised = await checkHibpCompromisedPassword(
                rawPassword,
                options.hibpApiUrl,
              );
              if (compromised) {
                throw APIError.fromStatus("BAD_REQUEST", {
                  code: "PASSWORD_COMPROMISED",
                  message: "该密码已在公开泄露库中出现，请更换强度更高的密码",
                });
              }
            }

            // 站点邮箱域白名单校验（FR-B05）
            if (rawEmail) {
              const site = await resolveSiteForRequest(adapter, ctx.request, body, options);
              if (site) {
                const allowedDomains = parseSiteAllowedEmailDomains(site.allowedEmailDomainsJson);
                if (!isEmailAllowedByDomains(rawEmail, allowedDomains)) {
                  await writeAuditLog(adapter, {
                    action: "account.signup.blocked",
                    tenantId: site.tenantId,
                    siteId: site.id,
                    targetType: "site",
                    targetId: site.id,
                    result: "denied",
                    reason: "email_domain_not_allowed",
                    ipAddress,
                  }).catch(() => {});
                  throw APIError.fromStatus("FORBIDDEN", {
                    code: "EMAIL_DOMAIN_NOT_ALLOWED",
                    message: "当前站点仅允许指定域名邮箱注册",
                  });
                }
              }
            }
          }),
        },

        // 2. 合成邮箱禁止密码登录/找回密码/发验证邮件；未配置发信通道时发信端点严格 fail closed 并落审计（FR-B37a / FR-B57）
        {
          matcher: (ctx) =>
            ctx.path === "/sign-in/email" ||
            ctx.path === "/request-password-reset" ||
            ctx.path === "/send-verification-email",
          handler: createAuthMiddleware(async (ctx) => {
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const ipAddress = getClientIp(ctx.headers ?? ctx.request?.headers);

            if (isSyntheticEmailAddress(rawEmail)) {
              throw APIError.fromStatus("FORBIDDEN", {
                code: "SYNTHETIC_EMAIL_FORBIDDEN",
                message: "合成占位邮箱不支持邮箱密码登录、发送验证邮件或找回密码",
              });
            }

            if (
              (ctx.path === "/send-verification-email" || ctx.path === "/request-password-reset") &&
              options.mailerConfigured === false
            ) {
              const targetTemplate =
                ctx.path === "/send-verification-email" ? "verify_email" : "reset_password";
              await writeAuditLog(adapter, {
                actorId: "system:mailer",
                actorRole: "system",
                action: "mail.send",
                targetType: "mail",
                targetId: targetTemplate,
                result: "error",
                reason: "mailer_not_configured",
                snapshot: rawEmail ? { email: rawEmail } : undefined,
                ipAddress,
              }).catch(() => {});
              throw APIError.fromStatus("SERVICE_UNAVAILABLE", {
                code: "MAIL_SERVICE_UNAVAILABLE",
                message: "发信服务未配置，无法投递邮件",
              });
            }

            // 登录时若携带 OIDC oauth_query，提前校验目标站点准入策略，防止绕过 /oauth2/authorize 守卫直接签发 code
            if (ctx.path === "/sign-in/email" && typeof body.oauth_query === "string" && rawEmail) {
              const site = await resolveSiteForRequest(adapter, ctx.request, body, options);
              if (site) {
                const candidate = await adapter.findOne<{
                  id: string;
                  email: string;
                  emailVerified?: boolean | number | null;
                  banned?: boolean | number | null;
                }>({
                  model: "user",
                  where: [{ field: "email", value: rawEmail }],
                });
                if (candidate) {
                  await enforceSiteAccessForUser(adapter, candidate, site, {
                    ensureMembership: false,
                  });
                }
              }
            }
          }),
        },

        // 3. OIDC /oauth2/authorize、/oauth2/continue、/oauth2/consent 前置守卫（FR-B02 / FR-B05 / FR-B47 / FR-B51）
        {
          matcher: (ctx) =>
            ctx.path === "/oauth2/authorize" ||
            ctx.path === "/oauth2/continue" ||
            ctx.path === "/oauth2/consent",
          handler: createAuthMiddleware(async (ctx) => {
            const authCtx = await resolveAuthenticatedSession(ctx as never);
            if (!authCtx) return; // 未登录由 oauthProvider 原生跳转 /login 或 prompt=none 回 login_required

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const site = await resolveSiteForRequest(
              adapter,
              ctx.request,
              (ctx.body as Record<string, unknown> | undefined) ?? null,
              options,
            );
            if (!site) return;

            await enforceSiteAccessForUser(adapter, authCtx.user, site, {
              ensureMembership: false,
            });
          }),
        },

        // 4.5 P4 全量登录方式三层策略服务端强制、合成邮箱禁发 OTP/MagicLink、保留字与短信 OTP 熔断
        {
          matcher: (ctx) => {
            if (!ctx.path) return false;
            if (resolveRequestedLoginDescriptor(ctx.path, (ctx.body as Record<string, unknown>) ?? null)) {
              return true;
            }
            return (
              ctx.path === "/email-otp/request-password-reset" ||
              ctx.path === "/phone-number/request-password-reset" ||
              ctx.path === "/change-password" ||
              ctx.path === "/reset-password" ||
              ctx.path === "/passkey/delete-passkey"
            );
          },
          handler: createAuthMiddleware(async (ctx) => {
            const body = ((ctx.body ?? {}) as Record<string, unknown>);
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const headers = ctx.headers ?? ctx.request?.headers;
            const ipAddress = getClientIp(headers);
            const descriptor = resolveRequestedLoginDescriptor(ctx.path, body);
            const site = await resolveSiteForRequest(adapter, ctx.request, body, options, Boolean(descriptor));

            // A. 三层登录策略与凭据就绪强制（关闭或未配置凭据直调 403 + 审计）
            if (descriptor) {
              const allowed = await isMethodAllowedByRuntimeConfig(
                descriptor,
                adapter,
                options,
                site?.clientId ?? null,
              );
              if (!allowed.ok) {
                const methodKey =
                  descriptor.kind === "anonymous" ? "anonymous" : descriptor.method ?? ctx.path;
                await recordDeniedLoginMethodAudit(adapter, headers, {
                  path: ctx.path,
                  methodKey,
                  reason: allowed.reason,
                  clientId: site?.clientId ?? null,
                });
                throw APIError.fromStatus("FORBIDDEN", {
                  code: "LOGIN_METHOD_DISABLED",
                  message: allowed.message,
                });
              }
            }

            // B. 用户名保留字黑名单（TC-P4-07）
            if (ctx.path === "/is-username-available" || ctx.path === "/sign-in/username") {
              if (ctx.path === "/is-username-available" && isReservedUsername(body.username)) {
                throw APIError.fromStatus("BAD_REQUEST", {
                  code: "RESERVED_USERNAME",
                  message: "该用户名属于平台保留字，禁止注册",
                });
              }
            }

            // C. 合成邮箱拦截 Email OTP / Magic Link（TC-P4-10：绝不发信）
            if (
              ctx.path === "/email-otp/send-verification-otp" ||
              ctx.path === "/sign-in/email-otp" ||
              ctx.path === "/email-otp/request-password-reset" ||
              ctx.path === "/sign-in/magic-link"
            ) {
              const targetEmail =
                typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
              if (await checkEmailIsSyntheticUser(adapter, targetEmail)) {
                throw APIError.fromStatus("FORBIDDEN", {
                  code: "SYNTHETIC_EMAIL_FORBIDDEN",
                  message: "合成占位邮箱不支持 Email OTP 或 Magic Link 登录",
                });
              }
              if (
                (ctx.path === "/email-otp/send-verification-otp" ||
                  ctx.path === "/email-otp/request-password-reset" ||
                  ctx.path === "/sign-in/magic-link") &&
                options.mailerConfigured === false
              ) {
                throw APIError.fromStatus("SERVICE_UNAVAILABLE", {
                  code: "MAIL_SERVICE_UNAVAILABLE",
                  message: "发信服务未配置，无法投递登录邮件",
                });
              }
            }

            // D. 手机 OTP 墓碑阻断 + 60s 冷却 + 单日总量熔断（TC-P4-08）
            if (
              ctx.path === "/phone-number/send-otp" ||
              ctx.path === "/phone-number/request-password-reset"
            ) {
              const phoneNumber =
                typeof body.phoneNumber === "string" ? body.phoneNumber.trim() : "";
              if (!phoneNumber) {
                throw APIError.fromStatus("BAD_REQUEST", {
                  code: "INVALID_PHONE_NUMBER",
                  message: "请输入有效手机号",
                });
              }
              const secret = getTombstoneSecret(options, String(ctx.context.secret || ""));
              if (secret) {
                const tomb = await isIdentifierTombstoned(adapter, {
                  identifierType: "phone",
                  rawValue: phoneNumber,
                  secret,
                  poolId: options.poolContext?.poolId,
                });
                if (tomb.tombstoned) {
                  throw APIError.fromStatus("FORBIDDEN", {
                    code: "IDENTITY_TOMBSTONED",
                    message: "该手机号处于 365 天注销墓碑保护期，禁止使用",
                  });
                }
              }
              const currentPoolId = options.poolContext?.poolId ?? PLATFORM_POOL_ID;
              let effectiveCooldown = options.smsCooldownSeconds ?? 60;
              let effectiveDailyLimit = options.smsDailyLimit ?? 5;
              if (currentPoolId !== PLATFORM_POOL_ID) {
                const poolRow = await adapter
                  .findOne<{ smsGatewayJson?: string | null }>({
                    model: "cidUserPool",
                    where: [{ field: "id", value: currentPoolId }],
                  })
                  .catch(() => null);
                const gw = safeParseJsonObject(poolRow?.smsGatewayJson);
                if (gw && gw.enabled === true && gw.verified === true) {
                  const cd = Number(gw.cooldownSeconds);
                  const dl = Number(gw.dailyLimit);
                  if (Number.isFinite(cd) && cd > 0) effectiveCooldown = Math.floor(cd);
                  if (Number.isFinite(dl) && dl > 0) effectiveDailyLimit = Math.floor(dl);
                }
              }
              await checkAndConsumeSmsQuota(adapter, {
                poolId: currentPoolId,
                phoneNumber,
                secret: secret || getClientIp(headers) || "idp-sms",
                cooldownSeconds: effectiveCooldown,
                dailyLimit: effectiveDailyLimit,
              });
            }

            // E. HIBP Mock 检查（改密/重置密码）
            if (
              (ctx.path === "/change-password" || ctx.path === "/reset-password") &&
              options.hibpApiUrl &&
              options.capabilities?.haveIBeenPwned !== false
            ) {
              const newPwd =
                typeof body.newPassword === "string" ? body.newPassword : "";
              if (newPwd && (await checkHibpCompromisedPassword(newPwd, options.hibpApiUrl))) {
                throw APIError.fromStatus("BAD_REQUEST", {
                  code: "PASSWORD_COMPROMISED",
                  message: "该密码已在公开泄露库中出现，请更换强度更高的密码",
                });
              }
            }

            // F. 删除最后一种 Passkey/凭证防锁死提示
            if (ctx.path === "/passkey/delete-passkey") {
              const authCtx = await resolveAuthenticatedSession(ctx as never);
              if (authCtx) {
                const [accounts, passkeys] = await Promise.all([
                  adapter.findMany<{ id: string }>({
                    model: "account",
                    where: [{ field: "userId", value: authCtx.user.id }],
                    limit: 50,
                  }),
                  adapter.findMany<{ id: string }>({
                    model: "passkey",
                    where: [{ field: "userId", value: authCtx.user.id }],
                    limit: 50,
                  }),
                ]);
                if (accounts.length === 0 && passkeys.length <= 1) {
                  await writeAuditLog(adapter, {
                    actorId: authCtx.user.id,
                    actorRole: "user",
                    action: "account.passkey.delete_blocked",
                    targetType: "passkey",
                    result: "denied",
                    reason: "last_login_method_cannot_unlink",
                    ipAddress,
                  }).catch(() => {});
                  throw APIError.fromStatus("CONFLICT", {
                    code: "last_login_method_cannot_unlink",
                    message: "至少保留一种登录方式（或先绑定邮箱密码与 2FA）后方可删除最后一个 Passkey",
                  });
                }
              }
            }
          }),
        },

        // 4. OIDC /oauth2/token 换票实时二次复核：防止签发 code 后在换票前被全局封禁或租户阻断的竞态绕过（FR-B47）
        {
          matcher: (ctx) => ctx.path === "/oauth2/token",
          handler: createAuthMiddleware(async (ctx) => {
            const { grantType, code } = await readTokenRequestFields(ctx.body, ctx.request);
            if (grantType !== "authorization_code" || !code) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const codeHash = await sha256Base64Url(code);
            const verification = await adapter.findOne<{
              id: string;
              value: string;
            }>({
              model: "verification",
              where: [{ field: "identifier", value: codeHash }],
            });
            if (!verification?.value) return;

            let parsed: { type?: string; userId?: string; query?: { client_id?: string } } | null =
              null;
            try {
              parsed = JSON.parse(verification.value) as {
                type?: string;
                userId?: string;
                query?: { client_id?: string };
              };
            } catch {
              return;
            }
            if (!parsed || parsed.type !== "authorization_code" || !parsed.userId) return;

            const clientId = parsed.query?.client_id?.trim() || "";
            const [user, site] = await Promise.all([
              adapter.findOne<{
                id: string;
                email: string;
                emailVerified?: boolean | number | null;
                banned?: boolean | number | null;
              }>({
                model: "user",
                where: [{ field: "id", value: parsed.userId }],
              }),
              clientId
                ? adapter.findOne<ResolvedSiteInfo>({
                    model: "cidTenantSite",
                    where: [{ field: "clientId", value: clientId }],
                  })
                : Promise.resolve(null),
            ]);

            if (!user || Boolean(user.banned)) {
              await adapter.delete({
                model: "verification",
                where: [{ field: "id", value: verification.id }],
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                error: "access_denied",
                code: "ACCOUNT_BANNED",
                message: "账号已失效或已被全局封禁，拒绝签发令牌",
              });
            }

            if (site) {
              const poolCtx = options.poolContext;
              if (
                poolCtx &&
                (poolCtx.mode !== "platform" || Boolean(site.poolId)) &&
                site.poolId !== poolCtx.poolId
              ) {
                await adapter.delete({
                  model: "verification",
                  where: [{ field: "id", value: verification.id }],
                }).catch(() => {});
                throw APIError.fromStatus("FORBIDDEN", {
                  error: "access_denied",
                  code: "POOL_MISMATCH",
                  message: "授权码所属应用与当前用户池不匹配，拒绝签发令牌",
                });
              }
              try {
                await enforceSiteAccessForUser(adapter, user, site, { ensureMembership: false });
                await upsertActiveSiteGrant(
                  adapter,
                  site.id,
                  user.id,
                  site.poolId ?? poolCtx?.poolId ?? null,
                ).catch(() => {});
              } catch (err) {
                // 销毁已失效授权码防止重放
                await adapter.delete({
                  model: "verification",
                  where: [{ field: "id", value: verification.id }],
                }).catch(() => {});
                throw err;
              }
            }
          }),
        },

        // P5-1. 禁止绕过治理直接调用内置 /admin/impersonate-user，强制经 /platform/admin/impersonate 完成 2FA + reason + 审计
        {
          matcher: (ctx) => ctx.path === "/admin/impersonate-user",
          handler: createAuthMiddleware(async (ctx) => {
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const authCtx = await resolveAuthenticatedSession(ctx as never);
            await writeAuditLog(adapter, {
              actorId: authCtx?.user.id ?? null,
              actorRole: authCtx?.user.role ?? "anonymous",
              action: "admin.impersonate_bypass_blocked",
              targetType: "endpoint",
              targetId: ctx.path,
              result: "denied",
              reason: "must_use_platform_impersonate",
              ipAddress: getClientIp(ctx.headers ?? ctx.request?.headers),
            }).catch(() => {});
            throw APIError.fromStatus("FORBIDDEN", {
              code: "STEP_UP_REQUIRED",
              message: "禁止绕过治理直接调用冒充接口，请使用 /platform/admin/impersonate 并完成 2FA step-up",
            });
          }),
        },

        // P5-2. SSO 注册与修改必须具备平台或租户管理员身份（TC-P5-05）
        {
          matcher: (ctx) =>
            ctx.path === "/sso/register" ||
            ctx.path === "/sso/update-provider" ||
            ctx.path === "/sso/delete-provider",
          handler: createAuthMiddleware(async (ctx) => {
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const authCtx = await resolveAuthenticatedSession(ctx as never);
            const headers = ctx.headers ?? ctx.request?.headers;
            if (!authCtx) {
              throw APIError.fromStatus("UNAUTHORIZED", {
                code: "UNAUTHORIZED",
                message: "注册或变更企业 SSO 配置必须先登录管理员账号",
              });
            }
            const actor = await resolveActorAccess(adapter, authCtx.user);
            if (!actor.isPlatformAdmin && !actor.tenantGrants.some((g: { role: string }) => g.role === "tenant_admin")) {
              await writeAuditLog(adapter, {
                actorId: authCtx.user.id,
                actorRole: actor.effectiveRole,
                action: "tenant.sso.manage_denied",
                targetType: "sso_provider",
                result: "denied",
                reason: "admin_required",
                ipAddress: getClientIp(headers),
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                code: "FORBIDDEN",
                message: "仅平台管理员或租户管理员可管理企业 SSO 配置",
              });
            }
          }),
        },

        // P5-3. SSO 登录与回调强制校验 cidSsoTenantBinding 租户授权边界（TC-P5-05）
        {
          matcher: (ctx) =>
            Boolean(
              ctx.path &&
                (ctx.path === "/sign-in/sso" ||
                  ctx.path.startsWith("/sso/callback") ||
                  ctx.path.startsWith("/sso/saml2/sp/acs")),
            ),
          handler: createAuthMiddleware(async (ctx) => {
            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const headers = ctx.headers ?? ctx.request?.headers;
            const req = ctx.request;
            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const url = req ? new URL(req.url) : null;

            let providerId =
              (typeof body.providerId === "string" ? body.providerId.trim() : "") ||
              url?.searchParams.get("providerId")?.trim() ||
              "";
            if (!providerId && ctx.path) {
              const m = ctx.path.match(/^\/sso\/(?:callback|saml2\/sp\/acs)\/([^/]+)$/);
              if (m?.[1]) providerId = decodeURIComponent(m[1]);
            }

            if (!providerId) return;

            const currentPoolId = options.poolContext?.poolId ?? PLATFORM_POOL_ID;
            const bindings = await adapter.findMany<{
              id: string;
              tenantId: string;
              poolId?: string | null;
              providerId: string;
              enabled: boolean | number;
            }>({
              model: "cidSsoTenantBinding",
              where: [{ field: "providerId", value: providerId }],
              limit: 50,
            });
            const binding =
              bindings.find((b) => b.poolId === currentPoolId) ??
              bindings.find((b) => !b.poolId) ??
              bindings[0] ??
              null;

            const site = await resolveSiteForRequest(adapter, req, body, options);
            const requestedTenantId =
              (typeof body.tenantId === "string" ? body.tenantId.trim() : "") ||
              url?.searchParams.get("tenantId")?.trim() ||
              headers?.get("x-idp-tenant")?.trim() ||
              site?.tenantId ||
              (options.poolContext && options.poolContext.mode !== "platform"
                ? options.poolContext.tenantId
                : "") ||
              "";

            if (
              !binding ||
              !binding.enabled ||
              (requestedTenantId && binding.tenantId !== requestedTenantId)
            ) {
              await writeAuditLog(adapter, {
                actorRole: "anonymous",
                action: "tenant.sso.blocked",
                tenantId: requestedTenantId || binding?.tenantId || null,
                targetType: "sso_provider",
                targetId: providerId,
                result: "denied",
                reason: !binding
                  ? "sso_tenant_binding_missing"
                  : !binding.enabled
                    ? "sso_tenant_binding_disabled"
                    : "sso_tenant_mismatch",
                ipAddress: getClientIp(headers),
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                code: "TENANT_MISMATCH",
                message: "该企业 SSO 通道未授权当前租户访问或已被停用",
              });
            }
          }),
        },

        // P5-4. SCIM 2.0 请求若显式携带租户头，强制校验与 Bearer 令牌所属租户一致（TC-P5-06）
        {
          matcher: (ctx) => Boolean(ctx.path && ctx.path.startsWith("/scim/v2/")),
          handler: createAuthMiddleware(async (ctx) => {
            const headers = ctx.headers ?? ctx.request?.headers;
            const requestedTenant =
              headers?.get("x-idp-tenant")?.trim() ||
              headers?.get("x-tenant-id")?.trim() ||
              "";
            if (!requestedTenant) return;

            const authHeader = headers?.get("authorization")?.trim() || "";
            if (!authHeader.toLowerCase().startsWith("bearer ")) return;
            const token = authHeader.slice(7).trim();
            if (!token) return;

            const adapter = ctx.context.adapter as unknown as GenericAdapter;
            const tokenHash = await sha256Base64Url(token);
            const row = await adapter.findOne<{
              tenantId: string;
              enabled: boolean | number;
            }>({
              model: "cidScimTenantToken",
              where: [{ field: "tokenHash", value: tokenHash }],
            });
            if (row && row.enabled && row.tenantId !== requestedTenant) {
              await writeAuditLog(adapter, {
                actorRole: "system",
                action: "tenant.scim.cross_tenant_blocked",
                tenantId: requestedTenant,
                targetType: "scim_connection",
                result: "denied",
                reason: "scim_tenant_mismatch",
                snapshot: { tokenTenantId: row.tenantId, requestedTenant },
                ipAddress: getClientIp(headers),
              }).catch(() => {});
              throw APIError.fromStatus("FORBIDDEN", {
                code: "TENANT_MISMATCH",
                message: "SCIM 令牌与目标租户不一致，已拒绝跨租户同步",
              });
            }
          }),
        },
  ];
}

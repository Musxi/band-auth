/**
 * P4 全量登录能力与三层策略服务端强制助手（PLAN v1.6 P4）。
 *
 * 覆盖：
 * - 9 社交 provider 与微信元数据映射
 * - 请求路径 ↔ LoginMethod / Capability 解析与三层策略强制（关闭或未配凭据直调 403 + 审计）
 * - 用户名保留字黑名单（TC-P4-07）
 * - 手机 OTP 60s 发送冷却 + 单日总量熔断（TC-P4-08）
 * - HIBP k-anonymity Mock 检查（TC-P4-17）
 */
import { createAuthEndpoint, NO_STORE_HEADERS } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import {
  AppError,
  DEFAULT_OTP_EXPIRES_IN_SEC,
  DEFAULT_OTP_RESEND_COOLDOWN_SEC,
  PLATFORM_POOL_ID,
  normalizeAppName,
  normalizeSubScope,
  type LoginMethod,
  type PlatformPolicy,
  type PublicLoginMethodsResponse,
  type SiteUiConfigInfo,
  type SocialProviderStatusItem,
} from "@idp/contracts";
import { writeAuditLog } from "./audit.ts";
import { resolveSafeSiteUiInfo } from "./domains/site-ui-config.ts";
import { listPoolSsoDomains } from "./domains/sso-discovery.ts";
import { isSyntheticEmailAddress, sha256Base64Url } from "./crypto.ts";
import {
  ALL_LOGIN_METHODS,
  DEFAULT_PLATFORM_POLICY,
  isSilentSso,
  isSubScope,
  parseLoginMethodsJson,
  resolveEffectivePolicy,
  resolveEffectivePoolCapabilities,
} from "./policy.ts";
import {
  getClientIp,
  safeParseJsonArray,
  safeParseJsonObject,
  toEpochMs,
  toIsoString,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";

export interface SocialProviderMeta {
  readonly id: string;
  readonly label: string;
  readonly methodKey: LoginMethod;
}

export const SOCIAL_PROVIDERS: readonly SocialProviderMeta[] = [
  { id: "google", label: "Google", methodKey: "social_google" },
  { id: "github", label: "GitHub", methodKey: "social_github" },
  { id: "microsoft", label: "Microsoft", methodKey: "social_microsoft" },
  { id: "discord", label: "Discord", methodKey: "social_discord" },
  { id: "facebook", label: "Facebook", methodKey: "social_facebook" },
  { id: "twitch", label: "Twitch", methodKey: "social_twitch" },
  { id: "twitter", label: "X (Twitter)", methodKey: "social_twitter" },
  { id: "paypal", label: "PayPal", methodKey: "social_paypal" },
  { id: "vercel", label: "Vercel", methodKey: "social_vercel" },
] as const;

export const RESERVED_USERNAMES = new Set<string>([
  "admin",
  "administrator",
  "root",
  "system",
  "support",
  "security",
  "oauth",
  "oidc",
  "platform",
  "api",
  "band",
  "auth",
  "staff",
  "operator",
  "auditor",
  "superadmin",
  "super_admin",
  "tenant_admin",
  "site_admin",
  "null",
  "undefined",
  "me",
  "anonymous",
  "help",
  "postmaster",
  "webmaster",
  "abuse",
]);

export function isReservedUsername(raw: unknown): boolean {
  if (typeof raw !== "string") return false;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return false;
  return RESERVED_USERNAMES.has(normalized);
}

export interface RequestedLoginDescriptor {
  kind: "method" | "anonymous";
  method?: LoginMethod;
  providerId?: string;
}

/**
 * 将请求路径 + 请求体映射为对应的平台登录方式或匿名入口。
 */
export function resolveRequestedLoginDescriptor(
  path: string,
  body?: Record<string, unknown> | null,
): RequestedLoginDescriptor | null {
  if (path === "/sign-in/email") {
    return { kind: "method", method: "email_password" };
  }
  if (path === "/sign-in/username" || path === "/is-username-available") {
    return { kind: "method", method: "username_password" };
  }
  if (
    path === "/sign-in/phone-number" ||
    path === "/phone-number/send-otp" ||
    path === "/phone-number/verify"
  ) {
    return { kind: "method", method: "phone_otp" };
  }
  if (path === "/email-otp/send-verification-otp" || path === "/sign-in/email-otp") {
    return { kind: "method", method: "email_otp" };
  }
  if (path === "/sign-in/magic-link" || path === "/magic-link/verify") {
    return { kind: "method", method: "magic_link" };
  }
  if (
    path === "/passkey/generate-authenticate-options" ||
    path === "/passkey/verify-authentication"
  ) {
    return { kind: "method", method: "passkey" };
  }
  if (path === "/one-tap/callback") {
    return { kind: "method", method: "social_google", providerId: "google" };
  }
  if (path === "/sign-in/anonymous") {
    return { kind: "anonymous" };
  }
  if (path === "/sign-in/social") {
    const provider =
      typeof body?.provider === "string"
        ? body.provider.trim().toLowerCase()
        : typeof body?.providerId === "string"
          ? body.providerId.trim().toLowerCase()
          : "";
    if (provider === "wechat") {
      return { kind: "method", method: "wechat_qr", providerId: "wechat" };
    }
    const socialMeta = SOCIAL_PROVIDERS.find((p) => p.id === provider);
    if (socialMeta) {
      return { kind: "method", method: socialMeta.methodKey, providerId: socialMeta.id };
    }
    if (provider) {
      return { kind: "method", method: `social_${provider}` as LoginMethod, providerId: provider };
    }
  }
  if (path.startsWith("/callback/")) {
    const seg = path.slice("/callback/".length).split("/")[0]?.trim().toLowerCase() ?? "";
    if (seg === "wechat") {
      return { kind: "method", method: "wechat_qr", providerId: "wechat" };
    }
    const socialMeta = SOCIAL_PROVIDERS.find((p) => p.id === seg);
    if (socialMeta) {
      return { kind: "method", method: socialMeta.methodKey, providerId: socialMeta.id };
    }
  }
  return null;
}

export interface PlatformPolicyDetails extends PlatformPolicy {
  wechatAllowOpenidFallback: boolean;
  anonymousEnabled: boolean;
}

export async function loadPlatformPolicyDetails(
  adapter: GenericAdapter,
): Promise<PlatformPolicyDetails> {
  const row = await adapter.findOne<{
    loginMethodsJson: string;
    requireRealEmail: boolean | number;
    sessionTtl: number;
    silentSso: string;
    subScope: string;
    wechatAllowOpenidFallback?: boolean | number | null;
    anonymousEnabled?: boolean | number | null;
  }>({
    model: "cidPlatformPolicy",
    where: [{ field: "policyKey", value: "default" }],
  });
  if (!row) {
    return {
      ...DEFAULT_PLATFORM_POLICY,
      wechatAllowOpenidFallback: false,
      anonymousEnabled: false,
    };
  }
  const methods = safeParseJsonArray(row.loginMethodsJson).filter((m): m is LoginMethod =>
    (ALL_LOGIN_METHODS as readonly string[]).includes(m),
  );
  return {
    loginMethods: methods.length > 0 ? methods : DEFAULT_PLATFORM_POLICY.loginMethods,
    requireRealEmail: Boolean(row.requireRealEmail),
    sessionTtl: typeof row.sessionTtl === "number" && row.sessionTtl > 0 ? row.sessionTtl : 900,
    silentSso: isSilentSso(row.silentSso) ? row.silentSso : "off",
    subScope: isSubScope(row.subScope) ? normalizeSubScope(row.subScope) : "pool",
    wechatAllowOpenidFallback: Boolean(row.wechatAllowOpenidFallback),
    anonymousEnabled: Boolean(row.anonymousEnabled),
  };
}

export async function isMethodAllowedByRuntimeConfig(
  descriptor: RequestedLoginDescriptor,
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  clientId?: string | null,
): Promise<{ ok: true } | { ok: false; reason: string; message: string }> {
  const platformPolicy = await loadPlatformPolicyDetails(adapter);
  const capabilities = options.capabilities ?? {};

  if (descriptor.kind === "anonymous") {
    if (capabilities.anonymous === false || !platformPolicy.anonymousEnabled) {
      return {
        ok: false,
        reason: "anonymous_disabled",
        message: "平台当前未开启匿名登录",
      };
    }
    return { ok: true };
  }

  const method = descriptor.method!;
  const configuredSocial = new Set(options.configuredSocialProviders ?? []);

  // 1. 凭据就绪与能力开关校验
  if (method === "wechat_qr") {
    if (capabilities.wechatQr === false || !options.wechatConfigured) {
      return {
        ok: false,
        reason: "provider_not_configured",
        message: "微信登录尚未配置凭据或已被能力开关关闭",
      };
    }
  } else if (method.startsWith("social_")) {
    const providerId = descriptor.providerId || method.replace("social_", "");
    if (capabilities.socialProviders === false || !configuredSocial.has(providerId)) {
      return {
        ok: false,
        reason: "provider_not_configured",
        message: `社交登录通道 "${providerId}" 尚未配置凭据，禁止调用`,
      };
    }
  }

  // 2. 计算有效策略（平台 ∩ 租户 ∩ 用户池 ∩ 站点）
  let effectiveMethods: readonly LoginMethod[] = platformPolicy.loginMethods;
  const parseMethods = (raw?: string | null) => {
    if (!raw) return undefined;
    const arr = safeParseJsonArray(raw).filter((m): m is LoginMethod =>
      (ALL_LOGIN_METHODS as readonly string[]).includes(m),
    );
    return arr.length > 0 ? arr : undefined;
  };
  let targetTenantId: string | null =
    options.poolContext && options.poolContext.tenantId !== "platform"
      ? options.poolContext.tenantId
      : null;
  let targetPoolId: string | null =
    options.poolContext && options.poolContext.poolId !== PLATFORM_POOL_ID
      ? options.poolContext.poolId
      : null;
  let siteIdForPolicy: string | null = null;

  if (clientId) {
    const site = await adapter.findOne<{ id: string; tenantId: string; poolId?: string | null }>({
      model: "cidTenantSite",
      where: [{ field: "clientId", value: clientId }],
    });
    if (site) {
      siteIdForPolicy = site.id;
      targetTenantId = site.tenantId;
      if (site.poolId && site.poolId !== PLATFORM_POOL_ID) {
        targetPoolId = site.poolId;
      }
    }
  }

  if (targetTenantId || targetPoolId || siteIdForPolicy) {
    const [tenantRow, poolRow, siteRow] = await Promise.all([
      targetTenantId
        ? adapter.findOne<{
            loginMethodsJson?: string | null;
            requireRealEmail?: boolean | number | null;
            sessionTtl?: number | null;
            claimPolicyJson?: string | null;
            silentSso?: string | null;
            subScope?: string | null;
          }>({
            model: "cidTenantPolicy",
            where: [{ field: "tenantId", value: targetTenantId }],
          })
        : Promise.resolve(null),
      targetPoolId
        ? adapter.findOne<{ loginMethodsJson?: string | null }>({
            model: "cidUserPool",
            where: [{ field: "id", value: targetPoolId }],
          })
        : Promise.resolve(null),
      siteIdForPolicy
        ? adapter.findOne<{
            loginMethodsJson?: string | null;
            requireRealEmail?: boolean | null;
            sessionTtl?: number | null;
            claimPolicyJson?: string | null;
            silentSso?: string | null;
            subScope?: string | null;
          }>({
            model: "cidSitePolicy",
            where: [{ field: "siteId", value: siteIdForPolicy }],
          })
        : Promise.resolve(null),
    ]);

    const effective = resolveEffectivePolicy({
      platform: platformPolicy,
      tenant: tenantRow
        ? {
            loginMethods: parseMethods(tenantRow.loginMethodsJson),
            requireRealEmail:
              tenantRow.requireRealEmail == null ? undefined : Boolean(tenantRow.requireRealEmail),
            sessionTtl: typeof tenantRow.sessionTtl === "number" ? tenantRow.sessionTtl : undefined,
            claimPolicy: safeParseJsonObject(tenantRow.claimPolicyJson) ?? undefined,
            silentSso: isSilentSso(tenantRow.silentSso) ? tenantRow.silentSso : undefined,
            subScope: isSubScope(tenantRow.subScope) ? normalizeSubScope(tenantRow.subScope) : undefined,
          }
        : null,
      pool: poolRow ? { loginMethods: parseLoginMethodsJson(poolRow.loginMethodsJson) } : null,
      site: siteRow
        ? {
            loginMethods: parseMethods(siteRow.loginMethodsJson),
            requireRealEmail:
              siteRow.requireRealEmail == null ? undefined : Boolean(siteRow.requireRealEmail),
            sessionTtl: typeof siteRow.sessionTtl === "number" ? siteRow.sessionTtl : undefined,
            claimPolicy: safeParseJsonObject(siteRow.claimPolicyJson) ?? undefined,
            silentSso: isSilentSso(siteRow.silentSso) ? siteRow.silentSso : undefined,
            subScope: isSubScope(siteRow.subScope) ? normalizeSubScope(siteRow.subScope) : undefined,
          }
        : null,
    });
    effectiveMethods = effective.loginMethods;
  }

  if (!effectiveMethods.includes(method)) {
    return {
      ok: false,
      reason: "login_method_disabled",
      message: `当前策略未开放登录方式 "${method}"`,
    };
  }

  return { ok: true };
}

/**
 * 手机 OTP 发送冷却（默认 60s）与单日限额熔断（默认 5 次/天）（TC-P4-08）。
 */
export async function checkAndConsumeSmsQuota(
  adapter: GenericAdapter,
  params: {
    poolId?: string | null;
    phoneNumber: string;
    secret: string;
    cooldownSeconds?: number;
    dailyLimit?: number;
  },
): Promise<void> {
  const effectivePoolId = params.poolId?.trim() || PLATFORM_POOL_ID;
  const normalized = params.phoneNumber.trim();
  const cooldownMs = Math.max(1, params.cooldownSeconds ?? 60) * 1000;
  const dailyLimit = Math.max(1, params.dailyLimit ?? 5);
  const now = new Date();
  const dayKey = now.toISOString().slice(0, 10);
  const phoneHash = await sha256Base64Url(`${params.secret}:sms:${effectivePoolId}:${normalized}`);

  const existing = await adapter.findOne<{
    id: string;
    count: number;
    lastSentAt: Date | string;
  }>({
    model: "cidSmsQuota",
    where: [
      { field: "poolId", value: effectivePoolId },
      { field: "phoneHash", value: phoneHash },
      { field: "dayKey", value: dayKey },
    ],
  });

  if (existing) {
    const elapsed = now.getTime() - toEpochMs(existing.lastSentAt);
    if (elapsed >= 0 && elapsed < cooldownMs) {
      throw APIError.fromStatus("TOO_MANY_REQUESTS", {
        code: "SMS_COOLDOWN",
        message: "短信验证码发送过于频繁，请等待冷却时间结束后再试",
      });
    }
    if (existing.count >= dailyLimit) {
      throw APIError.fromStatus("TOO_MANY_REQUESTS", {
        code: "SMS_DAILY_LIMIT",
        message: "该手机号今日短信验证码发送已达上限，请明日再试",
      });
    }
    await adapter.update({
      model: "cidSmsQuota",
      where: [{ field: "id", value: existing.id }],
      update: {
        count: existing.count + 1,
        lastSentAt: now,
        updatedAt: now,
      },
    });
  } else {
    await adapter.create({
      model: "cidSmsQuota",
      data: {
        poolId: effectivePoolId,
        phoneHash,
        dayKey,
        count: 1,
        lastSentAt: now,
        updatedAt: now,
      },
    });
  }
}

/**
 * 测试 Mock / 可配置 HIBP k-anonymity 泄露密码拦截器（TC-P4-17）。
 */
export async function checkHibpCompromisedPassword(
  password: string,
  hibpApiBaseUrl: string,
): Promise<boolean> {
  const bytes = new TextEncoder().encode(password);
  const digest = await crypto.subtle.digest("SHA-1", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  const prefix = hex.slice(0, 5);
  const suffix = hex.slice(5);

  const base = hibpApiBaseUrl.replace(/\/$/, "");
  const res = await fetch(`${base}/${prefix}`, {
    method: "GET",
    redirect: "manual",
    signal: AbortSignal.timeout(5000),
    headers: { "Add-Padding": "true", "User-Agent": "IdP-PasswordChecker" },
  });
  if (!res.ok || (res.status >= 300 && res.status < 400)) {
    throw new AppError("internal_error", `HIBP 检查服务异常（HTTP ${res.status}）`);
  }
  const text = await res.text();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const upper = trimmed.toUpperCase();
    if (upper.startsWith(`${suffix}:`)) {
      const count = Number(trimmed.slice(suffix.length + 1));
      if (Number.isFinite(count) && count > 0) return true;
    }
  }
  return false;
}

export async function checkEmailIsSyntheticUser(
  adapter: GenericAdapter,
  email: string,
): Promise<boolean> {
  if (isSyntheticEmailAddress(email)) return true;
  if (!email) return false;
  const user = await adapter.findOne<{ id: string; email: string }>({
    model: "user",
    where: [{ field: "email", value: email.trim().toLowerCase() }],
  });
  return Boolean(user && isSyntheticEmailAddress(user.email));
}

/**
 * 公开登录方式查询端点：GET /platform/login-methods?client_id=...
 */
export function buildPublicLoginAndPolicyEndpoints(options: GovernancePluginOptions) {
  return {
    getPublicLoginMethods: createAuthEndpoint(
      "/platform/login-methods",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const adapter = ctx.context.adapter as GenericAdapter;
          const url = ctx.request ? new URL(ctx.request.url) : null;
          const clientId = url?.searchParams.get("client_id")?.trim() || null;

          const [platformPolicy, site] = await Promise.all([
            loadPlatformPolicyDetails(adapter),
            clientId ? adapter.findOne<{
              id: string;
              tenantId: string;
              poolId?: string | null;
              displayName: string;
              deletedAt?: Date | string | null;
              loginUiMode?: string | null;
              customLoginUrl?: string | null;
              customAccountUrl?: string | null;
            }>({
              model: "cidTenantSite",
              where: [{ field: "clientId", value: clientId }],
            }) : null,
          ]);
          const configuredSet = new Set(options.configuredSocialProviders ?? []);

          let siteName: string | null = null;
          let siteUi: SiteUiConfigInfo | null = null;
          let matchedSiteId: string | null = null;
          let resolvedTenantId: string | null =
            options.poolContext && options.poolContext.tenantId !== "platform"
              ? options.poolContext.tenantId
              : null;
          let resolvedPoolId: string = options.poolContext?.poolId ?? PLATFORM_POOL_ID;

          if (clientId) {
            const isAllowedPoolSite =
              Boolean(site) &&
              !site!.deletedAt &&
              (!options.poolContext ||
                (options.poolContext.mode === "platform" && !site!.poolId) ||
                (site!.poolId || PLATFORM_POOL_ID) === options.poolContext.poolId);
            if (site && isAllowedPoolSite) {
              siteName = site.displayName;
              siteUi = resolveSafeSiteUiInfo(site, (options.environment ?? "prod") === "dev");
              matchedSiteId = site.id;
              resolvedTenantId = site.tenantId;
              resolvedPoolId = site.poolId || resolvedPoolId;
            }
          }

          const [tenantRow, siteRow, poolRow, ssoDomains] = await Promise.all([
            resolvedTenantId
              ? adapter.findOne<{
                  loginMethodsJson?: string | null;
                  requireRealEmail?: boolean | number | null;
                  sessionTtl?: number | null;
                  silentSso?: string | null;
                  subScope?: string | null;
                }>({
                  model: "cidTenantPolicy",
                  where: [{ field: "tenantId", value: resolvedTenantId }],
                })
              : Promise.resolve(null),
            matchedSiteId
              ? adapter.findOne<{
                  loginMethodsJson?: string | null;
                  requireRealEmail?: boolean | null;
                  sessionTtl?: number | null;
                  silentSso?: string | null;
                  subScope?: string | null;
                }>({
                  model: "cidSitePolicy",
                  where: [{ field: "siteId", value: matchedSiteId }],
                })
              : Promise.resolve(null),
            resolvedPoolId && resolvedPoolId !== PLATFORM_POOL_ID
              ? adapter.findOne<{ loginMethodsJson?: string | null; capabilitiesJson?: string | null }>({
                  model: "cidUserPool",
                  where: [{ field: "id", value: resolvedPoolId }],
                })
              : Promise.resolve(null),
            listPoolSsoDomains(adapter, options, resolvedTenantId, resolvedPoolId),
          ]);

          const parseM = (raw?: string | null) => {
            if (!raw) return undefined;
            const arr = safeParseJsonArray(raw).filter((m): m is LoginMethod =>
              (ALL_LOGIN_METHODS as readonly string[]).includes(m),
            );
            return arr.length > 0 ? arr : undefined;
          };
          const resolved = resolveEffectivePolicy({
            platform: platformPolicy,
            tenant: tenantRow
              ? {
                  loginMethods: parseM(tenantRow.loginMethodsJson),
                  requireRealEmail:
                    tenantRow.requireRealEmail == null
                      ? undefined
                      : Boolean(tenantRow.requireRealEmail),
                  sessionTtl:
                    typeof tenantRow.sessionTtl === "number" ? tenantRow.sessionTtl : undefined,
                  silentSso: isSilentSso(tenantRow.silentSso) ? tenantRow.silentSso : undefined,
                  subScope: isSubScope(tenantRow.subScope) ? normalizeSubScope(tenantRow.subScope) : undefined,
                }
              : null,
            pool: poolRow ? { loginMethods: parseLoginMethodsJson(poolRow.loginMethodsJson) } : null,
            site: siteRow
              ? {
                  loginMethods: parseM(siteRow.loginMethodsJson),
                  requireRealEmail:
                    siteRow.requireRealEmail == null
                      ? undefined
                      : Boolean(siteRow.requireRealEmail),
                  sessionTtl:
                    typeof siteRow.sessionTtl === "number" ? siteRow.sessionTtl : undefined,
                  silentSso: isSilentSso(siteRow.silentSso) ? siteRow.silentSso : undefined,
                  subScope: isSubScope(siteRow.subScope) ? normalizeSubScope(siteRow.subScope) : undefined,
                }
              : null,
          });
          const effectiveMethods = resolved.loginMethods;
          const capabilities = resolveEffectivePoolCapabilities({
            platformCapabilities: options.capabilities,
            contextCapabilities: options.poolContext?.capabilities,
            poolCapabilitiesJson: poolRow?.capabilitiesJson,
          });

          const isCapabilityReady = (method: LoginMethod): boolean => {
            if (method === "email_password") return capabilities.emailPassword !== false;
            if (method === "username_password") return capabilities.username !== false;
            if (method === "phone_otp") return capabilities.phoneNumber !== false && options.smsConfigured !== false;
            if (method === "email_otp") return capabilities.emailOtp !== false && options.mailerConfigured !== false;
            if (method === "magic_link") return capabilities.magicLink !== false && options.mailerConfigured !== false;
            if (method === "passkey") return capabilities.passkey !== false;
            if (method === "wechat_qr") {
              return capabilities.wechatQr !== false && Boolean(options.wechatConfigured);
            }
            if (method.startsWith("social_")) {
              const pid = method.replace("social_", "");
              return capabilities.socialProviders !== false && configuredSet.has(pid);
            }
            return false;
          };

          const filteredEffective = effectiveMethods.filter(isCapabilityReady);

          const socialProviders: SocialProviderStatusItem[] = SOCIAL_PROVIDERS.map((p) => {
            const configured = configuredSet.has(p.id);
            const enabled =
              configured &&
              capabilities.socialProviders !== false &&
              filteredEffective.includes(p.methodKey);
            return {
              id: p.id,
              label: p.label,
              methodKey: p.methodKey,
              configured,
              enabled,
            };
          });

          const payload: PublicLoginMethodsResponse = {
            clientId,
            siteName,
            ...(clientId && !matchedSiteId ? { clientMatched: false } : {}),
            appName: normalizeAppName(options.appName),
            effectiveMethods: filteredEffective,
            capabilities,
            anonymousEnabled:
              Boolean(platformPolicy.anonymousEnabled) && capabilities.anonymous !== false,
            oneTapEnabled:
              capabilities.oneTap !== false &&
              configuredSet.has("google") &&
              filteredEffective.includes("social_google"),
            lastLoginMethodEnabled: capabilities.lastLoginMethod !== false,
            socialProviders,
            wechat: {
              configured: Boolean(options.wechatConfigured),
              enabled:
                Boolean(options.wechatConfigured) &&
                capabilities.wechatQr !== false &&
                filteredEffective.includes("wechat_qr"),
              fallbackEnabled: Boolean(platformPolicy.wechatAllowOpenidFallback),
            },
            turnstile: {
              enabled: capabilities.captcha !== false && Boolean(options.turnstileSiteKey),
              siteKey: capabilities.captcha !== false ? (options.turnstileSiteKey ?? null) : null,
            },
            otpExpiresInSec: DEFAULT_OTP_EXPIRES_IN_SEC,
            otpResendCooldownSec: DEFAULT_OTP_RESEND_COOLDOWN_SEC,
            ...(ssoDomains.length > 0 ? { ssoDomains } : {}),
            turnstileSiteKey:
              capabilities.captcha !== false ? (options.turnstileSiteKey ?? null) : null,
            oneTapClientId:
              capabilities.oneTap !== false ? (options.oneTapClientId ?? null) : null,
            ...(siteUi ? { ui: siteUi } : {}),
          };

          const uncacheableInvalidClient = Boolean(clientId && !matchedSiteId);
          return new Response(JSON.stringify(payload), {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              ...NO_STORE_HEADERS,
              ...(uncacheableInvalidClient ? { "X-Idp-Cacheable": "0" } : {}),
            },
          });
        } catch {
          return new Response(
            JSON.stringify({ error: "internal_error", errorDescription: "无法读取登录方式配置" }),
            {
              status: 500,
              headers: { "Content-Type": "application/json; charset=utf-8", ...NO_STORE_HEADERS },
            },
          );
        }
      },
    ),
  };
}

export async function recordDeniedLoginMethodAudit(
  adapter: GenericAdapter,
  headers: Headers | undefined,
  info: { path: string; methodKey: string; reason: string; clientId?: string | null },
): Promise<void> {
  await writeAuditLog(adapter, {
    actorRole: "anonymous",
    action: "policy.login_method.denied",
    targetType: "login_method",
    targetId: info.methodKey,
    result: "denied",
    reason: info.reason,
    snapshot: {
      path: info.path,
      clientId: info.clientId ?? null,
    },
    ipAddress: getClientIp(headers),
  }).catch(() => {});
}

export function formatJwksKeySummary(
  row: {
    id: string;
    alg?: string | null;
    crv?: string | null;
    createdAt: Date | string;
    expiresAt?: Date | string | null;
  },
  gracePeriodSeconds = 2_592_000,
) {
  const createdAt = toIsoString(row.createdAt);
  const expiresMs = row.expiresAt ? toEpochMs(row.expiresAt) : null;
  const nowMs = Date.now();
  let status: "active" | "grace_period" | "expired" = "active";
  if (expiresMs !== null && expiresMs <= nowMs) {
    status = expiresMs + gracePeriodSeconds * 1000 > nowMs ? "grace_period" : "expired";
  }
  return {
    id: row.id,
    alg: row.alg || "EdDSA",
    crv: row.crv ?? null,
    createdAt,
    expiresAt: row.expiresAt ? toIsoString(row.expiresAt) : null,
    status,
  };
}

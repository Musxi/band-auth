/**
 * @idp/auth 环境契约、部署拓扑解析、发信与短信分发辅助模块。
 */
import {
  AppError,
  isLocalhostHostname,
  isSafePublicUrl,
  normalizeAppName,
  normalizeTrustedOrigin,
  resolveCrossSubDomainCookieDomain,
  resolvePortalOriginInput,
  resolveTrustedOriginsList,
  resolveUiHostingMode,
  resolveUiRoutes,
  sanitizeOptionalAppName,
  type DeploymentEnvLike,
  type DnsResolver,
  type PoolContext,
  type UiHostingMode,
  type UiRouteMap,
} from "@idp/contracts";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import {
  createBrevoMailer,
  createFailClosedMailer,
  createMailjetMailer,
  createResendMailer,
  createSmtp2goMailer,
  createWebhookMailer,
  formatMailFromHeader,
  isValidSenderEmail,
  resolveMailProvider,
  withMailAudit,
  type MailProvider,
  type Mailer,
} from "@idp/mailer";
import {
  deliverTenantWebhookEvent,
  sanitizeAuditSnapshot,
  sendPoolSmsViaGateway,
  type GovernancePluginOptions,
} from "@idp/governance";
import type { CapabilitiesEnv, PlatformCapabilities } from "./capabilities.ts";

export interface AuthEnv extends CapabilitiesEnv, DeploymentEnvLike {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  /** 对外展示的应用名称（邮件、TOTP 发行方等），默认 DEFAULT_APP_NAME */
  APP_NAME?: string;
  ENVIRONMENT?: "dev" | "staging" | "prod";
  /** 交互层托管模式：embedded（默认同源 Static Assets）或 external（独立子域前后端分离） */
  UI_HOSTING_MODE?: "embedded" | "external";
  /** 用户认证与账户门户 Origin（推荐配置，如 https://portal.example.com） */
  PORTAL_ORIGIN?: string;
  /** 历史兼容别名，未配置 PORTAL_ORIGIN 时自动回退 */
  AUTH_UI_ORIGIN?: string;
  /** 管理控制台 Origin（支持本地开发或生产独立子域，如 https://admin.example.com） */
  ADMIN_UI_ORIGIN?: string;
  /** 逗号分隔的附加受信任浏览器 Origin 白名单 */
  TRUSTED_ORIGINS?: string;
  /** 可选跨子域共享会话 Cookie 父域（如 .api.band，仅 HTTPS 同父域生效） */
  COOKIE_DOMAIN?: string;
  /** 平台主入口 Host（用于区分自定义域名与兜底路径 `/t/:tenantSlug`） */
  PLATFORM_HOST?: string;
  /** 平台主入口默认池是否开放自主注册（仅 dev/测试显式配置 "true"，生产默认 false） */
  PLATFORM_SIGNUP_ENABLED?: string;
  /** 管理员写操作是否强制要求启用 TOTP 2FA（设为 "true" 开启强制；默认 "false" 为可选并由控制台做安全引导） */
  REQUIRE_ADMIN_2FA?: string;
  /** Cloudflare for SaaS 自定义域名自动化配置 */
  CF_SAAS_ZONE_ID?: string;
  CF_SAAS_API_TOKEN?: string;
  CF_SAAS_FALLBACK_ORIGIN?: string;
  /** 可选测试注入 Cloudflare for SaaS fetch 实现 */
  CF_SAAS_FETCH?: typeof fetch;
  /** 逗号分隔的额外允许租户自定义发件域名列表 */
  MAIL_ALLOWED_FROM_DOMAINS?: string;
  /** OIDC pairwise subject 的 HMAC 密钥，换值会使所有 sub 失效 */
  PAIRWISE_SECRET: string;
  /** 事务邮件通道提供商（默认 "resend"；支持 "resend" | "brevo" | "mailjet" | "smtp2go" | "webhook"，非法值 Fail-Closed 抛错） */
  MAIL_PROVIDER?: MailProvider | string;
  /** Resend API 密钥；未配置且未注入 MAILER 时触发 fail closed */
  RESEND_API_KEY?: string;
  /** 通用邮件通道 API 密钥（resend 回退使用，brevo / mailjet / smtp2go 必填，webhook 可选 Bearer 鉴权） */
  MAIL_API_KEY?: string;
  /** 邮件通道辅助密钥（mailjet 必填，与 MAIL_API_KEY 组成 Basic Auth） */
  MAIL_API_SECRET?: string;
  /** 自定义发信 HTTP API 地址（Resend 兼容网关或 Webhook 中继；非 dev 仅允许 HTTPS，webhook 额外拒绝私网地址） */
  MAIL_API_URL?: string;
  /** 事务邮件发件人地址 */
  MAIL_FROM?: string;
  /** 墓碑多标识符 HMAC 密钥（默认回退 BETTER_AUTH_SECRET） */
  TOMBSTONE_SECRET?: string;
  /** 账号注销冷静期天数（默认 7） */
  DELETION_COOLING_OFF_DAYS?: string;
  /** 密码哈希算法：默认 "pbkdf2"（Workers Free 10ms 兼容，Web Crypto PBKDF2-SHA256 100k）；设为 "scrypt" 可切换回 Better Auth 默认 scrypt（Workers Paid）；验密自动双格式兼容 */
  PASSWORD_HASH_ALGO?: "pbkdf2" | "scrypt" | string;
  /** 审计日志保留天数（180-400，默认 365） */
  AUDIT_RETENTION_DAYS?: string;
  /** 盲匹配单站每日配额覆盖（默认 200） */
  BLIND_MATCH_DAILY_QUOTA?: string;
  /** 测试或运行期可注入的 Mailer 实例（如 OutboxSink） */
  MAILER?: Mailer;
  /** 测试可注入的 Outbox 出站 fetch 实现 */
  OUTBOX_FETCH?: typeof fetch;
  /** 可选通用出站 fetch 覆盖（Webhook / 短信网关测试注入） */
  OUTBOUND_FETCH?: typeof fetch;
  /** 可选出站 DNS 解析器（SSRF 防护与测试注入） */
  OUTBOUND_DNS_RESOLVER?: DnsResolver;
  /** 测试可注入的 SMS 发送器 */
  SMS_SENDER?: (msg: { phoneNumber: string; code: string }) => Promise<void>;
  /** dev/容器测试用 SMS Mock HTTP 地址 */
  SMS_API_URL?: string;
  /** 9 大社交登录凭据 */
  OAUTH_GOOGLE_CLIENT_ID?: string;
  OAUTH_GOOGLE_CLIENT_SECRET?: string;
  /** Google One Tap Client ID 兼容别名 */
  GOOGLE_CLIENT_ID?: string;
  OAUTH_GITHUB_CLIENT_ID?: string;
  OAUTH_GITHUB_CLIENT_SECRET?: string;
  OAUTH_MICROSOFT_CLIENT_ID?: string;
  OAUTH_MICROSOFT_CLIENT_SECRET?: string;
  OAUTH_DISCORD_CLIENT_ID?: string;
  OAUTH_DISCORD_CLIENT_SECRET?: string;
  OAUTH_FACEBOOK_CLIENT_ID?: string;
  OAUTH_FACEBOOK_CLIENT_SECRET?: string;
  OAUTH_TWITCH_CLIENT_ID?: string;
  OAUTH_TWITCH_CLIENT_SECRET?: string;
  OAUTH_TWITTER_CLIENT_ID?: string;
  OAUTH_TWITTER_CLIENT_SECRET?: string;
  OAUTH_PAYPAL_CLIENT_ID?: string;
  OAUTH_PAYPAL_CLIENT_SECRET?: string;
  OAUTH_VERCEL_CLIENT_ID?: string;
  OAUTH_VERCEL_CLIENT_SECRET?: string;
  /** 微信扫码应用凭据 */
  WECHAT_APP_ID?: string;
  WECHAT_APP_SECRET?: string;
  /** 容器 Mock 微信开放平台地址 */
  WECHAT_MOCK_BASE_URL?: string;
  /** Passkey Relying Party 配置 */
  PASSKEY_RP_ID?: string;
  PASSKEY_RP_NAME?: string;
  /** Cloudflare Turnstile 站点密钥与服务端校验密钥 */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** 容器 Mock Turnstile Siteverify 地址 */
  TURNSTILE_VERIFY_URL?: string;
  /** 容器 Mock HIBP range API 地址前缀 */
  HIBP_API_URL?: string;
  /** 短信单日限额与冷却秒数覆盖 */
  SMS_DAILY_LIMIT?: string;
  SMS_COOLDOWN_SECONDS?: string;
  /** Stripe Webhook 密钥与测试注入 client */
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_CLIENT?: unknown;
  /** 管理后台一键升级控制面配置 */
  UPGRADE_GITHUB_REPO?: string;
  UPGRADE_GITHUB_TOKEN?: string;
  UPGRADE_COOLDOWN_DAYS?: string;
  UPGRADE_OIDC_ISSUER?: string;
  UPGRADE_OIDC_AUDIENCE?: string;
  UPGRADE_OIDC_JWKS_URL?: string;
  UPGRADE_NPM_REGISTRY_URL?: string;
  UPGRADE_GITHUB_API_URL?: string;
  UPGRADE_ALLOW_DEV_LOCALHOST?: string;
  UPGRADE_FETCH?: typeof fetch;
  UPGRADE_VERIFY_OIDC_JWT?: (token: string) => Promise<{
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

export const LOCKED_BETTER_AUTH_VERSION = "1.7.29" as const;

export const INTEGRATED_OFFICIAL_PACKAGES = [
  "better-auth",
  "@better-auth/core",
  "@better-auth/api-key",
  "@better-auth/electron",
  "@better-auth/oauth-provider",
  "@better-auth/passkey",
  "@better-auth/scim",
  "@better-auth/sso",
  "@better-auth/stripe",
] as const;

export interface BuildAuthOptionsConfig {
  capabilities?: Partial<PlatformCapabilities>;
  poolContext?: PoolContext;
  allowedCorsOrigins?: readonly string[];
}

/** OIDC 只开放这些 scope；禁用 offline_access，access token 保持 opaque（FR-B23 / FR-B41） */
export const OAUTH_SCOPES = ["openid", "profile", "email"] as const;

/** 唯一开放的授权类型（FR-B41 / C03：禁用 refresh_token 与 client_credentials） */
export const OAUTH_GRANT_TYPES = ["authorization_code"] as const;

export function resolveAppName(env: Pick<AuthEnv, "APP_NAME">): string {
  return normalizeAppName(env.APP_NAME);
}

export interface ResolveMailerOptions {
  tenantId?: string | null;
  appName?: string;
  brandName?: string;
  logoUrl?: string | null;
  hidePlatformBrand?: boolean;
  mailFromName?: string;
  mailFromEmail?: string;
  poolMode?: string;
  poolHostname?: string;
  baseUrl?: string;
}

function resolveDefaultDomainEmail(baseUrl?: string): string {
  let mailDomain = "auth.example.com";
  if (baseUrl) {
    try {
      const host = new URL(baseUrl).hostname.trim().toLowerCase();
      if (host && host.includes(".") && !host.includes(":")) {
        mailDomain = host;
      }
    } catch {
      // fallback to neutral domain
    }
  }
  return `no-reply@${mailDomain}`;
}

function extractEmailAddress(rawFrom?: string): string | null {
  if (!rawFrom?.trim()) return null;
  const match = rawFrom.match(/<([^>]+)>/);
  const candidate = (match?.[1] ?? rawFrom).trim().toLowerCase();
  return isValidSenderEmail(candidate) ? candidate : null;
}

function isAllowedSenderEmail(
  candidate: string | undefined,
  env: AuthEnv,
  baseFromEmail: string,
  opts?: ResolveMailerOptions,
): candidate is string {
  if (!isValidSenderEmail(candidate)) return false;
  const domain = candidate.split("@")[1]?.toLowerCase() ?? "";
  if (!domain) return false;
  const baseDomain = baseFromEmail.split("@")[1]?.toLowerCase() ?? "";
  if (domain === baseDomain) return true;
  if (
    opts?.poolMode === "custom_domain" &&
    opts.poolHostname &&
    domain === opts.poolHostname.trim().toLowerCase()
  ) {
    return true;
  }
  const extraDomains = (env.MAIL_ALLOWED_FROM_DOMAINS ?? "")
    .split(",")
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean);
  return extraDomains.includes(domain);
}

function withBrandContext(
  mailer: Mailer,
  branding: {
    appName?: string;
    brandName?: string;
    logoUrl?: string | null;
    hidePlatformBrand?: boolean;
    fromName?: string;
    fromEmail?: string;
  },
): Mailer {
  const defaultAppName = sanitizeOptionalAppName(branding.appName);
  const defaultBrandName = sanitizeOptionalAppName(branding.brandName);
  const defaultFromName = sanitizeOptionalAppName(branding.fromName);

  return {
    send(message) {
      const resolvedAppName = sanitizeOptionalAppName(message.data.appName) ?? defaultAppName;
      const resolvedBrandName =
        sanitizeOptionalAppName(message.data.brandName) ?? defaultBrandName;
      const resolvedFromName =
        sanitizeOptionalAppName(message.fromName ?? message.data.fromName) ?? defaultFromName;
      const resolvedFromEmail =
        message.fromEmail ?? message.data.fromEmail ?? branding.fromEmail;

      return mailer.send({
        ...message,
        ...(resolvedFromName ? { fromName: resolvedFromName } : {}),
        ...(resolvedFromEmail ? { fromEmail: resolvedFromEmail } : {}),
        data: {
          ...message.data,
          ...(resolvedAppName ? { appName: resolvedAppName } : {}),
          ...(resolvedBrandName ? { brandName: resolvedBrandName } : {}),
          ...(message.data.logoUrl === undefined && branding.logoUrl !== undefined
            ? { logoUrl: branding.logoUrl }
            : {}),
          ...(message.data.hidePlatformBrand === undefined &&
          branding.hidePlatformBrand !== undefined
            ? { hidePlatformBrand: branding.hidePlatformBrand }
            : {}),
        },
      });
    },
  };
}

async function recordMailFailureAudit(
  db: D1Database | undefined,
  info: { to: string; template: string; error: unknown },
  tenantId?: string | null,
): Promise<void> {
  if (!db || typeof db.prepare !== "function") return;
  try {
    const id = `aud_mail_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const reason = info.error instanceof Error ? info.error.message.slice(0, 160) : "mail_send_failed";
    const snapshotJson = await sanitizeAuditSnapshot({
      template: info.template,
      email: info.to,
    });
    const normalizedTenantId = tenantId && tenantId !== "platform" ? tenantId : null;
    await db
      .prepare(
        `INSERT INTO "cidAuditLog" ("id", "actorId", "actorRole", "action", "tenantId", "siteId", "targetType", "targetId", "result", "reason", "targetSnapshotJson", "ipHash", "createdAt")
         VALUES (?, 'system:mailer', 'system', 'mail.send', ?, NULL, 'mail', ?, 'error', ?, ?, NULL, ?)`,
      )
      .bind(id, normalizedTenantId, info.template, reason, snapshotJson, new Date().toISOString())
      .run();
  } catch {
    // 审计失败不吞掉发信失败
  }
}

function resolveMailApiUrl(
  rawUrl: string | undefined,
  environment: string,
): { configured: boolean; valid: boolean; url?: string } {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return { configured: false, valid: true, url: undefined };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { configured: true, valid: false };
  }
  if (parsed.username || parsed.password) {
    return { configured: true, valid: false };
  }
  const isDev = environment === "dev";
  if (parsed.protocol !== "https:" && !(isDev && parsed.protocol === "http:")) {
    return { configured: true, valid: false };
  }
  return { configured: true, valid: true, url: parsed.toString() };
}

function resolveWebhookMailApiUrl(
  rawUrl: string | undefined,
  environment: string,
): { valid: boolean; url?: string } {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return { valid: false };
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false };
  }
  if (parsed.username || parsed.password) return { valid: false };
  if (environment === "dev" && isLocalhostHostname(parsed.hostname)) {
    return parsed.protocol === "http:" || parsed.protocol === "https:"
      ? { valid: true, url: parsed.toString() }
      : { valid: false };
  }
  return isSafePublicUrl(trimmed) ? { valid: true, url: parsed.toString() } : { valid: false };
}

/**
 * 事务邮件通道就绪状态单一事实源（与 buildProviderMailer 100% 同源对齐，非法 MAIL_PROVIDER 静默返回 false）。
 */
export function isMailerConfigured(env: AuthEnv): boolean {
  if (Boolean(env.MAILER)) return true;
  let provider: MailProvider;
  try {
    provider = resolveMailProvider(env.MAIL_PROVIDER);
  } catch {
    return false;
  }
  const environment = env.ENVIRONMENT ?? "prod";
  if (provider === "webhook") {
    return resolveWebhookMailApiUrl(env.MAIL_API_URL, environment).valid;
  }
  if (!resolveMailApiUrl(env.MAIL_API_URL, environment).valid) {
    return false;
  }
  const genericKey = env.MAIL_API_KEY?.trim();
  if (provider === "resend") {
    return Boolean(env.RESEND_API_KEY?.trim() || genericKey);
  }
  if (provider === "brevo" || provider === "smtp2go") {
    return Boolean(genericKey);
  }
  return Boolean(genericKey && env.MAIL_API_SECRET?.trim());
}

function buildProviderMailer(
  provider: MailProvider,
  env: AuthEnv,
  commonMailOpts: {
    from: string;
    appName?: string;
    brandName?: string;
    logoUrl?: string | null;
    hidePlatformBrand: boolean;
  },
): Mailer {
  const environment = env.ENVIRONMENT ?? "prod";
  if (provider === "webhook") {
    const webhookApi = resolveWebhookMailApiUrl(env.MAIL_API_URL, environment);
    const apiKey = env.MAIL_API_KEY?.trim() || undefined;
    return webhookApi.valid && webhookApi.url
      ? createWebhookMailer({ ...commonMailOpts, apiUrl: webhookApi.url, ...(apiKey ? { apiKey } : {}) })
      : createFailClosedMailer();
  }
  const mailApi = resolveMailApiUrl(env.MAIL_API_URL, environment);
  if (!mailApi.valid) return createFailClosedMailer();
  const apiUrlOpt = mailApi.url ? { apiUrl: mailApi.url } : {};
  const genericKey = env.MAIL_API_KEY?.trim();
  if (provider === "resend") {
    const apiKey = env.RESEND_API_KEY?.trim() || genericKey;
    return apiKey ? createResendMailer({ ...commonMailOpts, apiKey, ...apiUrlOpt }) : createFailClosedMailer();
  }
  if (provider === "brevo") {
    return genericKey ? createBrevoMailer({ ...commonMailOpts, apiKey: genericKey, ...apiUrlOpt }) : createFailClosedMailer();
  }
  if (provider === "smtp2go") {
    return genericKey ? createSmtp2goMailer({ ...commonMailOpts, apiKey: genericKey, ...apiUrlOpt }) : createFailClosedMailer();
  }
  const apiSecret = env.MAIL_API_SECRET?.trim();
  return genericKey && apiSecret
    ? createMailjetMailer({ ...commonMailOpts, apiKey: genericKey, apiSecret, ...apiUrlOpt })
    : createFailClosedMailer();
}

export function resolveMailer(env: AuthEnv, opts?: ResolveMailerOptions): Mailer {
  const provider = resolveMailProvider(env.MAIL_PROVIDER);
  const hidePlatformBrand = Boolean(opts?.hidePlatformBrand);
  const explicitBrand = sanitizeOptionalAppName(opts?.brandName);
  const explicitApp = sanitizeOptionalAppName(opts?.appName);
  const fallbackAppName = hidePlatformBrand ? undefined : resolveAppName(env);
  const effectiveAppName = explicitBrand ?? explicitApp ?? fallbackAppName;
  const baseUrl = opts?.baseUrl?.trim() || env.BETTER_AUTH_URL;
  const baseFromEmail =
    extractEmailAddress(env.MAIL_FROM) ?? resolveDefaultDomainEmail(baseUrl);
  const allowedOverrideEmail = isAllowedSenderEmail(
    opts?.mailFromEmail,
    env,
    baseFromEmail,
    opts,
  )
    ? opts!.mailFromEmail!.trim().toLowerCase()
    : undefined;
  const effectiveFromEmail = allowedOverrideEmail ?? baseFromEmail;
  const senderDisplayName =
    sanitizeOptionalAppName(opts?.mailFromName) ??
    effectiveAppName ??
    (hidePlatformBrand ? "Account Security" : resolveAppName(env));
  const useRawEnvMailFrom =
    Boolean(env.MAIL_FROM?.trim()) &&
    !opts?.mailFromName &&
    !allowedOverrideEmail &&
    !explicitBrand &&
    !hidePlatformBrand;
  const defaultFromHeader = useRawEnvMailFrom
    ? env.MAIL_FROM!.trim()
    : formatMailFromHeader(senderDisplayName, effectiveFromEmail);

  const baseMailer = env.MAILER
    ? withBrandContext(env.MAILER, {
        appName: effectiveAppName,
        brandName: explicitBrand,
        logoUrl: opts?.logoUrl,
        hidePlatformBrand,
        fromName: opts?.mailFromName,
        fromEmail: allowedOverrideEmail,
      })
    : buildProviderMailer(provider, env, {
        from: defaultFromHeader,
        appName: effectiveAppName,
        brandName: explicitBrand,
        logoUrl: opts?.logoUrl,
        hidePlatformBrand,
      });

  return withMailAudit(baseMailer, {
    onSendFailure: (info) => recordMailFailureAudit(env.DB, info, opts?.tenantId),
  });
}

export function resolveUiOrigin(env: AuthEnv): string {
  const environment = env.ENVIRONMENT ?? "prod";
  const candidate = normalizeTrustedOrigin(resolvePortalOriginInput(env), environment);
  if (candidate) return candidate.replace(/\/$/, "");
  return env.BETTER_AUTH_URL.replace(/\/$/, "");
}

export function resolveTrustedOrigins(env: AuthEnv): string[] {
  return resolveTrustedOriginsList(env);
}

export function resolveDeploymentContext(env: AuthEnv): {
  hostingMode: UiHostingMode;
  uiOrigin: string;
  uiRoutes: UiRouteMap;
  trustedOrigins: string[];
  cookieDomain: string | null;
} {
  return {
    hostingMode: resolveUiHostingMode(env),
    uiOrigin: resolveUiOrigin(env),
    uiRoutes: resolveUiRoutes(env),
    trustedOrigins: resolveTrustedOrigins(env),
    cookieDomain: resolveCrossSubDomainCookieDomain(env),
  };
}

export function ensureVerifyCallbackUrl(
  rawUrl: string,
  uiOrigin: string,
  verifyEmailPath: string,
): string {
  try {
    const parsed = new URL(rawUrl);
    const current = parsed.searchParams.get("callbackURL");
    if (!current || current === "/") {
      const origin = uiOrigin.replace(/\/$/, "");
      parsed.searchParams.set("callbackURL", `${origin}${verifyEmailPath}?verified=1`);
    }
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

export async function dispatchSmsCode(
  env: AuthEnv,
  phoneNumber: string,
  code: string,
): Promise<void> {
  if (typeof env.SMS_SENDER === "function") {
    await env.SMS_SENDER({ phoneNumber, code });
    return;
  }
  const devSmsUrl = env.ENVIRONMENT === "dev" ? env.SMS_API_URL?.trim() : undefined;
  if (devSmsUrl) {
    const res = await fetch(devSmsUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber, code }),
    });
    if (!res.ok) {
      throw new AppError("internal_error", `短信发送服务异常（HTTP ${res.status}）`);
    }
    return;
  }
  throw new AppError("internal_error", "短信发送通道未配置，已拒绝发送验证码");
}

function maskPhoneForSmsAudit(phone: string): string {
  const clean = phone.trim();
  if (clean.length <= 4) return "****";
  return `${clean.slice(0, 3)}****${clean.slice(-2)}`;
}

async function recordPoolSmsAudit(
  db: D1Database | undefined,
  params: {
    poolContext: PoolContext;
    phoneNumber: string;
    result: "success" | "error";
    reason?: string | null;
    messageId?: string;
  },
): Promise<void> {
  if (!db || typeof db.prepare !== "function") return;
  try {
    const id = `aud_sms_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const snapshotJson = await sanitizeAuditSnapshot({
      phoneMasked: maskPhoneForSmsAudit(params.phoneNumber),
      ...(params.messageId ? { messageId: params.messageId } : {}),
    });
    const tenantId =
      params.poolContext.tenantId && params.poolContext.tenantId !== "platform"
        ? params.poolContext.tenantId
        : null;
    await db
      .prepare(
        `INSERT INTO "cidAuditLog" ("id", "actorId", "actorRole", "action", "tenantId", "siteId", "targetType", "targetId", "result", "reason", "targetSnapshotJson", "ipHash", "createdAt")
         VALUES (?, 'system:sms-gateway', 'system', 'pool.sms_gateway.send', ?, NULL, 'sms_gateway', ?, ?, ?, ?, NULL, ?)`,
      )
      .bind(
        id,
        tenantId,
        params.poolContext.poolId,
        params.result,
        params.reason ?? null,
        snapshotJson,
        new Date().toISOString(),
      )
      .run();
  } catch {
    // 审计失败不阻断正常路径或覆盖原始网关异常
  }
}

/**
 * 构造基于 BETTER_AUTH_SECRET 的对称加解密器（供 twoFactor、SMS 网关与 Webhook 密钥解密共用）。
 */
export function buildTwoFactorCrypto(secret: string) {
  return {
    encrypt: (data: string) => symmetricEncrypt({ key: secret, data }),
    decrypt: (data: string) => symmetricDecrypt({ key: secret, data }),
  };
}

/**
 * 构造供 @idp/governance 出站投递（短信网关 / 租户 Webhook）使用的选项对象。
 */
export function buildOutboundGovernanceOptions(
  env: AuthEnv,
  overrides?: { fetchImpl?: typeof fetch; dnsResolver?: DnsResolver },
): GovernancePluginOptions {
  const outboundFetch = overrides?.fetchImpl ?? env.OUTBOUND_FETCH ?? env.OUTBOX_FETCH;
  const outboundDnsResolver = overrides?.dnsResolver ?? env.OUTBOUND_DNS_RESOLVER;
  const parsedSmsLimit = Number(env.SMS_DAILY_LIMIT);
  const parsedSmsCooldown = Number(env.SMS_COOLDOWN_SECONDS);
  return {
    ...(env.DB && typeof env.DB.prepare === "function" ? { db: env.DB } : {}),
    environment: env.ENVIRONMENT ?? "prod",
    appSecret: env.BETTER_AUTH_SECRET,
    pairwiseSecret: env.PAIRWISE_SECRET,
    twoFactorCrypto: buildTwoFactorCrypto(env.BETTER_AUTH_SECRET),
    ...(Number.isFinite(parsedSmsLimit) && parsedSmsLimit > 0
      ? { smsDailyLimit: Math.floor(parsedSmsLimit) }
      : {}),
    ...(Number.isFinite(parsedSmsCooldown) && parsedSmsCooldown > 0
      ? { smsCooldownSeconds: Math.floor(parsedSmsCooldown) }
      : {}),
    ...(outboundFetch ? { outboundFetch } : {}),
    ...(outboundDnsResolver ? { outboundDnsResolver } : {}),
  };
}

/**
 * 投递单条租户 Webhook Outbox 记录并归口结果结构。
 */
export async function deliverWebhookOutboxRow(params: {
  adapter: Parameters<typeof deliverTenantWebhookEvent>[0];
  env: AuthEnv;
  row: {
    id: string;
    eventType: string;
    clientId: string;
    poolId?: string | null;
    webhookId?: string | null;
    payloadJson: string;
    attempts: number;
    status: string;
  };
  force?: boolean;
  nowMs: number;
  fetchImpl?: typeof fetch;
  dnsResolver?: DnsResolver;
}) {
  const { adapter, env, row, force, nowMs, fetchImpl, dnsResolver } = params;
  const effectiveAttempts = force && row.status === "dead_letter" ? 0 : row.attempts;
  const govOpts = buildOutboundGovernanceOptions(env, { fetchImpl, dnsResolver });
  const whOutcome = await deliverTenantWebhookEvent(
    adapter,
    govOpts,
    {
      id: row.id,
      eventType: row.eventType,
      clientId: row.clientId,
      poolId: row.poolId ?? null,
      webhookId: row.webhookId ?? null,
      payloadJson: row.payloadJson,
      attempts: effectiveAttempts,
    },
    nowMs,
  );
  if (
    whOutcome.errorReason === "missing_webhook_id" ||
    whOutcome.errorReason === "webhook_secret_decrypt_failed"
  ) {
    await adapter
      .update({
        model: "cidEventOutbox",
        where: [{ field: "id", value: row.id }],
        update: { status: "dead_letter" },
      })
      .catch(() => {});
  }
  const noRetry =
    whOutcome.errorReason === "missing_webhook_id" ||
    whOutcome.errorReason === "webhook_inactive_or_deleted" ||
    whOutcome.errorReason === "webhook_secret_decrypt_failed";
  return {
    outboxId: row.id,
    status: whOutcome.status,
    receiptStatus: whOutcome.status === "delivered" ? "delivered" : "failed",
    latencyMs: whOutcome.latencyMs,
    attempts: noRetry ? effectiveAttempts : effectiveAttempts + 1,
    ...(whOutcome.errorReason ? { errorReason: whOutcome.errorReason } : {}),
  };
}

/**
 * 用户池优先短信验证码分发：
 * 1. 若当前用户池已配置且测通自定义短信网关，则走 sendPoolSmsViaGateway（Standard Webhooks 签名 + SSRF 守卫）；
 *    不重复传入 adapter 以避免与 governance before hook 的 cidSmsQuota 冷却校验冲突；
 * 2. 若池未配置自定义短信网关（pool_sms_gateway_not_ready），则回退平台 dispatchSmsCode。
 */
export async function dispatchPoolOrPlatformSmsCode(
  env: AuthEnv,
  poolContext: PoolContext,
  phoneNumber: string,
  code: string,
): Promise<void> {
  if (env.DB && typeof env.DB.prepare === "function") {
    let gatewayOutcome: Awaited<ReturnType<typeof sendPoolSmsViaGateway>> | null = null;
    try {
      gatewayOutcome = await sendPoolSmsViaGateway(buildOutboundGovernanceOptions(env), {
        poolId: poolContext.poolId,
        phoneNumber,
        code,
      });
    } catch (err) {
      if (err instanceof Error && (err.name === "AppError" || err.name === "APIError")) {
        throw err;
      }
      gatewayOutcome = null;
    }

    if (gatewayOutcome) {
      if (gatewayOutcome.ok) {
        await recordPoolSmsAudit(env.DB, {
          poolContext,
          phoneNumber,
          result: "success",
          messageId: gatewayOutcome.messageId,
        });
        return;
      }
      if (gatewayOutcome.reason !== "pool_sms_gateway_not_ready") {
        await recordPoolSmsAudit(env.DB, {
          poolContext,
          phoneNumber,
          result: "error",
          reason: gatewayOutcome.reason,
        });
        throw new AppError("internal_error", `用户池短信网关投递失败（${gatewayOutcome.reason}）`);
      }
    }
  }

  await dispatchSmsCode(env, phoneNumber, code);
}

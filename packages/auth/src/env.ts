/**
 * @idp/auth 环境契约、部署拓扑解析、发信与短信分发辅助模块。
 */
import {
  AppError,
  normalizeAppName,
  normalizeTrustedOrigin,
  resolveCrossSubDomainCookieDomain,
  resolvePortalOriginInput,
  resolveTrustedOriginsList,
  resolveUiHostingMode,
  resolveUiRoutes,
  sanitizeOptionalAppName,
  type DeploymentEnvLike,
  type PoolContext,
  type UiHostingMode,
  type UiRouteMap,
} from "@idp/contracts";
import {
  createFailClosedMailer,
  createResendMailer,
  formatMailFromHeader,
  isValidSenderEmail,
  withMailAudit,
  type Mailer,
} from "@idp/mailer";
import { sanitizeAuditSnapshot } from "@idp/governance";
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
  /** Resend API 密钥；未配置且未注入 MAILER 时触发 fail closed */
  RESEND_API_KEY?: string;
  /** 仅 dev 环境测试用的发信 HTTP API 地址（生产忽略，始终走 Resend 官方端点） */
  MAIL_API_URL?: string;
  /** 事务邮件发件人地址 */
  MAIL_FROM?: string;
  /** 墓碑多标识符 HMAC 密钥（默认回退 BETTER_AUTH_SECRET） */
  TOMBSTONE_SECRET?: string;
  /** 账号注销冷静期天数（默认 7） */
  DELETION_COOLING_OFF_DAYS?: string;
  /** 审计日志保留天数（180-400，默认 365） */
  AUDIT_RETENTION_DAYS?: string;
  /** 盲匹配单站每日配额覆盖（默认 200） */
  BLIND_MATCH_DAILY_QUOTA?: string;
  /** 测试或运行期可注入的 Mailer 实例（如 OutboxSink） */
  MAILER?: Mailer;
  /** 测试可注入的 Outbox 出站 fetch 实现 */
  OUTBOX_FETCH?: typeof fetch;
  /** 测试可注入的 SMS 发送器 */
  SMS_SENDER?: (msg: { phoneNumber: string; code: string }) => Promise<void>;
  /** dev/容器测试用 SMS Mock HTTP 地址 */
  SMS_API_URL?: string;
  /** 9 大社交登录凭据 */
  OAUTH_GOOGLE_CLIENT_ID?: string;
  OAUTH_GOOGLE_CLIENT_SECRET?: string;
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

export function resolveMailer(env: AuthEnv, opts?: ResolveMailerOptions): Mailer {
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

  let baseMailer: Mailer;
  if (env.MAILER) {
    baseMailer = withBrandContext(env.MAILER, {
      appName: effectiveAppName,
      brandName: explicitBrand,
      logoUrl: opts?.logoUrl,
      hidePlatformBrand,
      fromName: opts?.mailFromName,
      fromEmail: allowedOverrideEmail,
    });
  } else {
    const apiKey = env.RESEND_API_KEY?.trim();
    if (apiKey) {
      const devApiUrl =
        env.ENVIRONMENT === "dev" && env.MAIL_API_URL?.trim() ? env.MAIL_API_URL.trim() : undefined;
      baseMailer = createResendMailer({
        apiKey,
        from: defaultFromHeader,
        appName: effectiveAppName,
        brandName: explicitBrand,
        logoUrl: opts?.logoUrl,
        hidePlatformBrand,
        ...(devApiUrl ? { apiUrl: devApiUrl } : {}),
      });
    } else {
      baseMailer = createFailClosedMailer();
    }
  }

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

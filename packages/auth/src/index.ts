/**
 * @idp/auth — 唯一 createAuth(env) 入口（§5.8）
 * 业务代码不得直接 import Better Auth 类型或配置。
 * OAuth/OIDC 用官方 @better-auth/oauth-provider；pairwise、prompt=none 均原生，
 * 不在自有插件里重造协议层。
 */
import { betterAuth } from "better-auth";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { admin, jwt, multiSession, twoFactor } from "better-auth/plugins";
import type { BetterAuthOptions } from "better-auth";
import type { BetterAuthPlugin } from "@better-auth/core";
import { oauthProvider } from "@better-auth/oauth-provider";
import { AppError, normalizeAppName, sanitizeOptionalAppName } from "@idp/contracts";
import {
  createFailClosedMailer,
  createResendMailer,
  isSyntheticEmail,
  withMailAudit,
  type Mailer,
} from "@idp/mailer";
import {
  governancePlugin,
  sanitizeAuditSnapshot,
  sha256Base64Url,
  verifyStoredClientSecretValue,
} from "@idp/governance";
import { deliverSingleOutboxEvent, runScheduledMaintenance } from "./cron.ts";
import {
  PLATFORM_ADMIN_ROLES,
  accessControl,
  platformRoles,
} from "./access.ts";
import {
  ALL_CAPABILITIES_ENABLED,
  resolveCapabilities,
  type CapabilitiesEnv,
  type PlatformCapabilities,
} from "./capabilities.ts";

export interface AuthEnv extends CapabilitiesEnv {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  /** 对外展示的应用名称（邮件、TOTP 发行方等），默认 DEFAULT_APP_NAME */
  APP_NAME?: string;
  ENVIRONMENT?: "dev" | "staging" | "prod";
  /** 仅本地开发使用（如 Vite dev server）；生产与 staging 必须同域托管，禁止配置 */
  AUTH_UI_ORIGIN?: string;
  /** 仅本地开发使用（如 Admin Vite dev server）；生产与 staging 必须同域托管，禁止配置 */
  ADMIN_UI_ORIGIN?: string;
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
}

export interface BuildAuthOptionsConfig {
  capabilities?: Partial<PlatformCapabilities>;
}

async function recordMailFailureAudit(
  db: D1Database | undefined,
  info: { to: string; template: string; error: unknown },
): Promise<void> {
  if (!db || typeof db.prepare !== "function") return;
  try {
    const id = `aud_mail_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const reason = info.error instanceof Error ? info.error.message.slice(0, 160) : "mail_send_failed";
    const snapshotJson = await sanitizeAuditSnapshot({
      template: info.template,
      email: info.to,
    });
    await db
      .prepare(
        `INSERT INTO "cidAuditLog" ("id", "actorId", "actorRole", "action", "tenantId", "siteId", "targetType", "targetId", "result", "reason", "targetSnapshotJson", "ipHash", "createdAt")
         VALUES (?, 'system:mailer', 'system', 'mail.send', NULL, NULL, 'mail', ?, 'error', ?, ?, NULL, ?)`,
      )
      .bind(id, info.template, reason, snapshotJson, new Date().toISOString())
      .run();
  } catch {
    // 审计失败不吞掉发信失败
  }
}

const RFC5322_DISPLAY_SPECIALS_RE = /["<>(),.:;@[\]\\]/;

export function resolveAppName(env: Pick<AuthEnv, "APP_NAME">): string {
  return normalizeAppName(env.APP_NAME);
}

function formatDefaultMailFrom(appName: string): string {
  const display = RFC5322_DISPLAY_SPECIALS_RE.test(appName)
    ? `"${appName.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
    : appName;
  return `${display} <no-reply@auth.api.band>`;
}

function withDefaultAppName(mailer: Mailer, appName: string): Mailer {
  return {
    send(message) {
      const explicitAppName = sanitizeOptionalAppName(message.data.appName);
      if (explicitAppName) {
        return mailer.send(message);
      }
      return mailer.send({
        ...message,
        data: { ...message.data, appName },
      });
    },
  };
}

export function resolveMailer(env: AuthEnv): Mailer {
  const appName = resolveAppName(env);
  let baseMailer: Mailer;
  if (env.MAILER) {
    baseMailer = withDefaultAppName(env.MAILER, appName);
  } else {
    const apiKey = env.RESEND_API_KEY?.trim();
    if (apiKey) {
      const devApiUrl =
        env.ENVIRONMENT === "dev" && env.MAIL_API_URL?.trim() ? env.MAIL_API_URL.trim() : undefined;
      baseMailer = createResendMailer({
        apiKey,
        from: env.MAIL_FROM?.trim() || formatDefaultMailFrom(appName),
        appName,
        ...(devApiUrl ? { apiUrl: devApiUrl } : {}),
      });
    } else {
      baseMailer = createFailClosedMailer();
    }
  }

  return withMailAudit(baseMailer, {
    onSendFailure: (info) => recordMailFailureAudit(env.DB, info),
  });
}

function ensureVerifyCallbackUrl(rawUrl: string, baseUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const current = parsed.searchParams.get("callbackURL");
    if (!current || current === "/") {
      const origin = baseUrl.replace(/\/$/, "");
      parsed.searchParams.set("callbackURL", `${origin}/verify-email?verified=1`);
    }
    return parsed.href;
  } catch {
    return rawUrl;
  }
}

/** OIDC 只开放这些 scope；禁用 offline_access，access token 保持 opaque（见 PRD FR-B23 / FR-B41） */
export const OAUTH_SCOPES = ["openid", "profile", "email"] as const;

/** 唯一开放的授权类型（FR-B41 / C03：禁用 refresh_token 与 client_credentials） */
export const OAUTH_GRANT_TYPES = ["authorization_code"] as const;

function uiOrigin(env: AuthEnv): string {
  return (env.AUTH_UI_ORIGIN?.trim() || env.BETTER_AUTH_URL).replace(/\/$/, "");
}

function resolveTrustedOrigins(env: AuthEnv): string[] {
  const origins = new Set<string>();
  for (const candidate of [env.BETTER_AUTH_URL, env.AUTH_UI_ORIGIN, env.ADMIN_UI_ORIGIN]) {
    const trimmed = candidate?.trim();
    if (!trimmed) continue;
    try {
      origins.add(new URL(trimmed).origin);
    } catch {
      // 忽略无效配置值，避免启动阶段崩溃
    }
  }
  return [...origins];
}

/**
 * 构建 Better Auth 选项。
 * 注意：这是唯一允许出现 Better Auth 配置的地方。
 * 能力开关按 resolveCapabilities(env, config?.capabilities) 注册插件；
 * 官方迁移生成器显式传入 ALL_CAPABILITIES_ENABLED 以保证表结构完整无漂移。
 */
export function buildAuthOptions(
  env: AuthEnv,
  config?: BuildAuthOptionsConfig,
): BetterAuthOptions {
  const ui = uiOrigin(env);
  const appName = resolveAppName(env);
  const capabilities = resolveCapabilities(env, config?.capabilities);

  const plugins: BetterAuthPlugin[] = [];

  if (capabilities.multiSession) {
    // 多账号会话：/multi-session/list-device-sessions 与 /set-active 供账号选择页使用
    plugins.push(multiSession());
  }

  if (capabilities.jwt) {
    // ID Token 用非对称签名，公钥经 /jwks 发布；access token 不配 resource 时保持 opaque
    plugins.push(jwt());
  }

  if (capabilities.oauthProvider) {
    // OIDC/OAuth 2.1 授权服务器。端点前缀 /oauth2/*：
    //   /oauth2/authorize  /oauth2/token  /oauth2/userinfo
    //   /oauth2/consent    /oauth2/continue  /.well-known/openid-configuration
    plugins.push(
      oauthProvider({
        loginPage: `${ui}/login`,
        consentPage: `${ui}/consent`,
        // FR-B52：prompt=select_account 必须显式配置页面，1.7.29 未配置会直接
        // 返回 unsupported_prompt_select_account。shouldRedirect 保持 false：
        // 账号选择只由客户端显式 prompt 触发，不在每次 authorize 自动跳转。
        selectAccount: {
          page: `${ui}/select-account`,
          shouldRedirect: async () => false,
        },
        scopes: [...OAUTH_SCOPES],
        grantTypes: [...OAUTH_GRANT_TYPES],
        // pairwise sub = HMAC-SHA256(pairwiseSecret, `${sector}.${user_id}`)，原生能力
        pairwiseSecret: env.PAIRWISE_SECRET,
        // client_secret 只存哈希；支持非破坏性重叠窗口轮换（FR-B21）
        storeClientSecret: {
          hash: sha256Base64Url,
          verify: verifyStoredClientSecretValue,
        },
        // 租户由平台后台登记，不允许匿名动态注册
        allowDynamicClientRegistration: false,
      }),
    );
  }

  if (capabilities.admin) {
    // 官方 admin + access 四层角色插件；内置危险端点（impersonate / removeUser）由 allowlist 严格禁用（FR-B46 / FR-B63）
    plugins.push(
      admin({
        ac: accessControl,
        roles: platformRoles,
        adminRoles: [...PLATFORM_ADMIN_ROLES],
      }),
    );
  }

  if (capabilities.twoFactor) {
    // 官方双因素认证插件（TOTP / 备份码，FR-B31 / FR-B33）
    plugins.push(
      twoFactor({
        issuer: appName,
      }),
    );
  }

  if (capabilities.governance) {
    const trustedOrigins = resolveTrustedOrigins(env);
    const parsedQuota = Number(env.BLIND_MATCH_DAILY_QUOTA);
    const parsedCoolingDays = Number(env.DELETION_COOLING_OFF_DAYS);
    const parsedRetentionDays = Number(env.AUDIT_RETENTION_DAYS);
    const mailer = resolveMailer(env);
    // 平台治理差异：租户注册表、站点管理员、三层策略、预演票据、盲匹配、审计与高危 step-up、生命周期与事件重投
    plugins.push(
      governancePlugin({
        appName,
        baseUrl: env.BETTER_AUTH_URL,
        environment: env.ENVIRONMENT ?? "prod",
        pairwiseSecret: env.PAIRWISE_SECRET,
        appSecret: env.BETTER_AUTH_SECRET,
        tombstoneSecret: env.TOMBSTONE_SECRET,
        mailerConfigured: Boolean(env.MAILER || env.RESEND_API_KEY?.trim()),
        mailer: {
          send: (msg) =>
            mailer.send({
              to: msg.to,
              template: msg.template as never,
              data: msg.data as never,
              locale: msg.locale,
              idempotencyKey: msg.idempotencyKey,
            }),
        },
        deliverOutboxById: (outboxId, opts) => deliverSingleOutboxEvent(env, outboxId, opts),
        // 注入 Better Auth 官方对称加解密器，确保 /platform/admin/2fa/* 与官方 /two-factor/* 100% 互通
        twoFactorCrypto: {
          encrypt: (data) => symmetricEncrypt({ key: env.BETTER_AUTH_SECRET, data }),
          decrypt: (data) => symmetricDecrypt({ key: env.BETTER_AUTH_SECRET, data }),
        },
        // 注入 D1 实例供 /platform/audit-logs 真 SQL 复合游标分页与盲匹配配额原子自增下推
        ...(env.DB && typeof env.DB.prepare === "function" ? { db: env.DB } : {}),
        trustedOrigins,
        capabilities: { ...capabilities },
        requireAdmin2FA: true,
        ...(Number.isFinite(parsedQuota) && parsedQuota > 0
          ? { blindMatchDailyQuota: Math.floor(parsedQuota) }
          : {}),
        ...(Number.isFinite(parsedCoolingDays) && parsedCoolingDays >= 0
          ? { deletionCoolingOffDays: parsedCoolingDays }
          : {}),
        ...(Number.isFinite(parsedRetentionDays) && parsedRetentionDays > 0
          ? { auditRetentionDays: Math.floor(parsedRetentionDays) }
          : {}),
      }),
    );
  }

  return {
    appName,
    baseURL: env.BETTER_AUTH_URL,
    // 根路径挂载：issuer 必须是 https://auth.api.band（FR-B41）。
    // Better Auth 默认 basePath=/api/auth 会让 issuer 变成 .../api/auth，不符合 OIDC 要求。
    basePath: "/",
    secret: env.BETTER_AUTH_SECRET,
    // 登录页与管理台同源或本地独立开发时允许带 cookie 调用认证端点
    trustedOrigins: resolveTrustedOrigins(env),
    // D1 binding 直接传入。Better Auth 1.7.29 的 { dialect, type } 分支期望
    // dialect 为 Kysely Dialect 实例，不读 connection 字段；传 "sqlite" 字符串会在运行时失败。
    database: env.DB,

    // 不配置 secondaryStorage / cookieCache：D1 是会话唯一真相源
    session: { storeSessionInDatabase: true, cookieCache: { enabled: false } },

    emailAndPassword: {
      enabled: capabilities.emailPassword,
      requireEmailVerification: capabilities.emailVerification,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      async sendResetPassword({ user, url }) {
        if (isSyntheticEmail(user.email)) {
          throw new AppError("forbidden", "该账号不支持通过邮箱找回密码");
        }
        const mailer = resolveMailer(env);
        await mailer.send({
          to: user.email,
          template: "reset_password",
          data: { url, userName: user.name },
        });
      },
    },

    emailVerification: {
      sendOnSignUp: capabilities.emailVerification,
      async sendVerificationEmail({ user, url }) {
        if (isSyntheticEmail(user.email)) return;
        const mailer = resolveMailer(env);
        await mailer.send({
          to: user.email,
          template: "verify_email",
          data: {
            url: ensureVerifyCallbackUrl(url, env.BETTER_AUTH_URL),
            userName: user.name,
          },
        });
      },
    },

    // 全局桶只兜底；口令与令牌端点单独收紧，发现/JWKS 是公开只读端点不限流。
    // 单一全局 max=10 会让正常站点在 discovery + JWKS + token 校验时被误伤。
    rateLimit: {
      enabled: true,
      storage: "database",
      window: 60,
      max: 60,
      customRules: {
        "/sign-in/email": { window: 60, max: 10 },
        "/sign-up/email": { window: 3600, max: 5 },
        "/oauth2/token": { window: 60, max: 30 },
        "/oauth2/authorize": { window: 60, max: 30 },
        "/.well-known/openid-configuration": false,
        "/jwks": false,
      },
    },

    // Cloudflare 在边缘注入 CF-Connecting-IP；不配置会让所有请求落进同一个限流桶
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },

    plugins,
  };
}

export function createAuth(env: AuthEnv, config?: BuildAuthOptionsConfig) {
  return betterAuth(buildAuthOptions(env, config));
}

export type AuthInstance = ReturnType<typeof createAuth>;
export { FEATURE_REGISTRY, type FeatureRegistryEntry } from "./feature-registry.ts";
export {
  ALL_CAPABILITIES_ENABLED,
  CAPABILITY_KEYS,
  DEFAULT_PLATFORM_CAPABILITIES,
  resolveCapabilities,
  type CapabilitiesEnv,
  type CapabilityKey,
  type PlatformCapabilities,
} from "./capabilities.ts";
export {
  PLATFORM_ADMIN_ROLES,
  accessControl,
  accessStatements,
  platformRoles,
} from "./access.ts";
export {
  computeTombstoneHmac,
  generateTotpCode,
  isPrivateOrReservedHost,
  resolveEffectivePolicy,
  sanitizeAuditSnapshot,
  validateOptionalHttpsUrl,
  validateRedirectUris,
} from "@idp/governance";
export { isSyntheticEmail } from "@idp/mailer";
export { BACKCHANNEL_LOGOUT_EVENT_URI, LOGOUT_TOKEN_TYP } from "@idp/events";
export {
  AUTH_ENDPOINT_ALLOWLIST,
  FORBIDDEN_CLIENT_MANAGEMENT_PATHS,
  canonicalizeSecurityPathname,
  evaluateEndpointGuard,
  isForbiddenClientManagementPath,
  normalizePathname,
  type AllowlistRule,
  type EndpointGuardDecision,
} from "./endpoint-guard.ts";
export {
  deliverSingleOutboxEvent,
  runScheduledMaintenance,
  type OutboxDeliveryRunOptions,
  type ScheduledMaintenanceResult,
  type SingleDeliveryOutcome,
} from "./cron.ts";

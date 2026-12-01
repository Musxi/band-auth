/**
 * @idp/auth — 唯一 createAuth(env) 入口（§5.8）
 * 业务代码不得直接 import Better Auth 类型或配置。
 * OAuth/OIDC 用官方 @better-auth/oauth-provider；pairwise、prompt=none 均原生，
 * 不在自有插件里重造协议层。
 */
import { betterAuth } from "better-auth";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import {
  admin,
  anonymous,
  bearer,
  captcha,
  customSession,
  deviceAuthorization,
  emailOTP,
  generateExportedKeyPair,
  genericOAuth,
  haveIBeenPwned,
  jwt,
  lastLoginMethod,
  magicLink,
  multiSession,
  oAuthProxy,
  oauthPopup,
  oneTap,
  oneTimeToken,
  openAPI,
  organization,
  phoneNumber,
  twoFactor,
  username,
} from "better-auth/plugins";
import type { BetterAuthOptions } from "better-auth";
import type { BetterAuthPlugin } from "@better-auth/core";
import { APIError } from "@better-auth/core/error";
import { apiKey } from "@better-auth/api-key";
import { electron } from "@better-auth/electron";
import { oauthProvider } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import { scim } from "@better-auth/scim";
import { sso } from "@better-auth/sso";
import { stripe } from "@better-auth/stripe";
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
  isReservedUsername,
  loadPlatformPolicyDetails,
  sanitizeAuditSnapshot,
  sha256Base64Url,
  verifyStoredClientSecretValue,
  writeAuditLog,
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
  /** P4: 测试可注入的 SMS 发送器 */
  SMS_SENDER?: (msg: { phoneNumber: string; code: string }) => Promise<void>;
  /** P4: dev/容器测试用 SMS Mock HTTP 地址 */
  SMS_API_URL?: string;
  /** P4: 9 大社交登录凭据 */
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
  /** P4: 微信扫码应用凭据 */
  WECHAT_APP_ID?: string;
  WECHAT_APP_SECRET?: string;
  /** P4: 容器 Mock 微信开放平台地址 */
  WECHAT_MOCK_BASE_URL?: string;
  /** P4: Passkey Relying Party 配置 */
  PASSKEY_RP_ID?: string;
  PASSKEY_RP_NAME?: string;
  /** P4: Cloudflare Turnstile 站点密钥与服务端校验密钥 */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** P4: 容器 Mock Turnstile Siteverify 地址 */
  TURNSTILE_VERIFY_URL?: string;
  /** P4: 容器 Mock HIBP range API 地址前缀 */
  HIBP_API_URL?: string;
  /** P4: 短信单日限额与冷却秒数覆盖 */
  SMS_DAILY_LIMIT?: string;
  SMS_COOLDOWN_SECONDS?: string;
  /** P5: Stripe Webhook 密钥与测试注入 client */
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_CLIENT?: unknown;
  /** P6: 管理后台一键升级控制面配置 */
  UPGRADE_GITHUB_REPO?: string;
  UPGRADE_GITHUB_TOKEN?: string;
  UPGRADE_COOLDOWN_DAYS?: string;
  UPGRADE_OIDC_ISSUER?: string;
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
      const resolvedAppName = sanitizeOptionalAppName(message.data.appName) ?? appName;
      return mailer.send({
        ...message,
        data: { ...message.data, appName: resolvedAppName },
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

async function dispatchSmsCode(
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

function collectSocialProviders(env: AuthEnv, enabled: boolean) {
  const configuredIds: string[] = [];
  if (!enabled) {
    return { socialProviders: {}, configuredIds };
  }
  const socialProviders: Record<string, { clientId: string; clientSecret: string }> = {};
  const specs: ReadonlyArray<[string, string | undefined, string | undefined]> = [
    ["google", env.OAUTH_GOOGLE_CLIENT_ID, env.OAUTH_GOOGLE_CLIENT_SECRET],
    ["github", env.OAUTH_GITHUB_CLIENT_ID, env.OAUTH_GITHUB_CLIENT_SECRET],
    ["microsoft", env.OAUTH_MICROSOFT_CLIENT_ID, env.OAUTH_MICROSOFT_CLIENT_SECRET],
    ["discord", env.OAUTH_DISCORD_CLIENT_ID, env.OAUTH_DISCORD_CLIENT_SECRET],
    ["facebook", env.OAUTH_FACEBOOK_CLIENT_ID, env.OAUTH_FACEBOOK_CLIENT_SECRET],
    ["twitch", env.OAUTH_TWITCH_CLIENT_ID, env.OAUTH_TWITCH_CLIENT_SECRET],
    ["twitter", env.OAUTH_TWITTER_CLIENT_ID, env.OAUTH_TWITTER_CLIENT_SECRET],
    ["paypal", env.OAUTH_PAYPAL_CLIENT_ID, env.OAUTH_PAYPAL_CLIENT_SECRET],
    ["vercel", env.OAUTH_VERCEL_CLIENT_ID, env.OAUTH_VERCEL_CLIENT_SECRET],
  ];
  for (const [id, rawId, rawSecret] of specs) {
    const clientId = rawId?.trim();
    const clientSecret = rawSecret?.trim();
    if (clientId && clientSecret) {
      socialProviders[id] = { clientId, clientSecret };
      configuredIds.push(id);
    }
  }
  return { socialProviders, configuredIds };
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
  const mailer = resolveMailer(env);
  const { socialProviders, configuredIds } = collectSocialProviders(
    env,
    capabilities.socialProviders,
  );
  const wechatAppId = env.WECHAT_APP_ID?.trim() || "";
  const wechatAppSecret = env.WECHAT_APP_SECRET?.trim() || "";
  const wechatConfigured = Boolean(wechatAppId && wechatAppSecret);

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

  if (capabilities.socialProviders) {
    plugins.push(oauthPopup());
  }

  if (capabilities.oneTap) {
    const googleId = env.OAUTH_GOOGLE_CLIENT_ID?.trim() || "unconfigured-one-tap-client-id";
    plugins.push(oneTap({ clientId: googleId }));
  }

  if (capabilities.oAuthProxy) {
    plugins.push(oAuthProxy({ productionURL: env.BETTER_AUTH_URL }));
  }

  if (capabilities.wechatQr) {
    const wechatMockBase =
      env.ENVIRONMENT === "dev" && env.WECHAT_MOCK_BASE_URL?.trim()
        ? env.WECHAT_MOCK_BASE_URL.trim().replace(/\/$/, "")
        : "";
    const authUrl = wechatMockBase
      ? `${wechatMockBase}/connect/qrconnect`
      : "https://open.weixin.qq.com/connect/qrconnect";
    const tokenUrl = wechatMockBase
      ? `${wechatMockBase}/sns/oauth2/access_token`
      : "https://api.weixin.qq.com/sns/oauth2/access_token";
    const userInfoUrl = wechatMockBase
      ? `${wechatMockBase}/sns/userinfo`
      : "https://api.weixin.qq.com/sns/userinfo";

    plugins.push(
      genericOAuth({
        config: [
          {
            providerId: "wechat",
            clientId: wechatAppId || "unconfigured-wechat-app-id",
            clientSecret: wechatAppSecret || "unconfigured-wechat-app-secret",
            authorizationUrl: authUrl,
            tokenUrl,
            scopes: ["snsapi_login"],
            pkce: false,
            getToken: async ({ code }) => {
              const u = new URL(tokenUrl);
              u.searchParams.set("appid", wechatAppId);
              u.searchParams.set("secret", wechatAppSecret);
              u.searchParams.set("code", code);
              u.searchParams.set("grant_type", "authorization_code");
              const res = await fetch(u.toString(), { method: "GET" });
              const data = (await res.json()) as Record<string, unknown>;
              if (!res.ok || data.errcode) {
                throw new AppError(
                  "forbidden",
                  `微信授权换票失败：${String(data.errmsg || res.status)}`,
                );
              }
              return {
                accessToken: String(data.access_token || ""),
                refreshToken:
                  typeof data.refresh_token === "string" ? data.refresh_token : undefined,
                tokenType: "Bearer",
                scopes: typeof data.scope === "string" ? data.scope.split(",") : ["snsapi_login"],
                raw: data,
              };
            },
            getUserInfo: async (tokens) => {
              const rawToken = (tokens.raw ?? {}) as Record<string, unknown>;
              const openid = typeof rawToken.openid === "string" ? rawToken.openid : "";
              let unionid = typeof rawToken.unionid === "string" ? rawToken.unionid : "";
              let nickname = "";
              let headimgurl: string | undefined;

              if (tokens.accessToken && openid) {
                const infoUrl = new URL(userInfoUrl);
                infoUrl.searchParams.set("access_token", tokens.accessToken);
                infoUrl.searchParams.set("openid", openid);
                const infoRes = await fetch(infoUrl.toString(), { method: "GET" });
                if (infoRes.ok) {
                  const infoData = (await infoRes.json().catch(() => null)) as Record<
                    string,
                    unknown
                  > | null;
                  if (infoData) {
                    if (!unionid && typeof infoData.unionid === "string") {
                      unionid = infoData.unionid;
                    }
                    if (typeof infoData.nickname === "string") nickname = infoData.nickname;
                    if (typeof infoData.headimgurl === "string") headimgurl = infoData.headimgurl;
                  }
                }
              }

              if (!unionid) {
                // 检查平台策略是否由 super_admin 显式开启 openid 降级模式
                let fallbackAllowed = false;
                if (env.DB && typeof env.DB.prepare === "function") {
                  try {
                    const row = await env.DB.prepare(
                      `SELECT "wechatAllowOpenidFallback" FROM "cidPlatformPolicy" WHERE "policyKey" = 'default' LIMIT 1`,
                    )
                      .bind()
                      .first<{ wechatAllowOpenidFallback?: number | boolean | null }>();
                    fallbackAllowed = Boolean(row?.wechatAllowOpenidFallback);
                  } catch {
                    fallbackAllowed = false;
                  }
                }
                const auditAdapter =
                  env.DB && typeof env.DB.prepare === "function"
                    ? {
                        findOne: async () => null,
                        findMany: async () => [],
                        create: async (args: { data: Record<string, unknown> }) => {
                          const d = args.data;
                          const id = `aud_wx_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
                          await env.DB.prepare(
                            `INSERT INTO "cidAuditLog" ("id", "actorId", "actorRole", "action", "tenantId", "siteId", "targetType", "targetId", "result", "reason", "targetSnapshotJson", "ipHash", "createdAt")
                             VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, NULL, ?)`,
                          )
                            .bind(
                              id,
                              String(d.actorId ?? "system:wechat"),
                              String(d.actorRole ?? "system"),
                              String(d.action ?? "auth.wechat.unionid_missing"),
                              String(d.targetType ?? "oauth_provider"),
                              String(d.targetId ?? "wechat"),
                              String(d.result ?? "denied"),
                              d.reason ? String(d.reason) : null,
                              d.targetSnapshotJson ? String(d.targetSnapshotJson) : null,
                              new Date().toISOString(),
                            )
                            .run();
                          return { id };
                        },
                        update: async () => ({}),
                        delete: async () => {},
                        count: async () => 0,
                      }
                    : null;

                if (!fallbackAllowed || !openid) {
                  if (auditAdapter) {
                    await writeAuditLog(auditAdapter as never, {
                      actorRole: "anonymous",
                      action: "auth.wechat.unionid_missing",
                      targetType: "oauth_provider",
                      targetId: "wechat",
                      result: "denied",
                      reason: "missing_unionid",
                      snapshot: { hasOpenid: Boolean(openid) },
                    }).catch(() => {});
                  }
                  throw APIError.fromStatus("FORBIDDEN", {
                    code: "WECHAT_UNIONID_MISSING",
                    message: "微信登录必须提供 unionid（当前账号缺少 unionid，已拒绝登录并告警）",
                  });
                }

                if (auditAdapter) {
                  await writeAuditLog(auditAdapter as never, {
                    actorRole: "anonymous",
                    action: "auth.wechat.fallback_used",
                    targetType: "oauth_provider",
                    targetId: "wechat",
                    result: "success",
                    reason: "super_admin_openid_fallback",
                    snapshot: { openidSuffix: openid.slice(-6) },
                  }).catch(() => {});
                }
              }

              const subjectId = unionid ? `union_${unionid}` : `open_${openid}`;
              return {
                id: subjectId,
                name: nickname || "微信用户",
                email: `wx_${subjectId}@no-reply.idp.internal`,
                emailVerified: true,
                image: headimgurl,
                unionid: unionid || undefined,
                openid: openid || undefined,
              };
            },
          },
        ],
      }),
    );
  }

  if (capabilities.username) {
    plugins.push(
      username({
        minUsernameLength: 3,
        maxUsernameLength: 30,
        usernameValidator: (val) =>
          /^[a-zA-Z0-9_]{3,30}$/.test(val) && !isReservedUsername(val),
      }),
    );
  }

  if (capabilities.phoneNumber) {
    plugins.push(
      phoneNumber({
        otpLength: 6,
        expiresIn: 300,
        signUpOnVerification: {
          getTempEmail: (phone) =>
            `phone_${phone.replace(/[^0-9a-zA-Z]/g, "")}@no-reply.idp.internal`,
          getTempName: (phone) => `手机用户_${phone.slice(-4)}`,
        },
        sendOTP: async ({ phoneNumber: targetPhone, code }) => {
          await dispatchSmsCode(env, targetPhone, code);
        },
        sendPasswordResetOTP: async ({ phoneNumber: targetPhone, code }) => {
          await dispatchSmsCode(env, targetPhone, code);
        },
      }),
    );
  }

  if (capabilities.emailOtp) {
    plugins.push(
      emailOTP({
        expiresIn: 300,
        async sendVerificationOTP({ email, otp }) {
          if (isSyntheticEmail(email)) {
            throw new AppError("forbidden", "合成邮箱不支持验证码登录");
          }
          await mailer.send({
            to: email,
            template: "two_factor_otp",
            data: { code: otp, userName: email, expiresMinutes: 5 },
          });
        },
      }),
    );
  }

  if (capabilities.magicLink) {
    plugins.push(
      magicLink({
        expiresIn: 300,
        async sendMagicLink({ email, url, token }) {
          if (isSyntheticEmail(email)) {
            throw new AppError("forbidden", "合成邮箱不支持魔法链接登录");
          }
          // Better Auth 1.7.29 在 basePath="/" 时会生成 new URL("//magic-link/verify", origin)，
          // 被 WHATWG URL 解析为 host="magic-link"；在此重建为同源 /magic-link/verify。
          let normalizedUrl = url;
          try {
            const parsedRaw = new URL(url);
            const fixed = new URL("/magic-link/verify", env.BETTER_AUTH_URL);
            parsedRaw.searchParams.forEach((v, k) => fixed.searchParams.set(k, v));
            if (!fixed.searchParams.has("token") && token) {
              fixed.searchParams.set("token", token);
            }
            normalizedUrl = fixed.toString();
          } catch {
            // keep original url
          }
          await mailer.send({
            to: email,
            template: "verify_email",
            data: { url: normalizedUrl, userName: email, expiresMinutes: 5 },
          });
        },
      }),
    );
  }

  if (capabilities.passkey) {
    let defaultRpId = "localhost";
    try {
      defaultRpId = new URL(env.BETTER_AUTH_URL).hostname;
    } catch {
      defaultRpId = "localhost";
    }
    plugins.push(
      passkey({
        rpID: env.PASSKEY_RP_ID?.trim() || defaultRpId,
        rpName: env.PASSKEY_RP_NAME?.trim() || appName,
        origin: ui,
      }),
    );
  }

  if (capabilities.anonymous) {
    plugins.push(
      anonymous({
        emailDomainName: "no-reply.idp.internal",
      }),
    );
  }

  if (capabilities.captcha) {
    const turnstileSecret = env.TURNSTILE_SECRET_KEY?.trim() || "";
    if (turnstileSecret || config?.capabilities === ALL_CAPABILITIES_ENABLED) {
      plugins.push(
        captcha({
          provider: "cloudflare-turnstile",
          secretKey: turnstileSecret || "1x0000000000000000000000000000000AA",
          ...(env.ENVIRONMENT === "dev" && env.TURNSTILE_VERIFY_URL?.trim()
            ? { siteVerifyURLOverride: env.TURNSTILE_VERIFY_URL.trim() }
            : {}),
          endpoints: ["/sign-up/email", "/sign-in/email", "/request-password-reset"],
        }),
      );
    }
  }

  if (capabilities.haveIBeenPwned) {
    plugins.push(
      haveIBeenPwned({
        // 测试环境传入 HIBP_API_URL 时由 governancePlugin before hook 请求 Mock 服务，避免外网依赖
        enabled: !env.HIBP_API_URL?.trim(),
        customPasswordCompromisedMessage: "该密码已在公开泄露库中出现，请更换强度更高的密码",
      }),
    );
  }

  if (capabilities.lastLoginMethod) {
    plugins.push(lastLoginMethod());
  }

  // ---------- P5：企业管理、组织、联邦与扩展插件 ----------
  if (capabilities.organization) {
    plugins.push(organization());
  }

  if (capabilities.sso) {
    plugins.push(sso());
  }

  if (capabilities.apiKey) {
    plugins.push(apiKey());
  }

  if (capabilities.deviceAuthorization) {
    plugins.push(
      deviceAuthorization({
        verificationUri: "/device",
      }),
    );
  }

  if (capabilities.bearer) {
    plugins.push(bearer());
  }

  if (capabilities.openAPI) {
    plugins.push(openAPI());
  }

  if (capabilities.oneTimeToken) {
    plugins.push(oneTimeToken());
  }

  if (capabilities.electron) {
    plugins.push(electron());
  }

  if (capabilities.stripe) {
    const webhookSecret = env.STRIPE_WEBHOOK_SECRET?.trim() || "";
    if (webhookSecret || env.STRIPE_CLIENT || config?.capabilities === ALL_CAPABILITIES_ENABLED) {
      const effectiveSecret = webhookSecret || "whsec_band_auth_placeholder_secret";
      const client =
        env.STRIPE_CLIENT ??
        ({
          webhooks: {
            async constructEventAsync(payload: string | ArrayBuffer, sigHeader: string, secret: string) {
              const rawText =
                typeof payload === "string" ? payload : new TextDecoder().decode(payload);
              const parts = Object.fromEntries(
                String(sigHeader || "")
                  .split(",")
                  .map((kv) => kv.split("="))
                  .filter((p) => p.length === 2)
                  .map(([k, v]) => [k!.trim(), v!.trim()]),
              );
              if (!parts.t || !parts.v1) {
                throw new Error("Invalid stripe-signature header");
              }
              const key = await crypto.subtle.importKey(
                "raw",
                new TextEncoder().encode(secret),
                { name: "HMAC", hash: "SHA-256" },
                false,
                ["sign"],
              );
              const mac = await crypto.subtle.sign(
                "HMAC",
                key,
                new TextEncoder().encode(`${parts.t}.${rawText}`),
              );
              const expectedHex = Array.from(new Uint8Array(mac))
                .map((b) => b.toString(16).padStart(2, "0"))
                .join("");
              if (expectedHex !== parts.v1.toLowerCase()) {
                throw new Error("Invalid stripe webhook signature");
              }
              return JSON.parse(rawText) as { id: string; type: string; data: unknown };
            },
          },
        } as unknown);

      plugins.push(
        stripe({
          stripeClient: client as never,
          stripeWebhookSecret: effectiveSecret,
        }),
      );
    }
  }

  if (capabilities.customSession) {
    plugins.push(
      customSession(async ({ user, session }) => {
        const u = user as Record<string, unknown>;
        const s = session as Record<string, unknown>;
        return {
          user,
          session,
          extensions: {
            displayRole: typeof u.role === "string" ? u.role : "user",
            impersonatedBy: typeof s.impersonatedBy === "string" ? s.impersonatedBy : null,
            locale: typeof u.locale === "string" ? u.locale : "zh-CN",
            department: typeof u.department === "string" ? u.department : null,
          },
        };
      }),
    );
  }

  if (capabilities.governance) {
    const trustedOrigins = resolveTrustedOrigins(env);
    const parsedQuota = Number(env.BLIND_MATCH_DAILY_QUOTA);
    const parsedCoolingDays = Number(env.DELETION_COOLING_OFF_DAYS);
    const parsedRetentionDays = Number(env.AUDIT_RETENTION_DAYS);
    const parsedSmsLimit = Number(env.SMS_DAILY_LIMIT);
    const parsedSmsCooldown = Number(env.SMS_COOLDOWN_SECONDS);

    // 平台治理差异：租户注册表、站点管理员、三层策略、预演票据、盲匹配、审计与高危 step-up、生命周期、P4 策略与 JWKS 轮换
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
        configuredSocialProviders: configuredIds,
        wechatConfigured,
        turnstileSiteKey: env.TURNSTILE_SITE_KEY?.trim() || null,
        ...(env.ENVIRONMENT === "dev" && env.HIBP_API_URL?.trim()
          ? { hibpApiUrl: env.HIBP_API_URL.trim() }
          : {}),
        ...(Number.isFinite(parsedSmsLimit) && parsedSmsLimit > 0
          ? { smsDailyLimit: Math.floor(parsedSmsLimit) }
          : {}),
        ...(Number.isFinite(parsedSmsCooldown) && parsedSmsCooldown > 0
          ? { smsCooldownSeconds: Math.floor(parsedSmsCooldown) }
          : {}),
        ...(capabilities.jwt
          ? {
              rotateJwkKey: async ({ adapter, secret }) => {
                const { publicWebKey, privateWebKey, alg, cfg } =
                  await generateExportedKeyPair();
                const crv =
                  cfg && "crv" in cfg && typeof cfg.crv === "string"
                    ? cfg.crv
                    : typeof publicWebKey.crv === "string"
                      ? publicWebKey.crv
                      : null;
                const encryptedPrivateKey = JSON.stringify(
                  await symmetricEncrypt({
                    key: secret,
                    data: JSON.stringify(privateWebKey),
                  }),
                );
                const nowDate = new Date();
                const created = await adapter.create<{ id: string }>({
                  model: "jwks",
                  data: {
                    alg,
                    ...(crv ? { crv } : {}),
                    publicKey: JSON.stringify(publicWebKey),
                    privateKey: encryptedPrivateKey,
                    createdAt: nowDate,
                  },
                });
                return {
                  id: created.id,
                  alg,
                  crv,
                  createdAt: nowDate.toISOString(),
                };
              },
            }
          : {}),
    // 注入 D1 实例供 /platform/audit-logs 真 SQL 复合游标分页与盲匹配配额原子自增下推
        ...(env.DB && typeof env.DB.prepare === "function" ? { db: env.DB } : {}),
        trustedOrigins,
        capabilities: { ...capabilities },
        requireAdmin2FA: true,
        upgradeCurrentVersion: LOCKED_BETTER_AUTH_VERSION,
        upgradePackages: INTEGRATED_OFFICIAL_PACKAGES,
        ...(env.UPGRADE_GITHUB_REPO?.trim()
          ? { upgradeGithubRepo: env.UPGRADE_GITHUB_REPO.trim() }
          : {}),
        ...(env.UPGRADE_GITHUB_TOKEN?.trim()
          ? { upgradeGithubToken: env.UPGRADE_GITHUB_TOKEN.trim() }
          : {}),
        ...(env.UPGRADE_COOLDOWN_DAYS?.trim() &&
        Number.isFinite(Number(env.UPGRADE_COOLDOWN_DAYS))
          ? { upgradeCooldownDays: Number(env.UPGRADE_COOLDOWN_DAYS) }
          : {}),
        ...(env.UPGRADE_OIDC_ISSUER?.trim()
          ? { upgradeOidcIssuer: env.UPGRADE_OIDC_ISSUER.trim() }
          : {}),
        ...(env.UPGRADE_OIDC_JWKS_URL?.trim()
          ? { upgradeOidcJwksUrl: env.UPGRADE_OIDC_JWKS_URL.trim() }
          : {}),
        ...(env.UPGRADE_NPM_REGISTRY_URL?.trim()
          ? { upgradeNpmRegistryUrl: env.UPGRADE_NPM_REGISTRY_URL.trim() }
          : {}),
        ...(env.UPGRADE_GITHUB_API_URL?.trim()
          ? { upgradeGithubApiUrl: env.UPGRADE_GITHUB_API_URL.trim() }
          : {}),
        ...(env.ENVIRONMENT === "dev" && env.UPGRADE_ALLOW_DEV_LOCALHOST === "true"
          ? { upgradeAllowDevLocalhost: true }
          : {}),
        ...(env.UPGRADE_FETCH ? { upgradeFetch: env.UPGRADE_FETCH } : {}),
        ...(env.UPGRADE_VERIFY_OIDC_JWT ? { verifyOidcJwt: env.UPGRADE_VERIFY_OIDC_JWT } : {}),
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

  // 在 governancePlugin 之后初始化 @better-auth/scim，以便其 init 读取 D1 事务桥接
  if (capabilities.scim) {
    const scimSecret = (env.PAIRWISE_SECRET || env.BETTER_AUTH_SECRET || "band-auth-scim-secret-default").padEnd(
      32,
      "0",
    );
    plugins.push(
      scim({
        connections: [],
        managedConnections: {
          credentialHashSecret: scimSecret,
        },
        authentication: {
          verifyBearerToken: async ({ token }, { database }) => {
            const tokenHash = await sha256Base64Url(token);
            const row = await database.findOne<{
              id: string;
              tenantId: string;
              connectionId: string;
              scopesJson: string;
              enabled: boolean | number;
              revokedAt?: string | Date | null;
            }>({
              model: "cidScimTenantToken",
              where: [{ field: "tokenHash", value: tokenHash }],
            });
            if (!row || !row.enabled || row.revokedAt) {
              return null;
            }
            let scopes: Array<
              "scim.users.read" | "scim.users.write" | "scim.groups.read" | "scim.groups.write"
            > = ["scim.users.read", "scim.users.write", "scim.groups.read", "scim.groups.write"];
            try {
              const parsed = JSON.parse(row.scopesJson);
              if (Array.isArray(parsed) && parsed.length > 0) {
                scopes = parsed;
              }
            } catch {
              // keep default scopes
            }
            return {
              connection: {
                id: row.connectionId,
                provisioningDomainId: row.tenantId,
              },
              credentialId: row.id,
              scopes,
            };
          },
        },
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

    // P5: 用户表标准业务扩展字段（locale / department）
    user: {
      additionalFields: {
        locale: {
          type: "string",
          required: false,
          defaultValue: "zh-CN",
          input: true,
        },
        department: {
          type: "string",
          required: false,
          input: true,
        },
      },
    },

    // P4: 9 大社交 provider 按凭据就绪状态条件注册
    socialProviders,

    // P4: 严禁跨 provider 同邮箱隐式自动合并（TC-P4-04），必须经过显式绑定认领
    account: {
      accountLinking: {
        enabled: true,
        trustedProviders: [],
        allowDifferentEmails: false,
        disableImplicitLinking: true,
      },
    },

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
      max: 300,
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
  ALL_LOGIN_METHODS,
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

/**
 * @idp/auth — 唯一 createAuth(env) 入口（§5.8）
 * 业务代码不得直接 import Better Auth 类型或配置。
 * 支持同源内嵌托管与独立子域前后端分离部署（可配置 UI 路由 + 跨子域签名 Cookie + 白名单 Origin）。
 */
import { betterAuth } from "better-auth";
import {
  admin,
  anonymous,
  captcha,
  emailOTP,
  haveIBeenPwned,
  jwt,
  lastLoginMethod,
  magicLink,
  multiSession,
  oAuthProxy,
  oauthPopup,
  oneTap,
  phoneNumber,
  twoFactor,
  username,
} from "better-auth/plugins";
import type { BetterAuthOptions } from "better-auth";
import type { BetterAuthPlugin } from "@better-auth/core";
import { oauthProvider } from "@better-auth/oauth-provider";
import { passkey } from "@better-auth/passkey";
import { AppError } from "@idp/contracts";
import { isSyntheticEmail } from "@idp/mailer";
import {
  isReservedUsername,
  sha256Base64Url,
  verifyStoredClientSecretValue,
} from "@idp/governance";
import {
  PLATFORM_ADMIN_ROLES,
  accessControl,
  platformRoles,
} from "./access.ts";
import {
  ALL_CAPABILITIES_ENABLED,
  resolveCapabilities,
} from "./capabilities.ts";
import {
  OAUTH_GRANT_TYPES,
  OAUTH_SCOPES,
  dispatchSmsCode,
  ensureVerifyCallbackUrl,
  resolveAppName,
  resolveDeploymentContext,
  resolveMailer,
  type AuthEnv,
  type BuildAuthOptionsConfig,
} from "./env.ts";
import {
  buildEnterprisePreGovernancePlugins,
  buildScimPostGovernancePlugin,
} from "./enterprise-plugins.ts";
import { buildGovernanceBridgePlugin } from "./governance-bridge.ts";
import {
  buildWechatGenericOAuthPlugin,
  collectSocialProviders,
} from "./social-providers.ts";

/**
 * 构建 Better Auth 选项（唯一装配点）。
 */
export function buildAuthOptions(
  env: AuthEnv,
  config?: BuildAuthOptionsConfig,
): BetterAuthOptions {
  const deployment = resolveDeploymentContext(env);
  const ui = deployment.uiOrigin;
  const routes = deployment.uiRoutes;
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
    plugins.push(multiSession());
  }

  if (capabilities.jwt) {
    plugins.push(jwt());
  }

  if (capabilities.oauthProvider) {
    plugins.push(
      oauthProvider({
        loginPage: `${ui}${routes.login}`,
        consentPage: `${ui}${routes.consent}`,
        selectAccount: {
          page: `${ui}${routes.selectAccount}`,
          shouldRedirect: async () => false,
        },
        scopes: [...OAUTH_SCOPES],
        grantTypes: [...OAUTH_GRANT_TYPES],
        pairwiseSecret: env.PAIRWISE_SECRET,
        storeClientSecret: {
          hash: sha256Base64Url,
          verify: verifyStoredClientSecretValue,
        },
        allowDynamicClientRegistration: false,
      }),
    );
  }

  if (capabilities.admin) {
    plugins.push(
      admin({
        ac: accessControl,
        roles: platformRoles,
        adminRoles: [...PLATFORM_ADMIN_ROLES],
      }),
    );
  }

  if (capabilities.twoFactor) {
    plugins.push(twoFactor({ issuer: appName }));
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
    plugins.push(buildWechatGenericOAuthPlugin(env, wechatAppId, wechatAppSecret));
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
    const rpId =
      env.PASSKEY_RP_ID?.trim() ||
      (deployment.cookieDomain ? deployment.cookieDomain.replace(/^\.+/, "") : defaultRpId);
    plugins.push(
      passkey({
        rpID: rpId,
        rpName: env.PASSKEY_RP_NAME?.trim() || appName,
        origin: ui,
      }),
    );
  }

  if (capabilities.anonymous) {
    plugins.push(anonymous({ emailDomainName: "no-reply.idp.internal" }));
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
        enabled: !env.HIBP_API_URL?.trim(),
        customPasswordCompromisedMessage: "该密码已在公开泄露库中出现，请更换强度更高的密码",
      }),
    );
  }

  if (capabilities.lastLoginMethod) {
    plugins.push(lastLoginMethod());
  }

  // 企业管理、组织、联邦与扩展插件
  plugins.push(...buildEnterprisePreGovernancePlugins(env, capabilities, config));

  if (capabilities.governance) {
    plugins.push(
      buildGovernanceBridgePlugin({
        env,
        appName,
        capabilities,
        mailer,
        configuredIds,
        wechatConfigured,
        trustedOrigins: deployment.trustedOrigins,
        cookieDomain: deployment.cookieDomain,
      }),
    );
  }

  if (capabilities.scim) {
    plugins.push(buildScimPostGovernancePlugin(env));
  }

  const isHttpsCore = env.BETTER_AUTH_URL.startsWith("https://");

  return {
    appName,
    baseURL: env.BETTER_AUTH_URL,
    basePath: "/",
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: deployment.trustedOrigins,
    database: env.DB,

    // D1 是会话唯一真相源
    session: { storeSessionInDatabase: true, cookieCache: { enabled: false } },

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

    socialProviders,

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
        await mailer.send({
          to: user.email,
          template: "verify_email",
          data: {
            url: ensureVerifyCallbackUrl(url, ui, routes.verifyEmail),
            userName: user.name,
          },
        });
      },
    },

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

    advanced: {
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] },
      ...(deployment.cookieDomain
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: deployment.cookieDomain,
            },
            defaultCookieAttributes: {
              httpOnly: true,
              secure: isHttpsCore,
              sameSite: "lax" as const,
            },
          }
        : {}),
    },

    plugins,
  };
}

export function createAuth(env: AuthEnv, config?: BuildAuthOptionsConfig) {
  return betterAuth(buildAuthOptions(env, config));
}

export type AuthInstance = ReturnType<typeof createAuth>;
export {
  INTEGRATED_OFFICIAL_PACKAGES,
  LOCKED_BETTER_AUTH_VERSION,
  OAUTH_GRANT_TYPES,
  OAUTH_SCOPES,
  resolveAppName,
  resolveDeploymentContext,
  resolveMailer,
  resolveTrustedOrigins,
  resolveUiOrigin,
  type AuthEnv,
  type BuildAuthOptionsConfig,
} from "./env.ts";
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

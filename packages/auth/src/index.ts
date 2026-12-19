/**
 * @idp/auth — 唯一 createAuth(env) 入口（§5.8）
 * 业务代码不得直接 import Better Auth 类型或配置。
 * 支持同源内嵌托管与独立子域前后端分离部署（可配置 UI 路由 + 跨子域签名 Cookie + 白名单 Origin）。
 */
import { betterAuth } from "better-auth";
import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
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
import {
  AppError,
  buildDefaultPlatformPoolContext,
  normalizeTrustedOrigin,
  type PoolContext,
} from "@idp/contracts";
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
import { resolveEffectiveCapabilities } from "./pool-capabilities.ts";
import {
  OAUTH_GRANT_TYPES,
  OAUTH_SCOPES,
  dispatchPoolOrPlatformSmsCode,
  ensureVerifyCallbackUrl,
  resolveAppName,
  resolveDeploymentContext,
  resolveMailer,
  type AuthEnv,
  type BuildAuthOptionsConfig,
} from "./env.ts";
import { createPasswordHandler, resolvePasswordHashAlgo } from "./password.ts";
import {
  buildEnterprisePreGovernancePlugins,
  buildScimPostGovernancePlugin,
} from "./enterprise-plugins.ts";
import { buildGovernanceBridgePlugin } from "./governance-bridge.ts";
import {
  buildCustomUiRedirectPlugin,
  buildOAuthQueryPreprocessPlugin,
  resolvePoolDynamicOrigins,
} from "./custom-ui-redirect.ts";
import {
  buildPoolSubjectScopePlugin,
  createPoolAdapterGetter,
  createScopedDatabaseFactory,
  poolScopePlugin,
  type RawAdapterMethods,
} from "./pool-scope.ts";
import {
  buildWechatGenericOAuthPlugin,
  collectSocialProviders,
} from "./social-providers.ts";

function collectActiveSchemaMetadata(
  plugins: readonly BetterAuthPlugin[],
  userAdditionalFieldNames: readonly string[],
): {
  activeModels: string[];
  activeModelFields: Map<string, Set<string>>;
} {
  const fieldsByModel = new Map<string, Set<string>>([
    ["user", new Set(["id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt", ...userAdditionalFieldNames])],
    ["session", new Set(["id", "expiresAt", "token", "createdAt", "updatedAt", "ipAddress", "userAgent", "userId"])],
    ["account", new Set(["id", "accountId", "providerId", "userId", "accessToken", "refreshToken", "idToken", "accessTokenExpiresAt", "refreshTokenExpiresAt", "scope", "password", "createdAt", "updatedAt"])],
    ["verification", new Set(["id", "identifier", "value", "expiresAt", "createdAt", "updatedAt"])],
  ]);

  for (const plugin of plugins) {
    if (!plugin.schema) continue;
    for (const [model, tableDef] of Object.entries(plugin.schema)) {
      let set = fieldsByModel.get(model);
      if (!set) {
        set = new Set<string>(["id"]);
        fieldsByModel.set(model, set);
      }
      for (const fieldName of Object.keys(tableDef.fields ?? {})) {
        set.add(fieldName);
      }
    }
  }

  return {
    activeModels: Array.from(fieldsByModel.keys()),
    activeModelFields: fieldsByModel,
  };
}

/**
 * 构建 Better Auth 选项（唯一装配点）。
 */
export function buildAuthOptions(
  env: AuthEnv,
  config?: BuildAuthOptionsConfig,
): BetterAuthOptions {
  const deployment = resolveDeploymentContext(env);
  const poolContext: PoolContext = config?.poolContext ?? {
    ...buildDefaultPlatformPoolContext(env.BETTER_AUTH_URL),
    ...(env.PLATFORM_SIGNUP_ENABLED?.trim().toLowerCase() === "true"
      ? { signupEnabled: true }
      : {}),
  };
  const poolOrigin = (() => {
    try {
      return new URL(poolContext.baseURL).origin;
    } catch {
      return poolContext.baseURL.replace(/\/$/, "");
    }
  })();
  const poolPathPrefix =
    poolContext.basePath === "/" ? "" : poolContext.basePath.replace(/\/$/, "");
  const poolBaseUrlWithPath = `${poolOrigin}${poolPathPrefix}`;

  const ui = deployment.uiOrigin;
  const routes = deployment.uiRoutes;
  const effectiveUi =
    poolContext.mode === "platform" && deployment.hostingMode === "external"
      ? ui
      : poolBaseUrlWithPath;
  const isPlatformMode = poolContext.mode === "platform";
  const appName = poolContext.brandName?.trim() || resolveAppName(env);
  const poolMailMeta = poolContext as PoolContext & {
    mailFromName?: string;
    mailFromEmail?: string;
  };
  const platformCapabilities = resolveCapabilities(env, config?.capabilities);
  const capabilities =
    config?.capabilities === ALL_CAPABILITIES_ENABLED
      ? platformCapabilities
      : resolveEffectiveCapabilities(platformCapabilities, poolContext.capabilities);
  const mailer = resolveMailer(env, {
    tenantId: isPlatformMode ? null : poolContext.tenantId,
    appName: isPlatformMode ? appName : poolContext.brandName?.trim() || undefined,
    brandName: poolContext.brandName,
    logoUrl: poolContext.logoUrl,
    hidePlatformBrand: !isPlatformMode,
    mailFromName: poolMailMeta.mailFromName,
    mailFromEmail: poolMailMeta.mailFromEmail,
    poolMode: poolContext.mode,
    poolHostname: poolContext.hostname,
    baseUrl: poolBaseUrlWithPath,
  });
  const environment = env.ENVIRONMENT ?? "prod";
  const effectiveTrustedOrigins = Array.from(
    new Set([
      ...(poolContext.mode === "platform" ? deployment.trustedOrigins : []),
      poolOrigin,
      ...(config?.allowedCorsOrigins ?? [])
        .map((origin) => normalizeTrustedOrigin(origin, environment))
        .filter((origin): origin is string => Boolean(origin)),
    ]),
  );
  const hasQueryableDb = Boolean(env.DB && typeof env.DB.prepare === "function");
  let cachedDynamicOriginsPromise: Promise<string[]> | null = null;
  const resolveDynamicTrustedOrigins = (): Promise<string[]> => {
    if (!cachedDynamicOriginsPromise) {
      cachedDynamicOriginsPromise = resolvePoolDynamicOrigins({
        db: env.DB,
        poolContext,
        environment,
        baseOrigins: effectiveTrustedOrigins,
        extraCorsOrigins: config?.allowedCorsOrigins,
      });
    }
    return cachedDynamicOriginsPromise;
  };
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

  const jwtPluginOptions = {
    jwt: {
      issuer: poolContext.issuer,
      audience: poolContext.issuer,
    },
  };
  if (capabilities.jwt) {
    plugins.push(jwt(jwtPluginOptions));
  }

  if (capabilities.oauthProvider) {
    plugins.push(buildOAuthQueryPreprocessPlugin());
    plugins.push(
      oauthProvider({
        loginPage: `${effectiveUi}${routes.login}`,
        consentPage: `${effectiveUi}${routes.consent}`,
        selectAccount: {
          page: `${effectiveUi}${routes.selectAccount}`,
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
    plugins.push(
      buildPoolSubjectScopePlugin({
        poolContext,
        pairwiseSecret: env.PAIRWISE_SECRET?.trim() ?? "",
        jwtOptions: jwtPluginOptions,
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
    const googleId =
      env.OAUTH_GOOGLE_CLIENT_ID?.trim() ||
      env.GOOGLE_CLIENT_ID?.trim() ||
      "unconfigured-one-tap-client-id";
    plugins.push(oneTap({ clientId: googleId }));
  }

  if (capabilities.oAuthProxy) {
    plugins.push(oAuthProxy({ productionURL: poolBaseUrlWithPath }));
  }

  if (capabilities.wechatQr) {
    plugins.push(
      buildWechatGenericOAuthPlugin(
        env,
        wechatAppId,
        wechatAppSecret,
        poolContext.mode === "platform" ? null : poolContext.tenantId,
      ),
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
          await dispatchPoolOrPlatformSmsCode(env, poolContext, targetPhone, code);
        },
        sendPasswordResetOTP: async ({ phoneNumber: targetPhone, code }) => {
          await dispatchPoolOrPlatformSmsCode(env, poolContext, targetPhone, code);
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
            const fixed = new URL(`${poolPathPrefix}/magic-link/verify`, poolOrigin);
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

  if (capabilities.passkey && poolContext.passkeyEnabled) {
    const rpId =
      poolContext.mode === "platform"
        ? env.PASSKEY_RP_ID?.trim() || poolContext.hostname
        : poolContext.hostname;
    const rpName =
      (poolContext.mode === "platform" ? env.PASSKEY_RP_NAME?.trim() : "") || appName;
    const passkeyOrigins = Array.from(new Set([poolOrigin, ...effectiveTrustedOrigins])).filter((origin) => {
      try {
        const host = new URL(origin).hostname.toLowerCase();
        const domain = rpId.toLowerCase();
        return host === domain || host.endsWith(`.${domain}`);
      } catch {
        return false;
      }
    });
    plugins.push(
      passkey({
        rpID: rpId,
        rpName,
        origin: passkeyOrigins.length > 0 ? passkeyOrigins : poolOrigin,
      }),
    );
  }

  if (capabilities.anonymous) {
    plugins.push(anonymous({ emailDomainName: "no-reply.idp.internal" }));
  }

  if (capabilities.captcha) {
    const turnstileSecret = env.TURNSTILE_SECRET_KEY?.trim() || "";
    const endpoints = [
      "/sign-up/email",
      "/sign-in/email",
      "/sign-in/username",
      "/request-password-reset",
      "/email-otp/send-verification-otp",
      "/phone-number/send-otp",
      "/sign-in/magic-link",
    ];
    if (config?.capabilities !== ALL_CAPABILITIES_ENABLED &&
        (!turnstileSecret || !env.TURNSTILE_SITE_KEY?.trim())) {
      // Preserve unrelated endpoints and the administrator recovery path.
      plugins.push({
        id: "captcha-configuration-guard",
        hooks: { before: [{
          matcher: (ctx) => ctx.path === "/platform/login-methods" || endpoints.includes(ctx.path ?? ""),
          handler: createAuthMiddleware(async () => {
            throw APIError.fromStatus("SERVICE_UNAVAILABLE", {
              code: "CAPTCHA_CONFIGURATION_UNAVAILABLE", message: "人机验证配置不可用",
            });
          }),
        }] },
      });
    } else {
      plugins.push(
        captcha({
          provider: "cloudflare-turnstile",
          secretKey: turnstileSecret || "1x0000000000000000000000000000000AA",
          ...(env.ENVIRONMENT === "dev" && env.TURNSTILE_VERIFY_URL?.trim()
            ? { siteVerifyURLOverride: env.TURNSTILE_VERIFY_URL.trim() }
            : {}),
          endpoints,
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
  plugins.push(
    ...buildEnterprisePreGovernancePlugins(env, capabilities, config, {
      mailer,
      inviteBaseUrl: `${effectiveUi}/accept-invitation`,
    }),
  );

  let baseAdapterPromise: Promise<RawAdapterMethods> | null = null;
  const getPoolAdapter =
    poolContext.mode === "platform"
      ? createPoolAdapterGetter(async () => {
          if (!baseAdapterPromise) {
            throw new Error("[idp/auth] Database adapter has not been initialized yet");
          }
          return baseAdapterPromise;
        })
      : undefined;

  if (capabilities.governance) {
    plugins.push(
      buildGovernanceBridgePlugin({
        env,
        appName,
        baseUrl: poolBaseUrlWithPath,
        workspaceInviteBaseUrl:
          poolContext.mode === "platform"
            ? `${ui.replace(/\/$/, "")}/workspace-invitations`
            : `${poolBaseUrlWithPath}/workspace-invitations`,
        poolContext,
        ...(getPoolAdapter ? { getPoolAdapter } : {}),
        capabilities,
        resolveDynamicOrigins: resolveDynamicTrustedOrigins,
        mailer,
        configuredIds,
        wechatConfigured,
        trustedOrigins: effectiveTrustedOrigins,
        cookieDomain: poolContext.mode === "platform" ? deployment.cookieDomain : null,
      }),
    );
  }

  if (capabilities.scim) {
    plugins.push(buildScimPostGovernancePlugin(env));
  }

  const schemaMeta = collectActiveSchemaMetadata(plugins, ["locale", "department"]);
  plugins.push(poolScopePlugin(schemaMeta.activeModels, schemaMeta.activeModelFields));
  plugins.push(
    buildCustomUiRedirectPlugin({
      poolContext,
      defaultLoginPage: `${effectiveUi}${routes.login}`,
      defaultAccountPage: `${effectiveUi}${routes.account}`,
      poolBaseUrlWithPath,
      allowHttpLocalhost: environment === "dev",
    }),
  );

  const isHttpsCore = poolContext.baseURL.startsWith("https://");

  return {
    appName,
    baseURL: poolContext.baseURL,
    basePath: poolContext.basePath,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: hasQueryableDb ? resolveDynamicTrustedOrigins : effectiveTrustedOrigins,
    database: createScopedDatabaseFactory(env.DB, poolContext.poolId, {
      onBaseAdapter: (promise) => {
        baseAdapterPromise = promise;
      },
    }),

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
      minPasswordLength: 8,
      maxPasswordLength: 128,
      password: createPasswordHandler(resolvePasswordHashAlgo(env)),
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
            url: ensureVerifyCallbackUrl(url, effectiveUi, routes.verifyEmail),
            userName: user.name,
          },
        });
      },
    },

    rateLimit: {
      enabled: env.RATE_LIMIT_ENABLED !== "false",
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
      cookiePrefix: poolContext.cookiePrefix,
      defaultCookieAttributes: {
        httpOnly: true,
        secure: isHttpsCore,
        sameSite: "lax" as const,
        path: poolContext.basePath === "/" ? "/" : poolContext.basePath,
      },
      ...(poolContext.mode === "platform" && deployment.cookieDomain
        ? {
            crossSubDomainCookies: {
              enabled: true,
              domain: deployment.cookieDomain,
            },
          }
        : {}),
      database: {
        joins: true,
        validateSchema: false,
      },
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
  isMailerConfigured,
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
  POOL_TOGGLEABLE_CAPABILITIES,
  parsePoolCapabilitiesJson,
  resolveEffectiveCapabilities,
  type PoolToggleableCapability,
} from "./pool-capabilities.ts";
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
export {
  MODEL_SCOPE,
  buildPoolSubjectScopePlugin,
  createPoolAdapterGetter,
  createScopedDatabaseFactory,
  poolScopePlugin,
  scopeAdapterToPool,
  type ModelScopeType,
  type RawAdapterMethods,
} from "./pool-scope.ts";
export {
  buildCustomUiRedirectPlugin,
  buildCustomUiRedirectUrl,
  buildOAuthQueryPreprocessPlugin,
  extractSafeUiOrigin,
  normalizeIncomingOAuthQuery,
  resolvePoolDynamicOrigins,
  resolveSafeSiteCustomUi,
} from "./custom-ui-redirect.ts";
export {
  PBKDF2_ITERATIONS,
  PBKDF2_MIN_ITERATIONS,
  createPasswordHandler,
  hashPasswordPbkdf2,
  resolvePasswordHashAlgo,
  verifyPasswordPbkdf2,
  type PasswordHashAlgo,
} from "./password.ts";

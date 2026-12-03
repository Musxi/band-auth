/**
 * 平台治理插件桥接装配：将 @idp/auth 运行时依赖注入 @idp/governance。
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { generateExportedKeyPair } from "better-auth/plugins";
import type { Mailer } from "@idp/mailer";
import { governancePlugin } from "@idp/governance";
import type { PlatformCapabilities } from "./capabilities.ts";
import { deliverSingleOutboxEvent } from "./cron.ts";
import {
  INTEGRATED_OFFICIAL_PACKAGES,
  LOCKED_BETTER_AUTH_VERSION,
  type AuthEnv,
} from "./env.ts";

export function buildGovernanceBridgePlugin(params: {
  env: AuthEnv;
  appName: string;
  capabilities: PlatformCapabilities;
  mailer: Mailer;
  configuredIds: string[];
  wechatConfigured: boolean;
  trustedOrigins: string[];
  cookieDomain: string | null;
}): BetterAuthPlugin {
  const {
    env,
    appName,
    capabilities,
    mailer,
    configuredIds,
    wechatConfigured,
    trustedOrigins,
    cookieDomain,
  } = params;

  const parsedQuota = Number(env.BLIND_MATCH_DAILY_QUOTA);
  const parsedCoolingDays = Number(env.DELETION_COOLING_OFF_DAYS);
  const parsedRetentionDays = Number(env.AUDIT_RETENTION_DAYS);
  const parsedSmsLimit = Number(env.SMS_DAILY_LIMIT);
  const parsedSmsCooldown = Number(env.SMS_COOLDOWN_SECONDS);

  return governancePlugin({
    appName,
    baseUrl: env.BETTER_AUTH_URL,
    environment: env.ENVIRONMENT ?? "prod",
    pairwiseSecret: env.PAIRWISE_SECRET,
    appSecret: env.BETTER_AUTH_SECRET,
    tombstoneSecret: env.TOMBSTONE_SECRET,
    cookieDomain,
    mailerConfigured: Boolean(env.MAILER || env.RESEND_API_KEY?.trim()),
    smsConfigured: Boolean(env.SMS_SENDER || (env.ENVIRONMENT === "dev" && env.SMS_API_URL?.trim())),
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
            const { publicWebKey, privateWebKey, alg, cfg } = await generateExportedKeyPair();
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
    ...(env.UPGRADE_COOLDOWN_DAYS?.trim() && Number.isFinite(Number(env.UPGRADE_COOLDOWN_DAYS))
      ? { upgradeCooldownDays: Number(env.UPGRADE_COOLDOWN_DAYS) }
      : {}),
    ...(env.UPGRADE_OIDC_ISSUER?.trim()
      ? { upgradeOidcIssuer: env.UPGRADE_OIDC_ISSUER.trim() }
      : {}),
    ...(env.UPGRADE_OIDC_AUDIENCE?.trim()
      ? { upgradeOidcAudience: env.UPGRADE_OIDC_AUDIENCE.trim() }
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
  });
}

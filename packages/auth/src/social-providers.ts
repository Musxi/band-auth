/**
 * 社交登录凭据收集与微信开放平台扫码登录插件装配。
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { APIError } from "@better-auth/core/error";
import { genericOAuth } from "better-auth/plugins";
import { AppError } from "@idp/contracts";
import { writeAuditLog } from "@idp/governance";
import type { AuthEnv } from "./env.ts";

export function collectSocialProviders(env: AuthEnv, enabled: boolean) {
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

function createWechatAuditAdapter(db: D1Database | undefined, tenantId?: string | null) {
  if (!db || typeof db.prepare !== "function") return null;
  const normalizedTenantId = tenantId && tenantId !== "platform" ? tenantId : null;
  return {
    findOne: async () => null,
    findMany: async () => [],
    create: async (args: { data: Record<string, unknown> }) => {
      const d = args.data;
      const id = `aud_wx_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
      await db
        .prepare(
          `INSERT INTO "cidAuditLog" ("id", "actorId", "actorRole", "action", "tenantId", "siteId", "targetType", "targetId", "result", "reason", "targetSnapshotJson", "ipHash", "createdAt")
           VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?)`,
        )
        .bind(
          id,
          String(d.actorId ?? "system:wechat"),
          String(d.actorRole ?? "system"),
          String(d.action ?? "auth.wechat.unionid_missing"),
          normalizedTenantId,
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
  };
}

export function buildWechatGenericOAuthPlugin(
  env: AuthEnv,
  wechatAppId: string,
  wechatAppSecret: string,
  tenantId?: string | null,
): BetterAuthPlugin {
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

  return genericOAuth({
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
            const auditAdapter = createWechatAuditAdapter(env.DB, tenantId);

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
  });
}

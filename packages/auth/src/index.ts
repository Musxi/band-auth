/**
 * @zeph/auth — 唯一 createAuth(env) 入口（§5.8）
 * 业务代码不得直接 import Better Auth 类型或配置。
 * OAuth/OIDC 用官方 @better-auth/oauth-provider；pairwise、prompt=none 均原生，
 * 不在自有插件里重造协议层。
 */
import { betterAuth } from "better-auth";
import { jwt } from "better-auth/plugins";
import type { BetterAuthOptions } from "better-auth";
import { oauthProvider } from "@better-auth/oauth-provider";
import { zephAuthPlugin } from "@zeph/zeph-auth-plugin";

export interface ZephAuthEnv {
  DB: D1Database;
  BETTER_AUTH_SECRET: string;
  BETTER_AUTH_URL: string;
  /** 登录页/同意页所在静态站点；未配置时与 IdP 同源 */
  AUTH_UI_ORIGIN?: string;
  /** OIDC pairwise subject 的 HMAC 密钥，换值会使所有 sub 失效 */
  PAIRWISE_SECRET: string;
}

/** OIDC 只开放这些 scope；access token 保持 opaque（见 PRD FR-B23） */
export const OAUTH_SCOPES = ["openid", "profile", "email", "offline_access"] as const;

function uiOrigin(env: ZephAuthEnv): string {
  return (env.AUTH_UI_ORIGIN ?? env.BETTER_AUTH_URL).replace(/\/$/, "");
}

/**
 * 构建 Better Auth 选项。
 * 注意：这是唯一允许出现 Better Auth 配置的地方。
 */
export function buildAuthOptions(env: ZephAuthEnv): BetterAuthOptions {
  const ui = uiOrigin(env);

  return {
    appName: "Zeph Auth",
    baseURL: env.BETTER_AUTH_URL,
    // 根路径挂载：issuer 必须是 https://auth.api.band（FR-B41）。
    // Better Auth 默认 basePath=/api/auth 会让 issuer 变成 .../api/auth，不符合 OIDC 要求。
    basePath: "/",
    secret: env.BETTER_AUTH_SECRET,
    // 登录页独立部署时允许其带 cookie 调用认证端点
    trustedOrigins: [ui],
    // D1 binding 直接传入。Better Auth 1.7.29 的 { dialect, type } 分支期望
    // dialect 为 Kysely Dialect 实例，不读 connection 字段；传 "sqlite" 字符串会在运行时失败。
    database: env.DB,

    // 不配置 secondaryStorage / cookieCache：D1 是会话唯一真相源
    session: { storeSessionInDatabase: true, cookieCache: { enabled: false } },

    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
    },

    rateLimit: { enabled: true, storage: "database", window: 60, max: 10 },

    // Cloudflare 在边缘注入 CF-Connecting-IP；不配置会让所有请求落进同一个限流桶
    advanced: { ipAddress: { ipAddressHeaders: ["cf-connecting-ip"] } },

    plugins: [
      // ID Token 用非对称签名，公钥经 /jwks 发布；access token 不配 resource 时保持 opaque
      jwt(),
      // OIDC/OAuth 2.1 授权服务器。端点前缀 /oauth2/*：
      //   /oauth2/authorize  /oauth2/token  /oauth2/userinfo
      //   /oauth2/consent    /oauth2/continue  /.well-known/openid-configuration
      oauthProvider({
        loginPage: `${ui}/login`,
        consentPage: `${ui}/consent`,
        scopes: [...OAUTH_SCOPES],
        // pairwise sub = HMAC-SHA256(pairwiseSecret, sector + user_id)，原生能力
        pairwiseSecret: env.PAIRWISE_SECRET,
        // client_secret 只存哈希；浏览器永远拿不到明文
        storeClientSecret: "hashed",
        // 租户由平台后台登记，不允许匿名动态注册
        allowDynamicClientRegistration: false,
      }),
      // 平台治理差异：租户注册表、站点管理员、登录方式策略、outbox/回执、墓碑
      zephAuthPlugin(),
    ],
  };
}

export function createAuth(env: ZephAuthEnv) {
  return betterAuth(buildAuthOptions(env));
}

export type AuthInstance = ReturnType<typeof createAuth>;

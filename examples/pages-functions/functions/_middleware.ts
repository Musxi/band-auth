import { createPagesAuthMiddleware, type PagesEnvLike } from "@band-auth/pages";

export interface Env extends PagesEnvLike {
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  APP_ORIGIN: string;
  COOKIE_SECRET: string;
}

/**
 * Cloudflare Pages Functions 全局中间件：
 * - 自动识别 `env.DB` 构建 `d1SessionStore`（表名见 `sdks/server/sql/session-store.sql`）；
 * - 命中 `/api/auth/*` 时自动分发至 5 路由认证处理器（含 `backchannel` 按 `sid` 精确吊销）；
 * - 其他请求注入 `context.data.authSession` 后放行至页面或函数。
 */
export const onRequest = createPagesAuthMiddleware<Env>((env: Env) => {
  const origin = env.APP_ORIGIN.replace(/\/+$/u, "");
  return {
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    redirectUri: `${origin}/api/auth/callback`,
    postLogoutRedirectUri: `${origin}/`,
    cookieSecret: env.COOKIE_SECRET,
    basePath: "/api/auth",
    appendLoggedOutParam: true,
    slidingSession: { enabled: true },
  };
});

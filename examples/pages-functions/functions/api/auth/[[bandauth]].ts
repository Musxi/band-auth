import { createPagesAuthHandler } from "@band-auth/pages";
import type { Env } from "../../_middleware.js";

/**
 * 若不启用全局 `_middleware.ts` 自动拦截，也可仅在
 * `functions/api/auth/[[bandauth]].ts` 挂载认证处理器。
 */
export const onRequest = createPagesAuthHandler<Env>((env: Env) => {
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

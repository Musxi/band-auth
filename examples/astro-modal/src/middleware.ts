import { createAstroAuthMiddleware } from "@band-auth/astro";
import { requireRuntimeEnv, type AstroContextLike } from "./lib/app-env.js";
import { getBandAuth } from "./lib/auth.js";

const middlewares = new WeakMap<object, ReturnType<typeof createAstroAuthMiddleware>>();

/**
 * Astro `onRequest` 中间件：按请求从 Cloudflare 运行时读取 D1 与密钥，校验会话并写入 `locals.authSession`。
 * 受保护页面未登录时以 302 直达 `/api/auth/start?return_to=...`，登录后返回原页面。
 * 构建期静态预渲染的公开页面没有 Cloudflare 运行时绑定，直接放行并跳过会话读取。
 */
export async function onRequest(context: AstroContextLike, next: () => Promise<Response> | Response): Promise<Response> {
  if (context.isPrerendered) {
    context.locals.authSession = null;
    return next();
  }
  const env = requireRuntimeEnv(context);
  const handlers = getBandAuth(env);
  let middleware = middlewares.get(env);
  if (!middleware) {
    middleware = createAstroAuthMiddleware(handlers, { protectedPaths: ["/dashboard"] });
    middlewares.set(env, middleware);
  }
  return middleware(context, next);
}

import { createAstroAuthMiddleware } from "@band-auth/astro";
import { bandAuthConfig } from "./lib/auth.js";

/**
 * Astro SSR `onRequest` 中间件：
 * 自动校验签名会话 Cookie 并将有效会话写入 `context.locals.authSession`。
 */
export const onRequest = createAstroAuthMiddleware(bandAuthConfig);

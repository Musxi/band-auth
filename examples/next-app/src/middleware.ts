import { createNextMiddleware } from "@band-auth/next";
import { getCookieSecret } from "./lib/auth-config.js";

/**
 * Next.js Edge Middleware：
 * 在边缘层校验签名 HttpOnly 会话 Cookie，未登录访问 `/dashboard` 或 `/account` 时自动 302 跳转至 `/api/auth/start`。
 */
export const middleware = createNextMiddleware({
  cookieSecret: getCookieSecret(),
  protectedPaths: ["/dashboard", "/account"],
  loginPath: "/api/auth/start",
});

export const config = {
  matcher: ["/dashboard/:path*", "/account/:path*"],
};

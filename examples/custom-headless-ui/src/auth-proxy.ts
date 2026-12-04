/**
 * 档位 ③（完全自建 UI）同域反向代理 `/api/auth/*` 示例（复用 `@band-auth/hono` 的 `authProxy()`）。
 *
 * 适用场景：
 * - 应用域名（如 https://app.example.org）与认证域名（如 https://auth.api.band/t/demo）跨根域，
 *   浏览器第三方 Cookie 会被拦截；通过服务端同域代理将所有 Experience / Account API
 *   收拢到同源 `/api/auth/*`，彻底消除 CORS 与跨站 Cookie 限制。
 */
import { Hono } from "hono";
import { authProxy } from "@band-auth/hono";

export interface ProxyEnv {
  /** 所属用户池固定认证基地址，如 https://auth.example.com 或 https://auth.api.band/t/demo */
  IDP_BASE_URL: string;
  /** 可选应用 Client ID，自动补充至服务端转发请求 */
  IDP_CLIENT_ID?: string;
}

const ALLOWED_PROXY_PATH_PREFIXES = [
  "/sign-in",
  "/sign-up",
  "/sign-out",
  "/get-session",
  "/session",
  "/two-factor",
  "/forget-password",
  "/reset-password",
  "/verify-email",
  "/send-verification-email",
  "/email-otp",
  "/phone-number",
  "/passkey",
  "/one-tap",
  "/oauth2",
  "/device",
  "/multi-session",
  "/organization",
  "/platform/branding",
  "/platform/login-methods",
  "/platform/sso",
  "/platform/account",
] as const;

export function createAuthProxyApp() {
  const app = new Hono<{ Bindings: ProxyEnv }>();

  app.all("/api/auth/*", (c) =>
    authProxy({
      targetBaseUrl: c.env.IDP_BASE_URL,
      prefix: "/api/auth",
      allowedPathPrefixes: ALLOWED_PROXY_PATH_PREFIXES,
      // 当配置 IDP_CLIENT_ID 时由服务端无条件覆盖，防止客户端伪造跨站点标识
      extraHeaders: c.env.IDP_CLIENT_ID
        ? { "x-idp-client-id": c.env.IDP_CLIENT_ID }
        : undefined,
    })(c),
  );

  return app;
}

export default createAuthProxyApp();

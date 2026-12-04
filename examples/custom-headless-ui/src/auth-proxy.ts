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

function rewriteUpstreamSetCookie(rawCookie: string, isHttps: boolean): string {
  const parts = rawCookie
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return rawCookie;

  const [nameValue, ...attrs] = parts;
  const nextAttrs: string[] = [];
  for (const attr of attrs) {
    const lower = attr.toLowerCase();
    // 剥离上游认证域名与子路径，使 Cookie 绑定到当前接入站点的同源根路径
    if (lower.startsWith("domain=") || lower.startsWith("path=")) continue;
    if (lower === "secure" && !isHttps) continue;
    nextAttrs.push(attr);
  }
  nextAttrs.push("Path=/");
  if (isHttps && !nextAttrs.some((a) => a.toLowerCase() === "secure")) {
    nextAttrs.push("Secure");
  }
  if (!nextAttrs.some((a) => a.toLowerCase().startsWith("samesite="))) {
    nextAttrs.push("SameSite=Lax");
  }
  if (!nextAttrs.some((a) => a.toLowerCase() === "httponly")) {
    nextAttrs.push("HttpOnly");
  }
  return [nameValue, ...nextAttrs].join("; ");
}

export function createAuthProxyApp() {
  const app = new Hono<{ Bindings: ProxyEnv }>();

  app.all("/api/auth/*", async (c) => {
    const reqUrl = new URL(c.req.url);
    const subPath = reqUrl.pathname.slice("/api/auth".length) || "/";

    // 防路径遍历与控制字符注入
    if (
      subPath.includes("..") ||
      subPath.includes("\\") ||
      /%2e/i.test(subPath) ||
      /[\x00-\x1f\x7f]/.test(subPath)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }

    const upstreamReq = new Request(c.req.raw);
    if (c.env.IDP_CLIENT_ID && !upstreamReq.headers.has("x-idp-client-id")) {
      upstreamReq.headers.set("x-idp-client-id", c.env.IDP_CLIENT_ID);
    }

    const proxy = authProxy({
      targetBaseUrl: c.env.IDP_BASE_URL,
      prefix: "/api/auth",
    });
    const upstreamResponse = await proxy(upstreamReq);

    const headers = new Headers(upstreamResponse.headers);
    const getSetCookie = (headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
    const setCookies =
      typeof getSetCookie === "function"
        ? getSetCookie.call(headers)
        : headers.get("set-cookie")
          ? [headers.get("set-cookie")!]
          : [];

    if (setCookies.length > 0) {
      headers.delete("set-cookie");
      const isHttps = reqUrl.protocol === "https:";
      for (const cookie of setCookies) {
        headers.append("set-cookie", rewriteUpstreamSetCookie(cookie, isHttps));
      }
    }

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers,
    });
  });

  return app;
}

export default createAuthProxyApp();

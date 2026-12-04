/**
 * 档位 ③（完全自建 UI）同域反向代理 `/api/auth/*` 示例（基于 Hono）。
 *
 * 适用场景：
 * - 应用域名（如 https://app.example.org）与认证域名（如 https://auth.api.band/t/demo）跨根域，
 *   浏览器第三方 Cookie 会被拦截；通过服务端同域代理将所有 Experience / Account API
 *   收拢到同源 `/api/auth/*`，彻底消除 CORS 与跨站 Cookie 限制。
 */
import { Hono } from "hono";

export interface ProxyEnv {
  /** 所属用户池固定认证基地址，如 https://auth.example.com 或 https://auth.api.band/t/demo */
  IDP_BASE_URL: string;
  /** 可选应用 Client ID，自动补充至服务端转发请求 */
  IDP_CLIENT_ID?: string;
}

const FORWARDED_REQUEST_HEADERS = [
  "accept",
  "content-type",
  "cookie",
  "authorization",
  "x-idp-client-id",
  "x-captcha-response",
  "x-turnstile-token",
  "x-step-up-code",
] as const;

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
    if (lower.startsWith("domain=")) continue;
    if (lower.startsWith("path=")) continue;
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

    // 防路径遍历与协议注入
    if (
      subPath.includes("..") ||
      subPath.includes("\\") ||
      /%2e/i.test(subPath) ||
      /[\x00-\x1f\x7f]/.test(subPath)
    ) {
      return c.json({ error: "invalid_request" }, 400);
    }

    const upstreamBase = c.env.IDP_BASE_URL.trim().replace(/\/+$/, "");
    const targetUrl = new URL(`${upstreamBase}${subPath}${reqUrl.search}`);

    const upstreamHeaders = new Headers();
    for (const headerName of FORWARDED_REQUEST_HEADERS) {
      const value = c.req.header(headerName);
      if (value !== undefined) {
        upstreamHeaders.set(headerName, value);
      }
    }
    if (c.env.IDP_CLIENT_ID && !upstreamHeaders.has("x-idp-client-id")) {
      upstreamHeaders.set("x-idp-client-id", c.env.IDP_CLIENT_ID);
    }

    const hasBody = c.req.method !== "GET" && c.req.method !== "HEAD";
    const upstreamResponse = await fetch(targetUrl.toString(), {
      method: c.req.method,
      headers: upstreamHeaders,
      body: hasBody ? await c.req.raw.arrayBuffer() : undefined,
      redirect: "manual",
    });

    const responseHeaders = new Headers();
    const contentType = upstreamResponse.headers.get("content-type");
    if (contentType) responseHeaders.set("content-type", contentType);
    const location = upstreamResponse.headers.get("location");
    if (location) responseHeaders.set("location", location);
    const cacheControl = upstreamResponse.headers.get("cache-control");
    if (cacheControl) responseHeaders.set("cache-control", cacheControl);

    const isHttps = reqUrl.protocol === "https:";
    const getSetCookie = (
      upstreamResponse.headers as Headers & { getSetCookie?: () => string[] }
    ).getSetCookie;
    const setCookies =
      typeof getSetCookie === "function"
        ? getSetCookie.call(upstreamResponse.headers)
        : upstreamResponse.headers.get("set-cookie")
          ? [upstreamResponse.headers.get("set-cookie")!]
          : [];

    for (const cookie of setCookies) {
      responseHeaders.append("set-cookie", rewriteUpstreamSetCookie(cookie, isHttps));
    }

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      headers: responseHeaders,
    });
  });

  return app;
}

export default createAuthProxyApp();

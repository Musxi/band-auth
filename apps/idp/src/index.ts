/**
 * Zeph Auth IdP — 唯一对外部署单元（P0-2）
 *
 * 暴露：
 *   /sign-in/*  /sign-up/*            Better Auth 认证端点（登录、注册、2FA、session）
 *   /oauth2/*                        OAuth 2.1 / OIDC 授权服务器（官方 oauth-provider）
 *   /.well-known/openid-configuration 等 discovery 端点
 *   /zeph/*                          自有插件治理端点（后续接入）
 *
 * 生产与 staging 通过 Workers Static Assets 同域托管 apps/auth-ui，避免 third-party cookie 与 302 环（威胁 A-1）。
 */
import { createAuth, type ZephAuthEnv } from "@zeph/auth";

export interface Env extends ZephAuthEnv {
  ENVIRONMENT: "dev" | "staging" | "prod";
  ASSETS?: Fetcher;
}

const STATIC_UI_PATHS = new Set([
  "/",
  "/login",
  "/consent",
  "/select-account",
  "/forgot-password",
  "/reset-password",
]);

function isUiPageRequest(request: Request, url: URL): boolean {
  if (request.method !== "GET") return false;
  if (STATIC_UI_PATHS.has(url.pathname)) return true;
  if (url.pathname === "/verify-email" && !url.searchParams.has("token")) return true;
  return false;
}

function validateEnv(env: Env): boolean {
  if (typeof env.BETTER_AUTH_SECRET !== "string" || env.BETTER_AUTH_SECRET.length < 32) {
    return false;
  }
  if (typeof env.PAIRWISE_SECRET !== "string" || env.PAIRWISE_SECRET.length < 32) {
    return false;
  }
  if (typeof env.BETTER_AUTH_URL !== "string" || !env.BETTER_AUTH_URL) {
    return false;
  }
  try {
    const base = new URL(env.BETTER_AUTH_URL);
    const environment = env.ENVIRONMENT ?? "dev";
    if (environment !== "dev" && base.protocol !== "https:") {
      return false;
    }
    if (base.protocol !== "https:" && base.protocol !== "http:") {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

function withSecurityHeaders(response: Response, isHtml: boolean): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

  const contentType = headers.get("Content-Type") ?? "";
  if (isHtml || contentType.includes("text/html")) {
    headers.set("X-Frame-Options", "DENY");
    headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function devUiOrigin(env: Env, requestOrigin: string): string | null {
  if ((env.ENVIRONMENT ?? "dev") !== "dev") return null;
  const raw = env.AUTH_UI_ORIGIN?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.origin === requestOrigin) return null;
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return withSecurityHeaders(
        Response.json({ ok: true, service: "zeph-auth-idp" }),
        false,
      );
    }

    if (isUiPageRequest(request, url)) {
      const devOrigin = devUiOrigin(env, url.origin);
      if (devOrigin) {
        return withSecurityHeaders(
          Response.redirect(`${devOrigin}${url.pathname}${url.search}`, 302),
          false,
        );
      }
      if (env.ASSETS) {
        const assetResponse = await env.ASSETS.fetch(request);
        return withSecurityHeaders(assetResponse, true);
      }
      return withSecurityHeaders(
        Response.json(
          { error: "internal_error", errorDescription: "前端静态资源未挂载" },
          { status: 503 },
        ),
        false,
      );
    }

    if (!validateEnv(env)) {
      return withSecurityHeaders(
        Response.json(
          { error: "internal_error", errorDescription: "服务配置异常" },
          { status: 500 },
        ),
        false,
      );
    }

    // Better Auth 统一分发认证端点、/oauth2/* 与 discovery
    const auth = createAuth(env);
    const response = await auth.handler(request);
    return withSecurityHeaders(response, false);
  },
};

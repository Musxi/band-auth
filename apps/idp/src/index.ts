/**
 * Central Identity Provider Worker — 唯一对外部署单元（P0-2 / PLAN v1.6 P1）
 *
 * 暴露：
 *   /  /login  /consent  /select-account  /forgot-password  /reset-password  /verify-email
 *                                    用户端 auth-ui（Workers Static Assets 同域托管，关闭 A-1）
 *   /admin  /admin/*                 管理后台 admin（Workers Static Assets 同域托管）
 *   /sign-in/*  /sign-up/*           Better Auth 认证端点（受 allowlist 与能力开关约束）
 *   /oauth2/*                        OAuth 2.1 / OIDC 授权服务器（禁用用户端 client 管理端点 A-2）
 *   /.well-known/openid-configuration  /jwks
 *   /platform/*                      自有插件治理端点（P2+）
 */
import {
  canonicalizeSecurityPathname,
  createAuth,
  evaluateEndpointGuard,
  isForbiddenClientManagementPath,
  resolveCapabilities,
  runScheduledMaintenance,
  type AuthEnv,
} from "@idp/auth";

export interface Env extends AuthEnv {
  ENVIRONMENT: "dev" | "staging" | "prod";
  ASSETS?: Fetcher;
}

const STATIC_UI_PATHS = new Set([
  "/",
  "/login",
  "/sign-up",
  "/account",
  "/consent",
  "/select-account",
  "/forgot-password",
  "/reset-password",
]);

const ADMIN_ROOT_STATIC_FILE_RE =
  /^\/admin\/[^/]+\.(?:ico|svg|png|jpe?g|webp|gif|woff2?|ttf|webmanifest|txt)$/i;

function isUiPageRequest(request: Request, url: URL): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  if (STATIC_UI_PATHS.has(url.pathname)) return true;
  if (url.pathname === "/verify-email" && !url.searchParams.has("token")) return true;
  return false;
}

function isAdminPath(pathname: string): boolean {
  const canonical = canonicalizeSecurityPathname(pathname);
  if (canonical === null) return false;
  if (isForbiddenClientManagementPath(pathname)) return false;
  return canonical === "/admin" || canonical.startsWith("/admin/");
}

function isAdminStaticAssetPath(pathname: string): boolean {
  const canonical = canonicalizeSecurityPathname(pathname);
  if (canonical === null) return false;
  return canonical.startsWith("/admin/assets/") || ADMIN_ROOT_STATIC_FILE_RE.test(canonical);
}

function isUserStaticAssetPath(pathname: string): boolean {
  const canonical = canonicalizeSecurityPathname(pathname);
  if (canonical === null) return false;
  return canonical.startsWith("/assets/");
}

const HTML_EXT_RE = /\.html?$/i;

/**
 * 严格静态资源读取：
 * 当 Wrangler 配置了 not_found_handling="single-page-application" 时，
 * 访问不存在的 /admin/assets/missing.js 会被 Static Assets 回落成 200 text/html。
 * 此处显式拦截 SPA 假 200 回落，确保缺失静态资源返回精确 404。
 */
async function fetchStrictStaticAsset(
  assets: Fetcher,
  request: Request,
  pathname: string,
): Promise<Response> {
  const assetResponse = await assets.fetch(request);
  if (assetResponse.status === 404) {
    return Response.json(
      { error: "not_found", errorDescription: "静态资源不存在" },
      { status: 404 },
    );
  }
  const contentType = (assetResponse.headers.get("Content-Type") ?? "").toLowerCase();
  if (!HTML_EXT_RE.test(pathname) && contentType.includes("text/html")) {
    // 消费并释放原响应体，避免 workerd 未读 body 告警
    await assetResponse.body?.cancel().catch(() => {});
    return Response.json(
      { error: "not_found", errorDescription: "静态资源不存在" },
      { status: 404 },
    );
  }
  return assetResponse;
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

function devOrigin(env: Env, rawOrigin: string | undefined, requestOrigin: string): string | null {
  if ((env.ENVIRONMENT ?? "dev") !== "dev") return null;
  const raw = rawOrigin?.trim();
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

async function fetchAdminHtml(assets: Fetcher, request: Request, url: URL): Promise<Response> {
  // Cloudflare Static Assets 对 /admin/index.html 可能返回 307 重定向到 /admin/，
  // 因此优先请求 /admin/，保证任何 /admin/* SPA 子路由都直接返回 200 HTML。
  const baseHeaders = new Headers(request.headers);
  baseHeaders.delete("if-none-match");
  baseHeaders.delete("if-modified-since");

  const dirResponse = await assets.fetch(
    new Request(new URL("/admin/", url.origin), {
      method: request.method,
      headers: baseHeaders,
    }),
  );
  if (dirResponse.status >= 200 && dirResponse.status < 300) {
    return dirResponse;
  }

  return assets.fetch(
    new Request(new URL("/admin/index.html", url.origin), {
      method: request.method,
      headers: baseHeaders,
    }),
  );
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return withSecurityHeaders(
        Response.json({ ok: true, service: "idp" }),
        false,
      );
    }

    // 0. 最高优先级拦截全部用户端 / 内置 OAuth Client 管理端点及其编码/大小写/重复斜杠变体（FR-B55 / A-2）
    if (isForbiddenClientManagementPath(url.pathname)) {
      return withSecurityHeaders(
        Response.json(
          { error: "forbidden", errorDescription: "客户端管理端点已禁用" },
          { status: 403 },
        ),
        false,
      );
    }

    // 1. 用户端 auth-ui 页面路由
    if (isUiPageRequest(request, url)) {
      const devUi = devOrigin(env, env.AUTH_UI_ORIGIN, url.origin);
      if (devUi) {
        return withSecurityHeaders(
          Response.redirect(`${devUi}${url.pathname}${url.search}`, 302),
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

    // 2. 管理台 /admin 与 /admin/*（排除 /admin/oauth2/*）
    if ((request.method === "GET" || request.method === "HEAD") && isAdminPath(url.pathname)) {
      const devAdmin = devOrigin(env, env.ADMIN_UI_ORIGIN, url.origin);
      if (devAdmin) {
        return withSecurityHeaders(
          Response.redirect(`${devAdmin}${url.pathname}${url.search}`, 302),
          false,
        );
      }
      if (!env.ASSETS) {
        return withSecurityHeaders(
          Response.json(
            { error: "internal_error", errorDescription: "管理台静态资源未挂载" },
            { status: 503 },
          ),
          false,
        );
      }
      if (isAdminStaticAssetPath(url.pathname)) {
        const assetResponse = await fetchStrictStaticAsset(env.ASSETS, request, url.pathname);
        return withSecurityHeaders(assetResponse, false);
      }
      const htmlResponse = await fetchAdminHtml(env.ASSETS, request, url);
      return withSecurityHeaders(htmlResponse, true);
    }

    // 3. 用户端静态资源直通（防止被 allowlist 误拦，同时缺失文件及大小写/双斜杠变体均返回精确 404）
    if ((request.method === "GET" || request.method === "HEAD") && isUserStaticAssetPath(url.pathname)) {
      if (env.ASSETS) {
        const assetResponse = await fetchStrictStaticAsset(env.ASSETS, request, url.pathname);
        return withSecurityHeaders(assetResponse, false);
      }
      return withSecurityHeaders(
        Response.json({ error: "not_found", errorDescription: "资源不存在" }, { status: 404 }),
        false,
      );
    }

    // 4. 危险端点 allowlist（FR-B46）与用户端 client 管理端点禁用（FR-B55 / A-2）
    const capabilities = resolveCapabilities(env);
    const guard = evaluateEndpointGuard(request.method, url.pathname, capabilities);
    if (!guard.allowed) {
      const description =
        guard.reason === "client_management_disabled"
          ? "客户端管理端点已禁用"
          : "接口不存在";
      return withSecurityHeaders(
        Response.json(
          { error: guard.error, errorDescription: description },
          { status: guard.status },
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

    // 5. P5: OpenAPI 文档与 Schema 严格限平台管理员访问，且过滤内部 /platform/* 与 /admin/* 治理路由
    const auth = createAuth(env, { capabilities });
    if (url.pathname === "/reference" || url.pathname === "/open-api/generate-schema") {
      const sess = await auth.api.getSession({ headers: request.headers }).catch(() => null);
      const roleTokens = String((sess?.user as { role?: string } | undefined)?.role ?? "")
        .split(",")
        .map((r) => r.trim().toLowerCase());
      const isAdminActor = roleTokens.some((r) =>
        ["super_admin", "admin", "operator", "auditor"].includes(r),
      );
      if (!sess || !isAdminActor) {
        return withSecurityHeaders(
          Response.json(
            { error: "forbidden", errorDescription: "仅平台管理员可访问 OpenAPI 接口文档" },
            { status: 403 },
          ),
          false,
        );
      }

      const rawResponse = await auth.handler(request);
      if (
        url.pathname === "/open-api/generate-schema" &&
        rawResponse.status === 200 &&
        (rawResponse.headers.get("content-type") ?? "").toLowerCase().includes("application/json")
      ) {
        try {
          const doc = (await rawResponse.clone().json()) as { paths?: Record<string, unknown> };
          if (doc && doc.paths && typeof doc.paths === "object") {
            const filteredPaths: Record<string, unknown> = {};
            for (const [pathKey, spec] of Object.entries(doc.paths)) {
              if (pathKey.startsWith("/platform") || pathKey.startsWith("/admin")) {
                continue;
              }
              filteredPaths[pathKey] = spec;
            }
            doc.paths = filteredPaths;
            const headers = new Headers(rawResponse.headers);
            headers.delete("content-length");
            return withSecurityHeaders(
              new Response(JSON.stringify(doc), {
                status: rawResponse.status,
                statusText: rawResponse.statusText,
                headers,
              }),
              false,
            );
          }
        } catch {
          // fall through to rawResponse
        }
      }
      return withSecurityHeaders(rawResponse, false);
    }

    // 6. Better Auth 统一分发已通过 allowlist 校验的认证端点、/oauth2/* 与 discovery
    try {
      const response = await auth.handler(request);
      return withSecurityHeaders(response, false);
    } catch (err) {
      if (err && typeof err === "object") {
        const apiErr = err as { statusCode?: unknown; status?: unknown; body?: unknown; message?: unknown };
        const status =
          typeof apiErr.statusCode === "number"
            ? apiErr.statusCode
            : typeof apiErr.status === "number"
              ? apiErr.status
              : 500;
        if (status >= 400 && status < 600) {
          const payload =
            apiErr.body && typeof apiErr.body === "object"
              ? apiErr.body
              : {
                  error: "request_failed",
                  errorDescription:
                    typeof apiErr.message === "string" ? apiErr.message : "请求处理失败",
                };
          return withSecurityHeaders(Response.json(payload, { status }), false);
        }
      }
      throw err;
    }
  },

  async scheduled(
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    if (!validateEnv(env)) return;
    const job = runScheduledMaintenance(env);
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(job);
    }
    await job;
  },
};

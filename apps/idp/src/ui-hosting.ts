/**
 * 可插拔交互层静态托管与独立子域重定向适配器：
 * - embedded（默认）：通过 Cloudflare Workers Static Assets 同源托管 portal 与 admin。
 * - external：核心引擎无头运行，将交互页面 GET/HEAD 请求安全 302 至白名单 PORTAL_ORIGIN / ADMIN_UI_ORIGIN。
 */
import {
  normalizeTrustedOrigin,
  resolvePortalOriginInput,
  resolveUiHostingMode,
  resolveUiRoutes,
  type DeploymentEnvLike,
} from "@idp/contracts";
import {
  canonicalizeSecurityPathname,
  isForbiddenClientManagementPath,
} from "@idp/auth";

export interface UiHostingEnv extends DeploymentEnvLike {
  ENVIRONMENT: "dev" | "staging" | "prod";
  ASSETS?: Fetcher;
}

const STATIC_ROOT_ASSET_FILE_RE = /^[^/]+\.(?:ico|svg|png|jpe?g|webp|gif|woff2?|ttf|webmanifest|txt)$/i;
const HTML_EXT_RE = /\.html?$/i;
const SESSION_COOKIE_NAME_RE =
  /^(?:__Secure-)?(?:idp-platform|idp_[a-zA-Z0-9_-]+|better-auth)[.-]session_token$/;

function hasSessionCookie(request: Request): boolean {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return false;
  for (const part of cookieHeader.split(";")) {
    const eqIndex = part.indexOf("=");
    if (eqIndex <= 0) continue;
    const name = part.slice(0, eqIndex).trim();
    const value = part.slice(eqIndex + 1).trim();
    if (!name || !value || value === '""') continue;
    if (SESSION_COOKIE_NAME_RE.test(name)) {
      return true;
    }
  }
  return false;
}

function buildUiPagePathSet(env: UiHostingEnv): Set<string> {
  const routes = resolveUiRoutes(env);
  return new Set([
    "/",
    routes.login,
    routes.signUp,
    routes.account,
    routes.consent,
    routes.selectAccount,
    routes.forgotPassword,
    routes.resetPassword,
    "/error",
    "/organization",
    "/accept-invitation",
    "/workspace-invitations",
  ]);
}

function isUiPageRequest(request: Request, url: URL, env: UiHostingEnv): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const routes = resolveUiRoutes(env);
  if (buildUiPagePathSet(env).has(url.pathname)) return true;
  if (url.pathname === routes.verifyEmail && !url.searchParams.has("token")) return true;
  if (url.pathname === "/device") {
    // 浏览器访问页面时返回门户 HTML；SDK / 集成测试携带 user_code 且非 HTML 请求时透传 Better Auth
    const accept = request.headers.get("accept") ?? "";
    return (!url.searchParams.has("user_code") || /\btext\/html\b/i.test(accept)) && !/\bapplication\/json\b/i.test(accept);
  }
  return false;
}

export function isAdminPath(pathname: string, env?: UiHostingEnv): boolean {
  const canonical = canonicalizeSecurityPathname(pathname);
  if (canonical === null) return false;
  if (isForbiddenClientManagementPath(pathname)) return false;
  const adminBase = env ? resolveUiRoutes(env).adminBase : "/admin";
  return canonical === adminBase || canonical.startsWith(`${adminBase}/`);
}

function isAdminStaticAssetPath(pathname: string, env: UiHostingEnv): boolean {
  const canonical = canonicalizeSecurityPathname(pathname);
  if (canonical === null) return false;
  const adminBase = resolveUiRoutes(env).adminBase;
  if (canonical.startsWith(`${adminBase}/assets/`)) return true;
  if (!canonical.startsWith(`${adminBase}/`)) return false;
  const rest = canonical.slice(adminBase.length + 1);
  return STATIC_ROOT_ASSET_FILE_RE.test(rest);
}

function isUserStaticAssetPath(pathname: string): boolean {
  const canonical = canonicalizeSecurityPathname(pathname);
  if (canonical === null) return false;
  if (canonical.startsWith("/assets/")) return true;
  return canonical.startsWith("/") && STATIC_ROOT_ASSET_FILE_RE.test(canonical.slice(1));
}

function resolveExternalRedirectOrigin(
  env: UiHostingEnv,
  rawOrigin: string | undefined,
  requestOrigin: string,
): string | null {
  const mode = resolveUiHostingMode(env);
  const environment = env.ENVIRONMENT ?? "prod";
  if (mode !== "external" && environment !== "dev") return null;
  const validated = normalizeTrustedOrigin(rawOrigin, environment);
  if (!validated || validated === requestOrigin) return null;
  return validated;
}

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
    await assetResponse.body?.cancel().catch(() => {});
    return Response.json(
      { error: "not_found", errorDescription: "静态资源不存在" },
      { status: 404 },
    );
  }
  if (assetResponse.status === 200 && pathname.includes("/assets/")) {
    const headers = new Headers(assetResponse.headers);
    headers.set("Cache-Control", "public, max-age=31536000, immutable");
    return new Response(assetResponse.body, {
      status: assetResponse.status,
      statusText: assetResponse.statusText,
      headers,
    });
  }
  return assetResponse;
}

async function fetchAdminHtml(
  assets: Fetcher,
  request: Request,
  url: URL,
  adminBase: string,
): Promise<Response> {
  const baseHeaders = new Headers(request.headers);
  baseHeaders.delete("if-none-match");
  baseHeaders.delete("if-modified-since");

  const dirResponse = await assets.fetch(
    new Request(new URL(`${adminBase}/`, url.origin), {
      method: request.method,
      headers: baseHeaders,
    }),
  );
  if (dirResponse.status >= 200 && dirResponse.status < 300) {
    return dirResponse;
  }

  return assets.fetch(
    new Request(new URL(`${adminBase}/index.html`, url.origin), {
      method: request.method,
      headers: baseHeaders,
    }),
  );
}

export interface UiHostingResult {
  response: Response;
  isHtml: boolean;
  kind?: "portal_html" | "admin_html" | "static" | "redirect";
}

export interface UiHostingOptions {
  /** 是否允许托管管理台 /admin 路由（仅 platform 模式开启，默认 true 保持向后兼容） */
  allowAdmin?: boolean;
  /** 当外层已剥离 /t/{tenant}[/{pool}] 前缀时传入的静态资源请求对象 */
  assetRequest?: Request;
}

export async function handleUiHostingRequest(
  request: Request,
  url: URL,
  env: UiHostingEnv,
  options?: UiHostingOptions,
): Promise<UiHostingResult | null> {
  const mode = resolveUiHostingMode(env);
  const routes = resolveUiRoutes(env);
  const allowAdmin = options?.allowAdmin ?? true;
  const assetFetchRequest = options?.assetRequest ?? request;

  // 1. 用户端 portal 页面路由
  if (isUiPageRequest(request, url, env)) {
    const externalOrigin = resolveExternalRedirectOrigin(
      env,
      resolvePortalOriginInput(env),
      url.origin,
    );
    if (externalOrigin) {
      return {
        response: Response.redirect(`${externalOrigin}${url.pathname}${url.search}`, 302),
        isHtml: false,
      };
    }
    if (mode === "external") {
      return {
        response: Response.json(
          { error: "not_found", errorDescription: "当前节点运行于无头模式，请从独立前端域名访问" },
          { status: 404 },
        ),
        isHtml: false,
      };
    }
    if (env.ASSETS) {
      let rawPathname = url.pathname;
      try {
        rawPathname = new URL(request.url).pathname;
      } catch {
        // 忽略非法 URL，保留已规范化路径
      }
      // embedded 模式直接访问根路径 GET /（排除 /t/:tenant 前缀）且不含任何有效会话 Cookie 时，在边缘直接 302 至登录页
      if (
        request.method === "GET" &&
        rawPathname === "/" &&
        url.pathname === "/" &&
        !hasSessionCookie(request)
      ) {
        return {
          response: Response.redirect(`${url.origin}${routes.login}${url.search}`, 302),
          isHtml: false,
          kind: "redirect",
        };
      }
      const htmlHeaders = new Headers(assetFetchRequest.headers);
      htmlHeaders.delete("if-none-match");
      htmlHeaders.delete("if-modified-since");
      const htmlReq = new Request(assetFetchRequest.url, {
        method: assetFetchRequest.method,
        headers: htmlHeaders,
      });
      return {
        response: await env.ASSETS.fetch(htmlReq),
        isHtml: true,
        kind: "portal_html",
      };
    }
    return {
      response: Response.json(
        { error: "internal_error", errorDescription: "前端静态资源未挂载" },
        { status: 503 },
      ),
      isHtml: false,
    };
  }

  // 2. 管理台 /admin 与 /admin/*（仅平台入口允许，且排除 /admin/oauth2/*）
  if (allowAdmin && (request.method === "GET" || request.method === "HEAD") && isAdminPath(url.pathname, env)) {
    const externalOrigin = resolveExternalRedirectOrigin(env, env.ADMIN_UI_ORIGIN, url.origin);
    if (externalOrigin) {
      return {
        response: Response.redirect(`${externalOrigin}${url.pathname}${url.search}`, 302),
        isHtml: false,
      };
    }
    if (mode === "external") {
      return {
        response: Response.json(
          { error: "not_found", errorDescription: "当前节点运行于无头模式，请从管理台独立域名访问" },
          { status: 404 },
        ),
        isHtml: false,
      };
    }
    if (!env.ASSETS) {
      return {
        response: Response.json(
          { error: "internal_error", errorDescription: "管理台静态资源未挂载" },
          { status: 503 },
        ),
        isHtml: false,
      };
    }
    if (isAdminStaticAssetPath(url.pathname, env)) {
      return {
        response: await fetchStrictStaticAsset(env.ASSETS, assetFetchRequest, url.pathname),
        isHtml: false,
      };
    }
    return {
      response: await fetchAdminHtml(env.ASSETS, assetFetchRequest, url, routes.adminBase),
      isHtml: true,
      kind: "admin_html",
    };
  }

  // 3. 用户端静态资源直通（仅 embedded 模式启用）
  if ((request.method === "GET" || request.method === "HEAD") && isUserStaticAssetPath(url.pathname)) {
    if (mode !== "external" && env.ASSETS) {
      return {
        response: await fetchStrictStaticAsset(env.ASSETS, assetFetchRequest, url.pathname),
        isHtml: false,
      };
    }
    return {
      response: Response.json({ error: "not_found", errorDescription: "资源不存在" }, { status: 404 }),
      isHtml: false,
    };
  }

  return null;
}

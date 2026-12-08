/**
 * @band-auth/hono — Hono 中间件、认证路由挂载与同域反向代理 `authProxy`。
 */

import {
  BandAuthServerError,
  buildProxyRequestHeaders,
  buildSafeProxyTarget,
  createBandAuthHandlers,
  jsonResponse,
  rewriteUpstreamSetCookie,
  type BandAuthHandlers,
  type BandAuthServerConfig,
} from "@band-auth/server";

export interface HonoContextLike {
  req: { raw: Request };
  set(key: string, value: unknown): void;
  get?(key: string): unknown;
  header?(name: string, value: string, options?: { append?: boolean }): void;
  res?: Response;
}

export interface HonoAuthMiddlewareOptions {
  sessionKey?: string;
  /** 需要登录保护的路径前缀或正则（未登录时首字节 302 直跳登录） */
  protectedPaths?: readonly (string | RegExp)[];
  /** 未登录直跳起点，默认 `/api/auth/start` */
  loginPath?: string;
}

export interface HonoAppLike {
  all(path: string, handler: (c: HonoContextLike) => Promise<Response> | Response): unknown;
}

export type HonoMiddleware = (
  c: HonoContextLike,
  next: () => Promise<void>,
) => Promise<Response | void>;

export interface AuthProxyOptions {
  /** 目标认证服务基地址，如 `https://auth.example.com` 或 `https://auth.example.com/t/acme` */
  targetBaseUrl: string;
  /** 本地挂载前缀（如 `/api/auth`），匹配时自动剥离该前缀再拼至 `targetBaseUrl` */
  prefix?: string;
  /** 允许转发的相对路径前缀白名单（剥离 prefix 后匹配） */
  allowedPathPrefixes?: readonly string[];
  /** 是否重写上游请求的 Origin 为目标站点 Origin */
  rewriteOrigin?: boolean;
  /** 归一化后的响应 Set-Cookie Path，默认 `/` */
  cookiePath?: string;
  /** 由服务端无条件覆盖的额外请求头 */
  extraHeaders?: Record<string, string>;
  fetch?: typeof fetch;
}

function resolveHandlers(input: BandAuthServerConfig | BandAuthHandlers): BandAuthHandlers {
  return "handler" in input ? input : createBandAuthHandlers(input);
}

const isProtected = (p: string, pats?: readonly (string | RegExp)[]) =>
  Boolean(pats?.some((x) => (typeof x === "string" ? p === x || p.startsWith(x.endsWith("/") ? x : `${x}/`) : x.test(p))));

export function createHonoAuthMiddleware(
  configOrHandlers: BandAuthServerConfig | BandAuthHandlers,
  sessionKeyOrOptions: string | HonoAuthMiddlewareOptions = "authSession",
): HonoMiddleware {
  const auth = resolveHandlers(configOrHandlers);
  const opts: HonoAuthMiddlewareOptions =
    typeof sessionKeyOrOptions === "string" ? { sessionKey: sessionKeyOrOptions } : sessionKeyOrOptions;
  const sessionKey = opts.sessionKey ?? "authSession";
  return async (c, next) => {
    const { session, setCookie } = await auth.resolveSession(c.req.raw);
    c.set(sessionKey, session);
    const reqUrl = new URL(c.req.raw.url);
    if (!session && isProtected(reqUrl.pathname, opts.protectedPaths)) {
      const loc = new URL(opts.loginPath ?? "/api/auth/start", reqUrl.origin);
      loc.searchParams.set("return_to", `${reqUrl.pathname}${reqUrl.search}`);
      return new Response(null, { status: 302, headers: { location: loc.toString(), "cache-control": "no-store" } });
    }
    await next();
    if (setCookie) {
      if (typeof c.header === "function") {
        c.header("Set-Cookie", setCookie, { append: true });
      } else if (c.res instanceof Response) {
        const h = new Headers(c.res.headers);
        h.append("set-cookie", setCookie);
        c.res = new Response(c.res.body, { status: c.res.status, statusText: c.res.statusText, headers: h });
      }
    }
  };
}

/** 在 Hono 应用上挂载 5 路由认证端点（默认 `/api/auth/*`）。 */
export function mountHonoAuthRoutes(
  app: HonoAppLike,
  configOrHandlers: BandAuthServerConfig | BandAuthHandlers,
  basePath = "/api/auth",
): void {
  const auth = resolveHandlers(configOrHandlers);
  const cleanPrefix = basePath.trim().replace(/\/+$/u, "") || "/api/auth";
  app.all(`${cleanPrefix}/*`, (c) => auth.handler(c.req.raw));
}

/**
 * 创建同域认证反向代理（同时兼容标准 Fetch `(req: Request) => Response` 与 Hono `(c) => Response`）。
 * 自动透传请求体、Cookie、Authorization、Captcha 头与响应多条 `Set-Cookie`，并禁止自动跟随 3xx。
 */
export function authProxy(
  options: AuthProxyOptions,
): (input: Request | HonoContextLike) => Promise<Response> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("@band-auth/hono authProxy requires a fetch implementation");
  }

  return async (input) => {
    const req = input instanceof Request ? input : input.req.raw;
    const reqUrl = new URL(req.url);

    let targetUrl: URL;
    try {
      targetUrl = buildSafeProxyTarget(options.targetBaseUrl, reqUrl.pathname, reqUrl.search, {
        prefix: options.prefix,
        allowedPathPrefixes: options.allowedPathPrefixes,
      });
    } catch (err) {
      if (err instanceof BandAuthServerError) {
        return jsonResponse({ error: err.code, message: err.message }, err.status);
      }
      throw err;
    }

    const headers = buildProxyRequestHeaders(req.headers, reqUrl, {
      rewriteOrigin: options.rewriteOrigin ? targetUrl.origin : undefined,
      extraHeaders: options.extraHeaders,
    });

    const method = req.method.toUpperCase();
    const hasBody = method !== "GET" && method !== "HEAD";
    const upstream = await fetchImpl(targetUrl.toString(), {
      method,
      headers,
      redirect: "manual",
      ...(hasBody && req.body ? { body: req.body, duplex: "half" } : {}),
    } as RequestInit);

    const resHeaders = rewriteUpstreamSetCookie(upstream.headers, reqUrl.protocol === "https:", {
      cookiePath: options.cookiePath,
    });
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: resHeaders,
    });
  };
}

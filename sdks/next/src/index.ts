/**
 * @band-auth/next — Next.js App Router 中间件、Route Handler 与同域反代薄适配器。
 */

import {
  BandAuthServerError,
  buildProxyRequestHeaders,
  buildSafeProxyTarget,
  createBandAuthHandlers,
  hasSessionCookie,
  jsonResponse,
  parseCookies,
  parseSessionCookiePayload,
  rewriteUpstreamSetCookie,
  verifyCookiePayload,
  type BandAuthHandlers,
  type BandAuthServerConfig,
} from "@band-auth/server";

export interface NextMiddlewareOptions {
  /** Cookie 签名密钥（与 `createBandAuthHandlers` 的 `cookieSecret` 一致） */
  cookieSecret: string;
  /** 需要登录保护的路径前缀或正则 */
  protectedPaths?: readonly (string | RegExp)[];
  /** 未登录时跳转的登录起点路径，默认 `/api/auth/start` */
  loginPath?: string;
  cookieName?: string;
  /** 可选自定义放行响应构建器（如传入 `() => NextResponse.next()`） */
  next?: () => Response;
  /** 可选在线会话校验回调（如查数据库/Redis 确认 sid 未被吊销） */
  verifySession?: (sessionId: string, req: Request) => Promise<boolean>;
  /** 可选服务端 handlers/配置：启用完整的在线校验与 BFF 滑动续期 `Set-Cookie` 透传 */
  handlers?: BandAuthHandlers | BandAuthServerConfig;
}

export interface NextAuthProxyOptions {
  targetBaseUrl: string;
  prefix?: string;
  allowedPathPrefixes?: readonly string[];
  rewriteOrigin?: boolean;
  cookiePath?: string;
  extraHeaders?: Record<string, string>;
  fetch?: typeof fetch;
}

const isProtectedPath = (p: string, pats: readonly (string | RegExp)[]) =>
  pats.some((x) => (typeof x === "string" ? p === x || p.startsWith(x.endsWith("/") ? x : `${x}/`) : x.test(p)));

const redirectLogin = (reqUrl: URL, loginPath: string) => {
  const loc = new URL(loginPath, reqUrl.origin);
  loc.searchParams.set("return_to", `${reqUrl.pathname}${reqUrl.search}`);
  return new Response(null, { status: 302, headers: { location: loc.toString(), "cache-control": "no-store" } });
};

function resolveHandlers(input: BandAuthServerConfig | BandAuthHandlers): BandAuthHandlers {
  return "handler" in input ? input : createBandAuthHandlers(input);
}

export function createNextMiddleware(
  options: NextMiddlewareOptions,
): (req: Request) => Promise<Response> {
  const cookieName = options.cookieName ?? "ba_session";
  const loginPath = options.loginPath ?? "/api/auth/start";
  const protectedPaths = options.protectedPaths ?? [];
  const auth = options.handlers ? resolveHandlers(options.handlers) : null;
  const nextResponse =
    options.next ??
    (() => new Response(null, { status: 200, headers: { "x-middleware-next": "1" } }));

  return async (req: Request) => {
    const reqUrl = new URL(req.url);
    const isProtected = isProtectedPath(reqUrl.pathname, protectedPaths);

    if (auth) {
      if (!isProtected && !hasSessionCookie(req, cookieName)) return nextResponse();
      const { session, setCookie } = await auth.resolveSession(req);
      if (isProtected && !session) return redirectLogin(reqUrl, loginPath);
      const res = nextResponse();
      if (!setCookie) return res;
      try { res.headers.append("set-cookie", setCookie); return res; } catch {
        const h = new Headers(res.headers);
        h.append("set-cookie", setCookie);
        return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
      }
    }

    if (!isProtected) return nextResponse();
    const signed = parseCookies(req.headers.get("cookie")).get(cookieName);
    const verified = signed ? await verifyCookiePayload(signed, options.cookieSecret, "session") : null;
    const parsed = verified ? parseSessionCookiePayload(verified) : null;
    if (parsed && parsed.exp > Date.now()) {
      const sessionValid = options.verifySession
        ? await options.verifySession(parsed.sid, req).catch(() => false)
        : true;
      if (sessionValid) return nextResponse();
    }
    return redirectLogin(reqUrl, loginPath);
  };
}

/** 创建 Next.js App Router `app/api/auth/[...bandauth]/route.ts` 处理器（`GET` / `POST`）。 */
export function createNextAuthRouteHandler(
  configOrHandlers: BandAuthServerConfig | BandAuthHandlers,
): {
  GET: (req: Request) => Promise<Response>;
  POST: (req: Request) => Promise<Response>;
} {
  const auth = resolveHandlers(configOrHandlers);
  const handle = (req: Request) => auth.handler(req);
  return { GET: handle, POST: handle };
}

/** 创建 Next.js App Router 同域反代 Route Handler（`GET` / `POST` / `PUT` / `PATCH` / `DELETE`）。 */
export function createNextAuthProxy(options: NextAuthProxyOptions) {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("@band-auth/next createNextAuthProxy requires a fetch implementation");
  }

  const proxyHandler = async (req: Request): Promise<Response> => {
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

  return {
    GET: proxyHandler,
    POST: proxyHandler,
    PUT: proxyHandler,
    PATCH: proxyHandler,
    DELETE: proxyHandler,
  };
}

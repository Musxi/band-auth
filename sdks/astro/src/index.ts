import {
  createBandAuthHandlers,
  type BandAuthHandlers,
  type BandAuthServerConfig,
  type ServerSessionRecord,
} from "@band-auth/server";

export interface AstroAuthContextLike {
  request: Request;
  locals: { authSession?: ServerSessionRecord | null; [key: string]: unknown };
}

export interface AstroAuthMiddlewareOptions {
  /** 需要登录保护的路径前缀或正则（未登录时首字节 302 直跳登录） */
  protectedPaths?: readonly (string | RegExp)[];
  /** 未登录直跳起点，默认 `/api/auth/start` */
  loginPath?: string;
}

export type AstroMiddlewareNext = () => Promise<Response> | Response;
export type AstroMiddleware = (context: AstroAuthContextLike, next: AstroMiddlewareNext) => Promise<Response>;
export type AstroApiRoute = (context: AstroAuthContextLike) => Promise<Response>;

const resolveHandlers = (input: BandAuthServerConfig | BandAuthHandlers): BandAuthHandlers =>
  "handler" in input ? input : createBandAuthHandlers(input);

const isProtected = (p: string, pats?: readonly (string | RegExp)[]) =>
  Boolean(pats?.some((x) => (typeof x === "string" ? p === x || p.startsWith(x.endsWith("/") ? x : `${x}/`) : x.test(p))));

const appendCookie = (res: Response, sc: string | null): Response => {
  if (!sc) return res;
  try { res.headers.append("set-cookie", sc); return res; } catch {
    const h = new Headers(res.headers);
    h.append("set-cookie", sc);
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  }
};

export function createAstroAuthMiddleware(
  configOrHandlers: BandAuthServerConfig | BandAuthHandlers,
  options?: AstroAuthMiddlewareOptions,
): AstroMiddleware {
  const auth = resolveHandlers(configOrHandlers);
  return async (context, next) => {
    const { session, setCookie } = await auth.resolveSession(context.request);
    context.locals.authSession = session;
    const reqUrl = new URL(context.request.url);
    if (!session && isProtected(reqUrl.pathname, options?.protectedPaths)) {
      const loc = new URL(options?.loginPath ?? "/api/auth/start", reqUrl.origin);
      loc.searchParams.set("return_to", `${reqUrl.pathname}${reqUrl.search}`);
      return new Response(null, { status: 302, headers: { location: loc.toString(), "cache-control": "no-store" } });
    }
    return appendCookie(await next(), setCookie);
  };
}

export function createAstroAuthRoutes(
  configOrHandlers: BandAuthServerConfig | BandAuthHandlers,
): { GET: AstroApiRoute; POST: AstroApiRoute; ALL: AstroApiRoute } {
  const auth = resolveHandlers(configOrHandlers);
  const route: AstroApiRoute = (context) => auth.handler(context.request);
  return { GET: route, POST: route, ALL: route };
}

import {
  createBandAuthHandlers,
  type BandAuthHandlers,
  type BandAuthServerConfig,
  type ServerSessionRecord,
} from "@band-auth/server";

export interface AstroInitialSession {
  session: {
    id: string;
    userId: string;
    expiresAt: string;
    createdAt: string;
  };
  user: {
    id: string;
    email?: string;
    name?: string;
    username?: string;
    image?: string | null;
    emailVerified?: boolean;
    [key: string]: unknown;
  };
}

/**
 * 将服务端会话记录映射为可直接注入页面的最小安全快照（不含 idToken / sid / verifier 等敏感字段）。
 */
export function buildInitialSession(record: ServerSessionRecord | null | undefined): AstroInitialSession | null {
  if (!record) return null;
  const claims = (record.claims ?? {}) as Record<string, unknown>;
  const str = (key: string): string | undefined => {
    const value = claims[key];
    return typeof value === "string" && value.trim() ? value : undefined;
  };
  const username = str("preferred_username") ?? str("username");
  const image = str("picture") ?? str("image");
  const emailVerified =
    typeof claims.email_verified === "boolean"
      ? claims.email_verified
      : typeof claims.emailVerified === "boolean"
        ? claims.emailVerified
        : undefined;
  return {
    session: {
      id: record.id,
      userId: record.sub,
      expiresAt: new Date(record.expiresAt).toISOString(),
      createdAt: new Date(record.createdAt).toISOString(),
    },
    user: {
      id: record.sub,
      ...(str("email") !== undefined ? { email: str("email") } : {}),
      ...(str("name") !== undefined ? { name: str("name") } : {}),
      ...(username !== undefined ? { username } : {}),
      ...(image !== undefined ? { image } : {}),
      ...(emailVerified !== undefined ? { emailVerified } : {}),
    },
  };
}

export interface AstroAuthContextLike {
  request: Request;
  locals: { authSession?: ServerSessionRecord | null; [key: string]: unknown };
  /** Astro 构建期预渲染页面为 true，此时无 Workers 运行时绑定，宿主应跳过会话读取 */
  isPrerendered?: boolean;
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
      const loc = new URL(options?.loginPath ?? `${auth.basePath}/start`, reqUrl.origin);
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

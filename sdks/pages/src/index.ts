/**
 * @band-auth/pages — Cloudflare Pages Functions 适配器。
 * 自动识别 `context.env.DB` 构建 `d1SessionStore`，挂载认证路由并注入 `context.data.authSession`。
 */

import {
  JwksCache,
  createBandAuthHandlers,
  d1SessionStore,
  type BandAuthHandlers,
  type BandAuthServerConfig,
  type D1DatabaseLike,
  type ServerSessionRecord,
} from "@band-auth/server";

// 在模块顶层复用共享 JWKS 缓存，保持 30s 防放大冷却窗口在 Cloudflare Isolate 内生效
const sharedJwks = new JwksCache();

export interface PagesEnvLike {
  DB?: D1DatabaseLike;
  [key: string]: unknown;
}

export interface PagesContextLike<TEnv extends PagesEnvLike = PagesEnvLike> {
  request: Request;
  env: TEnv;
  data: {
    authSession?: ServerSessionRecord | null;
    [key: string]: unknown;
  };
  next(): Promise<Response>;
}

export type PagesConfigFactory<TEnv extends PagesEnvLike = PagesEnvLike> = (
  env: TEnv,
) => Omit<BandAuthServerConfig, "sessionStore"> & {
  sessionStore?: BandAuthServerConfig["sessionStore"];
  dbBindingName?: string;
  tableName?: string;
};

function buildHandlersForEnv<TEnv extends PagesEnvLike>(
  configOrFactory: BandAuthServerConfig | PagesConfigFactory<TEnv>,
  env: TEnv,
): { auth: BandAuthHandlers; basePath: string } {
  const cfg =
    typeof configOrFactory === "function" ? configOrFactory(env) : { ...configOrFactory };
  const dbKey = "dbBindingName" in cfg && cfg.dbBindingName ? cfg.dbBindingName : "DB";
  const db = env[dbKey] as D1DatabaseLike | undefined;
  const tableName = "tableName" in cfg ? cfg.tableName : undefined;
  const sessionStore =
    cfg.sessionStore ?? (db ? d1SessionStore(db, tableName) : undefined);

  const auth = createBandAuthHandlers({
    jwks: sharedJwks,
    ...cfg,
    ...(sessionStore ? { sessionStore } : {}),
  });
  const basePath = (cfg.basePath ?? "/api/auth").trim().replace(/\/+$/u, "") || "/api/auth";
  return { auth, basePath };
}

export interface PagesAuthMiddlewareOptions {
  /** 需要登录保护的路径前缀或正则（未登录时首字节 302 直跳登录） */
  protectedPaths?: readonly (string | RegExp)[];
  /** 未登录直跳起点，默认 `${basePath}/start` */
  loginPath?: string;
}

const isProtected = (p: string, pats?: readonly (string | RegExp)[]) =>
  Boolean(pats?.some((x) => (typeof x === "string" ? p === x || p.startsWith(x.endsWith("/") ? x : `${x}/`) : x.test(p))));

export function createPagesAuthMiddleware<TEnv extends PagesEnvLike = PagesEnvLike>(
  configOrFactory: BandAuthServerConfig | PagesConfigFactory<TEnv>,
  options?: PagesAuthMiddlewareOptions,
): (context: PagesContextLike<TEnv>) => Promise<Response> {
  return async (context) => {
    const { auth, basePath } = buildHandlersForEnv(configOrFactory, context.env);
    const reqUrl = new URL(context.request.url);
    const pathname = reqUrl.pathname.replace(/\/+$/u, "") || "/";
    if (pathname === basePath || pathname.startsWith(`${basePath}/`)) {
      return auth.handler(context.request);
    }
    const { session, setCookie } = await auth.resolveSession(context.request);
    context.data.authSession = session;
    if (!session && isProtected(pathname, options?.protectedPaths)) {
      const loc = new URL(options?.loginPath ?? `${basePath}/start`, reqUrl.origin);
      loc.searchParams.set("return_to", `${reqUrl.pathname}${reqUrl.search}`);
      return new Response(null, { status: 302, headers: { location: loc.toString(), "cache-control": "no-store" } });
    }
    const res = await context.next();
    if (!setCookie) return res;
    try { res.headers.append("set-cookie", setCookie); return res; } catch {
      const h = new Headers(res.headers);
      h.append("set-cookie", setCookie);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
    }
  };
}

/** 创建独立用于 `functions/api/auth/[[bandauth]].ts` 的路由处理器。 */
export function createPagesAuthHandler<TEnv extends PagesEnvLike = PagesEnvLike>(
  configOrFactory: BandAuthServerConfig | PagesConfigFactory<TEnv>,
): (context: PagesContextLike<TEnv>) => Promise<Response> {
  return async (context) => {
    const { auth } = buildHandlersForEnv(configOrFactory, context.env);
    return auth.handler(context.request);
  };
}

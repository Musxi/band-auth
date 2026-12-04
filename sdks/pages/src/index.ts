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

/**
 * 创建 Cloudflare Pages Functions `onRequest` 全局中间件：
 * - 命中 `${basePath}/*` 时直接分发给认证处理器；
 * - 其他请求注入 `context.data.authSession` 后调用 `context.next()`。
 */
export function createPagesAuthMiddleware<TEnv extends PagesEnvLike = PagesEnvLike>(
  configOrFactory: BandAuthServerConfig | PagesConfigFactory<TEnv>,
): (context: PagesContextLike<TEnv>) => Promise<Response> {
  return async (context) => {
    const { auth, basePath } = buildHandlersForEnv(configOrFactory, context.env);
    const pathname = new URL(context.request.url).pathname.replace(/\/+$/u, "") || "/";
    if (pathname === basePath || pathname.startsWith(`${basePath}/`)) {
      return auth.handler(context.request);
    }
    context.data.authSession = await auth.getSession(context.request);
    return context.next();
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

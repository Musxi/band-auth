/**
 * @band-auth/astro — Astro 中间件与 `[...bandauth]` API Route 薄适配器。
 */

import {
  createBandAuthHandlers,
  type BandAuthHandlers,
  type BandAuthServerConfig,
  type ServerSessionRecord,
} from "@band-auth/server";

export interface AstroAuthContextLike {
  request: Request;
  locals: {
    authSession?: ServerSessionRecord | null;
    [key: string]: unknown;
  };
}

export type AstroMiddlewareNext = () => Promise<Response> | Response;

export type AstroMiddleware = (
  context: AstroAuthContextLike,
  next: AstroMiddlewareNext,
) => Promise<Response>;

export type AstroApiRoute = (context: AstroAuthContextLike) => Promise<Response>;

function resolveHandlers(input: BandAuthServerConfig | BandAuthHandlers): BandAuthHandlers {
  return "handler" in input ? input : createBandAuthHandlers(input);
}

/** 创建 Astro `onRequest` 中间件：自动解析会话并写入 `context.locals.authSession`。 */
export function createAstroAuthMiddleware(
  configOrHandlers: BandAuthServerConfig | BandAuthHandlers,
): AstroMiddleware {
  const auth = resolveHandlers(configOrHandlers);
  return async (context, next) => {
    context.locals.authSession = await auth.getSession(context.request);
    return next();
  };
}

/** 创建 Astro `[...bandauth].ts` API 路由处理器（`GET` / `POST` / `ALL`）。 */
export function createAstroAuthRoutes(
  configOrHandlers: BandAuthServerConfig | BandAuthHandlers,
): {
  GET: AstroApiRoute;
  POST: AstroApiRoute;
  ALL: AstroApiRoute;
} {
  const auth = resolveHandlers(configOrHandlers);
  const route: AstroApiRoute = (context) => auth.handler(context.request);
  return { GET: route, POST: route, ALL: route };
}

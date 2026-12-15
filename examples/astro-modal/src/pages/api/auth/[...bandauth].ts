import { createAstroAuthRoutes } from "@band-auth/astro";
import { requireRuntimeEnv, type AstroContextLike } from "../../../lib/app-env.js";
import { getBandAuth } from "../../../lib/auth.js";

/**
 * 统一挂载 BFF 路由，JSON 换票桥使用 `?format=json`：
 * - GET  /api/auth/start?format=json&return_to=...
 * - GET  /api/auth/callback?code&state&format=json
 * - GET  /api/auth/session
 * - POST /api/auth/logout（同源校验）
 * - POST /api/auth/backchannel
 */
export const GET = (context: AstroContextLike): Promise<Response> => {
  const env = requireRuntimeEnv(context);
  return createAstroAuthRoutes(getBandAuth(env)).GET(context);
};

export const POST = (context: AstroContextLike): Promise<Response> => {
  const env = requireRuntimeEnv(context);
  return createAstroAuthRoutes(getBandAuth(env)).POST(context);
};

export const ALL = (context: AstroContextLike): Promise<Response> => {
  const env = requireRuntimeEnv(context);
  return createAstroAuthRoutes(getBandAuth(env)).ALL(context);
};

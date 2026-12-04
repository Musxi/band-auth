import { createAstroAuthRoutes } from "@band-auth/astro";
import { bandAuthConfig } from "../../../lib/auth.js";

/**
 * 统一挂载 OIDC 5 路由：
 * - GET  /api/auth/start
 * - GET  /api/auth/callback
 * - GET  /api/auth/logout
 * - POST /api/auth/backchannel
 * - GET  /api/auth/session
 */
export const { GET, POST, ALL } = createAstroAuthRoutes(bandAuthConfig);

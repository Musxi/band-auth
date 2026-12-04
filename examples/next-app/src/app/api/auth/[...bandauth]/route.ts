import { createNextAuthRouteHandler } from "@band-auth/next";
import { getBandAuthConfig } from "../../../../lib/auth-config.js";

/**
 * Next.js App Router OIDC 5 路由处理器：
 * `/api/auth/{start,callback,logout,backchannel,session}`
 */
export const { GET, POST } = createNextAuthRouteHandler(getBandAuthConfig());

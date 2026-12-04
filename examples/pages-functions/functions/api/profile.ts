import type { PagesContextLike } from "@band-auth/pages";
import type { Env } from "../_middleware.js";

/**
 * 受保护的 Pages Function API 示例：
 * 直接读取由 `_middleware.ts` 注入的 `context.data.authSession`。
 */
export async function onRequestGet(context: PagesContextLike<Env>): Promise<Response> {
  const session = context.data.authSession;
  if (!session) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  return Response.json({
    authenticated: true,
    sub: session.sub,
    sid: session.sid,
    user: session.claims,
    expiresAt: session.expiresAt,
  });
}

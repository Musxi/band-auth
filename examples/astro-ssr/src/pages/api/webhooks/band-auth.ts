import {
  BandAuthServerError,
  verifyWebhook,
  type WebhookReplayStore,
} from "@band-auth/server";

/**
 * 带 TTL 过期的内存防重放存储示例（生产多实例部署请替换为 D1 / KV / Redis 等持久化存储）。
 */
const replayMap = new Map<string, number>();
const replayStore: WebhookReplayStore = {
  has(id: string) {
    const exp = replayMap.get(id);
    if (!exp) return false;
    if (exp <= Date.now()) {
      replayMap.delete(id);
      return false;
    }
    return true;
  },
  add(id: string, ttlSec = 600) {
    const now = Date.now();
    for (const [k, exp] of replayMap) {
      if (exp <= now) replayMap.delete(k);
    }
    replayMap.set(id, now + ttlSec * 1000);
  },
};

/**
 * Astro Standard Webhooks 接收路由示例（`POST /api/webhooks/band-auth`）。
 * 支持双密钥数组轮换与带 TTL 的防重放校验。
 */
export async function POST(context: { request: Request }): Promise<Response> {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const secrets = [
    proc?.env?.WEBHOOK_SECRET ?? "whsec_replace_with_primary_secret",
    ...(proc?.env?.WEBHOOK_PREVIOUS_SECRET ? [proc.env.WEBHOOK_PREVIOUS_SECRET] : []),
  ];

  const rawBody = await context.request.text();
  try {
    const event = await verifyWebhook(context.request, rawBody, secrets, { replayStore });
    return Response.json({ ok: true, id: event.id, event: event.payload });
  } catch (err) {
    const status = err instanceof BandAuthServerError ? err.status : 400;
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "invalid_signature" },
      { status },
    );
  }
}

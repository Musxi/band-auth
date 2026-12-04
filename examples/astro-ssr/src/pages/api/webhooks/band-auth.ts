import { verifyWebhook } from "@band-auth/server";

const replayIds = new Set<string>();

/**
 * Astro Standard Webhooks 接收路由示例（`POST /api/webhooks/band-auth`）。
 * 支持双密钥数组轮换与防重放校验。
 */
export async function POST(context: { request: Request }): Promise<Response> {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  const secrets = [
    proc?.env?.WEBHOOK_SECRET ?? "whsec_replace_with_primary_secret",
    ...(proc?.env?.WEBHOOK_PREVIOUS_SECRET ? [proc.env.WEBHOOK_PREVIOUS_SECRET] : []),
  ];

  const rawBody = await context.request.text();
  try {
    const event = await verifyWebhook(context.request, rawBody, secrets, {
      isDuplicateId: (id) => replayIds.has(id),
    });
    replayIds.add(event.id);
    return Response.json({ ok: true, id: event.id, event: event.payload });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "invalid_signature" },
      { status: 400 },
    );
  }
}

# Tenant Webhooks 订阅、Standard Webhooks 验签与可靠投递

Band Auth 通过符合 **Standard Webhooks** 规范的事件订阅机制，将用户池内的关键身份生命周期与安全治理事件异步、可靠地推送到租户接收端点。

---

## 1. 管理接口与控制台配置

在控制台「租户管理 → Webhooks」面板（或 `@band-auth/react/admin` 的 `<WebhooksManagement />`）可按用户池/应用创建订阅：

| 操作 | 平台 API 端点 | 说明 |
|---|---|---|
| 列出租户 Webhook | `GET /platform/tenants/:tenantId/webhooks` | 支持按 `poolId` 筛选，脱敏不回传明文密钥 |
| 创建 Webhook | `POST /platform/tenants/:tenantId/webhooks` | 提交 `poolId`、`url`、`events`（最多 30 个事件名）；自动签发 `whsec_...` 密钥并仅展示一次 |
| 更新 / 停用 / 删除 | `PATCH /platform/webhooks/:webhookId`<br>`DELETE /platform/webhooks/:webhookId` | 调整订阅事件列表、`status`（`active` / `disabled`）或删除订阅 |
| 24h 双密钥平滑轮换 | `POST /platform/webhooks/:webhookId/rotate-secret` | 签发新密钥，同时保留旧密钥 24 小时重叠签名，实现业务端零停机切换 |
| 发送测试事件 | `POST /platform/webhooks/:webhookId/test` | 立即按 Standard Webhooks 签名投递一条测试事件 |
| 查询投递历史 | `GET /platform/webhooks/:webhookId/deliveries` | 查看最近投递状态码、耗时、失败原因与重试计划 |

---

## 2. 签名协议与请求头规范

每次出站 `POST` 请求均携带以下 Standard Webhooks 请求头（`redirect: "manual"`，严禁跟随 3xx 防 SSRF）：

| 请求头 | 格式 | 说明 |
|---|---|---|
| `Content-Type` | `application/json` | 原始 JSON 字符串请求体 |
| `webhook-id` | `msg_...` | 全局唯一消息 ID，用于幂等去重与防重放 |
| `webhook-timestamp` | Unix 秒时间戳（字符串） | 用于 ±5 分钟（300 秒）时间窗校验 |
| `webhook-signature` | `v1,<base64>`（双密钥期空格分隔两条） | 对原文 `${msgId}.${timestampSec}.${rawBody}` 做 HMAC-SHA256 |

### 密钥格式与平滑轮换

- 平台签发的密钥以 `whsec_` 开头，后续部分为 Base64 编码的 32 字节随机密钥；
- 调用 `rotate-secret` 后 24 小时内，`webhook-signature` 头将同时附带新旧两套签名（`v1,<newSig> v1,<prevSig>`）；接入方可在配置中传入 `[newSecret, oldSecret]` 数组实现无缝切换。

---

## 3. 在接收端使用 `@band-auth/server` 验签

**切勿**使用 `JSON.parse()` 重新序列化后的字符串计算签名——必须对原始请求体字符串 `rawBody` 进行校验：

```ts
import { verifyWebhook } from "@band-auth/server";

const seenIds = new Set<string>(); // 生产环境建议使用 KV / Redis / D1 持久化 TTL >= 10 分钟

export async function handleWebhook(request: Request): Promise<Response> {
  const rawBody = await request.text();
  const secrets = [
    process.env.WEBHOOK_SECRET!,
    ...(process.env.WEBHOOK_PREVIOUS_SECRET ? [process.env.WEBHOOK_PREVIOUS_SECRET] : []),
  ];

  try {
    const verified = await verifyWebhook(request, rawBody, secrets, {
      toleranceSec: 300, // ±5 分钟时间窗
      isDuplicateId: (id) => seenIds.has(id),
    });
    seenIds.add(verified.id);

    // 幂等处理 verified.payload
    return Response.json({ ok: true, id: verified.id });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "invalid_webhook" },
      { status: 400 },
    );
  }
}
```

`verifyWebhook` 内部执行：
1. 校验 `webhook-id` / `webhook-timestamp` / `webhook-signature` 完备性；
2. 校验 `Math.abs(nowSec - timestamp) <= toleranceSec`（默认 300 秒）；
3. 支持 `replayStore` 或 `isDuplicateId` 阻断重放攻击；
4. 解码 `whsec_` 密钥后用恒定时间比较（`constantTimeEqualBytes`）逐个比对签名列表。

---

## 4. 可靠投递、退避重试与出站安全守卫

- **投递与退避**：入队事件由平台投递队列与 Cron 定时任务执行，失败时按 `[0, 60s, 300s, 1500s]` 退避重试，并可在 `/platform/webhooks/:webhookId/deliveries` 追溯状态码与错误原因；
- **出站 SSRF 防护**：生产环境强制 `https://`、禁止内网/环回/保留 IP 段（经 `assertResolvedPublicHost` DNS 二次解析复检），并强制 `redirect: "manual"`（遇到 3xx 直接判定 `redirect_blocked_ssrf` 失败）；
- **接收端响应建议**：验证签名并入队本地任务后，在 **5 秒内**返回 `2xx` HTTP 状态码。

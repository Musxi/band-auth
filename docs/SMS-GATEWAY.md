# 用户池自定义短信网关对接指南（SMS Gateway Webhook）

Band Auth 允许每个 **用户池（User Pool）** 对接租户自有的 HTTP 短信发送网关（如阿里云、腾讯云、Twilio 或自建通道），由平台统一接管验证码生成、60 秒冷却、单日总量熔断与审计留痕，再通过 **Standard Webhooks** 签名回调触发租户网关实际发送。

---

## 1. 接入流程与安全门控

在控制台「租户管理 → 短信网关」面板配置流程如下（需管理员 Step-Up 6 位 TOTP 二次验证）：

1. **保存网关配置（`PUT /platform/pools/:poolId/sms-gateway`）**：
   - 填写目标 `endpointUrl`（生产环境强制公网 `https://` + SSRF DNS 检查，禁止 3xx 重定向）；
   - 若未传自定义密钥，平台首次保存时自动签发 `whsec_...` 密钥并**一次性明文展示**，请立刻写入短信接收服务环境变量；
   - 支持配置可选覆盖参数 `cooldownSeconds`（最小 10 秒）与 `dailyLimit`（最小 1）。
2. **发送测试短信验真（`POST /platform/pools/:poolId/sms-gateway/test`）**：
   - 平台向 `endpointUrl` 发送一条签名测试请求（`event: "sms.gateway.test"`, `code: "000000"`）；
   - 当接收端校验通过并返回 `2xx` 后，网关状态标记为 **`verified: true`**；若后续修改了 `endpointUrl`，`verified` 会自动重置为 `false` 要求重新验真。
3. **策略前置防呆门控**：
   - 当用户池尝试开启 `phone_otp` 登录方式或策略开关时，若尚未绑定且测通短信网关（`verified !== true`），服务端会直接拒绝生效，避免上线后终端用户点击发送验证码却无通道可达。
4. **密钥轮换（`POST /platform/pools/:poolId/sms-gateway/rotate-secret`）**：
   - 支持在 Step-Up 确认后立即轮换新签名密钥。

---

## 2. 回调载荷与 Standard Webhooks 验签

平台发出的请求头与 `verifyWebhook` 完全兼容（`webhook-id`、`webhook-timestamp`、`webhook-signature`），请求体为标准 JSON：

```json
{
  "event": "sms.otp.send",
  "poolId": "pool_xxx",
  "tenantId": "tenant_xxx",
  "phoneNumber": "+8613800138000",
  "code": "123456",
  "timestamp": "2026-12-04T04:00:00.000Z"
}
```

- 测试连通性时 `event` 为 `"sms.gateway.test"`（`code` 为 `"000000"`）；
- 实际登录/绑定发送验证码时 `event` 为 `"sms.otp.send"`。

### 使用 `@band-auth/server` 接收端示例

```ts
import { verifySmsGatewayRequest } from "@band-auth/server";

export async function handleSmsWebhook(request: Request): Promise<Response> {
  const rawBody = await request.text();
  try {
    const sms = await verifySmsGatewayRequest(
      request,
      rawBody,
      process.env.POOL_SMS_WEBHOOK_SECRET!,
    );

    if (sms.event === "sms.gateway.test") {
      // 连通性测试：验证签名即可返回 200（无需真实调用运营商扣费）
      return Response.json({ ok: true, mode: "test" });
    }

    // 调用你的短信服务商 SDK 发送 sms.code 至 sms.phoneNumber（兼容别名 sms.phone）
    await sendViaUpstreamProvider(sms.phoneNumber, sms.code, sms.poolId);
    return Response.json({ ok: true, id: sms.id });
  } catch (err) {
    return Response.json(
      { ok: false, error: err instanceof Error ? err.message : "invalid_request" },
      { status: 400 },
    );
  }
}
```

---

## 3. 防刷冷却、日配额与隐私审计

- **60 秒发送冷却与单日熔断**：`policy-enforcement.ts` 在发信前强制校验同号码发送冷却（默认 60s，可通过池网关设置自定义覆盖）及单日发送上限熔断；
- **手机号脱敏审计**：平台审计日志记录配置变更、测试延迟、发送状态码与失败原因时，对手机号执行 `138****00` 掩码脱敏，不泄露完整明文手机号与验证码内容；
- **出站 SSRF 防护**：统一复用 `packages/contracts/src/url-guard.ts` 与 `executeSignedWebhookRequest`，禁止内网地址与重定向跳转。

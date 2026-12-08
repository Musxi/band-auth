# 示例：Cloudflare Workers + Hono 接入（`@band-auth/hono` + `@band-auth/server`）

本示例演示在 Hono（Cloudflare Workers / Node / Bun）中接入 Band Auth：

- **OIDC 5 路由**：通过 `mountHonoAuthRoutes(app, config, "/api/auth")` 挂载 `start` / `callback` / `logout` / `backchannel` / `session`（默认启用 `slidingSession: { enabled: true }` 滑动续期与 `appendLoggedOutParam: true` 登出防反弹）；
- **会话注入**：通过 `createHonoAuthMiddleware(config, "authSession")` 自动将已验签会话写入 `c.get("authSession")`（支持 D1 持久化或内存回退，使用 `npx wrangler d1 execute <DB> --file=node_modules/@band-auth/server/sql/session-store.sql` 建表）；
- **Widget Token BFF**：`POST /api/band-auth/widget-token` 调用 `issueWidgetToken()` 为前端嵌入的 `<UsersManagement />` 签发 15 分钟短期令牌；
- **同域反向代理**：通过 `authProxy({ targetBaseUrl, prefix: "/proxy/auth" })` 将跨根域认证服务代理至同源；
- **Webhook 验签**：通过 `verifyWebhook()` 校验平台发送的 Standard Webhooks 签名与防重放。

## 环境变量与自检

`COOKIE_SECRET` 可使用 `openssl rand -base64 32` 生成：

```env
APP_ORIGIN=https://app.example.com
OIDC_ISSUER=https://auth.example.com
OIDC_CLIENT_ID=cs_live_app_xxx
OIDC_CLIENT_SECRET=replace_with_client_secret
COOKIE_SECRET=replace_with_32_char_hmac_secret_key
WEBHOOK_SECRET=whsec_replace_with_primary_secret
```

```bash
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_app_xxx \
  --redirect-uri https://app.example.com/api/auth/callback \
  --origin https://app.example.com
```

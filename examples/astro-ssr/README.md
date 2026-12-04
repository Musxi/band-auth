# 示例：Astro SSR 接入（`@band-auth/astro` + `@band-auth/server`）

本示例演示在 Astro SSR 项目中使用 `@band-auth/astro` 快速接入 Band Auth OIDC 登录、服务端会话注入与 Webhook 验签。

## 包含文件

- `src/lib/auth.ts`：构造 `BandAuthServerConfig`（含 `issuer`、`clientId`、`clientSecret`、`cookieSecret`）；
- `src/middleware.ts`：导出 `onRequest = createAstroAuthMiddleware(bandAuthConfig)`，在 SSR 页面渲染前写入 `context.locals.authSession`；
- `src/pages/api/auth/[...bandauth].ts`：导出 `GET` / `POST` / `ALL`，自动处理 `start` / `callback` / `logout` / `backchannel` / `session` 五个路由；
- `src/pages/api/webhooks/band-auth.ts`：使用 `verifyWebhook()` 校验 Standard Webhooks 入站事件并支持双密钥平滑轮换。

## 环境变量

```env
APP_ORIGIN=https://app.example.com
OIDC_ISSUER=https://auth.example.com
OIDC_CLIENT_ID=cs_live_app_xxx
OIDC_CLIENT_SECRET=replace_with_client_secret
COOKIE_SECRET=replace_with_32_char_hmac_secret_key
WEBHOOK_SECRET=whsec_replace_with_primary_secret
```

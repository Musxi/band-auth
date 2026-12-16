# 示例：Astro SSR 接入（`@band-auth/astro` + `@band-auth/server`）

本示例演示在 Astro SSR 项目中使用 `@band-auth/astro` 快速接入 Band Auth OIDC 登录、服务端会话注入与 Webhook 验签。

> **定位**：代码片段式参考（仅 `tsc --noEmit` 类型检查，无 `astro.config`、无运行时构建）。
> 真实 Workers 运行时验收由 [`examples/astro-modal/`](../astro-modal/README.md)（SSR/hybrid + workerd）和
> [`examples/astro-modal-static/`](../astro-modal-static/README.md)（静态构建 + 反代 + Playwright 浏览器闭环）覆盖。

## 包含文件

- `src/lib/auth.ts`：构造 `BandAuthServerConfig`（含 `issuer`、`clientId`、`clientSecret`、`cookieSecret`，并启用 `slidingSession: { enabled: true }` 滑动续期与 `appendLoggedOutParam: true` 登出防反弹）；
- `src/middleware.ts`：导出 `onRequest = createAstroAuthMiddleware(bandAuthConfig)`，在 SSR 页面渲染前写入 `context.locals.authSession` 并自动透传续期 `Set-Cookie`；
- `src/pages/api/auth/[...bandauth].ts`：导出 `GET` / `POST` / `ALL`，自动处理 `start` / `callback` / `logout` / `backchannel` / `session` 五个路由（支持 `?format=json`）；
- `src/pages/api/webhooks/band-auth.ts`：使用 `verifyWebhook()` 校验 Standard Webhooks 入站事件并支持双密钥平滑轮换。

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

> 需要无 React 宿主依赖的登录弹窗（Web Component + Shadow DOM + 按需加载）与 JSON 换票桥完整示例，见 [`examples/astro-modal/`](../astro-modal/README.md)。

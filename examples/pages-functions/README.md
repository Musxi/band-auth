# 示例：Cloudflare Pages Functions + D1 会话存储（`@band-auth/pages` + `d1SessionStore`）

本示例演示在 Cloudflare Pages Functions 中通过 `@band-auth/pages` 自动识别 `env.DB` 构建 `d1SessionStore`，完成全量 OIDC 会话管理与 Back-Channel Logout 精确按 `sid` 吊销。

## 1. 初始化 D1 会话表

使用 `@band-auth/server` 附带的建表脚本创建 `auth_server_sessions` 与 `auth_logout_jti` 表：

```bash
npx wrangler d1 execute app-auth-sessions --file=node_modules/@band-auth/server/sql/session-store.sql
# 若在本源码仓内直接调试，可使用：
# npx wrangler d1 execute app-auth-sessions --file=../../sdks/server/sql/session-store.sql
```

## 2. 目录结构

- `functions/_middleware.ts`：导出 `onRequest = createPagesAuthMiddleware(...)`，自动分发 `/api/auth/*`（启用 `slidingSession: { enabled: true }` 与 `appendLoggedOutParam: true`）并为其余请求注入 `context.data.authSession`；
- `functions/api/auth/[[bandauth]].ts`：独立挂载认证路由的备选写法（`createPagesAuthHandler`）；
- `functions/api/profile.ts`：读取 `context.data.authSession` 返回当前登录用户信息；
- `wrangler.toml`：绑定 D1 数据库 `DB`。

## 3. 环境变量与自检

`COOKIE_SECRET` 可使用 `openssl rand -base64 32` 生成：

```env
APP_ORIGIN=https://app.example.com
OIDC_ISSUER=https://auth.example.com
OIDC_CLIENT_ID=cs_live_app_xxx
OIDC_CLIENT_SECRET=replace_with_client_secret
COOKIE_SECRET=replace_with_32_char_hmac_secret_key
```

```bash
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_app_xxx \
  --redirect-uri https://app.example.com/api/auth/callback \
  --origin https://app.example.com
```

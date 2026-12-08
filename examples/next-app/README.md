# 示例：Next.js App Router 接入（`@band-auth/next` + `@band-auth/server`）

本示例演示在 Next.js App Router 中通过 `@band-auth/next` 完成路由保护、OIDC 5 路由处理与同域认证反代。

## 包含文件

- `src/lib/auth-config.ts`：统一读取 `OIDC_ISSUER`、`OIDC_CLIENT_ID`、`OIDC_CLIENT_SECRET`、`APP_ORIGIN` 与 `COOKIE_SECRET`，默认开启 `slidingSession: { enabled: true }`（Idle + Absolute 滑动续期）与 `appendLoggedOutParam: true`（登出防反弹）；
- `src/middleware.ts`：使用 `createNextMiddleware()` 在边缘层保护 `/dashboard` 与 `/account`，未登录自动重定向至 `/api/auth/start?return_to=...`；
- `src/app/api/auth/[...bandauth]/route.ts`：使用 `createNextAuthRouteHandler()` 暴露 `GET` / `POST` 5 路由（含 `?format=json` 无刷新换票）；
- `src/app/api/proxy/[...path]/route.ts`：使用 `createNextAuthProxy()` 将跨根域嵌入式组件请求代理到同域 `/api/proxy/*`。

## 环境变量与自检

`COOKIE_SECRET` 可使用 `openssl rand -base64 32` 生成：

```env
APP_ORIGIN=https://app.example.com
OIDC_ISSUER=https://auth.example.com
OIDC_CLIENT_ID=cs_live_app_xxx
OIDC_CLIENT_SECRET=replace_with_client_secret
COOKIE_SECRET=replace_with_32_char_hmac_secret_key
```

接入前可执行随 `@band-auth/server` 交付的只读自检 CLI：

```bash
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_app_xxx \
  --redirect-uri https://app.example.com/api/auth/callback \
  --origin https://app.example.com
```

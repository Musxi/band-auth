# @band-auth/pages

面向 Cloudflare Pages Functions 的轻量认证适配器（自动识别 `env.DB` 构建 `d1SessionStore` 并注入 `context.data.authSession`）。

## 用法

```ts
// functions/_middleware.ts
import { createPagesAuthMiddleware } from "@band-auth/pages";

export const onRequest = createPagesAuthMiddleware((env) => ({
  issuer: String(env.AUTH_ISSUER),
  clientId: String(env.OIDC_CLIENT_ID),
  clientSecret: String(env.OIDC_CLIENT_SECRET),
  redirectUri: "https://app.example.com/api/auth/callback",
  cookieSecret: String(env.COOKIE_SECRET),
}));
```

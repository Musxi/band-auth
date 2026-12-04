# @band-auth/astro

面向 Astro SSR 的轻量认证适配器（`onRequest` 中间件与 `api/auth/[...bandauth]` 路由）。

## 用法

```ts
// src/middleware.ts
import { createAstroAuthMiddleware } from "@band-auth/astro";

export const onRequest = createAstroAuthMiddleware({
  issuer: import.meta.env.AUTH_ISSUER,
  clientId: import.meta.env.OIDC_CLIENT_ID,
  clientSecret: import.meta.env.OIDC_CLIENT_SECRET,
  redirectUri: "https://app.example.com/api/auth/callback",
  cookieSecret: import.meta.env.COOKIE_SECRET,
});

// src/pages/api/auth/[...bandauth].ts
import { createAstroAuthRoutes } from "@band-auth/astro";
export const { GET, POST } = createAstroAuthRoutes(authConfig);
```

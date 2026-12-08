# @band-auth/astro

面向 Astro SSR 的轻量认证适配器（`onRequest` 中间件与 `api/auth/[...bandauth]` 路由）。

## 安装

```bash
pnpm add @band-auth/astro
```

## 用法

```ts
// src/lib/auth.ts
import type { BandAuthServerConfig } from "@band-auth/server";

export const authConfig: BandAuthServerConfig = {
  issuer: import.meta.env.OIDC_ISSUER,
  clientId: import.meta.env.OIDC_CLIENT_ID,
  clientSecret: import.meta.env.OIDC_CLIENT_SECRET,
  redirectUri: "https://app.example.com/api/auth/callback",
  cookieSecret: import.meta.env.COOKIE_SECRET,
};

// src/middleware.ts
import { createAstroAuthMiddleware } from "@band-auth/astro";
import { authConfig } from "./lib/auth";

export const onRequest = createAstroAuthMiddleware(authConfig, {
  protectedPaths: ["/dashboard"],
});

// src/pages/api/auth/[...bandauth].ts
import { createAstroAuthRoutes } from "@band-auth/astro";
import { authConfig } from "../../../lib/auth";

export const { GET, POST, ALL } = createAstroAuthRoutes(authConfig);
```

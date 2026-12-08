# @band-auth/next

面向 Next.js App Router 的轻量认证适配器（Edge Middleware、Route Handler 与同域反代）。

## 安装

```bash
pnpm add @band-auth/next
```

## 用法

```ts
// lib/auth.ts
import type { BandAuthServerConfig } from "@band-auth/server";

export const authConfig: BandAuthServerConfig = {
  issuer: process.env.OIDC_ISSUER!,
  clientId: process.env.OIDC_CLIENT_ID!,
  clientSecret: process.env.OIDC_CLIENT_SECRET!,
  redirectUri: "https://app.example.com/api/auth/callback",
  cookieSecret: process.env.COOKIE_SECRET!,
};

// middleware.ts
import { createNextMiddleware } from "@band-auth/next";

export const middleware = createNextMiddleware({
  cookieSecret: process.env.COOKIE_SECRET!,
  protectedPaths: ["/dashboard", "/settings"],
});

// app/api/auth/[...bandauth]/route.ts
import { createNextAuthRouteHandler } from "@band-auth/next";
import { authConfig } from "@/lib/auth";

export const { GET, POST } = createNextAuthRouteHandler(authConfig);
```

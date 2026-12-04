# @band-auth/next

面向 Next.js App Router 的轻量认证适配器（Edge Middleware、Route Handler 与同域反代）。

## 用法

```ts
// middleware.ts
import { createNextMiddleware } from "@band-auth/next";

export const middleware = createNextMiddleware({
  cookieSecret: process.env.COOKIE_SECRET!,
  protectedPaths: ["/dashboard", "/settings"],
});

// app/api/auth/[...bandauth]/route.ts
import { createNextAuthRouteHandler } from "@band-auth/next";
export const { GET, POST } = createNextAuthRouteHandler(authConfig);
```

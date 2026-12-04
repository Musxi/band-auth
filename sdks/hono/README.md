# @band-auth/hono

面向 Hono 与 Edge Workers 的认证适配器（会话中间件、路由挂载与同域 `authProxy`）。

## 用法

```ts
import { Hono } from "hono";
import { authProxy, createHonoAuthMiddleware, mountHonoAuthRoutes } from "@band-auth/hono";

const app = new Hono();
app.use("*", createHonoAuthMiddleware(authConfig));
mountHonoAuthRoutes(app, authConfig);

// 同域反代示例（如 BFF 转发至中央认证站）
app.all("/api/auth/*", authProxy({ targetBaseUrl: "https://auth.example.com/t/acme", prefix: "/api/auth" }));
```

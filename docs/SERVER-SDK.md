# 服务端 SDK 与主流框架适配器指南（`@band-auth/server`）

`@band-auth/server` 提供零非标依赖、基于 Web 标准 `Request` / `Response` 的完整服务端认证与治理 SDK，覆盖 Cloudflare Workers、Pages Functions、Hono、Astro SSR、Next.js App Router 以及 Node 20+ 运行时。

---

## 1. 核心包分层

| 包名 | 职责 | 适用场景 |
|---|---|---|
| `@band-auth/oidc-client` | 底层 OIDC PKCE、ID Token（EdDSA/RS256/ES256）验签与 `logout_token` 校验 | 需要完全手写路由逻辑的极简环境 |
| `@band-auth/server` | OIDC 5 路由处理器、D1/内存会话存储、M2M 客户端、Widget Token 签发、Webhook 与短信网关验签 | 所有服务端或框架自定义集成 |
| `@band-auth/astro` | Astro `onRequest` 中间件与 `[...bandauth]` API Route | Astro SSR 应用（示例：`examples/astro-ssr`） |
| `@band-auth/hono` | Hono 会话中间件、路由挂载与同域反向代理 `authProxy()` | Hono / Cloudflare Workers（示例：`examples/hono-worker`） |
| `@band-auth/pages` | Cloudflare Pages Functions 中间件，自动绑定 `env.DB` 构建 `d1SessionStore` | Cloudflare Pages（示例：`examples/pages-functions`） |
| `@band-auth/next` | Next.js Edge Middleware、App Router Handler 与同域反代 `createNextAuthProxy` | Next.js App Router（示例：`examples/next-app`） |

---

## 2. `@band-auth/server` 核心 API

### 2.1 OIDC 5 路由处理器：`createBandAuthHandlers(config)`

自动暴露以下标准路径（可通过 `basePath` 修改前缀，默认 `/api/auth`）：

- `GET /api/auth/start`：生成 PKCE S256、`state` 与 `nonce`（加密封装存入 `HttpOnly` 临时 Cookie `ba_oidc_pending`），302 跳转 `<issuer>/oauth2/authorize`；
- `GET /api/auth/callback`：校验 `state`、换票、验签 ID Token、写入 `sessionStore` 并签发含 `exp` 的签名 `HttpOnly` 会话 Cookie（`ba_session`）；
- `POST /api/auth/logout`：删除本地 `sessionStore` 会话与 Cookie，302 跳转 `<issuer>/oauth2/end-session`。**默认仅允许 `POST` 并执行 `Sec-Fetch-Site` / `Origin` 同源校验防止登出 CSRF**（仅当显式配置 `allowGetLogout: true` 时兼容 `GET`），同时按 `allowedPostLogoutRedirectUris` 白名单与同源安全路径校验 `post_logout_redirect_uri`；
- `POST /api/auth/backchannel`：接收并验签平台发送的 `logout_token` JWT，按 `jti` 幂等去重后**调用 `sessionStore.revokeBySid(sid)`（或 `revokeBySub(sub)`）精确吊销对应会话**，返回 `200` + `Cache-Control: no-store`；
- `GET /api/auth/session`：读取当前会话状态及 ID Token Claims（支持传入 `validateSession` 钩子）。

```ts
import { createBandAuthHandlers, d1SessionStore } from "@band-auth/server";

const auth = createBandAuthHandlers({
  issuer: env.OIDC_ISSUER,
  clientId: env.OIDC_CLIENT_ID,
  clientSecret: env.OIDC_CLIENT_SECRET,
  redirectUri: `${env.APP_ORIGIN}/api/auth/callback`,
  postLogoutRedirectUri: `${env.APP_ORIGIN}/`,
  cookieSecret: env.COOKIE_SECRET, // 至少 32 位高熵密钥（用于 HMAC 签名与 AES-GCM 加密）
  sessionStore: d1SessionStore(env.DB),
  // allowGetLogout: false, // 默认关闭 GET /logout 防 CSRF，推荐前端使用表单或 fetch POST
  // allowedPostLogoutRedirectUris: [`${env.APP_ORIGIN}/goodbye`],
});
```

### 2.2 D1 会话存储：`d1SessionStore` 与建表 SQL

在部署 Cloudflare Workers 或 Pages Functions 前，使用随包附带的 [`sdks/server/sql/session-store.sql`](../sdks/server/sql/session-store.sql) 初始化 `auth_server_sessions` 与 `auth_logout_jti` 表：

```bash
wrangler d1 execute app-auth-sessions --file=node_modules/@band-auth/server/sql/session-store.sql
```

`memorySessionStore()` 与 `d1SessionStore(db)` 均完整实现 `get` / `set` / `delete` / `revokeBySid` / `revokeBySub` / `isJtiSeen` / `markJtiSeen`。

### 2.3 M2M 管理客户端：`createManagementClient`

需先在平台控制台为当前应用授予对应的 `m2mScopes`（如 `users:read`、`users:manage`、`claims:write`、`orgs:manage`、`audit:read`）。

```ts
import { createManagementClient } from "@band-auth/server";

const mgmt = createManagementClient({
  baseUrl: env.OIDC_ISSUER,
  clientId: env.OIDC_CLIENT_ID,
  clientSecret: env.OIDC_CLIENT_SECRET,
});

const { users } = await mgmt.listUsers({ q: "alice@example.com" });
await mgmt.writeClaim({ sub: users[0].sub, claimName: "plan", value: "pro" });
await mgmt.banUser({ sub: users[0].sub, reason: "policy_violation" });
```

### 2.4 其他服务端助手

- `issueWidgetToken(config, { actorSub, scopes })`：签发 15 分钟短期 Widget JWT（详见 [ADMIN-WIDGETS.md](./ADMIN-WIDGETS.md)）；
- `verifyWebhook(requestOrHeaders, rawBody, secretOrSecrets, options?)`：校验 Standard Webhooks（详见 [WEBHOOKS.md](./WEBHOOKS.md)）；
- `verifySmsGatewayRequest(requestOrHeaders, rawBody, secretOrSecrets, options?)`：校验自定义短信网关请求（详见 [SMS-GATEWAY.md](./SMS-GATEWAY.md)）。

---

## 3. 各框架薄适配器用法速查

### 3.1 Astro（`@band-auth/astro`）

- `src/middleware.ts`：`export const onRequest = createAstroAuthMiddleware(bandAuthConfig);`（写入 `context.locals.authSession`）
- `src/pages/api/auth/[...bandauth].ts`：`export const { GET, POST, ALL } = createAstroAuthRoutes(bandAuthConfig);`
- 完整示例：[`examples/astro-ssr/`](../examples/astro-ssr/README.md)

### 3.2 Hono / Workers（`@band-auth/hono`）

- `mountHonoAuthRoutes(app, config, "/api/auth")`：挂载 5 路由；
- `createHonoAuthMiddleware(config, "authSession")`：注入 `c.get("authSession")`；
- `authProxy({ targetBaseUrl, prefix: "/api/auth", allowedPathPrefixes, cookiePath, rewriteOrigin, extraHeaders })`：跨根域同源反向代理，兼容标准 `Request` 与 Hono Context；内置路径穿越阻断、`allowedPathPrefixes` 前缀白名单、伪造转发头剥离及上游 `Set-Cookie` 归一化（剥离 `Domain`、重写 `Path` 默认 `/`、非 HTTPS 降级 `SameSite=None` 为 `Lax`）；
- 完整示例：[`examples/hono-worker/`](../examples/hono-worker/README.md) 与 [`examples/custom-headless-ui/`](../examples/custom-headless-ui/README.md)

### 3.3 Cloudflare Pages Functions（`@band-auth/pages`）

- `functions/_middleware.ts`：`export const onRequest = createPagesAuthMiddleware((env) => ({ ... }))`（自动识别 `env.DB` 构建 `d1SessionStore`、分发 `/api/auth/*` 并注入 `context.data.authSession`）；
- `functions/api/auth/[[bandauth]].ts`：独立路由挂载 `createPagesAuthHandler`；
- 完整示例：[`examples/pages-functions/`](../examples/pages-functions/README.md)

### 3.4 Next.js App Router（`@band-auth/next`）

- `src/middleware.ts`：`createNextMiddleware({ cookieSecret, protectedPaths: ["/dashboard"], loginPath: "/api/auth/start", verifySession })`（同时校验签名、`exp` 有效期，并支持通过 `verifySession(sessionId, req)` 联机核查会话未被吊销）
- `src/app/api/auth/[...bandauth]/route.ts`：`export const { GET, POST } = createNextAuthRouteHandler(config)`
- `src/app/api/proxy/[...path]/route.ts`：`export const { GET, POST, PUT, PATCH, DELETE } = createNextAuthProxy({ targetBaseUrl, prefix: "/api/proxy", allowedPathPrefixes, cookiePath, rewriteOrigin, extraHeaders })`（与 `authProxy` 共享路径安全校验、防伪造请求头剥离与 `Set-Cookie` 归一化）
- 完整示例：[`examples/next-app/`](../examples/next-app/README.md)

# 服务端 SDK 与主流框架适配器指南（`@band-auth/server`）

`@band-auth/server` 提供零非标依赖、基于 Web 标准 `Request` / `Response` 的完整服务端认证与治理 SDK，覆盖 Cloudflare Workers、Pages Functions、Hono、Astro SSR、Next.js App Router 以及 Node 20+ 运行时。

> 配套规范：选型与快速上手见 [TENANT-INTEGRATION-GUIDE.md](./TENANT-INTEGRATION-GUIDE.md)，全生命周期与无 iframe JSON 换票规范见 [TENANT-AUTH-LIFECYCLE.md](./TENANT-AUTH-LIFECYCLE.md)。

---

## 1. 核心包分层

| 包名 | 职责 | 适用场景 |
| :--- | :--- | :--- |
| `@band-auth/oidc-client` | 底层 OIDC PKCE、ID Token（EdDSA/RS256/ES256）验签与 `logout_token` 校验 | 需要完全手写路由逻辑的极简环境 |
| `@band-auth/server` | OIDC 5 路由处理器（含 `?format=json` 无刷新换票与 BFF 滑动续期）、D1/内存会话存储、`hasSessionCookie`、M2M 客户端、Widget Token 签发、Webhook 与短信网关验签 | 所有服务端或框架自定义集成 |
| `@band-auth/astro` | Astro `onRequest` 中间件（透传滑动续期 `Set-Cookie` 与受保护路由直跳）、`[...bandauth]` API Route 与安全初始会话构造 `buildInitialSession` | Astro SSR / Hybrid 应用（示例：`examples/astro-ssr`、`examples/astro-modal`） |
| `@band-auth/web` | 框架无关 Web Component 登录弹窗 `<band-auth-signin-modal>` 与 `mountBandAuthModal`（Shadow DOM、按需加载、SSR 导入安全、View Transitions 生命周期示例） | 非 React 站点（Astro SSR/Hybrid/Static / 任意宿主，示例：`examples/astro-modal`、`examples/astro-modal-static`） |
| `@band-auth/hono` | Hono 会话中间件、路由挂载与同域反向代理 `authProxy()` | Hono / Cloudflare Workers（示例：`examples/hono-worker`） |
| `@band-auth/pages` | Cloudflare Pages Functions 中间件，自动绑定 `env.DB` 构建 `d1SessionStore` | Cloudflare Pages（示例：`examples/pages-functions`） |
| `@band-auth/next` | Next.js Edge Middleware、App Router Handler 与同域反代 `createNextAuthProxy` | Next.js App Router（示例：`examples/next-app`） |

---

## 2. `@band-auth/server` 核心 API

### 2.1 OIDC 5 路由处理器：`createBandAuthHandlers(config)`

自动暴露以下标准路径（可通过 `basePath` 修改前缀，默认 `/api/auth`）：

- `GET /api/auth/start`（兼容 `/api/auth/login`）：生成 PKCE S256、`state` 与 `nonce`（AES-GCM 加密封装存入 `HttpOnly` 临时 Cookie `ba_oidc_pending`），默认 `302` 跳转 `<issuer>/oauth2/authorize`；**携带 `?format=json`（或 `Accept: application/json`）时切换为无刷新 JSON 换票桥模式**；
- `GET /api/auth/callback`：校验 `state`、换票、验签 ID Token、写入 `sessionStore` 并签发含 `exp` 的签名 `HttpOnly` 会话 Cookie（`ba_session`），默认 `302` 回跳经 `sanitizeReturnTo` 清洗的 `returnTo`；**携带 `?format=json` 时返回结构化 JSON 不跳走页面**；
- `POST /api/auth/logout`：删除本地 `sessionStore` 会话与 Cookie，`302` 跳转 `<issuer>/oauth2/end-session`。**默认仅允许 `POST` 并执行 `Sec-Fetch-Site` / `Origin` 同源校验防止登出 CSRF**（仅当显式配置 `allowGetLogout: true` 时兼容 `GET`），同时按 `allowedPostLogoutRedirectUris` 白名单校验 `post_logout_redirect_uri`；开启 `appendLoggedOutParam: true` 时自动附加 `?logged_out=1` 防纯后台自动回跳死循环；
- `POST /api/auth/backchannel`：接收并验签平台发送的 `logout_token` JWT，按 `jti` 幂等去重后调用 `sessionStore.revokeBySid(sid)`（或 `revokeBySub(sub)`）精确吊销对应会话，返回 `200` + `Cache-Control: no-store`；
- `GET /api/auth/session`：读取当前会话状态及 ID Token Claims（支持传入 `validateSession` 钩子；命中滑动续期窗口时自动附带刷新后的 `Set-Cookie` 响应头）。

```ts
import { createBandAuthHandlers, d1SessionStore } from "@band-auth/server";

const auth = createBandAuthHandlers({
  issuer: env.OIDC_ISSUER, // 如 https://auth.example.com
  clientId: env.OIDC_CLIENT_ID,
  clientSecret: env.OIDC_CLIENT_SECRET,
  redirectUri: `${env.APP_ORIGIN}/api/auth/callback`,
  postLogoutRedirectUri: `${env.APP_ORIGIN}/`,
  cookieSecret: env.COOKIE_SECRET, // 至少 32 位高熵密钥（HMAC 签名与 AES-GCM 加密）
  sessionStore: d1SessionStore(env.DB),
  // 退出回跳自动附加 ?logged_out=1，阻断纯管理后台退出后立即反弹跳登录
  appendLoggedOutParam: true,
  // BFF 服务端滑动续期配置（严格遵守禁用 OAuth refresh_token 安全护栏）
  slidingSession: {
    enabled: true,
    idleTtlSec: 7 * 24 * 3600,
    absoluteTtlSec: 30 * 24 * 3600,
    renewThresholdRatio: 0.5,
    minWriteIntervalSec: 60,
  },
  // allowGetLogout: false, // 默认关闭 GET /logout 防 CSRF
  // allowedPostLogoutRedirectUris: [`${env.APP_ORIGIN}/goodbye`],
});
```

> **工程提示 · Cloudflare `Service Binding` 必须保留自定义认证域名 `Host` / URL**：
> 若同账号下的业务 Cloudflare Worker 通过 `Service Binding`（传入自定义 `fetch`，如 `fetch: (input, init) => env.AUTH_SERVICE.fetch(input, init)`）直连 Band Auth Worker，配置 `issuer` 以及传入 `fetch` 的请求 URL **仍必须保留租户自定义认证域名的完整 Origin / `Host`**（例如 `https://auth.example.com/...`），切勿改写为占位主机名或剥离 `Host`。平台网关依赖该域名 `Host` 识别租户并路由至对应的隔离用户池（`createBandAuthHandlers` 与 `createManagementClient` 均适用此规范）。

---

### 2.2 无 `<iframe>` JSON OIDC 换票桥协议（`?format=json`）

为支撑站内弹窗 `<SignInModal />` 与编辑态重验弹窗 `<SessionExpiredModal />` 在**不跳页、不刷新 DOM、零 `<iframe>`** 的前提下建立业务域 `HttpOnly` 会话，`/start` 与 `/callback` 均原生支持 `?format=json`（或请求头 `Accept: application/json`）：

#### 1. `GET` / `POST /api/auth/start?format=json&return_to=/posts/42`
- **行为**：正常生成 PKCE `S256`、`state`、`nonce` 并通过 `Set-Cookie` 种下加密 `HttpOnly` 的 `ba_oidc_pending`，但不返回 `302`；
- **响应（`200 OK`）**：
```json
{
  "ok": true,
  "authorizeUrl": "https://auth.example.com/oauth2/authorize?response_type=code&...",
  "oauthQuery": "response_type=code&client_id=...&state=...&code_challenge=...",
  "state": "..."
}
```

#### 2. 浏览器直连授权端点：`GET authorizeUrl`（`credentials: "include"` + `Accept: application/json`）
- **行为**：前端（或 `@band-auth/react` 的 `completeSilentOidcBridge`）携带 IdP 会话 Cookie 与 `Accept: application/json` 请求上一步返回的 `authorizeUrl`，IdP 校验会话通过后直接返回带 `code` 与 `state` 的回调 JSON：
```json
{
  "url": "https://app.example.com/api/auth/callback?code=...&state=..."
}
```
- **中间态补充**：**仅当**返回 URL 不含 `code` 且不含 `error`（即返回了带 `sig=` 的同意授权 / 选择账号中间态查询串）时，前端才调用 `client.continueOAuthAuthorization(...)`；
- **⚠️ 重要警告**：**Headless 租户切勿将 `/start?format=json` 返回的未签名 `oauthQuery` 直接发送至 `/oauth2/continue`**，否则服务端校验 HMAC 签名失败会报错 `invalid_signature`。

#### 3. `GET /api/auth/callback?code=...&state=...&format=json`
- **行为**：消费并清除 `ba_oidc_pending`，校验 `state`、`exchangeCode`、`verifyIdToken`，写入 `sessionStore` 并通过 `Set-Cookie` 种下业务域 `HttpOnly` 会话 Cookie `ba_session`；
- **成功响应（`200 OK`）**：
```json
{
  "ok": true,
  "authenticated": true,
  "returnTo": "/posts/42",
  "user": {
    "sub": "usr_01...",
    "email": "alice@example.com",
    "name": "Alice"
  }
}
```
- **失败响应（`400` / `401`）**：返回 `{ "ok": false, "error": "invalid_state", "message": "OAuth state 无效或已过期" }`，不执行 `302` 跳转，由前端弹窗就地展示错误或重试引导。

#### 4. `oauth_query`（自定义登录页）vs `authorizeUrl`（BFF JSON 桥接）对照表

| 对比维度 | IdP 重定向到自定义页的已签名 `oauth_query` | 弹窗 BFF `/start?format=json` 的 `authorizeUrl` |
| :--- | :--- | :--- |
| **下发来源** | IdP `/oauth2/authorize` 302 重定向到 `customLoginUrl?oauth_query=...` | 业务 BFF `GET /api/auth/start?format=json` 返回的 JSON 字段 |
| **是否带服务端签名 `sig=`** | **是**（HMAC 防篡改签名） | **否**（`authorizeUrl` 为标准 OIDC 授权 URL；`oauthQuery` 无签名） |
| **下一步调用方式** | `client.continueOAuthAuthorization(oauthQuery)`（调用 `/oauth2/continue`） | 浏览器携带 `credentials: "include"` 与 `Accept: application/json` 请求 `GET authorizeUrl` |
| **适用场景** | Headless 自建登录页（`loginUiMode: "custom"`） | 站内弹窗 `<SignInModal />` / 嵌入式 `<SignIn />` 无刷新换票桥 |

---

### 2.3 BFF 会话滑动续期（`slidingSession`）

Band Auth 协议层禁用 OAuth `refresh_token` 与 `offline_access`，由 BFF 服务端 `ServerSessionStore` 安全承载长会话与无感续期。

| 参数名 | 类型 | 默认值 | 说明 |
| :--- | :--- | :--- | :--- |
| `enabled` | `boolean` | `true` | 是否开启空闲滑动续期 |
| `idleTtlSec` | `number` | 等于 `sessionTtlSec`（7 天） | 单次活跃滑动后的空闲有效期（秒）；高敏管理台建议 `8 * 3600` |
| `absoluteTtlSec` | `number` | `30 * 86400`（30 天） | 绝对生命周期硬上限（秒）；到达 `absoluteExpiresAt` 后严格拒绝续期并要求重新认证 |
| `renewThresholdRatio` | `number` | `0.5` | 剩余寿命低于 `idleTtlSec * renewThresholdRatio`（或不足 5 分钟）时触发续期 |
| `minWriteIntervalSec` | `number` | `60` | 同一 `sid` 两次写入 `sessionStore` 的最小间隔（秒），配合进程内 Single-Flight 合并并发写 |

> **并发写节流保障**：当单页并发发起 10 笔 API 请求同时命中续期窗口时，`@band-auth/server` 按 `sid` 通过进程内 Single-Flight Map 合并并发写操作，确保底层 D1 / Redis 仅执行 **1 次** `store.set`，并在响应头透传最新的 `Set-Cookie: ba_session`。

---

### 2.4 登出防反弹与零 DB 首屏会话预判（`appendLoggedOutParam` & `hasSessionCookie`）

1. **`appendLoggedOutParam?: boolean`**（默认 `false`）：
   - 开启后，`POST /api/auth/logout` 在构造 `post_logout_redirect_uri` 时自动附带 `?logged_out=1`（若原地址已有查询参数则以 `&logged_out=1` 追加）；
   - 适合 `console.example.com` 等纯登录后管理后台，配合前端识别 `?logged_out=1` 暂停自动直跳，避免“点退出 → 回首页 → 立刻又自动跳回登录页”。

2. **`hasSessionCookie(req, cookieName?)` 与 `auth.resolveSession(req)`**：
   - `hasSessionCookie(req, cookieName?)`（及处理器实例方法 `auth.hasSessionCookie(req)`）为纯请求头轻量检查函数（**零加密验签、零 D1/Redis 查询**），判断 `Cookie` 头中是否携带非空会话 Cookie（默认 `ba_session`）；
   - `auth.resolveSession(req)` 返回 `{ session, setCookie }`，适合自定义框架中间件在触发滑动续期时直接把 `setCookie` 透传到响应头；
   - 推荐在首屏配置接口输出 `hasSessionHint: hasSessionCookie(req)`，让 SPA 在 `hasSessionHint === false` 时直接跳过 `/api/me` 探测，实现首屏控制台 `0` 个 `401` 报错：

```ts
import { hasSessionCookie } from "@band-auth/server";

export function getBootstrapConfig(req: Request) {
  return Response.json({
    oidcEnabled: true,
    hasSessionHint: hasSessionCookie(req), // 或传入自定义 cookieName
  });
}
```

---

### 2.5 D1 会话存储：`d1SessionStore` 与建表 SQL

在部署 Cloudflare Workers 或 Pages Functions 前，使用随包附带的 [`sdks/server/sql/session-store.sql`](../sdks/server/sql/session-store.sql) 初始化 `auth_server_sessions`（含 `absoluteExpiresAt` 绝对上限列，向后兼容旧记录）与 `auth_logout_jti` 表：

```bash
npx wrangler d1 execute <DB> --file=node_modules/@band-auth/server/sql/session-store.sql
```

> 接入前可使用随包 CLI 一键核验 OIDC、白标与 CORS 配置：`npx band-auth-selfcheck --issuer https://auth.example.com --client-id cs_live_app_xxx --redirect-uri https://app.example.com/api/auth/callback --origin https://app.example.com`

`memorySessionStore()` 与 `d1SessionStore(db)` 均完整实现 `get` / `set` / `delete` / `revokeBySid` / `revokeBySub` / `isJtiSeen` / `markJtiSeen`。

---

### 2.6 M2M 管理客户端：`createManagementClient`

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

### 2.7 其他服务端助手

- `issueWidgetToken(config, { actorSub, scopes })`：签发 15 分钟短期 Widget JWT（详见 [ADMIN-WIDGETS.md](./ADMIN-WIDGETS.md)）；
- `verifyWebhook(requestOrHeaders, rawBody, secretOrSecrets, options?)`：校验 Standard Webhooks（详见 [WEBHOOKS.md](./WEBHOOKS.md)）；
- `verifySmsGatewayRequest(requestOrHeaders, rawBody, secretOrSecrets, options?)`：校验自定义短信网关请求（详见 [SMS-GATEWAY.md](./SMS-GATEWAY.md)）。

---

## 3. 各框架薄适配器用法速查

> 全部 4 个框架适配器均自动透传 `slidingSession` 续期产生的 `Set-Cookie` 响应头，并支持受保护路由服务端 `302` 直跳（实现 `0ms` 跳过前端转圈）。

### 3.1 Astro（`@band-auth/astro`）

- `src/middleware.ts`：`export const onRequest = createAstroAuthMiddleware(bandAuthConfig);`（写入 `context.locals.authSession`，自动透传滑动续期 `Set-Cookie`，支持配置受保护路径直跳 `/api/auth/start?return_to=...`）
- `src/pages/api/auth/[...bandauth].ts`：`export const { GET, POST, ALL } = createAstroAuthRoutes(bandAuthConfig);`
- 完整示例：[`examples/astro-ssr/`](../examples/astro-ssr/README.md)
- 无 React 弹窗 + Cloudflare D1 完整接入：[`examples/astro-modal/`](../examples/astro-modal/README.md)（`@band-auth/astro` + `@band-auth/web`，JSON 换票桥 `?format=json`，同源 `HttpOnly` 会话 Cookie）
- 纯静态最小示例：[`examples/astro-modal-static/`](../examples/astro-modal-static/README.md)（`output: "static"` + 同源 `/api/auth` 反代 + `<ClientRouter />` View Transitions 真实浏览器验收脚本）
- 渲染模式边界：服务端模块与 `@band-auth/web` 导入不访问 `window`；Hybrid 预渲染页需在中间件按 `context.isPrerendered` 跳过运行时 D1/密钥读取，并通过 `PUBLIC_*` 注入公开配置；纯静态站点不含服务端路由，必须将同源 `/api/auth` 反代到 BFF 或与 BFF 同域部署；使用 `<ClientRouter />` 时需在 `astro:before-swap` 销毁弹窗、`astro:page-load` 重新挂载并做事件委托/路径去重。
- 接入自检：`npx band-auth-selfcheck --issuer https://auth.example.com --origin https://app.example.com --redirect-uri https://app.example.com/api/auth/callback --astro-bff https://app.example.com/api/auth` 会校验 BFF 同源对齐、回调对齐、白标 `hidePlatformBrand`、`signupEnabled`、同源 `/api/auth` 契约（`session` / `start?format=json` / `logout` 仅 POST），并根据 `--origin` 或 `--astro-bff` 推导 CORS 预检；邮件能力只做只读探测，未启用时仅输出 warning，不触发发信，收件闭环需在管理控制台或真实运行态另行验收。

### 3.2 Hono / Workers（`@band-auth/hono`）

- `mountHonoAuthRoutes(app, config, "/api/auth")`：挂载 5 路由（含 `?format=json`）；
- `createHonoAuthMiddleware(config, "authSession")`：注入 `c.get("authSession")` 并自动附带滑动续期 `Set-Cookie`；
- `authProxy({ targetBaseUrl, prefix: "/api/auth", allowedPathPrefixes, cookiePath, rewriteOrigin, extraHeaders })`：跨根域同源反向代理，内置路径穿越阻断、`allowedPathPrefixes` 前缀白名单、伪造转发头剥离及上游 `Set-Cookie` 归一化（剥离 `Domain`、重写 `Path` 默认 `/`、非 HTTPS 降级 `SameSite=None` 为 `Lax`）；
- 完整示例：[`examples/hono-worker/`](../examples/hono-worker/README.md) 与 [`examples/custom-headless-ui/`](../examples/custom-headless-ui/README.md)

### 3.3 Cloudflare Pages Functions（`@band-auth/pages`）

- `functions/_middleware.ts`：`export const onRequest = createPagesAuthMiddleware((env) => ({ ... }))`（自动识别 `env.DB` 构建 `d1SessionStore`、分发 `/api/auth/*`、透传滑动续期 `Set-Cookie` 并注入 `context.data.authSession`）；
- `functions/api/auth/[[bandauth]].ts`：独立路由挂载 `createPagesAuthHandler`；
- 完整示例：[`examples/pages-functions/`](../examples/pages-functions/README.md)

### 3.4 Next.js App Router（`@band-auth/next`）

- `src/middleware.ts`：`createNextMiddleware({ cookieSecret, protectedPaths: ["/dashboard"], loginPath: "/api/auth/start", verifySession })`（同时校验签名、`exp` 有效期，受保护页面路由直接 `302` 直跳，支持 `verifySession(sessionId, req)` 联机核查吊销）
- `src/app/api/auth/[...bandauth]/route.ts`：`export const { GET, POST } = createNextAuthRouteHandler(config)`
- `src/app/api/proxy/[...path]/route.ts`：`export const { GET, POST, PUT, PATCH, DELETE } = createNextAuthProxy({ targetBaseUrl, prefix: "/api/proxy", allowedPathPrefixes, cookiePath, rewriteOrigin, extraHeaders })`
- 完整示例：[`examples/next-app/`](../examples/next-app/README.md)

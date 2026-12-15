# @band-auth/server

面向边缘运行时（Cloudflare Workers / Pages / Node 20+）的零外网依赖服务端认证 SDK。

## 特性

- **5 路由 OIDC 会话处理器**（`createBandAuthHandlers`）：基于 Web 标准 `Request -> Response`，内置 PKCE S256、state/nonce 验签 Cookie、HttpOnly 会话 Cookie、`backchannel`（按 `sid` 精确吊销与 `jti` 防重放）与 `session` 查询。
- **双会话存储**：`memorySessionStore()` 与 `d1SessionStore(db, tableName?)`（附带 `sql/session-store.sql` 建表 SQL）。
- **M2M 管理客户端**（`createManagementClient`）：对接 `/platform/m2m/*` 用户管理、封禁/解封、踢会话、写入站点 Claim、组织管理与只读审计（默认 Basic Auth，可选 `tokenEndpoint` client_credentials 缓存）。
- **Embeddable Widget Token 签发**（`issueWidgetToken`）：调用 `/platform/widgets/token` 获取 15 分钟短期只读/受限管理令牌。
- **Standard Webhooks 与自定义短信网关验签**（`verifyWebhook` / `verifySmsGatewayRequest`）：HMAC-SHA256 恒定时间比对、±5 分钟时间窗、支持双密钥轮换与重放防御。

## 安装与 D1 建表

```bash
pnpm add @band-auth/server
```

若使用 Cloudflare D1 持久化会话与 Back-Channel Logout `jti` 防重放，需先执行随包提供的建表 SQL：

```bash
npx wrangler d1 execute <DB> --file=node_modules/@band-auth/server/sql/session-store.sql
```

## 快速开始

```ts
import { createBandAuthHandlers, d1SessionStore } from "@band-auth/server";

const auth = createBandAuthHandlers({
  issuer: env.OIDC_ISSUER, // 如 https://auth.example.com
  clientId: env.OIDC_CLIENT_ID,
  clientSecret: env.OIDC_CLIENT_SECRET,
  redirectUri: "https://app.example.com/api/auth/callback",
  postLogoutRedirectUri: "https://app.example.com/",
  cookieSecret: env.COOKIE_SECRET,
  sessionStore: d1SessionStore(env.DB),
  appendLoggedOutParam: true,
  slidingSession: {
    enabled: true,
    idleTtlSec: 7 * 24 * 3600,
    absoluteTtlSec: 30 * 24 * 3600,
    renewThresholdRatio: 0.5,
    minWriteIntervalSec: 60,
  },
});

export default {
  fetch: (req: Request) => auth.handler(req),
};
```

## 核心配置与协议能力

- **`slidingSession`（BFF 服务端滑动续期）**：平台协议层禁用 OAuth `refresh_token`，由服务端会话存储安全承接无感续期。支持配置 `enabled`、`idleTtlSec`（默认同 `sessionTtlSec`）、`absoluteTtlSec`（默认 30 天硬上限）、`renewThresholdRatio`（默认 `0.5`）及 `minWriteIntervalSec`（默认 `60` 秒，配合进程内 Single-Flight 合并并发写）。
- **`appendLoggedOutParam`（登出防反弹）**：开启 `appendLoggedOutParam: true` 后，`POST /api/auth/logout` 会在 `post_logout_redirect_uri` 自动附带 `?logged_out=1`（已有参数时追加 `&logged_out=1`），防止纯登录后后台在退出回跳首页时立即自动跳回登录。
- **`?format=json` 无刷新换票桥**：`/api/auth/start` 与 `/api/auth/callback` 均支持 `?format=json`（或请求头 `Accept: application/json`），不触发 `302` 整页跳转而返回 `{ ok, authorizeUrl, state }` / `{ ok, authenticated, returnTo, user }`，供站内 `<SignInModal />` 与 `<SessionExpiredModal />` 在零 `<iframe>` 下完成业务域 `HttpOnly` 会话建立。

## 接入前自检（CLI）

包内附带只读自检工具 `band-auth-selfcheck`，可在联调前校验平台 OIDC Discovery、JWKS、白标配置、授权跳转及 CORS 预检：

```bash
npx band-auth-selfcheck --issuer https://auth.example.com --client-id cs_live_app_xxx --redirect-uri https://app.example.com/api/auth/callback --origin https://app.example.com
# 额外探测 Astro / Server SDK 挂载的同源 BFF 路由（session / start?format=json / logout）
npx band-auth-selfcheck --issuer https://auth.example.com --astro-bff https://app.example.com/api/auth
```

本地开发若 IdP 位于回环 HTTP 地址（`localhost` / `127.0.0.1` / `[::1]`），仅可在服务端配置显式传 `allowInsecureIssuer: true`；默认强制 HTTPS，且非回环 HTTP issuer 始终被拒绝。

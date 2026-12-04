# @band-auth/server

面向边缘运行时（Cloudflare Workers / Pages / Node 20+）的零外网依赖服务端认证 SDK。

## 特性

- **5 路由 OIDC 会话处理器**（`createBandAuthHandlers`）：基于 Web 标准 `Request -> Response`，内置 PKCE S256、state/nonce 验签 Cookie、HttpOnly 会话 Cookie、`backchannel`（按 `sid` 精确吊销与 `jti` 防重放）与 `session` 查询。
- **双会话存储**：`memorySessionStore()` 与 `d1SessionStore(db, tableName?)`（附带 `sql/session-store.sql` 建表 SQL）。
- **M2M 管理客户端**（`createManagementClient`）：对接 `/platform/m2m/*` 用户管理、封禁/解封、踢会话、写入站点 Claim、组织管理与只读审计（默认 Basic Auth，可选 `tokenEndpoint` client_credentials 缓存）。
- **Embeddable Widget Token 签发**（`issueWidgetToken`）：调用 `/platform/widgets/token` 获取 15 分钟短期只读/受限管理令牌。
- **Standard Webhooks 与自定义短信网关验签**（`verifyWebhook` / `verifySmsGatewayRequest`）：HMAC-SHA256 恒定时间比对、±5 分钟时间窗、支持双密钥轮换与重放防御。

## 快速开始

```ts
import { createBandAuthHandlers, d1SessionStore } from "@band-auth/server";

const auth = createBandAuthHandlers({
  issuer: "https://auth.example.com",
  clientId: env.OIDC_CLIENT_ID,
  clientSecret: env.OIDC_CLIENT_SECRET,
  redirectUri: "https://app.example.com/api/auth/callback",
  cookieSecret: env.COOKIE_SECRET,
  sessionStore: d1SessionStore(env.DB),
});

export default {
  fetch: (req: Request) => auth.handler(req),
};
```

# 示例 ②：Vite + React 组件嵌入接入（`@band-auth/react` + `@band-auth/react/admin`）

本示例演示 **档位 ②（Embedded Components）** 双模式嵌入接入：

- **样式隔离**：入口 `src/main.tsx` 引入 `@band-auth/react/styles.css`（`.band-auth` 容器 + `--idp-*` 主题变量，避免污染宿主站点样式）；
- **C 端嵌入式页面（`transport.kind = "session"`）**：外层 `<BandAuthProvider>` 配置 `{ kind: "session", baseUrl, clientId }`，挂载 `<SignIn />`、`<SignUp />`、`<UserButton />` 与完整 `<AccountView />`；
- **B 端嵌入治理微件（`transport.kind = "widget"`）**：同一应用内切换到管理员页签时，通过 `getToken` 从业务 BFF（`POST /api/band-auth/widget-token`）申请 15 分钟短期 Widget Token，挂载 `@band-auth/react/admin` 的 `<UsersManagement />`（401 `widget_token_expired` 自动续期重试 1 次）。

## 前置条件

1. 在平台控制台将该应用的 `loginUiMode` 设为 `embedded`（或 `hosted`）；
2. 若前端 Origin（如 `https://app.example.com`）与认证域名（`https://auth.example.com`）不同源，需将 `https://app.example.com` 写入应用的 `allowedCorsOrigins`，并确保双方同属一个可信根域（`example.com`），以便浏览器在 `credentials: "include"` 下携带签名会话 Cookie；
3. 若处于跨根域部署，请搭配服务端同域反向代理 `/api/auth/*`（参见 `examples/hono-worker` 或 `examples/custom-headless-ui`），并将 `VITE_IDP_BASE_URL` 设为 `/api/auth`；
4. 若启用示例中的 B 端 `<UsersManagement />` 页签，请在业务服务端实现 `POST /api/band-auth/widget-token`（调用 `@band-auth/server` 的 `issueWidgetToken()`）。

## 环境变量

```env
VITE_IDP_BASE_URL=https://auth.example.com
VITE_IDP_CLIENT_ID=cs_live_app_xxx
VITE_WIDGET_TOKEN_ENDPOINT=/api/band-auth/widget-token
```

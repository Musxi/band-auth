# 示例 ③：完全自建 Headless UI + 同域反向代理（`@idp/js`）

本示例演示 **档位 ③（Custom Headless UI）** 接入模式：

- 当应用配置了 `loginUiMode = "custom"` 及 `customLoginUrl`（如 `https://app.example.com/auth/login`）时，未登录访问 `/oauth2/authorize` 会携带签名 `oauth_query` 302 跳转至租户自建登录页；
- 自建页面使用 `@idp/js`（`createIdpClient`）拉取品牌与登录方式、完成邮箱密码登录与可选 2FA TOTP 验证，随后调用 `client.continueOAuthAuthorization(oauthQuery)` 拿回授权回调 `url` 完成 OIDC 登录闭环；
- 若应用与认证服务跨根域部署，可部署同仓提供的 Hono 同域反向代理 `src/auth-proxy.ts`，将认证请求挂载到同源 `/api/auth/*`。

## 包含文件

- `src/custom-login-page.tsx`：完全自建的登录表单与 `oauth_query` / `/oauth2/continue` 闭环实现；
- `src/auth-proxy.ts`：Hono 同域反向代理 `/api/auth/*`（透传安全头并安全重写 `Set-Cookie`）。

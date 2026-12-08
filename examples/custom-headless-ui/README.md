# 示例：完全自建 Headless UI + 同域反向代理（`@band-auth/js` + `@band-auth/hono`）

本示例演示 **形态 D（Custom Headless UI）** 接入模式：

- 当应用配置了 `loginUiMode = "custom"` 及 `customLoginUrl`（如 `https://app.example.com/auth/login`）时，未登录访问 `/oauth2/authorize` 会携带**已签名** `oauth_query`（含 `sig=`）302 跳转至租户自建登录页；
- 自建页面使用 `@band-auth/js`（`createIdpClient`）拉取品牌与登录方式、完成邮箱密码登录与可选 2FA TOTP 验证，随后调用 `client.continueOAuthAuthorization(oauthQuery)` 拿回授权回调 `url` 完成 OIDC 登录闭环；
- **⚠️ 重要区分**：若你改用 BFF `/api/auth/start?format=json` 做无刷新弹窗/桥接，切勿把 `/start?format=json` 返回的未签名 `oauthQuery` 直接发往 `/oauth2/continue`（会报错 `invalid_signature`），而应携带 `credentials: "include"` 与 `Accept: application/json` 请求 `GET authorizeUrl` 直接拿回带 `code` 的回调地址；
- 若应用与认证服务跨根域部署，可部署 `src/auth-proxy.ts`（直接复用 `@band-auth/hono` 的 `authProxy()`），将认证请求挂载到同源 `/api/auth/*`。

## 包含文件

- `src/custom-login-page.tsx`：完全自建的登录表单与已签名 `oauth_query` / `/oauth2/continue` 闭环实现（含与 BFF JSON 桥接的区别说明）；
- `src/auth-proxy.ts`：基于 `@band-auth/hono` `authProxy()` 的同域反向代理 `/api/auth/*`（透传安全头并规范化 `Set-Cookie`）。

## 接入前自检（含 CORS OPTIONS 预检）

```bash
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_app_xxx \
  --redirect-uri https://app.example.com/api/auth/callback \
  --origin https://app.example.com
```

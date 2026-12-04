# 示例 ②：Vite + React 组件嵌入接入（`@idp/react`）

本示例演示 **档位 ②（Embedded Components）** 接入模式：

- 业务站点保留自有页面结构、导航栏与路由；
- 直接引入 `@idp/react` 提供的 `<IdpAuthProvider>`、`<SignIn />`、`<SignUp />`、`<UserButton />` 与 `<UserProfile />`，自动消费所属用户池的三层白标配置与生效登录方式。

## 前置条件

1. 在平台控制台将该应用的 `loginUiMode` 设为 `embedded`（或 `hosted`）；
2. 若前端 Origin（如 `https://app.example.com`）与认证域名（`https://auth.example.com`）不同源，需将 `https://app.example.com` 写入应用的 `allowedCorsOrigins`，并确保双方同属一个可信根域（`example.com`），以便浏览器在 `credentials: "include"` 下携带签名会话 Cookie；
3. 若处于跨根域部署，请搭配档位 ③ 示例中的同域反向代理 `/api/auth/*`，并将 `VITE_IDP_BASE_URL` 设为 `/api/auth`。

## 环境变量

```env
VITE_IDP_BASE_URL=https://auth.example.com
VITE_IDP_CLIENT_ID=cs_live_app_xxx
```

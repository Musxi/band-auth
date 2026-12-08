# 示例 ①：托管登录页 + 标准 OIDC 接入（`@band-auth/oidc-client`）

本示例演示 **档位 ①（Hosted UI）** 接入模式：

- 终端用户登录、注册、找回密码、2FA、Passkey、同意授权页全部由 Band Auth 平台或自定义认证域名托管；
- 接入站点无需自建任何登录表单或样式，仅需在服务端实现 4 个 OIDC 路由即可完成登录闭环；
- 默认支持自定义域名（`https://auth.example.com`）或平台兜底路径（`https://auth.api.band/t/{tenant}/`）。

## 环境变量

| 变量 | 示例值 | 说明 |
|---|---|---|
| `OIDC_ISSUER` | `https://auth.example.com` 或 `https://auth.api.band/t/demo/` | 所属用户池 Issuer |
| `OIDC_CLIENT_ID` | `cs_live_app_xxx` | 在平台注册应用后获取的 Client ID |
| `OIDC_CLIENT_SECRET` | `...` | 仅存服务端环境变量，绝不进前端或仓库 |
| `APP_ORIGIN` | `https://app.example.com` | 当前应用规范主机 Origin |

## 路由清单

- `GET /api/auth/oidc/start`：生成 PKCE（S256）、`state`、`nonce` 并 302 跳转至 `<issuer>/oauth2/authorize`；
- `GET /api/auth/oidc/callback`：校验 `state`，用 `code` + `code_verifier` 换票，验签并校验 ID Token claims，以 `claims.sub` 建立本地会话；
- `POST /api/auth/oidc/logout`：校验同源（检查 `Sec-Fetch-Site` 与 `Origin`，拒绝 `GET` 与跨站 CSRF 触发），支持从表单、JSON 或查询参数读取 `id_token_hint`，清除本地会话并 302 跳转 `<issuer>/oauth2/end-session`；
- `POST /api/auth/oidc/backchannel`：校验 `logout_token`（`typ=logout+jwt`、事件 URI、防重放 `jti`），按 `sid` 或 `sub` 吊销本地会话。

## 接入前自检

```bash
npx band-auth-selfcheck --issuer https://auth.example.com
# 源码仓内亦可运行：node ../../scripts/tenant-selfcheck.mjs --issuer https://auth.example.com
```

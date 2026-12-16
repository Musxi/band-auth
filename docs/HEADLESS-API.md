# Headless 认证 API 与三档接入指南

面向需要高度定制品牌体验、嵌入式登录组件或完全自建认证界面的接入方工程师。本文档对比 Band Auth 的三档接入形态，并详述无头 Experience API、Account API、Cookie/CORS 策略、同域反向代理以及自建登录页接通 OIDC 授权闭环的完整方式。

---

## 一、三档登录界面模式对比

Band Auth 支持应用粒度配置 `loginUiMode`（`"hosted" | "embedded" | "custom"`），满足从零前端成本到全定制 UI 的平滑演进：

| 档位 | 模式标识 | 形态与工具 | 适用场景 | 核心权衡 |
|---|---|---|---|---|
| **档位 ①：托管页 + OIDC** | `hosted`（默认） | 平台白标门户 + `@band-auth/oidc-client` | 绝大多数网站、需要开箱即用全部登录方式（含 2FA/Passkey/社交/微信） | 零 UI 开发成本；需 302 跳转至认证域名（`auth.example.com` 或 `/t/{tenant}/`） |
| **档位 ②：组件嵌入** | `embedded` | `@band-auth/react`（`<BandAuthProvider>`、`<AuthView />`、`<AccountView />`、`<OrganizationView />`、`<DeviceApproval />`）及 `@band-auth/react/admin` | React / Vite / Next.js 应用希望在自有页面直接渲染登录、账户中心、组织或 B 端管理微件 | 保留自有页面壳与路由；需与认证入口同根域（或反向代理）并配置 `allowedCorsOrigins` |
| **档位 ③：完全自建 Headless UI** | `custom` | `@band-auth/js`（`createIdpClient`）或直调 Experience/Account HTTP API | 对视觉规范、交互动效或已有设计系统有极致定制要求的产品 | 完全掌控 DOM 与交互；必须严格对接错误码、2FA Challenge、Turnstile 与 OIDC `oauth_query` 闭环 |

> 注意：无论采用哪种界面档位，**核心协议与服务端安全边界不变**——应用仍应为 OIDC Confidential Client（授权码 + PKCE S256），平台依然强制校验用户池隔离（`poolId === poolContext.poolId`）。

---

## 二、入口地址与前缀规则

所有 Experience API 与 Account API 均挂载在所属用户池的 Issuer 基地址（`baseUrl`）下：

- **自定义域名模式**：`https://auth.example.com`（直接拼接路径，如 `https://auth.example.com/sign-in/email`）
- **平台兜底路径模式**：`https://auth.api.band/t/{tenantSlug}` 或 `https://auth.api.band/t/{tenantSlug}/{poolSlug}`（需保留路径前缀，如 `https://auth.api.band/t/demo/sign-in/email`）

**安全约束**：
- **严禁**尝试通过 `x-idp-tenant` 等自定义请求头或请求体参数切换租户；平台仅从请求 Host 或 `/t/{tenantSlug}[/{poolSlug}]` 前缀解析 `PoolContext`。
- 若接入方应用在浏览器直连不同源的认证域名，必须向 `X-Idp-Client-Id`（或查询参数 `?client_id=...`）按需传参以读取应用级品牌，并确保应用的 `allowedCorsOrigins` 包含当前浏览器 Origin。

---

## 三、Experience API 核心端点（登录 / 注册 / 会话 / 2FA）

以下路径均以 `<baseUrl>` 为前缀，浏览器直连时须携带 `credentials: "include"`。

### 1. 公开引导与配置

| 用途 | 方法与路径 | 说明 |
|---|---|---|
| 读取白标品牌与 UI 模式 | `GET /api/platform/branding`（或 `GET /platform/branding`） | 支持 `?client_id=...`；返回 `BrandingResponseDto`（含 `brandName`、`logoUrl`、`primaryColor`、`borderRadius`、`darkMode`、ThemeSpec v1 `theme`、`copy`、`legalLinks`、`signupEnabled`、`loginUiMode`、`customLoginUrl`、`customAccountUrl`、`accountUiMode`、`siteUrl`、`ui`、`client`）。站点级 `ui` 配置仅在携带能匹配站点的 `client_id` 时解析；`customCss` 已下线 |
| 读取生效登录方式 | `GET /platform/login-methods` | 支持 `?client_id=...`；返回三层策略合并后的可用登录方式（`effectiveMethods`）、社交 Provider 列表、微信、Turnstile 与匿名开关 |

### 2. 登录、注册与找回密码

| 用途 | 方法与路径 | 核心请求体字段 |
|---|---|---|
| 邮箱密码登录 | `POST /sign-in/email` | `{ email, password }`（开启 Turnstile 时附带头 `X-Captcha-Response`） |
| 用户名密码登录 | `POST /sign-in/username` | `{ username, password }` |
| 邮箱密码注册 | `POST /sign-up/email` | `{ email, password, name, clientId? }`（仅当当前池 `signupEnabled: true` 放行） |
| 发送邮箱验证 OTP / 验证码登录 | `POST /email-otp/send-verification-otp`<br>`POST /sign-in/email-otp` | `{ email, type: "sign-in" }` / `{ email, otp }` |
| 发送免密魔法链接 | `POST /sign-in/magic-link` | `{ email, callbackURL }` |
| 发起社交登录 / 微信扫码 | `POST /sign-in/social` | `{ provider, callbackURL }` |
| Passkey 登录 | `GET /passkey/generate-authenticate-options`<br>`POST /passkey/verify-authentication` | 仅 `custom_domain`（非兜底路径）且池开启 Passkey 时可用；rpID 为认证域名，业务站自有域名内嵌时不可用，建议用 `capabilities={{ passkey: false }}` 隐藏入口 |
| 2FA 验证（TOTP / 备份码） | `POST /two-factor/verify-totp`<br>`POST /two-factor/verify-backup-code` | `{ code }`（当登录响应返回 `twoFactorRedirect: true` 时调用） |
| 申请重置密码 / 提交重置 | `POST /request-password-reset`<br>`POST /reset-password` | `{ email, redirectTo }` / `{ newPassword, token }` |
| 重发验证邮件 / 校验邮箱 | `POST /send-verification-email`<br>`GET /verify-email?token=...` | `{ email, callbackURL }` |
| 读取当前会话 / 登出 | `GET /get-session`<br>`POST /sign-out` | 读取登录态或注销当前池会话 |

### 3. OIDC 授权继续（自建登录页闭环）

| 用途 | 方法与路径 | 说明 |
|---|---|---|
| 继续 OIDC 授权流程 | `POST /oauth2/continue` | 当用户在自定义登录页完成登录后，携带 `{ selected: true, oauth_query }` 提交；服务端校验会话并返回带 `code` & `state` 的重定向 `url` |

---

## 四、Account API 核心端点（账号自助管理）

已登录用户可通过以下端点管理自身账号安全与授权（`credentials: "include"`）：

| 用途 | 方法与路径 | 说明 |
|---|---|---|
| 读取账号完整档案 | `GET /platform/account/profile` | 返回用户基础信息、已绑定登录方式、活跃设备会话、已授权站点、2FA 状态与注销冷静期状态 |
| 更新基础资料 | `PATCH /platform/account/profile` | `{ name }` |
| 修改密码 | `POST /platform/account/change-password` | `{ currentPassword, newPassword }` |
| 请求/确认更改邮箱 | `POST /platform/account/email/request-change`<br>`POST /platform/account/email/confirm-change`<br>`POST /platform/account/email/confirm-merge` | `{ newEmail }` / `{ token }` / `{ token, confirmMerge }` |
| 绑定 / 解绑登录方式 | `POST /link-social`<br>`POST /platform/account/methods/unlink` | 防止解绑最后一种可用登录方式（`last_login_method_cannot_unlink`） |
| 管理设备会话 | `GET /list-sessions`<br>`POST /revoke-session`<br>`POST /platform/account/sessions/:sessionId/revoke`<br>`POST /revoke-other-sessions` | 列出并撤销指定或其它全部会话（`/revoke-session` 接受 `{ token }`） |
| 绑定手机号 | `POST /phone-number/send-otp`<br>`POST /phone-number/verify` | 仅用户池开启 `phoneNumber` 能力时使用；发送与校验短信验证码 |
| 管理 Passkey | `GET /passkey/list-user-passkeys`<br>`GET /passkey/generate-register-options`<br>`POST /passkey/verify-registration`<br>`POST /passkey/delete-passkey` | 仅自定义域名模式启用；内嵌组件可用 `<AccountView hiddenCards={["passkeys"]} />` 隐藏不可用卡片 |
| 2FA（TOTP）管理 | `POST /platform/account/2fa/setup`<br>`POST /platform/account/2fa/verify`<br>`POST /platform/account/2fa/disable`<br>`POST /two-factor/disable`<br>`POST /two-factor/generate-backup-codes` | 初始化秘钥与备份码、激活、关闭 2FA 与生成恢复码 |
| 管理个人 API Key | `GET /api-key/list`<br>`POST /api-key/create`<br>`POST /api-key/update`<br>`POST /api-key/delete` | 仅用户池开启 `apiKey` 能力且未隐藏 `apiKeys` 卡片时由账户中心调用 |
| 撤销站点授权 | `POST /platform/account/grants/:siteId/revoke` | 撤销对特定站点的授权 |
| 账号注销冷静期 | `POST /platform/account/deletion/request`<br>`POST /platform/account/deletion/cancel` | 发起注销申请（默认 7 天冷静期）与冷静期内撤销 |

### 扩展能力与治理端点（Organization / API Key / Device / M2M / Widget / Webhook）

- **多租户组织与设备码**：由 `@band-auth/js` 对应方法直接封装 `/organization/*`、`/api-key/*` 与 `/device/*`；详情参见 [USER-MANAGEMENT-UI-GUIDE.md](./USER-MANAGEMENT-UI-GUIDE.md)；
- **M2M 与 Widget 隔离 API**：`/platform/m2m/*`（Basic Auth + `m2mScopes`）、`POST /platform/widgets/token` 与 `/platform/widgets/api/*`（15 分钟 Widget JWT）；详情参见 [ADMIN-WIDGETS.md](./ADMIN-WIDGETS.md) 与 [SERVER-SDK.md](./SERVER-SDK.md)；
- **Webhook 与短信网关**：Standard Webhooks 事件订阅与用户池自定义短信网关详情见 [WEBHOOKS.md](./WEBHOOKS.md) 与 [SMS-GATEWAY.md](./SMS-GATEWAY.md)。

---

## 五、浏览器跨域（CORS）、同根域 Cookie 与同域反向代理方案

### 方案 A：直连认证域（推荐用于自定义域名 `auth.example.com` + `app.example.com`）

1. 在平台应用配置中将前端 Origin（如 `https://app.example.com`）写入 `allowedCorsOrigins`；
2. 认证域名 `https://auth.example.com` 与业务站点 `https://app.example.com` 同属一个注册根域（`example.com`），属于**同站（Same-Site）**请求，浏览器在 `credentials: "include"` 下会自动携带签名会话 Cookie，不受第三方 Cookie 拦截影响；
3. 平台网关（`apps/idp/src/cors.ts`）对命中 `allowedCorsOrigins` 的预检（`OPTIONS`）和请求精确回显：
   - `Access-Control-Allow-Origin: https://app.example.com`（绝不使用通配符 `*`）
   - `Access-Control-Allow-Credentials: true`
   - `Access-Control-Allow-Headers: Accept, Content-Type, Authorization, X-Requested-With, X-Idp-Client-Id, X-Step-Up-Code, X-Turnstile-Token, X-Captcha-Response`
   - `Vary: Origin`

### 方案 B：同域反向代理 `/api/auth/*`（推荐用于跨根域或兜底路径无感知接入）

若你的应用域名（如 `https://myapp.example.org`）与认证域名不在同一根域下，现代浏览器（Safari ITP / Chrome 隐私沙盒）会阻止跨站 `Set-Cookie`。此时推荐在应用自己的后端（如 Hono / Cloudflare Workers / Next.js）挂载一层同域反向代理 `/api/auth/*`：

1. 浏览器将所有 Experience/Account 请求发往同源 `https://myapp.example.org/api/auth/*`（完全同源，无 CORS 与第三方 Cookie 问题）；
2. 服务端代理去除 `/api/auth` 前缀后，转发至所属用户池的真实认证基地址（如 `https://auth.api.band/t/demo` 或 `https://auth.example.com`）；
3. 代理在透传请求头与响应头时注意：
   - 重写上游返回的 `Set-Cookie`：按需剥离或替换 `Domain` 属性为应用自身主机，确保 `Path=/`（或 `/api/auth`），保留 `HttpOnly; SameSite=Lax; Secure`；
   - **严禁**信任或转发客户端伪造的 `x-idp-tenant` 头；
   - 使用 SSRF 安全白名单，仅转发至固定的受信任认证地址。

完整 Hono 反向代理实现可参考 [examples/custom-headless-ui/](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/examples/custom-headless-ui/)。

---

## 六、自建登录页（`loginUiMode = "custom"`）接通 OIDC 授权闭环

当应用在平台配置了 `loginUiMode = "custom"` 及合法的 `customLoginUrl`（例如 `https://app.example.com/auth/login`）时，完整 OIDC 授权码链路如下：

1. 应用服务端发起标准 OIDC 登录，302 跳转至 `<issuer>/oauth2/authorize?response_type=code&client_id=...&redirect_uri=...&code_challenge=...`；
2. 平台校验 `client_id` 属于当前用户池且当前用户未登录，识别到该应用配置了 `loginUiMode = "custom"` 与合法的 `customLoginUrl`，遂 302 重定向到：
   `https://app.example.com/auth/login?oauth_query=<signed_or_encoded_query>`（保留签名参数及 `client_id` 等上下文）；
3. 用户在租户自建页面完成密码 / OTP / 2FA 验证（通过 `@band-auth/js` 调用 `signInWithEmail` 等，并按需处理 `twoFactorRedirect`）；
4. 登录态建立后，自建页面从当前 URL 提取 `oauth_query`，调用 `continueOAuthAuthorization(oauthQuery)`（即 `POST <baseUrl>/oauth2/continue`，请求体 `{ selected: true, oauth_query }`）；
5. 平台验证会话后返回 `{ redirect: true, url: "https://app.example.com/api/auth/oidc/callback?code=...&state=..." }`；
6. 浏览器跳转至该 `url`，由应用服务端完成 PKCE `exchangeCode` 与 `verifyIdToken`，建立业务本地会话。

```
浏览器                  租户自建登录页(@band-auth/js)    Band Auth (所属用户池)
  |  1. /api/auth/oidc/start  ----------------------------------------> /oauth2/authorize (未登录)
  |  2. 302 customLoginUrl?oauth_query=...  <---------------------------|
  |  3. 提交邮箱密码/OTP/2FA  -------------> POST /sign-in/email ------> 校验并种下池会话 Cookie
  |  4. 携带 oauth_query 续接授权 ---------> POST /oauth2/continue ----> 签发 authorization code
  |  5. 302 /api/auth/oidc/callback?code=...&state=...  <---------------|
  |  6. 应用服务端用 code + code_verifier 换票并验签 ID Token
```

---

## 七、配套示例工程与扩展文档

- [`examples/hosted-oidc/`](../examples/hosted-oidc/README.md)：档位 ① 托管登录页 + `@band-auth/oidc-client`
- [`examples/react-embedded/`](../examples/react-embedded/README.md)：档位 ② Vite + React 同页嵌入 C 端 `<AccountView />`（`session`）与 B 端 `<UsersManagement />`（`widget`）
- [`examples/custom-headless-ui/`](../examples/custom-headless-ui/README.md)：档位 ③ `@band-auth/js` 完全自建登录页与 `@band-auth/hono` `authProxy()` 同域反向代理
- [`examples/astro-ssr/`](../examples/astro-ssr/README.md)：Astro SSR + `@band-auth/astro` + Webhook 验签
- [`examples/hono-worker/`](../examples/hono-worker/README.md)：Cloudflare Workers / Hono + `@band-auth/hono` + Widget Token BFF
- [`examples/pages-functions/`](../examples/pages-functions/README.md)：Cloudflare Pages Functions + `@band-auth/pages` + `d1SessionStore`
- [`examples/next-app/`](../examples/next-app/README.md)：Next.js App Router + `@band-auth/next` + 同域反代

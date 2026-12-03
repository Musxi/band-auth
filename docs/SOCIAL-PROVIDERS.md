# 社交登录与微信开放平台接入配置指南（TC-P4-22）

> 关联规范：[PRODUCT-OVERVIEW.md](./PRODUCT-OVERVIEW.md)、FR-B38 / FR-B39 / FR-B40 / FR-B60

## 一、运行规则与安全基线

1. **按凭据条件加载**：每个社交 provider 必须同时配置 `CLIENT_ID` 与 `CLIENT_SECRET` 才会生效。未配置凭据的 provider：
   - `GET /platform/login-methods` 返回 `configured: false, enabled: false`；
   - 登录页 `/login` 不渲染该登录按钮；
   - 直接调用 `POST /sign-in/social` 或 `/callback/:id` 将被服务端三层策略钩子拦截并返回 `403 LOGIN_METHOD_DISABLED`（记入 `cidAuditLog`）。
2. **禁止同邮箱隐式自动合并（FR-B37a / FR-B62）**：Better Auth 启用 `disableImplicitLinking: true`。当外部身份返回已存在的邮箱且尚未绑定当前账号时，平台拒绝静默合并，重定向至 `/login?error=account_not_linked` 并引导用户先用原身份登录后显式认领。
3. **微信 `unionid` 强约束（FR-B39 / FR-B40）**：
   - 默认（`wechatAllowOpenidFallback = false`）：微信登录回调缺少 `unionid` 时一律拒绝登录（`403 WECHAT_UNIONID_MISSING`）并写安全告警审计；
   - 降级模式：仅允许 `super_admin` 通过 2FA step-up 在后台「平台策略与通道」显式开启，每次降级使用均写入 `cidAuditLog`；
   - 微信无真实邮箱时生成 `@wechat.no-reply.idp.internal` 合成邮箱，严格受 P3 合成邮箱隔离保护。

---

## 二、9 大官方社交 Provider 配置表

假设平台对外 IdP 域名为 `https://auth.example.com`（自建/预发请替换为实际 `BETTER_AUTH_URL`）：

| Provider | Strategy Key (`LoginMethod`) | 回调地址（Callback URL） | 环境变量（Secrets） | 建议 OAuth Scope |
|---|---|---|---|---|
| **Google** | `social_google` | `https://auth.example.com/callback/google` | `OAUTH_GOOGLE_CLIENT_ID`<br>`OAUTH_GOOGLE_CLIENT_SECRET` | `openid email profile` |
| **GitHub** | `social_github` | `https://auth.example.com/callback/github` | `OAUTH_GITHUB_CLIENT_ID`<br>`OAUTH_GITHUB_CLIENT_SECRET` | `read:user user:email` |
| **Microsoft** | `social_microsoft` | `https://auth.example.com/callback/microsoft` | `OAUTH_MICROSOFT_CLIENT_ID`<br>`OAUTH_MICROSOFT_CLIENT_SECRET` | `openid profile email User.Read` |
| **Discord** | `social_discord` | `https://auth.example.com/callback/discord` | `OAUTH_DISCORD_CLIENT_ID`<br>`OAUTH_DISCORD_CLIENT_SECRET` | `identify email` |
| **Facebook** | `social_facebook` | `https://auth.example.com/callback/facebook` | `OAUTH_FACEBOOK_CLIENT_ID`<br>`OAUTH_FACEBOOK_CLIENT_SECRET` | `email public_profile` |
| **Twitch** | `social_twitch` | `https://auth.example.com/callback/twitch` | `OAUTH_TWITCH_CLIENT_ID`<br>`OAUTH_TWITCH_CLIENT_SECRET` | `user:read:email` |
| **X (Twitter)** | `social_twitter` | `https://auth.example.com/callback/twitter` | `OAUTH_TWITTER_CLIENT_ID`<br>`OAUTH_TWITTER_CLIENT_SECRET` | `users.read tweet.read offline.access`（仅外部 IdP token，不进平台 OIDC） |
| **PayPal** | `social_paypal` | `https://auth.example.com/callback/paypal` | `OAUTH_PAYPAL_CLIENT_ID`<br>`OAUTH_PAYPAL_CLIENT_SECRET` | `openid profile email` |
| **Vercel** | `social_vercel` | `https://auth.example.com/callback/vercel` | `OAUTH_VERCEL_CLIENT_ID`<br>`OAUTH_VERCEL_CLIENT_SECRET` | `openid email profile` |

> **Google One Tap**：启用能力开关 `oneTap=true` 并配置 `OAUTH_GOOGLE_CLIENT_ID` 即可在登录页启用前端一键弹窗回调（`POST /one-tap/callback`）。
> **OAuth Proxy**：预览/分支环境回调代理启用 `oAuthProxy=true`，生产地址由 `BETTER_AUTH_URL` 自动锚定。

---

## 三、微信开放平台（网站扫码登录）

| 项目 | 说明 |
|---|---|
| 实现方式 | `@better-auth/core` / `better-auth/plugins` 官方 `genericOAuth` 注册 `providerId: "wechat"` |
| 回调地址 | `https://auth.example.com/callback/wechat`（在微信开放平台授权回调域填写 `auth.example.com`） |
| 所需权限 Scope | `snsapi_login`（网站应用扫码登录，必须绑定同一开放平台主体以获取 `unionid`） |
| 环境变量 | `WECHAT_APP_ID`、`WECHAT_APP_SECRET`（容器 Mock：`ENVIRONMENT=dev` + `WECHAT_MOCK_BASE_URL`） |
| 能力开关 | `PLATFORM_CAPABILITIES='{"wechatQr":true}'` |

---

## 四、常见错误码与排障映射

| 错误码 / URL 参数 | 触发原因 | 处理建议 |
|---|---|---|
| `LOGIN_METHOD_DISABLED` (403) | 站点/租户/平台策略关闭该方式，或平台未配置对应 `CLIENT_ID/SECRET` | 检查 Cloudflare Secrets 与后台三层策略交集 |
| `WECHAT_UNIONID_MISSING` (403) | 微信开放平台返回体不含 `unionid` 且平台降级模式关闭 | 将微信网站应用绑定至微信开放平台主体，或由 `super_admin` 临时评估开启降级开关 |
| `?error=account_not_linked` | 外部账号邮箱与平台现有账号邮箱相同，但尚未关联（已阻止隐式自动合并） | 引导用户使用原方式登录后在 `/account` 手动绑定 |
| `EMAIL_DOMAIN_NOT_ALLOWED` (403) | 第三方账号邮箱不在目标站点 `allowedEmailDomains` 白名单内 | 更换符合站点域名要求的外部账号 |
| `SMS_COOLDOWN` / `SMS_DAILY_LIMIT` (429) | 手机号 60 秒冷却未满或超出单日发送上限 | 提示用户等待冷却或明日再试 |
| `PASSWORD_COMPROMISED` (400) | 密码命中 HIBP 公开泄露密码库 | 要求用户更换更高强度未泄露密码 |

# 示例：Astro 5 + Cloudflare Workers + 登录弹窗（`@band-auth/web`）

本示例展示**零 React 宿主依赖**的 Astro 5 SSR 接入方式：服务端用 `@band-auth/astro` 处理 OIDC、D1 会话与品牌配置，客户端只按需加载 `@band-auth/web` 的 Web Component 弹窗。

## 包含文件

- `src/lib/app-env.ts`：Cloudflare 运行时绑定类型与必填环境变量校验（缺密钥直接报错，不静默降级）；
- `src/lib/auth.ts`：按环境复用 `createBandAuthHandlers`，会话存储固定使用 `d1SessionStore(env.DB)`，启用滑动续期与登出防反弹；
- `src/middleware.ts`：导出 Astro `onRequest`，校验签名 Cookie、写入 `locals.authSession`，受保护路径未登录时以 302 直达 `/api/auth/start?return_to=...`；
- `src/pages/api/auth/[...bandauth].ts`：挂载 `start` / `callback` / `logout` / `backchannel` / `session`，JSON 换票桥使用 `?format=json`；
- `src/pages/index.astro`：SSR 拉取品牌配置并用 `buildInitialSession()` 注入安全初始会话，客户端挂载 `<band-auth-signin-modal>`（`mountBandAuthModal`，通过 `baseUrl: authBaseUrl` 直连认证域并按需调用 `modal.open()`）；
- `src/pages/dashboard.astro`：受保护页面示例；
- `astro.config.mjs` / `wrangler.toml`：Astro 5 `output: "server"` + `@astrojs/cloudflare` 适配器与 D1 绑定。

## 部署与初始化

1. 安装依赖后初始化 D1 表结构：
   ```bash
   wrangler d1 execute example-auth-sessions --remote --file=../../sdks/server/sql/session-store.sql
   ```
2. 配置密钥（不要写入仓库或配置文件）：
   ```bash
   wrangler secret put OIDC_CLIENT_SECRET
   wrangler secret put COOKIE_SECRET
   ```
3. 在 `wrangler.toml` 填写真实的 `database_id` 与各环境变量。

## 安全与边界

- 会话 Cookie 由 `@band-auth/server` 签发为同源 `HttpOnly`，浏览器不接触 access token / idToken；
- 弹窗运行在开放 Shadow DOM 内，宿主样式与弹窗互不污染；`returnTo` 仅允许站内相对路径；
- 若启用严格 CSP，为 `script-src` 放行 Astro/Cloudflare 生成的脚本哈希或 nonce，并在挂载时传递 `cspNonce`（`mountBandAuthModal(..., { cspNonce })`），弹窗动态注入的 `<style>` 会携带该 nonce；`connect-src` 需包含 `AUTH_BASE_URL`；
- 生产环境务必配置 `APP_ORIGIN` 与 `AUTH_BASE_URL` 为 HTTPS 域名；`APP_ORIGIN` 必须在 Auth 应用中登记的 `allowedCorsOrigins` 白名单内（同根域自定义认证域名可携带 SameSite Cookie；跨根域部署请改用同域反代或托管跳转）；
- 仅本地开发/自动化测试访问 `http://localhost` / `http://127.0.0.1` / `http://[::1]` 的 IdP 时，在服务端配置显式开启 `allowInsecureIssuer: true`；默认仍只接受 HTTPS issuer，非回环 HTTP 地址即使开启也会被拒绝；
- 弹窗会话读取与登出走同源 BFF（`GET /api/auth/session`、`POST /api/auth/logout`），OIDC 换票走 `?format=json` 桥并写入 HttpOnly 第一方 Cookie。

## 校验

```bash
corepack pnpm@10.15.0 --filter example-astro-modal run typecheck
# BFF 契约自检（session / start ?format=json / logout 方法约束 + HttpOnly Cookie）
npx band-auth-selfcheck --issuer https://auth.example.com --astro-bff https://app.example.com/api/auth
```

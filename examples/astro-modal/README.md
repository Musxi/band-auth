# 示例：Astro 5 + Cloudflare Workers + 登录弹窗（`@band-auth/web`）

本示例展示**零 React 宿主依赖**的 Astro 5 接入方式：服务端用 `@band-auth/astro` 处理 OIDC、D1 会话与品牌配置，客户端只按需加载 `@band-auth/web` 的 Web Component 弹窗。

默认配置为 `output: "server"` + `@astrojs/cloudflare`（SSR + D1）。同时演示了两种扩展形态：

- **Hybrid（相对默认 SSR 加一个预渲染页）**：`src/pages/about.astro` 声明 `export const prerender = true`，构建期输出静态 HTML，不读取 Cloudflare D1 与运行时密钥；公开认证配置通过构建期 `PUBLIC_AUTH_BASE_URL`、`PUBLIC_OIDC_CLIENT_ID`、`PUBLIC_BFF_BASE_PATH` 注入。`src/middleware.ts` 检测 `context.isPrerendered` 时写入 `locals.authSession = null` 并跳过运行时环境读取，受保护路径 `/dashboard` 不参与预渲染。
- **Static（纯静态站点）**：独立最小示例见 [`examples/astro-modal-static/`](../astro-modal-static/README.md)，`output: "static"`，不包含任何服务端运行时，通过同源 `/api/auth` 反代或同域 BFF 接入。

## 包含文件

- `src/lib/app-env.ts`：Cloudflare 运行时绑定类型与必填环境变量校验（缺密钥直接报错，不静默降级）；
- `src/lib/auth.ts`：按环境复用 `createBandAuthHandlers`，会话存储固定使用 `d1SessionStore(env.DB)`，启用滑动续期与登出防反弹；
- `src/middleware.ts`：导出 Astro `onRequest`，校验签名 Cookie、写入 `locals.authSession`，受保护路径未登录时以 302 直达 `/api/auth/start?return_to=...`；预渲染页跳过运行时绑定读取；
- `src/pages/api/auth/[...bandauth].ts`：挂载 `start` / `callback` / `logout` / `backchannel` / `session`，JSON 换票桥使用 `?format=json`；
- `src/layouts/BaseLayout.astro`：引入 Astro `<ClientRouter />`，统一导航、`#auth-root`（`transition:persist`）、页面配置 JSON 数据块与弹窗生命周期脚本；
- `src/scripts/band-auth-modal.ts`：按 `astro:before-swap` 销毁旧弹窗、`astro:page-load` 重新读取当前页配置并挂载，使用 `mountedPath` 去重与 `document` 事件委托，保证客户端导航后弹窗可重复打开/关闭且事件不重复；
- `src/pages/index.astro`：SSR 拉取品牌配置并用 `buildInitialSession()` 注入安全初始会话，向布局传递 `authBaseUrl`、`clientId`、`bffBasePath`、`initialBranding`、`initialSession`；
- `src/pages/about.astro`：预渲染（Hybrid）页面示例，展示静态页通过公开环境变量读取认证配置；
- `src/pages/dashboard.astro`：受保护页面示例；
- `astro.config.mjs` / `wrangler.toml`：Astro 5 `output: "server"` + `@astrojs/cloudflare` 适配器与 D1 绑定。

## View Transitions 生命周期

Astro 的 `<ClientRouter />` 会保留 `window` 做客户端导航，但页面 DOM 会替换：

1. `astro:before-swap` 时调用 `modal.destroy()` 清理旧弹窗实例与 Shadow DOM；
2. `astro:page-load` 时重新读取当前页 `#band-auth-page-data`（`authBaseUrl`、`clientId`、`bffBasePath`、`initialBranding`、`initialSession`）并 `mountBandAuthModal`；
3. 点击统一走 `document` 事件委托（`[data-open-login]`），避免内联脚本在客户端导航后不重复执行；
4. `window.__astroModalEvents` 记录 `open-change` / `success` / `error` 事件，供最小运行态验收脚本断言。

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
- 弹窗会话读取与登出走同源 BFF（`GET /api/auth/session`、`POST /api/auth/logout`），OIDC 换票走 `?format=json` 桥并写入 HttpOnly 第一方 Cookie；
- `@band-auth/web` 导入与 `@band-auth/astro` 服务端模块不访问 `window`，可在 SSR 与 Node 构建阶段安全导入；弹窗脚本仅作为客户端模块执行。

## 校验

在示例依赖已安装的环境中（示例为独立 Astro 工程，根仓库 `pnpm -r` 不包含 `examples/*`）：

```bash
corepack pnpm@10.15.0 run typecheck
PUBLIC_AUTH_BASE_URL=http://localhost:8787 PUBLIC_OIDC_CLIENT_ID=reference-rp corepack pnpm@10.15.0 run build
```

仓库根可运行离线示例类型门禁（不需要安装 Astro 依赖）：

```bash
corepack pnpm@10.15.0 run check:examples
```

BFF 契约与白标自检（只读 warn，不会触发发信）：

```bash
npx band-auth-selfcheck --issuer https://auth.example.com --astro-bff https://app.example.com/api/auth
```

纯静态站点 + View Transitions 的真实浏览器验收见 [`examples/astro-modal-static/`](../astro-modal-static/README.md)。

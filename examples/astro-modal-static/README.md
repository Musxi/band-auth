# 示例：Astro 5 纯静态站点 + 登录弹窗（`@band-auth/web`）

本示例展示 `output: "static"` 的 Astro 5 站点：构建产物只有静态 HTML/JS，不包含任何服务端运行时或密钥；登录弹窗按需加载 `@band-auth/web`，OIDC 换取会话由同源 `/api/auth` 反代到业务 BFF 或同域 BFF 完成。

## 包含文件

- `src/lib/public-config.ts`：读取构建期公开配置（`PUBLIC_AUTH_BASE_URL`、`PUBLIC_OIDC_CLIENT_ID`、`PUBLIC_BFF_BASE_PATH`，默认 `/api/auth`），纯函数、不访问 `window`；
- `src/layouts/BaseLayout.astro`：引入 Astro `<ClientRouter />`，统一导航、`#auth-root`（`transition:persist`）、页面配置 JSON 数据块（转义 `<` 防注入）与弹窗生命周期脚本；
- `src/scripts/band-auth-modal.ts`：`astro:before-swap` 销毁旧弹窗、`astro:page-load` 按当前页面路径重新挂载，使用 `mountedPath` 去重与 `document` 事件委托（`[data-open-login]`），默认 `hidePlatformBrand: true`，记录 `window.__astroModalEvents`；
- `src/pages/index.astro`、`src/pages/about.astro`：静态页面与客户端导航入口；
- `scripts/verify-view-transitions.mjs`：最小运行态验收脚本。启动本地静态文件服务（默认 `127.0.0.1:8790`），将 `/api/auth/*` 反代到真实业务 BFF（默认 `http://127.0.0.1:8788`），用 Playwright 真实浏览器验证：打开/关闭弹窗、客户端导航（`window` 标记保持不变）、导航后重新挂载、Escape/关闭按钮/遮罩关闭，以及 `open-change` 序列为 `[true,false,true,false,true,false]`、无 `error` 事件、无 `console.error` / `pageerror`。

## 构建与公开配置

静态站点在构建期注入公开认证配置，**切勿放入任何密钥**：

```bash
PUBLIC_AUTH_BASE_URL=http://localhost:8787 \
PUBLIC_OIDC_CLIENT_ID=reference-rp \
PUBLIC_BFF_BASE_PATH=/api/auth \
corepack pnpm@10.15.0 run build
```

- `PUBLIC_AUTH_BASE_URL`：认证服务 Origin（浏览器跨域调用 IdP 的 `platform/branding` 等接口，需要在应用 `allowedCorsOrigins` 中登记静态站点 Origin）；
- `PUBLIC_OIDC_CLIENT_ID`：应用 `client_id`（公开值）；
- `PUBLIC_BFF_BASE_PATH`：静态站点同源 `/api/auth` 前缀（需由 CDN/边缘路由反代到 BFF，或与 BFF 同域部署）。

## View Transitions 说明

`<ClientRouter />` 导航时不会整页刷新 `window`，但会替换页面 DOM：

1. `astro:before-swap` 调用 `modal.destroy()`，清理旧实例与 Shadow DOM；
2. `astro:page-load` 重新读取当前页 `#band-auth-page-data` 并 `mountBandAuthModal`；
3. 打开的点击事件统一绑定在 `document` 上委托处理，模块脚本只执行一次也不会丢失交互。

## 运行态验收（真实浏览器 + 真实 IdP/BFF）

先构建静态产物，再在仓库根启动真实 E2E harness（真实 wrangler IdP `http://localhost:8787` + Reference RP BFF `http://127.0.0.1:8788` + mock-mail/mock-wechat）：

```bash
# 终端 A（仓库根）
node tests/e2e/run-e2e-harness.mjs

# 终端 B（本示例依赖已安装的环境中）
PUBLIC_AUTH_BASE_URL=http://localhost:8787 PUBLIC_OIDC_CLIENT_ID=reference-rp corepack pnpm@10.15.0 run build
ASTRO_STATIC_BFF_ORIGIN=http://127.0.0.1:8788 corepack pnpm@10.15.0 run verify:view-transitions
```

脚本会在默认端口 `8790` 上提供静态产物，并要求 BFF 代理成功（失败会直接报错退出，不会用 mock 代替真实运行时验收）。仓库根 `tests/e2e/run-e2e-harness.mjs` 已在站点 `allowedCorsOrigins` 中包含 `http://127.0.0.1:8790` 与 `http://localhost:8790`。

可选环境变量：`ASTRO_STATIC_PORT`（静态预览端口，默认 `8790`）、`ASTRO_STATIC_BFF_ORIGIN`（真实 BFF Origin，默认 `http://127.0.0.1:8788`）。

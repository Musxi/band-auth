# @band-auth/web

框架无关的登录弹窗 Web Component：`<band-auth-signin-modal>` 与 `mountBandAuthModal`。宿主无需安装 React；弹窗运行时（React + 表单流程 + 样式）只在首次打开时按需加载到 Shadow DOM 内。

## 安装与引入

```ts
import { mountBandAuthModal, defineBandAuthElements } from "@band-auth/web";

defineBandAuthElements();

const modal = mountBandAuthModal(document.body, {
  bffBasePath: "/api/auth",
  clientId: "cs_live_app_demo",
  returnTo: "/dashboard",
  locale: "zh-CN",
  themeMode: "auto",
  hidePlatformBrand: true,
  autoOpen: true,
  initialBranding: window.__BAND_AUTH_BRANDING__,
  initialSession: window.__BAND_AUTH_SESSION__,
  onSuccess(detail) {
    console.log(detail.user, detail.returnTo);
  },
  onError(detail) {
    console.warn(detail.code, detail.message);
  },
});
```

## 声明式用法

```html
<band-auth-signin-modal
  open
  bff-base-path="/api/auth"
  client-id="cs_live_app_demo"
  return-to="/dashboard"
  locale="zh-CN"
  theme-mode="auto"
  hide-platform-brand="true"
  close-on-backdrop="false"
></band-auth-signin-modal>
```

支持属性：`open`、`base-url`、`client-id`、`bff-base-path`、`return-to`、`locale`、`view`、`theme-mode`、`hide-platform-brand`、`close-on-backdrop`、`csp-nonce`。JavaScript 属性：`initialBranding`、`initialSession`、`appearance`、`copy`；方法：`configure(options)`、`open()`、`close()`、`destroy()`、`refreshSession()`、`signOut()`。

事件：`open-change`、`success`、`error`（均 `bubbles` + `composed`，`detail` 含规范化后的安全字段，不包含 access token / idToken / session token）。

## 特性

- **Shadow DOM 隔离**：宿主样式与弹窗样式互不污染；基础 CSS 注入到 ShadowRoot，主题通过 ThemeSpec v1 令牌变量下发。
- **按需加载**：首屏仅加载约 4 KB gzip 的 loader；弹窗 chunk 首次打开时拉取，加载失败展示内联错误态、重试与托管登录页降级入口。
- **统一主题与白标**：读取 `@band-auth/js/theme` 的 `resolveThemeCssVariables`，支持 ThemeSpec v1 预设与令牌、明暗模式；变量写入宿主元素。`hidePlatformBrand` 默认 `true`，加载/错误/降级态只展示租户品牌，不暴露平台或第三方服务商名。
- **完整流程**：登录/注册/找回密码/重置密码/魔法链接/邮箱 OTP/手机/双因素/恢复/回调等视图与 React 版一致；注册入口与忘记密码是否展示由服务端策略与 `signupEnabled` 驱动。
- **无障碍与移动端**：对话框语义、焦点圈定、Esc/遮罩关闭、滚动锁、移动端底部抽屉、`prefers-reduced-motion`，1440px 与 390px 视口无横向溢出。
- **安全**：`returnTo` 仅允许站内相对路径；`initialSession` 与回调 detail 清洗敏感字段；支持 `csp-nonce` 透传到动态样式。
- **SSR 导入安全**：包入口不访问 `window` / `document`，服务端模块脚本可安全导入，实际弹窗仅在浏览器按需加载。

## 与 Astro 集成

Astro 页面服务端渲染（或静态构建期注入）公开配置与可选的 `initialBranding` / `initialSession`，客户端通过独立模块脚本挂载弹窗：

```astro
---
// src/layouts/BaseLayout.astro
const pageData = { authBaseUrl, clientId, bffBasePath: "/api/auth", initialBranding, initialSession };
const serializedPageData = JSON.stringify(pageData).replace(/</g, "\\u003c");
---
<div id="auth-root"></div>
<script type="application/json" id="band-auth-page-data" set:html={serializedPageData}></script>
<script>
  import { installBandAuthModal } from "../scripts/band-auth-modal";
  installBandAuthModal();
</script>
```

```ts
// src/scripts/band-auth-modal.ts
import { mountBandAuthModal } from "@band-auth/web";

const data = JSON.parse(document.getElementById("band-auth-page-data")?.textContent ?? "{}");
const modal = mountBandAuthModal("#auth-root", {
  baseUrl: data.authBaseUrl,
  bffBasePath: data.bffBasePath,
  clientId: data.clientId,
  returnTo: `${location.pathname}${location.search}`,
  hidePlatformBrand: true,
  initialBranding: data.initialBranding,
  initialSession: data.initialSession,
});
document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target.closest("[data-open-login]") : null;
  if (!target) return;
  event.preventDefault();
  modal.open();
});
```

> 不要在 `<script define:vars>` 中混用 `import`；配置通过 JSON 数据块传递，模块脚本负责导入与挂载。`baseUrl` 为认证服务 Origin（跨源部署需在应用 `allowedCorsOrigins` 登记站点 Origin），静态站点需将同源 `bffBasePath`（默认 `/api/auth`）反代到 BFF。

### View Transitions 生命周期

使用 Astro `<ClientRouter />` 时，客户端导航不会刷新 `window`，但会替换页面 DOM，模块脚本也只执行一次：

1. 在 `astro:before-swap` 调用 `modal.destroy()` 清理旧弹窗与 Shadow DOM；
2. 在 `astro:page-load` 重新读取当前页配置并重新 `mountBandAuthModal`（`#auth-root` 可使用 `transition:persist`）；
3. 点击事件统一绑定在 `document` 上委托处理，并用当前路径去重，避免事件重复或弹窗未重新挂载。

完整示例：

- SSR + Cloudflare D1 + Hybrid 预渲染页：[`examples/astro-modal/`](../../examples/astro-modal/README.md)
- 纯静态站点 + 同源 BFF 反代 + View Transitions 真实浏览器验收脚本：[`examples/astro-modal-static/`](../../examples/astro-modal-static/README.md)

## 构建与验收

```bash
corepack pnpm@10.15.0 --filter @band-auth/web run typecheck
corepack pnpm@10.15.0 --filter @band-auth/web run build
node --test sdks/web/test/*.test.mjs
```

真实运行态验收（真实 wrangler IdP + D1 + 业务 BFF + mock-mail/mock-wechat，覆盖注册开关、找回密码邮件闭环、邮箱验证与重发冷却、Email OTP、社交、TOTP/恢复码、虚拟 WebAuthn Passkey、会话过期无损恢复、响应式与无障碍、多实例/destroy、hosted 降级与白标断言）：

```bash
corepack pnpm@10.15.0 exec playwright test tests/e2e/web-modal-flows.spec.ts
```

体积预算（gzip level 9）：loader `dist/index.js` ≤ 4 KB；弹窗 chunk `dist/modal-bootstrap-*.js` 按实测 165 KiB 固化硬预算 ≤ 182 KB。loader 不得包含 React 静态/动态导入。

## 错误与降级

`onError` / `error` 事件返回 `BandAuthModalErrorDetail`：`code`、`category`、`retryable`、`message`、`hostedFallbackUrl` 等。可重试错误在内联错误条提供重试按钮；任何错误均提供前往托管登录页的降级链接（hosted 降级路径已在真实浏览器 E2E 中覆盖）。

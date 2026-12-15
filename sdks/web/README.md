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

- **Shadow DOM 隔离**：宿主样式与弹窗样式互不污染；基础 CSS 与租户 `customCss` 注入到 ShadowRoot。
- **按需加载**：首屏仅加载约 4 KB gzip 的 loader；弹窗 chunk 首次打开时拉取，加载失败展示内联错误态、重试与托管登录页降级入口。
- **统一主题**：读取 `@band-auth/js/theme` 的 `resolveThemeCssVariables`，支持租户主题预设、令牌覆盖、明暗模式与自定义 CSS；变量写入宿主元素。
- **完整流程**：登录/注册/找回密码/重置密码/魔法链接/邮箱 OTP/手机/双因素/恢复/回调等视图与 React 版一致。
- **无障碍与移动端**：对话框语义、焦点圈定、Esc 关闭、移动端底部抽屉、`prefers-reduced-motion`。
- **安全**：`returnTo` 仅允许站内相对路径；`initialSession` 与回调 detail 清洗敏感字段；支持 `csp-nonce` 透传到动态样式。

## 与 Astro 集成

Astro 页面服务端渲染 `initialBranding` / `initialSession`，客户端只挂载弹窗：

```astro
---
import { bandAuth } from "../lib/auth";
const resolved = await bandAuth.resolveSession(Astro.request);
const initialSession = buildInitialSession(resolved.session);
const initialBranding = await fetch(`${AUTH_BASE_URL}/api/platform/branding`).then((r) => r.ok ? r.json() : null);
---
<div id="auth-root">
  <button type="button" id="open-login">登录</button>
</div>
<script define:vars={{ initialBranding, initialSession }}>
  import { mountBandAuthModal } from "@band-auth/web";
  const modal = mountBandAuthModal("#auth-root", {
    bffBasePath: "/api/auth",
    initialBranding,
    initialSession,
    returnTo: location.pathname,
  });
  document.querySelector("#open-login")?.addEventListener("click", () => modal.open());
</script>
```

完整示例见 `examples/astro-modal`。服务端 BFF 路由由 `@band-auth/astro` 的 `createAstroAuthRoutes` 提供，JSON 换票桥使用 `?format=json`，Cookie 为同源 HttpOnly。

## 构建与验收

```bash
corepack pnpm@10.15.0 --filter @band-auth/web run typecheck
corepack pnpm@10.15.0 --filter @band-auth/web run build
node --test sdks/web/test/*.test.mjs
```

体积预算（gzip level 9）：loader `dist/index.js` ≤ 4 KB；弹窗 chunk `dist/modal-bootstrap-*.js` 按实测 165 KiB 固化硬预算 ≤ 182 KB。loader 不得包含 React 静态/动态导入。

## 错误与降级

`onError` / `error` 事件返回 `BandAuthModalErrorDetail`：`code`、`category`、`retryable`、`message`、`hostedFallbackUrl` 等。可重试错误在内联错误条提供重试按钮；任何错误均提供前往托管登录页的降级链接。

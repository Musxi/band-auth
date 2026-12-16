# @band-auth/astro

面向 Astro SSR 的轻量认证适配器（`onRequest` 中间件与 `api/auth/[...bandauth]` 路由）。

## 安装

```bash
pnpm add @band-auth/astro
```

## 用法

```ts
// src/lib/auth.ts
import type { BandAuthServerConfig } from "@band-auth/server";

export const authConfig: BandAuthServerConfig = {
  issuer: import.meta.env.OIDC_ISSUER,
  clientId: import.meta.env.OIDC_CLIENT_ID,
  clientSecret: import.meta.env.OIDC_CLIENT_SECRET,
  redirectUri: "https://app.example.com/api/auth/callback",
  cookieSecret: import.meta.env.COOKIE_SECRET,
};

// src/middleware.ts
import { createAstroAuthMiddleware } from "@band-auth/astro";
import { authConfig } from "./lib/auth";

export const onRequest = createAstroAuthMiddleware(authConfig, {
  protectedPaths: ["/dashboard"],
});

// src/pages/api/auth/[...bandauth].ts
import { createAstroAuthRoutes } from "@band-auth/astro";
import { authConfig } from "../../../lib/auth";

export const { GET, POST, ALL } = createAstroAuthRoutes(authConfig);
```

在 Cloudflare Workers 等按请求注入绑定的运行时，可按请求构造处理器并复用中间件实例（示例见 `examples/astro-modal/src/middleware.ts`）。

## 无 React 弹窗与安全初始会话

- 使用 `buildInitialSession(context.locals.authSession)` 生成仅含安全字段的初始会话快照（不包含 idToken / sid / verifier），传给 `@band-auth/web` 的 `initialSession` 可避免首屏闪烁。
- 服务端 BFF 路由由 `createAstroAuthRoutes` 提供，JSON 换票桥使用 `?format=json`，会话 Cookie 为同源 `HttpOnly`。
- 服务端模块（`@band-auth/astro`、`@band-auth/server`）与 `@band-auth/web` 导入均不访问 `window`，可在 Astro SSR 与 Node 构建阶段安全导入；弹窗代码仅作为客户端脚本执行。

## Astro 渲染模式与 View Transitions

- **默认 SSR（`output: "server"`）**：中间件与 API Route 运行在请求期，依赖运行时环境变量/绑定（例如 Cloudflare D1）；缺失必需配置应直接报错，不要静默降级。
- **Hybrid（`output: "server"` + 页面 `export const prerender = true`）**：预渲染页在构建期执行，没有 Workers 运行时绑定。中间件可用 `context.isPrerendered` 判断预渲染页：对公开页面跳过运行时环境读取并写入 `locals.authSession = null`，受保护路径不要设置为预渲染。预渲染页面通过 `import.meta.env.PUBLIC_*` 注入公开认证配置（严禁放入任何密钥）。
- **Static（`output: "static"`）**：不包含任何服务端运行时，无法提供 `createAstroAuthRoutes`。需要将同源 `/api/auth/*` 反代到独立的 BFF，或与 BFF 同域部署；最小示例见 [`examples/astro-modal-static/`](../../examples/astro-modal-static/README.md)。
- **View Transitions（`<ClientRouter />`）**：客户端导航会替换 DOM，但模块脚本只执行一次。请在 `astro:before-swap` 销毁旧弹窗实例（`modal.destroy()`），在 `astro:page-load` 重新读取当前页配置并挂载弹窗，同时使用 `document` 事件委托与路径去重，避免重复监听/重复挂载。

完整示例：

- SSR + Cloudflare Workers + D1 + View Transitions/Hybrid：[`examples/astro-modal/`](../../examples/astro-modal/README.md)
- 纯静态 + 同源 `/api/auth` 反代 + View Transitions 最小示例：[`examples/astro-modal-static/`](../../examples/astro-modal-static/README.md)

## 开发与测试

- SDK 运行时支持 Node ≥20（与 `engines` 一致）；`pnpm test` 中的 json-bridge 用例使用 `node:sqlite` 真实模拟 D1，需要 Node ≥22.5，低版本会给出明确报错。
- `AstroAuthContextLike` 已声明可选 `isPrerendered`，Hybrid 预渲染分支可直接按 Astro 官方上下文类型传入，无需宿主自行扩展类型。

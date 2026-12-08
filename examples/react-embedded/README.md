# 示例 ②：Vite + React 嵌入式认证与真实 5 路由 BFF 联调靶场

本示例完整集成 `@band-auth/react`（`100%` 官方导出组件）与 `@band-auth/server`（内置 Vite 5 路由联调 BFF），可用于真实浏览器验证公开站弹窗登录、编辑态 `401` 保草稿重验、主题圆角切换、C 端账户中心与 B 端管理微件。

## 内置能力概览

- **真实 5 路由 BFF（`src/dev-bff-plugin.ts` + `vite.config.ts`）**：
  - 在 Vite `configureServer` 与 `configurePreviewServer` 挂载 `createBandAuthHandlers`；
  - 完整处理 `/api/auth/start`、`/api/auth/callback`、`/api/auth/logout`、`/api/auth/backchannel`、`/api/auth/session`（支持 `?format=json`、PKCE 与 `Set-Cookie` 滑动续期透传）；
  - 开启 `slidingSession: { enabled: true }`、`appendLoggedOutParam: true` 与 `memorySessionStore()`（并暴露 `invalidateSessions()` 测试触发器）；
  - 提供演示草稿业务接口：
    - `GET /api/demo/draft`：校验 BFF 会话（未登录返回 `401`），返回当前用户与服务端草稿状态；
    - `POST /api/demo/draft`：校验 BFF 会话，已登录返回 `200 { ok: true, savedAt, content }`，过期返回 `401`；
    - `POST /api/demo/expire-session`：清空 `sessionStore` 中当前用户的 BFF 会话，一键触发后续 `POST /api/demo/draft` 的真实 `401` 场景。
- **100% 官方组件（`src/main.tsx` + `src/app.tsx`）**：
  - `src/main.tsx` 首行引入 `@band-auth/react/styles.css`；
  - 使用 `<BandAuthProvider />`、`<AuthHeaderSlot />`、`<SignInModal bffBasePath="/api/auth" />`、`<SessionExpiredModal bffBasePath="/api/auth" />`、`<AppShellSkeleton />`、`<SignIn />`、`<SignUp />`、`<UserButton />`、`<AccountView />`、`useAuthLifecycleChannel`、`useBandAuth`、`useSession`、`useBranding` 与 `<UsersManagement />`；
  - 顶部提供「浅色 Light / 暗黑 `.dark`」与「默认圆角 `8px` / 锐利终端风 `2px` 黑金」实时预览开关。

## 环境变量

在 `examples/react-embedded/.env.local` 中配置（或通过命令行注入）：

```env
VITE_IDP_BASE_URL=https://auth.example.com/t/demo
VITE_IDP_CLIENT_ID=cs_live_app_xxx
OIDC_ISSUER=https://auth.example.com/t/demo
OIDC_CLIENT_ID=cs_live_app_xxx
OIDC_CLIENT_SECRET=your_oidc_client_secret
APP_ORIGIN=http://127.0.0.1:5173
COOKIE_SECRET=replace_with_at_least_32_characters_secret
CALLBACK_PATH=/api/auth/callback
VITE_WIDGET_TOKEN_ENDPOINT=/api/band-auth/widget-token
```

> 说明：若仅本地查看界面样式，未配置 `OIDC_CLIENT_SECRET` / `COOKIE_SECRET` 时 BFF 插件会自动使用仅限本地开发的兜底占位密钥；联调真实 OIDC 登录回调前请在平台控制台将应用的回调地址设为 `${APP_ORIGIN}${CALLBACK_PATH}`，并填入真实 `OIDC_CLIENT_SECRET` 与 ≥ 32 字符的 `COOKIE_SECRET`。

## 一键启动与验证

1. 确保工作区 SDK 已构建（在仓库根目录执行 `corepack pnpm@10.15.0 build`）；
2. 在 `examples/react-embedded` 目录启动研发服务器（含内置 5 路由 BFF）：

```bash
pnpm dev
```

3. 访问 `http://localhost:5173`，即可按以下路径实测：
   - 滚动正文至 `window.scrollY = 420`，点击「打开登录弹窗」完成登录，验证页面滚动位置与草稿内容完整保留；
   - 点击「模拟 BFF 会话过期」清空 BFF `sessionStore` 后点击「保存草稿（写操作）」，触发真实 `401` 与 `<SessionExpiredModal />`，完成重验后验证草稿原文保留且自动执行只读预览刷新；
   - 切换顶部 `.dark` 与「锐利终端风 (2px 黑金)」实时预览主题与圆角穿透。

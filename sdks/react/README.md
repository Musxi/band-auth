# @band-auth/react

面向客户应用与自服务控制台的嵌入式身份认证 React 组件库与 Hooks（基于 `@band-auth/js`）。

> 配套工程规范：[租户对接完整指南](../../docs/TENANT-INTEGRATION-GUIDE.md) · [租户认证全生命周期规范](../../docs/TENANT-AUTH-LIFECYCLE.md) · [服务端 SDK 指南](../../docs/SERVER-SDK.md)

## 入口与兼容性说明

- `@band-auth/react`：核心 Provider、Hooks、C 端登录/弹窗/重验/账户组件、渐进加载骨架组件与多标签页生命周期同步工具
- `@band-auth/react/admin`：嵌入式 B 端管理台组件（`BandAuthAdminConsole`、`UsersManagement` 等）
- `@band-auth/react/styles.css`：基于 Tailwind v4（`ba:` 前缀 + `.band-auth` 容器作用域隔离）的组件样式表
- **Peer 与框架兼容**：要求 `react >= 18` 与 `react-dom >= 18`；`dist/index.js` 与 `dist/admin/index.js` 首行内置 `"use client";`，可直接用于 Next.js App Router。

---

## 快速开始

### 场景 1：公开内容站原地弹窗登录（`<SignInModal />` + `<AuthHeaderSlot />`）

```tsx
import "@band-auth/react/styles.css";
import { useState } from "react";
import {
  AuthHeaderSlot,
  BandAuthProvider,
  SessionExpiredModal,
  SignInModal,
  useAuthLifecycleChannel,
} from "@band-auth/react";

export function App() {
  const [modalOpen, setModalOpen] = useState(false);

  return (
    <BandAuthProvider
      baseUrl="https://auth.example.com"
      clientId="cs_live_news_demo"
      locale="zh-CN"
      appearance={{ variables: { borderRadius: "8px" } }}
    >
      <HeaderBar onOpenLogin={() => setModalOpen(true)} />
      <SignInModal
        open={modalOpen}
        onOpenChange={setModalOpen}
        bffBasePath="/api/auth"
        onSuccess={() => setModalOpen(false)}
      />
      <SessionExpiredModal bffBasePath="/api/auth" />
    </BandAuthProvider>
  );
}

function HeaderBar({ onOpenLogin }: { onOpenLogin: () => void }) {
  useAuthLifecycleChannel({
    onLogin: () => console.log("其他标签页已登录"),
    onLogout: () => console.log("其他标签页已退出"),
    onAccountSwitched: () => window.location.reload(),
  });

  return (
    <AuthHeaderSlot
      loading={false}
      authenticated={false}
      signedOutFallback={<button onClick={onOpenLogin}>登录</button>}
    />
  );
}
```

### 场景 2：页面内嵌登录与账户中心（`<SignIn />` + `<AppShellSkeleton />`）

```tsx
import "@band-auth/react/styles.css";
import {
  AccountView,
  AppShellSkeleton,
  BandAuthProvider,
  SignIn,
  UserButton,
  useSession,
} from "@band-auth/react";

export function EmbeddedPortal() {
  return (
    <BandAuthProvider
      baseUrl="https://auth.example.com"
      clientId="cs_live_app_demo"
      locale="zh-CN"
    >
      <PortalBody />
    </BandAuthProvider>
  );
}

function PortalBody() {
  const { loaded, isAuthenticated } = useSession();
  if (!loaded) return <AppShellSkeleton label="正在确认登录状态…" />;
  return (
    <>
      <UserButton showEmail />
      {isAuthenticated ? <AccountView /> : <SignIn />}
    </>
  );
}
```

---

## 核心组件与特性详解

### 1. `<BandAuthProvider />`（兼容别名 `<IdpAuthProvider />`）

- 推荐标准用法直接传入 `baseUrl` 与 `clientId`（默认启用 `session` 传输）；进阶场景支持注入自定义 `client` 或 `transport`（`session` / `console` / `widget`）；
- 自动在外层包裹 `.band-auth` 样式作用域隔离容器；
- 支持 `initialBranding`、`initialLoginMethods`、`initialSession`（与边缘 `#__BAND_AUTH_BOOTSTRAP__` 无缝对接，实现首屏 `0ms` 零请求直出）；
- 支持 `locale`（`zh-CN` / `en-US`）、`localization` 深度文案覆写、`classNames` 插槽定制、`appearance.variables`（含 `--idp-primary` / `--idp-radius` / `--radius`）与 `loadingFallback` 自定义加载插槽。

### 2. `<SignIn />` / `<SignInForm />`（单账号框动态策略引擎）

严格遵循《租户登录体验最低基线规范》的唯一标准登录表单：

- **主切换器极简化**：顶部仅呈现「密码登录 | 验证码登录」2 项分段切换器（仅在同时开启密码与 OTP 方式时显示）；`magic_link`（免密链接）绝不占据主 Tab，仅在显式开启时自动收敛于底部次要入口；
- **单账号框按当前 Tab 精确映射**：
  - 密码模式仅根据 `{email_password, username_password}` 映射标签（`邮箱` / `用户名` / `邮箱或用户名`），绝不误导输入手机号；
  - 验证码模式仅根据 `{email_otp, phone_otp}` 映射标签（`邮箱` / `手机号` / `邮箱或手机号`）与验证码子框标签（`邮箱验证码` / `短信验证码` / `验证码`）；
  - 共享唯一 `identifier` 状态，切换 Tab 不清空已填内容；在密码 Tab 输入手机号且站点开启 `phone_otp` 时，行内提供一键跳转至验证码 Tab 的纠偏按钮；
- **同屏 6 格验证码与服务端动态时效**：底层使用单一 `<input autocomplete="one-time-code" inputMode="numeric" maxLength={6}>` 驱动 6 格高对比视觉槽，同行等高倒计时按钮（`tabular-nums`）；有效分钟数与重发冷却秒数均动态读取服务端 `/platform/login-methods` 下发的 `otpExpiresInSec` 与 `otpResendCooldownSec`；
- **人机校验防刷**：站点启用 Cloudflare Turnstile 时，登录与发送邮箱/手机 OTP、Magic Link 均自动透传人机令牌。

### 3. `<SignInModal />`（站内弹窗登录 + 无 `<iframe>` JSON OIDC 换票桥）

适合公开内容、资讯与工具站，在当前页面原地浮出登录弹窗，不跳转域名、不丢滚动位置与输入框草稿。

| Prop | 类型 | 说明 |
| :--- | :--- | :--- |
| `open` | `boolean` | 控制弹窗是否打开 |
| `onOpenChange` | `(open: boolean) => void` | 关闭/切换状态回调（支持 `Escape` 与遮罩关闭） |
| `bffBasePath` | `string` | 业务 BFF 认证路由前缀（默认 `"/api/auth"`）；配置后登录成功自动执行 `completeSilentOidcBridge` 换取本站 `HttpOnly` 会话 |
| `returnTo` | `string` | 传给 BFF `/start?format=json` 的相对路径（默认当前 `pathname + search`） |
| `loadingFallback` | `ReactNode` | 策略拉取超过 `150ms` 时的自定义加载占位（默认遵循租户 `branding.loading.preset`，弹窗态默认 `ring`） |
| `onSuccess` | `(result) => void \| Promise<void>` | IdP 登录及 BFF JSON 换票桥接完成后的回调（自动广播 `AUTH_LOGIN`） |
| `onError` | `(error: Error) => void` | 认证或换票异常回调 |

内置无障碍与布局保障：焦点陷阱（Focus Trap）、锁定背景滚动但不修改宿主 `scrollTop`、圆角继承 `var(--idp-radius, var(--radius, 8px))`、`<640px` 移动端自动适配底部安全区抽屉，以及 **Clerk 式按需显示法律链接**（同时配置 `termsUrl` 与 `privacyUrl` 时显示双链接、仅配单项时只显示已配项、两项均未配时自动隐藏整行，不渲染不可点击死文字）。

### 4. `<SessionExpiredModal />`（编辑态 `401` 无损重验弹窗）

用于长表单、编辑器、参数配置工作区：遭遇不可续期 `401` 时冻结底层操作但不刷新 DOM，完整保留未保存草稿；重验成功后关闭弹窗并在视口右下角（移动端贴底）呈现可手动关闭的非阻塞绿色恢复横幅，不遮挡页面顶部导航栏（`身份已恢复，草稿完好保留，请再次点击提交保存`）。

| Prop | 类型 | 说明 |
| :--- | :--- | :--- |
| `open` | `boolean` | 受控开启状态；也可留空由 `AUTH_SESSION_EXPIRED` 跨标签事件自动唤起 |
| `onOpenChange` | `(open: boolean) => void` | 状态变更回调 |
| `bffBasePath` | `string` | 业务 BFF 路由前缀（默认 `"/api/auth"`） |
| `retryIdempotentQuery` | `() => Promise<void> \| void` | 重验成功后自动重放的**只读/幂等**刷新函数（非幂等写请求严禁自动重放） |
| `onRecovered` | `() => void \| Promise<void>` | 恢复会话后的业务回调（建议解除底层表单禁用，由用户确认后手动重提写操作） |
| `showRecoveryNotice` | `boolean` | 重验成功后是否在视口右下角（移动端贴底）自动展示可手动关闭的非阻塞绿色恢复横幅，不遮挡页面顶部导航栏（默认 `true`，默认 `8000ms` 自动收起或手动关闭） |

### 5. 渐进加载与防抖动占位组件（`<AuthHeaderSlot />` & `<AppShellSkeleton />`）

- **`<AuthHeaderSlot />`**：专为公开内容站顶栏右上角设计的固定宽高微骨架（默认 `64px × 32px` 圆角灰块），加载会话态期间 **0 阻塞正文渲染、0 布局偏移（CLS）**，支持传入 `loading`、`authenticated`、`signedInFallback`、`signedOutFallback`；
- **`<AppShellSkeleton />`**：专为管理后台与 SaaS 工作台设计的 1:1 同构骨架屏（侧栏 + 顶栏 + 主区占位），内置三道不可绕过的时间护栏（`150ms` 延迟防闪、`300ms` 最短停留防频闪、`5000ms` 超时慢网恢复双按钮）与 `prefers-reduced-motion` 静态降级。

### 6. 生命周期多标签同步与无刷新换票桥（Hooks & 工具函数）

- **`useAuthLifecycleChannel(handlers)`** 与 **`broadcastAuthLifecycleEvent(event)`**：
  - 基于 `BroadcastChannel("band-auth-lifecycle")`（无支持环境自动降级为 `window.addEventListener("storage", ...)`），内置 `tabId` 自过滤防回环；
  - 支持四类标准事件：`AUTH_LOGIN`、`AUTH_LOGOUT`、`AUTH_SESSION_EXPIRED`、`AUTH_ACCOUNT_SWITCHED`；
  - `handlers` 支持 `{ onLogin, onLogout, onSessionExpired, onAccountSwitched, onEvent }`。
- **`completeSilentOidcBridge({ client, bffBasePath, returnTo })`**：
  - 自动串联三步无 `<iframe>` 换票：`GET BFF /start?format=json` → 浏览器携带 `credentials: "include"` 与 `Accept: application/json` 请求 `GET authorizeUrl` 直接取回带 `code` 的回调 URL（仅当返回含 `sig=` 的同意/选号中间态时才调用 `client.continueOAuthAuthorization(...)`）→ `GET BFF /callback?code=...&state=...&format=json`，成功后自动广播 `AUTH_LOGIN`。
  - **⚠️ 警示**：**Headless 租户切勿把 `/start?format=json` 返回的未签名 `oauthQuery` 直接发往 `/oauth2/continue`**（会触发 `invalid_signature`）；`continueOAuthAuthorization(oauthQuery)` 仅用于处理 IdP 重定向到自定义登录页时下发的已签名 `oauth_query`。

| 对比维度 | IdP 重定向自定义页的已签名 `oauth_query` | 弹窗 BFF `/start?format=json` 的 `authorizeUrl` |
| :--- | :--- | :--- |
| **来源** | IdP `/oauth2/authorize` 302 到 `customLoginUrl?oauth_query=...` | 业务 BFF `/api/auth/start?format=json` 返回字段 |
| **签名与校验** | 含服务端 HMAC `sig=` 签名 | `authorizeUrl` 无 `sig=`，需携带会话 Cookie 直连 |
| **调用方式** | `client.continueOAuthAuthorization(oauthQuery)` | 浏览器 `GET authorizeUrl`（`credentials: "include"` + `Accept: application/json`） |

### 7. 其他导出组件与 Hooks

- **Hooks**：`useBandAuth()`（别名 `useIdpAuth()`）、`useSession()`、`useBranding()`、`useCapabilities()`、`useLocalization()`
- **C 端组件**：`<SignUp />`、`<AuthView />`、`<UserButton />`、`<UserProfile />`、`<AccountView />`、`<AccountSwitcher />`、`<SignedIn />`、`<SignedOut />`、`<RedirectToSignIn />`
- **B 端管理微件（`@band-auth/react/admin`）**：`<BandAuthAdminConsole />`、`<UsersManagement />` 等（详见 [ADMIN-WIDGETS.md](../../docs/ADMIN-WIDGETS.md)）

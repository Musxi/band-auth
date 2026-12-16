# @band-auth/react

面向客户应用与自服务控制台的嵌入式身份认证 React 组件库与 Hooks（基于 `@band-auth/js`）。

> 配套工程规范：[租户对接完整指南](../../docs/TENANT-INTEGRATION-GUIDE.md) · [租户认证全生命周期规范](../../docs/TENANT-AUTH-LIFECYCLE.md) · [服务端 SDK 指南](../../docs/SERVER-SDK.md)

## 入口与兼容性说明

- `@band-auth/react`：核心 Provider、Hooks、C 端登录/弹窗/重验/账户组件、渐进加载骨架组件与多标签页生命周期同步工具
- `@band-auth/react/admin`：嵌入式 B 端管理台组件（`BandAuthAdminConsole`、`UsersManagement` 等）
- `@band-auth/react/styles.css`：基于 Tailwind v4（`ba:` 前缀 + `.band-auth` 容器作用域隔离）的组件样式表
- **Peer 与框架兼容**：要求 `react >= 18` 与 `react-dom >= 18`；`dist/index.js` 与 `dist/admin/index.js` 首行内置 `"use client";`，可直接用于 Next.js App Router。

---

## 两种标准接入方式（二选一）

租户应用统一支持以下两套接入方式，二者共享同一套租户/用户池/应用品牌配置、登录策略与安全能力，无需自行补写页面：

| 方案 | 适用场景 | 接入内容 | 覆盖的认证流程 |
| :--- | :--- | :--- | :--- |
| **方案一：SDK 完整内置流程（推荐 React 应用）** | 希望登录/注册/找回等页面与业务 UI 一体化，或使用原地弹窗 | `@band-auth/react` 的 `<AuthView />` / `<SignInModal />`（也可单独挂载各表单） | 登录（多登录方式、SSO、Passkey、2FA、Turnstile）、注册、邮箱/手机 OTP、免密链接、找回密码、重置密码、邮箱验证回调、会话过期重验 |
| **方案二：认证托管页（租户应用直接跳转）** | 管理后台、SaaS 控制台或不想维护任何登录页代码的应用 | 应用端只需由 `@band-auth/server` 发起/接收 OIDC 流程；认证页面由 Band Auth 门户托管 | 登录、注册、找回密码、重置密码、邮箱验证、授权确认、设备码授权等完整托管页 |

- **方案一**的完整流程由 SDK 内置，不需要只为“注册/找回密码”引入第三方页面；配置项（品牌、文案、加载态、入口链接）由租户后台统一下发，详见下文“品牌与文案配置”。
- **方案二**的托管页路径与接入步骤见 [租户接入完整指南 · 方案二](../../docs/TENANT-INTEGRATION-GUIDE.md)。应用可通过应用配置中的 `loginUiMode: "hosted"` 使用默认托管页，或在平台允许时配置 `customLoginUrl` 指向自有页面。
- 不论采用哪种方案，ID Token 验签、令牌交换与业务会话签发都必须由服务端 BFF 完成（`@band-auth/server` 及框架适配器），`client_secret` 严禁进入浏览器。

---

## 快速开始（方案一：SDK 完整内置流程）

以下两种容器都属于方案一：`<SignInModal />` 适合公开内容站的原地弹窗；`<AuthView />` / 路由页面适合需要独立注册、找回密码、重置密码、邮箱验证页面的应用。所有流程共享 `BandAuthProvider` 的租户品牌配置与本地化。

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
        motion="fade-scale"
        onOpenChange={setModalOpen}
        bffBasePath="/api/auth"
        redirectTo={`${window.location.origin}/reset-password`}
        onSuccess={() => setModalOpen(false)}
        onFlowSuccess={(payload) => {
          // 注册、找回密码、邮箱验证等非登录会话流程完成后的业务回调
          console.log("认证流程完成", payload);
        }}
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

### 场景 2：完整认证路由（注册 / 登录 / 找回 / 重置 / 验证邮箱）与账户中心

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

如果应用需要独立的认证路由（例如 `/sign-up`、`/forgot-password`、`/reset-password`、`/verify-email`），直接复用 `<AuthView />` 并传入对应 `view` 与路由参数即可，无需自行实现表单逻辑：

```tsx
import { AuthView } from "@band-auth/react";

// 注册页：/sign-up
export function SignUpRoute() {
  return (
    <AuthView
      view="sign-up"
      callbackURL={`${window.location.origin}/verify-email?verified=1`}
      signUpUrl="/sign-in"
      onSuccess={(payload) => {
        if ("email" in payload) console.log("注册完成，等待邮箱验证", payload.email);
      }}
    />
  );
}

// 找回密码页：/forgot-password
export function ForgotPasswordRoute() {
  return (
    <AuthView
      view="forgot-password"
      redirectTo={`${window.location.origin}/reset-password`}
    />
  );
}

// 重置密码页：/reset-password?token=...
export function ResetPasswordRoute({ token }: { token: string }) {
  return <AuthView view="reset-password" token={token} />;
}

// 邮箱验证回调页：/verify-email?token=...
export function VerifyEmailRoute({ token }: { token: string }) {
  return <AuthView view="callback" token={token} />;
}
```

`<AuthView />` 支持的 `view` 还包括 `magic-link`、`email-otp`、`phone`、`two-factor`、`recover`，可通过 `onViewChange` 同步路由或配合 `view` 受控切换。若仅需单个表单，也可直接使用导出的 `<SignUp />`、`<ForgotPasswordForm />`、`<ResetPasswordForm />`、`<EmailCallbackView />`。

---

## 核心组件与特性详解

### 1. `<BandAuthProvider />`（兼容别名 `<IdpAuthProvider />`）

- 推荐标准用法直接传入 `baseUrl` 与 `clientId`（默认启用 `session` 传输）；进阶场景支持注入自定义 `client` 或 `transport`（`session` / `console` / `widget`）；
- 自动在外层包裹 `.band-auth` 样式作用域隔离容器；
- 支持 `initialBranding`、`initialLoginMethods`、`initialSession`（与边缘 `#__BAND_AUTH_BOOTSTRAP__` 无缝对接，实现首屏 `0ms` 零请求直出）；
- 支持 `locale`（`zh-CN` / `en-US`）、`localization` 深度文案覆写（含 `providers` 第三方服务商名称遮蔽与 `errors` 错误码映射）、`classNames` 插槽定制、`appearance.variables`（含 `--idp-primary` / `--idp-radius` / `--radius`）、`brandingOverride`（运行时覆盖品牌、ThemeSpec v1 与文案）与 `loadingFallback` 自定义加载插槽。

### 2. `<SignIn />` / `<SignInForm />`（单账号框动态策略引擎）

严格遵循《租户登录体验最低基线规范》的唯一标准登录表单：

- **主切换器极简化**：顶部仅呈现「密码登录 | 验证码登录」2 项分段切换器（仅在同时开启密码与 OTP 方式时显示）；`magic_link`（免密链接）绝不占据主 Tab，仅在显式开启时自动收敛于底部次要入口；
- **单账号框按当前 Tab 精确映射**：
  - 密码模式仅根据 `{email_password, username_password}` 映射标签（`邮箱` / `用户名` / `邮箱或用户名`），绝不误导输入手机号；
  - 验证码模式仅根据 `{email_otp, phone_otp}` 映射标签（`邮箱` / `手机号` / `邮箱或手机号`）与验证码子框标签（`邮箱验证码` / `短信验证码` / `验证码`）；
  - 共享唯一 `identifier` 状态，切换 Tab 不清空已填内容；在密码 Tab 输入手机号且站点开启 `phone_otp` 时，行内提供一键跳转至验证码 Tab 的纠偏按钮；
- **同屏 6 格验证码与服务端动态时效**：底层使用单一 `<input autocomplete="one-time-code" inputMode="numeric" maxLength={6}>` 驱动 6 格高对比视觉槽，同行等高倒计时按钮（`tabular-nums`）；有效分钟数与重发冷却秒数均动态读取服务端 `/platform/login-methods` 下发的 `otpExpiresInSec` 与 `otpResendCooldownSec`；
- **人机校验防刷**：站点启用 Cloudflare Turnstile 时，`<SignInForm />` / `<SignUpForm />` / `<ForgotPasswordForm />` 会自动挂载人机验证区并透传令牌；未取得 token 时提交会在本地拦截并滚动聚焦验证区，避免无效请求。挑战级失败保留 widget 交由 Cloudflare 自动恢复，脚本加载失败、加载超时与不支持环境分别展示对应文案与重试入口，成功回调后自动清除错误提示。

### 3. `<SignInModal />`（站内弹窗登录 + 无 `<iframe>` JSON OIDC 换票桥）

适合公开内容、资讯与工具站，在当前页面原地浮出登录弹窗，不跳转域名、不丢滚动位置与输入框草稿。

| Prop | 类型 | 说明 |
| :--- | :--- | :--- |
| `open` | `boolean` | 控制弹窗是否打开 |
| `onOpenChange` | `(open: boolean) => void` | 关闭/切换状态回调（支持 `Escape` 与遮罩关闭） |
| `bffBasePath` | `string` | 业务 BFF 认证路由前缀（默认 `"/api/auth"`）；配置后登录成功自动执行 `completeSilentOidcBridge` 换取本站 `HttpOnly` 会话 |
| `returnTo` | `string` | 传给 BFF `/start?format=json` 的相对路径（默认当前 `pathname + search`） |
| `redirectTo` | `string` | 找回密码邮件中的重置页回跳地址；不传时保持为空，由调用方显式配置或使用 SDK 默认值（不再硬编码 `/reset-password`） |
| `view` / `onViewChange` | `AuthViewName` / `(next) => void` | 受控认证视图与切换回调，弹窗内可直接切到注册、找回密码、重置密码、邮箱验证等完整内置流程 |
| `onFlowSuccess` | `(payload) => void \| Promise<void>` | 注册、找回密码、重置密码、邮箱验证等非登录会话流程完成回调（登录会话仍走 `onSuccess` 与 BFF 换票桥） |
| `loadingFallback` | `ReactNode` | 策略拉取超过 `150ms` 时的自定义加载占位（默认遵循租户 `branding.loading.preset`，弹窗态默认 `ring`） |
| `motion` | `"fade-scale" \| "slide-up" \| "spring-scale" \| "fade" \| "auto" \| "none"` | 弹窗进出场动效预设，默认 `"fade-scale"`；`"auto"` 在 `<=640px` 自动使用 `"slide-up"` |
| `onSuccess` | `(result) => void \| Promise<void>` | IdP 登录及 BFF JSON 换票桥接完成后的回调（自动广播 `AUTH_LOGIN`） |
| `onError` | `(error: Error) => void` | 认证或换票异常回调 |

**弹窗动效与卸载约定**：

- 必须始终挂载 `<SignInModal open={...} />`（不要使用 `{open && <SignInModal />}`），否则无法播放退场动画；关闭时组件会保留 DOM、写入 `data-band-auth-modal-state="closed"`，在 `animationend` 或退场兜底定时（`>=260ms`）后卸载。
- `motion="none"` 与系统 `prefers-reduced-motion: reduce` 下会跳过动画并立即卸载；快速重开会取消退场定时器，不闪断。
- 动画仅使用 `opacity` / `transform` 合成属性；可用 CSS 变量 `--ba-modal-enter-duration`、`--ba-modal-exit-duration`、`--ba-modal-easing`、`--ba-modal-sheet-in`、`--ba-modal-sheet-out` 微调。

| 预设 | 入场 | 退场 | 适用场景 |
| :--- | :--- | :--- | :--- |
| `fade-scale`（默认） | 180ms，`translateY(8px) scale(.96)` | 160ms | 桌面端通用，克制自然 |
| `slide-up` | 220ms，`translateY(28px)` | 180ms | 移动端抽屉感、底部弹层 |
| `spring-scale` | 220ms，弹簧缓动 `scale(.88)` | 160ms | 品牌较活泼的营销站 |
| `fade` | 160ms，仅透明度 | 140ms | 低干扰、信息密集型站点 |
| `auto` | `<=640px` 走 `slide-up`，否则 `fade-scale` | 随映射变化 | 一套配置适配桌面与移动端 |
| `none` | 无动画 | 立即卸载 | 极简或用户强制减少动效 |

内置无障碍与布局保障：焦点陷阱（Focus Trap）、打开期间对背景兄弟节点挂载 `aria-hidden` 与 `inert`（多弹窗引用计数，关闭后恢复原值）、锁定背景滚动但不修改宿主 `scrollTop`、圆角继承 `var(--idp-radius, var(--radius, 8px))`、`<640px` 移动端自动适配底部安全区抽屉、`22rem` 统一加载占位高度防 CLS，以及 **Clerk 式按需显示法律链接**（同时配置 `termsUrl` 与 `privacyUrl` 时显示双链接、仅配单项时只显示已配项、两项均未配时自动隐藏整行，不渲染不可点击死文字）。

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
- **`<AppShellSkeleton />`**：专为管理后台与 SaaS 工作台设计的 1:1 同构骨架屏（侧栏 + 顶栏 + 主区占位），内置三道不可绕过的时间护栏（`150ms` 延迟防闪、`300ms` 最短停留防频闪、`5000ms` 超时慢网恢复双按钮）与 `prefers-reduced-motion` 静态降级；慢网超时恢复卡支持重试单飞（`aria-busy` / 禁用态 / “重试中…”文案）并在重试时重置进度护栏计时，避免重复点击放大请求。

### 5.1 Cloudflare Turnstile 人机验证集成

- **脚本单例加载**：`TurnstileSlot` 通过内置加载器复用同一份 `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` 脚本，并在脚本 `load` 事件（即 api.js 执行完成）后直接渲染（带 `async/defer` 时 Cloudflare 禁止调用 `turnstile.ready`），多个表单实例并发挂载只注入一次脚本；超时或脚本失败时清理脚本以允许重试，成功挂载后由 `widgetId` 精确 `reset` / `remove`。
- **完整回调与错误分级**：接入 `callback`、`error-callback`、`expired-callback`、`timeout-callback`、`unsupported-callback`，渲染参数启用 `size: "flexible"`、`retry: "auto"`、`retry-interval: 8000`、`refresh-expired: "auto"`、`refresh-timeout: "auto"`。错误分为 `script`（加载失败）、`timeout`（加载超时）、`challenge`（挑战失败，保留 widget 与脚本供自动恢复）、`unsupported`（环境不支持，隐藏 widget 且不提供重试）与 `reset`（重置异常）；成功取得 token 后自动清除错误提示。
- **可选 props**：`action?: string`（如 `"sign_in"` / `"sign_up"` / `"password_reset"`）、`theme?: "light" | "dark" | "auto"`、`language?: string`、`onError?: (failure: TurnstileFailure) => void`；默认跟随当前 locale 与暗色主题。
- **表单前置校验**：登录、注册与找回密码提交前检查人机 token，缺失时展示“请先完成人机验证”并将焦点滚动到验证区，不发送无效请求。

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

### 7. 品牌与文案配置（前后端与托管页统一变量，禁止硬编码）

租户端所有视觉与文案均由 `branding`（来自 `/api/platform/branding`）或 `BandAuthProvider` 的 `appearance` / `localization` 驱动，不要在前端写死图标、主色、标题或协议文案：

| 配置项 | 类型/键 | 作用 |
| :--- | :--- | :--- |
| `brandName` | `string` | 品牌名、页面 `<title>` 与默认文案插值变量 |
| `logoUrl` / `darkLogoUrl` / `faviconUrl` | `string` | 亮/暗色 Logo 与 Favicon；未配置时使用首字母几何徽章，不泄露平台品牌 |
| `primaryColor` / `borderRadius` / `darkMode` | `string` / `"auto" \| "light" \| "dark"` | 主色、圆角、明暗主题；SDK 与托管页共用同一解析器 |
| `legalLinks` | `{ termsUrl?, privacyUrl? }` | 服务条款与隐私政策链接 |
| `loading` | `{ preset, message?, showTopProgress }` | 渐进加载预设与自定义等待文案（≤40 字符） |
| `copy.loginTitle` / `copy.loginSubtitle` | `string` | 登录页标题与副标题 |
| `copy.signUpTitle` / `copy.signUpSubtitle` | `string` | 注册页标题与副标题 |
| `copy.forgotPasswordTitle` / `copy.forgotPasswordSubtitle` | `string` | 找回密码页标题与副标题 |
| `copy.resetPasswordTitle` / `copy.resetPasswordSubtitle` | `string` | 重置密码页标题与副标题 |
| `copy.verifyEmailTitle` / `copy.verifyEmailSubtitle` | `string` | 邮箱验证页标题与副标题 |
| `copy.footerText` | `string` | 页脚自定义文案 |
| `theme` | `ThemeSpecV1` | ThemeSpec v1：`schemaVersion` / `mode` / `preset` / `color` / `colorDark`（含 `warning`）/ `radius` / `font` / `density` / `shadow` / `layout`；颜色仅 `#RRGGBB`，4 KiB 上限 |
| `hidePlatformBrand` | `boolean` | 白标隐藏平台品牌（始终输出 `data-tenant-neutral` 中性容器） |

宿主后台可通过 `<BandAuthProvider brandingOverride={{ brandName, logoUrl, copy, legalLinks, loading, theme, hidePlatformBrand }} themeMode={theme.mode} />` 在运行时覆盖服务端 `/api/platform/branding` 返回值：`copy` / `legalLinks` / `loading` 与 `theme.color` / `theme.colorDark` / `theme.layout` 按键合并，其余主题字段覆盖；优先级 `appearance.variables` > `brandingOverride.theme` > 服务端 `branding`；服务端尚未返回时覆写也可立即驱动主题。`brandingOverride.theme` 渲染前经 `normalizeThemeSpecTokens()` 归一化，非法配置被忽略。`localization.providers` 可按 provider id 遮蔽 Google / GitHub / 微信关联账号 / SSO 等名称，`localization.errors` 可按错误码覆写用户可见错误提示。`AccountView` 的 `hiddenCards` 与 Provider 的 `capabilities` 由宿主配置读取后直接作为 props 传入即可，无需服务端新增字段。

`useBranding()` 返回 `branding`、`copy`、`legalLinks`、`loading`、`logoUrl`、`brandName`、`hidePlatformBrand` 等字段；`useLocalization()` 返回当前语言词典，可用 `BandAuthProvider` 的 `localization` 进行局部覆盖。未配置 `copy` 时，SDK 表单与托管页统一回退到当前语言的默认文案；配置 `copy` 后，SDK 表单与托管页读取同一字段，保证两端一致。

### 8. 其他导出组件与 Hooks

- **Hooks**：`useBandAuth()`（别名 `useIdpAuth()`）、`useSession()`、`useBranding()`、`useCapabilities()`、`useLocalization()`
- **C 端组件**：`<SignIn />` / `<SignInForm />`、`<SignUp />` / `<SignUpForm />`、`<ForgotPasswordForm />`、`<ResetPasswordForm />`、`<EmailCallbackView />`、`<AuthView />`、`<UserButton />`、`<UserProfile />`、`<AccountView />`、`<AccountSwitcher />`、`<SignedIn />`、`<SignedOut />`、`<RedirectToSignIn />`
- **B 端管理微件（`@band-auth/react/admin`）**：`<BandAuthAdminConsole />`、`<UsersManagement />` 等（详见 [ADMIN-WIDGETS.md](../../docs/ADMIN-WIDGETS.md)）

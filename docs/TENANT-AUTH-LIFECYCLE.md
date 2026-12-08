# Band Auth 租户认证全生命周期工程规范

本规范定义接入 Band Auth 的所有租户应用在**登录发起、回跳防死循环、渐进加载等待、弹窗无刷新换票、会话滑动续期、编辑态过期保草稿、防 CSRF 登出、强制踢下线与多标签页防串号**全链路的唯一工程标准。

> 选型决策与 10 分钟快速上手请先阅读 [TENANT-INTEGRATION-GUIDE.md](./TENANT-INTEGRATION-GUIDE.md)；服务端 API 明细见 [SERVER-SDK.md](./SERVER-SDK.md)。

---

## 一、全生命周期状态机与场景边界

```mermaid
stateDiagram-v2
    [*] --> Unauthenticated: "无本地会话 (hasSessionHint=false)"
    Unauthenticated --> RedirectOrModal: "后台直跳白标托管页 / 内容站弹 SignInModal"
    RedirectOrModal --> Authenticated: "OIDC Code+PKCE 换票成功 -> 签发 HttpOnly BFF 会话"
    RedirectOrModal --> AuthError: "回调异常 (state_invalid / access_denied)"
    AuthError --> RedirectOrModal: "展示明确原因 + 手动点击「重新登录」(禁止自动死循环)"

    Authenticated --> Authenticated: "活跃访问 / 剩余寿命 <50% 自动滑动续期 (Single-Flight 节流)"
    Authenticated --> ForbiddenView: "接口返回 403 (身份有效但缺角色权限)"
    ForbiddenView --> Unauthenticated: "用户点击「切换账号」(prompt=select_account)"

    Authenticated --> ReAuthModal: "接口返回 401 且无法续期 (编辑态冻结页面保草稿)"
    ReAuthModal --> Authenticated: "弹窗重验换票 -> 重放幂等查询 / 提示手动重提写操作"

    Authenticated --> LoggedOut: "主动 POST /logout 或收到 Back-Channel logout_token"
    LoggedOut --> [*]
```

---

## 二、跳转、`returnTo` 安全清洗与防死循环 4 道断路器

### 1. Open Redirect 清洗铁律（`sanitizeReturnTo`）

前后端所有 `return_to` / `redirect_to` 参数必须只放行**单斜杠开头的相对路径**（拒绝 `https://evil.com`、`//evil.com`、`/\evil.com`、`javascript:...` 与控制字符），`@band-auth/server` 已内置同类实现，前端同样应做好清洗：

```ts
// src/lib/return-to.ts
export function sanitizeReturnTo(raw: string | null | undefined, fallback = "/"): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback;
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return fallback;
  try {
    const parsed = new URL(trimmed, "https://app.invalid");
    if (parsed.origin !== "https://app.invalid") return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function buildLoginStartUrl(basePath = "/api/auth", extra?: { prompt?: "login" | "select_account" }): string {
  const current = sanitizeReturnTo(
    `${window.location.pathname}${window.location.search}${window.location.hash}`,
    "/",
  );
  const params = new URLSearchParams({ return_to: current });
  if (extra?.prompt) params.set("prompt", extra.prompt);
  return `${basePath}/start?${params.toString()}`;
}
```

### 2. 防无限重定向死循环 4 道断路器

| 断路器 | 解决的典型故障 | 标准工程实现 |
| :---: | :--- | :--- |
| **断路器 1：首屏 `hasSessionHint` 零 `401` 预判** | 未登录 SPA 打开先发 `/api/me` 触发控制台红字 `401`，或陷入反复重试 | 服务端首屏配置接口调用 `hasSessionCookie(req)`（零 DB 查询）下发布尔值 `hasSessionHint`；前端见到 `hasSessionHint === false` 直接跳过 `/api/me`，按形态决定直跳或保持游客态 |
| **断路器 2：`/callback` 错误中止自动跳转** | 回调带 `?error=access_denied` 或 `state_invalid` 回到首页，前端检测到未登录又立刻自动跳回登录页，形成无限循环 | 前端入口先检查 URL 错误参数或服务端错误标志，命中后**立即停止自动跳转**，渲染平静的错误说明与手动「重新登录」按钮 |
| **断路器 3：严格分流 `401` 与 `403`** | 用户已登录但无权访问某后台（后端返回 `403`），前端误把 `403` 当未登录踢回登录页，SSO 又立刻免登跳回，100% 死循环 | **`401 Unauthorized`** 走重验/重新登录；**`403 Forbidden`** 绝对禁止跳登录页，必须就地展示无权限提示并提供「返回首页」与「切换其他账号（`prompt=select_account`）」 |
| **断路器 4：退出落地 `?logged_out=1` 防反弹** | 纯登录后后台退出成功回到 `/`，前端见到未登录又立刻自动跳回登录页，用户永远退不出去 | `@band-auth/server` 开启 `appendLoggedOutParam: true` 使登出回跳带 `?logged_out=1`；前端检测到该参数后暂停本次自动跳转，展示「您已安全退出 · 重新登录」 |

### 3. `hasSessionHint` + `401 / 403` 分流标准代码范例

#### 服务端首屏配置接口（零 DB 开销输出 `hasSessionHint`）
```ts
// src/routes/bootstrap-config.ts
import { hasSessionCookie } from "@band-auth/server";

export function handleClientAuthConfig(req: Request): Response {
  return Response.json({
    oidcEnabled: true,
    // 仅检查请求头是否携带非空 ba_session Cookie，零 D1/Redis 开销
    hasSessionHint: hasSessionCookie(req, "ba_session"),
  });
}
```

#### 前端统一请求层与 `401 / 403` 分流处理器
```tsx
// src/lib/api-fetch.ts
import { broadcastAuthLifecycleEvent } from "@band-auth/react";

export class ForbiddenAccessError extends Error {
  readonly status = 403;
  constructor(message = "当前账号暂无访问此资源的权限") {
    super(message);
  }
}

export class UnauthorizedSessionError extends Error {
  readonly status = 401;
  constructor(message = "登录状态已过期，请重新验证") {
    super(message);
  }
}

export async function apiFetch<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
  const res = await fetch(input, { credentials: "include", ...init });

  if (res.status === 401) {
    // 广播会话过期信号：工作区页面监听后弹出 <SessionExpiredModal /> 保护未保存草稿
    broadcastAuthLifecycleEvent({ type: "AUTH_SESSION_EXPIRED" });
    throw new UnauthorizedSessionError();
  }

  if (res.status === 403) {
    // 红线：403 绝不跳转登录页，交给视图层就地渲染无权限与“切换账号”按钮
    throw new ForbiddenAccessError();
  }

  if (!res.ok) {
    throw new Error(`请求失败 (${res.status})`);
  }
  return (await res.json()) as T;
}
```

```tsx
// src/components/ForbiddenCard.tsx
import { buildLoginStartUrl } from "../lib/return-to";

export function ForbiddenCard({ reason }: { reason?: string }) {
  return (
    <section role="alert" className="mx-auto max-w-md rounded-lg border p-6 text-center">
      <h2 className="text-base font-semibold">当前账号暂无访问权限</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {reason || "您已登录，但该账号未被授予此工作台的访问角色。"}
      </p>
      <div className="mt-5 flex justify-center gap-3">
        <a href="/" className="rounded-md border px-4 py-2 text-sm">
          返回首页
        </a>
        <a
          href={buildLoginStartUrl("/api/auth", { prompt: "select_account" })}
          className="rounded-md bg-primary px-4 py-2 text-sm text-primary-foreground"
        >
          切换其他账号
        </a>
      </div>
    </section>
  );
}
```

---

## 三、5 层渐进加载与 3 档租户自定义加载态

### 1. 五层渐进标准

1. **第 1 层 · 服务端/边缘零停留判定（`0ms`）**：
   - 纯管理后台受保护路由在 SSR/边缘中间件读取 `HttpOnly` 会话，未登录直接返回 `302 /api/auth/start?return_to=...`，在 HTML/JS 下载前完成跳转；
   - 公开内容站（如 `news.example.com`）优先在首字节 HTML 中直接渲染顶栏「登录」按钮或用户头像，避免 FOUC 闪烁。
2. **第 2 层 · 三道强制时间护栏（`150ms / 300ms / 5000ms`）**：
   - `< 150ms` 内完成的校验保持完全静默（不画任何 loading，零闪屏）；
   - 一旦进入展示态，至少维持 `300ms` 再退出（防止瞬闪频闪）；
   - 超过 `5000ms` 自动切入慢网恢复卡片，渲染单行友好提示 + 高对比「重新检测」「直接前往登录」双按钮，杜绝无限转圈死卡。
3. **第 3 层 · 按场景规定唯一允许的视觉形式**：

| 业务场景 | 标准加载组件 | 严禁出现的反模式 |
| :--- | :--- | :--- |
| **公开内容 / 资讯站** | 正文 `0` 阻塞渲染；顶栏账号位使用固定宽高的 `<AuthHeaderSlot />`（`64px × 32px` 微骨架，零 CLS） | 全屏遮罩或大白框挡住正文 |
| **纯登录后控制台 / SaaS** | 会话核验期间用 `<AppShellSkeleton />`（与侧栏/顶栏同构）；过渡跳转用 `<BrandPageLoader preset="bar" />` | 居中卡片写 `AuthGate`、`Session`、`OIDC` 开发黑话 |
| **站内弹窗 `<SignInModal />`** | 策略等待超 `150ms` 自动呈现 `preset="ring"` 轻量微环，不阻塞页面阅读 | 先画平台默认绿卡片，接口返回后再突变品牌色 |
| **局部表单提交按钮** | 维持按钮宽度不塌陷，切为 `14px` 细环 + 明确动词（`正在登录…` / `正在退出…`）并 `disabled` | 提交时弹出全屏菊花遮罩 |

4. **第 4 层 · 无障碍与减弱动效降级**：
   - 全部加载容器必须具备 `role="status"` 与 `aria-live="polite"`；
   - 自动响应 `@media (prefers-reduced-motion: reduce)` 停用扫光/脉冲动画，保留静态边框与可读提示。
5. **第 5 层 · 租户 3 档渐进自定义加载能力**：
   - **档位 1（零配置保底）**：不配任何参数时默认 `preset: "bar"`（顶部 `2.5px` 租户主色进度条 + 租户 Logo/炭蓝 `#1E293B` 首字母徽章 + 滑轨 + 自然中文提示），绝不回退平台绿锁；
   - **档位 2（控制台无代码配置）**：在管理台「品牌编辑器 → 鉴权等待态配置」选择 `preset`（`"bar" | "skeleton" | "ring"`）、填写 `message`（`≤ 40` 字符纯文本）与开关 `showTopProgress`；
   - **档位 3（SDK `loadingFallback` 插槽深度定制）**：传入自定义 React 节点，同时底层仍强制套用 `150ms / 300ms / 5000ms` 三道护栏（不可绕过）：

```tsx
// 档位 3：自定义品牌骨架插槽（三道时间护栏仍由 SDK 自动兜底）
import { BandAuthProvider, SignInModal } from "@band-auth/react";

export function BrandedAuthShell({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  return (
    <BandAuthProvider
      baseUrl="https://auth.example.com"
      clientId="cs_live_app_xxx"
      loadingFallback={
        <div role="status" aria-live="polite" className="p-6 text-center text-sm text-muted-foreground">
          正在连接安全认证服务…
        </div>
      }
    >
      <SignInModal open={open} onOpenChange={onOpenChange} bffBasePath="/api/auth" />
    </BandAuthProvider>
  );
}
```

---

## 四、无 `<iframe>` JSON OIDC 换票桥与 Safari ITP 跨域指南

### 1. 为什么严禁隐藏 `<iframe>`？

Band Auth 认证端点强制返回 `X-Frame-Options: DENY` 与 `Content-Security-Policy: frame-ancestors 'none'` 以彻底杜绝点击劫持；同时 Safari ITP 与现代浏览器默认拦截跨站第三方 Cookie。因此**严禁使用隐藏 `<iframe>` 做静默换票或续期**。

### 2. 标准无刷新 JSON OIDC 换票桥时序图

当用户在站内弹窗 `<SignInModal />` 或重验弹窗 `<SessionExpiredModal />` 中完成认证后，SDK 内置的 `completeSilentOidcBridge()` 自动执行三步纯 JSON 换票，在**不刷新页面、不丢滚动位置、零 `<iframe>`**的前提下签发业务域 `HttpOnly` BFF 会话 Cookie：

```mermaid
sequenceDiagram
    autonumber
    participant UI as "业务前端 (news.example.com)\n<SignInModal />"
    participant BFF as "业务 BFF (news.example.com)\n@band-auth/server"
    participant IdP as "白标认证域 (auth.example.com)\nBand Auth Worker"

    UI->>IdP: "1. 用户在弹窗内完成密码/OTP/2FA/Passkey 登录 (credentials: include)"
    IdP-->>UI: "Set-Cookie: IdP 同根域会话"
    UI->>BFF: "2. GET /api/auth/start?format=json&return_to=..."
    BFF-->>UI: "200 JSON { ok: true, authorizeUrl, oauthQuery, state } + Set-Cookie: ba_oidc_pending"
    UI->>IdP: "3. GET authorizeUrl (credentials: include, Accept: application/json)"
    IdP-->>UI: "200 JSON { url: 'https://news.example.com/api/auth/callback?code=...&state=...' }"
    Note over UI,IdP: "仅当返回含 sig= 的同意/选号中间态（无 code 且无 error）时\n才调用 client.continueOAuthAuthorization(...)"
    UI->>BFF: "4. GET /api/auth/callback?code=...&state=...&format=json"
    BFF->>IdP: "5. 后端 PKCE code_verifier + client_secret 换票并验签 ID Token"
    IdP-->>BFF: "id_token (含不可变 claims.sub 与 sid)"
    BFF-->>UI: "200 JSON { ok: true, authenticated: true, user } + Set-Cookie: ba_session (HttpOnly)"
    UI->>UI: "6. 关闭弹窗、刷新顶栏、BroadcastChannel 广播 AUTH_LOGIN"
```

> **⚠️ 重要安全提示**：**Headless 租户切勿把 `BFF /start?format=json` 返回的未签名 `oauthQuery` 直接发往 `/oauth2/continue`**！`oauthQuery` 不带服务端 HMAC `sig=` 签名，直接传给 `client.continueOAuthAuthorization()` 会被 `/oauth2/continue` 拒收并报错 `invalid_signature`。弹窗/BFF 桥接必须携带 `credentials: "include"` 与 `Accept: application/json` 直接请求 `GET authorizeUrl` 取回带 `code` 的回调地址。

#### 弹窗与重验回跳的 `<BandAuthProvider>` 延迟挂载激活规则（`?ba_popup=1` / `?reauth_complete=1`）

在 `<SignInModal />` 社交登录弹窗或 `<SessionExpiredModal />` 重验弹窗流程中，弹窗窗口完成认证后会回跳至宿主站同源地址并附带 `?ba_popup=1` 或 `?reauth_complete=1`。`<BandAuthProvider>` 挂载后会自动识别这些回跳参数，通过 `BroadcastChannel("band-auth-lifecycle")` 广播 `AUTH_LOGIN` 通知原标签页刷新会话、清理 URL 参数并自动关闭弹窗。

- **延迟挂载激活铁律**：如果宿主应用为减少游客态首屏开销而延迟挂载 `<BandAuthProvider>`（例如仅在用户点击「登录」或触发重验时才挂载），宿主入口**必须**在页面加载时检测 `window.location.search` 是否包含 `ba_popup=1` 或 `reauth_complete=1`；只要命中任一参数，**必须立即激活并挂载 `<BandAuthProvider>`**。否则弹窗回调页不会执行收尾逻辑，原标签页收不到 `AUTH_LOGIN` 广播，且弹窗无法自动关闭。

#### 易混参数对照：`oauth_query`（自定义登录页）vs `authorizeUrl`（BFF JSON 桥接）

| 对比维度 | IdP 重定向到自定义页的已签名 `oauth_query` | 弹窗 BFF `/start?format=json` 的 `authorizeUrl` |
| :--- | :--- | :--- |
| **来源** | 浏览器访问 `/oauth2/authorize` 未登录时，由 IdP `302` 重定向至 `customLoginUrl?oauth_query=...` 下发 | 业务后端 `@band-auth/server` `/api/auth/start?format=json` 生成并返回的 JSON 字段 |
| **是否带服务端签名 `sig=`** | **是**（由 IdP 使用服务端密钥做 HMAC 签名与防篡改校验） | **否**（`authorizeUrl` 是标准 OIDC 授权端点 URL，附带的 `oauthQuery` 仅是未签名查询串） |
| **登录完成后的下一步调用** | 调用 `client.continueOAuthAuthorization(oauthQuery)`（内部 `POST /oauth2/continue`）取回回调 URL | 浏览器携带 `credentials: "include"` 与 `Accept: application/json` 直接 `GET authorizeUrl`；仅当返回含 `sig=` 的中间态 URL 时才调 `continueOAuthAuthorization` |
| **适用形态** | 形态 D（Headless 自建登录页）或形态 B 外置回调页 | 形态 C（`<SignInModal />`）与形态 B（站内嵌入调用 `completeSilentOidcBridge`） |

### 3. 同根子域直连 vs 跨根域同源反代对照

| 部署拓扑 | 示例域名 | Safari ITP 兼容性 | 必须配置项 |
| :--- | :--- | :--- | :--- |
| **同根子域直连（推荐）** | 业务 `https://news.example.com`<br>认证 `https://auth.example.com` | **原生放行**（同 eTLD+1 属于 `Same-Site`） | 控制台将 `https://news.example.com` 加入 `allowedCorsOrigins`，并用 `npx band-auth-selfcheck --origin` 验证通过 |
| **跨根域同源反代** | 业务 `https://portal.other-brand.org`<br>认证 `https://auth.example.com` | **经反代后转为同源放行** | 业务服务端挂载 `@band-auth/hono` `authProxy()` 或 `@band-auth/next` `createNextAuthProxy()` 转发 `/api/idp/*`，前端 `baseUrl` 指向 `${window.location.origin}/api/idp` |

```ts
// 跨根域同源反代示例（Hono / Cloudflare Workers）
import { Hono } from "hono";
import { authProxy } from "@band-auth/hono";

const app = new Hono();
app.all(
  "/api/idp/*",
  authProxy({
    targetBaseUrl: "https://auth.example.com",
    prefix: "/api/idp",
    // 内置路径穿越阻断、转发头剥离与 Set-Cookie Domain/Path 归一化
  }),
);
```

---

## 五、BFF 滑动续期与编辑态 `<SessionExpiredModal />` 无损保护

### 1. 为什么禁用 OAuth `refresh_token`，改用 BFF 滑动会话？

Band Auth 协议护栏强制禁用 `refresh_token` 与 `offline_access`（防长期高权限刷新令牌泄漏面）。长会话无感续期由 **`@band-auth/server` 的 BFF 服务端会话存储（`ServerSessionStore`）** 承载，并具备：
- **双过期上限**：空闲超时 `idleTtlSec` + 绝对过期上限 `absoluteTtlSec`（到达绝对上限后严格拒绝续期，强制重新认证）；
- **Single-Flight 并发写节流**：同一用户单页并发 10 笔 API 请求同时命中续期窗口（默认剩余寿命 `< 50%`）时，按 `sid` 在进程内合并为 **1 次**存储写入，并遵守 `minWriteIntervalSec`（默认 `60s`）写节流；
- **秒级联动踢下线**：通过 `Back-Channel Logout` 按 `sid` / `sub` 立即吊销。

### 2. 行业推荐默认时长配置

| 凭证 / 会话层级 | 普通内容 / SaaS 应用 | 高敏管理后台 | 说明 |
| :--- | :--- | :--- | :--- |
| OIDC 一次性授权码（`code`） | 60–300 秒（单次即焚） | 60 秒（单次即焚） | 强制绑定 PKCE `S256`、`state`、`nonce` |
| 业务 BFF 会话（`ba_session`） | 空闲 `7 天` / 绝对 `30 天` | 空闲 `8 小时` / 绝对 `7 天` | 服务端 `sessionStore` 持久化，支持滑动续期 |
| 高敏操作 Step-Up 窗口 | — | `5 分钟` | 改密、解绑 2FA、删站点、轮换密钥独立核验 |

### 3. 编辑态无损草稿保护（幂等查询自动重试 vs 写操作安全恢复）

> **铁律**：当用户正在编辑文章、配置参数或填写长表单时遭遇无法续期的 `401`，**严禁执行 `window.location.replace('/login')` 整页跳走**；同时对于非幂等写请求（`POST / PUT / DELETE` 或流式 `FormData` 上传），**严禁在底层拦截器盲目自动重放**，防止流锁定异常或重复创建/扣款。
>
> `<SessionExpiredModal />` 默认开启 `showRecoveryNotice={true}`：重验成功并执行 `retryIdempotentQuery` / `onRecovered` 后，组件会自动在视口右下角（移动端贴底）呈现可手动关闭的非阻塞绿色恢复横幅，不遮挡页面顶部导航栏（`身份已恢复，草稿完好保留，请再次点击提交保存`），无需业务方手写提示条（若需完全自定义通知样式，可传入 `showRecoveryNotice={false}` 并配合 `onRecovered` 实现）。

```tsx
// src/components/ArticleEditor.tsx
import { useState } from "react";
import { SessionExpiredModal } from "@band-auth/react";
import { UnauthorizedSessionError, apiFetch } from "../lib/api-fetch";

export function ArticleEditor({ articleId }: { articleId: string }) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [expiredOpen, setExpiredOpen] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // 只读幂等查询：弹窗重验成功后可安全自动重放
  const reloadPreview = async () => {
    await apiFetch(`/api/articles/${articleId}/preview`);
  };

  // 非幂等写操作：遇到 401 冻结草稿并弹出重验，恢复后由用户手动再次点击提交
  const handleSave = async () => {
    setSaving(true);
    setRecoveryNotice(null);
    try {
      await apiFetch(`/api/articles/${articleId}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title, body }),
      });
    } catch (err) {
      if (err instanceof UnauthorizedSessionError) {
        setExpiredOpen(true);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      {recoveryNotice && (
        <div role="status" className="mb-3 rounded border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm">
          {recoveryNotice}
        </div>
      )}
      <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="文章标题" />
      <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="正文草稿…" />
      <button type="button" disabled={saving || expiredOpen} onClick={handleSave}>
        {saving ? "正在保存…" : "保存草稿"}
      </button>

      <SessionExpiredModal
        open={expiredOpen}
        onOpenChange={setExpiredOpen}
        bffBasePath="/api/auth"
        retryIdempotentQuery={reloadPreview}
        onRecovered={() => {
          // 保留 title/body 内存草稿，仅解除禁用态并提示用户确认重提写操作
          setRecoveryNotice("身份已恢复，请再次点击「保存草稿」提交修改。");
        }}
      />
    </div>
  );
}
```

---

## 六、防 CSRF 登出与 Back-Channel 强制下线

### 1. 主动登出 5 步闭环

1. 前端点击退出必须发 **`POST /api/auth/logout`**（`@band-auth/server` 默认拒绝 `GET /logout`，并校验 `Sec-Fetch-Site` 与 `Origin` 防跨站登出 CSRF）；
2. 业务服务端删除 `sessionStore` 中的会话并下发 `Set-Cookie: ba_session=; Max-Age=0`；
3. 前端清空本地状态树，并通过 `BroadcastChannel("band-auth-lifecycle")` 广播 `AUTH_LOGOUT`；
4. 服务端携带 `id_token_hint` 与白名单校验通过的 `post_logout_redirect_uri` 跳转 `<issuer>/oauth2/end-session` 完成单点全局登出；
5. 纯登录后站点启用 `appendLoggedOutParam: true`，回跳落地至 `/?logged_out=1`，前端识别后停留于平静已退出态，不触发反弹直跳。

```ts
// 前端安全退出函数（表单 POST 提交以兼容 302 跳转到 OIDC end-session 端点）
import { broadcastAuthLifecycleEvent } from "@band-auth/react";

export function performSafeLogout(logoutEndpoint = "/api/auth/logout"): void {
  // 1. 立刻通知同域其他标签页清理内存与轮询
  broadcastAuthLifecycleEvent({ type: "AUTH_LOGOUT" });

  // 2. 通过同源 POST 表单提交触发服务端清会话 + OIDC 全局登出 302
  const form = document.createElement("form");
  form.method = "POST";
  form.action = logoutEndpoint;
  document.body.appendChild(form);
  form.submit();
}
```

### 2. Back-Channel Logout 强制下线（必接）

当管理员封禁账号、用户改密或在安全中心点「踢出所有设备」时，Band Auth 会异步 `POST` 至应用登记的 `backchannel_logout_uri`：
- 必须调用 `@band-auth/server` 的 `backchannel` 处理器（或 `@band-auth/oidc-client` 的 `verifyLogoutToken`）验签 `logout_token`、`iss`、`aud` 与 `events`；
- 必须检查 `jti` 幂等防重放（已处理的 `jti` 直接返回 `200`）；
- 按 `sid`（单设备）或 `sub`（全设备）立即吊销本地 `sessionStore` 会话，**5 秒内返回 `HTTP 200` + `Cache-Control: no-store`**。

---

## 七、`BroadcastChannel("band-auth-lifecycle")` 多标签页防串号

浏览器同一域名下同时打开多个标签页时，若用户在标签页 A 退出或切换账号，标签页 B 继续使用旧状态提交表单会造成严重的数据串号。

`@band-auth/react` 内置跨标签页生命周期通道（通道名固定为 `"band-auth-lifecycle"`，在不支持 `BroadcastChannel` 的旧环境自动降级为 `window.addEventListener("storage", ...)`，并内置 `tabId` 自过滤防回环）：

| 事件类型 | 触发时机 | 其他标签页标准响应动作 |
| :--- | :--- | :--- |
| `AUTH_LOGIN` | 任意标签页完成登录或弹窗重验 | 静默刷新自身 `/api/auth/session`，若开着登录弹窗则自动关闭 |
| `AUTH_LOGOUT` | 任意标签页触发主动退出 | 立即清空本地用户状态、停止后台轮询，切至未登录态或 `?logged_out=1` |
| `AUTH_SESSION_EXPIRED` | 任意标签页遭遇不可续期 `401` | 同步切入 `<SessionExpiredModal />` 重验态，暂停后台轮询防报错刷屏 |
| `AUTH_ACCOUNT_SWITCHED` | 任意标签页检测到 `claims.sub` 变更 | **强制清空前端查询缓存与表单缓存（或整页刷新）**，杜绝把账号 A 的草稿提交给账号 B |

```tsx
// src/hooks/use-sync-tenant-session.ts
import { useEffect, useRef } from "react";
import { broadcastAuthLifecycleEvent, useAuthLifecycleChannel } from "@band-auth/react";

export function useSyncTenantSession({
  currentSub,
  onReloadSession,
  onClearLocalCache,
  onOpenExpiredModal,
}: {
  currentSub: string | null;
  onReloadSession: () => Promise<void>;
  onClearLocalCache: () => void;
  onOpenExpiredModal: () => void;
}) {
  const prevSubRef = useRef<string | null>(currentSub);

  // 检测当前标签页内是否发生了 sub 切换，主动通知其他标签页防串号
  useEffect(() => {
    if (prevSubRef.current && currentSub && prevSubRef.current !== currentSub) {
      broadcastAuthLifecycleEvent({
        type: "AUTH_ACCOUNT_SWITCHED",
        sub: currentSub,
      });
    }
    prevSubRef.current = currentSub;
  }, [currentSub]);

  useAuthLifecycleChannel({
    onLogin: () => {
      void onReloadSession();
    },
    onLogout: () => {
      onClearLocalCache();
      void onReloadSession();
    },
    onSessionExpired: () => {
      onOpenExpiredModal();
    },
    onAccountSwitched: () => {
      onClearLocalCache();
      window.location.reload();
    },
  });
}
```

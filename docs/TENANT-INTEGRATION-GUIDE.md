# Band Auth 租户接入完整指南（10 分钟开箱即用手册）

面向接入 Band Auth 的**租户管理员与接入端工程师**。按本文的「**选型决策 → 控制台 4 步准备 → 复制即用代码 → 自检上线**」四步顺序操作，只需替换环境变量即可在 **10 分钟内** 跑通生产级、全白标的认证闭环。

> **配套权威文档导航**：
> - 认证全生命周期、防死循环、`401/403` 分流、渐进加载、JSON 换票桥与多标签页同步规范：[TENANT-AUTH-LIFECYCLE.md](./TENANT-AUTH-LIFECYCLE.md)
> - 服务端 SDK（`@band-auth/server`）与 Astro / Hono / Cloudflare Pages / Next.js 适配器：[SERVER-SDK.md](./SERVER-SDK.md)
> - React 嵌入式组件与弹窗、生命周期同步 Hooks：[`sdks/react/README.md`](../sdks/react/README.md) · [USER-MANAGEMENT-UI-GUIDE.md](./USER-MANAGEMENT-UI-GUIDE.md)
> - 底层 OIDC 协议参数与错误码：[TENANT-INTEGRATION-v1.md](./TENANT-INTEGRATION-v1.md) · 无头 API 明细：[HEADLESS-API.md](./HEADLESS-API.md)

---

## 一、第一步：选择两种标准接入方案之一

Band Auth 为租户应用提供**两套标准接入方案**，品牌、登录策略、安全能力（Passkey / Turnstile / 2FA / 多标签页同步）完全一致，差别只在页面由谁渲染：

| 维度 | 方案一 · SDK 完整内置流程（`@band-auth/react`） | 方案二 · 认证托管页（Hosted Pages） |
| :--- | :--- | :--- |
| **页面归属** | 页面/弹窗渲染在租户应用内，SDK 内置完整表单与状态机 | 页面由 Band Auth 门户托管，租户应用跳转/302 到托管页 |
| **覆盖流程** | 登录、注册、找回密码、重置密码、邮箱验证回调、邮箱/手机 OTP、免密链接、SSO、Passkey、2FA、Turnstile、会话过期重验 | 登录、注册、找回密码、重置密码、邮箱验证、授权确认、设备码授权、选择账号、账号自助中心 |
| **推荐容器** | 站内嵌入 `<AuthView />`（独立路由或页面内嵌），或原地弹窗 `<SignInModal />` | 服务端使用 `@band-auth/server` 发起/接收 OIDC，认证页直接落到租户白标托管页 |
| **前端开发量** | 约 15–30 行组件与路由接线；无需自行实现任何认证表单 | **0 行登录页代码**，仅需服务端 BFF 路由与受保护路由跳转 |
| **跨域要求** | 浏览器跨域请求认证域时需在应用登记精确 `allowedCorsOrigins`；同域 `/api/auth` 反代或同源 BFF 不需要 | 服务端跳转与回调，无需浏览器跨域配置 |
| **品牌与文案** | 读取租户 `branding`、`copy`、`appearance`、`localization`，与托管页使用同一套配置 | 读取租户 `branding`、`copy`、`legalLinks`、`loading`（边缘注入首包） |
| **适合场景** | React 应用希望登录/注册/找回等与业务 UI 一体，或公开内容站使用原地弹窗 | 管理后台、SaaS 工作台、快速上线或不想维护任何登录页代码的应用 |

```mermaid
flowchart TD
  Start["你要接入的租户应用是什么形态？"] --> Q{"需要登录/注册/找回等页面\n渲染在自己的应用内吗？"}
  Q -- "否（最快上线、零前端认证页面维护）" --> Hosted["方案二 · 认证托管页\n服务端 302 跳转白标托管页 + BFF 会话"]
  Q -- "是（React 应用）" --> Q2{"希望页面如何呈现？"}
  Q2 -- "独立路由或页内嵌" --> Embedded["方案一 · SDK 内嵌完整流程\n@band-auth/react <AuthView /> + 各认证路由"]
  Q2 -- "当前页面原地弹窗" --> Modal["方案一 · SDK 弹窗完整流程\n@band-auth/react <SignInModal />"]
```

> **说明**：`@band-auth/web`（无 React 的 Web Component 弹窗）与 `@band-auth/js`（完全自绘 Headless）作为扩展能力仍然保留，适用于无法使用 React 或要求 100% 自绘 UI 的特殊场景；常规租户应用优先在以上两套标准方案中选择。

### 方案二托管页清单与切换方式

- 使用自定义认证域名（如 `https://auth.example.com`）时，托管页默认路径如下（兜底路径 `/t/{tenant}` 下增加相同前缀）：

| 托管页 | 路径 | 说明 |
| :--- | :--- | :--- |
| 登录 | `/login` | 支持密码/验证码/OTP/免密/SSO/Passkey/2FA/匿名试用等策略 |
| 注册 | `/sign-up` | 跟随用户池 `signupEnabled`，注册后进入邮箱验证流程 |
| 找回密码 | `/forgot-password` | 发送重置邮件，回跳 `/reset-password?token=...` |
| 重置密码 | `/reset-password` | 校验 `token` 并设置新密码 |
| 邮箱验证 | `/verify-email` | 校验回调 `token`，支持重发验证邮件 |
| 授权确认 | `/consent` | OAuth 2.0 / OIDC 授权同意 |
| 设备授权 | `/device` | RFC 8628 设备码确认 |
| 选择账号 | `/select-account` | `prompt=select_account` 多账号切换 |
| 账号自助中心 | `/account` | 资料、安全、会话、授权站点与注销 |

- 应用配置中的 `loginUiMode`（`hosted` / `embedded` / `custom`）、`customLoginUrl`、`customAccountUrl` 决定应用使用的登录界面；**账号中心界面由独立的 `accountUiMode`（`hosted` / `embedded` / `custom`）控制**，与登录界面解耦——你可以登录走托管页、账号中心走自建页，反之亦然。`siteUrl` 登记业务站首页，用于账号中心顶栏的「返回网站」按钮。默认 `hosted` 即使用上述托管页。托管页与 SDK 共用同一套 `branding`、`copy`、`loading` 与 `legalLinks` 配置，不需要在应用侧写死任何颜色、图标、标题或链接。详见 [第八节](#八账号中心界面模式与返回网站accountuimode--customaccounturl--siteurl)。
- 托管页模式无需在前端安装登录组件；按下方「方案二」配置服务端 BFF 路由即可。

---

## 二、核心概念：平台 → 租户 → 用户池 → 应用

Band Auth 采用四层多租户隔离架构（[ADR-004](./adr/ADR-004-user-pools.md)）：

| 层级 | 作用 | 例子 |
| :--- | :--- | :--- |
| **租户（Tenant）** | 你的组织与管理边界，集中管理域名、品牌与账号池 | 某个公司、独立产品线团队 |
| **用户池（User Pool）** | **账号与会话的隔离边界**：同池邮箱唯一、密码通用；不同池彻底隔离 | `main` 主池（旗下 3 个站点共享）、`partner` 独立池 |
| **应用（Site / Client）** | 你的单个网站或后台，归属唯一用户池，拥有独立 `client_id` / `client_secret` | 官网、资讯站、SaaS 控制台 |

### 选共享用户池还是独立用户池？
- **多站共享账号与免登 SSO**：将多个应用挂在同一个用户池下（默认主池 `main`）。同池站点若共用**同一根域名**的认证域（如 `app.example.com` 与 `news.example.com` 共用 `auth.example.com`），浏览器自动享受同池免输密码 SSO；
- **业务账号彻底隔离**：新建应用时选择「**新建独立用户池**」，即使同一自然人在主池注册过，在新池也完全独立；
- **锁定规则**：应用一旦产生授权用户记录或会话，接口与控制台会锁定切池操作（返回 `409 Conflict`），请在上线前确认分池规划。

---

## 三、控制台 4 步准备（管理员视角）

登录平台控制台 `/admin/`（首次登录按安全基线强制绑定 2FA TOTP，高危写操作需 5 分钟 Step-Up 验证）：

### 第 1 步：确认或创建用户池
在「租户管理 → 用户池」检查默认主池 `main`：
- **终端用户自助注册（`signupEnabled`）**：新建池默认关闭（仅管理员建号）。面向公众开放注册的站点请显式开启；
- **`subScope`**：
  - `pool`（默认，推荐）：同池多应用拿到相同的不可变用户标识 `claims.sub`，天然打通账号体系；
  - `app`：每个应用拿到互不相同的定向 `sub`（适合多站间需要匿名的场景）。

### 第 2 步：选择认证入口（自定义域名 vs 兜底路径）

| 接入入口 | 示例地址（即业务侧 `OIDC_ISSUER`） | 适用范围与能力边界 |
| :--- | :--- | :--- |
| **自定义域名（正式生产推荐）** | `https://auth.example.com` | **终端用户对平台零感知**；支持全部 两种标准接入方案、Passkey、站内弹窗 `<SignInModal />` 与同根域自动 SSO |
| **平台兜底路径（快速试用/零 DNS）** | `https://auth.example.com/t/{tenant}`（或指定池 `/t/{tenant}/{pool}`） | 零 DNS 配置即开即用；**仅限形态 A 托管页**，默认关闭 Passkey（避免共享域混淆凭证） |

**自定义域名绑定 3 步走（控制台「域名管理」）：**
1. 填写子域名（如 `auth.example.com`）并绑定到目标用户池；
2. 按控制台展示的 **CNAME** 与 **TXT 所有权校验记录** 添加解析（使用 Cloudflare DNS 时先保持灰云 DNS-only 完成 SaaS 校验）；
3. 等待主机状态与 SSL 证书均为 `active` 即正式生效。

> **Cloudflare `Service Binding` 同账号内网直连规范**：
> 当同账号下的业务 Cloudflare Worker 通过 `Service Binding`（例如在自定义 `fetch` 中调用 `env.AUTH_SERVICE.fetch(url, init)`）直连认证服务时，**请求 URL 仍必须保留租户自定义认证域名的完整 Origin / Hostname（如 `https://auth.example.com/...`）**，切勿改写为占位域名或剥离 `Host`——平台网关依赖该自定义域名将请求路由至对应的隔离用户池，否则将触发 `404` 或 `403 POOL_MISMATCH`。

### 第 3 步：配置白标品牌与加载等待态
在「品牌编辑器」配置**用户池默认品牌**（所有应用自动继承）或**单应用覆盖品牌**，右侧可实时切换预览「登录表单 / 等待加载态 / 5 秒慢网兜底」：

#### 平台最低视觉基线承诺（零配置保底）
哪怕你**什么都不填**（未传 `primaryColor`、`logoUrl`、`faviconUrl`、`copy`、`loading`），Band Auth 在所有租户域、兜底路径、以及携带具体应用 `client_id` 的授权入口也强制履行以下保底承诺：
1. **默认隐藏平台品牌（`hidePlatformBrand: true`）**：首包 HTML 边缘注入，页面标题、主图标、标签页 Favicon 与 `/favicon.ico` **0% 泄露平台名称与平台绿锁**；
2. **高对比中性炭蓝保底主色**：未配置主色时自动采用炭蓝 `#1E293B` 配纯白前景（对比度 `> 12:1`；暗色模式自动反转为 `#E2E8F0` 配 `#0F172A`）；
3. **自动首字母几何徽章 + Favicon 同步**：安全提取租户品牌名首字符生成微圆角单色 SVG 徽章，同步输出为页面图标与 `<link rel="icon">`；
4. **默认 `preset: "bar"` 渐进加载态**：顶部 `2.5px` 主色进度条 + 租户微标 + 滑轨 + 自然中文提示，并强制内置 `150ms` 防闪、`300ms` 防频闪与 `5000ms` 慢网恢复双按钮。

#### 白标与加载态完整定制清单

| 配置字段（`brandingJson`） | 作用与默认值 | 推荐做法 |
| :--- | :--- | :--- |
| `brandName` | 显示在登录卡标题与 `<title>`（默认取应用名/租户名） | 填简短产品名，如 `Acme Cloud` |
| `logoUrl` / `darkLogoUrl` | 亮/暗双模式主图标（SVG 或 PNG，`https://`） | 暗色模式建议单独配高对比浅色 Logo |
| `faviconUrl` | 浏览器标签页 Favicon（缺省自动回落 `logoUrl` → 首字母 SVG） | 上传方形透明背景图标，边缘首包同步注入 |
| `primaryColor` | 品牌主色（Hex，如 `#C2410C`）；暗色模式自动保证 WCAG AA `≥ 4.5:1` | 与你的主站品牌色一致 |
| `borderRadius` | 组件全局圆角（默认 `8px`，遵循 `--idp-radius` / `--radius`） | 如金融终端站可设为 `2px` 保持锐利边框 |
| `darkMode` | `"auto"`（跟随系统/宿主 `.dark`）/ `"light"` / `"dark"` | 内容站推荐 `"auto"` |
| `legalLinks` | `{ termsUrl, privacyUrl }`，自动渲染并内收于登录卡片底部 | 面向公众站点务必补全协议链接 |
| `copy` | 标题/副标题/页脚文案变量：`loginTitle`、`loginSubtitle`、`signUpTitle`、`signUpSubtitle`、`forgotPasswordTitle`、`forgotPasswordSubtitle`、`resetPasswordTitle`、`resetPasswordSubtitle`、`verifyEmailTitle`、`verifyEmailSubtitle`、`footerText` | 不填则按当前语言回退默认文案；填写后 SDK 与托管页同步读取，禁止硬编码 |
| `theme` | ThemeSpec v1：`schemaVersion`、`mode`、`preset`、`color` / `colorDark`（语义色含 `warning`）、`radius`、`font`、`density`、`shadow`、`layout`（控件高度/字号/间距/最大宽度） | 与 `@band-auth/js/theme`、SDK 表单、弹窗、门户共用同一解析器，详见 [第九节](#九主题规范-themespec-v1) |
| `loading.preset` | `"bar"`（默认品牌滑轨）\| `"skeleton"`（同构表单骨架）\| `"ring"`（弹窗微环） | 后台选 `bar` 或 `skeleton`，弹窗站选 `ring` |
| `loading.message` | 自定义等待提示（纯文本 `≤ 40` 字符，缺省自动用自然中文） | 用自然人话，如 `正在加载登录选项…` |
| `loading.showTopProgress` | 是否显示顶部 `2.5px` 品牌主色进度条（默认 `true`） | 托管页/后台建议开启 |

### 第 4 步：创建应用并配置策略与跨域白名单
1. 在「新建应用」填写 `redirect_uri`（生产必须 `https://`，同应用所有回调必须共享同一主机名）、`post_logout_redirect_uri` 与 `backchannel_logout_uri`。其中 `post_logout_redirect_uri` 必须与已登记的 `postLogoutRedirectUris` 中某一项逐字符完全一致，例如根路径 `/` 与 `/console` 是两个独立回调，不能互相覆盖；
2. 确认登录方式策略：平台默认启用 `email_password`，按需开启 `username_password`、`email_otp`、`phone_otp`、社交登录或 Passkey（`magic_link` 默认关闭，即使开启也会自动收敛至底部次要区，不会干扰主 Tab）；
3. **跨域白名单（`allowedCorsOrigins`，仅方案一 SDK 浏览器跨域需要）**：**方案二（服务端 `302` 托管页直跳）无需配置 CORS / `allowedCorsOrigins`**；仅当接入**方案一 SDK（存在浏览器跨域请求认证域）**时，才需在应用详情把业务前端的精确 Origin（如 `https://news.example.com` 或 `https://app.example.com`，**不含尾部斜杠与路径**）加入 `allowedCorsOrigins`。白名单按用户池聚合：同一用户池下所有 active 站点登记的 Origin 会共同生效，只登记确需浏览器跨域调用的来源；
4. 保存后立刻将一次性展示的 `client_id` 与 `client_secret` 存入服务端环境变量（`client_secret` 仅存哈希，严禁写入前端产物）。

> **小提示**：应用详情抽屉的「**快速接入**」标签页已按下方 4 种形态自动填好你的真实 `issuer`、`clientId` 与 `redirectUri`，并生成对应的安装命令、`.env` 与 `npx band-auth-selfcheck` 自检指令，可直接一键复制。

---

## 开箱即用五件套（安装、样式、环境、建表与自检）

在复制业务代码前，先按你选定的形态备齐以下五件套：

### 1. 两种标准方案依赖安装表

| 接入方案 | 前端安装依赖 | 服务端安装依赖 | 说明 |
| :--- | :--- | :--- | :--- |
| **方案一 · SDK 完整内置流程（`@band-auth/react`）** | `@band-auth/react` | `@band-auth/server` + 框架适配器（`@band-auth/hono` / `@band-auth/next` / `@band-auth/astro` / `@band-auth/pages`） | 内嵌 `<AuthView />` 或弹窗 `<SignInModal />`，内置登录/注册/找回/重置/验证邮箱等完整流程 |
| **方案二 · 认证托管页（`hosted`）** | **无需安装** | `@band-auth/server` + 框架适配器 | 0 行前端认证代码，服务端 `302` 直跳租户白标托管页 |
| 扩展 · 无 React 弹窗 Web Component | `@band-auth/web` | `@band-auth/server` + 对应框架适配器（如 `@band-auth/astro`） | `<band-auth-signin-modal>` 或 `mountBandAuthModal`，Shadow DOM 隔离、按需加载，示例见 `examples/astro-modal`（SSR + Cloudflare D1 + Hybrid）与 `examples/astro-modal-static`（纯静态 + 同源 BFF 反代 + View Transitions）。`@band-auth/web` 导入不访问 `window`，SSR/构建期安全；纯静态站点需同源 `/api/auth` 反代，Astro `<ClientRouter />` 导航后需按生命周期销毁/重挂弹窗 |
| 扩展 · Headless 自建 UI | `@band-auth/js` | 跨根域反代用 `@band-auth/hono` / `@band-auth/next`（需 BFF 会话再加 `@band-auth/server`） | 完全自绘表单，配合 `oauth_query` 或同源反代 |

```bash
# 方案二（以 Hono / Workers 为例）：
pnpm add @band-auth/server @band-auth/hono hono

# 方案一（React 前端 + 服务端 BFF）：
pnpm add @band-auth/react @band-auth/server @band-auth/hono hono

# 扩展 · Headless 自建 UI：
pnpm add @band-auth/js @band-auth/hono hono
```

### 2. React `>= 18` Peer、Next.js App Router `"use client"` 与样式隔离

- **React Peer 兼容**：`@band-auth/react` 声明 `"react": ">=18"` 与 `"react-dom": ">=18"`，兼容 **React 18 与 React 19**；
- **Next.js App Router 原生兼容**：`@band-auth/react`（含 `@band-auth/react/admin`）打包产物首行已内置 `"use client";`，可在 Next.js App Router 客户端组件直接导入，无需手写额外包装；
- **样式引入与容器作用域隔离**：务必在应用入口引入组件样式表：
  ```ts
  import "@band-auth/react/styles.css";
  ```
  该样式表基于 Tailwind v4 `ba:` 前缀编译，并全部隔离在 `.band-auth` 容器作用域内（`<BandAuthProvider>` 自动包裹），不会覆盖宿主站点的全局 CSS Reset 或按钮/排版样式。

### 3. `.env.example` 模板与高熵密钥生成

```env
# ===== 服务端 BFF（严禁泄露至前端产物）=====
APP_ORIGIN=https://app.example.com
OIDC_ISSUER=https://auth.example.com
OIDC_CLIENT_ID=cs_live_app_xxx
OIDC_CLIENT_SECRET=replace_with_client_secret
# 使用下方 openssl 命令生成 >= 32 字节高熵密钥：
COOKIE_SECRET=replace_with_32_byte_base64_secret

# ===== 浏览器前端（仅形态 B / C / D 需要，公开参数）=====
VITE_OIDC_BASE_URL=https://auth.example.com
VITE_OIDC_CLIENT_ID=cs_live_app_xxx
# Next.js 客户端请改用 NEXT_PUBLIC_OIDC_BASE_URL / NEXT_PUBLIC_OIDC_CLIENT_ID
```

生成 `COOKIE_SECRET`（至少 32 字节随机熵）：
```bash
openssl rand -base64 32
```

### 4. Cloudflare D1 会话存储建表命令

若服务端使用 `@band-auth/server` 的 `d1SessionStore(env.DB)` 持久化会话与 Back-Channel Logout `jti` 防重放表，部署前执行随包 SQL 初始化：

```bash
npx wrangler d1 execute <DB> --file=node_modules/@band-auth/server/sql/session-store.sql
```

### 5. 接入前一键自检命令

`@band-auth/server` 随包交付 `band-auth-selfcheck` CLI，在启动业务开发前先一键核验 18 项平台侧只读指标：

```bash
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_app_xxx \
  --redirect-uri https://app.example.com/api/auth/callback \
  --origin https://app.example.com
```

---

## 四、两种标准接入方案：10 分钟复制即用代码

> 无论采用哪种方案，**令牌交换、ID Token 验签与业务会话签发必须由你的服务端 BFF 完成**，严禁把 `client_secret` 暴露到浏览器。

### 方案二 · 认证托管页：服务端挂载 BFF + 302 直跳托管页

托管页覆盖登录、注册、找回密码、重置密码、邮箱验证、授权确认、设备授权等全部认证页面，应用侧无需安装 React 或维护任何登录页代码。下面是服务端接入代码（即原「形态 A」托管页直跳）。托管页的品牌与文案统一在租户后台配置 `branding` / `copy` / `loading` / `legalLinks`，配置字段见上文第 3 步与下表。

#### 托管页模式（`hosted`）直跳配置

```ts
// 应用配置示例：使用平台白标托管页（默认），或由平台按需配置 customLoginUrl
// loginUiMode: "hosted" | "custom"
// customLoginUrl: "https://app.example.com/custom-login"（仅在 custom 模式启用）
```

### 方案二 · 服务端 BFF 路由与 302 直跳（托管页直跳示例）



**适用**：`console.example.com` 这类打开即需登录的后台。**零登录页开发、零中间跳转卡、边缘 0ms 首包白标直出**。

#### 1. 服务端挂载 5 条标准认证路由（`@band-auth/server`）
```ts
// src/lib/auth.ts（适用于 Hono / Astro / Pages / Next / Node 20+）
import { createBandAuthHandlers, d1SessionStore } from "@band-auth/server";

export function createConsoleAuth(env: {
  OIDC_ISSUER: string;       // 例如 https://auth.example.com
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  APP_ORIGIN: string;        // 例如 https://console.example.com
  COOKIE_SECRET: string;     // >= 32 位高熵随机密钥
  DB: D1Database;
}) {
  return createBandAuthHandlers({
    issuer: env.OIDC_ISSUER,
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    redirectUri: `${env.APP_ORIGIN}/api/auth/callback`,
    postLogoutRedirectUri: `${env.APP_ORIGIN}/`,
    cookieSecret: env.COOKIE_SECRET,
    sessionStore: d1SessionStore(env.DB),
    // 退出后自动附带 ?logged_out=1，阻断“刚退出又被自动直跳回登录页”
    appendLoggedOutParam: true,
    // 高敏管理后台推荐：空闲 8 小时 / 绝对上限 7 天滑动续期（内置 Single-Flight 写节流）
    slidingSession: {
      enabled: true,
      idleTtlSec: 8 * 3600,
      absoluteTtlSec: 7 * 24 * 3600,
      renewThresholdRatio: 0.5,
      minWriteIntervalSec: 60,
    },
  });
}
```

#### 2. 受保护路由在服务端直接 `302` 直跳（0ms 停留，不画中转页）
```ts
// 示例：Hono / Worker 中间件（Astro / Next / Pages 适配器内置同类用法，见 SERVER-SDK.md）
app.use("/dashboard/*", async (c, next) => {
  const session = await auth.getSession(c.req.raw);
  if (!session) {
    const url = new URL(c.req.url);
    // 仅对 HTML 页面导航做 302 直跳；AJAX/JSON 接口返回 401
    if (c.req.header("accept")?.includes("text/html")) {
      const returnTo = encodeURIComponent(`${url.pathname}${url.search}`);
      return c.redirect(`/api/auth/start?return_to=${returnTo}`, 302);
    }
    return c.json({ error: "unauthorized" }, 401);
  }
  c.set("authSession", session);
  await next();
});
```

> 若你的管理后台是纯静态 SPA、必须由前端判定登录态，请严格遵循 [TENANT-AUTH-LIFECYCLE.md](./TENANT-AUTH-LIFECYCLE.md) 的 `hasSessionHint` 零 `401` 探测与 4 道防死循环断路器，切勿画“使用某认证中心登录”中转卡。

---

### 方案一 · SDK 完整内置流程：内嵌 `<AuthView />` 或原地弹窗 `<SignInModal />`

`@band-auth/react` 内置完整的注册、登录、找回密码、重置密码、邮箱验证回调、OTP、SSO、Passkey、2FA 与 Turnstile 表单。可按路由分别挂载 `<AuthView view="sign-up | forgot-password | reset-password | callback" />`，也可用 `<SignInModal />` 在当前页完成同一套流程；所有标题/副标题读取租户 `branding.copy`，未配置时回退到 `useLocalization()` 的当前语言默认文案，禁止在应用侧硬编码。

| SDK 流程 | 组件 / 入口 | 配置字段 |
| :--- | :--- | :--- |
| 登录（多方式/SSO/Passkey/2FA/Turnstile） | `<AuthView view="sign-in" />` / `<SignInModal />` | `branding.copy.loginTitle/loginSubtitle`、`loginMethods`、`turnstile` |
| 注册 | `<AuthView view="sign-up" />` / `<SignUp />` | `branding.copy.signUpTitle/signUpSubtitle`、`signupEnabled` |
| 找回密码 | `<AuthView view="forgot-password" />` / `<ForgotPasswordForm />` | `branding.copy.forgotPasswordTitle/forgotPasswordSubtitle`、`redirectTo` |
| 重置密码 | `<AuthView view="reset-password" token={token} />` / `<ResetPasswordForm />` | `branding.copy.resetPasswordTitle/resetPasswordSubtitle` |
| 邮箱验证回调 | `<AuthView view="callback" token={token} />` / `<EmailCallbackView />` | `branding.copy.verifyEmailTitle/verifyEmailSubtitle` |
| 弹窗完整流程 | `<SignInModal redirectTo={...} onViewChange={...} onFlowSuccess={...} />` | 通过 `view` / `onViewChange` 切换；非登录会话完成走 `onFlowSuccess` |

路由接线示例见 [`sdks/react/README.md`](../sdks/react/README.md)。以下原有嵌入/弹窗代码分别对应方案一的两种容器：

### 方案一 · 形态 C · 站内弹窗 `<SignInModal />`（公开内容 / 资讯 / 工具站）

**适用**：`news.example.com` 这类游客可自由浏览文章/行情、点击登录或发表评论时原地弹出登录框的站点。

**前置核对（缺一不可）**：
1. 认证域与主站共享同一根域名（如 `auth.example.com` 与 `news.example.com`），确保 Safari ITP 放行第一方 Cookie；
2. 控制台应用配置已将 `https://news.example.com` 加入 `allowedCorsOrigins`；
3. 业务 BFF 使用最新版 `@band-auth/server`（或自行按协议支持 `/api/auth/start?format=json` 与 `/api/auth/callback?format=json`），无需任何隐藏 `<iframe>`。

```tsx
// src/components/AuthHost.tsx
import "@band-auth/react/styles.css";
import { useState } from "react";
import {
  AuthHeaderSlot,
  BandAuthProvider,
  SessionExpiredModal,
  SignInModal,
  useAuthLifecycleChannel,
} from "@band-auth/react";

export function SiteShell({
  bffSessionLoaded,
  bffUser,
  onRefreshBffSession,
  children,
}: {
  bffSessionLoaded: boolean;
  bffUser: { name: string; email?: string } | null;
  onRefreshBffSession: () => Promise<void>;
  children: React.ReactNode;
}) {
  const [signInOpen, setSignInOpen] = useState(false);

  return (
    <BandAuthProvider
      baseUrl="https://auth.example.com"
      clientId={import.meta.env.VITE_OIDC_CLIENT_ID}
      // 可选：让组件圆角与宿主站视觉风格保持一致（如锐利终端风格 "2px"）
      appearance={{ variables: { borderRadius: "8px" } }}
    >
      <HeaderAndModals
        bffSessionLoaded={bffSessionLoaded}
        bffUser={bffUser}
        signInOpen={signInOpen}
        setSignInOpen={setSignInOpen}
        onRefreshBffSession={onRefreshBffSession}
      />
      <main>{children}</main>
    </BandAuthProvider>
  );
}

function HeaderAndModals({
  bffSessionLoaded,
  bffUser,
  signInOpen,
  setSignInOpen,
  onRefreshBffSession,
}: {
  bffSessionLoaded: boolean;
  bffUser: { name: string; email?: string } | null;
  signInOpen: boolean;
  setSignInOpen: (open: boolean) => void;
  onRefreshBffSession: () => Promise<void>;
}) {
  // 多标签页同步：其他标签页登录、退出或切换账号时自动刷新当前页 BFF 会话
  useAuthLifecycleChannel({
    onLogin: () => void onRefreshBffSession(),
    onLogout: () => void onRefreshBffSession(),
    onAccountSwitched: () => window.location.reload(),
  });

  return (
    <>
      <header className="flex items-center justify-between px-4 h-14 border-b">
        <a href="/">Example News</a>
        {/* 顶栏防 CLS 固定宽高微骨架：浏览正文 0 阻塞 */}
        <AuthHeaderSlot
          loading={!bffSessionLoaded}
          authenticated={Boolean(bffUser)}
          signedOutFallback={
            <button type="button" onClick={() => setSignInOpen(true)}>
              登录
            </button>
          }
          signedInFallback={<span>{bffUser?.name}</span>}
        />
      </header>

      {/* 原地弹窗登录：自动串联 /api/auth/start?format=json → authorize/continue → /api/auth/callback?format=json */}
      <SignInModal
        open={signInOpen}
        onOpenChange={setSignInOpen}
        bffBasePath="/api/auth"
        onSuccess={async () => {
          await onRefreshBffSession();
          setSignInOpen(false);
        }}
      />

      {/* 编辑态 401 会话过期无损重验弹窗（不刷新 DOM、不丢表单草稿） */}
      <SessionExpiredModal
        bffBasePath="/api/auth"
        onRecovered={async () => {
          await onRefreshBffSession();
        }}
      />
    </>
  );
}
```

> **⚠️ 延迟挂载（Lazy Mount）必须放行弹窗回调参数（`?ba_popup=1` / `?reauth_complete=1`）**：
> 若宿主站点为了避免游客首屏加载认证 SDK 而**延迟挂载 `<BandAuthProvider>`**（例如仅在用户点击「登录」按钮时才渲染），宿主入口在初始化时**必须**检测当前 URL 是否包含 `ba_popup=1` 或 `reauth_complete=1`（例如检查 `new URLSearchParams(window.location.search)` 是否命中 `ba_popup === "1"` 或 `reauth_complete === "1"`），并在命中时**立即激活/挂载 `<BandAuthProvider>`**。否则，社交登录或重验弹窗完成认证并回跳至宿主同源地址时，由于 `<BandAuthProvider>` 尚未挂载，无法执行回调收尾逻辑，进而导致**无法广播 `AUTH_LOGIN` 给原标签页且弹窗无法自动关闭**。

---

### 方案一 · 形态 B · 站内嵌入 `<SignIn />`（深度融合页面的 React 应用）

**适用**：`app.example.com` 希望把登录卡、注册、账户中心、多租户组织或 B 端管理微件无缝融进自身布局。

```tsx
import "@band-auth/react/styles.css";
import {
  AccountView,
  AppShellSkeleton,
  BandAuthProvider,
  SignIn,
  UserButton,
  completeSilentOidcBridge,
  useBandAuth,
  useSession,
} from "@band-auth/react";

export function App() {
  return (
    <BandAuthProvider
      baseUrl="https://auth.example.com"
      clientId={import.meta.env.VITE_OIDC_CLIENT_ID}
    >
      <Portal />
    </BandAuthProvider>
  );
}

function Portal() {
  const { client } = useBandAuth();
  const { loaded, isAuthenticated } = useSession();

  if (!loaded) {
    // 1:1 同构工作台骨架屏（内置 150ms 防闪 + 300ms 防频闪 + 5s 慢网恢复）
    return <AppShellSkeleton label="正在确认登录状态…" />;
  }

  return (
    <div>
      <header>
        <UserButton showEmail />
      </header>
      {isAuthenticated ? (
        <AccountView />
      ) : (
        <SignIn
          onSuccess={async () => {
            // 若业务后端需要独立的 BFF HttpOnly 会话，调用无 iframe 换票桥
            await completeSilentOidcBridge({ client, bffBasePath: "/api/auth" });
          }}
        />
      )}
    </div>
  );
}
```

> 完整可运行工程见 [`examples/react-embedded/`](../examples/react-embedded/README.md)；嵌入式 B 端管理微件见 [ADMIN-WIDGETS.md](./ADMIN-WIDGETS.md)。
>
> **进阶配置（`transport` 属性）**：普通业务接入直接传 `<BandAuthProvider baseUrl="https://auth.example.com" clientId={...}>` 即可（默认等价于 `session` 传输模式）；仅当你在租户控制台嵌入 B 端微件或自定义鉴权通道时，才需显式传入 `transport={{ kind: "widget" | "console" | "session", ... }}`。

---

### 扩展能力 · Headless 完全自建 UI（`@band-auth/js`）

**适用**：对视觉动效与交互流有 100% 定制要求的前端团队。

1. 在控制台将应用 `loginUiMode` 设为 `custom`，配置 `customLoginUrl`（如 `https://app.example.com/login`）与 `allowedCorsOrigins`；
2. 跨根域场景下，先在业务服务端通过 `@band-auth/hono` `authProxy()` 或 `@band-auth/next` `createNextAuthProxy()` 将 `/api/auth/*` 反代至认证域；
3. 自建登录页调用 `@band-auth/js` 完成登录、2FA 校验与 `continueOAuthAuthorization(oauthQuery)`（[完整示例见 `examples/custom-headless-ui/`](../examples/custom-headless-ui/README.md)）：

```ts
import { BandAuthError, createBandAuthClient } from "@band-auth/js";

const client = createBandAuthClient({
  // 同根域直连 https://auth.example.com；跨根域反代则填 `${window.location.origin}/api/auth`
  baseUrl: "https://auth.example.com",
  clientId: import.meta.env.VITE_OIDC_CLIENT_ID,
});

export async function loginAndContinue(email: string, password: string, totpCode?: string) {
  const oauthQuery = new URLSearchParams(window.location.search).get("oauth_query") ?? "";
  try {
    const res = await client.signInWithEmail({ email, password });
    if (res.twoFactorRedirect && totpCode) {
      await client.verifyTotp({ code: totpCode });
    }
    if (oauthQuery) {
      const next = await client.continueOAuthAuthorization(oauthQuery);
      const targetUrl = next.url ?? next.uri;
      if (targetUrl) window.location.assign(targetUrl);
    }
  } catch (err) {
    if (err instanceof BandAuthError) {
      console.error(err.code, err.message);
    }
  }
}
```

---

## 五、三大严禁反模式红线（上线评审一票否决项）

| 红线编号 | 严禁出现的反模式 | 为什么危险 / 体验差 | 唯一正确的标准做法 |
| :---: | :--- | :--- | :--- |
| **红线 1** | **自画“使用 Band Auth / 统一认证登录”二次点击中转页** | 用户打开后台还得先点一下“去登录”才能看到输入框，多一次无意义跳页，还容易暴露底层认证平台名 | 管理台在常规未登录态下**直接服务端 `302`（或前端 0ms）直跳白标托管页**；内容站原地弹出 `<SignInModal />`（仅首次安装向导、`?logged_out=1`、回调错误页与运维 `?emergency=1` 允许停留） |
| **红线 2** | **加载态暴露 `AuthGate / Session / OIDC` 黑话，或全屏遮罩阻塞公开内容** | 用户看不懂内部术语；公开文章站拉一个大白框挡住正文直接吓跑访客；无 5 秒超时兜底会导致弱网无限转圈 | ① 公开站正文 0 阻塞，仅顶栏账号槽放 `<AuthHeaderSlot />`；<br>② 后台优先服务端 `302` 直跳，SPA 必须接入 `150ms` 防闪 + `300ms` 防频闪 + `5s` 慢网恢复按钮，文案用自然中文 |
| **红线 3** | **用 `email` / `phone` / `username` 做业务数据库用户主键** | 用户在账户中心随时可换绑邮箱、手机号，或注销重建账号，用邮箱做主键会导致账号错绑、数据串号甚至越权 | 业务表**永远以不可变的 `claims.sub` 作为唯一外键/主键**，`email` / `name` / `phoneNumber` 仅作可同步更新的展示资料字段 |

---

## 六、10 分钟上线前验收清单与一键自检 CLI

### 第 1 步：运行租户一键自检 CLI（覆盖 OIDC + 白标 + 首包 HTML + Favicon + CORS）

在写业务代码或发布生产前，执行随 `@band-auth/server` 交付的只读自检 CLI（若在本源码仓库内直接开发调试，亦可用 `node scripts/tenant-selfcheck.mjs`）：

```bash
# 1. 基础白标与托管页验收（形态 A：服务端 302 直跳，无需 --origin，也无需配置 CORS）
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_app_xxx \
  --redirect-uri https://console.example.com/api/auth/callback

# 2. 弹窗 / 内嵌 / Headless 形态完整验收（仅形态 B / C / D 需加 --origin 探测 CORS OPTIONS 预检！）
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_news_xxx \
  --redirect-uri https://news.example.com/api/auth/callback \
  --origin https://news.example.com

# 3. Astro / BFF 形态追加探测同源接口契约（session / start?format=json / logout）
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_news_xxx \
  --redirect-uri https://news.example.com/api/auth/callback \
  --astro-bff https://news.example.com/api/auth

# 4. CI 流水线输出结构化 JSON 报告（每项附带 remediation 修复指引）
npx band-auth-selfcheck \
  --issuer https://auth.example.com \
  --client-id cs_live_news_xxx \
  --redirect-uri https://news.example.com/api/auth/callback \
  --origin https://news.example.com \
  --json
```

自检脚本自动核验 **18 项只读指标**（传入 `--astro-bff` 时追加 Astro BFF 同源对齐、回调对齐、白标 `hidePlatformBrand`、`signupEnabled`、`/session`、`/start?format=json`、`/logout` 仅 POST 与 CORS 预检推导等只读项）；终端遇到 `✗` 失败项会自动紧跟输出 `  ↳ 修复指引: ...`（精确到管理控制台菜单路径或服务端环境变量），`--json` 模式会在 `results` 每项附带 `remediation` 字段：
- OIDC Discovery、授权/换票/JWKS/End-Session 端点、PKCE `S256`、未开放 `refresh_token` 与 `public client`、签名公钥可用性；
- `GET /api/platform/branding`：`hidePlatformBrand === true`、品牌名与 `loading.preset` 合法性；
- `GET /api/platform/login-methods`：策略非空、`otpExpiresInSec` 动态下发及 `magic_link` 次要区提醒；
- `GET /login` 首包 HTML：`<title>` 已去平台化、`<link rel="icon">` 非绿锁、含合法 `#__BAND_AUTH_BOOTSTRAP__` JSON 数据块；
- 租户域 `GET /favicon.ico`：防回落平台默认绿锁；
- 传入 `--origin` 或 `--astro-bff` 时的 `OPTIONS` CORS 预检（**仅形态 B / C / D 与 Astro BFF 需要**，形态 A 无需配置 CORS）：同时探测只读 `GET /platform/branding` 与写端点 `POST /sign-in/email` 预检，校验精确回显 `Access-Control-Allow-Origin`、`Access-Control-Allow-Credentials: true` 与 POST 方法放行；仅传 `--astro-bff` 时自动以其 Origin 作为探测来源。
- Astro 邮件通道能力为**只读探测**：未启用 `email_otp` / `magic_link` 时只输出 warning，`band-auth-selfcheck` 不会触发发信；真实发信与收件（验证码/找回密码/邮箱验证）需在管理控制台发送测试邮件，或用真实运行态 E2E harness 校验 mock-mail 收件闭环。

### 第 2 步：上线前 10 项人工核对

- [ ] **品牌与 Favicon**：打开登录页与 `/favicon.ico`，标题、主图标、标签 Favicon、按钮主色全程 100% 为自有品牌（零平台名、零绿锁）。
- [ ] **无中转页与单账号框**：无“使用某认证中心登录”中转卡；登录表单仅 1 个账号输入框，密码/验证码 Tab 切换不丢已填内容。
- [ ] **加载态护栏**：快网（`<150ms`）不闪 loading；公开站不遮挡正文；弱网超 5 秒自动出现「重新检测 / 直接前往登录」。
- [ ] **安全回跳与断路器**：登录成功后精确回到原 `return_to`；`/callback?error=...` 停留在错误说明页不自动死循环。
- [ ] **`401` 与 `403` 分流**：`401` 触发续期或 `<SessionExpiredModal />`（保草稿）；`403` 就地提示无权限与「切换账号」，不踢回登录页。
- [ ] **滑动会话与上限**：业务 BFF 已启用 `slidingSession`（设置合理 `idleTtlSec` 与 `absoluteTtlSec`）。
- [ ] **防 CSRF 登出**：前端使用 `POST /api/auth/logout`，退出后停留在 `?logged_out=1` 或未登录首页，不立刻反弹。
- [ ] **Back-Channel 强制下线**：已登记并实测 `backchannel_logout_uri`（验签 `logout_token` + `jti` 防重放 + 5 秒内回 `200`）。
- [ ] **多标签页同步**：同时打开两个标签页，A 页退出或切换账号后，B 页通过 `BroadcastChannel("band-auth-lifecycle")` 同步响应不串号。
- [ ] **主键规范**：本地用户表严格以不可变 `claims.sub` 为主键，不以 `email` 做唯一索引外键。

---

## 七、常见报错与排查速查

| 现象 / 错误码 | 常见原因 | 解决方法 |
| :--- | :--- | :--- |
| `403 POOL_MISMATCH` | 请求的 `issuer` 域名或 `/t/{tenant}/{pool}` 与 `client_id` 所属用户池不一致，或 Worker `Service Binding` 未保留自定义认证域名 | 核对业务侧 `OIDC_ISSUER` 是否误填了其他池的域名或平台根域名；使用 `Service Binding` 时确保请求 URL 保留租户自定义认证域名 Origin/Hostname |
| `403 SIGNUP_DISABLED` | 当前用户池未开启自主注册，或误访问了平台主域注册接口 | 到控制台「用户池设置」开启对应池的 `signupEnabled` |
| `403 invalid_origin` | 浏览器跨域直连（弹窗/内嵌）未登记精确 Origin，或带了尾部斜杠 | 在应用配置将精确 Origin（如 `https://app.example.com`）加入 `allowedCorsOrigins`，并用 `npx band-auth-selfcheck --origin` 复测 |
| `404` 域名或租户入口不存在 | 自定义域名尚未激活或 DNS 指向错误 | 在控制台「域名管理」确认主机与 SSL 状态均为 `active` |
| `409 Conflict` 无法更换用户池 | 该应用已经存在授权用户记录或会话 | 已有用户的应用禁止直接切池，需新建应用或在上线前规划好分池 |
| 弹窗登录后刷新仍未登录 | ① 未调用 JSON OIDC 换票桥建立业务 BFF Cookie；② 跨根域导致 Safari ITP 拦截第三方 Cookie | ① 给 `<SignInModal bffBasePath="/api/auth" />` 接入 `@band-auth/server` JSON 换票；② 绑定同根域 `auth.example.com` 或配置同域反代 |
| 退出后立刻又跳回登录页 | 纯后台未识别登出回跳标志，触发了自动直跳 | 开启 `appendLoggedOutParam: true`，前端识别 `?logged_out=1` 后停留于“已安全退出”状态 |
| 兜底路径模式 Passkey 按钮不显示 | `/t/{tenant}` 共享主域时为防止不同池凭证混淆默认关闭 Passkey | 绑定独立自定义认证域名（如 `auth.example.com`）后自动可用 |
| 社交登录按钮不显示 | 平台或租户策略未勾选，或未配置对应 Provider Secret | 检查平台 `SOCIAL_PROVIDERS` 与应用策略配置（见 [SOCIAL-PROVIDERS.md](./SOCIAL-PROVIDERS.md)） |

---

## 八、账号中心界面模式与返回网站（accountUiMode / customAccountUrl / siteUrl）

登录界面（`loginUiMode`）与账号中心界面（`accountUiMode`）**相互独立**，可自由组合。例如「登录走平台托管页、账号中心嵌入业务后台」或「登录完全自建、账号中心仍用托管页」。

### 8.1 三个字段与控制台配置

在控制台「应用详情 → 基础配置」填写：

| 字段 | 取值 | 作用 | 约束 |
| :--- | :--- | :--- | :--- |
| `accountUiMode` | `hosted`（默认）/ `embedded` / `custom` | 账号中心由谁渲染：`hosted` 用平台托管 `/account`；`embedded` 表示业务站在自有路由挂载 SDK `<AccountView />`，平台托管 `/account` 仍作兜底且**不会自动改写**；`custom` 表示账号中心落在自有页面 URL，登录成功 / 自动登录 / 直接访问托管 `/account` 与 OAuth 重定向均改写到 `customAccountUrl` | `custom` 必须同时填写 `customAccountUrl`，否则保存被拒绝 |
| `customAccountUrl` | `https://app.example.com/account` | `accountUiMode=custom` 时账号中心落地页；服务端 OAuth 重定向、平台托管页登录成功/自动登录/直接访问 `/account` 与 SDK `UserButton` 均会安全改写到此地址，并透传 `client_id` / `return_to` / `redirect` / `oauth_query` 与 hash | 仅放行 `https:`（本地开发允许 `http://localhost`），禁止 userinfo / 控制字符 / `//` 绕过 |
| `siteUrl` | `https://app.example.com` | 业务站首页，用于账号中心顶栏「返回网站」按钮 | 同上安全校验；未配置时不渲染该按钮 |

> 所有 URL 在保存时经 `@idp/governance` 严格校验（私有/保留地址、HTTPS 策略、同用户池隔离），读取时再经 `@idp/contracts` 与 SDK `extractSafeUiOrigin` 双重兜底；非法配置安全回退托管页，杜绝开放重定向与跨池泄露。

### 8.2 账号中心落地路由优先级

服务端（`packages/auth` 的 `custom-ui-redirect` 插件）与前端 SDK 共用同一套优先级：

1. 显式传入的 `accountUrl`（组件 prop / OAuth 参数）；
2. `accountUiMode === "custom"` 且配置了合法 `customAccountUrl`；
3. 平台托管账号页 `/account`（兜底）。

服务端在 `/oauth2/authorize`、`/oauth2/continue` 等产生指向默认 `/account` 的重定向时，按 `client_id` + 当前用户池查询站点配置，仅当站点属于当前池且 `active`、**且 `accountUiMode === "custom"`** 时改写为 `customAccountUrl`，并**无损透传全部签名 OAuth query**（`client_id`、`redirect_uri`、`ba_param`、`sig`、`oauth_query`），保证后续验签闭环。`hosted` 与 `embedded` 模式下默认 `/account` 重定向保持托管页，不会误跳到租户自有页面。

平台托管门户（`apps/portal`）也执行同一套分流：已登录用户落在 `/login`（含自动登录重定向）、根入口 `/` 或直接访问托管 `/account` 时，只要经当前 `client_id` 解析到 `accountUiMode=custom` 的合法 `customAccountUrl`，即跳转该地址并保留 `client_id` / `return_to` / `redirect` / `oauth_query` 与 hash；目标与当前页一致时放弃跳转防止死循环。直接访问 `/account` 未携带 `client_id` 时无法绑定具体应用，仍按托管页面兜底（见 8.4）。

> **`embedded` 语义**：`embedded` 仅表达「业务站在自有路由挂载 `<AccountView />`」，平台无法推断你的组件路由，因此不会自动跳转；托管 `/account` 仍可正常访问。若希望登录成功与直接访问托管 `/account` 也落到你的自有账号页，请使用 `accountUiMode=custom` + `customAccountUrl`，同时仍可在该页面嵌入 `<AccountView />`。

### 8.3 SDK 侧：UserButton 自动放行受信任站点 Origin

`@band-auth/react` 的 `<UserButton />` 通过 `collectTrustedSiteOrigins` 汇总 `baseUrl` + `customLoginUrl` + `customAccountUrl` + `siteUrl` 的合法 Origin，再经 `sanitizeNavigationUrl` 校验后跳转——**外部租户自有域名的 `customAccountUrl` 不再被误拦截**。你也可以用纯函数自行解析落地页：

```ts
import { resolveAccountLandingUrl, collectTrustedSiteOrigins } from "@band-auth/js/auth";

const allowedOrigins = collectTrustedSiteOrigins({
  baseUrl: "https://auth.example.com",
  customAccountUrl: branding.customAccountUrl,
  siteUrl: branding.siteUrl,
});
const target = resolveAccountLandingUrl({
  accountUrl: props.accountUrl,          // 显式覆盖（可选）
  accountUiMode: branding.accountUiMode, // hosted / embedded / custom
  customAccountUrl: branding.customAccountUrl,
  hostedAccountUrl: "https://auth.example.com/account",
  allowedOrigins,
});
// target 为 null 表示无合法落地页，调用方应放弃跳转而非请求外站
```

### 8.4 托管账号中心的「返回网站」按钮

平台托管账号页（`apps/portal`）按当前应用 `client_id` 解析站点品牌：当该应用（Site）配置了合法 `siteUrl` 时，顶栏自动渲染「返回网站」按钮，点击经 `safeNavigate` 安全校验后跳回业务站首页。无需任何前端代码——只要在该应用配置里填好 `siteUrl`，经其 `client_id` 进入的托管账号页（OAuth 授权回跳 / 带 `client_id` 的账号中心）即生效。注意：纯租户 slug 入口 `/t/{tenant}/account` 不绑定具体应用，无法确定「返回哪个站点」，因此不渲染该按钮。

### 8.5 内嵌模式与 Passkey 能力边界

Passkey WebAuthn 的 `rpID` 固定为**当前认证域名**（自定义认证域名如 `auth.example.com`），浏览器只允许在该 rpID 或其子域下完成注册/认证。若业务站挂载 `<AccountView />` / `<SignInModal />` 在**租户自有域名**（如 `app.example.com`，与认证域名不同站），Passkey 操作必然失败，即使池级 `capabilities.passkey=true`。

内嵌场景隐藏不可用的 Passkey 入口有两种正式手段（可组合）：

```tsx
// 1) 仅隐藏账户中心 Passkey 卡片（其它卡片正常）
<AccountView hiddenCards={["passkeys"]} />

// 2) 全局覆写能力开关：同时隐藏登录表单 / SignInModal 的 Passkey 按钮与账户中心 Passkey 卡片
<BandAuthProvider baseUrl="https://auth.example.com" clientId="cs_live_xxx" capabilities={{ passkey: false }}>
  <App />
</BandAuthProvider>
```

`hiddenCards` 支持隐藏任意卡片并联动内置导航与数据拉取：`avatar`、`profile`、`email`、`phone`、`password`、`connectedAccounts`、`twoFactor`、`passkeys`、`sessions`、`authorizedApps`、`apiKeys`、`deleteAccount`。Passkey 仅在业务站与认证域名同站（或用户直接访问认证域名）时可用。

> 在自有后台（如 Astro 5 + React island）通过同源反向代理嵌入 `<AccountView />` 时，完整 HTTP 路径清单、代理白名单、相对 `baseUrl`、宿主用户表同步及注销/会话撤销影响见 [USER-MANAGEMENT-UI-GUIDE.md §4.1](./USER-MANAGEMENT-UI-GUIDE.md#41-在-astro-5-控制台通过-react-island-嵌入相对-baseurl--同源反向代理)。

---

## 九、主题规范 ThemeSpec v1

`branding.theme` 使用统一契约 **ThemeSpec v1**（规范文件见 [`spec/theme/v1/`](../spec/theme/v1/)），**SDK 表单、弹窗、托管门户、管理台预览与内嵌面板共用同一解析器 `@band-auth/js/theme`**，所有令牌在写入时经 governance 严格校验、读取时经 SDK 归一化与对比度校验兜底。

### 9.0 域名归属决定主题来源

- 租户自有域名 / 租户业务页面（含其内嵌的 auth 或面板 iframe）：跟随租户 ThemeSpec v1，租户按本规范配置；
- 平台自有域名托管页：默认官方风格，仅在服务端为该租户开启白标时使用已校验 ThemeSpec；
- 面板服务自有域名：固定面板官方风格，忽略租户主题注入；
- 平台不提供租户专属适配分支，不接受任意 CSS/HTML 注入、未校验 `postMessage` 主题或 URL 主题参数。

### 9.1 令牌字段

| 字段 | 类型 | 说明 |
| :--- | :--- | :--- |
| `schemaVersion` | `1` | 必填契约版本 |
| `mode` | `"auto"` / `"light"` / `"dark"` | 明暗偏好；显式 `themeMode` 优先 |
| `preset` | `"minimal-saas"` / `"dark-terminal"` / `"soft-glass"` / `"enterprise-slate"` | 内置预设；自定义不再使用 `preset: "custom"`，不填 preset 并使用受限令牌即可 |
| `color` | `{ primary, background, surface, foreground, muted, border, ring, danger, success, warning }` | 亮色语义色板（`#RRGGBB` 或 `null`） |
| `colorDark` | 同 `color` 结构 | **暗色独立色板**；暗色下优先于 `color` |
| `radius` | 如 `"10px"` | 全局圆角；派生 `panel = radius`、`control = max(0, radius - 2px)`、`badge = max(0, radius - 4px)` |
| `font` | `"system"` / `"serif"` / `"rounded"` / `"mono"` | 内置字体栈枚举，不再接受自由字体字符串 |
| `density` | `"compact"` / `"comfortable"` | 控件高度与字号密度 |
| `shadow` | `"none"` / `"soft"` / `"elevated"` | 阴影层级 |
| `layout` | `{ controlHeight, fontSize, spacing, maxWidth }` | 布局令牌，映射到 `--band-control-height` / `--band-control-font-size` / `--band-spacing` / `--band-auth-max-width` |

约束与安全：
- 颜色仅接受 `#RRGGBB`；拒绝 RGB/HSL/OKLCH/短 HEX 与注入语法；
- 序列化后 JSON 不超过 **4096 字节**；未知字段与已下线字段（`fontFamily` / `fontFamilyMono` / `cssVars` / `customCss`）在写入时返回 `invalid_request`，读取历史配置时按字段忽略；
- 对比度不达标（`foreground` 对 `background`/`surface` < 4.5，或 `danger`/`success`/`warning` 对 `background` < 3）时整组颜色回退到已验证预设/默认配色。

### 9.2 解析优先级

`resolveThemeTokens` 的统一优先级（高 → 低）：

```
appearance.variables 显式覆盖
  > theme.colorDark[key]（仅暗色）/ theme.color[key]
  > 旧 primaryColor / borderRadius
  > theme.preset 预设
  > 平台亮/暗默认
```

### 9.3 在宿主应用消费

```ts
import { normalizeThemeSpecV1, resolveThemeCssVariables, resolveTheme, validateThemeContrast } from "@band-auth/js/theme";

// 1. 宿主配置先归一化为 ThemeSpec v1（非法配置直接拒绝）
const themeSpec = normalizeThemeSpecV1(hostThemeConfig);
if (!themeSpec) throw new Error("ThemeSpec v1 配置非法");

// 2. 直接拿到可写到 .band-auth 容器的 CSS 变量映射（无品牌配置时返回 {}）
const vars = resolveThemeCssVariables({ branding, appearance, isDark });

// 3. 需要完整回填默认值（含默认色/圆角）做预览时用 resolveTheme
const resolved = resolveTheme({ branding, isDark });

// 4. 主色前景对比度自检（WCAG AA ≥ 4.5:1，不足时报告 fallback）
const report = validateThemeContrast(resolved);
if (report.primaryForeground === "fallback") {
  console.warn(report.issues);
}
```

> 托管门户 `apps/portal` 的 `applyBrandingTheme` 已内置上述消费逻辑，并随系统/宿主 `.dark` 与用户偏好实时切换亮暗 palette；租户只需配置 ThemeSpec v1 令牌，无需写任何 CSS。

> 嵌入 `@band-auth/react` 时，宿主通过 `<BandAuthProvider brandingOverride={{ theme: themeSpec, brandName, copy, legalLinks, hidePlatformBrand }} themeMode={themeSpec.mode} />` 在运行时注入主题与文案（优先于服务端 `/platform/branding` 返回值，`appearance.variables` 仍高于 `brandingOverride.theme`；服务端尚未返回时也可立即生效）。`brandingOverride.theme` 会在渲染前走同一 ThemeSpec v1 归一化，非法配置被忽略。文案、错误码与第三方服务商名称覆写见 [USER-MANAGEMENT-UI-GUIDE.md §2.1](./USER-MANAGEMENT-UI-GUIDE.md#21-配置驱动主题文案与能力开关无需改-sdk-源码或重新构建)。

### 9.4 管理台编辑器覆盖范围

品牌白标编辑器（租户与站点模块 → 统一主题令牌 ThemeSpec v1）已可视化暴露常用令牌：

- **语义色板**（含 `warning`）与折叠区「深色模式独立色板」（`colorDark`）；
- **预设 / 字体枚举 / 控件密度 / 阴影**；
- **布局令牌**（`layout.controlHeight / fontSize / spacing / maxWidth`）：仅接受 `0` 或 `px/rem/em/%`；
- 不再提供自定义字体栈、`cssVars` 与「高级自定义 CSS」入口；`customCss` 已在服务端写入路径下线并返回 `invalid_request`。

站点级 `theme` 覆盖逐键继承所属用户池（`color` / `colorDark` / `layout` 按 key 合并，而非整体替换）。

## 登录品牌展示与升级验收

在站点级品牌面板指定 Logo 类型。只有亮暗两份素材都含完整产品名时选择字标（`logoType: "wordmark"`）。图标用 `icon`。旧配置和 `auto` 保留带品牌标题。字标加载成功后自动精简为“登录”，图片失败则恢复品牌名。不要靠固定中文标题去重。

同应用、站点名与生效品牌名一致时省略自动目标行。不同品牌保留目标，不能通过隐藏普通说明移除。旧版 `copy.loginTitle`、`copy.loginSubtitle` 继续生效。品牌接口可配置以下可选字段。

| 字段 | 作用 |
|---|---|
| loginTitleMode | auto 按素材决定，branded 始终显示品牌标题 |
| loginSubtitleMode | hidden 隐藏自动说明，auto 使用默认规则 |
| defaultLocale | zh-CN 或 en-US，托管页优先匹配授权请求 ui_locales 的受支持项，再看站点默认和浏览器偏好 |
| localizedCopy | 以 zh-CN 和 en-US 分组，每组可独立设置 loginTitle、loginSubtitle，缺项回落到通用 copy |

嵌入端显式传 locale。预传 initialBranding 时确保使用本站最新快照，切换应用时更新快照并重新挂载。配套升级 JS、React、Web 和样式，核对实际构建号和文件摘要。单独升级托管服务不会修改已打包的弹窗。

依次核对管理台、托管入口和实际弹窗，记录语言、主题、站点、是否带应用、Logo 加载结果、标题、说明与目标。弹窗保持原页签。以[展示样例](../spec/login-presentation/v1/vectors.json)作对照。每次改动后在明暗与中英文下测试 320、390、1440 像素，核对自动填充、密码可见性、注册、找回、回跳及退出。真实扩展与模拟图标分别记录。

# `@band-auth/react` 用户认证与管理 UI 组件指南

`@band-auth/react` 提供面向接入方网站的嵌入式认证、个人账户中心、多租户组织与设备码授权 UI 组件套件，具备 `.band-auth` CSS 隔离容器、`--idp-*` 主题变量注入、多语言（`zh-CN` / `en-US`）与组件插槽 `classNames` 覆写能力。

> 若需要在接入方自己的后台页面嵌入 **B 端管理员组件**（`@band-auth/react/admin`），请同时阅读 [ADMIN-WIDGETS.md](./ADMIN-WIDGETS.md)。

---

## 1. 安装与样式导入

```bash
pnpm add @band-auth/react @band-auth/js
```

在应用入口文件（如 `src/main.tsx`）顶部导入打包样式：

```tsx
import "@band-auth/react/styles.css";
```

所有内置 Tailwind 工具类均使用 `ba:` 前缀并包裹在 `.band-auth` 容器内（`sideEffects: ["*.css"]`），不会影响宿主网站的全局样式或重置规则。

---

## 2. 根上下文 `<BandAuthProvider>`

`<BandAuthProvider>`（旧别名 `<IdpAuthProvider>`）负责创建并缓存 `@band-auth/js` 客户端、加载三层白标配置（`branding`）、生效登录方式（`loginMethods`）与当前会话（`session`），并在根节点注入 CSS 变量与语言上下文。

```tsx
import { BandAuthProvider } from "@band-auth/react";

export function AppRoot({ children }: { children: React.ReactNode }) {
  return (
    <BandAuthProvider
      transport={{
        kind: "session",
        baseUrl: "https://auth.example.com",
        clientId: "cs_live_app_xxx",
      }}
      locale="zh-CN"
      appearance={{
        variables: {
          primaryColor: "#2563eb",
          borderRadius: "8px",
        },
      }}
    >
      {children}
    </BandAuthProvider>
  );
}
```

### 核心 Props 说明

| 属性 | 类型 | 说明 |
|---|---|---|
| `transport` | `BandAuthTransport` | 显式传输配置：`session`（Browser Cookie）/ `console`（平台控制台）/ `widget`（短期 Bearer Token） |
| `baseUrl` / `clientId` | `string` | 未传 `transport` 时的简写，自动构造 `session` 模式客户端 |
| `locale` / `localization` | `"zh-CN" \| "en-US"` | 内置完整中英文词条（`zhCN` / `enUS`），支持按字段深层覆盖 |
| `appearance` | `BandAuthAppearance` | 覆写 `--idp-primary`、`--idp-radius` 等主题 CSS 变量及根容器 `className`（优先级最高） |
| `brandingOverride` | `Partial<BrandingConfig> \| null` | 运行时覆盖 `/platform/branding` 返回的品牌、文案、`theme` v2、`legalLinks`、`loading`、`hidePlatformBrand` 等；`copy` / `legalLinks` / `loading` 按键合并，其余字段（含 `theme`）整体覆盖；服务端尚未返回时也可立即生效 |
| `hidePlatformBrand` | `boolean` | 强制覆写白标隐藏平台品牌（`undefined` 时沿用 `brandingOverride.hidePlatformBrand` / 服务端品牌配置） |
| `themeMode` | `"auto" \| "light" \| "dark"` | 强制覆盖明暗主题（`auto` 时跟随品牌配置与宿主 `.dark` 环境） |
| `classNames` | `BandAuthClassNames` | 按语义插槽（`root`、`card`、`button`、`input` 等）追加外部样式类 |
| `capabilities` | `Partial<BandAuthCapabilities>` | 本地预览覆写；注意真实安全边界始终由服务端三层策略强制校验 |
| `autoLoad` | `boolean` | 默认 `true`；SSR 或特定路由需要手动加载时可设为 `false` |

### 常用 Hooks 与守卫组件

- Hooks：`useBandAuth()`、`useSession()`、`useBranding()`、`useCapabilities()`、`useLocalization()`
- 控制流组件：`<SignedIn>`、`<SignedOut>`、`<RedirectToSignIn />`
- 导航与用户菜单：`<UserButton showEmail />`、`<AccountSwitcher />`

### 2.1 配置驱动主题、文案与能力开关（无需改 SDK 源码或重新构建）

宿主后台（例如自建 `SystemConfig.branding` / `SystemConfig.authUi`）可以在运行时把完整主题与文案作为 Provider props 传入，随时替换配置即可生效，无需修改 `@band-auth/react` 源码或重新构建：

```tsx
<BandAuthProvider
  baseUrl="/api/auth/band"
  clientId={clientId}
  locale={hostConfig.locale} // "zh-CN" | "en-US"
  themeMode={hostConfig.themeMode} // "auto" | "light" | "dark"
  brandingOverride={{
    brandName: hostConfig.branding.brandName,
    logoUrl: hostConfig.branding.logoUrl,
    hidePlatformBrand: true,
    darkMode: hostConfig.branding.darkMode, // "auto" | "light" | "dark"
    copy: hostConfig.branding.copy, // 登录/注册/找回密码等标题、副标题、页脚
    legalLinks: hostConfig.branding.legalLinks,
    theme: hostConfig.branding.theme, // ThemeSpec v1：schemaVersion/mode/preset/color/colorDark/font/density/shadow/layout
  }}
  localization={{
    providers: { github: hostConfig.labels.github, google: hostConfig.labels.google },
    errors: { invalid_credentials: hostConfig.errors.invalidCredentials },
    account: { navSecurity: hostConfig.account.securityTab },
    signIn: { socialButton: "使用 {provider} 登录" },
  }}
  capabilities={{ passkey: false }}
>
  <AccountView
    hiddenCards={["passkeys", "apiKeys", "deleteAccount"]}
  />
</BandAuthProvider>
```

**优先级与合并规则**：

1. `appearance.variables`（显式单变量覆盖）> `brandingOverride.theme`（ThemeSpec v1，渲染前统一归一化）> 服务端 `/platform/branding` 的 `branding.theme` > 旧 `primaryColor` / `borderRadius` > 默认；
2. `brandingOverride` 对 `/platform/branding` 返回值逐字段覆盖：`copy`、`legalLinks`、`loading`、`theme` 的 `color` / `colorDark` / `layout` 均按键合并（未传的键保留服务端值）；`useBranding()` 与组件主题变量（`--idp-*` / `--ba-*` / `--band-*`）统一读取覆写后的结果；
3. `theme` 仅接受 ThemeSpec v1 白名单（`#RRGGBB` 颜色、内置 `font` 枚举、`warning` 语义色、4 KiB 上限）；`fontFamily` / `fontFamilyMono` / `cssVars` / `customCss` 已从公开契约移除，非法值不会注入 DOM；
4. `brandingOverride` 与 `localization` 均可在宿主后台更新后重新渲染 Provider 生效；若仅需少量覆盖且暂时不升级 SDK，可继续使用 `appearance.variables` + `classNames` + `localization` 局部覆写（主题令牌需通过 `brandingOverride.theme` 传入，推荐用 `normalizeThemeSpecV1()` 归一化后传入）。

**文案、错误与第三方服务商名称**：

- 内置 zh-CN / en-US 词典覆盖登录、注册、找回/重置密码、邮箱验证回调、2FA、1FA/OTP、SSO、Passkey、Turnstile、会话过期，以及 `AccountView` 全部卡片（按钮、状态、空态、Toast、校验提示、错误兜底、aria-label、placeholder）；通过 `localization` 可对任意字段做深层局部覆盖；
- `localization.errors` 按错误码（`error.code` / `error.error`）覆盖服务端返回的错误提示，未命中时保留服务端 `message`，再回退到当前卡片/表单的本地化兜底文案；
- `localization.providers` 按 provider id 遮蔽第三方登录服务商名称（Google / GitHub / Microsoft / 微信关联账号 / SSO `providerId` 等），也可将 `signIn.socialButton` / `account.linkSocialButton` 中的 `{provider}` 占位符改为无服务商名称的模板；隐藏某个登录方式可同时使用 `capabilities`（登录流程与账户中心）与 `hiddenCards`（仅账户中心）；
- 需要彻底不出现平台品牌时设置 `hidePlatformBrand` / `brandingOverride.hidePlatformBrand = true`，并提供自有 `brandName` 与 `logoUrl`（无 logo 时为首字母几何徽章）。

> `hiddenCards` 与 `capabilities` 为组件 props，无需在 Auth 服务端新增站点级字段：宿主从自己的后台配置读取后传入即可。`capabilities` 仅控制前端入口显隐，真实安全边界始终由服务端用户池三层策略强制校验；`hiddenCards` 仅影响 `AccountView` 卡片与内置导航，不改变服务端 API 权限。

---

## 3. 认证流程组件（`<AuthView />` / `<SignIn />` / `<SignUp />`）

`<AuthView />` 与 `<SignIn />` / `<SignUp />` 会根据当前用户池生效的 `useCapabilities()` 自动显隐以下登录与认证方式，并完整联动 `oauth_query`（自定义登录页 OIDC `/oauth2/continue` 闭环）：

- 邮箱密码登录与自助注册（仅 `signupEnabled: true` 时显示注册入口）
- 用户名密码登录（`username`）
- 邮箱验证码（`emailOtp`）与免密魔法链接（`magicLink`）
- 手机短信 OTP 登录与绑定（`phoneNumber`）
- 社交登录按钮（Google / GitHub / Microsoft / Discord 等）与微信扫码（`wechatQr`）
- Passkey WebAuthn（`passkey`，仅自定义域名模式下可用；rpID 为认证域名，业务站内嵌在自有域名时不可用，可用 `<BandAuthProvider capabilities={{ passkey: false }}>` 全局隐藏登录与账户中心入口）
- Google One Tap（`oneTap`）、记住上次登录方式（`lastLoginMethod`）、匿名试用升级（`anonymous`）
- Turnstile 人机验证插槽（`captcha` + `turnstileSiteKey`）
- 企业 SSO 邮箱域名自动发现跳转（`sso` + `ssoDomains`）
- 双因素认证（TOTP / 备份码）与忘记密码 / 重置密码视图

---

## 4. 账户中心组件（`<AccountView />` / `<UserProfile />`）

`<AccountView />` 提供左侧导航 + 右侧卡片的完整个人安全与账户管理中心（`<UserProfile />` 为兼容包装）：

| 分区 | 对应原子卡片 | 核心能力 |
|---|---|---|
| `profile` | `ProfileCard`、`AvatarCard`、`EmailCard`、`PhoneCard` | 修改昵称/头像、发起与确认更换邮箱、绑定与验证手机号 |
| `security` | `PasswordCard`、`TwoFactorCard`、`PasskeysCard`、`ConnectedAccountsCard` | 修改密码、开启/关闭 TOTP 与查看恢复码、管理 Passkey、关联或解绑社交账号（防最后一种方式误删） |
| `sessions` | `SessionsCard`、`AuthorizedAppsCard` | 查看活跃设备并踢出其他会话、查看与撤销已授权站点 Grant |
| `api-keys` | `ApiKeysCard` | 当池开启 `apiKey` 能力时创建、复制、设置有效期及吊销个人 API Key |
| `danger` | `DeleteAccountCard` | 发起账号注销申请（进入 7 天冷静期墓碑期）并在冷静期内撤销注销 |

`<AccountView />` 支持 `hiddenCards?: readonly AccountViewCard[]` 按卡片过滤：可选值 `avatar`、`profile`、`email`、`phone`、`password`、`connectedAccounts`、`twoFactor`、`passkeys`、`sessions`、`authorizedApps`、`apiKeys`、`deleteAccount`。被隐藏的卡片不会渲染，也不触发对应数据请求（如隐藏 `passkeys` 不再调用 `listPasskeys`），对应导航项同步隐藏（`apiKeys` / `deleteAccount`）。典型用法：在租户自有域名内嵌账户中心时 `<AccountView hiddenCards={["passkeys"]} />`，因为 Passkey rpID 绑定认证域名，跨站内嵌必然不可用。

### 4.1 在 Astro 5 控制台通过 React island 嵌入（相对 `baseUrl` + 同源反向代理）

可在已有 Astro 5 后台路由中挂载 `<AccountView />`，复用同源反向代理（如 `/api/auth/band/*`）转发至 Band Auth 上游；最小示例见 [`examples/astro-react-island/`](../examples/astro-react-island/README.md)。

- **相对 `baseUrl`**：`normalizeBaseUrl` / `buildEndpointUrl` 保留路径前缀，浏览器端 `fetch("/api/auth/band/get-session")` 会按当前站点同源解析，并默认携带 `credentials: "include"`、`cache: "no-store"`。`<BandAuthProvider autoLoad>` 的加载逻辑在客户端 `useEffect` 中触发，但 SSR 阶段若直接调用客户端请求会因相对地址失败，因此页面应使用客户端渲染指令（Astro 写法为 `client:only="react"`），或显式传入 `autoLoad={false}` 并在浏览器挂载后再加载。
- **样式隔离**：在 `.astro` 页面或客户端入口导入 `@band-auth/react/styles.css`；所有类名包裹在 `.band-auth` 容器内。
- **宿主用户表同步**：`ProfileCard` / `EmailCard` 只更新 Band Auth 用户记录，不会自动推送业务库。可在 `<AccountView onUpdate={...} />` 回调或页面加载时，通过同源代理重新读取 `GET /get-session` 或 `GET /platform/account/profile`，按不可变的 `sub` 更新本地用户表；邮箱变更仅在 Auth 确认（`confirm-change` / `confirm-merge`）成功后同步，并处理本地邮箱唯一键冲突。

#### 完整 HTTP 路径清单（`AccountView` + Provider 默认行为）

以下路径均相对于 `baseUrl`；浏览器同源代理需在转发时剥掉代理前缀并补齐下列路径：

| 阶段 / 卡片 | 方法与路径 | 触发条件与说明 |
|---|---|---|
| Provider 初始化 | `GET /platform/branding?client_id=...` | `autoLoad` 时读取品牌配置 |
| Provider 初始化 | `GET /platform/login-methods?client_id=...` | `autoLoad` 时读取生效登录方式与能力开关 |
| Provider 初始化 / 刷新 | `GET /get-session` | 读取当前会话；401 视为未登录 |
| 账户中心初始加载 | `GET /platform/account/profile` | 读取档案、登录方式、已授权站点 |
| 账户中心初始加载 | `GET /list-sessions` | 读取会话列表；已登录挂载即调用 |
| 账户中心初始加载 | `GET /passkey/list-user-passkeys` | 仅 `capabilities.passkey=true` 且未隐藏 `passkeys` |
| 资料卡 | `PATCH /platform/account/profile` | `{ name }`，成功后刷新会话与账户数据 |
| 邮箱卡 | `POST /platform/account/email/request-change`<br>`POST /platform/account/email/confirm-change`<br>`POST /platform/account/email/confirm-merge` | 请求、确认换绑与合并冲突账号 |
| 手机卡 | `POST /phone-number/send-otp`<br>`POST /phone-number/verify` | 仅 `capabilities.phoneNumber=true` 且未隐藏 `phone` |
| 密码卡 | `POST /platform/account/change-password` | 修改密码并撤销其他会话 |
| 关联账号卡 | `POST /link-social`<br>`POST /platform/account/methods/unlink` | 绑定社交账号（`callbackURL` 为当前页面地址）与解绑 |
| 会话卡 | `GET /list-sessions`<br>`POST /revoke-session`<br>`POST /platform/account/sessions/:sessionId/revoke`<br>`POST /revoke-other-sessions` | 列表项含 `token` 时用 `/revoke-session`，否则用治理会话撤销接口；其余撤销走 `/revoke-other-sessions` |
| 已授权站点卡 | `POST /platform/account/grants/:siteId/revoke` | 撤销站点授权 |
| 双因素卡 | `POST /platform/account/2fa/setup`<br>`POST /platform/account/2fa/verify`<br>`POST /platform/account/2fa/disable`<br>`POST /two-factor/disable`<br>`POST /two-factor/generate-backup-codes` | 初始化、验证、关闭 TOTP 与生成恢复码 |
| Passkey 卡 | `GET /passkey/generate-register-options`<br>`POST /passkey/verify-registration`<br>`POST /passkey/delete-passkey` | 仅 `capabilities.passkey=true` 且未隐藏 `passkeys` |
| API Key 卡 | `GET /api-key/list`<br>`POST /api-key/create`<br>`POST /api-key/update`<br>`POST /api-key/delete` | 仅 `capabilities.apiKey=true` 且未隐藏 `apiKeys` |
| 注销账号卡 | `POST /platform/account/deletion/request`<br>`POST /platform/account/deletion/cancel` | 未隐藏 `deleteAccount` 时可用 |

代理白名单最小集：精确路径 `/platform/branding`、`/platform/login-methods`、`/get-session`、`/sign-out`、`/list-sessions`、`/revoke-session`、`/revoke-other-sessions`、`/link-social`；前缀 `/platform/account/`、`/passkey/`、`/two-factor/`。若启用 API Key 或手机号能力，再增加前缀 `/api-key/`、`/phone-number/`（或在 `hiddenCards` 隐藏 `apiKeys` / `phone` 或 Provider `capabilities` 关闭对应能力，避免调用）。

#### 同源反向代理、CSRF 与可信 Origin 约定

- **Cookie**：代理需移除上游 `Set-Cookie` 的 `Domain` 并把 `Path` 重写为 `/`，保留 `HttpOnly`、`Secure`（HTTPS 下）与合适的 `SameSite`，使浏览器后续同源请求自动携带会话 Cookie。
- **写请求 Origin**：`POST` / `PATCH` 的同源浏览器请求会带宿主站点 `Origin`；代理转发到上游时应将 `Origin` 设为认证域名（或确保宿主 Origin 在 Auth 动态可信 Origin 中）。Band Auth 对 `/platform/account/*` 写请求的治理校验会核对 `Origin` 与动态可信 Origin；同源代理设置上游认证域名 Origin、且过滤客户端伪造的 `sec-fetch-site` / `x-idp-tenant` 即可通过。正常浏览器同源请求无需额外 CORS。
- **可信 Origin 配置**：在 Auth 应用配置中将宿主精确 Origin（不含路径与尾斜杠）写入 `allowedCorsOrigins`（如 `https://app.example.com`）。`link-social` 传入的 `callbackURL` 是当前页面地址，其 Origin 也需属于可信来源；`customAccountUrl` 的 Origin 会自动纳入动态可信 Origin，`siteUrl` 仅用于「返回网站」按钮与 `UserButton` 受信任站点，不单独纳入动态可信 Origin。
- **回调地址**：保留既有 OIDC `redirectUris` 与 Back-Channel Logout 地址；账号中心请求走同源代理，不要求新增 OIDC 回调。`accountUiMode=custom` 时登录成功/自动登录与托管 `/account` 会改写跳转到 `customAccountUrl`，请确保该地址与宿主路由一致。

#### 账号中心界面模式与分区隐藏

- Auth 应用配置建议：`accountUiMode = custom`、`customAccountUrl = https://app.example.com/dashboard/account`（仅 `https:`，本地开发允许 `http://localhost`）、`siteUrl = https://app.example.com`；`loginUiMode` 独立配置，不影响已有自建登录页与 OIDC 回调。
- 隐藏 `apiKeys` 与 `deleteAccount` 可分别去掉「API 密钥」与「危险操作」卡片及其导航项，且不会发起 `/api-key/list`：`<AccountView hiddenCards={["apiKeys", "deleteAccount"]} />`。`danger` 分区没有品牌/能力开关，只能通过 `hiddenCards` 的 `deleteAccount` 隐藏；`api-keys` 还受 `capabilities.apiKey` 控制。跨站内嵌建议同时隐藏 `passkeys`。
- 隐藏 `sessions` / `authorizedApps` 只隐藏卡片与对应请求分支；`AccountView` 在已认证挂载时仍会调用 `GET /list-sessions`，代理白名单需常备 `/list-sessions`。

#### 账号注销与会话撤销对业务侧的影响

- **注销申请**：`POST /platform/account/deletion/request` 校验当前密码 / 双因素 / step-up 后进入冷静期（默认 7 天），期间账号仍可用且可调用 `deletion/cancel` 撤销；不会立即删除用户或撤销会话。
- **冷静期到期**：后台定时任务执行永久删除：写入标识墓碑、撤销全部会话与 OAuth 令牌、删除用户；向已授权站点发送 `account_deleted` Back-Channel logout token（仅含 `sub`，无 `sid`）、按配置投递租户 `user.deleted` Webhook，并发送完成邮件。宿主收到 logout token 后应吊销该用户所有本地业务会话，并按自身数据策略清理/匿名化业务数据。
- **会话撤销 / 改密**：`revoke-session`、`revoke-other-sessions`、`sign-out` 或修改密码会删除/撤销 Auth 会话并触发 Back-Channel Logout；单会话撤销事件可携带 `sid`，改密与注销事件不含 `sid`。宿主应验签 `logout+jwt`、做 `jti` 重放防护，并按 `sid`（若支持）或 `sub` 吊销对应本地会话。

---

## 5. 多租户组织与团队组件（`<OrganizationView />`）

当用户池开启 `organization` 能力时，可挂载 `<OrganizationView />` 与 `<OrganizationSwitcher />` 完成 B2B 多租户团队协作：

- **组织切换与创建**：`<OrganizationSwitcher />`、`<CreateOrganizationDialog />`、`OrganizationSettingsCard`
- **成员与邀请**：`MembersCard`、`InvitationsCard`、`<AcceptInvitation />`、`<LeaveOrganizationDialog />`
- **团队分组**：`TeamsCard`（创建团队与分配成员）
- **动态角色权限**：`RolesCard`（定义/修改/删除动态权限矩阵，配合服务端强制拦截）
- **组织级 API Key**：`OrganizationApiKeysCard`

---

## 6. RFC 8628 设备码授权组件（`<DeviceApproval />`）

当用户池开启 `deviceAuthorization` 能力时，CLI 或智能电视等无浏览器设备发起设备码授权后，用户访问门户 `/device`（或宿主站内嵌路由）可渲染 `<DeviceApproval />`：

1. 自动读取或手工输入 `user_code`；
2. 展示当前即将授予的客户端名称与权限范围（`scope`）；
3. 用户点击「批准授权」或「拒绝」完成设备流闭环。

配套参考工程见 [`examples/react-embedded/`](../examples/react-embedded/README.md)。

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
| `appearance` | `BandAuthAppearance` | 覆写 `--idp-primary`、`--idp-radius` 等主题 CSS 变量及根容器 `className` |
| `classNames` | `BandAuthClassNames` | 按语义插槽（`root`、`card`、`button`、`input` 等）追加外部样式类 |
| `capabilities` | `Partial<BandAuthCapabilities>` | 本地预览覆写；注意真实安全边界始终由服务端三层策略强制校验 |
| `autoLoad` | `boolean` | 默认 `true`；SSR 或特定路由需要手动加载时可设为 `false` |

### 常用 Hooks 与守卫组件

- Hooks：`useBandAuth()`、`useSession()`、`useBranding()`、`useCapabilities()`、`useLocalization()`
- 控制流组件：`<SignedIn>`、`<SignedOut>`、`<RedirectToSignIn />`
- 导航与用户菜单：`<UserButton showEmail />`、`<AccountSwitcher />`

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

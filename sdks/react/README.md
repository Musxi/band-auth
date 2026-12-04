# @band-auth/react

面向客户应用与自服务控制台的嵌入式身份认证 React 组件库与 Hooks（基于 `@band-auth/js`）。

## 入口说明

- `@band-auth/react`：核心 Provider、Hooks 与 C 端组件（`BandAuthProvider`、`SignIn`、`SignUp`、`UserButton`、`UserProfile`）
- `@band-auth/react/admin`：嵌入式管理台组件（`BandAuthAdminConsole`，M1 占位导出，M4 填充完整管理组件）
- `@band-auth/react/styles.css`：基于 Tailwind v4（`ba:` 前缀 + `.band-auth` 容器作用域隔离）的组件样式表

## 快速开始

```tsx
import "@band-auth/react/styles.css";
import { BandAuthProvider, SignIn, UserButton } from "@band-auth/react";

export function App() {
  return (
    <BandAuthProvider
      transport={{ kind: "session", baseUrl: "https://auth.example.com", clientId: "cid_app" }}
      locale="zh-CN"
      classNames={{ card: "shadow-md" }}
    >
      <UserButton />
      <SignIn />
    </BandAuthProvider>
  );
}
```

## 导出组件与 Hooks

- `<BandAuthProvider>`（兼容别名 `<IdpAuthProvider>`）：支持注入 `client`、`transport`（`session` / `console` / `widget`）或 `baseUrl` / `clientId`，支持 `locale`（`zh-CN` / `en-US`）、`localization` 深度文案覆写、`classNames` 插槽定制，自动注入 `--idp-primary` / `--idp-radius` CSS 变量并包裹 `className="band-auth"` 隔离容器
- `useBandAuth()`（兼容别名 `useIdpAuth()`）/ `useSession()` / `useBranding()` / `useLocalization()`
- `<SignIn />`：支持邮箱/用户名密码、邮箱/手机 OTP、免密链接、Passkey、社交登录、2FA 二次验证与 OAuth `continue`
- `<SignUp />`：自动依据 `branding.signupEnabled` 控制注册展示
- `<UserButton />`：用户头像菜单、跳转个人中心与退出登录
- `<UserProfile />`：资料修改、改密、会话管理、Passkey 与 TOTP 2FA 管理
- `<BandAuthAdminConsole />`（来自 `@band-auth/react/admin`）：嵌入式管理控制台组件

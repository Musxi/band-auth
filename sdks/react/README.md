# @idp/react

面向客户应用的嵌入式认证 React 组件库与 Hooks（基于 `@idp/js`）。

## 导出组件与 Hooks

- `<IdpAuthProvider>`：自动拉取品牌配置、登录方式与当前会话，并注入 `--idp-primary` / `--idp-radius` CSS 变量
- `useIdpAuth()` / `useSession()` / `useBranding()`
- `<SignIn />`：支持邮箱/用户名密码、OTP、免密链接、Passkey、社交登录、2FA 二次验证与 OAuth `continue`
- `<SignUp />`：自动依据 `branding.signupEnabled` 控制注册展示
- `<UserButton />`：用户头像菜单、跳转个人中心与退出登录
- `<UserProfile />`：资料修改、改密、会话管理、Passkey 与 TOTP 2FA 管理

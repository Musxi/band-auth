# 示例：Astro 5 + React island 嵌入账户中心（`@band-auth/react`）

本示例演示在已有 Astro 5 控制台中，通过 `@astrojs/react` 挂载 `<BandAuthProvider>` + `<AccountView />`，并复用同源反向代理 `/api/auth/band/*` 访问 Band Auth 上游。

> **定位**：最小片段参考（仅 `tsc --noEmit` 类型检查）；同源代理的完整路径白名单、Cookie/Origin 约定与宿主用户表同步说明见 [USER-MANAGEMENT-UI-GUIDE.md](../../docs/USER-MANAGEMENT-UI-GUIDE.md) 的账户中心章节。

## 包含文件

- `src/config/auth-ui.ts`：宿主后台 UI 配置（`branding`、`copy`、`ThemeSpec v1` 主题来源、`locale`、`localization`、`hiddenCards`、`capabilities`）的最小示例，提供 `toThemeSpec()` 适配器做统一归一化；修改该配置即可替换主题、文案与卡片显隐，无需改 SDK 源码或重新构建 SDK；
- `src/components/account-island.tsx`：使用相对 `baseUrl="/api/auth/band"`，将配置作为 `brandingOverride` / `localization` / `capabilities` / `hiddenCards` 传入 `<BandAuthProvider>` 与 `<AccountView>`，并隐藏跨站不可用的 Passkey、不需要的 API Key 与账号注销分区；
- `src/pages/dashboard/account.astro`：导入 `@band-auth/react/styles.css`，从宿主配置读取 UI 参数，用 `client:only="react"` 挂载 React island，避免 SSR 阶段访问浏览器地址与 Cookie；
- `astro.config.mjs`：注册 `@astrojs/react` 集成。

## 接入要点

1. 浏览器端相对 `baseUrl` 会被 `fetch` 解析为当前站点同源地址，请求自动携带 `credentials: "include"`；`autoLoad` 仅在客户端 effect 中触发，因此页面应使用 `client:only="react"`（或显式 `autoLoad={false}`）。
2. 反向代理必须补齐账户中心路径（完整清单见指南）：除 `/platform/account/*`、`/passkey/*`、`/two-factor/*`、`/get-session`、`/sign-out` 外，还需放行 `/list-sessions`、`/revoke-session`、`/revoke-other-sessions`、`/link-social`；开启对应能力时再放行 `/api-key/*` 与 `/phone-number/*`。
3. 写请求由代理设置上游 `Origin` 为认证域名，并保持浏览器同源 `Origin` 为宿主站点；宿主站点的精确 Origin 需在 Auth 应用 `allowedCorsOrigins` 中登记（`link-social` 回调同样依赖可信 Origin）。
4. Auth 管理台应用配置建议：`accountUiMode=custom`、`customAccountUrl=https://app.example.com/dashboard/account`、`siteUrl=https://app.example.com`；已有 OIDC 回调地址、Back-Channel Logout 地址无需因此改动。
5. 配置驱动边界：
   - 主题统一使用 `ThemeSpec v1`（`schemaVersion: 1`、`mode`、`preset`、`color` / `colorDark`、`radius`、`font`、`density`、`shadow`、`layout`）；颜色仅接受 `#RRGGBB`，移除 `preset: "custom"`、自定义字体栈 `fontFamily` / `fontFamilyMono`、`cssVars` 与 `customCss`；由 `toThemeSpec()` 归一化后以 `brandingOverride.theme` 传入，`themeSpec.mode` 同时作为 `themeMode`；优先级 `appearance.variables` > `brandingOverride.theme` > `/platform/branding`；
   - 文案、错误码与第三方服务商名称通过 `localization` 覆盖（`localization.account` / `signIn` / `errors` / `providers` 等，支持深层局部覆盖）；`providers` 可将 `google` / `github` 等映射为业务自定义称谓；
   - `hiddenCards` 与 `capabilities` 直接由宿主配置读取后作为 props 传入即可，无需在 Auth 服务端新增字段；`capabilities` 仅影响前端入口显隐，服务端策略仍是最终安全边界。

## 环境变量与校验

```env
PUBLIC_BAND_AUTH_CLIENT_ID=cs_live_app_xxx
```

在示例依赖已安装的环境中：

```bash
corepack pnpm@10.15.0 run typecheck
```

仓库根离线校验：

```bash
corepack pnpm@10.15.0 run check:examples
```

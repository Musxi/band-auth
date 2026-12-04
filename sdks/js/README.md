# @band-auth/js

面向浏览器与无头应用的轻量身份认证 SDK（Experience API、Account API 与组织/API Key/设备/SSO 插件模块），纯 ESM + 完整 TypeScript 类型声明，零运行时第三方依赖。

## 安装与构建

```bash
pnpm --filter @band-auth/js build
```

## 快速开始

```ts
import {
  BandAuthError,
  BandAuthErrorCode,
  createBandAuthClient,
} from "@band-auth/js";

const client = createBandAuthClient({
  baseUrl: "https://auth.example.com/t/acme",
  clientId: "your_client_id",
});

const branding = await client.getBranding();
const methods = await client.getLoginMethods();

try {
  const result = await client.signInWithEmail({
    email: "alice@example.com",
    password: "StrongPassword#2026",
  });
  if (result.twoFactorRedirect) {
    await client.verifyTotp({ code: "123456" });
  }
} catch (err) {
  if (err instanceof BandAuthError && err.code === BandAuthErrorCode.POOL_MISMATCH) {
    console.error(err.code, err.message, err.errorDescription);
  }
}
```

## 三态传输模式（`session` / `console` / `widget`）

```ts
const widgetClient = createBandAuthClient({
  transport: {
    kind: "widget",
    baseUrl: "https://auth.example.com/t/acme",
    getToken: async () => await fetchShortLivedWidgetToken(),
  },
});

// widget 模式自动注入 Authorization: Bearer <token>
// 遇到 401 widget_token_expired 时会自动调用一次 getToken() 并重试 1 次
const profile = await widgetClient.getAccountProfile();
```

## 插件命名空间示例

```ts
// 组织与团队管理
const orgs = await client.organization.list();
await client.organization.createTeam({ name: "Engineering", organizationId: orgs[0]?.id });

// API Key 管理（用户级或组织级）
const key = await client.apiKey.create({ name: "CLI Token", organizationId: orgs[0]?.id });

// 设备授权流 & 企业 SSO
const deviceCode = await client.device.requestCode({ scope: "openid profile" });
const sso = await client.sso.discover({ email: "alice@acme.com" });
```

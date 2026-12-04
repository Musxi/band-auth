# @idp/js

面向浏览器与无头应用的轻量身份认证 SDK（Experience API + Account API），纯 ESM + 完整 TypeScript 类型声明，零运行时第三方依赖。

## 安装与构建

```bash
pnpm --filter @idp/js build
```

## 快速开始

```ts
import { createIdpClient, IdpError } from "@idp/js";

const client = createIdpClient({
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
  if (err instanceof IdpError) {
    console.error(err.code, err.message, err.errorDescription);
  }
}
```

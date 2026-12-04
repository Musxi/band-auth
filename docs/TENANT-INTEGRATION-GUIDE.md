# Band Auth 租户对接完整指南

面向接入 Band Auth 的**租户管理者与接入端工程师**。读完本文，你可以完成从零开户、创建用户池与域名、定制登录品牌，到在自己网站上线的完整接入。

> 本指南关注**接入流程与选型决策**；底层协议参数与错误码规范见 [TENANT-INTEGRATION-v1.md](./TENANT-INTEGRATION-v1.md)，无头 API 明细见 [HEADLESS-API.md](./HEADLESS-API.md)。

---

## 一、开始前先理解三个概念

Band Auth 采用「**平台 → 租户 → 用户池 → 应用**」四层架构（[ADR-004](./adr/ADR-004-user-pools.md)）：

| 层级 | 作用 | 例子 |
|---|---|---|
| **租户（Tenant）** | 你的组织与管理台边界，集中管理域名、品牌与账号池 | 某某公司、某个产品线团队 |
| **用户池（User Pool）** | **账号与会话的边界**：同池内邮箱唯一、密码通用；不同池互不相通 | `main` 主池（旗下 3 个网站共用）、`partner` 独立池 |
| **应用（Site / Client）** | 你的单个网站或应用，挂在某一个用户池下，分配独立的 `client_id` / `client_secret` | 官网、SaaS 控制台、移动端后台 |

### 选共享池还是独立池？

- **多个网站希望共享账号**：把它们建在同一个用户池下（默认主池 `main`）。同池网站若挂载在**同一个根域名**的认证域下（如 `a.example.com` 与 `b.example.com` 共用 `auth.example.com`），浏览器还会自动免登录（SSO）。
- **某站点需要彻底隔离用户**：在新建应用时选择「**新建独立用户池**」，即使同一自然人在主池注册过，在新池也是完全独立的账号。
- **重要锁定规则**：应用一旦产生了授权用户记录（`cidSiteGrant` / 会话），界面与接口会**锁定更换用户池**（返回 `409 Conflict`），请在上线有真实用户前确定分池策略。

---

## 二、控制台 4 步准备（管理员视角）

登录平台控制台 `/admin/`（**首次登录按安全基线强制绑定 2FA TOTP**，高危写操作需 5 分钟 Step-Up 验证）：

### 第 1 步：确认或创建用户池
在「租户管理 → 用户池」查看默认主池 `main`：
- **终端用户注册开关（`signupEnabled`）**：新建池默认**关闭**，仅限后台或管理员建号。如面向公众开放自助注册，请显式开启；
- **`subScope`**：
  - `pool`（默认，推荐）：同用户池下的多个应用拿到相同的外部唯一标识 `sub`；
  - `app`：每个应用拿到彼此独立的 `sub`（适合多站间需要匿名的场景）。

### 第 2 步：选择认证入口（自定义域名 vs 兜底路径）

| 接入入口 | 示例地址（即后续 `issuer`） | 适用场景与限制 |
|---|---|---|
| **自定义域名（正式白标推荐）** | `https://auth.example.com` | **终端用户对平台零感知**；支持全部三档界面与 Passkey；支持跨子域自动 SSO |
| **平台兜底路径（零配置测试）** | `https://auth.api.band/t/{租户}/`（或指定池 `https://auth.api.band/t/{租户}/{池}`） | 免费零 DNS 配置；**仅支持档位 ① 托管页**，默认关闭 Passkey |

**自定义域名绑定流程（控制台「域名管理」面板）：**
1. 填写子域名（如 `auth.example.com`）并绑定到目标用户池；
2. 按控制台展示的 **CNAME 记录** 与 TXT 所有权校验记录，在你的域名 DNS 服务商处添加解析（使用 Cloudflare DNS 时建议先保持灰云 DNS-only 完成 SaaS 校验）；
3. 点击「刷新状态」（或等待平台定时任务轮询），当主机状态与 SSL 证书均为 `active` 时即正式生效。

### 第 3 步：配置白标品牌
在「品牌编辑器」选择**用户池默认品牌**或**单应用覆盖品牌**，右侧可实时预览登录卡片效果：
- 设置应用名称、亮/暗双模式 Logo、Favicon、主题主色、圆角、暗色模式（`auto` / `light` / `dark`）；
- 自定义标题、副标题、协议链接（服务条款与隐私政策）及白名单安全 CSS；
- 非平台自用入口默认隐藏平台标识（`hidePlatformBrand: true`），终端用户全程只看到你的品牌。

### 第 4 步：创建应用并选择登录界面档位
在「新建应用向导」中填写回调地址 `redirect_uri`（生产必须 `https://`，且同应用所有回调必须共享同一主机名），并选择界面模式 `loginUiMode`：

- **档位 ① `hosted`（默认）**：使用平台按你的品牌实时渲染的白标托管页；
- **档位 ② `embedded`**：在你的 React 前端里直接嵌入 `@band-auth/react` 组件；
- **档位 ③ `custom`**：你完全自己编写登录页面，填写 `customLoginUrl` 与 `customAccountUrl`。

> 保存后会一次性展示 `client_id` 与 `client_secret`。`client_secret` 仅存哈希，无法再次查看，请立刻存入服务端环境变量；若丢失可在应用详情抽屉使用无停机双密钥重叠轮换。

---

## 三、按所选档位完成代码对接

> 无论采用哪一档登录界面，**换取令牌与建立业务会话必须由你的服务端完成**，严禁把 `client_secret` 暴露到浏览器产物中。详情抽屉的「**快速接入**」标签页已为你预填好当前应用的配置片段。

### 档位 ①：托管白标页 + `@band-auth/oidc-client`（零前端开发，最快上线）

适用：绝大多数网站，开箱支持密码、邮箱 OTP、Magic Link、Google/GitHub/微信扫码、2FA 与 Passkey。

1. 在站点接入 `@band-auth/oidc-client`（[完整示例见 `examples/hosted-oidc/`](../examples/hosted-oidc/README.md)）：

```ts
import {
  JwksCache,
  buildAuthorizationUrl,
  createPkcePair,
  exchangeCode,
  randomToken,
  verifyIdToken,
} from "@band-auth/oidc-client";

const oidcConfig = {
  issuer: "https://auth.example.com", // 兜底路径模式填写 https://auth.api.band/t/{tenant}
  clientId: process.env.OIDC_CLIENT_ID!,
  clientSecret: process.env.OIDC_CLIENT_SECRET!,
  redirectUri: "https://app.example.com/api/auth/oidc/callback",
};
const jwks = new JwksCache();

// 1. 发起登录（重定向到你的白标登录页）
export async function startLogin() {
  const { verifier, challenge } = await createPkcePair();
  const state = randomToken();
  const nonce = randomToken();
  // 把 { verifier, nonce } 与 state 绑定存入一次性临时存储（10 分钟过期）
  return buildAuthorizationUrl(oidcConfig, {
    state,
    nonce,
    codeChallenge: challenge,
  });
}

// 2. 回调换票与验签（请以 claims.sub 作为本地用户外键，不要用邮箱做主键）
export async function handleCallback(code: string, codeVerifier: string, expectedNonce: string) {
  const tokens = await exchangeCode(oidcConfig, { code, codeVerifier });
  const claims = await verifyIdToken(tokens.idToken, {
    issuer: oidcConfig.issuer,
    clientId: oidcConfig.clientId,
    nonce: expectedNonce,
    jwks,
  });
  return { sub: claims.sub, email: claims.email, name: claims.name, idToken: tokens.idToken };
}
```

2. 必接 **Back-Channel Logout** 接收接口（`backchannel_logout_uri`）：使用 `verifyLogoutToken()` 校验 `logout_token`、对 `jti` 做防重放，并按 `sid` 或 `sub` 删除本地业务会话，确保平台侧封禁或踢下线即时生效。

---

### 档位 ②：React 组件嵌入（`@band-auth/react` + `@band-auth/react/admin`）

适用：React / Vite / Next.js 应用，希望把登录卡片、账户中心、多租户组织甚至 B 端管理微件直接融进自己网站的页面布局。

**前提条件（满足其一即可让浏览器正常携带 `HttpOnly` 会话 Cookie）：**
- **同根自定义域名**（推荐）：业务站是 `https://app.example.com`，认证域名配 `https://auth.example.com`，并在应用配置把 `https://app.example.com` 加入 `allowedCorsOrigins`；
- **同域反向代理**：无自定义域名时，可直接使用 `@band-auth/hono` `authProxy()` 或 `@band-auth/next` `createNextAuthProxy()` 把 `/api/auth/*` 转发给 Band Auth（示例见 `examples/custom-headless-ui/` 与 `examples/hono-worker/`）。

**前端接入示例（[完整工程见 `examples/react-embedded/`](../examples/react-embedded/README.md)）：**

```tsx
import "@band-auth/react/styles.css";
import {
  AccountView,
  BandAuthProvider,
  SignIn,
  UserButton,
  useSession,
} from "@band-auth/react";

export function App() {
  const oauthQuery =
    new URLSearchParams(window.location.search).get("oauth_query") ?? undefined;

  return (
    <BandAuthProvider
      transport={{
        kind: "session",
        baseUrl: "https://auth.example.com",
        clientId: "cs_live_app_xxx",
      }}
    >
      <Header />
      <Main oauthQuery={oauthQuery} />
    </BandAuthProvider>
  );
}

function Header() {
  return <UserButton showEmail />;
}

function Main({ oauthQuery }: { oauthQuery?: string }) {
  const { loaded, isAuthenticated } = useSession();
  if (!loaded) return <p>正在检查登录状态…</p>;
  if (!isAuthenticated) return <SignIn oauthQuery={oauthQuery} />;
  return <AccountView />;
}
```

> 更多组件与接入手册：
> - C 端认证、账户中心、组织与设备码组件全指南：[USER-MANAGEMENT-UI-GUIDE.md](./USER-MANAGEMENT-UI-GUIDE.md)
> - B 端嵌入式管理微件与 15 分钟 Widget Token：[ADMIN-WIDGETS.md](./ADMIN-WIDGETS.md)
> - 服务端框架快速接入（Astro / Hono / Cloudflare Pages / Next.js）：[SERVER-SDK.md](./SERVER-SDK.md)
> - 嵌入模式下拿到认证中心会话后，若业务后端仍通过标准 OIDC 拿 `id_token`，只需从业务站发起一次 `/oauth2/authorize`（携带 `prompt=none` 或已有会话），用户无感静默完成回调换票。

---

### 档位 ③：完全自建登录页（`@band-auth/js` Headless）

适用：对 UI、动效与表单交互有 100% 控制要求的产品。

1. 在控制台把应用 `loginUiMode` 设为 `custom`，填好你的 `customLoginUrl`（如 `https://app.example.com/login`），并把 `https://app.example.com` 加入 `allowedCorsOrigins`。
2. **授权流转闭环**：
   - 当未登录用户触发 `/oauth2/authorize` 时，Band Auth 会将浏览器 **302 重定向到你的 `customLoginUrl`**，并在查询参数中保留签名信息及 `oauth_query`；
   - 你的页面使用 `@band-auth/js` 的 `createIdpClient` 完成密码 / OTP / 2FA 登录后，调用 `client.continueOAuthAuthorization(oauthQuery)`；
   - 服务端校验签名与会话后返回含 `code` 与 `state` 的回调地址，前端跳回即可接上标准 OIDC 回调换票（[完整代码与反代示例见 `examples/custom-headless-ui/`](../examples/custom-headless-ui/README.md)）：

```ts
import { IdpError, createIdpClient } from "@band-auth/js";

const client = createIdpClient({
  baseUrl: "https://auth.example.com", // 若走同域反代可填 `${window.location.origin}/api/auth`
  clientId: "cs_live_app_xxx",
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
    if (err instanceof IdpError) {
      console.error(err.code, err.message);
    }
  }
}
```

---

## 四、上线前自检清单

1. **跑通平台接入自检脚本**（上线写业务前先跑一次，可直接排查配置问题）：
   ```bash
   node scripts/tenant-selfcheck.mjs --issuer https://auth.example.com
   ```
2. 核对应用所属**用户池**已不可逆锁定策略（多站是否共享主池、独立站是否已建独立池）。
3. 确认应用回调 `redirect_uri` 与 `post_logout_redirect_uri` 为 `https://` 且与控制台登记**逐字符一致**。
4. 确认本地业务表以 `claims.sub` 为用户主键（**不要使用 `email` 关联本地用户**）。
5. 确认已实现并测试 `backchannel_logout_uri`（验证 `logout_token` + 防重放 + 清理本地会话 + 5 秒内回 `2xx`）。
6. 使用档位 ②/③ 时，确认认证域与业务域满足**同根域名**（或已配置 `/api/auth/*` 反代）且精确 origin 已加入 `allowedCorsOrigins`。

---

## 五、常见报错与排查速查

| 现象 / 错误码 | 常见原因 | 解决方法 |
|---|---|---|
| `403 POOL_MISMATCH` | 请求的入口域名或 `/t/{租户}/{池}` 与 `client_id` 所属用户池不一致 | 检查业务侧 `issuer` 是否填成了其他池的域名或平台根域名 |
| `403 SIGNUP_DISABLED` | 当前用户池未开启自主注册，或误访问了平台主域 `/sign-up` | 到控制台「用户池设置」开启对应池的 `signupEnabled`，不要直接调平台主域注册 |
| `403 invalid_origin` | 浏览器跨域直连未登记 Origin，或伪造请求头 | 在应用配置把精确前端 Origin（如 `https://app.example.com`）填入 `allowedCorsOrigins` |
| `404` 域名或租户入口不存在 | 自定义域名尚未激活或 DNS 解析错了站点，或访问了未知 Host | 在控制台「域名管理」确认状态与 SSL 均为 `active` |
| `409 Conflict` 无法更换用户池 | 该应用已经存在授权用户记录或 grant | 已有用户的应用禁止直接切池，需新建应用或在无用户前调整 |
| 登录后回到网站依然显示未登录 | 跨根域名（如 `site-a.com` 嵌入调 `auth.api.band`）导致浏览器拦截第三方 Cookie | 给租户绑定同根自定义域名（`auth.site-a.com`），或在业务服务端反代 `/api/auth/*` |
| 兜底路径模式 Passkey 按钮不显示 | `/t/{租户}/` 共享平台主域时为防不同池 Passkey 混淆，默认禁用 | 为该租户配置独立的自定义认证域名即可开启 Passkey |
| 社交/Google 登录按钮不显示 | 平台或租户策略未勾选，或服务端未配对应 OAuth Secret | 确认平台 `SOCIAL_PROVIDERS` 已启用且策略勾选对应方式（见 [SOCIAL-PROVIDERS.md](./SOCIAL-PROVIDERS.md)） |

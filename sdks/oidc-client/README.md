# @band-auth/oidc-client

面向标准中央身份平台的最小 OIDC 客户端（v0.2.0）。零运行时依赖，Node 20+ / 现代浏览器 / Cloudflare Workers 通用（原生支持 WebCrypto Ed25519 / RS256 / ES256 验签及 RFC 6749 §2.3.1 标准 URL 编码 Basic Auth）。

它只做四件事：拼授权地址、换票、验 ID Token、验 Back-Channel Logout 令牌。**不管理会话、不存令牌**——这两件事各站点有自己的做法，SDK 不替你做决定。

## 安装

当前未发布到公共 registry，按下面任一方式引入：

```bash
# 方式一：从仓库复制（最快）
cp -r <repo>/sdks/oidc-client ./vendor/oidc-client

# 方式二：file 依赖
npm install <repo>/sdks/oidc-client
```

## 快速开始

```js
import {
  JwksCache, buildAuthorizationUrl, createPkcePair, exchangeCode,
  randomToken, verifyIdToken,
} from "@band-auth/oidc-client";

const config = {
  issuer: "https://auth.example.com",
  clientId: process.env.OIDC_CLIENT_ID,
  clientSecret: process.env.OIDC_CLIENT_SECRET, // 只在服务端
  redirectUri: "https://app.example.com/api/auth/oidc/callback",
};

const jwks = new JwksCache(); // 进程内缓存 5 分钟，kid 未命中带 30 秒冷却刷新

// 1) 发起登录
export async function start(req, res) {
  const { verifier, challenge } = await createPkcePair();
  const state = randomToken();
  const nonce = randomToken();
  await savePending(state, { verifier, nonce }); // 一次性，建议 10 分钟过期
  res.redirect(buildAuthorizationUrl(config, { state, nonce, codeChallenge: challenge }));
}

// 2) 回调
export async function callback(req, res) {
  const pending = await takePending(req.query.state); // 取出即删
  if (!pending) return res.status(400).send("state 无效");
  if (req.query.error) return res.status(401).send("用户取消或授权失败");

  const tokens = await exchangeCode(config, {
    code: req.query.code,
    codeVerifier: pending.verifier,
  });

  const claims = await verifyIdToken(tokens.idToken, {
    issuer: config.issuer,
    clientId: config.clientId,
    nonce: pending.nonce,
    jwks,
  });

  // claims.sub 是本站点的稳定用户标识；不要用邮箱当主键
  await createSession(req, res, { sub: claims.sub, idToken: tokens.idToken });
  res.redirect("/");
}
```

## Back-Channel Logout

```js
import { verifyLogoutToken } from "@band-auth/oidc-client";

export async function backchannel(req, res) {
  const token = new URLSearchParams(req.body).get("logout_token");
  if (!token) return res.status(400).end();

  let claims;
  try {
    claims = await verifyLogoutToken(token, {
      issuer: config.issuer,
      clientId: config.clientId,
      jwks,
    });
  } catch {
    return res.status(400).end();
  }

  if (await seenJti(claims.jti)) return res.status(200).end(); // 幂等
  await markJti(claims.jti);

  // sid 有值只删该会话；无值删该 sub 的全部会话
  await deleteSessions(claims.sid ? { sid: claims.sid } : { sub: claims.sub });
  res.status(200).end();
}
```

## API

| 导出 | 作用 |
|---|---|
| `createPkcePair()` | 生成 `{ verifier, challenge }`，S256 |
| `createCodeChallenge(verifier)` | 由 verifier 复算 challenge |
| `randomToken(bytes?)` | URL 安全随机串，用于 state / nonce |
| `buildAuthorizationUrl(config, opts)` | 拼 `/oauth2/authorize` |
| `buildEndSessionUrl(config, opts)` | 拼 `/oauth2/end-session` |
| `discover(config)` | 读 discovery 并校验 issuer |
| `exchangeCode(config, opts)` | 授权码换票，返回 `{ accessToken, idToken, claims, ... }` |
| `verifyIdToken(token, opts)` | 验签（EdDSA/RS256/ES256）+ iss/aud/azp/exp/iat/nonce |
| `verifyLogoutToken(token, opts)` | 验 typ/events/jti/无 nonce/exp-iat/sid |
| `JwksCache` | 按 issuer 缓存 JWKS，kid 未命中带冷却窗口刷新 |
| `OidcClientError` | 带 `code` 的错误类型 |

## 边界

- 支持平台默认 `EdDSA`（Ed25519）及 `RS256`、`ES256`，严格绑定 JWK 密钥类型并显式拒绝 `alg=none`。
- 平台不签发 `refresh_token`，`exchangeCode` 也不会返回它。
- 回调地址必须与平台登记值逐字符一致；同一站点只能有一个回调主机。
- `sub` 默认按站点隔离（pairwise），跨站点不可比。

规范细节见 `docs/TENANT-INTEGRATION-v1.md`；接入前可先跑 `npx band-auth-selfcheck --issuer <issuer>` 自检平台侧配置（源码仓内亦可用 `node scripts/tenant-selfcheck.mjs --issuer <issuer>`）。

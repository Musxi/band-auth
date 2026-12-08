# 租户接入规范 v1.0

面向接入方的服务端工程师。目标是：读完本文 + 拿到一组应用凭据与 `issuer` 地址，就能在自己站点完成登录，不需要平台方改代码。

- 适用对象：使用中央身份平台（Band Auth）作为统一登录的站点（下称「应用 / 站点」，归属某租户下的指定「用户池」）
- 协议基线：OIDC Core 1.0、OAuth 2.1 授权码 + PKCE

---

## 一、你会拿到什么（以及两种 Issuer 模式）

平台采用**「租户 → 用户池 → 应用」三层隔离模型**：每个应用归属某租户下的唯一用户池，且平台按请求入口（自定义域名或路径前缀）唯一确定用户池。根据接入方式不同，你会拿到以下两种形态之一的 `issuer`：

| 模式 | `issuer` 示例 | 适用场景与差异 |
|---|---|---|
| **自定义域名模式（推荐）** | `https://auth.example.com` | 绑定租户自有认证子域（CNAME 至平台），登录全程停留在品牌域内；支持 Passkey、独立域名 Cookie 与全部登录方式 |
| **平台兜底路径模式** | `https://auth.api.band/t/{租户}/`<br>或 `https://auth.api.band/t/{租户}/{池}/` | 无需配置 DNS/自定义域名即可快速联调或上线；默认主池可省略 `{池}`；因共享平台主机名，**自动关闭 Passkey**，Cookie 严格限定在该路径前缀内 |

你将获得的应用配置项如下：

| 项 | 示例 | 说明 |
|---|---|---|
| issuer | `https://auth.example.com` 或 `https://auth.api.band/t/{租户}/` | 所有端点的基地址，也是 token 里的 `iss`（**请勿在末尾多加或漏掉路径前缀**） |
| client_id | `cs_live_app_xxx` | 应用唯一标识 |
| client_secret | 一次性展示 | 只存哈希，丢失只能轮换，无法找回 |
| redirect_uri | `https://app.example.com/api/auth/oidc/callback` | 必须与登记值逐字符一致 |
| post_logout_redirect_uri | `https://app.example.com/` | 可选，用于登出后回跳 |
| backchannel_logout_uri | `https://app.example.com/api/auth/oidc/backchannel` | 可选，用于接收强制登出 |
| scopes | `openid profile email` | 固定三项，不支持自定义 scope |

Discovery 地址固定为 `<issuer>/.well-known/openid-configuration`（例如自定义域名下为 `https://auth.example.com/.well-known/openid-configuration`，兜底路径下为 `https://auth.api.band/t/{租户}/.well-known/openid-configuration`）。请始终以 Discovery 返回为准，不要自行硬编码端点路径。

## 二、端点（相对于 `<issuer>`）

以下路径均以你的 `issuer` 为前缀拼接（即 `<issuer>/oauth2/authorize` 等，若使用 `/t/{租户}/` 兜底地址则自动携带该路径前缀）：

| 用途 | 相对 `<issuer>` 路径 |
|---|---|
| Discovery | `/.well-known/openid-configuration` |
| 授权 | `/oauth2/authorize` |
| 换票 | `/oauth2/token` |
| 用户信息 | `/oauth2/userinfo` |
| 结束会话 | `/oauth2/end-session` |
| 令牌自省 | `/oauth2/introspect` |
| 令牌撤销 | `/oauth2/revoke` |
| 公钥 | `/jwks` |

> 注意：平台主域名（不带 `/t/{租户}/` 前缀且非管理员后台的路径）仅用于平台自身管理与运维，不再向普通用户开放无归属注册或通用登录，请勿把业务流量直接指向平台主域根路径。

## 三、六条硬约束（先看这一节，能省掉大部分返工）

1. **必须是 confidential client，必须有服务端。** 平台禁止注册 public client，token 端点不接受无认证调用。纯前端 SPA 无法接入。
2. **只支持授权码模式。** 不支持 implicit、password（ROPC）、client_credentials，也不签发 refresh_token。会话到期只能靠重新授权。
3. **PKCE 必须用 S256。** 平台只声明 `S256`，不支持 `plain`。
4. **一个应用只能有一个回调主机。** 同一应用的全部 `redirect_uri` 必须共享相同 host 与端口（`app.example.com` 与 `www.app.example.com` 不能同时登记）。上线前先定规范域名。
5. **用户池彻底隔离，跨根域不统一登录。** 不同用户池的账号、密码、会话与 2FA 完全独立，平台亦不做跨根域名的统一登录；只有同用户池下挂载到同一认证入口的应用可共享账号与同池 SSO。应用一旦已有用户授权记录，禁止跨池迁移。
6. **`sub` 按用户池/应用策略派生（pairwise）。** 当池策略为 `subScope=pool` 时同池多应用共用一个 `sub`；为 `app` 时每个应用各自独立。同一用户跨用户池的 `sub` 绝不相同。**不要用邮箱做主键**，请用 `sub`。

## 四、登录流程

```
浏览器                你的服务端                     Band Auth（所属用户池）
  |  访问受保护页  ->  未登录，生成 state/nonce/verifier
  |  302 授权页   <-   拼接 <issuer>/oauth2/authorize
  |  --------------------------------------------->  用户完成登录/注册/2FA
  |  302 回调?code&state  <--------------------------------|
  |  ->  校验 state，用 code+verifier 换票  -------->  <issuer>/oauth2/token
  |  <-  id_token + access_token（无 refresh_token）
  |      验签、校验 iss/aud/nonce/exp，建本地会话
```

**授权请求参数**

| 参数 | 必填 | 值 |
|---|---|---|
| `response_type` | 是 | `code` |
| `client_id` | 是 | 平台分配 |
| `redirect_uri` | 是 | 与登记值完全一致 |
| `scope` | 是 | `openid profile email` |
| `state` | 是 | 随机串，回调必须比对 |
| `nonce` | 是 | 随机串，必须与 ID Token 的 `nonce` 比对 |
| `code_challenge` | 是 | `BASE64URL(SHA256(verifier))` |
| `code_challenge_method` | 是 | `S256` |
| `prompt` | 否 | `none` 静默、`select_account` 选账号、`login` 强制重登 |

**换票请求**：`POST <issuer>/oauth2/token`，`application/x-www-form-urlencoded`，客户端认证支持 `client_secret_basic`、`client_secret_post`、`private_key_jwt`。参数：`grant_type=authorization_code`、`code`、`redirect_uri`（与授权时一致）、`code_verifier`、`client_id`。

## 五、回调必须做的六项校验

1. `state` 与发起时保存的值一致，且一次性使用。
2. `code` 存在且未被使用过。
3. ID Token 签名可用 `<issuer>/jwks` 验证（平台默认签发 `EdDSA`/Ed25519，亦兼容 `RS256`/`ES256`），严格绑定密钥类型且不接受 `alg=none`。
4. `iss` 精确等于你的 `issuer`（若使用兜底路径模式，须包含 `/t/{租户}` 或 `/t/{租户}/{池}` 前缀），`aud` 包含你的 `client_id`。
5. `nonce` 等于发起时的值。
6. `exp` 未过期，`iat` 不在未来（允许 60 秒时钟偏移）。

任一项失败都必须拒绝登录并记录，不能「先放行再补校验」。

## 六、登出

**用户主动登出（RP-initiated）**：跳转 `<issuer>/oauth2/end-session?id_token_hint=<id_token>&post_logout_redirect_uri=<登记值>&state=<随机串>`。`post_logout_redirect_uri` 必须在平台登记，否则被拒。

**平台强制登出（Back-Channel Logout）**：当用户在平台所属用户池侧被封禁、删除、改密、或会话被撤销时，平台向你的 `backchannel_logout_uri` 发送：

```
POST <你的地址>
Content-Type: application/x-www-form-urlencoded

logout_token=<JWT>
```

`logout_token` 的校验规则：

| 项 | 要求 |
|---|---|
| header `typ` | `logout+jwt` |
| `iss` | 你的 `issuer` |
| `aud` | 你的 `client_id` |
| `events` | 含 `http://schemas.openid.net/event/backchannel-logout` |
| `iat` / `exp` | 有效，且 `exp` 距 `iat` 不超过 2 分钟 |
| `jti` | 必须做防重放（建议保留 5 分钟） |
| `nonce` | **不得出现**，出现即拒绝 |
| `sid` | 有值表示只踢这一个会话；无值表示踢该 `sub` 的全部会话 |

投递失败会按 立即 → 1 分钟 → 5 分钟 → 25 分钟 重试，4 次失败后进死信。你的接口应在 5 秒内返回 2xx，且必须幂等。

**收到后要做什么**：按 `sid` 或 `sub` 找到本地会话并删除，让该用户的后续请求失效。只回 200 不做事，等于没接。

## 七、UserInfo

`GET <issuer>/oauth2/userinfo`，`Authorization: Bearer <access_token>`。返回内容随 scope 变化：

| scope | claims |
|---|---|
| `openid` | `sub` |
| `profile` | `name`、`picture` 等资料字段 |
| `email` | `email`、`email_verified` |

实际字段以 discovery 的 `claims_supported` 为准。**业务数据不要往这里放**——需要额外属性时走平台的 claim 策略，由平台按 client 释放。

## 八、错误码

| 错误 | 常见原因 | 处理建议 |
|---|---|---|
| `invalid_request` | 缺参数、`redirect_uri` 不匹配、`code_verifier` 不匹配 | 检查参数拼装，不要重试 |
| `invalid_client` | client_id/secret 错误，或用了未登记的认证方式 | 检查凭据与 Basic 头编码 |
| `invalid_grant` | code 过期（通常 10 分钟内）、已使用、PKCE 校验失败 | 重新发起授权，不要复用 code |
| `unauthorized_client` | 该 client 未开通此 grant | 确认只使用 `authorization_code` |
| `unsupported_grant_type` | 请求了 refresh_token 等 | 平台不支持，改用重新授权 |
| `invalid_scope` | scope 超出 `openid profile email` | 只请求这三项 |
| `access_denied` | 用户取消授权 | 回到未登录态，不报错弹窗 |
| `login_required` | `prompt=none` 但无有效会话 | 改为普通授权跳转 |
| `consent_required` | `prompt=none` 但未授权过该 client | 改为普通授权跳转 |
| `forbidden` | 尝试通过未绑定的域名/路径访问其他用户池的 `client_id` | 检查 `issuer` 与 `client_id` 是否属于同一用户池 |
| `server_error` / `temporarily_unavailable` | 平台侧异常 | 指数退避重试，展示友好提示 |

## 九、会话与续期

平台不签发 refresh_token。可用的做法：

1. **短会话 + 静默续期**：ID Token 有效期较短，前端在过期前用 `prompt=none` 重新授权一次（用户无感，依赖同用户池平台会话）。
2. **本地会话 + 定期回验**：本地会话设较长，关键操作前调 `<issuer>/oauth2/introspect` 确认令牌仍有效。

不要设计「一次登录永久有效」。平台侧封禁后，back-channel 会通知你，但如果你忽略通知，本地会话不会自动失效。

## 十、前端跨域与自定义登录 UI 注意事项

- 默认使用平台托管门户（`hosted`）即可满足 OIDC 跳转登录，无需前端直连认证 API。
- 若使用独立前端域（`embedded`）或租户自建登录界面（`custom`）直接向认证接口发起浏览器跨域请求，必须在平台应用配置中提前登记 `allowedCorsOrigins` 精确来源（`https://app.example.com`），未登记的来源将被 CORS 策略拦截。
- **严禁**依赖或伪造 `x-idp-tenant` 等自定义请求头来切换租户；平台只根据访问的域名或 `/t/{租户}[/{池}]` 路径确定用户池，若 `client_id` 不属于当前入口对应的用户池将直接返回 `403`。

## 十一、上线自检清单

- [ ] 已确认接入模式（自定义域名 `https://auth.example.com` 或兜底路径 `https://auth.api.band/t/{租户}/`），并以此完整串接 `issuer`
- [ ] 授权请求带 `state`、`nonce`、`code_challenge`（S256）
- [ ] 回调逐项校验 state / nonce / iss / aud / exp / 签名
- [ ] `code` 一次性使用，失败不重放
- [ ] 会话主键是 `sub`，不是邮箱
- [ ] 登出会清本地会话，并跳 `<issuer>/oauth2/end-session`
- [ ] `backchannel_logout_uri` 已实现：校验 `logout_token`、防重放、按 sid/sub 删会话、5 秒内返回 2xx
- [ ] JWKS 有缓存（建议 5–10 分钟）且支持 `kid` 轮换
- [ ] 所有回调地址为 https，且与登记值逐字符一致
- [ ] 错误分支不把 `error_description` 原样弹给用户
- [ ] `client_secret` 只存在服务端环境变量，不进前端产物、不进仓库
- [ ] 若使用跨域前端调用认证接口，已登记 `allowedCorsOrigins`

## 十二、参考租户落地配置示例

| 项 | 值 |
|---|---|
| 规范主机 | `app.example.com`（不启用 `www` 回调，如需 `www` 用 301 统一到主域） |
| issuer（自定义域名） | `https://auth.example.com` |
| issuer（兜底路径示例） | `https://auth.api.band/t/demo/` |
| redirect_uri | `https://app.example.com/api/auth/oidc/callback` |
| post_logout_redirect_uri | `https://app.example.com/` |
| backchannel_logout_uri | `https://app.example.com/api/auth/oidc/backchannel` |
| 参考接入结构 | 服务端 OIDC 模块（discovery、PKCE、验签、状态存储）+ `/api/auth/oidc/{start,callback,logout,backchannel}` 路由 |
| 首期范围 | 仅管理员 SSO；管理员通过本地 `IDP_ADMIN_SUBS` 白名单把 `sub` 映射为管理员 |
| 二期 | 普通用户登录；本地用户表以 `sub` 为外键 |

## 十三、常见坑

1. **用邮箱关联用户**：pairwise 模式下不同用户池或不同应用 `sub` 可能不同，用邮箱会在改邮箱后断链，也违反「平台不做业务主键」的边界。
2. **兜底路径模式遗漏路径前缀**：使用 `https://auth.api.band/t/{租户}/` 时，Discovery、token、JWKS 与 `iss` 校验均包含 `/t/{租户}` 前缀（且末尾无多余斜杠，请以 Discovery 返回的 `issuer` 字段为准）。
3. **回调地址带尾斜杠或大小写差异**：平台按字符串精确匹配，`/callback` 与 `/callback/` 不同。
4. **本地开发用 http**：仅 localhost/127.0.0.1 允许 http，其他一律 https。
5. **忽略 back-channel**：看起来登录正常，但平台封禁后用户仍能访问，属于安全缺口。
6. **缓存 JWKS 永不刷新**：平台轮换密钥后验签全部失败。按 `kid` 未命中时强制刷新一次。
7. **把 `access_token` 当 ID Token 用**：前者用于调 UserInfo/introspect，后者才是身份断言。

## 十四、配套工具

| 工具 | 位置 | 用途 |
|---|---|---|
| 客户端 SDK | `sdks/oidc-client/` | 零依赖，封装授权 URL、换票、ID Token 验签、JWKS 缓存、back-channel 校验 |
| 接入自检 | `npx band-auth-selfcheck --issuer <issuer>`（源码仓内亦可用 `node scripts/tenant-selfcheck.mjs --issuer <issuer>`） | 检查 discovery、端点声明、S256、是否误开 refresh_token/public client、JWKS、授权跳转 |
| 参考 RP | `tests/e2e/reference-rp.mjs` | 可运行的最小接入示例，用于对照实现 |

自检建议在写业务代码之前先跑一遍。它会直接指出「平台侧还没配好」还是「你的回调地址不对」，避免把配置问题误判成代码问题。

---

平台侧实现依据：`packages/auth/src/index.ts`（scope、grant、pairwise、client secret 哈希）、`packages/auth/src/pool-scope.ts`（模型池隔离）、`apps/idp/src/tenant-resolver.ts`（域名与兜底路径解析）、`packages/governance/src/policy.ts`（回调校验）、`packages/events/src/index.ts`（back-channel 令牌与重试节奏）。本文与实现不一致时，以代码与 discovery 为准，并提 issue 修正本文。

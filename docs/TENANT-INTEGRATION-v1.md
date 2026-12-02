# 租户接入规范 v1.0

面向接入方的服务端工程师。目标是：读完本文 + 拿到一组 client 凭据，就能在自己站点完成登录，不需要平台方改代码。

- 适用对象：使用 Band Auth 作为统一登录的站点（下称「租户」）
- 对应路线图：`docs/ROADMAP-租户对接与管理台-v1.0.md` 阶段 1.2
- 协议基线：OIDC Core 1.0、OAuth 2.1 授权码 + PKCE

---

## 一、你会拿到什么

| 项 | 示例 | 说明 |
|---|---|---|
| issuer | `https://auth.api.band` | 所有端点的基地址，也是 token 里的 `iss` |
| client_id | `cs_live_biquan_xxx` | 站点唯一标识 |
| client_secret | 一次性展示 | 只存哈希，丢失只能轮换，无法找回 |
| redirect_uri | `https://biquan.li/api/auth/oidc/callback` | 必须与登记值逐字符一致 |
| post_logout_redirect_uri | `https://biquan.li/` | 可选，用于登出后回跳 |
| backchannel_logout_uri | `https://biquan.li/api/auth/oidc/backchannel` | 可选，用于接收强制登出 |
| scopes | `openid profile email` | 固定三项，不支持自定义 scope |

Discovery 地址固定为 `<issuer>/.well-known/openid-configuration`，请以该文档为准，不要硬编码端点路径。本文列出的路径与当前实现一致，但客户端应以 discovery 为准。

## 二、端点

| 用途 | 路径 |
|---|---|
| Discovery | `/.well-known/openid-configuration` |
| 授权 | `/oauth2/authorize` |
| 换票 | `/oauth2/token` |
| 用户信息 | `/oauth2/userinfo` |
| 结束会话 | `/oauth2/end-session` |
| 令牌自省 | `/oauth2/introspect` |
| 令牌撤销 | `/oauth2/revoke` |
| 公钥 | `/jwks` |

## 三、五条硬约束（先看这一节，能省掉大部分返工）

1. **必须是 confidential client，必须有服务端。** 平台禁止注册 public client，token 端点不接受无认证调用。纯前端 SPA 无法接入。
2. **只支持授权码模式。** 不支持 implicit、password（ROPC）、client_credentials，也不签发 refresh_token。会话到期只能靠重新授权。
3. **PKCE 必须用 S256。** 平台只声明 `S256`，不支持 `plain`。
4. **一个站点只能有一个回调主机。** 同一站点的全部 `redirect_uri` 必须共享相同 host 与端口（`biquan.li` 与 `www.biquan.li` 不能同时登记）。上线前先定规范域名。
5. **`sub` 默认按站点隔离（pairwise）。** 同一用户在不同站点的 `sub` 不同，在同一站点内稳定。**不要用邮箱做主键**，用 `sub`。

## 四、登录流程

```
浏览器                你的服务端                     Band Auth
  |  访问受保护页  ->  未登录，生成 state/nonce/verifier
  |  302 授权页   <-   拼接 /oauth2/authorize
  |  --------------------------------------------->  用户完成登录/注册/2FA
  |  302 回调?code&state  <--------------------------------|
  |  ->  校验 state，用 code+verifier 换票  -------->  /oauth2/token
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

**换票请求**：`POST /oauth2/token`，`application/x-www-form-urlencoded`，客户端认证支持 `client_secret_basic`、`client_secret_post`、`private_key_jwt`。参数：`grant_type=authorization_code`、`code`、`redirect_uri`（与授权时一致）、`code_verifier`、`client_id`。

## 五、回调必须做的六项校验

1. `state` 与发起时保存的值一致，且一次性使用。
2. `code` 存在且未被使用过。
3. ID Token 签名可用 JWKS 验证（平台默认签发 `EdDSA`/Ed25519，亦兼容 `RS256`/`ES256`），严格绑定密钥类型且不接受 `alg=none`。
4. `iss` 等于你的 issuer，`aud` 包含你的 `client_id`。
5. `nonce` 等于发起时的值。
6. `exp` 未过期，`iat` 不在未来（允许 60 秒时钟偏移）。

任一项失败都必须拒绝登录并记录，不能「先放行再补校验」。

## 六、登出

**用户主动登出（RP-initiated）**：跳转 `<issuer>/oauth2/end-session?id_token_hint=<id_token>&post_logout_redirect_uri=<登记值>&state=<随机串>`。`post_logout_redirect_uri` 必须在平台登记，否则被拒。

**平台强制登出（Back-Channel Logout）**：当用户在平台侧被封禁、删除、改密、或会话被撤销时，平台向你的 `backchannel_logout_uri` 发送：

```
POST <你的地址>
Content-Type: application/x-www-form-urlencoded

logout_token=<JWT>
```

`logout_token` 的校验规则：

| 项 | 要求 |
|---|---|
| header `typ` | `logout+jwt` |
| `iss` | 你的 issuer |
| `aud` | 你的 `client_id` |
| `events` | 含 `http://schemas.openid.net/event/backchannel-logout` |
| `iat` / `exp` | 有效，且 `exp` 距 `iat` 不超过 2 分钟 |
| `jti` | 必须做防重放（建议保留 5 分钟） |
| `nonce` | **不得出现**，出现即拒绝 |
| `sid` | 有值表示只踢这一个会话；无值表示踢该 `sub` 的全部会话 |

投递失败会按 立即 → 1 分钟 → 5 分钟 → 25 分钟 重试，4 次失败后进死信。你的接口应在 5 秒内返回 2xx，且必须幂等。

**收到后要做什么**：按 `sid` 或 `sub` 找到本地会话并删除，让该用户的后续请求失效。只回 200 不做事，等于没接。

## 七、UserInfo

`GET /oauth2/userinfo`，`Authorization: Bearer <access_token>`。返回内容随 scope 变化：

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
| `server_error` / `temporarily_unavailable` | 平台侧异常 | 指数退避重试，展示友好提示 |

## 九、会话与续期

平台不签发 refresh_token。可用的做法：

1. **短会话 + 静默续期**：ID Token 有效期较短，前端在过期前用 `prompt=none` 重新授权一次（用户无感，依赖平台会话）。
2. **本地会话 + 定期回验**：本地会话设较长，关键操作前调 `/oauth2/introspect` 确认令牌仍有效。

不要设计「一次登录永久有效」。平台侧封禁后，back-channel 会通知你，但如果你忽略通知，本地会话不会自动失效。

## 十、上线自检清单

- [ ] 授权请求带 `state`、`nonce`、`code_challenge`（S256）
- [ ] 回调逐项校验 state / nonce / iss / aud / exp / 签名
- [ ] `code` 一次性使用，失败不重放
- [ ] 会话主键是 `sub`，不是邮箱
- [ ] 登出会清本地会话，并跳 end-session
- [ ] `backchannel_logout_uri` 已实现：校验 `logout_token`、防重放、按 sid/sub 删会话、5 秒内返回 2xx
- [ ] JWKS 有缓存（建议 5–10 分钟）且支持 `kid` 轮换
- [ ] 所有回调地址为 https，且与登记值逐字符一致
- [ ] 错误分支不把 `error_description` 原样弹给用户
- [ ] client_secret 只存在服务端环境变量，不进前端产物、不进仓库

## 十一、biquan.li 的落地配置

| 项 | 值 |
|---|---|
| 规范主机 | `biquan.li`（不启用 `www` 回调，如需 `www` 用 301 统一到主域） |
| redirect_uri | `https://biquan.li/api/auth/oidc/callback` |
| post_logout_redirect_uri | `https://biquan.li/` |
| backchannel_logout_uri | `https://biquan.li/api/auth/oidc/backchannel` |
| 现有代码 | `src/services/server/oidc/`（discovery、PKCE、验签、状态存储）+ `src/pages/api/auth/oidc/{start,callback,logout,backchannel}` |
| 首期范围 | 仅管理员 SSO；管理员通过本地 `BAND_AUTH_ADMIN_SUBS` 白名单把 `sub` 映射为管理员 |
| 二期 | 普通用户登录；本地用户表以 `sub` 为外键 |

## 十二、常见坑

1. **用邮箱关联用户**：pairwise 模式下不同站点 `sub` 不同，用邮箱会在改邮箱后断链，也违反「平台不做业务主键」的边界。
2. **回调地址带尾斜杠或大小写差异**：平台按字符串精确匹配，`/callback` 与 `/callback/` 不同。
3. **本地开发用 http**：仅 localhost/127.0.0.1 允许 http，其他一律 https。
4. **忽略 back-channel**：看起来登录正常，但平台封禁后用户仍能访问，属于安全缺口。
5. **缓存 JWKS 永不刷新**：平台轮换密钥后验签全部失败。按 `kid` 未命中时强制刷新一次。
6. **把 `access_token` 当 ID Token 用**：前者用于调 UserInfo/introspect，后者才是身份断言。

## 十三、配套工具

| 工具 | 位置 | 用途 |
|---|---|---|
| 客户端 SDK | `sdks/oidc-client/` | 零依赖，封装授权 URL、换票、ID Token 验签、JWKS 缓存、back-channel 校验 |
| 接入自检 | `node scripts/tenant-selfcheck.mjs --issuer <issuer>` | 检查 discovery、端点声明、S256、是否误开 refresh_token/public client、JWKS、授权跳转 |
| 参考 RP | `tests/e2e/reference-rp.mjs` | 可运行的最小接入示例，用于对照实现 |

自检建议在写业务代码之前先跑一遍。它会直接指出「平台侧还没配好」还是「你的回调地址不对」，避免把配置问题误判成代码问题。

---

平台侧实现依据：`packages/auth/src/index.ts`（scope、grant、pairwise、client secret 哈希）、`packages/governance/src/policy.ts`（回调校验）、`packages/events/src/index.ts`（back-channel 令牌与重试节奏）。本文与实现不一致时，以代码与 discovery 为准，并提 issue 修正本文。

# OpenID Connect 协议一致性自动化认证报告（P6）

> 测试日期：2026-12-01  
> 运行环境：Docker 容器 `band-auth-dev` 内真实 Cloudflare `workerd` + D1 (`@cloudflare/vitest-pool-workers`)  
> 依赖核心：`better-auth@1.7.29` + `@better-auth/oauth-provider@1.7.29`（零 fork）  
> 测试位置：[p6-oidc-conformance.test.ts](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/apps/idp/test/p6-oidc-conformance.test.ts)、[oidc-runtime.test.ts](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/apps/idp/test/oidc-runtime.test.ts)、[p1-browser.spec.ts](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/tests/e2e/p1-browser.spec.ts)

---

## 一、对标 OpenID Foundation Conformance 4 大核心计划

| Conformance 计划 | 核心验收断言 | 执行结果 | 证据用例 |
|---|---|---|---|
| **1. Basic Certification Profile** | Authorization Code + 强制 PKCE `S256`（无 PKCE 或 `plain` 拒绝）；`state` / `nonce` 透传；ID Token 含 `iss`、`aud`、`nonce`、pairwise `sub` 且无 `user_id`；UserInfo `sub` 与 ID Token 严格一致；Authorization Code 单次消费防重放 | **PASS** | `TC-P6-01` |
| **2. Config Certification Profile** | `GET /.well-known/openid-configuration` issuer 精确为根目录 `https://auth.api.band`（无 `/api/auth` 前缀）；`grant_types_supported = ["authorization_code"]`；`response_types_supported = ["code"]`；`scopes_supported` 不含 `offline_access`；`registration_endpoint` 未暴露；`GET /jwks` 仅输出公钥参数（无 `d`/`p`/`q`） | **PASS** | `TC-P6-02` |
| **3. Dynamic Profile（禁用门禁）** | 威胁 A-2 / FR-B55：显式禁用 `/oauth2/register`、`/oauth2/create-client`、双斜杠/大小写/百分号编码绕过变体（`/oauth2//CREATE-CLIENT/`、`/oauth2/%63reate-client`）及 `/admin/oauth2/clients`，全部拦截并返回 HTTP `403` | **PASS** | `TC-P6-03` |
| **4. RP-Initiated & Back-Channel Logout Profile** | RP-Initiated Logout (`GET /oauth2/end-session`) 携带 `id_token_hint`、`post_logout_redirect_uri` 与 `state` 后清除平台 D1 会话并 302 精确回跳；Back-Channel Logout 严格遵循 `typ="logout+jwt"`、`events["http://schemas.openid.net/event/backchannel-logout"]`、无 `nonce` 及 `sid` 会话语义区分，且通过 `lib/url-guard.mjs` + `redirect: "manual"` 防御出站 SSRF | **PASS** | `TC-P6-04`、`TC-P3-16`、`TC-P3-17`、`TC-P3-20` |

---

## 二、补充协议红线核验

1. **禁止高危 Grant Type**：`grant_type=refresh_token` 与 `grant_type=client_credentials` 由配置与门禁双层拒绝。
2. **Pairwise Subject 隔离**：支持 `tenant`（同租户多站一致）与 `site`（单站独立）两种模式，不同租户/站点间使用 HMAC-SHA256 派生隔离，终端令牌与 UserInfo 均绝不输出真实全局 `user_id`。
3. **无状态缓存禁令**：D1 为会话唯一真相源（`storeSessionInDatabase: true`、`cookieCache.enabled: false`），登出与管理员全局封禁即时生效。
4. **公网在线 Suite 说明**：容器离线环境中已通过等价自动化测试验证全套协议声明、状态码与密码学签名；正式域名上线 Cloudflare 后，可补充接入官方 OpenID Foundation Hosted Conformance Runner 跑外部 HTTPS 扫描留档。

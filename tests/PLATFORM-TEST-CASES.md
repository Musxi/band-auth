# Zeph Auth 平台化测试用例清单（P1–P6）

> 关联计划：[docs/PLAN-平台化完善-v1.6.md](../docs/PLAN-平台化完善-v1.6.md)
> 关联 FR 单一真相源：[tests/fr-catalog.json](./fr-catalog.json)

---

## P1：Cloudflare 运行态、测试栈与后台外壳

| 编号 | 场景 | 层级 | 对应 FR | 预期 | 自动化测试位置 |
|---|---|---|---|---|---|
| TC-P1-01 | `GET /.well-known/openid-configuration` | 集成 | FR-B10, FR-B41 | issuer=`https://auth.api.band`；`grant_types_supported=["authorization_code"]`；scopes 不含 `offline_access`；`code_challenge_methods_supported` 含 `S256` | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-02 | `GET /jwks` | 集成 | FR-B12 | 返回非对称公钥；不含私钥字段（`d`/`p`/`q`/`dp`/`dq`/`qi`） | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-03 | 未登录访问 `/oauth2/authorize` | 集成 | FR-B11, FR-B48 | 302 到同源 `/login?...`，保留原查询参数 | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-04 | 登录后 authorize（PKCE S256） | 集成 | FR-B11 | 302 回 `redirect_uri`，带 `code` 与原 `state` | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-05 | authorize 缺 PKCE / 用 `plain` | 集成 | FR-B11, FR-B41 | 拒绝，`invalid_request` | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-06 | 错误 `redirect_uri` | 集成 | FR-B14 | 拒绝，不重定向到错误地址 | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-07 | `/oauth2/token` 换 code | 集成 | FR-B13, FR-B41 | 返回 opaque `access_token` + `id_token`；无 `refresh_token` | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-08 | code 重放 | 集成 | FR-B11 | 第二次换取失败 | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-09 | `grant_type=refresh_token` / `client_credentials` | 集成 | FR-B41 | 拒绝（`unsupported_grant_type`） | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-10 | ID token 声明 | 集成 | FR-B13, FR-B17, FR-B54 | 经 `/jwks` 验签通过；含 `iss`/`aud`/`exp`/`nonce`/`sub`；`sub` 为 pairwise；无 `user_id` | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-11 | `/oauth2/userinfo` | 集成 | FR-B13, FR-B17 | `sub` 与 ID token 一致；无 `user_id` | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-12 | introspection / revocation | 集成 | FR-B18 | 有效 token `active=true`；撤销后 `active=false` | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-13 | RP-initiated end-session | 集成 | FR-B15 | 平台会话清除，跳回 `post_logout_redirect_uri` | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-14 | `prompt=none` 未登录 | 集成 | FR-B52 | 回 `login_required`，不展示页面 | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-15 | `prompt=select_account` | 集成 | FR-B52 | 跳 `/select-account`，选号后 `/oauth2/continue` 继续授权 | `apps/idp/test/oidc-runtime.test.ts` |
| TC-P1-16 | 用户端 `/oauth2/create-client` 等 client 管理端点 | 集成 | FR-B55, FR-B63 | 返回 403/404，拒绝调用（A-2） | `apps/idp/test/endpoint-guard.test.ts` |
| TC-P1-17 | 危险端点 allowlist 外的路径 | 集成 | FR-B46, FR-B63 | 返回 404 | `apps/idp/test/endpoint-guard.test.ts` |
| TC-P1-18 | `/admin/` 页面 | 集成 | FR-B48 | 200 HTML，带 `X-Frame-Options: DENY`、CSP `frame-ancestors 'none'` | `apps/idp/test/endpoint-guard.test.ts` |
| TC-P1-19 | 未登录打开 `/admin/` | 浏览器 | FR-B48 | 跳转 `/login?return_to=...`，登录后回到 `/admin/` | `tests/e2e/p1-browser.spec.ts` |
| TC-P1-20 | 能力开关关闭某插件 | 集成 | FR-B58, FR-B59 | 该插件端点 404；全开模式生成的迁移 SQL 不变 | `apps/idp/test/endpoint-guard.test.ts` |
| TC-P1-21 | `scrypt` 基准 | 基准 | FR-B04 | 单次哈希耗时记录在报告中，≤ Workers Paid 预算 | `apps/idp/test/scrypt-bench.test.ts` |
| TC-P1-22 | 后台外壳导航（桌面/移动） | 浏览器 | — | 7 个模块可切换；移动端抽屉可开关；主题/命令面板/抽屉/确认框可用；无横向溢出 | `tests/e2e/p1-browser.spec.ts` |

---

## P2：平台治理 API 与后台主体（待实施）

| 编号 | 场景 | 层级 | 对应 FR | 预期 |
|---|---|---|---|---|
| TC-P2-01 ~ TC-P2-27 | 租户/站点 CRUD、四字段直写、一次性 secret 与轮换、redirect URI 校验、三层策略合并、预演 ticket 绑定、四层角色越权 403、2FA step-up、Origin 校验、审计日志、盲匹配、`subScope` 派生、6 步接入向导 E2E | 单元/集成/浏览器 | FR-B19~B31, FR-B44, FR-B50, FR-B54, FR-C01, FR-C10 | 详见 `docs/PLAN-平台化完善-v1.6.md` P2 |

---

## P3：账号生命周期、自助中心与事件回执（待实施）

| 编号 | 场景 | 层级 | 对应 FR | 预期 |
|---|---|---|---|---|
| TC-P3-01 ~ TC-P3-26 | 邮箱注册/保留域拦截/跨租户 membership、未验证 pending、合成邮箱隔离、改密改邮箱、注销冷静期与 365 天多标识符墓碑、全局封禁/租户阻断/单会话撤销、Outbox 退避重试与死信重投、SSRF 防护、10 类双语模板、`/sign-up` 与 `/account` 浏览器 E2E | 单元/集成/E2E/浏览器 | FR-B01~B09, FR-B37a, FR-B42, FR-B43, FR-B45, FR-B47, FR-B51, FR-B57 | 详见 `docs/PLAN-平台化完善-v1.6.md` P3 |

---

## P4：全量登录能力与三层策略强制（待实施）

| 编号 | 场景 | 层级 | 对应 FR | 预期 |
|---|---|---|---|---|
| TC-P4-01 ~ TC-P4-22 | 9 社交 provider + One Tap + OAuth Proxy、微信 unionid 严格拒登与降级审计、用户名/手机 OTP/Email OTP/Magic Link、TOTP/恢复码/管理员强制 2FA、Passkey 虚拟认证器、Turnstile/HIBP、anonymous 仅平台级、登录页动态渲染、JWKS 轮换 | 集成/E2E/浏览器 | FR-B08, FR-B33, FR-B38~B40, FR-B50, FR-B56, FR-B60, FR-B61, FR-B62 | 详见 `docs/PLAN-平台化完善-v1.6.md` P4 |

---

## P5：管理、组织、联邦与扩展能力（待实施）

| 编号 | 场景 | 层级 | 对应 FR | 预期 |
|---|---|---|---|---|
| TC-P5-01 ~ TC-P5-14 | admin API 与受控冒充、organization 与 cidTenant 隔离、SAML SSO、SCIM、API Key、设备授权、openAPI 仅管理员可读、stripe/electron 开关、customSession、Feature Registry 与全开迁移门禁 | 集成/E2E/浏览器/门禁 | FR-B58, FR-B59, FR-B60 | 详见 `docs/PLAN-平台化完善-v1.6.md` P5 |

---

## P6：协议认证、安全回归与生产就绪（待实施）

| 编号 | 场景 | 层级 | 对应 FR | 预期 |
|---|---|---|---|---|
| TC-P6-01 ~ TC-P6-14 | OpenID Conformance 4 计划、威胁模型安全回归（B-2~B-12/A-1/A-2）、升级演练、D1 备份恢复与墓碑重放、回滚演练、冷启动与包体积、staging 冒烟、全页面浏览器审查 | Conformance/集成/运维/基准/浏览器 | FR-B10~B18, FR-B41, FR-B48, FR-B49, FR-B59 | 详见 `docs/PLAN-平台化完善-v1.6.md` P6 |

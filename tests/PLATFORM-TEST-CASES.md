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

## P2：平台治理 API 与后台主体（已完成）

| 编号 | 场景 | 层级 | 对应 FR | 预期 | 自动化测试位置 |
|---|---|---|---|---|---|
| TC-P2-01 | Super Admin 创建租户与默认策略初始化 | 集成 | FR-B20, FR-C10 | 创建成功返回 `active` 与默认 `subScope=tenant`/`silentSso=off`；重复 `slug` 返回 409 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-02 | 租户停用与恢复生命周期 | 集成 | FR-B22 | 停用需 step-up；同步禁用 OAuth Client、拒签新 token、introspection inactive、写 `cidEventOutbox`；恢复后免重注恢复签发 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-03 | 创建站点（confidential client）与一次性 `client_secret` | 集成 | FR-B19, FR-C01 | 禁止 public client；仅本次返回明文 secret，D1 只存哈希，后续 GET 永不回传明文 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-04 | 创建站点强制四字段直写 D1 | 集成 | FR-B20, FR-B23, FR-B25 | `oauthClient` 强制写入 `subjectType='pairwise'`、`enableEndSession=1`、`skipConsent=1`、`requirePKCE=1` 并同步 `cidTenantSite`/`cidSitePolicy` | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-05 | 租户/站点全字段读写一致 | 集成 | FR-B20, FR-B26 | `displayName`/`domain`/`redirectUris`/`postLogoutRedirectUris`/`backchannelLogoutUri`/`logoUrl`/`contactEmail`/`verified`/`allowedEmailDomains`/`introspectionMode` 读回一致 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-06 | Redirect URI 严格校验 | 单元/集成 | FR-B14, FR-B20, FR-B23 | 拒绝生产非 https、通配符 `*`、`#fragment`、`javascript:` 与 pairwise 跨 host/port | `apps/idp/test/p2-governance.test.ts`、`tests/regression/contracts.test.mjs` |
| TC-P2-07 | `client_secret` 非破坏性轮换与重叠窗口 | 集成 | FR-B21 | 轮换返回一次性新密钥；重叠窗口内新旧 secret 均可 `/oauth2/token` 换 token；到期后旧 secret 401，新 secret 有效 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-08 | 轮换 `client_secret` 权限与 step-up 守卫 | 集成 | FR-B21, FR-B30, FR-B31 | 未做 5 分钟 step-up 返回 403 `step_up_required`；Operator/Auditor/`site_admin` 返回 403 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-09 | 三层策略合并与继承来源标注 | 单元/集成 | FR-B50, FR-C13 | 按 `site > tenant > platform` 合并并输出逐字段来源 `platform`/`tenant`/`site` | `apps/idp/test/p2-governance.test.ts`、`tests/regression/contracts.test.mjs` |
| TC-P2-10 | 三层策略护栏（至少 1 种 & 平台上限） | 集成 | FR-B50 | 关闭全部登录方式返回 400；租户/站点尝试开启平台未开放方式返回 403 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-11 | 接入向导预演 ticket 落 D1 与一致校验 | 集成 | FR-C11 | 预演 ticket 落 `cidPreviewTicket` 绑定 `{issuer, clientId, redirectUri, requestedBy}`；一致校验置 `verified` | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-12 | 预演 ticket 配置篡改与他人核验拒绝 | 集成 | FR-C11 | 配置不一致返回 400 `preview_config_mismatch` 标 `failed`；其他管理员核验返回 403 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-13 | 盲匹配脱敏与审计 | 集成 | FR-B24 | 命中返回 `{matched:true, sub, authorizedAt}`（不含 email/phone/name/userId）；未命中 `{matched:false}`；强制记审计 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-14 | 盲匹配每日配额限流 | 集成 | FR-B24 | 超出站点当日配额返回 429 `rate_limited` 并记审计 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-15 | pairwise 站点用户视图脱敏 | 集成 | FR-B24 | `site_admin` 查看本站用户仅见 `sub`/`authorizedAt`/`claims`，不含 `email`/`userId` | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-16 | `subScope` 租户/站点派生与候选集反查 | 单元/集成 | FR-B23, FR-B54 | `tenant` 同租户多站相同、跨租户不同；`site` 各站独立；`resolveActorUserId` 常量时间反查准确 | `apps/idp/test/p2-governance.test.ts`、`tests/regression/contracts.test.mjs` |
| TC-P2-17 | Claim 定义与机对机 HTTP Basic 读写 | 集成 | FR-B44 | 本站 Basic 可读写 `tenantWritable=true` claim 并校验类型/大小；不可写或跨 client 返回 403 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-18 | 四层 RBAC 矩阵（Super Admin / Operator / Auditor） | 集成 | FR-B30 | Operator 禁止建租户/轮换 secret/改平台角色；Auditor 全部写操作 403 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-19 | 租户/站点复合键越权隔离 | 集成 | FR-B24, FR-B30, FR-C10 | `tenant_admin` 跨租户 403；`site_admin` 同租户跨站/改租户策略/轮换 secret 403 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-20 | 写请求 `Origin` / `Sec-Fetch-Site` 校验 | 集成 | FR-B25, FR-B48 | 跨源 `Origin` 或 `Sec-Fetch-Site: cross-site` 写请求返回 403 `invalid_origin` 并记审计 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-21 | 管理员写操作强制 2FA 校验 | 集成 | FR-B31, FR-B33 | 未绑 2FA 写接口返回 403 `two_factor_required`；经 `/zeph/admin/2fa/setup` + `verify` 绑定后放行 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-22 | 审计日志落库、脱敏与只读游标分页 | 单元/集成 | FR-B29, FR-B63 | 全量写审计落 `cidAuditLog`；快照不含明文 secret/PII；游标分页无重漏且无删除入口 | `apps/idp/test/p2-governance.test.ts`、`tests/regression/contracts.test.mjs` |
| TC-P2-23 | 官方 `admin` + `access` 集成与危险端点隔离 | 集成 | FR-B30, FR-B46, FR-B63 | 角色经 `createAccessControl` 定义；`/admin/impersonate-user`、`/admin/remove-user` 等仍被网关拦为 404 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-24 | `/admin/assets/*` 与 `/assets/*` 缺失资源精确 404 | 单元/集成 | FR-B48 | 缺失静态资源不回落 200 HTML，精确返回 404；有效资源返回 200 + 正确 MIME + 安全头 | `apps/idp/test/p2-governance.test.ts`、`tests/regression/idp-worker.test.mjs` |
| TC-P2-25 | 后台总览实时指标、租户→站点两级详情与三层策略持久化 | 浏览器 | FR-B20, FR-B27, FR-C13 | 总览显示实时指标；站点抽屉展示继承来源标注，保存策略覆盖刷新后持久 | `tests/e2e/p2-admin.spec.ts` |
| TC-P2-26 | 6 步接入向导 E2E + 高危 TOTP step-up 轮换 secret | 浏览器 | FR-B19, FR-B21, FR-B31, FR-C11 | 管理员绑定 2FA 后走完 6 步向导展示一次性 secret 并预演核验通过；高危弹窗带 TOTP 轮换成功 | `tests/e2e/p2-admin.spec.ts` |
| TC-P2-27 | Auditor 只读角色视角 + 审计游标分页 + 移动端零溢出 | 浏览器 | FR-B29, FR-B30 | Auditor 显示只读横幅并隐藏全部写入口；审计抽屉脱敏无明文 secret；375×812 零横向溢出 | `tests/e2e/p2-admin.spec.ts` |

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

# Band Auth 平台化测试用例清单（P1–P6）

> 关联概览：[docs/PRODUCT-OVERVIEW.md](../docs/PRODUCT-OVERVIEW.md)
> 关联 FR 单一真相源：[tests/fr-catalog.json](./fr-catalog.json)

---

## P1：Cloudflare 运行态、测试栈与后台外壳

| 编号 | 场景 | 层级 | 对应 FR | 预期 | 自动化测试位置 |
|---|---|---|---|---|---|
| TC-P1-01 | `GET /.well-known/openid-configuration` | 集成 | FR-B10, FR-B41 | issuer=`https://auth.example.com`；`grant_types_supported=["authorization_code"]`；scopes 不含 `offline_access`；`code_challenge_methods_supported` 含 `S256` | `apps/idp/test/oidc-runtime.test.ts` |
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
| TC-P1-21 | 双模式密码哈希基准（`PBKDF2` / `scrypt`） | 基准 | FR-B04 | 默认 `PBKDF2-SHA256 100k` 适配 Free 10 ms，支持切回 `scrypt` 且跨模式兼容与非法配置 Fail-Closed | `apps/idp/test/scrypt-bench.test.ts` |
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
| TC-P2-21 | 管理员写操作强制 2FA 校验 | 集成 | FR-B31, FR-B33 | 未绑 2FA 写接口返回 403 `two_factor_required`；经 `/platform/admin/2fa/setup` + `verify` 绑定后放行 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-22 | 审计日志落库、脱敏与只读游标分页 | 单元/集成 | FR-B29, FR-B63 | 全量写审计落 `cidAuditLog`；快照不含明文 secret/PII；游标分页无重漏且无删除入口 | `apps/idp/test/p2-governance.test.ts`、`tests/regression/contracts.test.mjs` |
| TC-P2-23 | 官方 `admin` + `access` 集成与危险端点隔离 | 集成 | FR-B30, FR-B46, FR-B63 | 角色经 `createAccessControl` 定义；`/admin/impersonate-user`、`/admin/remove-user` 等仍被网关拦为 404 | `apps/idp/test/p2-governance.test.ts` |
| TC-P2-24 | `/admin/assets/*` 与 `/assets/*` 缺失资源精确 404 | 单元/集成 | FR-B48 | 缺失静态资源不回落 200 HTML，精确返回 404；有效资源返回 200 + 正确 MIME + 安全头 | `apps/idp/test/p2-governance.test.ts`、`tests/regression/idp-worker.test.mjs` |
| TC-P2-25 | 后台总览实时指标、租户→站点两级详情与三层策略持久化 | 浏览器 | FR-B20, FR-B27, FR-C13 | 总览显示实时指标；站点抽屉展示继承来源标注，保存策略覆盖刷新后持久 | `tests/e2e/p2-admin.spec.ts` |
| TC-P2-26 | 6 步接入向导 E2E + 高危 TOTP step-up 轮换 secret | 浏览器 | FR-B19, FR-B21, FR-B31, FR-C11 | 管理员绑定 2FA 后走完 6 步向导展示一次性 secret 并预演核验通过；高危弹窗带 TOTP 轮换成功 | `tests/e2e/p2-admin.spec.ts` |
| TC-P2-27 | Auditor 只读角色视角 + 审计游标分页 + 移动端零溢出 | 浏览器 | FR-B29, FR-B30 | Auditor 显示只读横幅并隐藏全部写入口；审计抽屉脱敏无明文 secret；375×812 零横向溢出 | `tests/e2e/p2-admin.spec.ts` |

---

## P3：账号生命周期、自助中心与事件回执（已完成）

| 编号 | 场景 | 层级 | 对应 FR | 预期 | 自动化测试位置 |
|---|---|---|---|---|---|
| TC-P3-01 | 真实邮箱注册与保留域拦截 | 集成 | FR-B01, FR-B05, FR-B37a | 禁止注册 `@no-reply.idp.internal`（含大小写/空白变体），返回 400 `RESERVED_EMAIL_DOMAIN` 并写审计 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-02 | 邮箱验证闭环与重发验证邮件 | 集成 | FR-B02, FR-B57 | 未验证邮箱禁止登录与授权；支持 `/send-verification-email` 重发；点击验证链接后解锁登录 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-03 | 跨租户复用全局 `user` 与 `cidTenantMembership` | 集成 | FR-B02, FR-B51 | 注册关联租户时未验证前 `membership=pending`，验证后自动转 `active`；访问新租户自动复用同一 `user` 并写新租户 `membership` | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-04 | 站点邮箱域白名单两层策略 | 集成 | FR-B05 | 非 `allowedEmailDomains` 白名单邮箱在注册与授权时均被拒绝（403 `EMAIL_DOMAIN_NOT_ALLOWED`） | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-05 | 合成邮箱全链路隔离 | 集成 | FR-B13, FR-B37a, FR-B57, FR-B62 | ID token 与 `/oauth2/userinfo` 严格省略 `email` 与 `email_verified`（绝不返 `null`）；找回密码拒绝且零发信；`requireRealEmail=true` 站点拦截授权 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-06 | 改密联动（踢他端 + Outbox + 通知邮件） | 集成 | FR-B07, FR-B42, FR-B43, FR-B57 | 改密后其他设备会话 D1 立即失效、当前设备保留，写 `password_changed` outbox（省略 `sid`）并发送改密通知 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-07 | 改邮箱正常验证流程 | 集成 | FR-B37a, FR-B45, FR-B57 | 向新邮箱发送验证令牌，确认后更新并标记 `emailVerified=true`，向旧邮箱发送安全通知 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-08 | 改邮箱撞库保护与本人确认合并 | 集成 | FR-B37a, FR-B62 | 目标邮箱已存在时绝不静默覆盖，返回 409 `email_conflict_requires_confirmation`，需凭本人合并令牌与 `confirmMerge=true` 合并 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-09 | 解绑登录方式防锁死 | 集成 | FR-B37a, FR-B45, FR-B62 | 仅剩最后一种可用登录方式时拒绝解绑并返回 409 `last_login_method_cannot_unlink`；多方式时允许解绑 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-10 | 注销冷静期申请与冷静期内撤销 | 集成 | FR-B09, FR-B45, FR-B57 | 申请注销进入 7 天冷静期并发通知邮件；冷静期内可撤销并发撤销通知与审计 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-11 | 冷静期到期 Cron 永久删号与 365 天多标识符墓碑 | 集成 | FR-B09, FR-B43 | Cron 到期删除用户、踢全部会话、写 `account_deleted` outbox，并写入 `email`/`phone`/`unionid` 365 天单向 HMAC 墓碑 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-12 | 墓碑期阻止复活与过期墓碑自动清理 | 集成 | FR-B09 | 墓碑期内同邮箱注册返回 403 `IDENTITY_TOMBSTONED`；超过 365 天经 Cron 清理后允许重新注册 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-13 | 管理员全局封禁 vs 租户阻断 | 集成 | FR-B28, FR-B31, FR-B47 | 全局封禁需高危 step-up + 原因，踢全部会话并写 `account_banned`；租户阻断仅阻断目标租户站点，不影响其他租户授权 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-14 | 后台强制下线单会话与全会话 | 集成 | FR-B07, FR-B28, FR-B42 | 单会话强制下线在 D1 立即失效并写带 `sid` 的 `session_revoked` outbox；全会话撤销省略 `sid` | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-15 | 自助中心资料更新、设备踢下线与站点授权撤销 | 集成 | FR-B45, FR-B43 | 用户可更新显示名、查看并踢出其他活跃设备、撤销已授权站点并同步撤销 token 与入队 `authorization_revoked` | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-16 | Cron Outbox 投递与真 JWKS 验签 `logout+jwt` | 集成 | FR-B16, FR-B42, FR-B43 | `scheduled()` 签发 `typ="logout+jwt"`、`iss`/`aud`/`sub`/`events`/`jti` 且无 `nonce` 的令牌（`/jwks` 验签通过），写 `cidEventReceipt`（状态 `delivered` + 时延） | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-17 | Logout Token `sid` 语义严格区分 | 单元/集成 | FR-B42 | 单会话撤销携带 `sid`；全局封禁、删号、改密、租户阻断严格省略 `sid` | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/regression/contracts.test.mjs` |
| TC-P3-18 | Outbox 指数退避重试与死信队列 | 单元/集成 | FR-B43 | 连续投递失败严格按 `0 → 1m → 5m → 25m → dead_letter` 推进 `attempts` 与 `nextAttemptAt` 并留存每次回执 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/regression/contracts.test.mjs` |
| TC-P3-19 | Outbox 一键手动重投 API | 集成 | FR-B43, FR-B29 | `POST /platform/events/outbox/:id/redeliver` 可重投 `dead_letter`/`failed` 事件，成功后更新状态与回执并记审计 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-20 | Outbox 出站 SSRF 防护与 302 跳转私网拦截 | 单元/集成 | FR-B43, FR-B48 | 经 `lib/url-guard.mjs` 阻断私网/非 HTTPS 目标，且强制 `redirect: "manual"` 拦截 302 跳转至内网/元数据地址 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/regression/contracts.test.mjs` |
| TC-P3-21 | 10 类中英双语事务邮件模板与 fail closed 审计 | 单元/集成 | FR-B57 | 全部 10 类模板支持 `zh-CN`/`en-US` + HTML/纯文本 + XSS 转义 + 非法 URL 拦截；发信失败 fail closed 并写 `cidAuditLog` | `tests/regression/mailer.test.mjs`、`apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-22 | Cron 定时清理超留存期审计日志与过期墓碑 | 集成 | FR-B09, FR-B29 | 清理超 180–400 天留存期的审计记录与过期墓碑，保留区间内记录完整不受影响 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-23 | D1 SQL 原子盲匹配配额并发防超额与 `scheduled()` 入口 | 集成 | FR-B06, FR-B07, FR-B24 | `cidBlindMatchQuota` 原子 `INSERT ... ON CONFLICT DO UPDATE` 并发 6 次配额 3 精确放行 3 次拒绝 3 次 429；`worker.scheduled()` 正常运行 | `apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P3-24 | `/sign-up` 与 `/verify-email` 浏览器 E2E | 浏览器 | FR-B01, FR-B02, FR-B57 | 保留域前端+服务端拦截、真实注册、重发验证邮件、邮件链接激活后成功登录；桌面与 375×812 移动端零溢出 | `tests/e2e/p3-lifecycle.spec.ts` |
| TC-P3-25 | `/account` 终端用户自助中心浏览器 E2E | 浏览器 | FR-B09, FR-B37a, FR-B45 | 资料修改、改密、登录方式防锁死、活跃设备、已授权站点撤销、2FA 启用、注销冷静期申请与撤销；移动端零溢出 | `tests/e2e/p3-lifecycle.spec.ts` |
| TC-P3-26 | 后台「用户管理」与「会话与事件回执」浏览器 E2E（含 `tenant_admin` 独立视角收口） | 浏览器 | FR-B28, FR-B43, FR-B47 | 租户阻断/全局封禁二次确认、墓碑核验、Outbox 状态筛选与一键重投真实送达 Reference RP、活跃会话列表与移动端零溢出 | `tests/e2e/p3-lifecycle.spec.ts`、`tests/e2e/p2-admin.spec.ts` |

---

## P4：全量登录能力与三层策略强制（已完成）

| 编号 | 场景 | 层级 | 对应 FR | 预期 | 自动化测试位置 |
|---|---|---|---|---|---|
| TC-P4-01 | 已配置且开放的社交登录（Mock OAuth / 微信扫码）闭环 | 集成/浏览器 | FR-B08, FR-B50, FR-B56 | 成功完成 OAuth 回调建会话并设置 `lastLoginMethod` | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` |
| TC-P4-02 | 未配置凭据社交通道隐藏与直调 403 拦截 | 集成/浏览器 | FR-B50, FR-B61 | `/platform/login-methods` 隐藏未配通道，直调返回 403 且记审计 | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` |
| TC-P4-03 | 三层登录策略服务端强制拦截 | 集成 | FR-B50 | 站点未开启但直调端点时服务端返回 403 并写入 `cidAuditLog` | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-04 | 社交同邮箱禁自动合并（`disableImplicitLinking: true`） | 集成 | FR-B62 | 同一邮箱经不同社交 provider 回调绝不自动合并，写审计并返回显式提示 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-05 | 微信回调缺 `unionid` 默认严格拒登与告警 | 集成/浏览器 | FR-B08, FR-B38, FR-B39 | 未开降级时微信缺 `unionid` 拒绝登录并写入安全告警审计；完整返回 `unionid` 时生成合成身份登录 | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` |
| TC-P4-06 | 微信 `openid` 降级开关仅限 `super_admin` + step-up | 集成 | FR-B30, FR-B31, FR-B39 | 非超管或缺 TOTP step-up 拒绝开启；开启后仅降级识别并全量记审计 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-07 | 用户名保留字拦截与用户名密码登录 | 集成 | FR-B08, FR-B37a | 拦截 `admin`/`root`/`system` 等保留字；合法用户名注册与密码登录成功 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-08 | 手机 OTP 60s 冷却、单日熔断、验证登录与墓碑隔离 | 集成 | FR-B08, FR-B09, FR-B48 | 60s 内重发与超每日限额拒绝；合规验证码完成手机登录并校验墓碑 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-09 | Email OTP 与 Magic Link 验证及一次性失效 | 集成/浏览器 | FR-B08, FR-B57 | 验证成功后建立会话并立即失效，重放相同令牌/验证码被拒绝 | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` |
| TC-P4-10 | 合成邮箱禁止触发 Email OTP / Magic Link | 集成 | FR-B37a, FR-B57, FR-B62 | `@no-reply.idp.internal` 请求发码/免密链接返回 403 且发信 0 次 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-11 | 2FA（TOTP + 恢复码）二次验证与恢复码一次性失效 | 集成 | FR-B33 | 启用 2FA 后登录需 TOTP 或恢复码，恢复码使用一次即作废 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-12 | 开启 Turnstile 后 2FA 二次验证协同 | 集成 | FR-B33, FR-B60 | 开启 Turnstile 与 2FA 时双因子登录流程互不冲突且正常验签放行 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-13 | 未绑定 2FA 管理员强引导提醒与写操作拒绝 | 集成/浏览器 | FR-B31, FR-B33 | 后台顶部展示强制提醒，调用平台写操作返回 403 `two_factor_required` | `tests/e2e/p4-login.spec.ts`、`apps/idp/test/p2-governance.test.ts` |
| TC-P4-14 | CDP WebAuthn 虚拟认证器 Passkey 注册与无密码登录 | 浏览器 | FR-B08, FR-B40 | 在 `/account` 注册虚拟 Passkey 后退出，通过 `/login` 无密码一键登录 | `tests/e2e/p4-login.spec.ts` |
| TC-P4-15 | Passkey 删除后仍保留邮箱密码恢复路径 | 浏览器 | FR-B40, FR-B45 | 删除 Passkey 后提示保留基础认证方式且邮箱+2FA 恢复可用 | `tests/e2e/p4-login.spec.ts` |
| TC-P4-16 | Turnstile Captcha 缺令牌 / 失败拦截 / 放行 | 集成 | FR-B48, FR-B60 | 缺 token 或 siteverify 返回 `success: false` 拦截，通过时放行 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-17 | HaveIBeenPwned (HIBP) 弱口令/泄露密码拦截 | 集成 | FR-B48, FR-B60 | 命中 Mock HIBP k-anonymity 泄露前缀拒绝注册，未命中放行 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-18 | `anonymous` 能力严格限制在平台级策略 | 集成 | FR-B50 | 租户与站点策略尝试开启 `anonymous` 返回 403，仅平台策略可启用 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-19 | 登录页按三层交集动态渲染通道与输入框 | 浏览器 | FR-B50, FR-B56 | 站点仅开 `email_otp + passkey` 时前端精确仅渲染这两种方式 | `tests/e2e/p4-login.spec.ts` |
| TC-P4-20 | `lastLoginMethod` 徽标持久化与安全展示 | 浏览器 | FR-B56 | 登录成功后下次打开 `/login` 渲染上次使用的登录方式徽标 | `tests/e2e/p4-login.spec.ts` |
| TC-P4-21 | JWKS 无损轮换与过渡期新旧 `kid` 并存验签 | 集成 | FR-B16, FR-B48 | `POST /platform/jwks/rotate` 生成新密钥对，旧 ID Token 在过渡期仍能通过 `/jwks` 验签 | `apps/idp/test/p4-login-capabilities.test.ts` |
| TC-P4-22 | 9 大社交与微信开放平台接入运维指南核验 | 文档 | FR-B08, FR-B38, FR-B39 | 提供标准回调 URL、凭据环境变量、`unionid` 安全说明与故障排查手册 | `docs/SOCIAL-PROVIDERS.md` |

---

## P5：管理、组织、联邦与扩展能力（已完成）

| 编号 | 场景 | 层级 | 对应 FR | 预期 | 自动化测试位置 |
|---|---|---|---|---|---|
| TC-P5-01 | `adminImpersonation` 受控冒充（2FA step-up + 原因 + 禁冒充超管 + 防绕过） | 集成/浏览器 | FR-B30, FR-B31, FR-B63 | 仅 `super_admin` 凭 2FA step-up 与原因经 `/platform/admin/impersonate` 启动；直调 `/admin/impersonate-user` 被拦截 403；禁止冒充平台管理员 | `apps/idp/test/p5-enterprise-extensions.test.ts`、`tests/e2e/p5-admin-impersonation.spec.ts` |
| TC-P5-02 | 冒充警示横幅（前后台桌面+移动）、一键退出恢复会话与全量审计 | 集成/浏览器 | FR-B29, FR-B58 | 冒充期内 `/account` 与 `/admin/*` 常驻警示横幅且 375×812 零溢出；点击退出恢复原超管会话并落库 `admin.impersonate_started`/`stopped` 审计 | `apps/idp/test/p5-enterprise-extensions.test.ts`、`tests/e2e/p5-admin-impersonation.spec.ts` |
| TC-P5-03 | `organization` 协作组织创建与列表查询 | 集成 | FR-B58, FR-B60 | 终端用户可创建 `organization` 并列出所属协作工作空间 | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-04 | `organization` 与平台多租户 `cidTenant` 正交权限隔离（ADR-003） | 集成/架构 | FR-B23, FR-B30, FR-B58 | 组织 `owner` 调用 `/platform/tenants`、`/platform/policy` 等管理面全部 403 拦截 | `apps/idp/test/p5-enterprise-extensions.test.ts`、`docs/adr/ADR-003-organization-tenant-boundary.md` |
| TC-P5-05 | 企业级 SSO（`@better-auth/sso`）租户级授权边界 | 集成 | FR-B58, FR-B60 | 仅管理员可管理 SSO；未绑定或跨租户调用 `/sign-in/sso` 返回 403 `TENANT_MISMATCH` 并写审计 | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-06 | SCIM 2.0（`@better-auth/scim` + D1 事务桥接）租户级 Bearer 签发/同步/吊销 | 集成 | FR-B58, FR-B60 | `/platform/tenants/:tenantId/scim/connections` 签发租户令牌完成 `/scim/v2/Users` 创建，跨租户头 403，吊销后 401 | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-07 | API Key（`@better-auth/api-key`）签发与列表管理 | 集成 | FR-B58, FR-B60 | 已登录用户可创建与查看个人 API Key 并落库官方 `apikey` 表 | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-08 | OAuth Device Authorization（RFC 8628）设备授权码签发 | 集成 | FR-B58, FR-B60 | `POST /device/code` 签发符合规范的 `device_code` 与 `user_code` | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-09 | Bearer 会话认证中间件与 One-Time Token 一次性消费 | 集成 | FR-B58, FR-B60 | `Authorization: Bearer <token>` 可读 `/get-session`；`/one-time-token/verify` 二次重放失效 | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-10 | `openAPI` 文档严格限平台管理员访问与路径脱敏 | 集成 | FR-B48, FR-B58, FR-B60 | 匿名与普通用户访问 `/open-api/generate-schema` 与 `/reference` 403；超管返回 200 且隐藏 `/platform/*` 与 `/admin/*` | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-11 | `customSession` 扩展非敏感字段并严防内部 `user_id` 泄露 | 集成 | FR-B23, FR-B58 | `/get-session` 含 `extensions.displayRole`/`impersonatedBy`/`locale`，绝不含 `user_id` | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-12 | `user.additionalFields` 标准扩展属性（`locale`/`department`） | 集成 | FR-B58, FR-B60 | 扩展字段纳入 D1 schema 与会话扩展输出，不影响协议兼容 | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-13 | Stripe Billing Webhook 验签（`@better-auth/stripe`）与 Electron 接入（`@better-auth/electron`） | 集成 | FR-B58, FR-B60 | 伪造 `stripe-signature` 拒绝、合法 HMAC-SHA256 签名 200；`/electron/token` 进入官方插件校验 | `apps/idp/test/p5-enterprise-extensions.test.ts` |
| TC-P5-14 | 默认安全面（默认全 404）与全仓版本对齐 + Feature Registry 零 `planned` 门禁 | 集成/门禁 | FR-B46, FR-B58, FR-B59 | 默认配置下 P5 端点全部 404；全仓 `@better-auth/*` 精确对齐 `1.7.29`；`FEATURE_REGISTRY` `planned=0` | `apps/idp/test/p5-enterprise-extensions.test.ts`、`scripts/check-guardrails.mjs` |

---

## P6：协议认证、安全回归、一键升级控制面与生产就绪（已完成）

| 编号 | 场景 | 层级 | 对应 FR | 预期 | 自动化测试位置 |
|---|---|---|---|---|---|
| TC-P6-01 | OpenID Conformance — Basic Profile（PKCE S256 / nonce / ID Token / UserInfo） | Conformance | FR-B10, FR-B16, FR-B41 | 授权码 + PKCE S256 严格执行；`nonce` 透传；ID Token/UserInfo pairwise `sub` 一致且无 `user_id`；Code 重放失败 | `apps/idp/test/p6-oidc-conformance.test.ts`、`docs/REPORT-OIDC-Conformance.md` |
| TC-P6-02 | OpenID Conformance — Config Profile（Discovery 与 JWKS 合规） | Conformance | FR-B16, FR-B41 | Discovery issuer=`https://auth.example.com`；仅 `authorization_code`、无 `offline_access`、无 `registration_endpoint`；`/jwks` 不泄露私钥参数 | `apps/idp/test/oidc-conformance.test.ts`、`docs/REPORT-OIDC-Conformance.md` |
| TC-P6-03 | OpenID Conformance — Dynamic Profile（禁用动态注册及绕过变体） | Conformance | FR-B55, FR-B63 | `/oauth2/register`、`/oauth2/create-client`、双斜杠/大小写/编码绕过及 `/admin/oauth2/clients` 统一返回 `403` | `apps/idp/test/p6-oidc-conformance.test.ts`、`apps/idp/test/endpoint-guard.test.ts` |
| TC-P6-04 | OpenID Conformance — RP-Initiated & Back-Channel Logout Profile | Conformance | FR-B42, FR-B43 | `end-session` 凭 `id_token_hint` 清空平台会话并 302 回跳；Back-Channel `logout+jwt` 无 `nonce` 且过 `url-guard` SSRF 防护 | `apps/idp/test/p6-oidc-conformance.test.ts`、`apps/idp/test/p3-lifecycle-outbox.test.ts` |
| TC-P6-05 | 威胁模型安全回归（B-8）：跨站 Origin 与非法 Sec-Fetch-Site 拦截 | 集成 | FR-B25, FR-B48 | 跨源 Origin 或 `Sec-Fetch-Site: cross-site` 对 `/platform/*`（含 `/platform/upgrades/trigger`）返回 `403` | `apps/idp/test/p6-security-regression.test.ts` |
| TC-P6-06 | 威胁模型安全回归（B-7 / B-2）：redirect_uri 非法格式拦截与预演失效 | 集成 | FR-B14, FR-B20, FR-C11 | 拒绝 `http`/内网 IP（生产连环回也拒）/userinfo/通配 `redirectUri`；篡改预演配置返回 `400 preview_config_mismatch` | `apps/idp/test/p6-security-regression.test.ts` |
| TC-P6-07 | 威胁模型安全回归（B-5 / B-10）：域名白名单与单站阻断隔离 | 集成 | FR-B05, FR-B47 | 非 `allowedEmailDomains` 邮箱在目标站点授权被拦；同用户在未受限站点仍可正常完成授权 | `apps/idp/test/p6-security-regression.test.ts` |
| TC-P6-08 | 威胁模型安全回归（B-11 / B-12 / A-1）：OpenAPI 越权、错误脱敏与响应头 | 集成 | FR-B48, FR-B63 | OpenAPI 对匿名与普通用户返 403/401，仅平台管理员返 200；`/platform` 未知路径返干净 404 且响应含 `no-store` | `apps/idp/test/p6-security-regression.test.ts`、`scripts/check-guardrails.mjs` |
| TC-P6-09 | Better Auth 5 大核心耦合点自动化回归与增量迁移演练 | 运维/演练 | FR-B59 | 5 耦合点回归 8/8 PASS + 合法 `ADD COLUMN` 与破坏性 DDL 拦截（含注释对抗）共 10/10 PASS（343 ms） | `scripts/upgrade-drill.mjs`、`docs/REPORT-Upgrade-Drill.md` |
| TC-P6-10 | D1 全库导出恢复重建与外键完整性演练 | 运维/演练 | FR-B49 | 58 张表 SQL Dump 导出与全新库重建行数 100% 一致，`PRAGMA foreign_key_check` 零异常（12 ms < 5 分钟） | `scripts/backup-restore-drill.mjs`、`docs/REPORT-Backup-Rollback-Drill.md` |
| TC-P6-11 | B09 恢复库多标识符墓碑重放防复活 | 运维/演练 | FR-B09, FR-B49 | 在恢复后新库上重放已注销 `email`、`phone`、`wechat_unionid` HMAC 墓碑 100% 命中阻断 | `scripts/backup-restore-drill.mjs`、`docs/REPORT-Backup-Rollback-Drill.md` |
| TC-P6-12 | Worker 包体积与 `workerd` 密码哈希耗时预算核验 | 基准 | FR-B48, FR-B49 | 实测 bundle `raw=7640.1 KiB, gzip=1337.9 KiB / 10240 KiB`；默认 `PBKDF2` 适配 Free 10 ms 且 `scrypt` 仍 ≤ 5000 ms Paid 预算 | `scripts/check-idp-bundle.mjs`、`apps/idp/test/scrypt-bench.test.ts` |
| TC-P6-13 | Cloudflare Workers（Free 优先 / Paid 可切换）+ D1 + 双流水线部署手册校验 | 文档 | FR-B49, FR-B59 | 提供 D1/Secret/Actions 权限、`DEPLOY_WORKERS_PLAN=free|paid` 与 `PASSWORD_HASH_ALGO=pbkdf2|scrypt` 切换说明及 `<5m` 带外 `wrangler rollback` 手册 | `docs/DEPLOY-cloudflare.md`、`apps/idp/wrangler.template.jsonc` |
| TC-P6-14 | 全套离线冒烟与 FR 矩阵闭环核验 | 集成/门禁 | FR-B01~B63 | `smoke.mjs --offline`、`check-fr-catalog.mjs` 与 `generate-fr-matrix.mjs --check` 零失败通过 | `scripts/smoke.mjs`、`tests/FR-TEST-MATRIX.md` |
| TC-P6-15 | 版本检测、provenance 校验、同大版本递进与观察期冷却策略 | 集成 | FR-B59 | `GET /platform/upgrades/status` 拦截跨大版本/降级/无 provenance/已废弃版本，默认执行 3–7 天观察期冷却（安全公告勾选豁免时写入审计放行） | `apps/idp/test/p6-upgrade-control.test.ts` |
| TC-P6-16 | 全 `@better-auth/*` 子包版本齐平校验 | 集成 | FR-B59 | 逐一核对全部已接入 `@better-auth/*` 包版本齐平，任意子包未发布对应版本时标为不可升级 | `apps/idp/test/p6-upgrade-control.test.ts`、`scripts/check-guardrails.mjs` |
| TC-P6-17 | 一键升级触发权限、2FA step-up、SemVer 与并发锁 | 集成 | FR-B30, FR-B31, FR-B59 | 非 `super_admin`、无 2FA step-up 或跨源请求返回 403；非 `/^\d+\.\d+\.\d+$/` 返回 400；已有 `queued`/`running` 任务时并发触发返回 409 | `apps/idp/test/p6-upgrade-control.test.ts` |
| TC-P6-18 | 最小权限调度与 Renovate PR 去重复用 | 集成 | FR-B29, FR-B59 | Worker 仅以最小权限触发 `workflow_dispatch`（无直接代码写权限）；若同版本已有 Renovate PR 则关联复用，否则新建分支并落库 `cidUpgradeRun` 与审计 | `apps/idp/test/p6-upgrade-control.test.ts` |
| TC-P6-19 | 2 小时超时自动解锁与滞留状态清理 | 集成 | FR-B59 | 任务在 `queued`/`running` 超过 2 小时后自动转置为 `timed_out` 并释放 D1 并发锁，允许后续发起新升级任务 | `apps/idp/test/p6-upgrade-control.test.ts` |
| TC-P6-20 | Actions OIDC 验签与 Worker 主动拉取防伪造/防重放 | 集成 | FR-B59 | 伪造 JWT 返 401、`repository`/`workflow_ref` 不匹配返 403、`jti` 重放返 409；Worker 主动向 GitHub API 拉取 Check Runs 核验后更新 8 项校验状态 | `apps/idp/test/p6-upgrade-control.test.ts` |
| TC-P6-21 | 自动生成增量迁移草稿与非破坏性 DDL 门禁 | 集成/工作流 | FR-B59 | 发现结构差异时在 PR 生成 `000N_upgrade_better_auth_<ver>.sql` 并验证与新版全开基线一致；含 `DROP TABLE`/`DROP COLUMN` 等破坏性 DDL 时门禁阻断 | `apps/idp/test/p6-upgrade-control.test.ts`、`.github/workflows/upgrade-verify.yml`、`scripts/check-migration.mjs` |
| TC-P6-22 | 8 项强制校验（含 5 耦合点与 OIDC Conformance）Fail-Closed | 集成 | FR-B59 | guardrails/typecheck/migration/bundle/vitest/耦合点/OIDC Conformance/e2e 任一失败时，`POST /platform/upgrades/:id/approve` 返回 409 拒绝批准 | `apps/idp/test/p6-upgrade-control.test.ts` |
| TC-P6-23 | Schema Diff 强制人工审阅确认门禁 | 集成/浏览器 | FR-B59 | 存在增量迁移 SQL 时，请求未传 `acknowledgedSchemaDiff=true` 返回 400 拒绝批准；勾选确认后放行 | `apps/idp/test/p6-upgrade-control.test.ts`、`tests/e2e/p6-upgrades-and-audit.spec.ts` |
| TC-P6-24 | 生产双人审批隔离（发起人 ≠ 批准人） | 集成/浏览器 | FR-B30, FR-B59 | 同一 `super_admin` 对自己触发的任务调用 `/approve` 返回 403 拒绝；另一名完成 2FA step-up 的 `super_admin` 批准成功 | `apps/idp/test/p6-upgrade-control.test.ts`、`tests/e2e/p6-upgrades-and-audit.spec.ts` |
| TC-P6-25 | 批准触发 `upgrade-release.yml` 与取消关闭 PR 全流程 | 集成 | FR-B29, FR-B59 | 批准后 Worker 仅触发 `upgrade-release.yml`（不直接调用 Merge PR）并记审计；取消调用关闭 PR API 并置任务为 `cancelled` | `apps/idp/test/p6-upgrade-control.test.ts` |
| TC-P6-26 | `upgrade-release.yml` 先迁移后灰度发布编排校验 | 工作流/门禁 | FR-B59 | 严格按「D1 Time Travel 书签 → 应用增量迁移 → staging 冒烟 → 生产灰度 10%→100%」编排，失败自动终止并回滚 | `.github/workflows/upgrade-release.yml`、`scripts/check-guardrails.mjs` |
| TC-P6-27 | 带外应急回滚演练（Worker + D1 Time Travel） | 运维 | FR-B49, FR-B59 | 不依赖被升级 Worker 后台，经 `wrangler rollback` 与 D1 Time Travel 书签实现 `<5 分钟` 带外回滚（演练库 12 ms 重建含墓碑） | `scripts/backup-restore-drill.mjs`、`docs/REPORT-Backup-Rollback-Drill.md` |
| TC-P6-28 | 后台「系统升级」控制台浏览器 E2E | 浏览器 | FR-B59 | 桌面与 375×812 移动端可查看候选版本/观察期提示/Renovate PR 关联、触发 2FA 弹窗、查看 8 项校验与增量 SQL、Schema Diff 勾选及双人审批流转，零横向溢出 | `tests/e2e/p6-upgrades-and-audit.spec.ts` |

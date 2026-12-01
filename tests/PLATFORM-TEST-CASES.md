# Band Auth 平台化测试用例清单（P1–P6）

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
| TC-P6-15 | 后台版本检测与子包版本齐平校验 | 集成 | FR-B59 | `GET /platform/upgrades/status` 经 Mock npm registry 检测新版本并逐一校验所有已接入 `@better-auth/*` 包版本齐平，缺版本时标为不可升级 |
| TC-P6-16 | 一键升级触发权限、step-up、SemVer 与并发锁 | 集成 | FR-B30, FR-B31, FR-B59 | 非 `super_admin`、无 2FA step-up 或跨源请求返回 403；非 `/^\d+\.\d+\.\d+$/` 返回 400；已有 `queued`/`running` 任务时并发触发返回 409 |
| TC-P6-17 | 合法触发升级任务与最小权限调度 | 集成 | FR-B29, FR-B59 | 写入 `cidUpgradeRun`（`queued`）与审计日志（不含 PAT），调用 Mock GitHub `workflow_dispatch` 成功 |
| TC-P6-18 | CI 回调 HMAC-SHA256 验签与报告落库 | 集成 | FR-B59 | 伪造或缺失回调签名返回 401；合法签名回调更新 6 项校验明细（guardrails/typecheck/migration/bundle/vitest/e2e）、Schema Diff 与 PR 链接 |
| TC-P6-19 | Fail closed 合并闸门（任意校验失败禁止批准） | 集成 | FR-B59 | 6 项校验中任一项为 `failed` 时，调用 `POST /platform/upgrades/:id/approve` 返回 409 拒绝合并，绝不调用 PR Merge |
| TC-P6-20 | Schema Diff 强制人工审阅门禁 | 集成 | FR-B59 | 当存在非空 DDL Schema Diff 且请求未传 `acknowledgedSchemaDiff=true` 时，`/approve` 返回 400/409 拒绝批准；勾选确认后放行 |
| TC-P6-21 | 批准合并与取消关闭 PR 全流程 | 集成 | FR-B29, FR-B59 | `super_admin` + step-up 批准后调用 Mock GitHub Merge API 并记审计；取消任务调用 Close PR API 并将任务置 `cancelled` |
| TC-P6-22 | 后台「系统升级」控制台浏览器 E2E | 浏览器 | FR-B59 | 桌面与 375×812 移动端可查看版本对比、触发 2FA 弹窗、查看 6 项校验结果、失败禁合与 Schema Diff 勾选确认交互，零横向溢出 |

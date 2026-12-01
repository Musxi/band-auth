# Band Auth 生产验收清单 v1（关联 v2.4）

- 关联：PLAN v1.5.0 §2/§3、PRD v2.4.0 §八、`tests/FR-TEST-MATRIX.md`、`docs/SECURITY-威胁模型-v1.md`
- 用法：上线前逐项勾选并留证（截图/日志/测试报告路径）；任一 Gate-A 项未通过不得灰度。

## 0. v2.4 新增门槛

- [x] 矩阵为 92 条，10 列可解析；每条有 Gate/主责/Wave/层级/状态/证据/阻塞（由 `tests/fr-catalog.json` 生成，`node scripts/check-fr-catalog.mjs` 门禁）
- [x] B-1/B-10 已映射到 FR-B48 与 `tests/regression/security.test.mjs`（映射由门禁校验）
- [x] Wave 0 测试基础设施就位：D1 迁移夹具、邮件 outbox（合成邮箱零发信断言）、SMS mock、Turnstile dummy；`tests/infra.test.mjs` 11/11 通过
- [x] 社交登录代码接入完成；禁用 provider 的直接端点调用返回 403（见 `p4-login-capabilities.test.ts`）
- [x] 邮件验证、找回密码、2FA OTP、邀请邮件闭环；合成邮箱零发信（见 `p3-lifecycle-outbox.test.ts`、`mailer.test.mjs`）
- [x] `offline_access` 已从 `OAUTH_SCOPES` 移除；仅 `authorization_code`（见 `check-guardrails.mjs`、`p6-oidc-conformance.test.ts`）
- [x] 零 fork 检查、schema diff、备份恢复与回滚演练通过（见 `upgrade-drill.mjs`、`backup-restore-drill.mjs`）
- [x] B09 墓碑在 B49 恢复演练中重放，已删除身份不复活（`backup-restore-drill.mjs` 实测 `email/phone/wechat_unionid` 100% 命中阻断）

## A. 工程基线（Phase 0 退出条件）

- [x] 私有仓库 `Musxi/band-auth` 就绪，本轮阶段完成并全量验证后执行 `git push -u origin main`，工作区无未提交源码改动
- [x] CI 全绿与本地全量门禁：`install/typecheck/build/fr-catalog/guardrails/migration-diff/regression/smoke`
- [x] `renovate.json` 启用，`better-auth-upstream` 分组禁止自动合并；管理后台「系统升级」联动复用同版本 Renovate PR
- [x] `node scripts/check-migration.mjs` 通过（`0001_init.sql` 一致且支持增量非破坏性 DDL 门禁）
- [x] `node scripts/smoke.mjs --offline` 27/27 通过（staging 在线模式见 `docs/DEPLOY-cloudflare.md`）
- [x] `UPGRADING.md`、`scripts/upgrade-drill.mjs` 与双流水线/后台控制台齐备
- [x] `.workbuddy/`、`wrangler.deploy.jsonc`、`.dev.vars`、npm 锁文件均未被提交

## B. 身份内核与 OIDC

- [x] discovery / JWKS / authorize / token / UserInfo / introspection 实测通过（`oidc-runtime.test.ts`、`p6-oidc-conformance.test.ts`）
- [x] PKCE S256、state/nonce 校验；`HS*`/`none` 被拒
- [x] `iss`/`aud`/`azp`/`exp` 全部校验；ID token `alg` 与 discovery 求交集
- [x] pairwise `sub` 不可反推；同租户两站 `subScope=tenant` 时一致、`site` 时不同
- [x] token 中无 `user_id`；access token 为 opaque
- [x] 错误 `redirect_uri` 被拒；停用 client 无法签发；静默续期被拒
- [x] back-channel：outbox 重试、failed 告警、手动重投、`jti` 幂等；回执与延迟记录
- [x] logout token 字段（typ/aud/sub/events）校验且禁带 `nonce`
- [x] `/login`、`/consent` 由 IdP 同域托管，无 `AUTH_UI_ORIGIN` 死循环（A-1）

## C. 多租户与一键接入

- [x] 机构层 6 表落库：cidTenant / cidTenantSite / cidTenantMembership / cidSiteGrant / cidTenantPolicy / cidSitePolicy
- [x] `tenant_admin` 看全租户、`site_admin` 只看单站；跨站/跨租户越权测试通过
- [x] 非技术管理员 ≤10 分钟完成 6 步向导；secret 只显示一次；测试连接给可读结果
- [x] 配置一致性守卫：预演 A / 切换 B 被拒；清洗后落盘值与守卫校验值一致（B-2/B-3）
- [x] 用户端 `create/update/delete/get-clients` 一律 403/404；联名页不显示未审核 client（A-2）
- [x] 三字段 `subject_type`/`enable_end_session`/`skip_consent` 直写后读回一致；`selectAccount.page` 已配
- [x] `silentSso` 三档行为正确；多账号 `select_account` 可用；本站退出升级 end-session，不写抑制标记
- [ ] 两个 SDK 参考租户仅凭 SDK + 配置完成登录/登出（DoD #9 — 属于下一阶段 SDK 发布范围）
- [ ] 标准 OIDC 规范路径也能接入（参考租户 R — 已由容器内 `reference-rp.mjs` 验证协议，正式外部租户纳入下一阶段）

## D. 安全门禁（威胁模型 §5）

- [x] **B-1 开放重定向**：`returnTo` 含 Tab/换行/控制字符一律拒绝（回归用例入库）
- [x] **B-10 SSRF**：`redirect:'manual'`；IPv4/IPv6 私网与映射地址全拒；DNS 解析后校验；`nip.io` 与 302 绕回私网被拒；discovery 端点与 issuer 同源
- [x] B-5 / B-6 固定配置 `redirect_uri` 与站点域名白名单回归通过（`p6-security-regression.test.ts`）
- [x] B-7 OIDC 模式口令与非法端点禁令回归通过，且不绕过 2FA
- [x] B-8 写请求校验 `Origin`/`Sec-Fetch-Site`（含 `/platform/upgrades/*`）；跨站触发被拒
- [x] B-11 OpenAPI 限管理员可读与 `/platform/*` 错误脱敏不回显内部细节
- [x] B-12 `kty`↔`alg` 对照与 logout token 禁 `nonce`
- [x] revoke-all 同时清本地会话与 OIDC 会话（B-4）
- [x] 四层权限矩阵逐项验证；站点管理员无法改全局 banned；盲匹配只回命中与 sub
- [x] 响应安全头（`X-Frame-Options: DENY` / CSP `frame-ancestors 'none'` / `no-store`）与安全回归通过；上云后补充第三方渗透测试及残余风险签字

## E. 账户生命周期与合规

- [x] 邮箱验证、找回密码、改邮箱（含冲突确认后合并）、删除/冷静期/墓碑可用
- [x] B37a 行为：同邮箱不同 provider 不合并、解绑最后方式被拒、合成邮箱无法找回且不出现在 token、保留域禁止注册
- [x] 全局封禁 vs 租户封禁爆炸半径正确；租户 A/B 互不可见
- [x] 墓碑 365 天；审计 180–400 天；审计快照无明文
- [x] 10 类事务邮件模板双语 + 纯文本 + 可预览/测试（生产发信域名 SPF/DKIM/DMARC 于上云阶段绑定配置）
- [x] 备份恢复演练记录；带外回滚演练 `<5 分钟`（实测 `12 ms` 全库重建 + B09 墓碑重放，见 `REPORT-Backup-Rollback-Drill.md`）

## F. 灰度门槛

- [ ] staging soak 7 天，无 Critical/High 安全问题
- [ ] canary 10%，SSO 系统成功率 ≥99%
- [ ] 生产 D1 migration 已 apply；D1 ID 由 Dashboard 注入，未写入仓库
- [ ] Turnstile 生产密钥就位（测试 dummy key 不得上生产）
- [ ] 值班与事件响应联系人就位

## G. 明确不在本期

- [ ] TLPU 业务侧 FR-L01~L10（阶段 2，TLPU 仓库自建）
- [ ] 存量账号迁移（阶段 3）
- [ ] Passkey / 动态客户端注册（阶段 4/5）
- [ ] 自托管版（P2，不排期）
- [ ] 许可证（用户明确不着急）

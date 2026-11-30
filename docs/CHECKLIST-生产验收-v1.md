# Band Auth 生产验收清单 v1（关联 v2.4）

- 关联：PLAN v1.5.0 §2/§3、PRD v2.4.0 §八、`tests/FR-TEST-MATRIX.md`、`docs/SECURITY-威胁模型-v1.md`
- 用法：上线前逐项勾选并留证（截图/日志/测试报告路径）；任一 Gate-A 项未通过不得灰度。

## 0. v2.4 新增门槛

- [x] 矩阵为 92 条，10 列可解析；每条有 Gate/主责/Wave/层级/状态/证据/阻塞（由 `tests/fr-catalog.json` 生成，`node scripts/check-fr-catalog.mjs` 门禁）
- [x] B-1/B-10 已映射到 FR-B48 与 `tests/regression/security.test.mjs`（映射由门禁校验）
- [x] Wave 0 测试基础设施就位：D1 迁移夹具、邮件 outbox（合成邮箱零发信断言）、SMS mock、Turnstile dummy；`tests/infra.test.mjs` 11/11 通过
- [ ] 社交登录代码接入完成；禁用 provider 的直接端点调用返回 403
- [ ] 邮件验证、找回密码、2FA OTP、邀请邮件闭环；合成邮箱零发信
- [ ] `offline_access` 已从 `OAUTH_SCOPES` 移除；仅 `authorization_code`
- [ ] 零 fork 检查、schema diff、备份恢复与回滚演练通过
- [ ] B09 墓碑在 B49 恢复演练中重放，已删除身份不复活

## A. 工程基线（Phase 0 退出条件）

- [ ] 私有仓库 `Musxi/band-auth` 存在，本地 `main` 已推送，无未提交改动
- [ ] CI 全绿：`install/typecheck/build/fr-catalog/guardrails/migration-diff/regression/smoke`
- [ ] `renovate.json` 启用，`better-auth-upstream` 分组禁止自动合并
- [ ] `node scripts/check-migration.mjs` 通过（生成 DDL 与 0001_init.sql 逐字节一致）
- [ ] `node scripts/smoke.mjs --offline` 27/27；staging 在线模式通过
- [ ] `UPGRADING.md` 升级四件套齐备，团队已读过
- [ ] `.workbuddy/`、`wrangler.deploy.jsonc`、`.dev.vars`、npm 锁文件均未被提交

## B. 身份内核与 OIDC

- [ ] discovery / JWKS / authorize / token / UserInfo / introspection 实测通过
- [ ] PKCE S256、state/nonce 校验；`HS*`/`none` 被拒
- [ ] `iss`/`aud`/`azp`/`exp` 全部校验；ID token `alg` 与 discovery 求交集
- [ ] pairwise `sub` 不可反推；同租户两站 `subScope=tenant` 时一致、`site` 时不同
- [ ] token 中无 `user_id`；access token 为 opaque
- [ ] 错误 `redirect_uri` 被拒；停用 client 无法签发；静默续期被拒
- [ ] back-channel：outbox 重试、failed 告警、手动重投、`jti` 幂等；回执与延迟记录
- [ ] logout token 字段（typ/aud/sub/events）校验且禁带 `nonce`
- [ ] `/login`、`/consent` 由 IdP 同域托管，无 `AUTH_UI_ORIGIN` 死循环（A-1）

## C. 多租户与一键接入

- [ ] 机构层 6 表落库：cidTenant / cidTenantSite / cidTenantMembership / cidSiteGrant / cidTenantPolicy / cidSitePolicy
- [ ] `tenant_admin` 看全租户、`site_admin` 只看单站；跨站/跨租户越权测试通过
- [ ] 非技术管理员 ≤10 分钟完成 6 步向导；secret 只显示一次；测试连接给可读结果
- [ ] 配置一致性守卫：预演 A / 切换 B 被拒；清洗后落盘值与守卫校验值一致（B-2/B-3）
- [ ] 用户端 `create/update/delete/get-clients` 一律 403/404；联名页不显示未审核 client（A-2）
- [ ] 三字段 `subject_type`/`enable_end_session`/`skip_consent` 直写后读回一致；`selectAccount.page` 已配
- [ ] `silentSso` 三档行为正确；多账号 `select_account` 可用；本站退出升级 end-session，不写抑制标记
- [ ] 两个 SDK 参考租户仅凭 SDK + 配置完成登录/登出（DoD #9）
- [ ] 标准 OIDC 规范路径也能接入（参考租户 R），平台源码零改动

## D. 安全门禁（威胁模型 §5）

- [ ] **B-1 开放重定向**：`returnTo` 含 Tab/换行/控制字符一律拒绝（回归用例入库）
- [ ] **B-10 SSRF**：`redirect:'manual'`；IPv4/IPv6 私网与映射地址全拒；DNS 解析后校验；`nip.io` 与 302 绕回私网被拒；discovery 端点与 issuer 同源
- [ ] B-5 state cookie 绑定；跨浏览器回放 callback 被拒
- [ ] B-6 redirect_uri 固定配置，伪造 `X-Forwarded-Host/Proto` 无效
- [ ] B-7 OIDC 模式口令默认 403，强制模式下 IP 限流 + 审计生效，且不绕过 2FA
- [ ] B-8 写请求校验 `Origin`/`Sec-Fetch-Site`；logout 仅 POST，跨站触发被拒
- [ ] B-9 JWKS 强制刷新冷却生效（30s ≤1 次）
- [ ] B-11 `error_description` 不回显，固定文案
- [ ] B-12 `kty`↔`alg` 对照、logout token 禁 `nonce`（RS256+EC JWK 被拒）
- [ ] B-13 `client_secret_basic`/`post` 按 discovery 自动选择
- [ ] B-14 TTL<90s 不每 5s 跳转；未保存草稿可恢复
- [ ] revoke-all 同时清本地会话与 OIDC 会话（B-4）
- [ ] 四层权限矩阵逐项验证；站点管理员无法改全局 banned；盲匹配只回命中与 sub
- [ ] 渗透测试与 CSP/cookie 检查通过；静态扫描 0 命中
- [ ] 威胁模型残余风险已由负责人签字接受

## E. 账户生命周期与合规

- [ ] 邮箱验证、找回密码、改邮箱（含冲突确认后合并）、删除/冷静期/墓碑可用
- [ ] B37a 行为：同邮箱不同 provider 不合并、解绑最后方式被拒、合成邮箱无法找回且不出现在 token、保留域禁止注册
- [ ] 全局封禁 vs 租户封禁爆炸半径正确；租户 A/B 互不可见
- [ ] 墓碑 365 天；审计 180–400 天；审计快照无明文
- [ ] 10 类事务邮件模板双语 + 纯文本 + 可预览/测试；SPF/DKIM/DMARC 完成
- [ ] §13.0 合规 6 项逐项留证
- [ ] 备份恢复演练记录；回滚演练 <5 分钟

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

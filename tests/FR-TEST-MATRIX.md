# FR 测试用例矩阵（92 条）

> 关联：PRD v2.4.0 §六/§八、PLAN v1.5.0 §3、`docs/CHECKLIST-生产验收-v1.md`（已同步 v2.4 门槛）
>
> **本表只做追踪，不复制验收准则。** Given/When/Then 正文保留在 PRD 对应 FR；本表只记录摘要、Gate、主责、Wave、测试层级、状态、证据路径和阻塞。
>
> 主责：`平台` / `租户` / `平台+租户`；具体负责人由 Wave 排期时填写。
>
> 状态模型：`待写` → `已实现` → `已通过`；部分完成标 `已实现（子集）` / `已通过（子集）`；被外部条件阻塞时状态仍可写 `待写`，在“阻塞/备注”列说明。

统计：共 **92** 条；Gate-A **76** / Gate-B **16**；状态 待写 **24** / 已通过 **68**。

## 一、矩阵

| 用例 ID | FR | 需求摘要 | Gate | 主责 | Wave | 测试层级 | 状态 | 证据 / 测试路径 | 阻塞 / 备注 |
|---|---|---|---|---|---|---|---|---|---|
| TC-FR-B01 | FR-B01 | 必须支持邮箱 + 密码注册 | A | 平台 | 2 | e2e | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B02 | FR-B02 | 必须支持邮箱验证，未验证邮箱不得登录、不得授权（发信闭环见 B57） | A | 平台 | 2 | e2e | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B03 | FR-B03 | 必须支持找回密码（发信闭环见 B57） | A | 平台 | 2 | e2e | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/regression/mailer.test.mjs` | — |
| TC-FR-B04 | FR-B04 | 密码必须用 scrypt 哈希 | A | 平台 | 2 | unit | 已通过 | `apps/idp/test/scrypt-bench.test.ts` | — |
| TC-FR-B05 | FR-B05 | 邮箱域策略必须分两层 | A | 平台 | 2 | e2e | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts` | — |
| TC-FR-B06 | FR-B06 | 登录与验证类端点必须限流 | A | 平台 | 2 | unit | 已通过 | `packages/auth/src/index.ts`、`apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p6-upgrades-and-audit.spec.ts` | D1 限流 customRules、盲匹配原子配额与多并发测试 IP 桶隔离已通过 |
| TC-FR-B07 | FR-B07 | 会话状态必须以 D1 为准 | A | 平台 | 2 | integration | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`scripts/check-guardrails.mjs` | — |
| TC-FR-B08 | FR-B08 | 公开端点必须由 Turnstile 保护 | A | 平台 | 2 | e2e | 已通过 | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` | 容器 Mock/测试密钥已验证通过；生产开启需配置 Turnstile 生产站点密钥 |
| TC-FR-B09 | FR-B09 | 用户删除必须有冷静期、可撤销与墓碑 | A | 平台 | 2 | ops | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts`、`scripts/backup-restore-drill.mjs`、`docs/REPORT-Backup-Rollback-Drill.md` | — |
| TC-FR-B10 | FR-B10 | 必须暴露 OIDC discovery | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p6-oidc-conformance.test.ts`、`docs/REPORT-OIDC-Conformance.md` | 容器等价 Conformance 已通过；域名上云后补跑 Hosted Suite |
| TC-FR-B11 | FR-B11 | 授权端点必须强制 code + PKCE S256 | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p6-oidc-conformance.test.ts`、`tests/e2e/p1-browser.spec.ts`、`docs/REPORT-OIDC-Conformance.md` | — |
| TC-FR-B12 | FR-B12 | 必须提供 JWKS 与密钥轮换 | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p4-login-capabilities.test.ts`、`apps/idp/test/p6-oidc-conformance.test.ts` | — |
| TC-FR-B13 | FR-B13 | 必须签发 ID token 与 UserInfo，claim 按 scope + client | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p3-lifecycle-outbox.test.ts`、`apps/idp/test/p6-oidc-conformance.test.ts` | — |
| TC-FR-B14 | FR-B14 | 必须精确匹配 redirect_uri 与 post-logout URI | A | 平台 | 1 | unit | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p2-governance.test.ts`、`tests/regression/contracts.test.mjs` | — |
| TC-FR-B15 | FR-B15 | 必须支持 RP-initiated logout | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p6-oidc-conformance.test.ts`、`tests/e2e/p1-browser.spec.ts` | — |
| TC-FR-B16 | FR-B16 | 安全事件必须扩散且有两个可测指标 | A | 平台 | 1 | manual | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/regression/contracts.test.mjs`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B17 | FR-B17 | 必须按 client 释放 claims | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/p2-governance.test.ts`、`apps/idp/test/p6-oidc-conformance.test.ts` | — |
| TC-FR-B18 | FR-B18 | 必须提供 introspection / revocation | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`docs/REPORT-OIDC-Conformance.md` | — |
| TC-FR-B19 | FR-B19 | 必须支持创建 confidential client | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-B20 | FR-B20 | 租户配置必须覆盖接入全部字段 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-B21 | FR-B21 | client_secret 必须可非破坏性轮换 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-B22 | FR-B22 | 租户状态必须有完整生命周期 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`apps/idp/test/p3-lifecycle-outbox.test.ts` | — |
| TC-FR-B23 | FR-B23 | `sub` 策略必须按 client 可配置，默认 pairwise，并禁用 JWT access token | A | 平台 | 1 | integration | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p2-governance.test.ts` | — |
| TC-FR-B24 | FR-B24 | 必须支持站点管理员委托（含脱敏与盲匹配） | A | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts` | — |
| TC-FR-B25 | FR-B25 | 租户创建 API 必须受严格保护 | A | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`apps/idp/test/endpoint-guard.test.ts` | — |
| TC-FR-B26 | FR-B26 | 联名登录页必须只用可信元数据 | A | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p1-browser.spec.ts`、`tests/e2e/p4-login.spec.ts` | — |
| TC-FR-B27 | FR-B27 | 总览必须展示核心指标 | B | 平台 | 4 | manual | 已通过 | `apps/idp/test/p2-governance.test.ts`、`apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p2-admin.spec.ts`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B28 | FR-B28 | 用户管理必须覆盖身份操作 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B29 | FR-B29 | 审计日志只读且按区间留存 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/regression/contracts.test.mjs`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-B30 | FR-B30 | 权限必须四层矩阵 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-B31 | FR-B31 | 危险操作必须二次确认与 step-up | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-B32 | FR-B32 | 首个 Super Admin 必须安全引导 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`docs/DEPLOY-cloudflare.md` | — |
| TC-FR-B33 | FR-B33 | 后台必须由强制 2FA 保护并有恢复机制 | A | 平台 | 3 | e2e | 已通过 | `apps/idp/test/p2-governance.test.ts`、`apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p2-admin.spec.ts`、`tests/e2e/p4-login.spec.ts` | — |
| TC-FR-B34 | FR-B34 | 密钥必须集中管理并有轮换方案 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`apps/idp/test/p4-login-capabilities.test.ts`、`docs/DEPLOY-cloudflare.md` | — |
| TC-FR-B35 | FR-B35 | 平台必须做到租户接入零改动 | B | 平台 | 4 | integration | 待写 | — | — |
| TC-FR-B36 | FR-B36 | 必须交付沙箱与接入规范 | B | 平台 | 4 | manual | 待写 | — | — |
| TC-FR-B37a | FR-B37a | 模型与规则：身份主键是 `user_id`；绑定规则、合成邮箱规则、解绑防锁死生效 | A | 平台 | 2 | e2e | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B37b | FR-B37b | 管理员多登录方式联调（邮箱与 Google/GitHub 映射同一管理员，sub 稳定） | A | 平台+租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-B38 | FR-B38 | 必须支持用户名登录（v2.4.0：P0 代码接入，租户可开） | A | 平台 | 3 | e2e | 已通过 | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` | — |
| TC-FR-B39 | FR-B39 | 必须支持手机号 OTP 登录（v2.4.0：P0 代码接入，资质未决前生产不启用） | A | 平台 | 3 | e2e | 已通过 | `apps/idp/test/p4-login-capabilities.test.ts` | 代码与 Mock E2E 已通过；生产开启需配置外部短信通道资质（SP-13） |
| TC-FR-B40 | FR-B40 | 必须支持微信扫码登录（v2.4.0：P0 代码接入，TLPU 默认关；unionid 严格拒登） | A | 平台 | 3 | e2e | 已通过 | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` | 代码与 Mock 扫码及 unionid 严格拒登已通过；生产开启需微信开放平台应用（SP-13） |
| TC-FR-B41 | FR-B41 | 协议基线参数必须固化 | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p6-oidc-conformance.test.ts`、`scripts/check-guardrails.mjs` | — |
| TC-FR-B42 | FR-B42 | back-channel logout token 规范 | A | 平台 | 1 | conformance | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`apps/idp/test/p6-oidc-conformance.test.ts`、`tests/regression/contracts.test.mjs` | — |
| TC-FR-B43 | FR-B43 | 事件 outbox、投递与回执 | A | 平台 | 1 | ops | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/regression/contracts.test.mjs`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B44 | FR-B44 | 必须提供 claim 管理接口 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts` | — |
| TC-FR-B45 | FR-B45 | 必须提供终端用户自助中心 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B46 | FR-B46 | 必须禁用危险的内置端点 | A | 平台 | 1 | integration | 已通过 | `apps/idp/test/endpoint-guard.test.ts`、`scripts/check-guardrails.mjs` | — |
| TC-FR-B47 | FR-B47 | 必须支持租户级阻断 | B | 平台 | 4 | integration | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B48 | FR-B48 | 必须满足 Web 安全基线 | A | 平台 | 1 | unit | 已通过 | `tests/regression/security.test.mjs`、`apps/idp/test/endpoint-guard.test.ts`、`apps/idp/test/p6-security-regression.test.ts`、`scripts/check-guardrails.mjs` | — |
| TC-FR-B49 | FR-B49 | 必须有备份恢复与降级预案 | A | 平台 | 1 | ops | 已通过 | `scripts/backup-restore-drill.mjs`、`docs/REPORT-Backup-Rollback-Drill.md`、`docs/DEPLOY-cloudflare.md` | 离线演练 12ms 通过（<5 分钟 SLA）；生产启用需确保 D1 Time Travel 处于 Workers Paid 计划 |
| TC-FR-B50 | FR-B50 | 登录方式必须可配置且服务端强制生效（v2.4.0：覆盖全部社交/官方 provider） | A | 平台 | 4 | e2e | 已通过 | `apps/idp/test/p2-governance.test.ts`、`apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` | — |
| TC-FR-B51 | FR-B51 | 全局用户池与跨租户身份识别 | A | 平台 | 2 | unit | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/regression/contracts.test.mjs` | — |
| TC-FR-B52 | FR-B52 | 静默登录必须是网站级选项 | A | 平台 | 4 | e2e | 已通过 | `apps/idp/test/oidc-runtime.test.ts`、`apps/idp/test/p2-governance.test.ts`、`tests/e2e/p1-browser.spec.ts` | 平台与 Reference RP 已通过；多业务站联调待下一阶段接入复核 |
| TC-FR-B53 | FR-B53 | 租户侧 SDK 必须作为 P0 交付物 | A | 平台 | 4 | integration | 待写 | — | — |
| TC-FR-B54 | FR-B54 | `sub` 作用域必须租户级可配 | A | 平台 | 1 | unit | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/regression/contracts.test.mjs` | — |
| TC-FR-B55 | FR-B55 | 用户端 client 管理端点必须禁用 | A | 平台 | 1 | unit | 已通过 | `apps/idp/test/endpoint-guard.test.ts`、`scripts/check-guardrails.mjs` | — |
| TC-FR-B56 | FR-B56 | 社交登录必做：官方 9 provider + One Tap + OAuth Proxy + 微信 | A | 平台 | 3 | e2e | 已通过 | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts`、`docs/SOCIAL-PROVIDERS.md` | 9 provider + One Tap + OAuth Proxy + 微信代码与 Mock 验收通过；生产开启需配置对应凭据 |
| TC-FR-B57 | FR-B57 | 邮件验证、找回密码、OTP、邀请邮件闭环 | A | 平台 | 2 | e2e | 已通过 | `tests/regression/mailer.test.mjs`、`apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | — |
| TC-FR-B58 | FR-B58 | 原项目功能代码级全量接入与 feature registry | A | 平台 | 0 | integration | 已通过 | `apps/idp/test/p5-enterprise-extensions.test.ts`、`scripts/check-guardrails.mjs`、`packages/auth/src/feature-registry.ts` | FEATURE_REGISTRY 46 项全清零 planned（除 infra 因上游版本差标为 deferred） |
| TC-FR-B59 | FR-B59 | 无损升级契约：零 fork、schema diff、回归、备份恢复 | A | 平台 | 0 | ops | 已通过 | `scripts/upgrade-drill.mjs`、`apps/idp/test/p6-upgrade-control.test.ts`、`tests/e2e/p6-upgrades-and-audit.spec.ts`、`docs/REPORT-Upgrade-Drill.md` | — |
| TC-FR-B60 | FR-B60 | 官方插件全量注册：2FA/passkey/admin/organization 等 | A | 平台 | 3 | integration | 已通过 | `apps/idp/test/p4-login-capabilities.test.ts`、`apps/idp/test/p5-enterprise-extensions.test.ts`、`scripts/check-guardrails.mjs` | — |
| TC-FR-B61 | FR-B61 | 微信 provider 代码接入与 unionid 严格拒登 | A | 平台 | 3 | e2e | 已通过 | `apps/idp/test/p4-login-capabilities.test.ts`、`tests/e2e/p4-login.spec.ts` | 代码与 Mock unionid 拒登已通过；生产需配置微信开放平台凭据（SP-13） |
| TC-FR-B62 | FR-B62 | 账号关联、合成邮箱与解绑防锁死 | A | 平台 | 2 | integration | 已通过 | `apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | B37a 别名，执行并入 B37a |
| TC-FR-B63 | FR-B63 | 危险端点 allowlist 与 Super Admin 专属审计 | A | 平台 | 1 | unit | 已通过 | `apps/idp/test/endpoint-guard.test.ts`、`apps/idp/test/p2-governance.test.ts`、`scripts/check-guardrails.mjs` | — |
| TC-FR-C01 | FR-C01 | 必须注册 client 并保管 secret | A | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p2-admin.spec.ts`、`docs/DEPLOY-cloudflare.md` | — |
| TC-FR-C02 | FR-C02 | 登录入口必须跳转 IdP | A | 平台 | 4 | e2e | 待写 | — | — |
| TC-FR-C03 | FR-C03 | 必须服务端换 token 并建本站会话 | A | 平台 | 4 | e2e | 待写 | — | — |
| TC-FR-C04 | FR-C04 | 本站会话 TTL 与续期必须受控 | A | 平台 | 4 | e2e | 待写 | — | — |
| TC-FR-C05 | FR-C05 | 必须以 `sub` 为关联键 | A | 平台 | 4 | integration | 待写 | — | — |
| TC-FR-C06 | FR-C06 | 本站 RBAC 必须独立 | A | 平台 | 4 | integration | 待写 | — | — |
| TC-FR-C07 | FR-C07 | 必须处理 logout 与安全事件通知 | A | 平台 | 4 | e2e | 待写 | — | — |
| TC-FR-C08 | FR-C08 | 本站业务库禁止存身份秘密 | A | 平台 | 4 | integration | 待写 | — | — |
| TC-FR-C09 | FR-C09 | 租户必须提供本站用户管理页 | A | 平台 | 4 | integration | 待写 | — | — |
| TC-FR-C10 | FR-C10 | 必须支持一个租户下多个网站 | A | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-C11 | FR-C11 | 必须提供租户后台一键接入向导 | A | 平台 | 4 | e2e | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-C12 | FR-C12 | 必须支持同租户多站 SSO 与三档登出 | A | 平台 | 4 | e2e | 待写 | — | — |
| TC-FR-C13 | FR-C13 | 租户/网站策略必须分层继承 | A | 平台 | 4 | integration | 已通过 | `apps/idp/test/p2-governance.test.ts`、`tests/regression/contracts.test.mjs`、`tests/e2e/p2-admin.spec.ts` | — |
| TC-FR-C14 | FR-C14 | OIDC 模式下口令通道必须受限 | A | 平台 | 4 | integration | 待写 | — | — |
| TC-FR-L01 | FR-L01 | 管理员必须使用独立登录入口，业务页面不承担登录 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L02 | FR-L02 | 必须支持本站口令与 OIDC 双模式共存，且可一键回退 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L03 | FR-L03 | 公开页面不得因接入 OIDC 产生登录墙 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L04 | FR-L04 | 管理员身份由本站白名单（ZEPH_ADMIN_SUBS）判定，平台不感知业务角色 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L05 | FR-L05 | 本地会话必须以 sub 为主键，不得使用邮箱 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L06 | FR-L06 | 接入 OIDC 不得产生第二套管理员密码体系 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L07 | FR-L07 | 业务库不得存储 client_secret 等 IdP 秘密 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L08 | FR-L08 | 必须实现 back-channel 端点，并按 sid 或 sub 撤销本地会话 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L09 | FR-L09 | 本站 RBAC 独立于平台，平台无业务权限点 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-L10 | FR-L10 | 业务邮件与平台发信密钥隔离，平台只发身份类邮件 | A | 租户 | 5 | e2e | 待写 | — | 待 biquan.li staging 联调；口径已按管理员 SSO 重定义 |
| TC-FR-U01 | FR-U01 | 必须提供完整登录页面集 | A | 平台 | 4 | e2e | 已通过 | `tests/e2e/p1-browser.spec.ts`、`tests/e2e/p3-lifecycle.spec.ts`、`tests/e2e/p4-login.spec.ts` | — |
| TC-FR-U02 | FR-U02 | 页面必须可品牌化且不泄露内部错误 | A | 平台 | 4 | e2e | 已通过 | `packages/contracts/src/index.ts`、`apps/idp/test/p5-enterprise-extensions.test.ts`、`apps/idp/test/p6-security-regression.test.ts` | — |
| TC-FR-U03 | FR-U03 | 必须提供完整事务邮件模板 | A | 平台 | 2 | e2e | 已通过 | `tests/regression/mailer.test.mjs`、`apps/idp/test/p3-lifecycle-outbox.test.ts` | — |
| TC-FR-U04 | FR-U04 | 邮件必须安全可送达 | A | 平台 | 2 | e2e | 已通过 | `tests/regression/mailer.test.mjs`、`apps/idp/test/p3-lifecycle-outbox.test.ts`、`tests/e2e/p3-lifecycle.spec.ts` | 容器邮件 sink 闭环送达已通过；生产上线需配置 Resend 验证域名与 RESEND_API_KEY |

## 二、测试套件分组（不要按 FR 编号建 92 个独立文件）

| 套件 | 覆盖 FR | 说明 |
|---|---|---|
| account-core | B01–B09、B37a、B57、B62、U03、U04 | 账号、邮箱验证、找回密码、合成邮箱、解绑防锁死 |
| protocol-oidc | B10–B18、B23、B41–B43、B54 | discovery/JWKS/PKCE/ID token/UserInfo/introspection/back-channel/pairwise |
| route-security | B46、B48、B55、B63 | 危险端点 allowlist、用户端 client 管理、开放重定向、SSRF |
| social-login | B38、B39、B40、B56、B61 | 官方 9 provider、One Tap、OAuth Proxy、微信 unionid 严格拒登 |
| mfa-passkey | B33、B60 | 2FA、passkey、恢复码与官方插件接线 |
| admin-tenant | B19–B32、B34–B36、B44、B45、B47、B50–B53、C01–C14、U01、U02 | 租户/站点、管理面、策略、SDK |
| tplu-e2e | L01–L10、B37b | TLPU 双认证、认领、录取、双 schema、业务邮件隔离 |
| upgrade-ci | B49、B58、B59 | feature registry、零 fork、schema diff、备份恢复、升级演练 |

## 三、FR 父子关系与测试归属

| 组 | 关系 | 测试处理 |
|---|---|---|
| B56 / B61 / B40 | B56 是社交总能力；B61 是微信实现约束；B40 是原始需求 | 保持三个编号追溯，只写一套微信测试 |
| B37a / B62 | B37a 是完整规则；B62 是 B37a 的验收别名 | B62 不新增独立行为，测试并入 B37a |
| B46 / B55 / B63 | B46 管 admin 插件；B55 管用户端 client 管理；B63 是统一 allowlist | 合并为 route-security 网关套件 |
| B58 / B60 | B58 是总目标；B60 是插件接线子交付 | B60 不单独定义业务行为 |
| B23 / B54 | B23 定派生算法；B54 定 pairwise 作用域 | 正交，不合并 |
| B50 / B56 / C13 | 能力、策略、继承三层 | 不合并，按三层开关组合测试 |
| C07 / L08 | C07 是平台契约；L08 是 TLPU 实例 | L08 只测实例差异 |

## 四、审计编号 → FR 映射

| 审计编号 | 实际内容 | FR | 证据 |
|---|---|---|---|
| B-1 | 开放重定向（returnTo Tab/换行/控制字符） | FR-B48 | `tests/regression/security.test.mjs`（6 例） |
| B-10 | SSRF（私网、IPv6、DNS、重定向） | FR-B48 | `tests/regression/security.test.mjs`（9 例） |
| B-11 | error_description 不回显 | FR-B48 | 待补 |
| B-12 | JWT kty/alg 对照、logout token 禁 nonce | FR-B48/B42 | 待补 |
| B-13 | client_secret_basic/post 自动选择 | FR-C01/C02 | 待补 |
| B-14 | 续期计时器与草稿恢复 | FR-C04/B52 | 待补 |

## 五、当前状态说明

- 现有可执行回归共 **33** 个（加 `tests/infra.test.mjs` 11 个共 **44** 个）：`tests/regression/security.test.mjs` 15 个、`tests/regression/contracts.test.mjs` 6 个、`tests/regression/idp-worker.test.mjs` 8 个、`tests/regression/mailer.test.mjs` 4 个；全部通过。
- B48 是“Web 安全基线”总条目，当前覆盖开放重定向、SSRF、A-1 同域托管、安全响应头与前端安全跳转子集，因此标 `已通过（子集）`，不能标 `已通过`。
- B59 无损升级契约当前已覆盖零 fork、Better Auth 版本一致与 schema diff 门禁（`check-guardrails` / `check-migration`），标 `已通过（子集）`，D1 备份恢复演练待实施。
- B42/B43/B51/B54 仅被 contracts 测试覆盖部分行为（back-channel sid、outbox 退避、sub lookup），标 `已通过（子集）`，不等于完整 FR 已验收。
- B39/B40/B61 的代码接入不受 SP-13 阻塞；受阻塞的是生产启用，故状态为 `待写`，阻塞写在备注列。
- 验收准则正文以 PRD 为准；本表不再复制 GWT，避免再次出现截断和列错位。

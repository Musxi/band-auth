# ADR-002：原项目能力全量接入与 Better Auth 无损升级

- 状态：Accepted（2026-11-30，用户拍板）
- 决策者：项目负责人
- 关联：PRD v2.4.0 §四/§五/§八；FR-B58/B59/B60；UPGRADING.md
- 取代：PRD v2.3.1c 中“阶段 1 不开放社交登录”“Passkey 阶段 4”“不借鉴 SAML/SCIM”“计费 Won't”等口径

## 上下文

用户明确要求：

1. 社交登录必做；
2. 原项目的功能全部接过来；
3. 邮件验证与找回密码必须闭环；
4. 原项目必须保持可无损升级状态。

平台已经决定不 fork Better Auth 核心。若为了“全量接入”而复制核心源码、使用 `patch-package` 或直接改 `node_modules`，会导致：

- 上游安全修复无法直接合并；
- schema 与官方 migration 生成器漂移；
- 插件 API 变化积累成不可控冲突；
- 租户站点在升级时出现半迁移、登录中断或数据丢失。

因此必须把“全量接入”定义为**通过官方契约接入全部能力**，而不是“复制上游实现”。

## 决策

采用四层落点：

1. **官方核心/插件层**：`packages/auth/src/index.ts` 的 `buildAuthOptions(env)` 是唯一配置入口。所有官方插件、provider、配置项在此集中注册。
2. **自有插件层**：`packages/zeph-auth-plugin` 只使用官方 `BetterAuthPlugin` 契约提供 `schema` / `endpoints` / `hooks`，承载平台治理差异。
3. **平台服务层**：outbox、回执、审计、密钥、发信、SSRF 守卫、迁移与恢复演练放平台服务，不放进认证核心。
4. **自有 UI / 防腐层**：`apps/auth-ui`、`apps/admin`、`packages/contracts`、`@zeph/sdk-*` 承载页面、租户向导、DTO 与 SDK，不让业务代码直接 import Better Auth 内部类型。

同时引入 **feature registry**：

- 每条上游能力必须登记：官方包名、插件/配置入口、平台默认、租户覆盖、用户资格、阶段、迁移策略、测试编号。
- “已接入”必须满足：依赖存在、代码注册、必要 schema 由官方生成器产出、feature flag 生效、测试与文档齐全。
- “生产启用”由平台级 ∧ 租户级 ∧ 用户级三层开关决定；代码接入不等于默认暴露。

## 备选方案与否决理由

| 备选 | 否决理由 |
|---|---|
| fork Better Auth 核心后全量改造成平台版 | 直接违反既有架构决策；升级成本不可控；安全修复滞后 |
| vendored 官方 demo 源码到仓库 | demo 是 Next.js 应用，含大量业务与 UI 假设，无法作为中央 IdP 的可升级底座 |
| 只接数据模型，后续再补 hook/endpoint | 会形成“假接入”；PRD 中已有 `cidLoginMethod` 表但无服务端强制的反面案例 |
| 所有能力注册即启用 | 社交、SAML、SCIM、Stripe、设备流各有安全/合规前置；必须默认关并按租户开放 |
| 用 `organization` 替代 `cidTenant` | 语义不同：organization 是成员/邀请体验，租户是平台治理与 OIDC 作用域，不可合并 |

## 后果

**正面**

- 可以逐项跟随上游升级；官方修复与新能力无需手工合并。
- 全量能力有统一清单与验收口径，避免“我以为接过了”。
- 社交登录、邮件闭环、2FA、passkey 等 P0 能力具备明确落地路径。
- 租户可按需启用能力，平台保持默认安全。

**成本 / 约束**

- `packages/auth` 配置面会变大，必须靠 feature registry 与 CI 检查防止失控。
- 官方 `admin` / `organization` 只能接 API 与必要 UI，不能照搬 demo 的危险操作入口。
- 微信的 `unionid` 严格拒登、账号隐式合并防护、合成邮箱抑制等必须用自有 hook 实现，且只能依赖官方公开契约。
- 每次升级必须跑完整四件套：typecheck、schema diff、行为回归、备份恢复演练；缺一项不得合并。

## 验收

- PRD v2.4.0 §五全量清单无“未评估”项。
- `FR-TEST-MATRIX.md` 包含 92 条、TC-FR-B56 ~ TC-FR-B63，且每条有 Gate/Wave/测试层级/证据路径。
- `PLAN v1.5.0` 的 Wave 覆盖与矩阵一致；B58/B59 在 Wave 0，安全/协议在 Wave 1，社交/微信在 Wave 3。
- CI 检查：feature registry 与依赖清单一致；schema/DDL 外键一致；危险端点 allowlist 生效。
- 升级演练报告证明：零 fork、迁移无漂移、升级后回滚成功。
- 社交登录、邮件验证、找回密码、2FA、passkey 均有端到端验收记录。

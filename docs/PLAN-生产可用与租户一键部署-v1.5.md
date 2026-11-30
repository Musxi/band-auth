# Zeph Auth 生产可用与租户一键接入计划 v1.5.0

> 版本：v1.5.0（2026-11-30）
> 基线：`docs/PRD-中央身份平台-v2.4.0.md`（92 条 FR）、`tests/FR-TEST-MATRIX.md`（92 条 TC）
> 取代：v1.4.3 的阶段/工期口径；v1.4.3 保留供追溯。本版不再按“阶段 1 一口气做完”组织，而是按 **Gate + Wave** 排序。
> 架构红线：不 fork Better Auth 核心；官方插件优先；自有插件只走官方契约；所有能力进 feature registry；升级门禁常驻 CI。

---

## 一、本版要解决的问题

v1.4.3 把 84 条 FR 压在“阶段 1”，v2.4.0 又扩到 92 条，直接按编号写测试会同时遇到：

1. 测试矩阵列错位、GWT 截断，无法作为追踪依据；
2. 社交、微信、手机号、passkey、2FA 同时开工，阻塞项混在一起；
3. 邮件闭环、OIDC 协议、租户管理、TLPU 联调互相等待；
4. 无损升级门禁没有成为独立交付物。

v1.5.0 的答案是：**先修追踪，再按 Gate 分批，Wave 只表达依赖顺序，不表达工期承诺。**

---

## 二、Gate 定义

| Gate | 含义 | 未通过后果 |
|---|---|---|
| **Gate-A** | 上线阻断：安全、协议、账号核心、邮件闭环、社交/微信代码接入、TLPU 登录必需 | 不得进入 staging 灰度 |
| **Gate-B** | 上线后首个迭代内完成：管理面完善、非关键页面、SDK 增强、平台运营能力 | 可灰度，但必须登记欠账与截止版本 |

说明：

- Gate 与 FR 的 `Must` 不矛盾。`Must` 是需求必要性；Gate 是**上线顺序**。
- 被 SP-13（微信/短信资质）阻塞的是**生产启用**，不是代码接入；代码接入仍按 Gate-A 完成，启用开关保持 off。
- Gate-A 的具体条目以 `tests/FR-TEST-MATRIX.md` 的 Gate 列为准；本文件只定义规则，不重复 92 行。

---

## 三、Wave 0–5

### 3.0 总览

| Wave | 主题 | FR 数 | 主要 Gate |
|---|---|---|---|
| 0 | 文档与测试基础设施、升级门禁 | 2 | A |
| 1 | 安全红线 + OIDC 协议底座 | 19 | A |
| 2 | 账号核心 + 邮件闭环 | 15 | A |
| 3 | 社交、微信、2FA、Passkey | 7 | A |
| 4 | 租户、管理面、SDK | 38 | A/B |
| 5 | TLPU 端到端联调 | 11 | A |

### Wave 0：文档与测试基础设施

**目标**：让 92 条 FR 可追踪、可执行、可回归。

**交付**

- `tests/FR-TEST-MATRIX.md` 重建完成：92 条、10 列、无截断、无列错位；Gate/主责/Wave/层级/证据/阻塞齐全。
- `tests/fr-catalog.json`（等价单一真相源，零新增依赖）+ 生成脚本：矩阵由数据生成，禁止手写维护。
- 测试栈骨架：D1 迁移夹具 + 邮件 outbox/SMS/Turnstile mock + node:test 自测。vitest + Workers pool（Miniflare）在 Wave 1 接入真实 Worker 时引入，避免此刻引入未使用的依赖。
- CI 门禁：矩阵结构校验、FR 数量校验、套件覆盖、审计编号映射校验、92 条状态汇总。
- 版本冻结：PRD v2.4.0、PLAN v1.5.0、CHECKLIST v2.4 对齐后才允许批量写用例。

**退出条件**

- 矩阵 92 条且全部 10 列可解析；无 `|` 错列、无截断。
- `tests/regression` 21 个现有用例在 CI 通过。
- B-1/B-10 → FR-B48 映射和证据路径写入矩阵。

**落地状态（2026-11-30）**：已交付。`tests/fr-catalog.json` 为唯一真相源，`scripts/generate-fr-matrix.mjs --check` 保证矩阵不可手写漂移，`scripts/check-fr-catalog.mjs` 校验数量/字段/Gate/套件覆盖/审计映射/证据路径并输出统计；`tests/support/` 提供四类 mock，`tests/infra.test.mjs` 11/11 通过；CI 增加 `FR catalog gate` 与 infra 回归步骤。落地时顺带修复三处套件覆盖遗漏：U01/U02 → admin-tenant，B38/B39 → social-login，B49 → upgrade-ci。

### Wave 1：安全红线 + 协议底座 + 升级门禁

**覆盖 FR**：B10–B18、B23、B41–B43、B46、B48、B49、B54、B55、B63（B58/B59 在 Wave 0 建立基线）

**目标**

- Discovery/JWKS/PKCE S256/ID token/UserInfo/introspection/revocation/back-channel 跑通。
- 危险端点 allowlist、用户端 client 管理禁用、开放重定向/SSRF 回归。
- B59 升级门禁常驻：零 fork 检查、schema diff、DDL 外键一致性、备份恢复演练。
- B58 feature registry 与依赖清单一致。

**退出条件**

- OpenID conformance suite 的 Basic/Config/Logout 基础套件通过，或差异有书面豁免。
- B48 子集 21/21 通过；B42/B43/B51/B54 子集证据入库。
- `offline_access` 从 `OAUTH_SCOPES` 移除；B41 的“仅 authorization_code”在 discovery/token 行为上可验证。
- 升级演练报告包含回滚成功记录。

### Wave 2：账号核心 + 邮件闭环

**覆盖 FR**：B01–B09、B37a、B51、B57、B62、U03、U04

**目标**

- 邮箱/密码注册、验证、找回密码、改密、删除冷静期与墓碑。
- 发信闭环：验证、重置、2FA OTP、邀请；模板、日志、失败 fail closed。
- 合成邮箱规则：零发信、不进 token/UserInfo、不可找回、不可关联。
- B37a/B62 账号关联与解绑防锁死，只写一套测试。

**退出条件**

- 真实邮箱与合成邮箱两条路径都有正反用例。
- 未验证邮箱不能完成需验证授权；合成邮箱请求重置时不调用发信服务。
- B09 删除冷静期、撤销、墓碑；B49 恢复后墓碑重放用例通过。

### Wave 3：社交、微信、2FA、Passkey

**覆盖 FR**：B33、B38–B40、B56、B60、B61

**目标**

- 官方 9 provider + Google One Tap + OAuth Proxy 代码接入；平台/租户/用户三层开关生效。
- 微信 provider 代码接入、unionid 严格拒登、TLPU 默认关。
- 用户名、手机号 OTP 代码接入，生产启用受资质/策略控制。
- 2FA、passkey、恢复码、管理员强制 2FA。

**退出条件**

- 每个 provider 有密钥配置说明、回调域名说明、错误映射、审计事件。
- 禁用 provider 的直接端点调用返回 403；前端隐藏不是安全边界。
- 微信缺 unionid 拒绝并告警；降级模式需 Super Admin 显式开启。
- passkey 与 2FA 的恢复路径有端到端用例。

### Wave 4：租户、管理面、SDK

**覆盖 FR**：B19–B22、B24–B32（B23 在 Wave 1）、B34–B36、B44、B45、B47、B50、B52、B53（B51 在 Wave 2）、C01–C14、U01、U02

**目标**

- 租户/站点生命周期、client 创建与 secret 轮换、四层 RBAC、审计、总览指标。
- 登录方式策略三层继承与服务端强制；静默 SSO 与多站 SSO。
- 租户一键接入向导、SDK（Next.js/Workers）、完整登录页面集。

**退出条件**

- 非技术租户管理员可在 ≤10 分钟完成向导；secret 只显示一次。
- 策略关闭时，直接调用端点 403 并记审计；“至少保留一种登录方式”校验生效。
- SDK 参考租户仅凭 SDK + 配置完成登录/登出；标准 OIDC 接入仍可用。

### Wave 5：TLPU 端到端联调

**覆盖 FR**：L01–L10、B37b

**目标**

- 双认证共存、匿名申请 72h 认领、录取不产生第二套密码、双 schema 纪律、业务邮件隔离。
- TLPU 作为第一个业务租户完成真实登录、授权、登出、封禁扩散。

**退出条件**

- TLPU 生产前验收清单全绿；本地 `Musxi/null` 与 QA `admin/QAVerify@2026` 路径均验证。
- 申请人认领、录取创号、学号/用户名登录、封禁回执端到端通过。
- 业务库无 password_hash/access_token/refresh_token。

---

## 四、测试基础设施

| 项 | 要求 |
|---|---|
| 运行器 | vitest + Workers pool（Miniflare）；纯函数可用 node:test 保留 |
| D1 | 每次测试用独立迁移夹具；禁止复用生产库 |
| 邮件 | 本地 outbox sink；生产 Resend/Cloudflare Email；合成邮箱断言零调用 |
| SMS | mock provider；限流、冷却、日量熔断可测 |
| Turnstile | dummy site key/secret；失败、超时、降级路径可测 |
| OIDC | OpenID Foundation conformance suite；至少 Basic/Config/Logout |
| 证据 | 每条 FR 在矩阵写测试路径或手工证据路径；CI 汇总 Gate-A 通过率 |

---

## 五、技术裁决（与 PRD §6.9 对齐）

1. **scrypt**：Better Auth N=16384/r=16/p=1，本机约 100–240ms；Free 10ms 必超，Paid 默认 30s 可用。上线前必须确认 Workers 计划并加 CPU 断言；不得擅自降低 N/r/p，除非安全评审通过。
2. **OIDC 原生能力**：pairwise、opaque access token、RFC7662 introspection、back-channel logout 在 1.7.29 已原生；不重写 token/introspect，只补 outbox 可靠性、回执、租户 sector。
3. **合成邮箱**：B02 已豁免；B57 必须零发信；合成邮箱不可找回、不可关联、不可进 token。
4. **refresh token**：B41/C03 禁用；`offline_access` 必须从 `OAUTH_SCOPES` 移除。
5. **B07**：`cookieCache.enabled=false` 是硬约束，加回归测试防止性能优化回退。
6. **C04**：15 分钟是本站会话，不是 IdP 会话；TLPU 长表单用本地草稿 + 交互续期。

---

## 六、不做什么

- 不按 92 个 FR 建 92 个测试文件；按 `tests/FR-TEST-MATRIX.md` §二 的 8 个套件组织。
- 不在 Wave 3 之前接社交/微信/手机号；它们依赖 Wave 1 的协议与 Wave 2 的账号模型。
- 不在 Wave 4 之前做租户管理面；它依赖 Wave 1 的 allowlist 与 Wave 2 的账号状态。
- 不把 Gate-B 欠账带入生产：Gate-B 可以灰度，但必须有版本号与关闭开关。
- 不为“全量接入”复制 Better Auth 源码；官方没有的能力进升级队列，不 fork。

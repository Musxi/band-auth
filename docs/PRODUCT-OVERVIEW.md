# Band Auth 项目概览

> 面向第一次打开本仓库的读者。本文回答三件事：**这个项目做什么、边界在哪、目前做到哪一步**。细节以文末「文档地图」中的基线文档为准。
> 最后更新：2026-12-03

---

## 1. 一句话定位

**Band Auth 是部署在 Cloudflare 上的多租户中央身份平台（Central Identity Platform）**，采用「租户 → 用户池 → 应用」三层隔离架构（详见 [ADR-004](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/docs/adr/ADR-004-user-pools.md)），以 OIDC 授权服务器的形式为多个机构或网站提供独立可控的登录与认证服务。

核心边界一句话：**平台回答「你是谁」，租户回答「你能做什么」。**

| 项 | 内容 |
|---|---|
| 工作区命名空间 | `@idp/*`（根包 `idp-platform`，完全品牌中立） |
| 部署配置 | 由环境变量（`DEPLOY_WORKER_NAME` / `DEPLOY_D1_DATABASE_ID` / `DEPLOY_CUSTOM_DOMAIN` / `APP_NAME`）注入，仓库零实例硬编码 |
| 认证入口模式 | 支持自定义域名（如 `https://auth.example.com`）与平台兜底路径（如 `https://auth.api.band/t/{租户}/` 或 `/t/{租户}/{池}/`） |
| 技术栈 | Cloudflare Workers + D1，Better Auth 1.7.29（跟随上游，不 fork 核心） |
| 业务租户关系 | 任何接入网站均为**租户应用**，不是平台本体 |

### 官网与域名职责

- **Band 家族官网入口**：`https://api.band/auth/`（产品介绍与接入说明统一由 Band 主站承担）。
- **`https://auth.api.band`**：仅作为认证服务入口，不承担营销站点职责；`/` 保持重定向到 `/login`，保留登录、账户、管理台与 API/OIDC 路径。
- **租户白标域**（如 `auth.<tenant>`）与平台兜底路径 `/t/{tenant}[/{pool}]` 不变；OIDC issuer 固定为 `https://auth.api.band`。

---

## 2. 要解决的问题

在没有中央身份平台时，多个业务站点各自维护一套账号体系，面临改密与安全审计分散、口令哈希散落各库、新站点重复开发 OIDC/2FA/社交登录等难题；而若简单将所有租户合并到单一大用户池，又会导致不同机构之间的邮箱、口令、会话和封禁状态相互耦合。

本项目通过**用户池隔离 + 标准 OIDC**兼顾两者的平衡：

- **租户 → 用户池 → 应用三层隔离**：不同租户与不同业务线可使用完全独立的用户池（同邮箱跨池互不冲突、密码与会话彻底隔离），同一机构下的多个关联应用又可挂载到同一用户池共享账号与同池 SSO；
- **唯一入口绑定唯一用户池**：每个自定义认证域名（`custom_domain`）或平台兜底路径（`https://auth.api.band/t/{租户}/`、`https://auth.api.band/t/{租户}/{池}/`）唯一确定 `PoolContext`，平台主域名不再面向路人开放无归属注册；
- **标准 OIDC 接入**：业务站点不再自己保存口令或签发身份令牌，只需登记应用、回调地址与 CORS 白名单；
- **安全事件闭环**：封禁、删除、会话撤销等安全事件由平台通过 back-channel 扩散到同池受影响应用。

平台**不接管**租户的业务权限、业务流程与业务数据。

---

## 3. 角色与职责边界

| 角色 | 负责 | 不负责 |
|---|---|---|
| **平台（Band Auth）** | 平台治理与运维入口（`/admin`、`/platform/*`）；用户池隔离引擎与适配器层 `poolId` 注入；所有登录方式的注册与策略；OIDC 授权服务器（discovery / JWKS / code + PKCE / ID token / UserInfo / introspection / revocation / end-session / back-channel logout）；租户/用户池/域名治理、审计、事件回执、墓碑；邮件验证/找回密码/OTP 闭环；升级门禁 | 入学申请、业务审批、订单、课程、成绩等业务；租户自己的角色与授权体系；业务 profile |
| **租户（机构）** | 租户下的用户池规划（单池多站共享账号或按站点分池）、自定义认证域名（或使用平台兜底路径 `/t/{租户}/`）、管理员资格、本站 RBAC 与业务数据 | 身份真实性判定；口令存储；跨池或跨根域名统一登录 |
| **应用（Site / App）** | 归属于租户下某一个用户池，对应一个 OIDC client；登记回调地址、CORS 允许来源、UI 托管模式（`hosted` / `embedded` / `custom`）与应用级策略覆盖（如 `subScope`、静默 SSO） | 独立于用户池之外的用户库；直接修改所属用户池 |
| **最终用户** | 在所属用户池内选择登录方式、绑定/解绑标识符、完成验证与 2FA | 跨用户池共享会话或绕过验证获得授权 |

---

## 4. 能力地图

以下是本项目接入的能力面，按领域分组。完整的逐项追踪清单与接入方式见 `tests/FR-TEST-MATRIX.md` 与 `docs/SOCIAL-PROVIDERS.md`。

### 4.1 身份内核与登录方式

- 邮箱密码、邮箱验证、找回密码（**发信闭环必需**，不能只配置开关）
- 社交登录：官方 9 个 provider（Facebook / GitHub / Google / Discord / Microsoft / Twitch / Twitter / PayPal / Vercel）+ Google One Tap + OAuth Proxy
- 微信扫码：自有 provider，**代码级接入必做**；缺 `unionid` 严格拒登；默认关闭、按租户/池开启
- 用户名登录、手机号 OTP、Passkey（自定义域名模式下可用，路径兜底模式下基于安全边界关闭）、Email OTP / Magic link
- 2FA/TOTP（管理员强制 + 恢复码）、账号关联与解绑防锁死、多会话与账号选择页

### 4.2 OIDC / 授权服务器

- 按用户池与入口动态解析 `issuer`（自定义域名根路径或 `/t/{租户}[/{池}]` 前缀）
- 标准 discovery、JWKS 与密钥轮换、authorization code + PKCE S256、ID token、UserInfo
- introspection（RFC 7662）、revocation、RP-initiated logout、back-channel logout（含 outbox 重试与回执）
- pairwise `sub`：对 RP 可见的 `sub` 由 `pairwiseSecret` 派生，`user_id` 永不作为 claim 释放
- `subScope`：`pool`（同池多应用 `sub` 一致，兼容 `tenant`）或 `app`（每应用独立，兼容 `site`）
- 动态客户端注册默认关闭；设备授权、bearer、OpenAPI 等按阶段受控接入

### 4.3 租户治理与平台自有能力

以下为官方没有、自研承接的部分：

- 租户 / 用户池 / 应用 / 自定义域名管理：`cidTenant`、`cidUserPool`、`cidTenantDomain`、`cidTenantSite`、`cidPlatformSettings`
- 路由解析与隔离：`tenant-resolver` 按 Host 与路径严格解析唯一 `PoolContext`，未知主机返回 404，拒绝信任任何请求头或参数传递的租户标识
- 登录方式策略三层开关（平台 ∧ 租户/池 ∧ 应用）；服务端强制，前端隐藏不是安全边界
- 盲匹配与认领：同邮箱不同 provider 不隐式合并，只回命中与 `sub`，不回 PII
- 合成邮箱规则：保留域 `@no-reply.idp.internal`，不进 token/UserInfo、不可找回、不可作关联键、**零发信**
- 多标识符墓碑与冷静期：身份删除可撤销，墓碑保留 365 天，备份恢复后必须重放
- 事件 outbox、投递重试与租户回执；统一审计
- 邮件模板与发信服务、SSRF 出站守卫、SDK（`sdks/oidc-client`）

### 4.4 存量业务租户身份能力迁移

对已有存量业务系统的接入租户，其原有的匿名申请、创号、用户名登录、临时密码强制改密、封禁等身份能力按平台接口迁移；表单、业务审批、业务实体数据等仍留在租户自己的数据库，不在平台重建。

---

## 5. 需求如何追踪

需求共 **92 条 FR**，编号体系：

| 前缀 | 含义 | 数量 |
|---|---|---|
| `FR-B01` ~ `FR-B63`（`B37` 拆为 a/b） | 平台基础能力（账号、OIDC、租户、管理、安全、全量接入等） | 64 |
| `FR-C01` ~ `FR-C14` | 租户/站点如何接入 | 14 |
| `FR-L01` ~ `FR-L10` | 参考租户端到端联调 | 10 |
| `FR-U01` ~ `FR-U04` | 登录页面集与邮件 | 4 |

追踪规则：

- **Gate-A**：上线阻断，未通过不得灰度；**Gate-B**：可灰度，但必须登记欠账与截止版本。当前 Gate-A 76 条、Gate-B 16 条。
- **Wave 0–5** 只表达依赖顺序，不表达工期承诺。
- 矩阵在 `tests/FR-TEST-MATRIX.md`，由 `tests/fr-catalog.json` 生成；禁止手写矩阵，CI 校验两者一致。

---

## 6. 架构底线

1. **不 fork Better Auth 核心**：不 vendored 源码、不用 `patch-package`、不改 `node_modules`。差异只通过官方插件契约、自有插件、适配器包装、平台服务与防腐适配层承接，保证跟随上游无损升级。
2. **四层落点**：官方核心/插件层（`packages/auth/src/index.ts` 唯一配置入口）、自有插件层（`packages/governance`）、平台服务层（events / 发信 / 密钥 / 守卫）、自有 UI 与 SDK 层。
3. **Model Scope 全覆盖门禁**：`packages/auth/src/pool-scope.ts` 登记全部模型隔离策略（`pool` / `global` / `key_prefixed`），由 `scripts/check-architecture.mjs` 强制校验 100% 覆盖数据库表清单。
4. **三层开关**：平台级 ∧ 租户/池级 ∧ 应用级决定生产启用；代码接入不等于默认暴露，平台主域名默认不向路人开放自由注册。
5. **独立用户池 + pairwise `sub`**：内部 `user_id` 与外部 `sub` 分离；按入口绑定唯一 `poolId` 并通过适配器层自动注入过滤，**暂不做跨根域名统一登录**。
6. **安全硬约束**：D1 为会话唯一真相源（`cookieCache` 关闭）；危险端点 allowlist；出站 https-only + DNS 解析校验；开放重定向与 SSRF 回归常驻。

---

## 7. 术语速查

| 术语 | 含义 |
|---|---|
| 租户（Tenant） | 一个接入机构（如学校、企业或项目群）；可包含多个用户池与自定义域名 |
| 用户池（User Pool） | 账号、密码、会话与 OIDC Client 的独立隔离边界；同池内支持共享账号与 SSO，跨池彻底隔离 |
| 应用（Site / App） | 租户下挂载到特定用户池的一个网站/客户端，对应一个 OIDC client |
| 自定义域名模式 | 租户将自有域名（如 `auth.example.com`）CNAME 至平台并绑定到某个用户池，支持完整 OIDC 与 Passkey |
| 兜底路径模式 | 未绑定自定义域名时通过 `https://auth.api.band/t/{租户}/`（或 `/t/{租户}/{池}/`）接入，Cookie 严格按路径隔离且关闭 Passkey |
| `sub` | OIDC 对外主体标识；pairwise 派生，不可反推 `user_id` |
| `subScope` | `pool`（兼容 `tenant`）：同池多应用共用 `sub`；`app`（兼容 `site`）：每应用独立 |
| 合成邮箱 | 占位邮箱保留域，用于无邮箱的社交/手机账号；零发信、不可找回 |
| 墓碑（Tombstone） | 已删除身份的 HMAC 记录，防止重新注册复活，保留 365 天 |
| 盲匹配 | 命中标识符时只告知命中与 `sub`，不泄露邮箱等 PII |
| 静默 SSO | 已登录用户在同用户池应用间免交互登录；可按应用关闭（不做跨根域统一登录） |
| back-channel logout | 平台主动通知受影响应用撤销会话，带重试与回执 |
| outbox | 事件先落库再投递，保证安全事件不丢 |

---

## 8. 文档地图

| 文档 | 看什么 |
|---|---|
| 本文 `docs/PRODUCT-OVERVIEW.md` | 快速了解项目定位、边界与三层隔离架构 |
| `docs/TENANT-INTEGRATION-v1.md` | 租户接入规范：兜底地址与自定义域名、端点、PKCE、回调校验、back-channel、错误码与自检清单 |
| `docs/DEPLOY-cloudflare.md` | Cloudflare Workers（Free 优先 / Paid 可切换）+ D1 + Static Assets 部署与运维手册 |
| `docs/SOCIAL-PROVIDERS.md` | 9 大官方社交 Provider 与微信开放平台接入配置指南 |
| `tests/FR-TEST-MATRIX.md` | 92 条需求的可追踪矩阵（由 `tests/fr-catalog.json` 生成） |
| `tests/PLATFORM-TEST-CASES.md` | 平台化自动化测试用例清单 |
| `docs/adr/ADR-001-global-user-pool.md` | 历史决策（已被 ADR-004 取代） |
| `docs/adr/ADR-002-lossless-upgrade-capability-integration.md` | 为什么全量接入与无损升级可以同时成立 |
| `docs/adr/ADR-003-organization-tenant-boundary.md` | `organization` 与平台多租户 `cidTenant` 正交隔离边界 |
| `docs/adr/ADR-004-user-pools.md` | 租户 → 用户池 → 应用三层隔离架构与适配器隔离原则 |
| `docs/SECURITY-威胁模型-v1.md` | STRIDE 威胁、已复现问题与安全门禁 |
| `docs/REPORT-OIDC-Conformance.md` | OpenID Connect 协议一致性自动化报告 |
| `docs/REPORT-Upgrade-Drill.md` | Better Auth 零 Fork 升级演练报告 |
| `docs/REPORT-Backup-Rollback-Drill.md` | D1 备份恢复、墓碑重放与带外回滚演练报告 |
| `UPGRADING.md` | Better Auth 升级四件套与回滚流程 |

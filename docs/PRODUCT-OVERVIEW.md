# Zeph Auth 项目概览

> 面向第一次打开本仓库的读者。本文回答三件事：**这个项目做什么、边界在哪、目前做到哪一步**。细节以文末「文档地图」中的基线文档为准。
> 最后更新：2026-11-30

---

## 1. 一句话定位

**Zeph Auth 是部署在 Cloudflare 上的多租户中央身份平台（Central Identity Platform）**，以 OIDC 授权服务器的形式，为同一机构的多个网站提供统一登录。

核心边界一句话：**平台回答「你是谁」，租户回答「你能做什么」。**

| 项 | 内容 |
|---|---|
| 内部名 / 仓库 | `zeph-auth` / `Musxi/zeph-auth` |
| 本地目录 | `auth-api-band/`（`auth.api.band` 是预期部署域名，不作目录名；macOS 会把 `.band` 目录识别为库乐队项目） |
| Issuer | `https://auth.api.band` |
| 技术栈 | Cloudflare Workers + D1，Better Auth 1.7.29（跟随上游，不 fork 核心） |
| 第一个业务租户 | TLPU（院校网站）。**TLPU 是租户，不是平台本体** |

---

## 2. 要解决的问题

在没有中央身份平台时，同一所学校/机构下的多个网站往往各自维护一套账号：同一个自然人重复注册、改密要改多处、封禁只在一个站点生效、业务数据库里存了口令哈希、新站点接入要重写整套登录。

本项目把这些职责收拢到平台：

- 一个自然人跨租户、跨站点只有**一个平台身份**（全局用户池），改密、封禁、注销只在一处发生；
- 租户站点通过标准 OIDC 接入，不再自己保存口令或 token；
- 安全事件（封禁、删除、会话撤销等）由平台通过 back-channel 扩散到所有站点；
- 新增站点只需登记 client、回调地址与策略，不重写登录逻辑。

平台**不接管**租户的业务权限、业务流程与业务数据。

---

## 3. 角色与职责边界

| 角色 | 负责 | 不负责 |
|---|---|---|
| **平台（Zeph Auth）** | 全局用户池与身份主键 `user_id`；所有登录方式的注册与策略；OIDC 授权服务器（discovery / JWKS / code + PKCE / ID token / UserInfo / introspection / revocation / end-session / back-channel logout）；租户与站点治理、审计、事件回执、墓碑；邮件验证/找回密码/OTP 闭环；升级门禁 | 入学申请、录取、课程、成绩等业务；租户自己的角色与授权体系；业务 profile |
| **租户（机构）** | 在平台登记的 `client_id`、回调地址、域名、登录方式配置、管理员资格；本站 RBAC、业务流程与业务数据；本站用户页 | 身份真实性判定；口令存储；跨站身份合并策略 |
| **站点** | 机构下的一个网站，关联一个 `oauthClient`；可覆盖租户级策略（如 `subScope`、静默 SSO） | 独立的用户池 |
| **最终用户** | 选择登录方式、绑定/解绑标识符、完成验证与 2FA | 绕过验证直接获得授权 |

---

## 4. 能力地图

以下是本项目要接全的能力面，按领域分组。完整的逐项清单与接入方式见 PRD v2.4.0 §五。

### 4.1 身份内核与登录方式

- 邮箱密码、邮箱验证、找回密码（**发信闭环必需**，不能只配置开关）
- 社交登录：官方 9 个 provider（Facebook / GitHub / Google / Discord / Microsoft / Twitch / Twitter / PayPal / Vercel）+ Google One Tap + OAuth Proxy
- 微信扫码：自有 provider，**代码级接入必做**；缺 `unionid` 严格拒登；TLPU 默认关
- 用户名登录、手机号 OTP、Passkey、Email OTP / Magic link
- 2FA/TOTP（管理员强制 + 恢复码）、账号关联与解绑防锁死、多会话与账号选择页

### 4.2 OIDC / 授权服务器

- 标准 discovery、JWKS 与密钥轮换、authorization code + PKCE S256、ID token、UserInfo
- introspection（RFC 7662）、revocation、RP-initiated logout、back-channel logout（含 outbox 重试与回执）
- pairwise `sub`：对 RP 可见的 `sub` 由 `pairwiseSecret` 派生，`user_id` 永不作为 claim 释放
- `subScope`：`tenant` 时同租户多站 `sub` 一致，`site` 时每 client 独立
- 动态客户端注册接线但默认关；设备授权、bearer、OpenAPI 等按阶段接入

### 4.3 租户治理与平台自有能力

以下为官方没有、必须自研的部分：

- 租户/站点注册与一键接入向导；`cidTenant` / `cidTenantSite` 及成员关系
- 登录方式策略三层开关（平台 ∧ 租户 ∧ 用户）；服务端强制，前端隐藏不是安全边界
- 盲匹配与认领：同邮箱不同 provider 不隐式合并，只回命中与 `sub`，不回 PII
- 合成邮箱规则：保留域 `@no-reply.zeph-auth.internal`，不进 token/UserInfo、不可找回、不可作关联键、**零发信**
- 多标识符墓碑与冷静期：身份删除可撤销，墓碑保留 365 天，备份恢复后必须重放
- 事件 outbox、投递重试与租户回执；统一审计
- 邮件模板与发信服务、SSRF 出站守卫、SDK（Next.js / Workers）

### 4.4 TLPU 存量身份能力迁移

TLPU 是第一个业务租户。其原有的匿名申请、录取创号、学号/用户名登录、临时密码强制改密、封禁等能力，按平台接口迁移；申请表单、录取、课程等业务仍留在 TLPU 自己的库，不在平台重建。

---

## 5. 需求如何追踪

需求共 **92 条 FR**，编号体系：

| 前缀 | 含义 | 数量 |
|---|---|---|
| `FR-B01` ~ `FR-B63`（`B37` 拆为 a/b） | 平台基础能力（账号、OIDC、租户、管理、安全、全量接入等） | 64 |
| `FR-C01` ~ `FR-C14` | 租户/站点如何接入 | 14 |
| `FR-L01` ~ `FR-L10` | TLPU 端到端联调 | 10 |
| `FR-U01` ~ `FR-U04` | 登录页面集与邮件 | 4 |

追踪规则：

- **Gate-A**：上线阻断，未通过不得灰度；**Gate-B**：可灰度，但必须登记欠账与截止版本。当前 Gate-A 76 条、Gate-B 16 条。
- **Wave 0–5** 只表达依赖顺序，不表达工期承诺。Wave 1 安全与协议底座，Wave 2 账号与邮件闭环，Wave 3 社交/微信/2FA/Passkey，Wave 4 租户/管理/SDK，Wave 5 TLPU 联调。
- 矩阵在 `tests/FR-TEST-MATRIX.md`，由 `tests/fr-catalog.json` 生成；禁止手写矩阵，CI 校验两者一致。
- 验收准则正文（Given/When/Then）在 PRD 中，矩阵只做追踪，不复制正文。

---

## 6. 架构底线

1. **不 fork Better Auth 核心**：不 vendored 源码、不用 `patch-package`、不改 `node_modules`。差异只通过官方插件契约、自有插件、平台服务、自有 UI 与防腐适配层承接，保证跟随上游无损升级。
2. **四层落点**：官方核心/插件层（`packages/auth/src/index.ts` 唯一配置入口）、自有插件层（`packages/zeph-auth-plugin`）、平台服务层（events / 发信 / 密钥 / 守卫）、自有 UI 与 SDK 层。
3. **Feature Registry**：上游能力逐项登记；「已接入」必须有依赖、代码、schema、开关、测试、文档与审计，禁止只建表的「假接入」。
4. **三层开关**：平台级 ∧ 租户级 ∧ 用户级决定生产启用；代码接入不等于默认暴露，危险能力默认关。
5. **全局用户池 + pairwise `sub`**：内部 `user_id` 与外部 `sub` 分离；`subScope=tenant` 为默认。
6. **安全硬约束**：D1 为会话唯一真相源（`cookieCache` 关闭）；危险端点 allowlist；出站 https-only + DNS 解析校验；开放重定向与 SSRF 回归常驻。

---

## 7. 术语速查

| 术语 | 含义 |
|---|---|
| 租户（Tenant） | 一个机构，如 TLPU；机构下可有多个站点 |
| 站点（Site） | 机构下的一个网站，对应一个 OIDC client |
| `sub` | OIDC 对外主体标识；pairwise 派生，不可反推 `user_id` |
| `subScope` | `tenant`：同租户多站共用 `sub`；`site`：每 client 独立 |
| 全局用户池 | 平台唯一的 `user` 表，跨租户同邮箱不复制身份 |
| membership | 用户与租户的归属关系；`cidSiteGrant` 只是只读投影，不放角色 |
| 合成邮箱 | 占位邮箱保留域，用于无邮箱的社交/手机账号；零发信、不可找回 |
| 墓碑（Tombstone） | 已删除身份的 HMAC 记录，防止重新注册复活，保留 365 天 |
| 盲匹配 | 命中标识符时只告知命中与 `sub`，不泄露邮箱等 PII |
| 静默 SSO | 已登录用户在同租户站点间免交互登录；可按站点关闭 |
| back-channel logout | 平台主动通知所有站点撤销会话，带重试与回执 |
| outbox | 事件先落库再投递，保证安全事件不丢 |

---

## 8. 目前做到哪一步

- **已完成**：Phase 0 工程基线（唯一 `createAuth` 入口、机构层 schema 与外键、迁移门禁、URL 守卫、CI 真构建）；Wave 0 测试基础设施（FR 单一真相源与矩阵生成/校验、D1 夹具、邮件/SMS/Turnstile mock、11 条基础设施自测）。CI 主 job 通过。
- **待实施**：Wave 1 起的认证能力落地——协议底座、`offline_access` 移除、邮件发信钩子、社交/微信/2FA/Passkey、租户管理与 SDK、TLPU 联调。
- **已知待修**（写代码前必须处理）：`packages/auth/src/index.ts` 的 `OAUTH_SCOPES` 仍含 `offline_access`，与禁用 refresh token 的需求冲突；邮箱验证/找回密码的发信钩子尚未接线。

> 简言之：**需求、架构、追踪与工程门禁已就位；认证核心的业务实现尚未开始。**

---

## 9. 文档地图

| 文档 | 看什么 |
|---|---|
| 本文 `docs/PRODUCT-OVERVIEW.md` | 快速了解项目定位、边界与现状 |
| `docs/PRD-中央身份平台-v2.4.0.md` | **需求基线**：92 条 FR 的正文、范围、架构约束、验收口径 |
| `docs/PLAN-生产可用与租户一键部署-v1.5.md` | **施工计划**：Gate-A/B、Wave 0–5、进入条件 |
| `tests/FR-TEST-MATRIX.md` | 92 条需求的可追踪矩阵（由 `tests/fr-catalog.json` 生成） |
| `docs/adr/ADR-001-global-user-pool.md` | 为什么采用全局用户池 + 租户成员关系 |
| `docs/adr/ADR-002-lossless-upgrade-capability-integration.md` | 为什么全量接入与无损升级可以同时成立 |
| `docs/SECURITY-威胁模型-v1.md` | STRIDE 威胁、已复现问题与门禁 |
| `docs/CHECKLIST-生产验收-v1.md` | 上线前逐项验收清单 |
| `UPGRADING.md` | Better Auth 升级四件套与回滚流程 |

历史版本的 PRD/PLAN 保留供追溯；**凡与 v2.4.0 / v1.5.0 冲突，一律以新基线为准**。

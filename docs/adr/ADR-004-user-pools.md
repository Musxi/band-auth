# ADR-004：租户 → 用户池 → 应用三层隔离架构

- 状态：Accepted（2026-12-03）
- 决策者：项目负责人
- 取代：[ADR-001](./ADR-001-global-user-pool.md)（全局用户池 + 租户成员关系）
- 关联：[ADR-003](./ADR-003-organization-tenant-boundary.md)、`packages/contracts/src/pool-context.ts`、`packages/auth/src/pool-scope.ts`、`apps/idp/src/tenant-resolver.ts`

## 上下文

平台上线多租户接入后，ADR-001 的「全平台单一全局用户池」假设在业务与安全上暴露出以下冲突：

1. **账号与安全边界耦合**：不同租户（乃至同一租户下的不同独立产品）如果共享同一张无池隔离的 `user` 表，会导致同一自然人邮箱在不同站点间共享密码、登录态、封禁状态、社交绑定与 2FA 配置，产生意料之外的跨站点账号关联。
2. **认证入口语义不明确**：早期通过请求头或参数传递租户标识，存在客户端伪造或遗漏风险；不同租户的认证门户需要拥有独立的域名（或独立的路径前缀）与独立的 Cookie 边界。
3. **平台主域暴露**：平台主域名若直接开放面向路人的注册页面，会把运营控制台所在域与终端用户身份库混在一起。

同时，同一机构旗下也可能存在多个关联应用（例如同一品牌的 Web 端、社区端与管理端），它们希望共享同一批账号与会话。因此，在「租户」与「应用」之间需要显式引入**用户池（User Pool）**这一核心隔离层。

## 决策

将平台账号隔离模型升级为 **「租户 → 用户池 → 应用」三层隔离架构**，并确立「唯一入口 → 唯一用户池」与「零 Fork 适配器层强制隔离」两项核心原则。

### 1. 三层模型职责定义

| 层级 | 实体 | 职责与边界 |
|---|---|---|
| **租户（Tenant）** | `cidTenant` | 机构/组织治理单元，负责管理其下的用户池、自定义域名、管理员授权与合规审计；默认拥有一个主池 `main`。 |
| **用户池（User Pool）** | `cidUserPool` | **身份、凭证与会话的最小隔离单元**。每个用户池拥有独立的 `user`、`session`、`account`、`verification`、`passkey`、`twoFactor`、`jwks`、`oauthClient` 等身份记录；同一邮箱/用户名/手机号可同时存在于不同用户池且互不冲突（复合唯一索引 `(poolId, email)` 等）。 |
| **应用（App / Site）** | `cidTenantSite` | 绑定到唯一用户池（`poolId`）的 OIDC Client。记录回调地址、`loginUiMode`（`hosted` / `embedded` / `custom`）、`allowedCorsOriginsJson` 等配置。已有用户授权或登录记录的应用禁止跨池迁移。 |

`subScope` 同步演进为 `"pool" | "app"`（兼容历史 `"tenant" | "site"` 口径）：
- `pool`：同一用户池内的多个应用共享一致的 pairwise `sub`；
- `app`：同一用户池内的每个应用各自派生独立的 pairwise `sub`。

### 2. 唯一入口与路由解析（Host + Path → `PoolContext`）

Worker 入口不再信任任何请求头（如 `x-idp-tenant`）、query 或 body 中的租户参数，而是由服务端基于请求的 `Host` 与 `pathname` 唯一确定 `PoolContext`：

1. **自定义域名模式（`mode: "custom_domain"`）**：
   - 请求 `Host` 命中 `cidTenantDomain` 中已激活（`status = "active"`）的域名记录；
   - 映射至唯一的 `(tenantId, poolId)`，`basePath = "/"`，`issuer = https://<hostname>`；
   - 会话 Cookie 作用域限定在该自定义域名下，支持完整 Passkey（`rpID = hostname`）。
2. **平台兜底路径模式（`mode: "path_fallback"`）**：
   - 当租户尚未绑定自定义域名时，可通过平台主域名下的租户/池前缀接入：
     - 租户默认主池：`https://<platform-host>/t/{tenantSlug}/...`（对应 `poolSlug = "main"`）；
     - 租户命名池：`https://<platform-host>/t/{tenantSlug}/{poolSlug}/...`；
   - `basePath` 为对应前缀，`issuer = https://<platform-host>/t/{tenantSlug}[/{poolSlug}]`；
   - Cookie 使用按池隔离的 `cookiePrefix` 与严格限定的 `Path = basePath`；
   - 因共享平台主机名，兜底模式**强制关闭 Passkey**（`passkeyEnabled = false`），避免跨租户共享 `rpID`。
3. **平台模式（`mode: "platform"`）**：
   - 平台主域名上的 `/admin`、`/platform/*` 等管理路径归属内置 `platform` 池（`PLATFORM_POOL_ID = "platform"`）；
   - **平台主域名不再面向路人开放注册**：平台池默认 `signupEnabled = false`，且全局平台设置 `cidPlatformSettings.tenantSelfSignup` 默认 `false`；管理员需经由带外引导或受控邀请创建。
4. **未知主机名拦截**：
   - 既非平台主机名又未在 `cidTenantDomain` 中激活的请求，入口直接返回 `404`。

### 3. 暂不做跨根域名统一登录

不同租户或不同池绑定的自定义域名往往属于各自独立的注册根域（如 `auth.brand-a.example` 与 `auth.brand-b.example`）。受限于现代浏览器第三方 Cookie 限制及安全隔离边界，**本架构明确暂不实现跨根域名的统一静默登录**。同池共享会话仅在共用同一认证域名（或同一兜底前缀）的多个应用之间生效。

### 4. Better Auth 零 Fork 适配器层隔离

延续 [ADR-002](./ADR-002-lossless-upgrade-capability-integration.md) 零 Fork 原则：

- 在 `packages/auth/src/pool-scope.ts` 显式登记 `MODEL_SCOPE`，将 Better Auth 核心表、官方插件表与平台治理表全部划分为 `"pool"`、`"global"` 或 `"key_prefixed"`（如 `rateLimit` 按 `${poolId}:` 前缀隔离）；
- 架构门禁 `scripts/check-architecture.mjs` 自动解析数据库全量表清单并校验 `MODEL_SCOPE` 100% 覆盖，任何未登记表均阻断合并；
- `poolScopePlugin()` 为所有 `"pool"` 模型扩展 `poolId` 字段与复合索引；
- `createScopedDatabaseFactory(db, poolId)` 通过官方 `database` 工厂契约与 `getAdapter` 包装 `DBAdapter`（含全部 8 项 CRUD 及 `consumeOne`、`incrementOne`、`transaction`），并强制开启 `advanced.database.joins: true`，在适配器层自动写入并注入 `poolId = ?` 过滤条件。

## 备选方案与否决理由

| 备选方案 | 否决理由 |
|---|---|
| 继续使用全平台单用户池（ADR-001） | 无法阻止同一自然人在不同品牌/站点之间密码、会话、封禁与身份状态的隐式串通 |
| 为每个用户池单独建一个 D1 数据库 | Cloudflare D1 实例管理、批量迁移与平台级统一调度运维复杂度过高；单库 `poolId` 逻辑隔离可兼顾隔离性与运维效率 |
| 通过请求头 `x-idp-tenant` 区分租户 | 不可信客户端可篡改请求头，且无法与 OIDC `issuer`、Cookie `Path`、Passkey `rpID` 天然绑定 |
| 跨根域名重定向静默同步登录态 | 链式跳转链路脆弱，增加开放重定向与 CSRF/令牌泄露攻击面，且与多用户池隔离定位相悖 |

## 后果

**正面**

- 租户之间、同租户不同用户池之间的账号、密码、会话、社交关联、2FA、JWKS 与 OIDC Client 实现彻底隔离；
- 既支持租户通过兜底路径零 DNS 成本快速接入，也支持平滑绑定独立自定义认证域名；
- 适配器层自动处理 `poolId`，最大程度降低业务层与上游 Better Auth 插件漏传过滤条件的风险。

**成本 / 约束**

- 升级 Better Auth 引入新插件或新表时，必须在 `MODEL_SCOPE` 完成分类登记并更新基线迁移，否则架构门禁直接失败；
- 所有绕过 Better Auth adapter 的直连 D1 查询（如定时任务 `cron.ts`、社交配置读取、后台审计统计）必须显式携带 `poolId` / `tenantId` 过滤条件；
- 应用创建后一旦产生用户授权或用户记录，禁止更改其所属 `poolId`。

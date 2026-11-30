# 中央身份平台（Campus ID）基础服务 PRD v2.1

## 一、文档信息

| 项 | 内容 |
|---|---|
| 文档版本 | v2.1（在第 2 轮审查修复基础上，收口 CF Access 与多登录标识符两项决策） |
| 作者 | 司南（资深产品经理 Agent） |
| 创建日期 | 2026-11-28 |
| 项目名称 | Campus ID（暂定名，可随时改名，不阻塞开发；目录 `campus-id/`） |
| 项目定位 | **先做基础服务**：一个租户无关的统一身份基座；各接入网站（租户）在自己的业务层实现业务需求，TLPU 是第一个租户 |
| 变更记录 | v1.0：确立邮箱登录 + OIDC 公共标准 + 完善后台；v1.1：拆分平台/客户端职责；v1.2：修复审核 7 个 P0，多站点通用化；v1.3：第 1 轮评审收口；v2.0：按用户要求重构为基础服务与租户业务两层，基础服务先行独立交付；修复第 2 轮审查 4 个 P0 + 10 个 P1；TLPU 需求单独成章；**v2.1：CF Access 从本期必备降为未来可选、2FA 提前到阶段 1；新增多登录标识符（用户名/手机号/微信/邮箱）与三层 ID 模型** |
| 评审记录 | 第 1 轮（v1.3）：7 个 P0 修复确认；第 2 轮（v2.0 前）：4 个 P0 / 10 个 P1 / 10 个 P2 全部处理；第 3 轮（v2.1 前）：CF Access 兼容性调查与多登录标识符模型，决策见 §15.5 |

> 外部能力描述来自 Better Auth 官方文档、Cloudflare D1 官方文档、GitHub 参考实现（查证时间 2026-11-28）。项目内部事实来自 `taylor-polytechnic-university` 仓库代码。

## 二、背景与目标

### 2.1 背景

1. TLPU 现有「个人申请入学」为匿名提交（`POST /api/applications`，Turnstile 保护），申请人邮箱存于 `applications.data.c1` 的 JSON blob，无身份记录、无法查询状态。
2. 学生账号由 `enrollStudent()` 在录取时创建：用户名 = 学号、临时密码 + `must_change_password=1`，身份行存 `admin_users`（与管理员混表）。
3. 站内认证为自制 PBKDF2-SHA512（1,000 次）+ 不透明 token；多站点规划下每站自建登录是重复成本，也无法集中封禁。
4. **关键决策（用户 2026-11-28）**：本平台是多租户、多网站的基础设施，必须把「基础服务」与「租户业务」分开。**先把基础服务解决掉**，TLPU 作为第一个租户，其业务需求放在业务层单独定义。

### 2.2 要解决的问题（基础服务视角）

| 问题 | 现状 | 基础服务目标 |
|---|---|---|
| 身份体系重复 | 每站一套用户名密码 | 一处注册、N 站登录（OIDC） |
| 密码算法偏弱 | PBKDF2 1,000 次 | scrypt + 显式密码策略 |
| 无法集中管控 | 封禁需逐站操作 | 封禁 → 撤销 IdP 会话 → back-channel 下发，有可测时延 |
| 站点接入要改平台代码 | — | 租户全配置化，**接入新站平台代码零改动** |
| 身份与业务耦合 | `admin_users` 混装管理员/学生 | 基础服务只存通用身份与授权 claims，业务字段留租户 |
| 登录方式单一 | 学号/用户名密码 | 邮箱、用户名、手机号、微信等社交账号统一收口到平台；**对外只签 `sub`** |

> **本期边界**：基础服务只覆盖新注册的申请人身份；TLPU 存量管理员/学生仍走本地登录（见 FR-L01/L02）。管理员/学生迁入中央身份列为后续阶段，不阻塞基础服务交付。

### 2.3 成功指标（含口径与来源）

| 指标 | 定义 | 目标值 | 口径/来源 |
|---|---|---|---|
| 租户接入零改动率 | 接入新租户时平台代码改动行数 = 0 的租户数 ÷ 新增租户数 | 100% | 每个租户接入的 PR diff 审计；FR-B35 |
| 封禁生效时延（P95） | 从封禁写入到所有已注册租户本地会话不可用的时间 | ≤ 60 s（估算，需压测校准） | 封禁事件时间戳 → 各租户 back-channel 回执/introspection 状态 |
| 邮箱验证完成率 | 完成邮箱验证用户数 ÷ 提交注册数 | ≥ 70%（估算，无历史基线） | `verification` 表 + `auth.register` 埋点 |
| 登录成功率 | 成功登录数 ÷ 登录尝试总数（429 限流不计入分母） | ≥ 95%（估算） | `auth.login_success` / `auth.login_failed` |
| 租户接入周期 | 从后台创建 client 到该租户完成首次 SSO 的耗时 | ≤ 1 人日（估算） | 沙箱联调记录 |
| 跨站 SSO 使用率 | 用同一身份登录 ≥2 个租户的用户 ÷ 活跃用户 | ≥ 30%（第 6 个月，估算） | 按 `user_id` 聚合的跨 client 登录埋点；≥2 租户后才可测 |

> 目标值均为估算，上线 30 天用实测校准；不虚构历史数据。

## 三、名词与术语定义

| 术语 | 定义 |
|---|---|
| **基础服务层** | Campus ID 平台本体：身份内核、OIDC Provider、租户注册配置、平台管理后台、审计与安全。租户无关，不含任何业务语义 |
| **租户业务层** | 各接入网站自己的应用与数据（如 TLPU 的申请、学生、课程）。租户独立实现、独立数据库 |
| **租户** | 接入基础服务的一个网站/应用，对应一个 OIDC client；TLPU 是第一个租户 |
| IdP | Identity Provider，本项目中即基础服务层的 Better Auth 实例 |
| SP / Client | 接入方应用（租户网站），作为 OIDC client |
| OIDC | OpenID Connect，基于 OAuth 2.1 的身份层协议；**公共标准** |
| Better Auth | 开源 TypeScript 认证框架；本项目的**实现**，非标准 |
| `sub` | OIDC subject，签发给该 client 的用户标识；全局 `sub` 或 pairwise `sub` 由租户配置决定 |
| `user_id` | 基础服务内部统一用户主键，永不对外签出；用于跨租户管理，不等于任何租户收到的 `sub` |
| **登录标识符** | 用户用来登录的字符串（email / username / phone / `unionid`/`openid`），可多个、可变化、可替换；**不是身份主键** |
| **三层 ID 模型** | ① 登录标识符 → 经 `account` 表（`providerId` + `accountId` → `userId`）绑定 → ② 唯一 `user_id`（平台内部）→ 按 client 签出 → ③ `sub`（对外）。改邮箱、换手机、解绑微信均不影响租户映射 |
| **合成邮箱** | 微信不返回 email、手机号注册需临时 email 时，由平台按固定 namespace 生成的占位地址（`createPlaceholderEmail` / `getTempEmail`）；仅用于满足 `user.email` 必填约束，**不可用于找回密码、不可作为关联键** |
| claim | token 中的用户属性声明；通用 claim 由基础服务存值，业务 claim 由租户配置并按 client 释放 |
| `user_claim_value` | 基础服务的通用 claim 值存储（user_id + client_id + claim_name + value + source），解决「claim policy 有策略无值」 |
| JWKS | IdP 公开的验签公钥集合 |
| PKCE | 授权码防拦截机制（RFC 7636），仅 S256 |
| back-channel logout | IdP 主动通知各租户清除本地会话的机制（RFC 7021 风格） |
| introspection | 租户向 IdP 查询 token/会话当前状态的端点 |
| pairwise subject | 每个 client 收到不同的 `sub`，用于跨机构隔离；JWT access token 仍含真实 user ID，不可用于跨机构场景 |
| 租户本地会话 | 租户自行签发/管理的会话，与 IdP 会话解耦；**不得**直接把 IdP token 当本站会话 |

## 四、需求范围与分层契约

### 4.1 分层总览（本版核心）

```
┌─ 基础服务层 Campus ID Core（本期先交付，租户无关）───────────────┐
│  A 身份内核  B OIDC Provider  C 租户注册配置                      │
│  D 平台后台与权限  E 审计/安全/运维                               │
│  唯一对外契约：discovery / JWKS / token / UserInfo / logout /    │
│                introspection / back-channel / 《租户接入规范》    │
└──────────────────────┬───────────────────────────────────────────┘
                       │ OIDC 标准协议（唯一耦合面）
┌──────────────────────┴───────────────────────────────────────────┐
│ 租户通用接入契约（FR-C01~C08，每个租户都要实现）                  │
└──────────────────────┬───────────────────────────────────────────┘
┌──────────────────────┴───────────────────────────────────────────┐
│ 租户业务层：TLPU（FR-L01~L10，单独定义）/ 后续站点 2..N           │
│ 申请、学生、课程、角色、业务邮件——全部留租户自己的库              │
└───────────────────────────────────────────────────────────────────┘
```

**两条硬规则**：

1. **基础服务不得知道任何租户的业务语义**：代码中不得出现站点特有的表名、字段名、claim 名分支或品牌常量。
2. **租户业务不得反向写入基础服务schema**：租户只能调用平台开放 API 与 claim 管理接口，不得直接写平台库。

### 4.2 本期包含（Must）

**基础服务层（本版交付主体，可独立验收）**

- 身份内核：邮箱注册/验证/登录/找回密码、scrypt、密码策略、邮箱域名策略、会话、限流、用户删除
- **多登录标识符（FR-B37~B40）**：用户名、手机号（OTP）、社交账号（含微信扫码）、邮箱统一收口到平台；三层 ID 模型；显式账号绑定；微信列阶段 2（依赖开放平台应用与备案域名，不阻塞基础服务 DoD）
- OIDC/OAuth 2.1 Provider：discovery、code+PKCE、JWKS、ID token、UserInfo、introspection/revocation、RP-initiated + back-channel logout
- 租户注册配置：client CRUD、secret 一次性显示/轮换、redirect/post-logout URI、scopes、claims、会话 TTL、sub 策略、站点元数据、站点级管理员委托
- 平台后台 5 模块：总览、租户管理、用户管理、会话与授权、审计日志
- 权限：Super Admin / Operator / Auditor + 站点管理员（受限第四类）
- 安全：**Better Auth 原生 2FA 保护平台后台**、`adminCreateOAuthClient` 红线、密钥管理、审计、限流落库；CF Access 降为未来可选（见 §5.6、RK-05）
- 交付物：沙箱 client、《租户接入规范》、基础服务独立测试套件

**租户业务层（单独定义，见 §7.8）**

- TLPU 作为第一个租户：独立申请人入口、双认证共存、匿名申请认领、本人状态查询、录取映射、双 schema 纪律

### 4.3 本期不包含（Won't）

- 存量 `admin_users` / `students` 账号批量迁移（后续阶段）
- 学生由学号登录改邮箱登录；TLPU 存量本地登录改造（FR-L01 明确保留）
- 微信登录（阶段 2：依赖微信开放平台网站应用、回调域名备案，不阻塞基础服务 DoD）
- Passkey、模拟登录（均移后续阶段；本期权限矩阵不出现模拟登录入口）
- 动态客户端自助注册、社交登录
- 计费、订阅、organization 多租户插件
- 平台后台 UI 组件库重构

### 4.4 边界声明

- 身份归基础服务，授权归租户：平台只答「你是谁」，租户自定「你能做什么」。
- 禁止按 email 隐式关联：认领必须一次性链接 + `email_verified`；改邮箱靠 `sub` 保持映射。
- 用户主动登出不扩散；安全事件（封禁、改密、撤销、删除、租户停用）**必须**扩散（FR-B16 = Must，有可测时延）。
- 平台不级联删除租户业务数据；删除用户时只清平台身份与租户映射，租户业务数据由租户自行归档。
- 一个 `user_id` 可对应多个租户的多个 `sub`；跨机构租户不得假设 `sub` 相等。

### 4.5 分层职责总表（归属单一事实源）

| 能力域 | 基础服务层 | 租户业务层 |
|---|---|---|
| 身份库 | user 表、email 主键、scrypt、验证、找回、通用 profile、**通用 claim 值表** | 不存密码；只存 `sub → 本地用户` 映射 |
| 登录与同意 | 登录/注册/同意页、签名 oauth_query | 登录入口跳转、回调处理 code/state/iss |
| 令牌 | 签发 ID/access token、JWKS、introspection、revoke | 服务端换 token、验签、建本站会话；**不落库 IdP token** |
| 会话 | IdP 会话、撤销、会话列表、back-channel 下发 | 自建本站会话；本站 TTL ≤ 15 min（保证封禁时延） |
| 授权/RBAC | 全局状态：banned / email_verified / 全局 role；站点管理员委托 | 本站权限矩阵（TLPU 13 权限点）；菜单与数据可见性 |
| claim 值 | 按 client 存 `user_claim_value`，按 policy 释放 | 需要业务字段时调用 claim 管理接口写入；不自行伪造 |
| 业务数据 | **不存任何租户业务数据** | 申请、学生、课程全部留本站库 |
| 管理后台 | 租户注册/停用/secret 轮换、用户封禁/改角色、审计、总览 | 本站现有后台不动 |
| 审计 | 平台管理动作审计（留存 ≥180 天） | 本站业务动作审计 |
| 基础设施 | Workers + D1 + Turnstile + Resend + 限流落库 + 密钥 | 本站托管、D1、业务邮件密钥 |
| 接入支持 | discovery、《租户接入规范》、沙箱 client | 注册 client、保管 secret、实现 OIDC client、自测 |

### 4.6 交界场景责任（最易扯皮处）

| 场景 | 基础服务 | 租户 |
|---|---|---|
| 注册 | 建身份、发验证信、执行邮箱域策略 | 引导注册，不自建注册逻辑 |
| 封禁 | 拒登 + 撤销 IdP 会话 + back-channel 下发 + introspection 报 banned | 收通知清本地会话；敏感操作前 introspection |
| 删除 | 冷静期 → 硬删 → 发 `account_deleted`，保留 email 哈希墓碑 | 清本站 `sub` 映射；业务数据自行归档；墓碑期内禁止按邮箱重建关联 |
| 改邮箱 | 更新并重新验证 | 靠 `sub` 保持映射，禁止按 email 关联 |
| 租户停用 | 拒签新 token + introspection inactive + 下发该租户会话撤销 | 清本站会话，登录页显示不可用 |
| claim 值变更 | 按 client policy 释放新值 | 下次登录/introspection 读取新值；不得缓存超过本站会话 TTL |
| pairwise 与全局 sub 混用 | 按 client 配置，内部用 `user_id` | 始终以收到的 `sub` 关联，不跨租户比对 |

## 五、方案对比与选型说明

### 5.1 候选方案

| 方案 | 思路 | 成本 | 复杂度 | 风险 | 上线速度 |
|---|---|---|---|---|---|
| A. Better Auth + OAuth Provider（推荐） | 中央一个实例作 IdP，租户 OIDC client | 低 | 中 | 中 | 快 |
| B. 自建 OIDC Server | 手写 OAuth 2.1 全套 | 高 | 高 | 高（密码学自研） | 慢 |
| C. Keycloak 自建 | 成熟 IdP，Java 栈 | 中 | 高 | 中 | 中 |
| D. 托管服务（Clerk/Auth0） | 省运维 | 低 | 低 | 高（数据外置 + 按用户计费） | 快 |

### 5.2 推荐结论

**选 A。** 理由：D1 原生绑定与现有 Cloudflare 栈一致；OAuth Provider 插件是生产级完整实现（PKCE 强制、JWKS、RFC 8414 discovery、DPoP、introspection/revocation、back-channel logout）；用户数据在自有 D1、无 per-user 成本；TypeScript 配置可代码审查。

不选 B（自研密码学与既有工程纪律冲突）、C（Java 栈不匹配）、D（身份数据外置，不符合数据主权）。

### 5.3 演进路径（按层，与文档版本解耦）

| 阶段 | 层 | 内容 | 触发条件 |
|---|---|---|---|
| 阶段 1（本期） | 基础服务 | 身份内核 + OIDC + 租户配置 + 后台 + 审计 + 沙箱/规范 + **2FA 保护后台**（FR-B33） | 已确认 |
| 阶段 2 | 基础服务 + 租户业务 | **用户名/手机号登录（FR-B38/39）+ 微信登录（FR-B40）**；TLPU 作为第一个租户接入（FR-L01~L10） | 基础服务 DoD 通过 |
| 阶段 3 | 基础服务 | 存量账号迁移（学生按 email 映射、管理员按 role 映射） | 阶段 1/2 稳定 30 天，SSO 成功率 ≥95% |
| 阶段 4 | 基础服务 | Passkey、模拟登录加固；CF Access 未来可选的再评估 | 合规要求或用户反馈 |
| 阶段 5 | 平台 | 动态客户端注册 | 租户数 >10 或需自助接入 |

> **基础服务完成定义（DoD）**：沙箱 client 与第二个测试租户完成端到端 SSO；平台仓库对租户业务关键词的静态扫描为 0 命中；两个租户接入过程平台代码零改动（FR-B35）。

### 5.4 同类产品如何处理多机构与联名登录（已查证）

| 产品 | 多机构方式 | 联名登录页 |
|---|---|---|
| Better Auth | `organization` 插件是单库多组织，**不提供每组织独立数据库，不按 hostname 解析租户**；OAuth Provider 用 `pairwiseSecret` 提供 pairwise subject | `loginPage` / `consentPage` 是 provider 级**全局路径**；签名 `oauth_query` 携带请求；`client_name`/`logo_uri` 是客户端自述，**不可信** |
| Auth0 | 独立 tenant；Organizations 用 `organization` 参数选择，校验 ID token claim | Universal Login 按 tenant/组织配品牌 |
| Keycloak | realm 级隔离，一机构一 realm；IdP discovery 可按邮箱域路由 | 每 realm 独立 login theme |

**本项目选择**：混合关系 = 同机构租户用全局 `sub` + 站点管理员委托；跨机构租户用 pairwise `sub`。联名信息只从平台审核过的 `site_registry.verified` 读取，不渲染客户端自述元数据。

### 5.5 基础服务参考实现（GitHub 查证 2026-11-28）

| 参考 | 可借鉴点 | 不照搬的部分 |
|---|---|---|
| `zpg6/better-auth-cloudflare`（602★） | `withCloudflare()` 接线、`d1Native` 直连 D1 binding（无需 Drizzle）、**按请求创建 auth 实例**、`@better-auth/cli generate` 生成 schema、CF headers 自动识别 IP | 它的 KV secondary storage 用法——见下方硬约束 |
| `better-auth/demo/oidc-client`（官方 demo） | OIDC client 端接线、回调与验签范式 | 其演示配置不含多租户 claim 策略 |
| `ifindev/fullstack-next-cloudflare`（1.4k★）、`FlareStarter/flarestarter`（472★） | Workers + D1 + Better Auth 的工程骨架、 migrations 流程 | 业务代码与 SaaS 模板 |

**从参考实现得到的两条基础服务硬约束（写入 FR-B07 / FR-B33）**：

1. **KV 不能作为会话状态的真相源**。参考实现文档明确：Workers KV 最终一致，变更可能 60 s 以上才可见；Better Auth 查 session 时先读 secondary storage，命中即返回、不再查库，因此 `session.storeSessionInDatabase: true` **无法修复旧的正向命中**；批量撤销、封禁、角色变更、用户删除可能要等原 session 过期才全域生效。→ 基础服务**不启用 KV secondary session caching，不启用 cookieCache**，会话状态以 D1 为准。
2. **Better Auth 1.7 要求原子操作**，Workers KV 无法原子消费 verification / 递增限流计数。→ `verification.storeInDatabase: true`、`rateLimit.storage: "database"`；若后续需要强一致二级缓存，改用 Durable Objects 而非 KV。

> 这两条直接支撑「封禁 ≤60 s 生效」的可达性；若改回 KV 缓存，该指标不可承诺。

### 5.6 CF Access 与 Better Auth 双层认证调查（第 3 轮，2026-11-28）

**结论：CF Access 不是必须的，本期不用**，平台后台改用 Better Auth 原生 2FA（FR-B33）。

| GitHub 参考 | 做法 | 评价 |
|---|---|---|
| `forge-arcana/better-auth-pages-gate`（MIT，零运行时依赖） | Better Auth session 答「你是谁」+ CF Access policy 答「能否进入」；allowlist 在 Zero Trust 后台可编辑；**不验 Access JWT**，用 CF API 读 policy 做邮箱匹配；fail closed | 最贴合，但面向静态 Pages 站点；把 Access 当**授权后端**而非登录网关，可绕开 OIDC 死锁 |
| `every-app/every-app` 的 `cloudflare-access` 插件 | Better Auth 是 system of record，Access 只证明身份；session 必须同请求有 Access 担保才算数，移出策略即失效 | 设计最严谨，但要自写 BetterAuthPlugin + 验签 + membership，工程量接近一个子项目 |
| `PiluVitu-Dev` 实战记录 | 从 Access 迁回 Better Auth，明确写「只要 Zero Trust 的 Access Application 还在，它就在 Worker 之前拦截，`/api/auth/*` 永远到不了 Better Auth」 | 反面证据：Access 整包域名会让 OIDC 端点死锁 |

| 方案 | 做法 | 结论 |
|---|---|---|
| A. Access 整包域名 | Access 在 Worker 前拦截，`/api/auth/*` 到不了 Better Auth | ❌ OIDC 回调死锁，禁用 |
| B. Access 只守 `/admin/*` | Worker 按路径分流，`/api/auth/*` 绕过 Access，后台双层登录 | ⚠️ 需自写中间件 + 验签 + 邮箱对应，双层登录体验差 |
| C. Access 只做身份断言 | Access 只证明身份，Better Auth 记账 + 会话 + RBAC，一次登录 | ✅ 设计最合理，但工程量接近子项目，本期不做 |

**未来若要做（官方验签硬要求，Cloudflare 文档 2026-11-17）**：读 `Cf-Access-Jwt-Assertion` 头（不是 `CF_Authorization` cookie，后者不保证传递）；JWKS 在 `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`，**每 6 周轮换、旧 key 保留 7 天**，按 `kid` 匹配、禁止硬编码；必须校验 `iss`/`aud`(AUD tag)/`exp`/`nbf`，光验签不够。**明文头 `Cf-Access-Authenticated-User-Email` 任何人都能伪造，绝不能单独作为身份依据。**

> 改判理由：原引入 Access 的唯一理由（D-04）是「后台本期无 2FA 的补偿控制」，该理由已由 FR-B33 的原生 2FA 消掉；平台自身即 IdP，再叠 Access 等于双份用户目录与登录；且与 OIDC 端点同域部署存在死锁风险。

## 六、用户角色与使用场景

### 6.1 角色画像（按层）

| 层 | 角色 | 核心目标 | 典型痛点 |
|---|---|---|---|
| 基础服务 | Super Admin | 管控全部租户与账号 | 误操作无追溯 |
| 基础服务 | Operator | 封禁、查会话 | 权限过大 |
| 基础服务 | Auditor | 只读查证 | 看不到关键日志 |
| 基础服务 | 租户管理员 | 只管本站配置与本站用户 | 跨站误操作 |
| 基础服务 | 租户开发者 | 完成 OIDC 对接 | 文档不清、调试困难 |
| 租户业务 | 申请人 | 提交申请并追踪状态 | 提交后无反馈 |
| 租户业务 | 学生（存量） | 登录门户 | 学号记忆负担 |

> 画像基于用户提供的信息与代码推断，非调研数据。

### 6.2 核心用户故事

```
作为租户开发者，我只要后台配置 + 按规范实现客户端就能接入，以便平台无需为我改代码。
  验收：Given 沙箱 client 已配置，When 按《租户接入规范》实现，Then 端到端 SSO 通过且平台仓库 diff 为 0。

作为 Super Admin，我想封禁一个用户并确认所有租户立即失效，以便安全事件可控。
  验收：Given 用户已授权多个租户，When 执行封禁，Then IdP 会话撤销 + back-channel 下发，P95 ≤60s 内各租户本地会话不可用。

作为申请人，我想匿名提交后用邮箱认领并追踪状态，以便不被强制注册打断。
  验收：Given 匿名申请成功，When 点击确认邮件的认领链接并完成 IdP 登录，Then 该申请绑定 sub 且只有本人可读。
```

## 七、功能需求

> 状态词：必须（shall）/ 应该（should）/ 可以（may）/ 禁止（must not）。
> 编号分层：**FR-Bxx = 基础服务**、**FR-Cxx = 租户通用接入契约**、**FR-Lxx = TLPU 租户业务**。

### 7.1 基础服务 A：身份内核（FR-B01 ~ FR-B09）

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-B01 | 必须支持邮箱 + 密码注册 | Must | Given 未注册邮箱，When 提交合法密码，Then 创建 user 并发验证邮件；密码长度 12–128 且不在弱口令黑名单（top-1000，估算） |
| FR-B02 | 必须支持邮箱验证 | Must | Given 未验证用户，When 点击链接，Then `emailVerified` 置真；链接 24 h 有效、单次使用；未验证是否可登录由配置决定 |
| FR-B03 | 必须支持找回密码 | Must | Given 已注册邮箱，When 重置成功，Then 撤销全部 session；重置令牌 1 h 有效、单次使用 |
| FR-B04 | 密码必须用 scrypt 哈希 | Must | Given 新用户注册，When 写入 `account` 表，Then 密码为 scrypt 哈希且无明文；自定义 hash/verify 只在需要 Argon2 时通过配置替换 |
| FR-B05 | 必须支持邮箱域名策略 | Must | Given 租户配置允许域，When 域外邮箱注册/登录，Then 通过 `user.validateUserInfo` 拒绝（403）并给明确文案；未配置域策略时允许任意邮箱 |
| FR-B06 | 登录失败必须限流 | Must | Given 同账号或同 IP 窗口内连续失败，When 超阈值，Then 429；计数落 `rateLimit.storage: "database"`，Cloudflare 侧只读 `cf-connecting-ip`，按账号 + IP 双维度分桶 |
| FR-B07 | 会话状态必须以 D1 为准 | Must | Given 会话被撤销，When 任意边缘节点校验，Then 立即读库判定失效；配置中**禁止** KV secondary session caching 与 cookieCache；默认会话 TTL 7 天可配置 |
| FR-B08 | 必须支持 Turnstile 人机验证（可开关） | Should | Given 开启，When 未通过验证，Then 拒绝；密钥缺失时 fail closed（503） |
| FR-B09 | 用户删除必须有冷静期与墓碑 | Must | Given 管理员删除用户，When 执行，Then 先标记 `deleted_at` + banned 进入 30 天冷静期；到期硬删并保留 email 哈希墓碑；冷静期内同邮箱禁止重新注册；删除事件通知所有租户清映射 |

### 7.2 基础服务 B：OIDC Provider（FR-B10 ~ FR-B18）

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-B10 | 必须暴露 OIDC discovery | Must | Given 部署完成，When 请求 `/.well-known/openid-configuration`，Then 返回含 issuer/authorization_endpoint/token_endpoint/jwks_uri 的 JSON |
| FR-B11 | 授权端点必须支持 code + PKCE | Must | Given 授权请求，When 无 `code_challenge` 或非 S256，Then 拒绝 |
| FR-B12 | 必须提供 JWKS 与密钥轮换 | Must | Given 轮换签名密钥，When 旧 token 仍在有效期，Then 旧公钥继续保留至全部过期；新 token 用新密钥；JWKS 同时含两把公钥 |
| FR-B13 | 必须签发 ID token 与 UserInfo | Must | Given 授权成功，When 调用 UserInfo，Then 返回 `sub`、`email`、`email_verified` 及该 client 被授权的 claims |
| FR-B14 | 必须精确匹配 redirect_uri 与 post-logout URI | Must | Given 已注册 client，When URI 不完全匹配，Then 拒绝并记审计 |
| FR-B15 | 必须支持 RP-initiated logout | Must | Given 租户发起登出，When 跳转 IdP end_session，Then IdP 会话结束并回跳已注册 post-logout URI |
| FR-B16 | 必须支持 back-channel logout | Must | Given 封禁/改密/撤销/删除/租户停用任一事件，When 触发，Then 通知所有相关 client；失败重试 3 次（1s/5s/25s）；客户端离线时靠下次 introspection 兜底；封禁生效 P95 ≤60 s |
| FR-B17 | 必须按 client 释放 claims | Must | Given client B 配置 `department_id` claim 且 `user_claim_value` 有值，When 签发 token，Then 仅 B 收到该 claim；协议保留 claim（`iss`/`sub`/`aud`/`exp`）不可覆盖；平台代码无租户字段名分支 |
| FR-B18 | 必须提供 introspection / revocation | Must | Given 租户携带 client 凭证查询，When token 已撤销/用户 banned/租户 disabled，Then 返回 `active:false`；可主动 revoke 指定 token |

### 7.3 基础服务 C：租户注册与配置（FR-B19 ~ FR-B26）

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-B19 | 必须支持创建 confidential client | Must | Given 管理员创建，When 成功，Then 返回 client_id 与 client_secret；secret **仅显示一次**；public client 禁止注册 |
| FR-B20 | 租户配置必须覆盖接入全部字段 | Must | Given 新建 client，When 填写 site_name、domain、redirect_uri、post_logout_uri、scopes、claims、session_ttl、logo、联系人、verified，Then 全部生效且无需改平台代码 |
| FR-B21 | client_secret 必须可非破坏性轮换 | Must | Given 已轮换，When 用旧 secret 请求 token，Then 401；已建立的 IdP session 不失效 |
| FR-B22 | 租户状态必须有完整生命周期 | Must | Given Active 租户，When 停用，Then 拒签新 token、introspection 报 inactive、下发该租户会话撤销；恢复后无需重新注册 client |
| FR-B23 | `sub` 策略必须按 client 可配置 | Must | Given 同机构 client 用全局 `sub`、跨机构 client 通过 `adminCreateOAuthClient` 设 `subject_type:"pairwise"`，Then 两类均完成登录；pairwise 站点所有 redirect_uri 同 host+port、secret ≥32 字符且视为永久、必须请求 opaque token（不传 `resource`） |
| FR-B24 | 必须支持站点管理员委托 | Must | Given 站点管理员，When 访问后台，Then 只能配置本站与查看本站用户/会话；跨站操作 403 |
| FR-B25 | 租户创建 API 必须受严格保护 | Must | Given 仅管理员 server route，When 调用 `adminCreateOAuthClient`/`adminUpdateOAuthClient`，Then 先验 session + Origin + `clientPrivileges`；无开放注册；`adminUserIds` 只从 Cloudflare secrets 注入 |
| FR-B26 | 联名登录页必须只用可信元数据 | Must | Given 签名 `oauth_query` 带 `client_id`，When 渲染登录页，Then 站点名/logo 只取 `site_registry.verified` 记录，显示签名 redirect_uri 的 host；禁止热链客户端自述 `logo_uri` |

### 7.4 基础服务 D：管理后台与权限（FR-B27 ~ FR-B31）

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-B27 | 总览必须展示核心指标 | Must | Given 有数据，When 访问总览，Then 显示用户数、租户数、今日登录数、失败率、封禁生效时延 P95 |
| FR-B28 | 用户管理必须覆盖身份操作 | Must | Given 用户列表 >100，When 按 email 搜索，Then 返回分页结果；详情可封禁/解封/改角色、查看撤销会话、按 client 维护 claim 值 |
| FR-B29 | 审计日志必须只读且留存 | Must | Given 任一管理动作，When 成功或失败，Then 写入 `audit_log`（actor/action/target 快照/result/timestamp），留存 ≥180 天；任何角色无删除入口 |
| FR-B30 | 权限必须四层矩阵 | Must | Given Operator，When 轮换 secret/改全局角色/删除用户，Then 403；Auditor 仅 GET；站点管理员仅本站范围；权限矩阵见 §11.1 |
| FR-B31 | 危险操作必须二次确认 | Must | Given 删除租户/删除用户/轮换 secret/封禁，When 点击，Then 弹确认对话框并在审计中记录结果 |

### 7.5 基础服务 E：安全、合规与交付物（FR-B32 ~ FR-B36）

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-B32 | 首个 Super Admin 必须安全引导 | Must | Given 全新部署，When 通过一次性 CLI/环境变量 bootstrap，Then 创建首个管理员；开放 API 无法创建管理员；bootstrap 完成后环境变量失效 |
| FR-B33 | 平台后台必须由原生 2FA 保护 | Must | Given 管理员登录 `/admin/*`，When 开启 2FA，Then 用 Better Auth 原生 TOTP 做二次验证；未通过 2FA 无法访问后台；CF Access 本期**不部署**（见 §5.6，降为未来可选） |
| FR-B34 | 密钥必须集中管理 | Must | Given `BETTER_AUTH_SECRET`、JWKS 私钥、`adminUserIds`、Resend key，When 检查仓库，Then 全部在 Cloudflare secrets/环境变量，无硬编码；JWKS 保留旧公钥至存量 token 过期 |
| FR-B35 | 平台必须做到租户接入零改动 | Must | Given 第二个租户接入，When 只做后台配置 + 客户端按规范实现，Then 端到端 SSO 通过；平台仓库无该租户的分支、常量、表名或 claim 名 |
| FR-B36 | 必须交付沙箱与接入规范 | Must | Given 租户开发者，When 阅读《租户接入规范》并在沙箱 client 联调，Then 无需向平台维护者索取代码级支持；规范含三套环境 redirect_uri 配置 |

### 7.6 基础服务 F：多登录标识符（FR-B37 ~ FR-B40）

> 登录方式**全部集中在平台层**，租户业务端不自建登录。三层 ID 模型见 §三：登录标识符 → `account` 表绑定 → `user_id` → 按 client 签出 `sub`。

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-B37 | 身份主键必须是 `user_id`，登录标识符可多个 | Must | Given 同一用户绑定 email + username + phone + 微信，When 用任一方式登录，Then 都解析到同一 `user_id`；`account` 表按 `providerId`+`accountId` 存各标识符；**`user_id` 永不签出给租户** |
| FR-B38 | 必须支持用户名登录 | Must（阶段 2） | Given 用户已注册，When 用 `signIn.username()` 登录，Then 通过；用户名默认小写归一化、长度 3–30；注册时 email 仍必填；禁止枚举接口（`/is-username-available` 可关） |
| FR-B39 | 必须支持手机号 OTP 登录 | Must（阶段 2） | Given 手机号，When 发送 OTP 并验证，Then 建立会话；OTP 6 位、5 分钟有效、最多 3 次尝试；换号必须重新验证；可强制 `requireVerification`；注册时 `getTempEmail` 生成合成邮箱 |
| FR-B40 | 必须支持微信扫码登录 | Should（阶段 2） | Given 微信开放平台网站应用与备案回调域名，When 扫码登录，Then 用 `unionid || openid` 作 `accountId` 绑定；无 email 时生成合成邮箱；**回调域名必须与开放平台配置一致**；未配置时不展示入口、不阻塞其他登录 |

**多登录标识符安全约束（P0）**：

1. `account.accountLinking.disableImplicitLinking: true`——**禁止同邮箱隐式合并账号**，防止账号接管；唯一合并路径是用户已登录时用 `linkSocial()` 显式绑定。
2. `trustedProviders` 留空——任何 provider 都不得绕过邮箱验证直接合并。
3. 合成邮箱**不可用于找回密码、不可作为关联键、不可作为租户映射依据**；平台须在用户资料中标注「合成邮箱」，并引导补充真实邮箱。
4. 解绑账户时禁止解绑最后一个登录方式（`allowUnlinkingAll: false`），避免用户把自己锁在外面。
5. 微信 `openid` 按应用不同、`unionid` 在同一开放平台账号下跨应用一致；**平台内部只认 `user_id`**，不假设不同租户收到的 `sub` 相等。

### 7.7 租户通用接入契约（FR-C01 ~ FR-C08）

> 本节是**所有租户**（含 TLPU）必须实现的通用动作，属于租户业务层，但由基础服务团队定义并交付规范。

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-C01 | 租户必须注册 client 并保管 secret | Must | Given 平台创建 client，When 租户部署，Then secret 只经环境变量注入，不进前端代码/仓库 |
| FR-C02 | 登录入口必须跳转 IdP | Must | Given 用户点击登录，When 跳转 authorize，Then 携带 state + PKCE S256 challenge + client_id；回跳校验 code/state/iss |
| FR-C03 | 必须在服务端换 token 并建本站会话 | Must | Given 收到 code，When 服务端 POST token，Then 用 JWKS 验签 ID token（state/nonce/iss/aud/exp），建立本站会话；**不申请 offline_access、不落库 IdP token、不进浏览器** |
| FR-C04 | 本站会话 TTL 必须受控 | Must | Given 本站会话建立，When 超过 15 min，Then 重新向 IdP introspection 或重新走授权；保证 FR-B16 的封禁时延可兑现 |
| FR-C05 | 必须以 `sub` 为关联键 | Must | Given 用户改邮箱，When 再次登录，Then 仍映射到同一本地用户；禁止按 email 隐式关联 |
| FR-C06 | 本站 RBAC 必须独立 | Must | Given 中央用户为普通身份，When 访问租户后台，Then 仍按本站权限矩阵判定；IdP 不授予站点角色 |
| FR-C07 | 必须处理 logout 与封禁通知 | Must | Given 收到 back-channel logout 或 `account_deleted`，When 处理请求，Then 清除本站会话与 `sub` 映射；敏感操作前可 introspection |
| FR-C08 | 本站库禁止存身份秘密 | Must | Given OIDC 登录完成，When 检查租户库，Then 无 password_hash、无 access_token、无 refresh_token；仅存 `sub` 映射 |

### 7.8 租户业务层：TLPU 作为第一个租户（FR-L01 ~ FR-L10）

> **本节单独定义，不属于基础服务交付范围**。基础服务 DoD 通过后再启动；TLPU 现有后台与业务数据不动。

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-L01 | 申请人必须使用独立登录入口 | Must | Given 申请人，When 访问 `/apply/login`，Then 跳转 IdP；本地员工/学生登录入口与 `admin_users` 认证链路**零改动**，现有 77/77 安全测试原样通过 |
| FR-L02 | 必须支持双认证共存 | Must | Given 本地管理员 token 与申请人 OIDC 会话，When 请求到达 `requireAuth`，Then 两类身份都能被识别；角色来源不同不混用；申请人不获得 `admin_users` 角色 |
| FR-L03 | 匿名申请必须保持并支持认领 | Must | Given 匿名提交成功，When 确认页显示，Then 提供「创建账号追踪状态」入口；邮件带一次性认领链接（72 h、单次使用）；禁止仅凭邮箱相等自动绑定 |
| FR-L04 | 申请人必须能读取本人状态 | Must | Given 已登录申请人，When 请求 `GET /api/applications/mine`，Then 只返回该 `sub` 的申请；不得复用管理员列表端点 |
| FR-L05 | 已登录提交必须写 `user_id` | Must | Given 已登录申请人，When 提交申请，Then `applications.user_id = sub`；匿名记录经认领后回填同一字段 |
| FR-L06 | 录取不得产生第二套密码身份 | Must | Given 申请人已有中央身份，When `enrollStudent()` 执行，Then 只建立 `students.userId → sub` 映射，不创建学号本地密码账号 |
| FR-L07 | 必须维持双 schema 纪律 | Must | Given 生产 D1 用 `students.year`、本地 SQLite 用 `enrollmentYear`，When 写入映射，Then 显式按环境传列名，不统一字段、不破坏对齐门禁 |
| FR-L08 | 必须实现 back-channel 端点 | Must | Given 平台下发 logout/删除事件，When TLPU 接收，Then 校验签名后清本地会话与映射；记录 `sub`/`sid` 供 introspection 兜底 |
| FR-L09 | 本站 13 权限点必须不受 IdP 影响 | Must | Given 中央用户改角色，When 在 TLPU 访问后台，Then 权限仍按 TLPU `Super Admin/Editor/Student` 与 13 权限点判定 |
| FR-L10 | 业务邮件必须与平台密钥隔离 | Should | Given TLPU 发送申请确认/认领邮件，When 配置 Resend，Then 使用 TLPU 自己的 key 与已验证发信域，不共用平台密钥 |

### 7.9 分层需求汇总

| 层 | 编号段 | 条数 | 实现方 | 本期交付 |
|---|---|---|---|---|
| 基础服务 | FR-B01 ~ FR-B36 | 36 | campus-id | **是（本版主体）** |
| 基础服务 F：多登录标识符 | FR-B37 ~ FR-B40 | 4 | campus-id | 框架与规则本期；用户名/手机号/微信阶段 2 |
| 租户通用契约 | FR-C01 ~ FR-C08 | 8 | 各租户（规范由平台提供） | 规范与沙箱是；租户实现否 |
| TLPU 租户业务 | FR-L01 ~ FR-L10 | 10 | taylor-polytechnic-university | 否（基础服务 DoD 后启动） |

## 八、非功能需求

### 8.1 性能

| 项 | 指标 | 口径 |
|---|---|---|
| 登录 P95 延迟 | ≤ 800 ms（端到端，含 Turnstile） | Cloudflare Workers 边缘实测；服务端处理 P95 ≤ 300 ms（不含人机验证） |
| OIDC discovery 响应 | ≤ 200 ms | 边缘缓存 |
| 后台列表首屏 | ≤ 1.5 s | 1000 条分页 |
| 封禁生效时延 P95 | ≤ 60 s | 计入 back-channel 下发与各租户回执；上线前压测校准 |
| D1 查询次数 | 单次 Worker 调用 ≤ 1000（Paid） | Cloudflare 官方限制 |
| 单库容量 | ≤ 10 GB | D1 Paid 上限 |

> **开发启动门禁**：Workers Paid 每次调用 CPU 上限高于 Free 的 10 ms；scrypt 与 discovery 需在 Paid 环境压测，超限则调整参数或改用 Durable Objects，不属于数据问题。

### 8.2 安全

- 密码：scrypt；显式 `minPasswordLength: 12`、`maxPasswordLength: 128`、弱口令黑名单。
- 传输：全站 HTTPS。
- Token：confidential client、code→token 在服务端完成；pairwise 租户必须 opaque token（不传 `resource`），避免 JWT 泄露真实 user ID；支持 DPoP。
- CSRF：所有管理端点验 `Origin`。
- `adminUserIds`：绕过数据库角色，按生产密钥管理，只从 secrets 注入。
- 密钥轮换：client secret 非破坏性轮换；JWKS 轮换保留旧公钥至存量 token 过期。
- 会话：不启用 KV secondary caching / cookieCache；以 D1 为真相源（§5.5）。
- 后台：Better Auth 原生 2FA（TOTP）+ 四层权限；CF Access 本期不部署（§5.6）。
- 账号绑定：`account.accountLinking.disableImplicitLinking: true`、`trustedProviders` 留空、`allowUnlinkingAll: false`（§7.6）。
- 合成邮箱：不可用于找回密码、不可作关联键；微信/手机号注册生成后引导补真实邮箱。
- 限流：`storage: "database"`，只读 `cf-connecting-ip`，按账号 + IP 双维度。
- 审计：管理动作全留痕，只读，留存 ≥180 天。

### 8.3 可用性 / 兼容

- 服务可用性目标：99.9%（Cloudflare Workers SLA）。
- 浏览器：Chrome / Safari / Edge 最近两个大版本。
- 无障碍：关键操作键盘可达，对比度符合 WCAG AA。

### 8.4 基础服务视觉主题（不沿用任何租户品牌色）

主题独立成 token 层（`tokens.css`，DTCG 三层 Primitive → Semantic → Component），色值全部进 CSS 变量，组件禁止硬编码 HEX。方向 A「档案室 / 工业实用」：

| 令牌 | 建议值 | 用途 |
|---|---|---|
| `--color-bg` | `#FBFAF7` | 主背景 |
| `--color-surface` | `#FFFFFF` | 面板 |
| `--color-text` | `#1A1D1B` | 正文 |
| `--color-muted` | `#6B6A64` | 次要文字 |
| `--color-border` | `#D8D4C9` | 发丝线 |
| `--color-accent` | `#24425E` | 唯一强调色 |
| `--color-danger` | `#B4472E` | 危险操作 |

IBM Plex Mono（编号/client_id/统计）+ Noto Sans SC（正文）；禁止渐变、`rounded-lg`、紫/靛蓝、三卡布局、装饰性图标。备选 B「杂志编辑」留后续池。设计 skill `frontend-design` 与 `oil-ui` 均已安装，后台开发前用 oil-ui 出方向对比页并截图确认。

## 九、业务流程与状态流转

### 9.1 基础服务：OIDC 授权码流程（PKCE）

```
[租户] 跳转 /api/auth/oauth2/authorize（code_challenge=S256、state、nonce）
  → [平台] 检查 session：无 → loginPage；需同意 → consentPage
  → [平台] 签名 oauth_query（sig/ba_param）→ 回调 redirect_uri（code/state/iss）
  → [租户] 服务端 POST /api/auth/oauth2/token（code + verifier + client_secret）
  → [租户] 收 access_token + ID token（不申请 refresh_token）→ JWKS 验签 → 建本站会话
  → [租户] IdP token 用完即弃，只保留 sub 映射
```

> 路径以平台 discovery 文档为准；本图仅是流程示意。机密客户端不落库 token，故不需要 refresh token。

### 9.2 基础服务：封禁与安全事件扩散

```
管理员封禁 → 写 user.banned + 撤销全部 session（D1）
          → back-channel 通知所有已授权 client（失败 1s/5s/25s 重试）
          → 租户清本地会话；离线租户下次 introspection 得 active:false
          → 后台记录封禁事件时间戳与各租户回执 → 计算 P95
```

### 9.3 基础服务：租户状态机

| 状态 | 触发 | 目标 | 后续 |
|---|---|---|---|
| 未注册 | 管理员创建 | Active | 编辑、停用、删除 |
| Active | 停用 | Disabled | 拒签新 token、introspection inactive、下发会话撤销；可恢复 |
| Disabled | 恢复 | Active | 无需重新注册 client |
| Active/Disabled | 删除 | Deleted | 无；保留审计快照 |

### 9.4 基础服务：用户状态机

| 状态 | 触发 | 目标 | 说明 |
|---|---|---|---|
| 未验证 | 邮箱验证 | 已验证 | 是否可登录由配置决定 |
| 已验证 | 封禁 | 已封禁 | 撤销全部 session + 下发 |
| 已封禁 | 解封 | 已验证 | 需重新登录 |
| 已验证/已封禁 | 删除 | 冷静期（30 天） | `deleted_at` + banned；同邮箱禁止重注册 |
| 冷静期 | 到期 | 已删除 | 硬删 user/session/account，保留 email 哈希墓碑，发 `account_deleted` |

### 9.5 租户业务：TLPU 申请人流程

```
匿名提交 → 确认邮件（一次性认领链接 72h）
  → 点击链接 → 独立 /apply/login → IdP 注册/验证/登录 → 认领
  → applications.user_id = sub → GET /api/applications/mine 查状态
  → 录取：有中央身份者只建 students.userId → sub 映射，不建本地密码账号
```

## 十、数据与埋点需求

### 10.1 基础服务数据表

| 表 | 用途 | 关键字段 |
|---|---|---|
| `user` | 统一身份 | id, email, emailVerified, name, role, banned, banReason, banExpires, deletedAt, **username, phoneNumber, phoneNumberVerified**；email 可为合成地址；**不存租户业务字段** |
| `session` | 会话 | id, token, userId, expiresAt, ipAddress, userAgent |
| `account` | 凭证与登录标识符绑定 | userId, providerId（credential / username / phone / wechat / 其他社交）, accountId（如 `unionid \|\| openid`）, scrypt 哈希；**多标识符指向同一 userId** |
| `verification` | 验证令牌 | identifier, value, expiresAt |
| `user_claim_value` | **通用 claim 值** | user_id, client_id, claim_name, value, source, updated_at |
| OAuth Provider 相关 | client/consent/token | client_id, redirect_uris, resources, disabled, subject_type |
| `rate_limit` | 限流计数 | key, count, window（落库，不用内存/KV） |

### 10.2 平台自建表

| 表 | 用途 | 关键字段 |
|---|---|---|
| `audit_log` | 管理动作留痕 | actor_id, action, target_type, target_id, result, timestamp, target_snapshot；留存 ≥180 天 |
| `site_registry` | 租户元数据 | client_id, site_name, domain, owner, redirect_uris, post_logout_uris, scopes, claims, session_ttl, logo, sub_strategy, verified |
| `client_admin_grant` | 站点管理员委托 | client_id, user_id, granted_by, revoked_at |

### 10.3 租户侧数据表（不属于平台）

| 租户 | 表/字段 | 说明 |
|---|---|---|
| TLPU | `applications.user_id` | 存 `sub`；认领后回填 |
| TLPU | `students.userId` | 映射到 `sub`；不存密码哈希 |
| TLPU | 本站 `audit_log` | 业务动作审计 |

> 平台不设 `application_user_link`：业务关联属于租户库。

### 10.4 埋点事件

| 事件名 | 触发 | 字段 |
|---|---|---|
| `auth.register` | 注册成功 | user_id（脱敏）, timestamp |
| `auth.email_verified` | 验证完成 | user_id, timestamp |
| `auth.login_success` | 登录成功 | user_id, client_id, method |
| `auth.login_failed` | 登录失败 | client_id, reason, ip（脱敏） |
| `oauth.token_issued` | token 签发 | client_id, grant_type, scope |
| `security.ban_propagated` | 封禁下发 | user_id, client_id, latency_ms, result |
| `admin.action` | 管理动作 | actor_id, action, target_id, result |

> 埋点不记录密码、token、完整 IP；user_id 为内部 ID。埋点留存 ≥180 天，到期归档删除。

### 10.5 最小数据能力（本期必须上线）

- 总览看板：用户数、租户数、今日登录数、失败率、封禁生效时延 P95。
- 审计可查：「谁在何时改了什么」；`security.ban_propagated` 可算时延。

## 十一、权限与安全要求

### 11.1 基础服务权限矩阵

| 功能 | Super Admin | Operator | Auditor | 站点管理员 |
|---|---|---|---|---|
| 租户增删改停用 | ✅ | ❌ | ❌ | ❌ |
| 租户查看 | ✅ | ✅ | ✅ | 仅本站 |
| 轮换 client_secret | ✅ | ❌ | ❌ | ❌ |
| 用户封禁/解封 | ✅ | ✅ | ❌ | 仅本站用户 |
| 用户改角色/删除 | ✅ | ❌ | ❌ | ❌ |
| claim 值维护 | ✅ | ❌ | ❌ | 仅本站 |
| 查看/撤销会话 | ✅ | ✅ | ❌ | 仅本站 |
| 审计日志 | ✅ | ✅ | ✅ 只读 | 本站只读 |
| 总览 | ✅ | ✅ | ✅ | ❌ |

> 模拟登录本期不实现，矩阵不出现该入口。

### 11.2 安全约束

1. `adminCreateOAuthClient` / `adminUpdateOAuthClient` 不校验管理员，必须置于仅管理员 server route，先验 Origin。
2. 必须配置 `clientPrivileges`，禁止任意已登录用户创建 client。
3. 不用 KV secondary session caching / cookieCache；会话以 D1 为准（§5.5）。
4. `verification.storeInDatabase: true`、`rateLimit.storage: "database"`（KV 非原子）。
5. 配 `jwt()` 时禁用 `/token` 路由与 `set-auth-jwt` header，避免 session JWT 与 access token 共用密钥。
6. 所有管理端点校验 session 与权限；站点管理员额外校验 `client_id` 归属。
7. 租户一律 confidential client；secret 只走环境变量。
8. pairwise 租户：redirect_uri 同 host+port、secret ≥32 永久、用 opaque token。
9. 限流只读 `cf-connecting-ip`，不用 `X-Forwarded-For`。
10. 联名登录页只用 `site_registry.verified`，不热链自述 logo。
11. 数据最小化：PII 字段仅 email / name / ipAddress / userAgent / phoneNumber；审计目标标识存快照；删除时按 §9.4 清理，墓碑只存 email 哈希。
12. 禁止隐式账号合并：`disableImplicitLinking: true`、`trustedProviders` 留空；同邮箱不同 provider 的登录不得自动归为同一用户（FR-B37）。
13. 合成邮箱不参与任何身份判定：不用于找回密码、不作关联键、不作租户映射依据；仅满足 `user.email` 必填约束。

## 十二、异常处理清单

| 场景 | 系统行为 | 用户提示 |
|---|---|---|
| 邮箱已注册 | 通用响应（防枚举） | 「如果该邮箱可注册，我们已发送邮件」 |
| 邮箱不在允许域 | 403（FR-B05） | 「请使用机构邮箱」 |
| 同邮箱不同 provider 登录 | 拒绝隐式合并，提示显式绑定（FR-B37） | 「请用已绑定的方式登录，或在设置中绑定」 |
| 合成邮箱请求找回密码 | 拒绝，引导补充真实邮箱（§7.6） | 「该账号未设置可用邮箱，请先补充」 |
| 手机号 OTP 超 3 次/过期 | 拒绝并删除 OTP | 「验证码无效，请重新获取」 |
| 微信回调域名与开放平台配置不一致 | 拒绝授权，不展示入口 | 「当前域名不支持微信登录」 |
| 验证链接过期/已用 | 拒绝 | 「链接已失效，请重新发送」 |
| 登录失败 5 次 | 429（落库计数） | 「尝试过多，请稍后再试」 |
| 密码低于 12 位/命中弱口令 | 拒绝注册或改密 | 「密码至少 12 位且不能是常见弱口令」 |
| Turnstile 密钥缺失 | fail closed，503 | 「服务暂不可用」 |
| redirect_uri 不匹配 | 拒绝授权 + 审计 | 不跳转 |
| client 停用 | 拒签 + introspection inactive + 下发撤销 | 租户显示「登录暂不可用」 |
| back-channel 下发失败 | 3 次重试，仍失败记告警，靠 introspection 兜底 | 后台显示「某租户未回执」 |
| 会话已撤销但租户本地未清 | 靠 FR-C04 的 15 min 重查兜底 | 不向用户暴露 |
| 用户处于冷静期 | 禁止登录与同邮箱重注册 | 「账号正在注销流程中」 |
| 认领链接过期/已被认领 | 拒绝绑定，匿名记录不变 | 「链接已失效，请重新发送」 |
| pairwise 多域名 redirect | 注册时拒绝并标红 | 「pairwise 租户需共用同一 host+port」 |
| 缺 post-logout URI | RP-initiated 回跳被拒，后台标红 | 配置提示 |
| D1 过载 | overloaded | 「服务繁忙，请重试」 |
| 邮件发送失败 | 不阻断主流程，记日志 | 管理员可见告警 |
| CF Access 验签失败 | 403 | 「无访问权限」 |

## 十三、上线计划、依赖与验证

### 13.1 依赖评估

| 依赖 | 所属 | 状态 | 分级 | 最晚就绪 | 影响/替代 |
|---|---|---|---|---|---|
| Cloudflare Workers Paid | Cloudflare | 待确认账号 | **阻塞** | 开发启动前 | Free 10 ms CPU 不够认证负载；需压测，按 Paid 规划 |
| D1 数据库创建 | Cloudflare | 未创建 | 阻塞 | 开发启动前 | 无替代 |
| `better-auth` / `@better-auth/oauth-provider` **1.7.28** | npm | 可用 | 并行 | FR-B10 前 | 必须成套锁版本：peer 约束 `better-auth ^1.7.28`、`@better-auth/core ^1.7.28`、`better-call ~1.4.5`、`@better-fetch/fetch 1.3.3` |
| Resend API Key | 独立配置 | 待配 | 并行 | 邮件联调前 | 可暂用 TLPU 现有 key 联调，上线前独立验证发信域 |
| Turnstile 密钥 | Cloudflare | 已有（TLPU） | 可绕过 | 登录上线前 | 本期可关闭开关 |
| ~~Cloudflare Access~~ | Cloudflare | 待开通 | **可绕过** | 阶段 4 再评估 | 本期不部署；已由原生 2FA 替代（§5.6）。未来若做须验签 POC |
| 微信开放平台网站应用 + 备案回调域名 | 微信 | 未申请 | 可绕过 | 阶段 2 微信上线前 | 阻塞 FR-B40，不阻塞基础服务 DoD；未就绪时不展示微信入口 |
| 短信服务（手机号 OTP） | 第三方 | 未选型 | 可绕过 | 阶段 2 手机号上线前 | 阻塞 FR-B39，不阻塞基础服务 DoD |
| 沙箱 client + 《租户接入规范》 | campus-id | 未开始 | 阻塞 | 第二个租户接入前 | 平台交付物，非可选 |
| TLPU 租户改造 | TLPU 仓库 | 未开始 | 阻塞 | 基础服务 DoD 后 | 不影响基础服务交付 |

### 13.2 上线步骤（按层）

**阶段 1：基础服务（本期）**

1. 创建 Workers + D1，部署 Better Auth 骨架；按请求创建 auth 实例，D1 binding 直连。
2. 实现身份内核（FR-B01~B09），跑通审计与限流；压测 scrypt CPU。
3. 接入 OAuth Provider（FR-B10~B18），暴露 discovery/JWKS/UserInfo/introspection。
4. 实现租户注册配置与平台后台（FR-B19~B31），按四层权限 gate。
5. 安全与交付物（FR-B32~B36）：bootstrap、原生 2FA、账号绑定规则、密钥隔离、沙箱与规范。
6. 基础服务 DoD：第二个测试租户零改动接入 + 静态扫描无业务关键词。
7. 灰度：先内部账号与沙箱租户，再开放申请人注册。

**阶段 2：多登录标识符 + TLPU 租户业务（DoD 通过后）**

8. 实现 FR-B37~B39（三层 ID 模型、用户名、手机号 OTP）；配置短信服务。
9. 若微信开放平台应用与备案域名就绪，实现 FR-B40 微信扫码；否则跳过入口。
10. 注册 TLPU client，配置三套环境 redirect_uri。
11. 实现 FR-L01~L10，独立 `/apply/login` 与双认证共存，本地登录零改动。
12. 端到端验证 + 77/77 原样回归。

### 13.3 上线后验证清单

**基础服务**

- [ ] campus-id 自身安全测试套件全部通过
- [ ] OIDC discovery / JWKS / token / UserInfo / introspection 五端点实测
- [ ] 错误 redirect_uri 被拒；停用 client 无法签发新 token
- [ ] 封禁后 IdP 会话撤销 + 各租户会话失效，P95 ≤60 s 有实测记录
- [ ] back-channel 失败重试 3 次 + introspection 兜底实测
- [ ] 四层权限矩阵逐项验证；secret 仅显示一次、轮换后旧密钥失效
- [ ] 用户删除冷静期、墓碑、同邮箱禁重注册、租户收到 `account_deleted`
- [ ] claim 值按 client 释放且无跨租户泄露；pairwise 租户 JWT 泄露检查
- [ ] 静态扫描：平台仓库无租户业务关键词；第二个租户接入 diff = 0
- [ ] 后台 2FA（TOTP）端到端通过；未过 2FA 无法访问 `/admin/*`
- [ ] 三层 ID 模型验证：多登录标识符 → 同一 `user_id` → `sub`；`user_id` 未出现在任何 token
- [ ] 账号隐式合并被拒；同邮箱不同 provider 不自动合并；合成邮箱无法找回密码
- [ ] 后台截图与方向 A 对比确认（design skill 复核）

**TLPU 租户（阶段 2）**

- [ ] TLPU 现有 77/77 安全测试**原样通过**（本地登录零改动，作为回归基线）
- [ ] pipeline:check 222/222 等价检查通过
- [ ] 双认证共存：本地管理员与申请人各自登录互不干扰
- [ ] 认领链接一次性、过期、重复认领三种场景
- [ ] 录取不产生本地密码账号；双 schema 对齐门禁通过

## 十四、风险与遗留问题

| 编号 | 风险 | 类别 | 概率 | 影响 | 等级 | 应对 | 状态 |
|---|---|---|---|---|---|---|---|
| RK-01 | `adminCreateOAuthClient` 不校验管理员 | 安全 | 3 | 5 | 15 高 | server route + Origin + clientPrivileges + secrets 注入 | 待处理 |
| RK-02 | 邮箱必填，存量账号无邮箱无法迁移 | 数据 | 4 | 4 | 16 高 | 阶段 3 前补邮箱；本期不迁存量 | 跟踪中 |
| RK-03 | 封禁 ≤60 s 承诺在跨区/客户端离线时达不到 | 技术 | 3 | 4 | 12 中 | 不用 KV 缓存 + 3 次重试 + 15 min introspection 兜底；上线前压测校准目标值 | 跟踪中 |
| RK-04 | claim 值由租户写入造成越权污染 | 安全 | 3 | 4 | 12 中 | `user_claim_value` 按 client_id 隔离；站点管理员只能写本站；平台代码无字段名分支 | 待处理 |
| RK-05 | CF Access 与 Better Auth 双层登录兼容性未验证 | 技术 | 3 | 4 | 12 中 | **本期不用 Access**，改原生 2FA（FR-B33）；§5.6 已给出未来方案与验签要求；阶段 4 再评估 | 已降级 |
| RK-06 | Workers Paid 账号未开通 | 依赖 | 3 | 5 | 15 高 | 开发启动前确认；Free 10 ms CPU 不足以支撑 scrypt | 阻塞 |
| RK-07 | TLPU 双 schema 纪律被破坏 | 技术 | 3 | 4 | 12 中 | 不碰 students 表结构；映射显式传列名 | 跟踪中 |
| RK-08 | pairwise 密钥变更导致全部 pairwise sub 变化 | 隐私 | 2 | 5 | 10 中 | `pairwiseSecret` 一次性生成存 secrets，不进轮换计划 | 跟踪中 |
| RK-09 | 租户停用后旧会话仍可用 | 安全 | 3 | 4 | 12 中 | 停用即下发会话撤销 + introspection inactive；租户侧 15 min 重查 | 待处理 |
| RK-10 | 项目命名 `campus-id` 未确认 | 需求 | 2 | 1 | 2 低 | 暂用，可随时改名 | 已收口 |
| RK-11 | 审计日志留存与跨境合规 | 合规 | 2 | 4 | 8 中 | 留存 ≥180 天；PII 最小化；删除按 §9.4；法域适用待确认 | 跟踪中 |
| RK-12 | 多登录标识符隐式合并导致账号接管 | 安全 | 3 | 5 | 15 高 | `disableImplicitLinking: true`、`trustedProviders` 留空、仅显式 `linkSocial()` 绑定；测试用例覆盖同邮箱不同 provider | 待处理 |
| RK-13 | 微信开放平台应用/备案域名未就绪阻塞微信登录 | 依赖 | 3 | 2 | 6 低 | 微信列阶段 2；未就绪不展示入口，不阻塞基础服务 DoD | 跟踪中 |
| RK-14 | 合成邮箱被误用为找回密码或关联键 | 安全 | 3 | 4 | 12 中 | 平台标注合成邮箱并禁止其找回/关联/映射；引导用户补真实邮箱；测试覆盖 | 待处理 |

## 十五、附录

### 15.1 原型思路（线框描述）

**租户管理页**：顶部「新建租户」→ 列表（名称/域名/状态/client_id 前缀/操作）→ 详情抽屉（redirect_uri、secret 轮换、claims、sub 策略、停用/删除）。secret 仅创建时显示一次。

**用户管理页**：搜索（email/name/phone/username）→ 表（email/角色/状态/租户数/操作）→ 详情（基本信息、**已绑定登录方式列表与显式绑定/解绑入口**、合成邮箱标注、按 client 的 claim 值、会话列表、封禁/解封、改角色）。无模拟登录入口。

**审计日志页**：筛选（时间/操作人/动作/结果）→ 只读表 → 详情；`security.ban_propagated` 可展开看各租户时延。

### 15.2 需求追踪矩阵（RTM）

| 编号 | 层 | 来源 | PRD 章节 | 测试 | 状态 |
|---|---|---|---|---|---|
| FR-B01 | 基础服务 | 「应该有邮箱登录」 | 7.1 | TC-B01 | 待开发 |
| FR-B04 | 基础服务 | 「PBKDF2 1000 次偏弱」 | 7.1 | TC-B04 | 待开发 |
| FR-B05 | 基础服务 | 第 2 轮审查 P1-2 | 7.1 | TC-B05 | 待开发 |
| FR-B07 | 基础服务 | 第 2 轮审查 P0-1 + GitHub 参考 | 7.1 | TC-B07 | 待开发 |
| FR-B09 | 基础服务 | 第 2 轮审查 P0-4 | 7.1 | TC-B09 | 待开发 |
| FR-B10 | 基础服务 | 「OIDC 公共标准」 | 7.2 | TC-B10 | 待开发 |
| FR-B16 | 基础服务 | 封禁 Must + 第 2 轮 P0-1 | 7.2 | TC-B16 | 待开发 |
| FR-B17 | 基础服务 | 第 2 轮审查 P0-2 | 7.2 | TC-B17 | 待开发 |
| FR-B22 | 基础服务 | 租户停用下发（第 2 轮 P1-7） | 7.3 | TC-B22 | 待开发 |
| FR-B25 | 基础服务 | `adminCreateOAuthClient` 红线 | 7.3 | TC-B25 | 待开发 |
| FR-B29 | 基础服务 | 审计留存（第 2 轮 P1-8） | 7.4 | TC-B29 | 待开发 |
| FR-B32 | 基础服务 | 首个管理员引导（第 2 轮 P1-5） | 7.5 | TC-B32 | 待开发 |
| FR-B33 | 基础服务 | CF Access POC（第 2 轮 P1-6） | 7.5 | TC-B33 | 待开发 |
| FR-B35 | 基础服务 | 「平台代码零改动」 | 7.5 | TC-B35 | 待开发 |
| FR-B33 | 基础服务 | 第 3 轮：CF Access 不必须，改原生 2FA | 7.5 | TC-B33 | 待开发 |
| FR-B37 | 基础服务 | 第 3 轮：三层 ID 模型 | 7.6 | TC-B37 | 待开发 |
| FR-B40 | 基础服务 | 第 3 轮：微信登录（阶段 2） | 7.6 | TC-B40 | 待开发 |
| FR-C03 | 通用契约 | 机密客户端 + 不落 token | 7.7 | TC-C03 | 待开发 |
| FR-C04 | 通用契约 | 第 2 轮审查 P0-1 | 7.7 | TC-C04 | 待开发 |
| FR-L01 | TLPU 业务 | 第 2 轮审查 P0-3 | 7.8 | TC-L01 | 待开发 |
| FR-L02 | TLPU 业务 | 双认证共存 | 7.8 | TC-L02 | 待开发 |
| FR-L04 | TLPU 业务 | 申请人查状态 | 7.8 | TC-L04 | 待开发 |
| FR-L06 | TLPU 业务 | 录取身份分裂 | 7.8 | TC-L06 | 待开发 |

### 15.3 参考材料

- Better Auth 官方文档：`/docs/plugins/oauth-provider`（provider 配置、pairwise、loginPage）、`/docs/plugins/admin`、`/docs/concepts/session-management`、`/docs/authentication/email-password`、`/docs/concepts/users-accounts`（`validateUserInfo`、hard delete）、`/docs/concepts/rate-limit`（查证 2026-11-28）
- npm registry（2026-11-28）：`better-auth` / `@better-auth/oauth-provider` 均 **1.7.28**；后者 peer 约束 `better-auth ^1.7.28`、`better-call ~1.4.5`、`@better-fetch/fetch 1.3.3`
- Better Auth 多登录标识符：`/docs/plugins/username`、`/docs/plugins/phone-number`、`/docs/authentication/wechat`、`/docs/concepts/users-accounts`（`accountLinking`、`linkSocial`）、GitHub `packages/core/src/social-providers/wechat.ts`（`accountSubject: profile.unionid || profile.openid`、`createPlaceholderEmail`）（查证 2026-11-28）
- Cloudflare D1 官方限制：`/d1/platform/limits`（更新 2026-10-30）
- Cloudflare Access 验签：`/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json`（更新 2026-11-17）
- GitHub 参考：`zpg6/better-auth-cloudflare`、`better-auth/demo/oidc-client`、`ifindev/fullstack-next-cloudflare`、`FlareStarter/flarestarter`；CF Access 双层：`forge-arcana/better-auth-pages-gate`、`every-app/every-app`（cloudflare-access 插件）、`PiluVitu-Dev`（从 Access 迁回 Better Auth 实战记录）（查证 2026-11-28）
- 现有项目：`taylor-polytechnic-university` 的 `functions/api/applications.js`、`functions/_shared/enroll.js`、`schema.sql`
- 设计 skill：已装 `oil-ui`（v0.34.9）、`frontend-design`（均 MIT）

### 15.4 存量迁移方案模板（后续阶段用，本期不执行）

| 环节 | 内容 |
|---|---|
| 对象 | `admin_users`（Super Admin/Editor/Student）、`students.email`、`applications.data.c1` |
| 前置 | 基础服务 DoD 通过 + TLPU 接入稳定 30 天 + 补邮箱策略确认 |
| 映射 | 学生按 `students.email` 匹配 user，写 `user_claim_value`；管理员按 role 映射到 `admin`/`operator`/`auditor` |
| 冲突 | 邮箱重复挂起人工核对，不自动合并；无邮箱暂不迁移，保留本地登录 |
| 双写 | 新注册直接进中央库；存量双端并行 30 天 |
| 回退 | 保留 `admin_users` 只读快照；TLPU 保留 local provider 开关，一键回切 |
| 验收 | 抽 20 个存量账号登录成功；角色映射正确率 100% |

### 15.5 需求变更评估表与评审决策

| 来源 | 时间 | 原始诉求 | 影响 | 结论 |
|---|---|---|---|---|
| 用户 | 2026-11-28 | 独立项目 + 完善后台 | 范围从 M1 扩到完整基础服务 | 采纳 |
| 用户 | 2026-11-28 | 多机构与联名登录 | 新增通用化配置与 sub 策略 | 采纳 |
| 用户 | 2026-11-28 | 合并 PRD + 可装 skill | 收口四项待定 | 采纳 |
| **用户** | **2026-11-28** | **拆基础服务与业务，基础服务先行，TLPU 为第一个租户单独定义** | **架构重构：v2.0 分层，需求独立编号** | **采纳，v2.0 落地** |
| **用户** | **2026-11-28** | **CF Access 是否必须；多登录标识符与唯一识别逻辑** | **FR-B33 改原生 2FA；新增 FR-B37~B40 与三层 ID 模型** | **采纳，v2.1 落地** |

**第 2 轮评审反馈决策表**

| 编号 | 反馈 | 决策 | 理由 | 落点 |
|---|---|---|---|---|
| D-07 | 封禁 Must 无可测时延、与不落 token 冲突 | 采纳：FR-B16 + FR-C04 定 15 min 重查，SLA P95 ≤60 s；不用 KV 缓存 | GitHub 参考证明 KV 最终一致会绕过撤销；D1 才是真相源 | §5.5、FR-B07/16、FR-C04 |
| D-08 | claim policy 无数据源 | 采纳：新增 `user_claim_value(user_id, client_id, claim_name, value, source)` | 有策略无值无法签发；按 client 隔离防越权 | FR-B17、§10.1 |
| D-09 | TLPU 双认证共存与 77/77 冲突 | 采纳：申请人独立 `/apply/login`，本地登录零改动 | 满足「77/77 原样通过」；业务层与基础服务解耦 | FR-L01/02、§13.2 |
| D-10 | hard delete 与「已删除状态」矛盾 | 采纳：30 天冷静期 + email 哈希墓碑 + `account_deleted` 通知 | 防孤儿映射与邮箱接管；Better Auth deleteUser 为 hard delete | FR-B09、§9.4 |
| D-11 | 密码策略缺失 | 采纳：12–128 位 + top-1000 弱口令黑名单 | Better Auth 有 `minPasswordLength`/`maxPasswordLength`，需显式配置 | FR-B01 |
| D-12 | 邮箱域名策略缺失 | 采纳：`user.validateUserInfo` 按 client 白名单，未配则放行 | 跨机构场景需要；保留接入灵活性 | FR-B05 |
| D-13 | §9.2 仍有 refresh_token | 采纳：删除；机密客户端不落 token | 与 FR-C03 一致 | §9.1 |
| D-14 | 依赖版本过期 | 采纳：锁 1.7.28 成套 + peer 约束 | 2026-11-28 npm 实测 | §13.1 |
| D-15 | issuer/环境/首个管理员空白 | 采纳：discovery issuer + 三套环境 + CLI bootstrap | 联调阻塞项 | FR-B32、FR-B36 |
| D-16 | CF Access 无技术方案 | **v2.1 改判：本期不用 CF Access**，改原生 2FA（原 D-04 的补偿理由已被原生 2FA 消掉） | GitHub 调查显示双层认证要自写插件、且整包域名会导致 OIDC 死锁；平台自身即 IdP，再叠一层是反模式 | FR-B33、§5.6、RK-05 |
| D-17 | 站点停用未清会话 | 采纳：停用即下发撤销 | 防旧会话继续服务 | FR-B22 |
| D-18 | 合规只到声明层 | 采纳：留存 ≥180 天、PII 清单、墓碑哈希 | 无限期留存反而违规 | FR-B29、§11.2、RK-11 |

**第 3 轮评审反馈决策表（2026-11-28）**

| 编号 | 反馈 | 决策 | 理由 | 落点 |
|---|---|---|---|---|
| D-19 | CF Access 与 Better Auth 双层是否必须 | **不必须，本期不用**；改原生 2FA；Access 降为未来可选 | 原补偿理由（无 2FA）已被原生 2FA 消掉；GitHub 实战证明整包域名会让 `/api/auth/*` 死锁；平台自身即 IdP | §5.6、FR-B33、RK-05 |
| D-20 | 多登录标识符的唯一识别是否为 `user_id` | **采纳三层 ID 模型**：登录标识符 → `user_id` → `sub`；`user_id` 永不对外 | Better Auth 用 `account` 表把多标识符绑到同一 user；对外只签 `sub` 才能保持 pairwise 隔离 | §三、FR-B37、§9.1 |
| D-21 | 是否本期实现用户名/手机号/微信 | **框架与规则本期，具体方式阶段 2** | 微信依赖开放平台应用与备案域名；短信服务未选型；均不阻塞基础服务 DoD | §5.3、FR-B38~B40、§13.1 |
| D-22 | 账号合并策略 | 采纳 `disableImplicitLinking: true`、`trustedProviders` 留空、仅显式绑定 | 同邮箱隐式合并是账号接管入口；微信无真实 email，更不能按邮箱合并 | FR-B37、§8.2、§11.2、RK-12 |
| D-23 | 登录能力归属 | 采纳集中在平台层，租户端不自建登录 | 否则每个租户要各自配微信应用/域名备案，违反 FR-B35 零改动 | §4.2、§7.6、FR-B40 |

### 15.6 需求评审检查清单（出稿自评）

| 检查项 | 结果 | 说明 |
|---|---|---|
| 15 段结构齐全 | ✅ | 一至十五齐全 |
| 功能需求逐条编号 + GWT | ✅ | FR-B01~B40、FR-C01~C08、FR-L01~L10 共 58 条全部有 GWT |
| 分层清晰 | ✅ | 基础服务 / 通用契约 / 租户业务三层独立编号与验收 |
| 方案对比 + 演进路径 | ✅ | §5.1~§5.6，阶段按层；含 CF Access 兼容性调查 |
| 依赖三档 + 最晚时限 | ✅ | §13.1，CF Access/微信/短信均降级为可绕过 |
| 最小数据能力 | ✅ | §10.5 |
| 变更评估表 + 评审决策 | ✅ | §15.5，第 2 轮 12 条 + 第 3 轮 5 条决策留痕 |
| 存量迁移模板 | ✅ | §15.4 |
| 无模糊词 | ✅ | 数值均标口径或估算 |
| 外部事实可追溯 | ✅ | 版本、D1 限制、KV 风险、GitHub 参考均标查证来源 |
| 合规声明 | ✅ | §15.7 |

### 15.7 合规声明

本方案为产品设计参考，具体实施请结合合规与法务要求确认。涉及个人信息（邮箱、姓名、手机号、IP、UA）的存储、留存与跨境传输，需按适用法域（含数据主体所在地）完成告知同意、最小化采集与留存清理设计。微信登录还涉及第三方（微信开放平台）数据共享，需在用户告知中单列。

> v1.x（v1.0 / v1.1 / v1.2 / v1.3）与 v2.0 历史版本全部保留在同目录，供追溯。

# 中央身份平台（Campus ID）PRD v1.0

## 一、文档信息

| 项 | 内容 |
|---|---|
| 文档版本 | v1.1（初稿，待评审） |
| 作者 | 司南（资深产品经理 Agent） |
| 创建日期 | 2026-11-28 |
| 项目名称 | Campus ID（假设名，待确认；目录 `campus-id/`） |
| 项目定位 | 独立项目，为若干高校站点提供统一身份服务；TLPU 为第一个接入应用 |
| 变更记录 | v1.0 初稿：确立邮箱登录 + OIDC 公共标准 + 完善后台三大支柱；v1.1 拆分平台/客户端职责（§4.4），新增 FR-35~38 客户端必做项，RTM 加归属列 |
| 评审记录 | 第 0 轮：未评审 |

> 本 PRD 中所有外部产品能力描述来自 Better Auth 官方文档、Cloudflare D1 官方文档（查证时间 2026-11-28）。项目内部事实来自 `taylor-polytechnic-university` 仓库代码。

## 二、背景与目标

### 2.1 背景

1. TLPU 现有「个人申请入学」功能为匿名提交（`POST /api/applications`，Turnstile 保护），申请人邮箱存于 `applications.data.c1` 的 JSON blob 中，无身份记录，无法查询申请状态。
2. 学生账号由管理员在录取时通过 `enrollStudent()` 创建：用户名 = 学号，临时密码 + `must_change_password=1`；身份行存于 `admin_users`，role 为 `Student`。
3. 站内身份体系为自制 PBKDF2（SHA-512，1,000 次迭代）+ 不透明 token，且 `admin_users` 表混装管理员与学生。
4. 规划中的多站点场景（2–10 个）会使「每站自建登录」成为重复成本，且无法跨站单点登录、无法集中封禁。

### 2.2 要解决的问题

| 问题 | 现状 | 目标 |
|---|---|---|
| 申请人无身份 | 匿名申请，只有确认邮件 + Application ID | 邮箱注册/验证后可追踪申请状态 |
| 身份体系重复 | 每站一套用户名密码 | 一处注册，多站登录 |
| 密码算法偏弱 | PBKDF2 1,000 次（OWASP 现建议 SHA-512 220,000 次） | scrypt（Better Auth 默认） |
| 无法集中管控 | 封禁需逐站操作 | 中央封禁，所有站点立即失效 |
| 账号类型混杂 | `admin_users` 混装管理员与学生 | 身份归中央，角色归各站 |

### 2.3 成功指标（含口径与来源）

| 指标 | 定义 | 目标值 | 口径/来源 |
|---|---|---|---|
| 邮箱验证完成率 | 完成邮箱验证用户数 ÷ 提交注册数 | ≥ 70%（估算，无历史基线） | 中央库 `verification` 表 + 注册事件埋点 |
| 登录成功率 | 成功登录数 ÷ 登录尝试总数 | ≥ 95%（估算） | 中央审计日志 `auth.login_success` / `auth.login_failed` |
| 站点接入周期 | 从在后台创建 client 到该站完成首次 SSO 的耗时 | ≤ 1 人日（估算） | 站点上线记录 |
| 跨站 SSO 使用率 | 使用同一身份登录 ≥2 个站点的用户 ÷ 活跃用户 | ≥ 30%（第 6 个月，估算） | 按 `sub` 聚合的跨 client 登录埋点 |

> 以上目标值均为**估算**，标注口径为「估算」，上线后 30 天用实测数据校准。无历史基线，不虚构数据。

## 三、名词与术语定义

| 术语 | 定义 |
|---|---|
| IdP | Identity Provider，身份提供者；本项目中的中央 Better Auth 实例 |
| SP / Client | Service Provider / OAuth Client，接入身份平台的应用站点（如 TLPU） |
| OIDC | OpenID Connect，基于 OAuth 2.1 的身份层协议；本项目的**公共标准** |
| Better Auth | 开源 TypeScript 认证框架；本项目的**实现**，非标准 |
| sub | OIDC subject，用户在 IdP 的唯一标识；跨站稳定的用户主键 |
| claim | OIDC token 中的用户属性声明，如 `email`、`student_id` |
| JWKS | JSON Web Key Set，IdP 公开的验签公钥集合 |
| PKCE | Proof Key for Code Exchange，授权码防拦截机制；RFC 7636 |
| 站点本地会话 | 各 SP 自行签发的会话，与 IdP 会话解耦 |
| 统一身份 | 中央库中的 `user` 记录，以 email 为登录标识 |
| 业务身份 | 各站自己的用户映射，如 TLPU 的 `students.userId` |

## 四、需求范围

### 4.1 本期包含（Must）

- 独立项目仓库/目录，Cloudflare Workers + D1 部署
- 邮箱注册、邮箱验证、密码登录、找回密码（Better Auth `emailAndPassword`）
- OIDC/OAuth 2.1 Provider：授权码 + PKCE、JWKS、discovery、UserInfo、ID token、RP-initiated + back-channel logout
- 后台管理 5 模块：站点管理、用户管理、审计日志、会话与授权、总览
- 三层权限模型：Super Admin / Operator / Auditor
- TLPU 作为第一个接入应用：OIDC client 注册 + 登录页改造
- 申请人邮箱登录（新申请走注册后提交；存量申请不强制迁移）
- 审计日志：所有管理动作留痕

### 4.2 本期不包含（Won't，明确写出）

- 存量 `admin_users` / `students` 账号的批量迁移（列为 v1.1）
- 学生由学号登录改为邮箱登录（保留学号作为 `additionalField`，本期不改登录方式）
- 动态客户端自助注册（2–10 站由管理员后台注册即可）
- 社交登录（Google/GitHub 等）
- 多因素认证（2FA）、Passkey（列为 v1.2）
- 计费、订阅、多租户组织（organization 插件）
- 管理后台的 UI 组件库重构（沿用现有设计语言，见 §8.4）

### 4.3 边界声明

- 身份归中央，授权归各站：IdP 只回答「你是谁」，各站自行决定「你能做什么」。
- 不做按 email 的隐式账号关联：邮箱匹配不得自动接管站点已有账号（防越权）。
- 不做全局登出：各站本地会话独立，IdP 登出不自动结束各站会话（本期设计取舍）。

### 4.4 职责拆分总表（平台 vs 客户端网站）

> 本节是全文的归属单一事实源；§7 功能需求按此表标注 [平台]/[客户端]。

| 能力域 | 平台 Campus ID 负责 | 客户端网站（TLPU 等）负责 |
|---|---|---|
| **身份库** | 统一 user 表、email 主键、scrypt 哈希、邮箱验证、找回密码、头像/姓名 | 不存密码；只存 `sub → 本地用户` 映射（如 `students.userId`、`applications.user_id`） |
| **登录与同意** | 登录页、注册页、同意页、账号选择页、授权请求签名 query | 提供「登录」入口跳转 IdP；回调页处理 code/state/iss |
| **令牌** | 签发 ID token / access token / refresh token；JWKS 公钥；吊销与 introspection | 用 JWKS 验签 ID token，校验 state/nonce/iss/aud/exp；换取 token；**禁止**把 IdP token 当本站会话 |
| **会话** | IdP 会话（7 天）、撤销、impersonation、back-channel logout | 自建本站会话（透传 opaque token 或 cookie）；本站登出只清本站 |
| **授权/RBAC** | 全局身份状态：banned、email_verified、全局 role | 本站权限矩阵（TLPU 的 `Super Admin/Editor/Student` + 13 权限点）；菜单与数据可见性 |
| **业务数据** | 不存任何站点业务数据 | applications、students、news、credentials 等全部留本站 D1 |
| **管理后台** | 站点注册/停用/secret 轮换、用户封禁/改角色、审计、总览 | 本站现有后台（内容管理、入学审核、证书印章）**不动** |
| **审计** | 平台侧管理动作审计 | 本站业务动作审计（沿用 `audit_log`） |
| **基础设施** | Workers + D1 + R2(可选) + Turnstile + Resend + 限流 + 签名密钥 | 本站托管、D1、Turnstile、Resend（业务邮件） |
| **客户端接入** | 提供 discovery、SDK 文档、client 注册后台、沙箱环境 | 注册 client、保管 secret、实现 OIDC client、端到端自测 |

**三方交界处的明确责任：**

| 交界场景 | 平台做什么 | 客户端做什么 |
|---|---|---|
| 用户注册 | 创建身份、发验证信 | 提交申请时引导注册；不自建注册逻辑 |
| 用户登录 | 验密码、签发 token | 发起授权请求、验签、建本地会话 |
| 封禁用户 | 拒绝登录 + 撤销 IdP 会话 + back-channel 通知 | 收到通知后清本地会话；敏感操作前可调用 introspection |
| 用户删除 | hard delete user 记录 | 本站业务数据保留或按策略归档（**平台不得级联删站点业务数据**） |
| 改邮箱 | 更新 email、重新验证 | 通过 `sub` 保持映射不变；**禁止**用 email 作为关联键 |
| 站点停用 | 新 token 拒签、introspection 报 inactive | 本地验签若用 JWT，必须额外查 client 状态才能即时切断 |
| 申请入学 | 不介入 | 匿名提交保持；已登录用户写 `user_id = sub` |

## 五、方案对比与选型说明

### 5.1 候选方案

| 方案 | 思路 | 成本 | 复杂度 | 体验 | 风险 | 上线速度 |
|---|---|---|---|---|---|---|
| A. Better Auth + OAuth Provider（推荐） | 中央一个 Better Auth 实例作 IdP，各站 OIDC client | 低 | 中 | 好 | 中 | 快 |
| B. 自建 OIDC Server | 手写 OAuth 2.1 全套 | 高 | 高 | 好 | 高（密码学自研风险） | 慢 |
| C. Keycloak 自建 | 成熟 IdP，Java 栈 | 中 | 高 | 中 | 中 | 中 |
| D. 托管服务（Clerk/Auth0） | 省运维 | 低 | 低 | 好 | 高（数据外置 + 按用户计费） | 快 |

### 5.2 推荐结论

**选方案 A。** 理由：

1. Better Auth 原生 D1 绑定（v1.5+），无需 ORM adapter；与现有 Cloudflare 技术栈一致。
2. OAuth Provider 插件是**生产级完整实现**：PKCE 默认强制（仅 S256）、JWKS、RFC 8414 discovery、DPoP、token introspection/revocation、back-channel logout。
3. 用户数据留在自己的 D1，无 per-user 成本。
4. 团队已有 TypeScript 代码库，认证配置可作为代码审查。

不选 B：自研密码学风险高，与「不引入半成品 JWT 验签」的既有工程纪律冲突。
不选 C：引入 Java 栈，与现有技术栈不匹配，运维成本高。
不选 D：身份数据外置，不符合数据主权要求；按用户计费长期成本不可控。

### 5.3 演进路径

| 阶段 | 内容 | 触发条件 |
|---|---|---|
| 本期 v1.0 | 邮箱登录 + OIDC Provider + 完善后台 + TLPU 接入 | 已确认 |
| v1.1 | 存量账号迁移（学生按 email 映射，管理员按 role 映射） | v1.0 稳定运行 30 天，SSO 成功率 ≥95% |
| v1.2 | 2FA、Passkey | 出现合规要求或用户反馈 |
| v1.3 | 动态客户端注册、Organization 多租户 | 站点数 >10 或需自助接入 |

## 六、用户角色与使用场景

### 6.1 角色画像

| 角色 | 身份背景 | 核心目标 | 能力水平 | 典型痛点 |
|---|---|---|---|---|
| Super Admin | 平台负责人 | 管控全部站点与账号 | 熟练 | 误操作无追溯 |
| Operator | 日常运维 | 处理账号封禁、查询会话 | 熟练 | 权限过大导致误操作 |
| Auditor | 审计/合规 | 只读查证 | 一般 | 看不到关键日志 |
| 申请人 | 新申请入学者 | 提交申请并追踪状态 | 新手 | 提交后无反馈 |
| 学生（存量） | 已录取在读 | 登录门户 | 新手 | 学号登录记忆负担 |
| 站点开发者 | 接入方技术对接 | 完成 OIDC 对接 | 熟练 | 文档不清、调试困难 |

> 画像基于用户提供信息与现有代码推断，标注为「待确认假设」的部分：申请人是否必须通过邮箱追踪状态。

### 6.2 核心用户故事

```
作为申请人，我想要用邮箱注册并登录，以便提交申请后随时查看审核状态。
  验收：Given 未提供邮箱，When 提交申请，Then 系统提示"创建账号以追踪状态"但允许匿名提交；
        Given 已注册用户，When 登录后提交申请，Then 申请记录自动关联该用户 sub。

作为 Super Admin，我想要在后台注册接入站点，以便新网站能接入统一登录。
  验收：Given 管理员 session，When 在站点管理创建 client 并填写 redirect_uri，
        Then 系统返回 client_id 与 client_secret，且 secret 仅显示一次。

作为 Operator，我想要封禁某用户，以便立即阻止其登录所有站点。
  验收：Given 用户存在，When 执行封禁，Then 该用户登录被拒且所有 session 被撤销。

作为 Auditor，我想要查看操作日志，以便追溯是谁改了权限。
  验收：Given 只读角色，When 访问审计页，Then 可查看全部日志但无任何操作按钮。
```

## 七、功能需求

> 状态词约定：必须（shall）/ 应该（should）/ 可以（may）/ 禁止（must not）。
>
> **归属标注**：每条需求前的 `[平台]` 由 Campus ID 实现，`[客户端]` 由接入站点（TLPU 等）实现。归属以 §4.4 职责拆分总表为准。

| 需求段 | 归属 | 实现方 |
|---|---|---|
| FR-01 ~ FR-07 | [平台] | Campus ID |
| FR-08 | [客户端] | TLPU（写 `applications.user_id`） |
| FR-09 ~ FR-30 | [平台] | Campus ID（FR-14/15 需客户端配合消费 logout 通知） |
| FR-31 ~ FR-38 | [客户端] | TLPU 及后续接入站点 |

### 7.1 身份与登录（FR-01 ~ FR-08）

| 编号 | 需求描述 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-01 | 系统必须支持邮箱 + 密码注册 | Must | Given 未注册邮箱，When 提交合法密码，Then 创建 user 并发送验证邮件 |
| FR-02 | 系统必须支持邮箱验证 | Must | Given 未验证用户，When 点击验证链接，Then `emailVerified` 置真；未验证用户禁止登录（可配置） |
| FR-03 | 系统必须支持找回密码 | Must | Given 已注册邮箱，When 请求重置，Then 发送重置邮件；重置成功后**撤销其他所有 session** |
| FR-04 | 登录密码必须采用 scrypt 哈希 | Must | Given 新用户注册，When 写入数据库，Then `account` 表密码为 scrypt 哈希，非 PBKDF2 |
| FR-05 | 系统必须支持 Turnstile 人机验证（可选开关） | Should | Given 开启 Turnstile，When 未通过验证，Then 登录拒绝；密钥缺失时 fail closed |
| FR-06 | 会话默认有效期必须为 7 天，可配置 | Must | Given 默认配置，When 登录成功，Then session `expiresAt` = 当前时间 + 7 天 |
| FR-07 | 系统必须支持登录失败限流 | Must | Given 同一 IP 连续失败 5 次（估算阈值），When 第 6 次尝试，Then 返回 429，按 client_id 分桶计数 |
| FR-08 | **[客户端]** 申请人账号与申请记录关联 | Must | Given 已登录申请人，When 提交申请，Then TLPU 侧 `applications` 新增 `user_id` 字段写入 `sub`（平台不参与） |

### 7.2 OIDC Provider（FR-09 ~ FR-16）

| 编号 | 需求描述 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-09 | 系统必须暴露 OIDC discovery 文档 | Must | Given IdP 部署完成，When 请求 `/.well-known/openid-configuration`，Then 返回包含 issuer/authorization_endpoint/token_endpoint/jwks_uri 的 JSON |
| FR-10 | 授权端点必须支持 authorization code + PKCE | Must | Given 公共客户端，When 发起授权请求，Then 无 `code_challenge` 时拒绝；仅接受 S256 |
| FR-11 | 系统必须提供 JWKS 端点 | Must | Given IdP 部署完成，When 请求 JWKS，Then 返回可验签的公钥集合 |
| FR-12 | 系统必须签发 ID token 与 UserInfo | Must | Given 授权成功，When 客户端调用 UserInfo，Then 返回 `sub`、`email`、`email_verified` |
| FR-13 | 系统必须支持按 client 的 redirect_uri 精确匹配 | Must | Given 已注册 client，When redirect_uri 不完全匹配，Then 拒绝授权 |
| FR-14 | 系统必须支持 RP-initiated logout | Should | Given 用户在 SP 发起登出，When SP 跳转 IdP end_session，Then IdP 会话结束 |
| FR-15 | 系统必须支持 back-channel logout | Should | Given 管理员撤销用户会话，When 已配置 back-channel，Then 通知所有已授权 client |
| FR-16 | 系统必须支持 `student_id` 自定义 claim | Should | Given 用户有 `studentId` 扩展字段，When 签发 ID token，Then claims 中包含 `student_id` |

> **安全红线**：`adminCreateOAuthClient` / `adminUpdateOAuthClient` 官方明确「不检查用户是否为管理员」。系统必须将其置于仅管理员可达的 server route，且先验 `Origin`；必须配置 `clientPrivileges` 限制 `create` 动作，禁止开放注册。

### 7.3 后台管理（FR-17 ~ FR-30）

| 编号 | 需求描述 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-17 | 总览页必须展示核心指标 | Must | Given 有数据，When 访问总览，Then 显示用户数、站点数、今日登录数、失败率 |
| FR-18 | 站点列表必须支持查看/编辑/停用/删除 | Must | Given 管理员，When 停用站点，Then 该站点无法获取新 token，introspection 报 inactive |
| FR-19 | 创建站点必须一次性显示 client_secret | Must | Given 创建 confidential client，When 创建成功，Then 界面显示 secret 并提示「仅此一次显示」 |
| FR-20 | 轮换 secret 必须立即使旧 secret 失效 | Must | Given 已轮换，When 用旧 secret 请求 token，Then 返回 401 |
| FR-21 | 用户列表必须支持搜索/过滤/分页 | Must | Given 用户数 >100，When 按 email 搜索，Then 返回匹配结果及 total/limit/offset |
| FR-22 | 用户详情必须支持封禁/解封/改角色/删除 | Must | Given 封禁用户，When 该用户尝试登录，Then 拒绝并撤销其所有 session |
| FR-23 | 用户详情必须支持查看与撤销会话 | Must | Given 用户有活跃会话，When 撤销全部，Then 所有设备被登出；cookieCache 有效期内可能有延迟，界面需提示 |
| FR-24 | 系统必须支持模拟登录（impersonation） | Should | Given Super Admin，When 模拟用户，Then 全页面显示醒目横幅；默认禁止模拟其他管理员 |
| FR-25 | 系统必须记录审计日志 | Must | Given 任一管理动作，When 执行成功或失败，Then 写入 `audit_log`（操作人、动作、对象、时间、结果） |
| FR-26 | 审计日志必须只读 | Must | Given Auditor 或任意角色，When 访问审计页，Then 无任何编辑/删除入口 |
| FR-27 | consent 全局查询必须自建 | Should | Given 需查看某用户对所有站点的授权，When 官方 consent API 仅支持当前用户，Then 通过自建查询读取 |
| FR-28 | 权限必须三层模型 | Must | Given Operator，When 尝试轮换 secret 或模拟登录，Then 403；Auditor 仅可 GET |
| FR-29 | 危险操作必须二次确认 | Must | Given 删除站点/删除用户/轮换 secret/封禁/模拟，When 点击，Then 弹出确认对话框 |
| FR-30 | 后台必须支持按站点查看 SSO 用量 | Should | Given 多站点，When 查看站点详情，Then 显示该 client 的 token 签发数（近 30 天） |

### 7.4 客户端网站侧（FR-31 ~ FR-38）—— TLPU 为首个示例

> 本节全部为 **[客户端]** 职责，在 TLPU 仓库实现，平台仅提供 discovery/JWKS 与后台注册能力。

| 编号 | 需求描述 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-31 | **[客户端]** 在平台后台注册为 OIDC client | Must | Given 管理员在平台创建 client，When 配置 TLPU 域名与 callback，Then 授权码流程端到端通过（注册动作在平台，配置权在平台管理员） |
| FR-32 | **[客户端]** 登录入口必须跳转 IdP | Must | Given 用户点击登录，When 跳转 IdP authorize，Then 携带 state + PKCE challenge + client_id；登录后携 code/state/iss 回跳 |
| FR-33 | **[客户端]** 必须自行验签并建立本地会话 | Must | Given 收到 code，When 换取 token，Then 用 JWKS 验签 ID token（校验 state/nonce/iss/aud/exp），建立 TLPU 本地会话 |
| FR-34 | **[客户端]** 申请人提交后必须引导创建账号 | Should | Given 匿名提交成功，When 显示确认页，Then 提供「创建账号追踪状态」入口，不强制 |
| FR-35 | **[客户端]** 禁止在站点库存 IdP 密码或 token | Must | Given OIDC 登录完成，When 检查 TLPU 数据库，Then 无 password_hash、无 access_token 落库；仅存 `sub` 映射 |
| FR-36 | **[客户端]** 必须以 `sub` 为账号关联键 | Must | Given 用户改邮箱，When 再次登录 TLPU，Then 仍映射到同一本地用户；禁止按 email 隐式关联 |
| FR-37 | **[客户端]** 本站 RBAC 必须保持独立 | Must | Given 中央用户为普通身份，When 在 TLPU 访问后台，Then 仍按 TLPU 的 13 权限点判定；IdP 不授予站点角色 |
| FR-38 | **[客户端]** 必须处理 logout 与封禁通知 | Should | Given 收到 back-channel logout 或封禁事件，When 处理请求，Then 清除 TLPU 本地会话；敏感操作前可调用 introspection |

## 八、非功能需求

### 8.1 性能

| 项 | 指标 | 口径 |
|---|---|---|
| 登录 P95 延迟 | ≤ 800 ms | Cloudflare Workers 全球边缘，实测 |
| OIDC discovery 响应 | ≤ 200 ms | 边缘缓存 |
| 后台列表首屏 | ≤ 1.5 s | 1000 条记录分页 |
| D1 查询次数 | 单次 Worker 调用 ≤ 1000（Paid） | Cloudflare 官方限制 |
| 单库容量 | ≤ 10 GB | Cloudflare D1 Paid 上限 |

### 8.2 安全

- 密码哈希：scrypt（Better Auth 默认，OWASP 推荐 Argon2id 不可用时的选择）
- 传输：全站 HTTPS（Cloudflare 默认）
- Token：access token 默认 JWT（RFC 9068），支持 DPoP（RFC 9449）
- CSRF：所有管理端点校验 `Origin`
- `adminUserIds`：绕过数据库角色，必须当作生产密钥管理，禁止写入代码库
- 密钥轮换：支持非破坏性 secret 轮转（v1.5+），不使现有 session 失效
- 审计：所有管理动作留痕，不可删除

### 8.3 可用性 / 兼容

- 服务可用性目标：99.9%（Cloudflare Workers SLA）
- 浏览器：Chrome / Safari / Edge 最近两个大版本
- 无障碍：关键操作键盘可达，文字对比度符合 WCAG AA

### 8.4 界面设计约束（沿用既有设计系统）

- 复用现有组件登记（`components/ui/_registry.md`）与同类后台模块；禁止新增渐变、`rounded-lg`、indigo 等系统外语言。
- 沿用：白底 + `border border-gray-200` + `border-l-4 border-tpu-*` + `rounded-sm` + `shadow-sm`；按钮用 `Button.tsx`。
- 配色走主题系统（`lib/config.ts` → `defaultConfig.theme.colors` + CSS 变量 + Tailwind 映射），禁止写死 HEX。
- 新增共享组件必须登记 Consumers。
- 改完用真实浏览器截图与同类模块并排对比验证，不能只靠代码检查或单测。

## 九、业务流程与状态流转

### 9.1 申请人注册与申请流程

```
匿名访问 → 填写申请 → 提交（Turnstile）→ 确认页提示"创建账号追踪状态"
                                    ↓
                         邮箱注册 → 邮箱验证 → 登录
                                    ↓
                         提交申请（已登录）→ applications.user_id = sub
                                    ↓
                         状态流转：Pending → Reviewing → Enrolled / Rejected
```

### 9.2 OIDC 授权码流程（PKCE）

```
[客户端] SP 生成 code_verifier → 跳转 /oauth2/authorize（code_challenge=S256）
    → [平台] IdP 检查 session：无 → loginPage；需同意 → consentPage
    → [平台] 签名 oauth_query 传递 → 回调 SP redirect_uri（code/state/iss）
    → [客户端] SP POST /oauth2/token（code + verifier）→ 获取 access_token + ID token + refresh_token
    → [客户端] SP 用 JWKS 验签 → 建立本地会话
```

> 责任分界：平台负责签发与验签公钥，**不负责**客户端如何保存会话；客户端负责验签与本地会话，**不得**把 IdP token 直接当本站会话使用。

### 9.3 站点（OAuth Client）状态机

| 状态 | 触发事件 | 目标状态 | 允许操作 |
|---|---|---|---|
| 未注册 | 管理员创建 | Active | 编辑、查看 |
| Active | 管理员停用 | Disabled | 恢复、删除 |
| Active | 管理员删除 | Deleted | 无 |
| Disabled | 管理员恢复 | Active | 编辑、删除 |
| Disabled | 轮换 secret | Disabled | 重新启用后新 secret 生效 |

> 停用后：新 token 拒绝，introspection 报 inactive；已签发 JWT 仍有效至过期。若 SP 本地验签需即时切断，必须额外检查 client 状态。

### 9.4 用户状态机

| 状态 | 触发 | 目标 | 说明 |
|---|---|---|---|
| 未验证 | 邮箱验证 | 已验证 | 未验证是否可登录由配置决定 |
| 已验证 | 封禁 | 已封禁 | 撤销全部 session |
| 已封禁 | 解封 | 已验证 | 需重新登录 |
| 任意 | 删除 | 已删除 | hard delete，级联 session/account |

## 十、数据与埋点需求

### 10.1 核心数据表（Better Auth 自动生成）

| 表 | 用途 | 关键字段 |
|---|---|---|
| `user` | 统一身份 | id, email, emailVerified, name, role, banned, banReason, banExpires, studentId（扩展） |
| `session` | 会话 | id, token, userId, expiresAt, ipAddress, userAgent, impersonatedBy |
| `account` | 凭证 | userId, providerId=credential, 密码哈希（scrypt） |
| `verification` | 验证令牌 | identifier, value, expiresAt |
| OAuth Provider 相关 | client/consent/token | client_id, redirect_uris, resources, disabled |

### 10.2 自建表

| 表 | 用途 | 关键字段 |
|---|---|---|
| `audit_log` | 管理动作留痕 | actor_id, action, target_type, target_id, result, timestamp |
| `site_registry` | 站点元数据 | client_id, site_name, domain, owner, notes |
| `application_user_link` | 申请与身份关联 | application_id, user_sub（或 `applications.user_id` 字段） |

### 10.3 埋点事件

| 事件名 | 触发时机 | 上报字段 |
|---|---|---|
| `auth.register` | 注册成功 | user_id（脱敏）, timestamp |
| `auth.email_verified` | 邮箱验证完成 | user_id, timestamp |
| `auth.login_success` | 登录成功 | user_id, client_id, method |
| `auth.login_failed` | 登录失败 | client_id, reason, ip（脱敏） |
| `oauth.token_issued` | token 签发 | client_id, grant_type, scope |
| `admin.action` | 管理动作 | actor_id, action, target_id, result |

> 隐私：埋点中的 user_id 为内部 ID；日志禁止记录密码、token、完整 IP。

### 10.4 最小数据能力（本期必须上线）

- 总览页至少 1 个核心指标看板：用户数、站点数、今日登录数、失败率。
- 审计日志可查询，支撑「谁改了权限」的追溯。

## 十一、权限与安全要求

### 11.1 三层权限矩阵

| 功能 | Super Admin | Operator | Auditor |
|---|---|---|---|
| 站点管理（增删改停用） | ✅ | ❌ | ❌ |
| 站点查看 | ✅ | ✅ | ✅ |
| 轮换 client_secret | ✅ | ❌ | ❌ |
| 用户封禁/解封 | ✅ | ✅ | ❌ |
| 用户改角色 | ✅ | ❌ | ❌ |
| 用户删除 | ✅ | ❌ | ❌ |
| 查看/撤销会话 | ✅ | ✅ | ❌ |
| 模拟登录 | ✅ | ❌ | ❌ |
| 审计日志 | ✅ | ✅ | ✅（只读） |
| 总览 | ✅ | ✅ | ✅ |

### 11.2 安全约束

1. `adminCreateOAuthClient` / `adminUpdateOAuthClient` 不校验管理员身份，必须置于仅管理员可达的 server route，先验 `Origin`。
2. 必须配置 `clientPrivileges`，禁止任意已登录用户创建 client。
3. 若用 secondary storage，必须设 `session.storeSessionInDatabase: true`，否则 provider 启动失败。
4. 配 `jwt()` 时必须禁用 `/token` 路由与 `set-auth-jwt` header，避免浏览器 session JWT 与 access token 共用签名密钥。
5. 默认禁止模拟其他管理员；如需开启必须授予 `impersonate-admins` 并记审计。
6. 所有管理端点必须校验 session 与权限，前端隐藏不等于后端放行。

## 十二、异常处理清单

| 场景 | 系统行为 | 用户提示 |
|---|---|---|
| 邮箱已注册 | 返回通用响应（防枚举，若开启验证） | 「如果该邮箱可注册，我们已发送邮件」 |
| 邮箱验证链接过期 | 拒绝验证 | 「链接已过期，请重新发送」 |
| 登录失败 5 次 | 429 限流 | 「尝试过多，请稍后再试」 |
| Turnstile 密钥缺失 | fail closed，503 | 「服务暂不可用」 |
| redirect_uri 不匹配 | 拒绝授权 | 不跳转，记录审计 |
| client 被停用 | 拒绝 token 签发 | SP 侧显示「登录暂不可用」 |
| 撤销会话后 cookieCache 未过期 | 有其他设备可能短暂仍有效 | 后台提示「最迟 5 分钟后完全失效」 |
| 用户被封禁但仍是组织 owner | 允许被封禁，但业务侧需单独处理归属 | 文档说明 |
| D1 过载 | 返回 overloaded 错误 | 「服务繁忙，请重试」 |
| 邮件发送失败 | 不阻断主流程，记日志 | 管理员可见告警 |

## 十三、上线计划、依赖与上线后验证

### 13.1 依赖评估

| 依赖项 | 所属 | 就绪状态 | 分级 | 最晚就绪时限 | 影响与替代 |
|---|---|---|---|---|---|
| Cloudflare Workers Paid | Cloudflare | 待确认账号 | 阻塞 | 开发启动前 | Free 仅 10 库、50 查询/调用；本项目需 Paid |
| D1 数据库创建 | Cloudflare | 未创建 | 阻塞 | 开发启动前 | 无替代，必须先建 |
| Resend API Key | 现有 TLPU 配置 | 已有（在 app_config） | 并行 | 邮件功能联调前 | 独立项目需独立配置；可暂用现有 |
| Turnstile 密钥 | Cloudflare | 已有（TLPU） | 可绕过 | 登录上线前 | 本期可关闭开关，但生产建议开启 |
| `@better-auth/oauth-provider` | npm | 可用（v1.7.14+） | 并行 | FR-09 开发前 | 无内置替代 |
| TLPU OIDC 客户端改造 | TLPU 仓库 | 未开始 | 阻塞 | 首个 SSO 验证前 | 无替代，需同步改造 |
| 设计系统组件登记 | campus-id | 待建立 | 并行 | 后台开发前 | 复用 TLPU 组件，不新造 |

### 13.2 上线步骤

1. 创建 Cloudflare Workers 项目 + D1，部署 Better Auth 骨架。
2. 实现邮箱注册/验证/登录，跑通审计与限流。
3. 接入 OAuth Provider 插件，暴露 discovery/JWKS/UserInfo。
4. 搭建后台 5 模块，按权限矩阵 gate。
5. 在后台注册 TLPU client，改造 TLPU 登录页。
6. 端到端验证授权码流程。
7. 灰度：先内部账号，再开放申请人注册。

### 13.3 上线后验证清单

- [ ] 77/77 安全测试（重写后）全部通过
- [ ] pipeline:check 222/222 等价检查通过
- [ ] OIDC discovery / JWKS / token / UserInfo 四端点实测
- [ ] 错误 redirect_uri 被拒
- [ ] 停用 client 后无法签发新 token
- [ ] 封禁用户后所有 session 失效
- [ ] 后台三角色权限矩阵逐项验证
- [ ] secret 仅显示一次、轮换后旧密钥失效
- [ ] 浏览器截图与同类模块并排对比（设计一致性）

## 十四、风险与遗留问题

| 编号 | 风险描述 | 类别 | 概率 | 影响 | 等级 | 应对措施 | 责任人 | 状态 |
|---|---|---|---|---|---|---|---|---|
| RK-01 | `adminCreateOAuthClient` 不校验管理员，开放注册导致任意人建 client | 安全 | 3 | 5 | 15 高 | 仅管理员 server route + Origin 校验 + clientPrivileges | 后端 | 待处理 |
| RK-02 | 邮箱必填，存量管理员/学生无邮箱导致无法迁移 | 数据 | 4 | 4 | 16 高 | v1.1 前制定补邮箱策略；本期不迁移存量 | 产品+后端 | 跟踪中 |
| RK-03 | 审计日志自建，漏记导致无法追溯 | 合规 | 2 | 4 | 8 中 | 所有管理动作统一走审计中间件；测试覆盖 | 后端 | 待处理 |
| RK-04 | cookieCache 导致撤销 session 延迟生效 | 体验 | 3 | 2 | 6 低 | 缩短 maxAge 或敏感操作禁用 cache；界面提示 | 后端 | 待处理 |
| RK-05 | TLPU 双 schema 纪律被破坏（year / enrollmentYear） | 技术 | 3 | 4 | 12 中 | 新库不碰 students 表；映射用显式字段 | 后端 | 跟踪中 |
| RK-06 | 项目命名 `campus-id` 未确认 | 需求 | 2 | 1 | 2 低 | 评审时确认，可随时改名 | 产品 | 待确认 |
| RK-07 | 申请人是否必须邮箱追踪状态未确认 | 需求 | 3 | 2 | 6 低 | 保持匿名申请 + 引导注册，不强制 | 产品 | 待确认 |

## 十五、附录

### 15.1 原型思路（线框描述）

**站点管理页**
- 页面目标：注册与管控接入站点
- 布局：顶部「新建站点」按钮 → 站点列表（名称、域名、状态、client_id 前缀、操作列）
- 详情抽屉：基本信息、redirect_uri、resources、secret 轮换、停用/删除、SSO 用量
- 交互：secret 仅创建时显示一次；停用/删除二次确认

**用户管理页**
- 布局：搜索栏（email/name）→ 用户表（email、角色、状态、站点数、操作）
- 详情：基本信息、扩展字段（studentId）、会话列表、封禁/解封、改角色、模拟登录
- 状态：空状态、加载中、错误、超长文本截断

**审计日志页**
- 布局：筛选（时间、操作人、动作、结果）→ 只读表格 → 详情展开
- 无编辑/删除入口

### 15.2 需求追踪矩阵（RTM）

| 需求编号 | 归属 | 来源 | PRD 章节 | 设计/原型 | 测试用例 | 状态 |
|---|---|---|---|---|---|---|
| FR-01 | 平台 | 「应该有邮箱登录功能」 | 7.1 | 注册页 | TC-01 | 待开发 |
| FR-04 | 平台 | 「PBKDF2 1000 次偏弱」 | 7.1 | — | TC-04 | 待开发 |
| FR-08 | **客户端** | 「申请人邮箱追踪」 | 7.1 | 申请确认页 | TC-08 | 待开发 |
| FR-09 | 平台 | 「OIDC 公共标准」 | 7.2 | — | TC-09 | 待开发 |
| FR-16 | 平台 | 「student_id claim」 | 7.2 | — | TC-16 | 待开发 |
| FR-17 | 平台 | 「完善后台管理」 | 7.3 | 总览页 | TC-17 | 待开发 |
| FR-19 | 平台 | 「secret 仅显示一次」 | 7.3 | 站点管理页 | TC-19 | 待开发 |
| FR-25 | 平台 | 「审计日志」 | 7.3 | 审计页 | TC-25 | 待开发 |
| FR-28 | 平台 | 「三层权限」 | 11.1 | 全后台 | TC-28 | 待开发 |
| FR-31 | 平台+客户端 | 「TLPU 第一个应用」 | 7.4 | 后台站点页 | TC-31 | 待开发 |
| FR-33 | **客户端** | 「客户端自行验签」 | 7.4 | TLPU 回调页 | TC-33 | 待开发 |
| FR-34 | **客户端** | 「匿名申请漏斗」 | 7.4 | 确认页 | TC-34 | 待开发 |
| FR-36 | **客户端** | 「禁止 email 隐式关联」 | 7.4 | — | TC-36 | 待开发 |
| FR-37 | **客户端** | 「本站 RBAC 独立」 | 7.4 | TLPU 后台 | TC-37 | 待开发 |

### 15.3 参考材料

- Better Auth 官方文档：`/docs/plugins/oauth-provider`、`/docs/plugins/admin`、`/docs/concepts/session-management`、`/docs/authentication/email-password`（查证 2026-11-28）
- Cloudflare D1 官方限制文档：`/d1/platform/limits`（更新 2026-10-30）
- 现有项目：`taylor-polytechnic-university` 的 `functions/api/applications.js`、`functions/_shared/enroll.js`、`schema.sql`

### 15.4 存量迁移方案模板（v1.1 用，本期不执行）

> 本期不做存量迁移。以下是 v1.1 的迁移模板，避免到时临时设计。

| 环节 | 内容 |
|---|---|
| 迁移对象 | `admin_users`（Super Admin / Editor / Student）、`students.email`、`applications.data.c1` |
| 前置条件 | v1.0 运行 30 天、SSO 成功率 ≥95%、补邮箱策略已确认 |
| 映射规则 | 学生：按 `students.email` 匹配 user，写 `studentId` 扩展字段；管理员：按 role 映射到 `admin`/`operator`/`auditor` |
| 冲突处理 | 邮箱重复 → 挂起人工核对，不自动合并；无邮箱账号 → 暂不迁移，保留本地登录 |
| 双写期 | 新注册用户直接进中央库；存量账号双端并行 30 天 |
| 回退 | 保留 `admin_users` 只读快照；TLPU 端保留 local provider 开关，可一键回切 |
| 验收 | 随机抽 20 个存量账号登录成功；角色映射正确率 100% |

### 15.5 需求变更评估表

| 变更来源 | 提出时间 | 原始诉求 | 影响范围 | 工期变化 | 成本变化 | 风险变化 | 干系人一致性 | 审批人 | 结论 |
|---|---|---|---|---|---|---|---|---|---|
| 用户 | 2026-11-28 | 独立项目 + 完善后台 | 新增项目，范围从 M1 扩到完整后台 | 增加 | 增加 | 中 | 一致 | 用户 | 采纳，纳入 v1.0 |

> 后续变更必须走此表；未审批不进入排期。非核心诉求记入「后续版本」池（见 §5.3）。

### 15.6 需求评审检查清单（出稿自评）

| 检查项 | 结果 | 说明 |
|---|---|---|
| 15 段结构齐全 | ✅ | 一至十五齐全 |
| 功能需求逐条编号 + GWT 验收 | ✅ | FR-01 ~ FR-34 全部有 GWT |
| 方案对比给出推荐 + 演进路径 | ✅ | §5.2 / §5.3 |
| 依赖三档分级 + 最晚就绪时限 | ✅ | §13.1 |
| 存量迁移方案模板 | ✅ | §15.4 |
| 最小数据能力 | ✅ | §10.4 |
| 变更评估表 | ✅ | §15.5 |
| 无模糊词 | ✅ | 数字均标口径或估算 |

### 15.7 合规声明

本方案为产品设计参考，具体实施请结合合规与法务要求确认。涉及个人信息（邮箱、姓名、学号）的存储与跨境传输，需按适用法域（含数据主体所在地）完成告知同意、最小化采集与留存清理设计。

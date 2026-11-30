# 中央身份平台（Zeph Auth）基础服务 PRD v2.3.1

> **已被 v2.4.0 取代（2026-11-30）**：用户拍板社交登录必做、原项目功能全量接入、邮件验证/找回密码闭环、保持无损升级。冲突条款以 `docs/PRD-中央身份平台-v2.4.0.md` 为准；本版仅保留历史追溯价值。

> **本版来源（请先读）**
> - v2.3 基于 v2.2.1 增补，**不是重写**。v2.2.1 及更早版本保留，供追溯。
> - **v2.3.1（2026-11-30）**：基于 `docs/REVIEW-审核整合与整改清单-v1.md` 修订，不重写 v2.3；新增 FR-B53/B54/B55、FR-C14，共 **84 条 FR**。用户拍板三项：SDK 进 P0、`subScope` 默认 `tenant`、OIDC 模式口令通道仅 `BQL_AUTH_FORCE_MODE` 开放。
> - **v2.3.1a（2026-11-30 审核后修订）**：修 P0-1/P0-4（U01/U02 阶段归属回到阶段 1 后半段，阶段 3 仅存量迁移）、P0-3（FR-B48 补 SSRF 出站校验 + §13.3 验收）、P1-1/2/3/5（§7.7/7.8 标题、`cidSitePolicy.sub_scope`、§5.2 增量清单、B23/B54 互引）与 P2 项；FR 仍为 84 条，未新增编号。
> - **v2.3.1b（2026-11-30 第 10 轮审核修订）**：统一 B51/B52/§7.11 C 行的阶段归属为阶段 1（消除 PRD 阶段 3 与 PLAN Phase 3 的语义混用）；FR 仍为 84 条。
> - **v2.3.1c（2026-11-30 第 11 轮审核修订）**：§13.2 补 P0 SDK 上线步骤与两个 SDK 参考租户验收入口；阶段 2 步骤撞号重编；§13.3 补三字段直写与 `selectAccount.page` 验收；§7.11 B/C 行措辞同步；FR 仍为 84 条。
> - **v2.3 范围变更（2026-11-29 用户拍板）**：① 机构层（Tenant）提前到本期，支持**一个租户下多个网站**统一登录；② 采用**全局用户池 + tenant membership**；③ 租户后台**一键接入向导**；④ **完整登录页面与邮件模板**纳入本期；⑤ **静默登录改为网站级选项，默认关闭**；⑥ 修订 v2.2.1 的 D-54（原“单租户先行、机构层未来再做”）。
> - **架构决策（承 v2.2.1）**：不 fork Better Auth 核心；差异做在自有插件 + 平台服务 + 自有 UI + 防腐适配层，版本锁定 + 升级回归（§5.8）。
> - **已拍板（承 v2.2.1）**：微信严格拒登、墓碑 365 天、TLPU 本期不开微信登录（§15.8）。

---

## 一、文档信息

| 项 | 内容 |
|---|---|
| 文档版本 | **v2.3.1（机构层 + 多站点 + 一键接入 + 页面/邮件模板 + P0 SDK）** |
| 作者 | 司南（资深产品经理 Agent） |
| 创建日期 | 2026-11-29（v2.3.1 修订 2026-11-30） |
| 项目名称 | Zeph Auth（内部名 `zeph-auth`，暂定；本地目录 `auth-api-band/`；预期部署域名 `auth.api.band`） |
| 目录命名 | 本地目录使用连字符形式 `auth-api-band/`（用户 2026-11-29 定），不使用 `auth.api.band/`，避免 `.band` 被 macOS 识别为库乐队项目包；内部名 `zeph-auth` 与域名 `auth.api.band` 不受影响 |
| 历史命名 | v1.x～v2.1 及 `docs/archive/` 中的 Campus ID / `campus-id` 均为历史名称，统一以本表为准 |
| 项目定位 | 先做基础服务：租户无关的统一身份基座；各接入网站（租户）在自己的业务层实现业务需求，TLPU 是第一个**业务**租户 |
| 变更记录 | v1.0 邮箱登录 + OIDC；v1.1 拆分平台/客户端；v1.2 多站点通用化；v1.3 第 1 轮收口；v2.0 基础服务/租户业务两层重构；v2.1 CF Access 降级、2FA 提前、多登录标识符；v2.2 整合两份草稿、修复 9 P0 + 阶段与合规边界、新增 §5.7/§13.0；v2.2.1 联网核实回填（better-auth 1.7.29）、纠正 10 处把原生能力写成自研的表述、新增 §5.8/FR-B50/FR-C09/§4.7、单租户先行；**v2.3 机构层（Tenant）提前、一租户多网站、全局用户池 + membership、租户后台一键接入向导、完整登录页面与邮件模板、静默登录选项（默认关）、修订 D-54、新增 FR-B51/B52、FR-C10~C13、FR-U01~U04**；v2.3.1 P0 SDK / `subScope` / 口令通道（FR-B53~B55、FR-C14）；v2.3.1a 审核修订（阶段归属、SSRF、映射精度）；v2.3.1b 第 10 轮（阶段列统一、双文档映射、工期再平衡）；v2.3.1c 第 11 轮（上线步骤补 SDK、验收清单补三字段直写） |
| 评审记录 | 第 1 轮（v1.3）7 P0；第 2 轮（v2.0 前）4 P0 / 10 P1 / 10 P2，D-07~D-18；第 3 轮（v2.1 前）D-19~D-23；第 4 轮（v2.2 前）9 P0 / 20 P1 / 12 P2，D-24~D-38；第 5 轮（v2.2 整合）D-39~D-44；第 6 轮（v2.2.1）D-45~D-54；第 7 轮（v2.3）D-55~D-60；第 8 轮（v2.3.1）D-61~D-66，10 P0 / 16 P1 合并整改；第 9 轮（v2.3.1a）4 P0 / 6 P1 / 4 P2，阶段归属与 SSRF 出站校验收口；第 10 轮（v2.3.1b）3 P0 / 2 P1 / 4 P2，阶段列统一与双文档映射对齐；**第 11 轮（v2.3.1c）1 P1 / 5 P2，上线步骤 SDK 覆盖与验收清单补齐** |
| 核实状态 | **已联网核实**：Better Auth 官方源码/文档、npm registry（2026-11-29，`better-auth@1.7.29`）；SP-02/03/05/08/09/10/11 已回填；**v2.3 补充核实** Auth0 Organizations、Keycloak 多租户、ZITADEL B2B 与 `kevogaba/finaxis-platform` ADR-0011（全局 user + membership）。SP-04/06/07/12/13/14 仍未核实，保留假设与退路 |

> 项目内部事实来自 `taylor-polytechnic-university` 仓库代码（`functions/_shared/auth.js`、`identity.js`、`api/applications.js`、`_shared/enroll.js`、`schema.sql`）。外部能力以 2026-11-29 核实的 Better Auth 1.7.29 官方源码与文档为准，核实方式见 §5.7。

---

## 二、背景与目标

### 2.1 背景
1. TLPU 现有「个人申请入学」为匿名提交（`POST /api/applications`，Turnstile 保护），申请人邮箱存于 `applications.data.c1` 的 JSON blob，**无身份记录、无法查询状态**。
2. 学生账号由 `enrollStudent()` 在录取时创建（用户名 = 学号、临时密码、`must_change_password=1`），身份行存 `admin_users`（与管理员混表）。
3. 站内认证为自制 PBKDF2-SHA512（1,000 次）+ 不透明 token（TTL 8 h）；多站点规划下每站自建登录是重复成本，也无法集中封禁。
4. **关键决策（用户 2026-11-28）**：平台是多租户、多网站基础设施，必须把"基础服务"与"租户业务"分开，先解决基础服务；TLPU 作为第一个业务租户，其需求单独定义。

### 2.2 要解决的问题（基础服务视角）
| 问题 | 现状 | 基础服务目标 |
|---|---|---|
| 身份体系重复 | 每站一套用户名密码 | 一处注册、N 站登录（OIDC） |
| 密码算法偏弱 | PBKDF2 1,000 次 | scrypt + 显式密码策略 |
| 无法集中管控 | 封禁需逐站操作 | 封禁 → 撤销 IdP 会话 → back-channel 下发，**两个可测指标（M1/M2）** |
| 接入新站要改平台代码 | — | 租户全配置化，接入新站平台源码零提交 |
| 身份与业务耦合 | `admin_users` 混装 | 基础服务只存通用身份与授权 claims，业务字段留租户 |
| 登录方式单一 | 学号/用户名密码 | 邮箱先行；用户名、手机号、微信在阶段 2 收口到平台，**登录标识符不是身份主键** |

> **本期边界（v2.3 更新）**：只接 **1 个真实租户**（TLPU，且阶段 2 才接入）；沙箱租户 S 与参考租户 R 是**测试 client，不算真实网站**。阶段 1 只交付基础服务本体 + S + R，**不开放真实申请人注册**。但**数据模型与 API 从本期起支持“一个租户下多个网站”**，不再把机构层留到未来。TLPU 存量管理员/学生仍走本地登录（FR-L01/L02）。存量迁入是阶段 3，不阻塞基础服务交付。
>
> **扩展空间**：① 租户（Tenant）→ 网站（Site）→ client 三层；② client 全配置化（URI、scopes、claims、sub 策略）；③ `sub` 按 client 派生，默认 pairwise；④ claim 值按 client 存；⑤ 安全事件与审计带 `tenant_id` + `client_id`；⑥ `tenant_admin` / `site_admin` 分层。硬验收仍是 **FR-B35：第二个真实 client 接入时平台源码 0 提交**。
>
> **TLPU 本期不开微信登录**：微信 provider 保留为平台能力（阶段 2 可选），但 TLPU 的 `client_login_method` 中 `wechat_qr` 默认关闭且不展示入口（FR-B50）。

### 2.3 成功指标（含口径与来源）
| 指标 | 定义 | 目标值 | 口径/来源 |
|---|---|---|---|
| 租户接入零改动率 | 第 N（N≥2）个 client 接入期间 `zeph-auth` 仓库源码提交数为 0 的租户数 ÷ 新接入租户数 | 100% | PR/commit 审计 + CI 关键词扫描；**≥2 个样本后才有统计意义** |
| **M1 封禁回执时延 P95** | 封禁写入 → 在线租户 back-channel 返回 2xx 回执 | ≤ 60 s（估算，压测校准） | `security_event.created_at` 与 `event_delivery.acked_at`；"在线租户" = 状态 Active 且近 24 h 至少一次成功回执 |
| **M2 最坏不可用窗口** | 封禁写入 → 任一 Active 租户**下一次会话校验/续期**被拒 | ≤ 15 min（= FR-C04 本站会话绝对 TTL 上限） | 取决于租户遵守 FR-C04；未回执租户计入 M2 并告警，不计入 M1。**注：M2 指"被拒"，不是"页面被强制关闭"** |
| 邮箱验证完成率 | 完成验证用户数 ÷ 提交注册数 | ≥ 70%（估算，无基线） | `verification` 表 + `auth.register` |
| 登录系统成功率 | 成功登录数 ÷（成功登录数 + 系统类失败数：5xx、超时） | ≥ 99%（估算） | 凭证错误、429 不计入分母；凭证错误率单独看板，**不设目标，仅作诊断** |
| 租户接入周期 | 后台点“一键接入” → 完成首次 SSO | ≤ 10 分钟（估算）；自定义集成 ≤1 人日 | 向导埋点 + 沙箱联调记录 |
| 一键接入完成率 | 进入向导并完成测试连接的租户数 ÷ 开始向导的租户数 | ≥ 80%（估算） | 向导步骤埋点；失败步骤分布 |
| 跨站 SSO 使用率 | 同租户内用同一身份登录 ≥2 个网站的用户 ÷ 该租户活跃用户 | ≥ 30%（第 6 个月，估算） | 按 `user_id` + `tenant_id` 聚合的跨 site 登录埋点 |
| 静默登录降级率 | `prompt=none` 返回 `login_required` 的次数 ÷ 静默尝试次数 | ≤ 20%（估算，仅统计开启静默的网站） | authorize 埋点；过高说明中央 session 太短或 cookie 受限 |
| 验证邮件送达率 | provider 2xx 且未退信 ÷ 发送数 | ≥ 98%（估算） | 邮件 provider 回执 + 退信/投诉；不含用户侧进垃圾箱 |

> 目标值均为估算，上线 30 天用实测校准；不虚构历史数据。

---

## 三、名词与术语定义

| 术语 | 定义 |
|---|---|
| 基础服务层 | Zeph Auth 平台本体：身份内核、OIDC Provider、租户注册配置、平台后台、审计与安全。租户无关 |
| 租户业务层 | 各接入网站自己的应用与数据；独立实现、独立数据库 |
| 租户 | 接入基础服务的网站/应用，对应一个 OIDC client。本文区分三类：**沙箱租户 S**（平台自带，联调用）、**参考租户 R**（独立仓库的最小 RP，用于验证零改动）、**业务租户**（TLPU 为第一个） |
| IdP / SP | IdP = 平台的 Better Auth 实例；SP / Client = 租户 |
| OIDC | 基于 OAuth 2.1 的身份层协议；**公共标准** |
| Better Auth | 本项目的**实现**，非标准 |
| `user_id` | 平台内部统一用户主键，用于跨租户管理，**不作为独立 claim 签出** |
| `sub` | 签发给某 client 的用户标识。**pairwise 租户**：平台派生，不可反推 `user_id`；**全局 sub 租户**：值等于 `user.id`（以 SP-03 为准） |
| 登录标识符 | 用户登录用的字符串（email / username / phone / 社交 `unionid`/`openid`），可多个、可变化、可替换，**不是身份主键** |
| 三层 ID 模型 | ① 登录标识符（存放见 §10.1）→ ② `user_id`（平台内部）→ ③ 按 client 签出的 `sub`。改邮箱、换手机、解绑微信均不影响租户映射 |
| 合成邮箱 | 微信/手机号注册时为满足 `user.email` 必填而生成的占位地址，固定保留域 **`@no-reply.zeph-auth.internal`**；标记 `email_synthetic=1`；**不进入任何 token/UserInfo、不可找回密码、不可作关联键、不可被外部注册** |
| claim / `user_claim_value` | token 中的用户属性声明 / 平台的通用 claim 值存储 |
| `sid` | IdP 会话标识，写入 ID token，用于 back-channel logout 关联 |
| back-channel logout | IdP 主动 POST `logout_token`（JWT）通知租户清会话 |
| outbox | 与业务写入同批提交的"待投递事件"表，投递器异步消费 |
| introspection | 租户向 IdP 查询 token 状态的端点（RFC 7662）；**本版默认不作为会话续期手段**（见 FR-C04） |
| 静默重新授权 | 租户在本地会话到期时，以 `prompt=none` **顶层跳转**（top-level navigation）重新走授权端点；**禁止用 iframe/fetch**（见 §5.5 硬约束 4、SP-14） |
| 租户级阻断 | 针对某 client 的"该用户不得登录本租户"，不改全局 `banned` |
| 本站用户 | 在 `oauth_consent`/授权记录中对该 client 有授权的用户 |
| pairwise subject | 基于 `pairwiseSecret` 派生、对外不可反推 `user_id` 的 `sub`；作用域由 `subScope` 决定：`tenant`（默认）为同租户各站同一 `sub`，`site` 为每 client 不同 `sub` |
| 租户本地会话 | 租户自行签发/管理的会话，与 IdP 会话解耦；**不得**把 IdP token 当本站会话 |

---

## 四、需求范围与分层契约

### 4.1 分层总览
```
┌─ 基础服务层 Zeph Auth Core（阶段 1 交付，租户无关）───────────────┐
│  A 身份内核  B OIDC Provider  C 租户注册配置                      │
│  D 平台后台与权限  E 安全/交付物  F 多登录标识符  G 协议基线/运维  │
│  对外契约：discovery / JWKS / authorize / token / UserInfo /     │
│            logout / introspection / back-channel /《租户接入规范》 │
└──────────────────────┬───────────────────────────────────────────┘
                       │ OIDC 标准协议（唯一耦合面）
┌──────────────────────┴───────────────────────────────────────────┐
│ 租户通用接入契约（FR-C01~C08，每个租户都要实现）                  │
└──────────────────────┬───────────────────────────────────────────┘
┌──────────────────────┴───────────────────────────────────────────┐
│ 租户业务层：TLPU（FR-L01~L10）/ 后续站点 2..N                     │
└───────────────────────────────────────────────────────────────────┘
```
**两条硬规则**
1. 基础服务不得知道任何租户的业务语义：代码中不得出现站点特有表名、字段名、claim 名分支或品牌常量。
2. 租户业务不得反向写入基础服务 schema：租户只能调用平台开放 API 与 claim 管理接口（FR-B44），不得直接写平台库。

### 4.2 阶段 1 包含（Must）
- 身份内核：邮箱注册/验证/登录/找回密码、scrypt、密码策略、会话、限流、用户删除（含冷静期与墓碑）
- OIDC/OAuth 2.1 Provider：discovery、code+PKCE、JWKS、ID token、UserInfo、introspection/revocation、RP-initiated + back-channel logout
- **机构层（Tenant）与多网站**：`cidTenant` / `cidTenantSite` / `cidTenantMembership` / `cidSiteGrant`；一个租户下多个网站统一登录；租户/网站策略分层
- **全局用户池规则**：同邮箱跨租户不复制 user；验证控制权后加 membership/grant；全局删除/封禁与租户移除/封禁分级
- 租户注册配置：client CRUD、secret 轮换、redirect/post-logout/back-channel URI、scopes、claims、sub 策略、站点元数据、站点管理员委托、租户级阻断
- **租户后台一键接入向导**：创建机构/网站、默认回调、client 默认值、secret 一次性、测试连接、配置片段；非技术管理员 ≤10 分钟完成
- 平台后台 5 模块：总览、租户管理、用户管理、会话与授权、审计日志
- 权限：Super Admin / Operator / Auditor + `tenant_admin` + `site_admin`
- 安全：**强制 2FA 保护后台（含首次登录强制绑定引导态）**、危险端点 allowlist、Web 基线、密钥管理、审计、限流落库、备份恢复
- **完整登录页面集**：登录/注册/验证/重置/2FA/同意/退出/错误/锁定/账号中心；含 loading/error/expired 状态、中英双语、品牌化
- **完整事务邮件模板**：验证邮箱、重置密码、改邮箱、密码变更、2FA、新设备、删除、邀请、安全告警；HTML + 纯文本、预览/测试发送
- **静默登录选项**：`silentSso=off/on/ask`，默认 off；顶层 `prompt=none`，禁止 iframe
- **多登录标识符的数据模型与规则（FR-B37a）**：账号绑定规则、合成邮箱规则、解绑防锁死校验，用测试 OIDC provider 做行为验证
- 终端用户自助中心（邮箱/密码/会话/授权/注销）
- 交付物：沙箱租户 S、参考租户 R、《租户接入规范》、基础服务独立测试套件
- 合规：满足 §13.0 阶段 1 最小合规基线

### 4.3 阶段 1 不包含（Won't）/ 后续阶段
- 存量 `admin_users` / `students` 迁移（阶段 3）
- **阶段 2**：用户名登录（B38）、手机号 OTP（B39）、微信扫码（B40，平台具备能力但 **TLPU 默认不开**）、多标识符联调（B37b）、账号绑定/解绑页面、TLPU 接入、开放申请人注册
- 微信**公众号/微信内网页授权**（仅支持网站应用扫码）
- Passkey、模拟登录（**永不在后台提供**，并禁用对应端点，FR-B46）
- 动态客户端自助注册、计费
- **不自建“每租户独立用户库”**：本期采用全局用户池 + membership；如未来出现强合规要求，再评估租户独立库
- 平台后台 UI 组件库重构
- 阶段 1 的**生产**环境不开放任意社交登录

**记入未来考虑，不进本期 FR**：见 §15.9。包括域名所有权验证与域名路由、managed / unmanaged 成员、可复用 client scope 模板、required actions 队列、`not_before` 时间点撤销、日志调试模式。**机构（Tenant）对象层已在本期落地，不再是未来项。**

### 4.4 边界声明
- 身份归基础服务，授权归租户：平台只答"你是谁"，租户自定"你能做什么"。
- **全局用户池不等于隐式授权**：平台可基于已验证邮箱识别同一 `user`，但新增租户 membership 必须由用户证明控制权（登录已有账号或邮件确认）；禁止仅凭 email 在租户侧隐式关联/认领；租户本地映射仍以 `sub` 为键。
- 用户主动登出不扩散；安全事件（封禁、改密、撤销、删除、租户停用、租户级阻断）**必须**扩散（FR-B16）。
- 平台不级联删除租户业务数据。
- 一个 `user_id` 可对应多个租户的多个 `sub`；跨机构租户不得假设 `sub` 相等。
- **删除/封禁分级**：全局删除/封禁影响所有租户；租户移除/封禁只影响该租户的 membership/grant。

### 4.5 分层职责总表
| 能力域 | 基础服务层 | 租户业务层 |
|---|---|---|
| 身份库 | user/account/two_factor 表、scrypt、验证、找回、通用 profile、通用 claim 值表、租户级阻断表；**cidTenant / cidTenantSite / cidTenantMembership / cidSiteGrant** | 不存密码；只存 `sub → 本地用户` 映射；租户可存本地 profile |
| 登录与同意 | 登录/注册/验证/重置/2FA/同意/账号中心/错误页；事务邮件模板与发送；租户邮箱域准入拦截 | 登录入口跳转、回调处理 code/state/iss；本站品牌只引用平台审核字段 |
| 令牌 | 签发 opaque access token + ID token、JWKS、introspection、revoke；**不配置 `resource` 即原生签 opaque token**，禁止改用 JWT access token（JWT 会保留真实 user ID 作为 sub，pairwise 失效） | 服务端换 token、验签 ID token、建本站会话；**不落业务库、不下发浏览器** |
| 会话 | IdP 会话、撤销、back-channel 下发；同租户多站共享中央 session | 自建本站会话；**绝对 TTL ≤ 15 min，到期静默重新授权**；静默登录按站配置 |
| 授权/RBAC | 全局状态：banned / email_verified / 全局 role；`tenant_admin` / `site_admin` 委托；租户/网站策略；租户级阻断 | 本站权限矩阵 |
| claim 值 | 按 client 存值，按 policy 释放 | 通过 claim 管理接口写入；缓存不超过本站会话 TTL |
| 业务数据 | 不存 | 申请、学生、课程全部留本站库 |
| 审计 | 平台管理动作审计（带 tenant_id/site_id/client_id） | 本站业务动作审计 |
| 基础设施 | Workers + D1 + Queues/Cron + Turnstile + 邮件 provider + 密钥 | 本站托管、D1、业务邮件密钥 |

### 4.6 交界场景责任
| 场景 | 基础服务 | 租户 |
|---|---|---|
| 注册 | 建身份、发验证信、拒绝合成保留域注册 | 引导注册，不自建注册逻辑 |
| **同邮箱加入第二个租户** | 识别已有 `user`；要求证明邮箱控制权；加 `cidTenantMembership` + `cidSiteGrant`；不复制 user | 不自动按 email 关联；用 `sub` 建本站映射 |
| **同租户多站 SSO** | 中央 session；按站 `silentSso` 签发 code；`subScope=tenant`（默认）时各站 `sub` 相同，`site` 时各站不同 | 各站自建本站 session；按三档登出清会话 |
| **全局删除 vs 租户移除** | 全局删除清所有 membership/session；租户移除只撤该租户 membership/grant | 全局删除清所有 `sub`；租户移除只清本站映射 |
| 封禁 | 拒登 + 撤销 IdP 会话 + back-channel 下发 + 拒绝静默续期 | 收通知清本地会话；到期续期被拒即结束会话 |
| 删除 | 冷静期 → 硬删 → 发 `account_deleted`，保留标识符哈希墓碑 | 清本站 `sub` 映射；业务数据自行归档；墓碑期内禁止按邮箱重建关联 |
| 改邮箱 | 更新并重新验证 | 靠 `sub` 保持映射 |
| 租户停用 | 拒签新 token + 下发该租户会话撤销 + 续期返回错误 | 清本站会话，登录页显示不可用 |
| 租户级阻断 | 拒绝对该 client 签发 + 下发该 client 撤销 | 清本站会话 |
| claim 值变更 | 下次授权/续期释放新值 | 不得缓存超过本站会话 TTL |
| 合成邮箱用户 | 不释放 `email`；`require_real_email` 的 client 引导补充 | 不得假设一定有 email |

### 4.7 租户对接契约：四条通道（v2.2.1 新增）
> 对接方式是 HTTP，但不是"调一个私有 API"。契约 = OIDC 标准协议 + 安全事件回调 + 租户管理 API + 配置与密钥。**浏览器不持有 `client_secret`，不直连平台管理端点。**
>
> **v2.3 补充**：`FR-C11` 的“一键接入向导”是通道 ④ 的产品化入口，面向非技术租户管理员；平台仍保留 API 供自动化/CLI 使用。向导创建的是“机构下的一个网站（client）”，不是新部署一套 IdP。

| 通道 | 方向 | 用途 | 依据 |
|---|---|---|---|
| ① OIDC 标准协议 | 浏览器 ↔ 租户后端 | 登录、静默续期、登出；拿 `sub`/`sid`/claims | FR-C02/C03；discovery / authorize / token / JWKS / UserInfo / end_session |
| ② Back-channel 回调 | 平台 → 租户 | 封禁、改密、删除、租户级阻断、会话撤销 | FR-C07、FR-B42/B43 |
| ③ 租户管理 API | 租户后端 → 平台 | claim 写入、盲匹配、租户级阻断、本站用户查询、回执状态 | FR-B24/B44/B47、FR-C09 |
| ④ 配置与密钥 | 平台后台 → 租户环境变量 | client 注册、secret、redirect URI、scope/claim、sub 策略 | FR-B19/B20/B35 |

**对接步骤**：① 平台后台或租户后台一键接入向导创建机构/网站与 client（三套环境 URI + back-channel URI + scope/claim + sub 策略）→ ② 租户把 `client_id`/`client_secret` 存入环境变量或 Cloudflare secrets → ③ 租户读 discovery，不硬编码端点 → ④ 实现授权跳转（state + nonce + PKCE S256）与服务端换 token、JWKS 验签 → ⑤ 按 `sub` 关联用户，**禁止按 email/phone** → ⑥ 实现 back-channel 端点（校验 `typ`/签名/`iss`/`aud`/`events`/`jti` 去重）→ ⑦ 租户后台用户页服务端代调管理 API → ⑧ 沙箱 S / 参考租户 R 联调。

**SDK 是 P0 交付物，但 OIDC 标准仍是契约（v2.3.1）**：平台交付 `@zeph/sdk-nextjs` 与 `@zeph/sdk-workers`，封装 state/nonce/PKCE 的 httpOnly cookie 绑定、redirect_uri 固定配置、JWKS 验签与冷却、back-channel 验签、revoke-all 覆盖 OIDC 会话、CSRF 与口令限流。**SDK 不得成为唯一接入方式**：参考租户 R 必须能仅依据《租户接入规范》以标准 OIDC 接入（FR-B36/FR-B53）。

**明确不做**：租户直连平台 D1、共享 session cookie、iframe 嵌平台后台、浏览器持有 secret、按 email 关联用户、把 introspection 当默认续期手段、定时轮询式静默续期。

---

## 五、方案对比与选型说明

### 5.1 候选方案
| 方案 | 思路 | 成本 | 复杂度 | 风险 | 上线速度 |
|---|---|---|---|---|---|
| A. Better Auth + OAuth Provider（推荐） | 中央一个实例作 IdP | 低 | 中 | 中 | 快 |
| B. 自建 OIDC Server | 手写 OAuth 2.1 | 高 | 高 | 高 | 慢 |
| C. Keycloak | 成熟 IdP，Java 栈 | 中 | 高 | 中 | 中 |
| D. 托管（Clerk/Auth0） | 省运维 | 低 | 低 | 高（数据外置 + 按用户计费） | 快 |

### 5.2 推荐结论与原生能力边界（v2.2.1 已核实重写）
**选 A。** 理由：D1 原生绑定与现有 Cloudflare 栈一致；Better Auth 官方 OAuth Provider 插件覆盖 code+PKCE S256、discovery、JWKS、ID token/UserInfo、introspection/revocation；数据在自有 D1、无 per-user 成本。核实时版本 `better-auth@1.7.29`（npm registry）。

**Better Auth 原生已具备，不得算作本项目增量（v2.2 曾误判为自研）**：

| 能力 | 核实依据 |
|---|---|
| code+PKCE S256、discovery、JWKS、ID token/UserInfo、introspection/revocation | 官方 OAuth Provider 插件文档「What the provider supports」 |
| `prompt=none`、pairwise subjects、RP-initiated logout、**back-channel logout** | 同上 + `oauth-provider/openid-connect`；**原生为 5 s 超时、不重试、无回执、无 outbox** |
| client 管理 API、`clientPrivileges`、动态注册、`rotateClientSecret` | `oauth-provider/clients`；**原生轮换让旧 secret 立即失效** |
| admin 插件 15 类用户管理 API、organization 插件多组织 + RBAC | 各自文档；**admin 无 UI**；organization 是单库多组织，不是多租户 IdP |
| username / phoneNumber / TOTP / Turnstile / HIBP / rate limit 插件 | 各插件文档；`validateUserInfo`、`setPassword`、`disabledPaths` 均原生 |
| 微信 provider | 源码 `accountSubject 优先取 unionid、缺失则取 openid`，**原生 unionid 优先、缺失退化为 openid**；`createPlaceholderEmail` 生成占位邮箱 |
| Cloudflare 硬约束 | Workers KV **不满足** `secondaryStorage` 契约（最终一致、60 s 最小过期、无原子操作）；限流须读 `cf-connecting-ip`；`waitUntil` 走 `advanced.backgroundTasks.handler` |

**真正属于本项目增量的部分**：

1. **平台后台 UI + 四角色矩阵**——admin 插件只有 API 与 admin/user 二分，没有 Super Admin / Operator / Auditor / 站点管理员。
2. **租户治理层**——`site_registry`、`claim_definition`、`client_admin_grant`、`client_user_block`、盲匹配、可信联名元数据。
3. **back-channel 可靠性层**——原生只"发出去"；重试、回执采集、M1/M2 指标、手动重投、outbox 是我们的增量。**不是重造 back-channel，是在它上面加可靠性。**
4. **`client_secret` 双 secret 重叠窗口**——原生 `rotateClientSecret` 让旧 secret 立即失效，重叠窗口自研（FR-B21）。
5. **用户生命周期**——冷静期、可撤销、三类标识符 HMAC 墓碑（原生只有硬删除 `removeUser`，且已禁用）。
6. **claim 按 client 存值 + 租户自助写入接口**——原生 `customIdTokenClaims` 是代码级配置，租户改不了。
7. **合成邮箱释放规则**——原生占位邮箱会照常进 UserInfo，必须我们拦。
8. **登录方式策略**（FR-B50）、租户级阻断、审计留存、接入规范 + 沙箱 S + 参考租户 R、TLPU 全部 FR-L。
9. **P0 SDK（v2.3.1）**——`@zeph/sdk-nextjs` / `@zeph/sdk-workers`：state/nonce/PKCE cookie 绑定、redirect_uri 固定、JWKS 冷却、back-channel 验签、会话吊销、CSRF 与口令限流（FR-B53）。
10. **OAuth client 三字段直写 + `selectAccount.page`（v2.3.1a）**——1.7.29 的 `create-client`/`update-client` 均不含 `subject_type`/`enable_end_session`/`skip_consent`，端点名也不是 `admin-update-client`；由平台单一服务函数受控直写并配 `selectAccount.page`（A-S3、PLAN §3.2、FR-B20/B25）。

**架构边界**：不 fork Better Auth 核心。差异做在自有插件 + 平台服务 + 自有 UI + 防腐适配层，详见 §5.8。

不选 B（自研密码学冲突）、C（栈不匹配）、D（身份数据外置）。

### 5.3 演进路径
| 阶段 | 层 | 内容 | 触发条件 |
|---|---|---|---|
| 阶段 0 | — | 工程基线（git/CI/Renovate/staging）、技术核实（SP-01~SP-16）、Paid 账号、域名与 issuer 固化 | 立即 |
| 阶段 1 | 基础服务 | 身份内核 + OIDC + 租户/机构/多网站配置 + **P0 SDK** + 一键接入向导 + 后台 + 审计 + 强制 2FA + B37a 规则 + MFA 必需页 + 邮件模板 + 沙箱 S + 参考租户 R + 规范 + §13.0 合规基线；**U01/U02 完整账号中心/品牌页在阶段 1 后半段完成**（依赖 client 注册表，MFA 必需页先行），不属于阶段 3 | SP 关键项（01/02/03/04/06/07/09/14/15/16）核实完 |
| 阶段 2 | 基础服务 + 业务租户 | B37b/B38/B39/B40；TLPU 接入（FR-L01~L10，多网站）；开放申请人注册；**TLPU 不开微信登录（FR-B50）** | **基础服务 DoD 通过 + 阶段 2 合规前置通过（§13.1）** |
| 阶段 3 | 基础服务 | 存量账号迁移（**不再承载页面交付**；U01/U02 已在阶段 1 后半段完成） | 阶段 1/2 稳定 30 天，SSO 系统成功率 ≥99% |
| 阶段 4 | 基础服务 | Passkey；CF Access 再评估 | 合规要求或用户反馈 |
| 阶段 5 | 平台 | 动态客户端注册 | 租户数 >10 |

> **基础服务完成定义（DoD，可执行）**
> 1. 沙箱租户 S 与参考租户 R（独立仓库、仅依赖《租户接入规范》）完成端到端 SSO。
> 2. R 接入期间 `zeph-auth` 仓库源码提交数为 0；CI 关键词扫描 0 命中（denylist 受版本控制，由评审方维护）。
> 3. FR-B37a、B33、B16/B42/B43 的行为验收全部通过。
> 4. M1、M2 各有一份压测/演练实测记录。
> 5. §13.0 合规基线 6 项全部落地。
> 6. **同邮箱跨租户注册**不产生第二个 user；membership/grant 正确，租户互不可见（FR-B51）。
> 7. **同一租户两个网站**：A 站登录后 B 站按 `silentSso` 静默或交互；三档登出符合定义（FR-C10/C12）。
> 8. **页面与邮件**：FR-U01~U04 全部通过（U01/U02 在阶段 1 后半段交付，阶段 3 仅为存量迁移），含 error/expired 状态与邮件预览/测试发送。
> 9. **P0 SDK**：Next.js + Workers 两个参考租户可仅凭 SDK + 配置完成登录/登出；不强制 SDK 也能按规范接入（FR-B53/B36）。
> TLPU **不属于 DoD**。

### 5.4 同类产品如何处理多机构与联名登录（v2.1 查证 + v2.3 补充调研）

| 产品 | 多机构方式 | 用户与 email | 联名登录页 |
|---|---|---|---|
| Better Auth | `organization` 插件是单库多组织；OAuth Provider 有 pairwise subject | 默认一个 user 池，email 唯一 | `loginPage`/`consentPage` 为 provider 级全局路径；`client_name`/`logo_uri` 不可信 |
| Auth0 | 独立 tenant 隔离；Organizations 在 tenant 内做多组织 | **明确支持 “users shared between organizations”**：一个用户池 + 多组织 membership；也支持 isolated users（一人多账号） | Universal Login 按组织配品牌 |
| Keycloak | realm-per-tenant；26 起有 Organizations | realm 内 email 唯一；跨 realm 同一邮箱是不同实体，无法共享身份 | 每 realm 独立 theme |
| ZITADEL | Instance → Organization → Project → Application | 用户属于一个 organization；同邮箱跨 org 会变成多个用户，登录歧义；org prompt 仍在 backlog | 每 org 可配登录策略 |

**本项目选择（v2.3）**：
- **全局用户池 + `cidTenantMembership` + `cidSiteGrant`**：一个 `user` 可加入多个租户；租户只看到自己的 membership/profile；同邮箱跨租户不复制账号，验证控制权后加 membership。
- **一个租户多个网站**：租户是机构，网站是 client；同租户网站共享中央 session，每站独立 `client_id`；`sub` 作用域由 `subScope` 决定（默认 `tenant`，即同租户各站同一 `sub`）。
- **新租户默认 pairwise `sub`**；同机构需全局 `sub` 的网站须 Super Admin 显式选择并标注。
- 联名信息只取平台审核过的 `cidTenantSite` 展示字段，不渲染客户端自述元数据。
- 不做 realm-per-tenant / 每租户独立用户库；强合规例外再评估。

### 5.5 基础服务参考实现与四条硬约束（v2.1 查证 + 2026-11-29 官方核实）
| 参考 | 可借鉴点 | 不照搬 |
|---|---|---|
| `zpg6/better-auth-cloudflare` | `withCloudflare()` 接线、`d1Native`、按请求创建 auth 实例、CLI 生成 schema、CF headers 识别 IP | KV secondary storage 用法 |
| `better-auth/demo/oidc-client` | OIDC client 端接线范式 | 无多租户 claim 策略 |
| `ifindev/fullstack-next-cloudflare`、`FlareStarter/flarestarter` | 工程骨架、migrations 流程 | 业务代码与 SaaS 模板 |

**四条硬约束**
1. **KV 不能作为会话状态真相源**：KV 最终一致，Better Auth 命中 secondary storage 即返回、不再查库，撤销可能 60 s 以上不生效。→ **不启用 KV secondary session caching、不启用 cookieCache**，会话以 D1 为准。
2. **需要原子操作**：KV 无法原子消费 verification / 递增限流。→ `verification.storeInDatabase: true`、`rateLimit.storage: "database"`；强一致缓存用 Durable Objects。
3. **Workers 单次请求 `waitUntil` 上限约 30 s**：跨租户 back-channel 扇出与 `1s/5s/25s` 退避重试不能在 HTTP 协程内 `sleep`，必须进 **Queues / DO Alarm / D1 任务表 + Cron** 异步执行。
4. **静默续期必须用顶层跳转，不能用 iframe 或 fetch**：IdP 与租户不同站，iframe/fetch 属第三方上下文，Safari ITP 与 Chrome 第三方 cookie 限制会导致 IdP 会话 cookie 不被发送，`prompt=none` 必然返回 `login_required`，被误判为"用户已登出"。顶层导航下 IdP cookie 是 first-party，可靠。代价是页面跳转，缓解见 FR-C04②。**该约束由 SP-14 验证。**

### 5.6 CF Access 与双层认证（第 3 轮结论，保持）
结论：**本期不用 CF Access**，后台改用 Better Auth 原生 TOTP 2FA（FR-B33）。整包域名保护会使 `/api/auth/*` 到不了 Better Auth，造成 OIDC 回调死锁；"只做身份断言"方案工程量接近子项目。

**未来若做**：读 `Cf-Access-Jwt-Assertion` 头（非 cookie）；JWKS 按 `kid` 匹配、禁止硬编码；校验 `iss`/`aud`/`exp`/`nbf`；明文头 `Cf-Access-Authenticated-User-Email` 不可单独作身份依据。（轮换周期等细节以当时文档为准，阶段 4 再核。）

### 5.7 技术核实项（阶段 0 必须完成）
> 每项给出：核实方式、默认假设、不成立时的退路、阻塞范围。结果回填"状态"列并在修订时同步。

| 编号 | 待核实事实 | 核实方式 | 核实结论 / 默认假设 | 不成立时的退路 | 阻塞 | 状态 |
|---|---|---|---|---|---|---|
| SP-01 | `better-auth` 版本与 peer 依赖 | npm registry（2026-11-29） | **`better-auth@1.7.29`**；OAuth Provider 为官方插件，成套版本以 lockfile 锁定 | 以实测可用的成套版本重新锁定 | 全部 | **已核实** |
| SP-02 | oauth-provider 是否原生支持 back-channel logout、`sid` | 官方文档 `oauth-provider/openid-connect` + 插件首页 | **原生支持** logout token、`sid`、back-channel；**5 s 超时、不重试、无回执、无 outbox**。B42/B43 改为"原生下发 + 可靠性层" | 无需退路；可靠性层仍自研 | B16/B42/B43 | **已核实** |
| SP-03 | ① 全局 `sub` = `user.id`；② pairwise 派生；③ introspection 是否查 banned；④ client_secret 双 secret；⑤ `resource` 是否签 JWT access token | 官方文档 + 源码 | ①是；②原生 pairwise；③**待 POC**；④原生 `rotateClientSecret` 让旧 secret 立即失效，**重叠窗口自研**；⑤**不配 `resource` 即 opaque；配了会签 JWT access token，其中 sub 为真实 user ID，破坏 pairwise** → 禁止使用 JWT access token | ③不可靠则靠会话撤销 + 15 min 拒期兜底；④不可行则维护窗口切换 | B13/B18/B21/B23 | **部分核实**（③待 POC） |
| SP-04 | 投递载体：Queues / Cron + outbox / DO alarm；D1 `batch()` 原子性 | Cloudflare 文档 + POC | Queues + outbox | Cron 每分钟扫描（重试节奏改"立即/1 min/5 min"，M1 重估） | B43 | 未核实 |
| SP-05 | `accountLinking` 配置项；username/phone 存储位置；微信 `accountSubject`、占位邮箱 | 官方插件文档 + `wechat.ts` 源码 | username/phoneNumber 存 **`user` 列**；社交存 `account`；微信源码 `accountSubject 优先取 unionid、缺失则取 openid`（**unionid 优先，缺失退化为 openid**）；`createPlaceholderEmail` 原生；**解绑防锁死计数是否覆盖 user 表标识符仍未核实** | 计数公式以行为测试为准；严格拒登用 hook 拦，不改 provider | B37a/b/B38/B39/B40 | **大部分已核实**（计数待验证） |
| SP-06 | `twoFactor` 与 `oauth_query` 续跳兼容；后台与 SSO cookie 隔离 | POC + issues 检索 | 可兼容；采用独立子域 | 不兼容则后台走独立登录入口 | B33 | 未核实 |
| SP-07 | `jwt` 插件私钥存储与加密、`rotationInterval`/`gracePeriod` | 文档 + 源码 | 私钥存 D1，由 `BETTER_AUTH_SECRET` 派生密钥加密 | 如不同则改 FR-B34 | B12/B34 | 未核实 |
| SP-08 | admin 插件 impersonate/removeUser 默认行为与禁用方式 | 文档 + 源码 | **admin 插件有 15 类用户管理 API、无 UI**；impersonate/removeUser 存在，需路由层 allowlist | 用自写 admin 路由替代插件 | B46 | **已核实** |
| SP-09 | `prompt=none`；`skipConsent`；token TTL | 官方文档 + 源码 | **原生支持 `prompt=none` 与 `skipConsent`**；TTL 以官方文档为准 | 不支持则续期用普通授权 | C04/B41 | **已核实** |
| SP-10 | 域名策略实现点：`user.validateUserInfo` 是否存在 | 官方文档 `users-accounts` | **`validateUserInfo` 原生存在**，覆盖创建/链接/OAuth 再登录路径 | middleware 全局拦截保留域 | B05 | **已核实** |
| SP-11 | 内置限流维度；账号维度自研；D1 写放大 | 文档 + 压测 | 内置按 IP+路径，`rateLimit.storage:"database"` 原生；**账号维度需自研**；须读 `cf-connecting-ip`，否则单桶 | 引入 Durable Object 计数 | B06 | **部分核实**（压测待做） |
| SP-12 | Workers Paid CPU 限额；scrypt 参数；D1 Time Travel；Queues | Cloudflare 文档 + 实测 | 满足 §8.1 | 调参或改 DO | B04/B49/NFR | 未核实 |
| SP-13 | 微信网站应用认证与回调域名；短信资质；数据驻留；未成年人 | 微信/运营商官方文档 + 法务 | **未知，视为阻塞**；TLPU 本期不开微信，不阻塞阶段 1 | 微信登录改独立境内部署，或不上线 | B39/B40 | 未核实（阻塞阶段 2 对应项） |
| **SP-14** | 第三方 cookie 受限下 `prompt=none` 顶层跳转能否稳定复用 IdP 会话 | 真机 POC：Safari(iOS/macOS)、Chrome、Edge、微信 WebView 各 20 次 | 顶层跳转可靠，iframe/fetch 不可靠（**待真机验证**） | 退路一：续期改"用户交互时触发"；退路二：接受 `login_required` 后走一次普通授权；退路三：本站 TTL 上调（需重估 M2） | C04/M2 | 未核实（**建议立即做**） |
| **SP-15** | `select_account` 是否需要额外配置 | Better Auth 1.7.29 源码（授权端点约 8773 行） | **必须配 `selectAccount.page`**，否则返回 `unsupported_prompt_select_account`；已在审核中定位 | 未配置则不提供多账号切换，降级为交互页选号 | B52/C12 | **已核实**（源码定位） |
| **SP-16** | 登录页同域托管与开放重定向防护 | Workers Static Assets POC + WHATWG URL 解析实测 | 登录/同意/账号页由 IdP Worker 同域托管，cookie first-party；`returnTo` 用白名单正则 + URL 二次解析，**Tab/换行/控制字符一律拒绝**（已知绕过已复现） | 跨域需 `SameSite=None` + CORS credentials，不采用 | B48/B53/U01 | **已核实**（绕过已复现） |

### 5.8 依赖与升级策略（v2.2.1 新增，架构决策）
> 目标：**差异化不与上游升级正面冲突**。Better Auth 是发动机，本项目是整车 + 维修手册 + 质保。

**包组织**（GitHub 参考：`t3-oss/create-t3-turbo` 的 `packages/auth`、`Ghost` 自有插件、`convex/better-auth` 的 `init + hooks + endpoint`）：

```text
auth-api-band/
  apps/
    admin/              平台后台 UI
    auth-ui/            登录/注册/2FA/同意页/自助中心
  packages/
    auth/               唯一 createAuth(env) 入口
    zeph-auth-plugin/   自有 server/client 插件（治理差异）
    contracts/          自有领域类型与 DTO
    events/             outbox / 投递 / 回执 / 重试
```

**导入边界**：
1. 所有 Better Auth 配置只出现在 `packages/auth`，业务代码不得直接 import Better Auth 类型。
2. 自有插件放 `packages/zeph-auth-plugin`，端点统一前缀 `/zeph-auth/*`。
3. 自定义表加 `cid_` 前缀；敏感数据不进 `user`/`session`，另建表。
4. `login_method_policy` 这类参与认证链路的规则放插件；`event_delivery`/`audit_log`/`security_event` 放平台服务层。
5. pairwise `sub` 直接用 OAuth Provider 原生能力，不自研；只把 `sub_strategy` 做成平台配置。
6. UI 完全自有，shadcn 体系（基底见 §15.7）；Better Auth 官方 demo 只当 API 调用参考。

**升级机制**（自动评估 + 人工放行）：
- lockfile 锁定 `better-auth` 精确版本；`@better-auth/core` 走 peer dependency。
- Renovate / Dependabot 每周开升级 PR。
- CI 必跑：`npx auth@latest check schema`、`generate` 后 schema diff、插件类型测试、行为回归（登录方式策略 / 盲匹配 / 租户阻断 / pairwise sub / 2FA 强制）、沙箱 S + 参考 R 端到端 SSO、back-channel 回执与静默续期。
- 大版本人工评审四项：`BetterAuthPlugin` 接口、hook context、schema、OAuth Provider 行为。
- 上游新增等价能力时，把自有 endpoint 改成兼容包装后逐步下线，不长期平行维护。

**红线**：禁改 `node_modules`；禁长期维护核心 fork；禁依赖 Better Auth 私有内部类型；禁把平台领域模型直接暴露为 Better Auth `user` 扩展字段；禁为"看起来不同"改协议层、session、密码哈希、provider 实现。若必须补丁：小补丁 + `FORK.md` 差异清单 + 上游 PR + 明确过期日期。

---

## 六、用户角色与使用场景

### 6.1 角色画像
| 层 | 角色 | 核心目标 | 典型痛点 |
|---|---|---|---|
| 基础服务 | Super Admin | 管控全部租户与账号 | 误操作无追溯 |
| 基础服务 | Operator | 封禁、查会话 | 权限过大 |
| 基础服务 | Auditor | 只读查证 | 看不到关键日志 |
| 基础服务 | 租户管理员（`tenant_admin`） | 管本租户所有网站、策略与接入 | 与平台管理员边界不清 |
| 基础服务 | 站点管理员（`site_admin`） | 只管本站配置、本站授权用户 | 跨站误操作；看不到用户是谁 |
| 基础服务 | 租户开发者 | 完成 OIDC 对接 | 文档不清、调试困难 |
| 基础服务 | 终端用户 | 管理登录方式、授权与账号 | 找不到入口 |
| 租户业务 | 申请人 / 学生（存量） | 提交申请、追踪状态 / 登录门户 | 提交后无反馈 |

> 画像基于用户提供信息与代码推断，非调研数据。
> 下文未特别区分时，“站点管理员”指 `site_admin`（单站）；“租户管理员”指 `tenant_admin`（全租户）。

### 6.2 核心用户故事
```
租户管理员：不碰 Cloudflare/CLI，在后台 10 分钟完成接入。
  验收：Given 非技术管理员，When 点“一键接入”并完成 6 步向导，
        Then 拿到 client_id/secret、测试连接变绿，本站可用统一登录。
租户管理员：给同一机构再加一个网站，用户不用重新注册。
  验收：Given 机构已有主站，When 添加招生站并开启静默登录，
        Then 已登录用户从主站跳到招生站可直接进入；关闭静默则显示交互页。
同一用户：用同一邮箱加入第二个租户。
  验收：Given 邮箱已在租户 A 存在，When 在租户 B 注册，
        Then 不创建第二个账号；验证邮箱控制权后加 B 的 membership/grant；
        A 看不到 B 的 membership。
租户开发者：只要后台配置 + 按规范实现客户端就能接入。
  验收：Given 沙箱 client 已配置，When 按《租户接入规范》实现参考租户 R，
        Then 端到端 SSO 通过，且 R 接入期间 zeph-auth 源码提交数为 0。
Super Admin：封禁一个用户并确认所有租户失效。
  验收：Given 用户已授权多个租户，When 执行封禁，
        Then IdP 会话撤销 + back-channel 下发，在线租户回执 P95 ≤60 s（M1），
        所有租户下一次校验/续期被拒 ≤15 min（M2）。
站点管理员：只阻断自己租户的某个用户。
  验收：Given 用户在租户 A、B 均有授权，When A 的站点管理员执行阻断，
        Then 用户在 A 无法登录，在 B 不受影响，全局 banned 不变。
站点管理员：确认"这个邮箱是不是本站用户"，但看不到别人的邮箱。
  验收：Given 站点管理员输入 candidate@example.com，When 提交查询，
        Then 平台只返回 {命中: 是/否, sub, 授权时间}，不返回邮箱、姓名、手机号。
终端用户：绑定新登录方式不被锁在外面。
  验收：Given 用户仅有一个登录方式，When 尝试解绑，Then 被拒绝。
申请人（阶段 2）：匿名提交后用邮箱认领并追踪状态。
  验收：Given 匿名申请成功，When 点击认领链接并以同一已验证邮箱登录 IdP，
        Then 申请绑定 sub 且只有本人可读。
```

---

## 七、功能需求
> 状态词：必须（shall）/ 应该（should）/ 可以（may）/ 禁止（must not）。
> 编号：**FR-Bxx 基础服务**、**FR-Cxx 租户通用契约**、**FR-Lxx TLPU 业务**。
> 带【SP-xx】的条款，配置项名称以核实结果为准，**验收以行为为准**。

### 7.1 基础服务 A：身份内核（FR-B01 ~ FR-B09）
| 编号 | 需求 | 优先级 | 阶段 | 验收标准（GWT） |
|---|---|---|---|---|
| FR-B01 | 必须支持邮箱 + 密码注册 | Must | 1 | Given 未注册邮箱（且未命中墓碑、非合成保留域），When 提交合法密码，Then 创建 user 并发验证邮件；密码 12–128 且不在弱口令黑名单（top-1000，估算；可用 `haveIBeenPwned` 插件原生能力）；邮箱已注册时返回通用响应（防枚举） |
| FR-B02 | 必须支持邮箱验证，**未验证邮箱不得登录、不得授权** | Must | 1 | Given 未验证用户，When 尝试登录或授权，Then 拒绝并引导重发；验证链接 24 h 有效、单次使用。合成邮箱账号不适用此条，改由手机/社交验证担保（B37a/B39）。Why：避免预注册劫持，且租户认领依赖 `email_verified` |
| FR-B03 | 必须支持找回密码 | Must | 1 | Given 已注册且非合成邮箱，When 重置成功，Then 撤销全部 session 并触发 back-channel；令牌 1 h、单次；合成邮箱请求找回时拒绝并引导补充真实邮箱 |
| FR-B04 | 密码必须用 scrypt 哈希 | Must | 1 | Given 新用户注册或**无密码账号首次设密**，When 写入 `account(providerId='credential')`，Then 为 scrypt 哈希无明文；参数 N/r/p 为可配置项，**由 SP-12 压测确定**；验收含"压测报告 + 参数记录" |
| FR-B05 | 邮箱域策略必须分两层 | Must | 1 | ① **全局层**：禁止外部注册或改名为平台保留合成域 `@no-reply.zeph-auth.internal`（SP-10）；② **租户授权层**：Given client 配置 `allowed_email_domains`，When 用户（任意渠道注册）发起对该 client 授权，Then 校验其**真实邮箱**域；域外返回 403 并给明确文案；仅合成邮箱的用户对配置域策略的 client 同样拒绝并引导补真实邮箱；未配置时放行。注册阶段可选平台级域策略（默认不启用） |
| FR-B06 | 登录与验证类端点必须限流 | Must | 1 | Given 同账号或同 IP 窗口内连续失败，When 超阈值，Then 429；计数落库（`rateLimit.storage:"database"`），只读 `cf-connecting-ip`，账号 + IP 双维度。**账号维度自研（SP-11）**：仅失败计数；渐进延迟而非永久硬锁；验证 D1 写放大在压测预算内 |
| FR-B07 | 会话状态必须以 D1 为准 | Must | 1 | Given 会话被撤销，When 任意边缘节点校验，Then 立即读库判定失效；**禁止** KV secondary session caching 与 cookieCache；默认会话 TTL 7 天可配 |
| FR-B08 | 公开端点必须由 Turnstile 保护 | Must（生产） | 1 | Given 生产环境，When 注册/找回密码/发送 OTP 缺少有效 Turnstile，Then 拒绝；密钥缺失 fail closed（503）；**使用平台自己的 widget 与密钥，不复用 TLPU**（`captcha` 插件原生支持 Turnstile）；仅 dev/staging 可关闭 |
| FR-B09 | 用户删除必须有冷静期、可撤销与墓碑 | Must | 1 | ① 触发方：Super Admin 或用户自助（FR-B45）。② Given 删除触发，Then 写 `deleted_at` + `banned`，进入 **30 天冷静期**：禁止登录与同标识符重注册；**用户自助发起者经邮件链接可撤销；管理员发起者仅 Super Admin 可撤销**；撤销后清空 `deleted_at`/`banned`，恢复原账号与租户关联。③ 到期硬删 user/session/account/consent 与 claim 值；写 **`deleted_identity_tombstone`**：对 email / phone / 微信 unionid **分别**存储 `HMAC-SHA256(独立密钥, 规范化值)` + `identifier_type`，**保留 365 天（v2.2.1 已拍板：覆盖一个完整招生周期；法务可下调至 90 天）**；④ 发 `account_deleted` 到所有有授权的租户；⑤ 审计 `target_snapshot` 只存脱敏值；⑥ **禁止使用 admin 插件自带的 removeUser**（FR-B46） |

### 7.2 基础服务 B：OIDC Provider（FR-B10 ~ FR-B18）
| 编号 | 需求 | 优先级 | 阶段 | 验收标准（GWT） |
|---|---|---|---|---|
| FR-B10 | 必须暴露 OIDC discovery | Must | 1 | Given 部署完成，When 请求 `/.well-known/openid-configuration`，Then 返回含 issuer/authorization_endpoint/token_endpoint/jwks_uri/end_session_endpoint/introspection_endpoint/revocation_endpoint 的 JSON；issuer 固化（FR-B41）。实现路径以 `@better-auth/oauth-provider` 为准：`/oauth2/authorize`、`/oauth2/token`、`/oauth2/userinfo`、`/oauth2/consent`、`/jwks` |
| FR-B11 | 授权端点必须强制 code + PKCE S256 | Must | 1 | Given 授权请求，When 无 `code_challenge` 或非 S256，Then 拒绝；Given 用户在该 client 的 `client_user_block` 中，Then 拒绝签发 code |
| FR-B12 | 必须提供 JWKS 与密钥轮换 | Must | 1 | 签名密钥每 90 天轮换（估算，对齐 SP-07）；旧公钥保留 ≥ 最长 ID token TTL + 24 h；JWKS 同时含新旧公钥；旧 token 仍可验 |
| FR-B13 | 必须签发 ID token 与 UserInfo，**claim 按 scope + client 策略显式释放** | Must | 1 | Given 授权成功，When 调用 UserInfo，Then 返回 `sub`；`email`/`email_verified` **仅当** scope 含 `email`、client 策略允许、且用户有**真实**邮箱时才返回；**合成邮箱必须省略 `email` 字段（不返回 `null`，也不返回 `@no-reply.zeph-auth.internal`）**；ID token 含 `sid`；**`user_id` 不作为独立 claim**，pairwise 租户 `sub` 不可反推 `user_id` |
| FR-B14 | 必须精确匹配 redirect_uri 与 post-logout URI | Must | 1 | Given 已注册 client，When URI 不完全匹配，Then 拒绝并记审计；不允许通配符 |
| FR-B15 | 必须支持 RP-initiated logout | Must | 1 | Given 租户发起登出，When 跳转 end_session，Then IdP 会话结束并回跳已注册 post-logout URI |
| FR-B16 | 安全事件必须扩散且有两个可测指标 | Must | 1 | Given 封禁/改密/撤销/删除/租户停用/租户级阻断任一事件，When 触发，Then ① 状态写入与事件入 outbox 在同一 D1 `batch()` 提交（B43）；② 向所有对该用户有授权的 client 投递 logout token（B42）；③ **M1**：在线租户回执 P95 ≤60 s；④ **M2**：任一 Active 租户下一次会话校验/续期被拒 ≤15 min（靠 FR-C04）；⑤ 此后该 client 的静默续期/新授权必须被拒绝 |
| FR-B17 | 必须按 client 释放 claims | Must | 1 | Given client B 配置 `department_id` 且 `user_claim_value` 有值，When 签发 token，Then 仅 B 收到；协议保留 claim（`iss`/`sub`/`aud`/`exp`/`sid` 等）不可覆盖；平台代码无租户字段名分支 |
| FR-B18 | 必须提供 introspection / revocation | Must | 1 | Given 租户携带 client 凭证查询，When token 已撤销/用户 banned/租户 disabled/租户级阻断，Then `active:false`（依赖自定义钩子，SP-03）；可主动 revoke。introspection **仅服务声明"服务端保留 token"的租户**（FR-C04⑤），不是默认续期手段 |

### 7.3 基础服务 C：租户注册与配置（FR-B19 ~ FR-B26）
| 编号 | 需求 | 优先级 | 阶段 | 验收标准（GWT） |
|---|---|---|---|---|
| FR-B19 | 必须支持创建 confidential client | Must | 1 | Given Super Admin 创建，Then 返回 client_id 与 client_secret；secret **仅显示一次**；public client 禁止注册 |
| FR-B20 | 租户配置必须覆盖接入全部字段 | Must | 1 | 字段：site_name、domain、redirect_uris、post_logout_uris、backchannel_logout_uri、backchannel_logout_session_required、scopes、claims（claim_definition）、session_ttl、logo、联系人、sub_strategy、**sub_scope（`tenant`/`site`，默认 `tenant`）**、`require_real_email`、`allowed_email_domains`、verified、introspection_mode；Given 全部填写，When 保存，Then 逐字段读回一致且无需改平台代码；回调 URI 必须 https（dev 例外 localhost）；**配置一致性守卫**：预演 ticket 绑定 env 合并后的生效配置，落盘前用清洗后的值校验（FR-C11） |
| FR-B21 | client_secret 必须可非破坏性轮换 | Must | 1 | Given 发起轮换，Then 新旧 secret **并存重叠窗口（默认 24 h，可配）**，窗口内均可换 token，窗口结束旧 secret 失效（401）；已建立 IdP session 不失效。**原生 `rotateClientSecret` 会让旧 secret 立即失效，重叠窗口为自研**（SP-03 已核实）；若自研不可行，退路为"约定维护窗口 + 立即切换"，并在规范中明示宕机窗口 |
| FR-B22 | 租户状态必须有完整生命周期 | Must | 1 | Given Active 租户，When 停用，Then 拒签新 token、introspection inactive、静默续期返回错误、下发该租户会话撤销；恢复后无需重新注册 |
| FR-B23 | `sub` 策略必须按 client 可配置，默认 pairwise，并禁用 JWT access token | Must | 1 | Given 新建 client，Then 默认 `pairwise`；同机构租户经 Super Admin 显式选 `global`；pairwise 租户所有 redirect_uri 同 host+port；**区分** `pairwiseSecret`（服务端，一次生成存 secrets，永不轮换，SP-03）与 `client_secret`（可轮换）；**不配置 `resource` 即原生签 opaque access token**；禁止把 access token 改成 JWT——JWT 会保留真实 user ID 作为 `sub`，pairwise 客户端可解码出 `user_id`，使隔离承诺失效。验收为"access token 为 opaque，解码不含 `user_id`"；客户端传 `resource` 时服务端不启用 JWT 模式；**`sub_strategy` 与 `subScope`（FR-B54）正交：前者决定派生算法（pairwise/global），后者决定 pairwise 的作用域（tenant/site）** |
| FR-B24 | 必须支持站点管理员委托（含脱敏与盲匹配） | Must | 1 | Given 站点管理员，When 访问后台，Then 只能配置本站、查看**本站用户**；跨站 403；**pairwise 租户**仅展示该 client 的 `sub`、授权时间与本站 claim 值，**不展示 email/phone/username**；global 租户的可见字段由 Super Admin 委托时勾选。**盲匹配**：站点管理员可提交一个邮箱/手机号，平台仅返回 `{命中: 是/否, sub, 授权时间}`，不回传任何 PII；查询须审计、每日配额（估算 200 次）。**严禁修改全局 `user.banned`、严禁撤销全局 IdP session**（写路径物理隔离） |
| FR-B25 | 租户创建 API 必须受严格保护 | Must | 1 | Given 仅管理员 server route，When 调用 `adminCreateOAuthClient`/`adminUpdateOAuthClient`，Then 先验 session（含 2FA 通过）+ Origin + `clientPrivileges`；无开放注册；所有 client 写入通过**单一服务函数**，同步更新 `site_registry`；**用户端 client 管理端点一律禁用**（FR-B55） |
| FR-B26 | 联名登录页必须只用可信元数据 | Must | 1 | Given 签名 `oauth_query` 带 `client_id`，Then 站点名/logo 只取 `site_registry.verified` 记录，显示签名 redirect_uri 的 host；禁止热链客户端自述 `logo_uri` |

### 7.4 基础服务 D：管理后台与权限（FR-B27 ~ FR-B31）
| 编号 | 需求 | 优先级 | 阶段 | 验收标准（GWT） |
|---|---|---|---|---|
| FR-B27 | 总览必须展示核心指标 | Must | 1 | 显示用户数、租户数、今日登录数、系统失败率、**M1 P95、M2 当前未回执租户数** |
| FR-B28 | 用户管理必须覆盖身份操作 | Must | 1 | Given 用户 >100，When 按 email/name/phone/username 搜索，Then 分页返回；详情含：已绑定登录方式、合成邮箱标注、封禁/解封/改角色、会话、授权、按 client 的 claim 值、冷静期恢复入口 |
| FR-B29 | 审计日志只读且按区间留存 | Must | 1 | 每次管理动作（成功/失败）写 `audit_log`；留存 **180–400 天（估算）**；到期由**系统定时任务**清理，任何角色无删除入口；`target_snapshot` 不含明文邮箱/手机号（脱敏 + 哈希） |
| FR-B30 | 权限必须四层矩阵 | Must | 1 | 见 §11.1；Operator 轮换 secret/改全局角色/删除用户返回 403；Auditor 仅 GET；站点管理员仅本站且不得触碰全局状态 |
| FR-B31 | 危险操作必须二次确认与 step-up | Must | 1 | 删除租户/删除用户/轮换 secret/全局封禁/改角色：弹确认对话框 + **5 min 内重新验证 TOTP**（step-up），结果入审计。**不依赖 `acr` claim**（Better Auth 官方 `acr` 固定为 `"0"`，不支持自定义 ACR 策略）；用服务端记录的近期 TOTP 验证时间戳 + 自有策略判定，并写入审计 |

### 7.5 基础服务 E：安全、合规与交付物（FR-B32 ~ FR-B36）
| 编号 | 需求 | 优先级 | 阶段 | 验收标准（GWT） |
|---|---|---|---|---|
| FR-B32 | 首个 Super Admin 必须安全引导 | Must | 1 | 仅当 DB 中管理员数 = 0 时 bootstrap 可执行，在幂等锁内完成；bootstrap 令牌一次性、仅存哈希、使用后标记 consumed；完成后写 `bootstrap_state`，运维步骤要求删除该环境变量（**不依赖环境变量自行失效**）；开放 API 无法创建管理员；首次登录强制注册 2FA（B33） |
| FR-B33 | 后台必须由**强制** 2FA 保护并有恢复机制 | Must | 1 | ① 所有后台角色（Super Admin/Operator/Auditor/站点管理员）**必须**启用 TOTP；② Given `twoFactorEnabled=false`，When 访问 `/admin/*` 或后台 API，Then 仅放行 `/admin/setup-2fa` 与 `twoFactor.enable`/`verifyTotp` 端点，其余 403；绑定完成（TOTP 验证 + 备份码已确认保存）后放行；③ `twoFactorEnabled=true` 时登录必须通过 TOTP 才建立后台会话；④ 备份码一次性；⑤ 设备丢失：由**另一名** Super Admin 重置，仅一名时走 CLI break-glass 并强制审计；⑥ 后台会话与终端用户 SSO 会话 cookie **隔离**（独立子域 / host-only / 独立前缀，SP-06）；⑦ 2FA 与 `oauth_query` 续跳兼容性在 SP-06 验证，不兼容则后台用独立登录入口；⑧ CF Access 本期不部署 |
| FR-B34 | 密钥必须集中管理并有轮换方案 | Must | 1 | Given `BETTER_AUTH_SECRET`、`pairwiseSecret`、墓碑 HMAC 密钥、Resend key、Turnstile secret、break-glass `adminUserIds`，When 检查仓库，Then 全部在 Cloudflare secrets，无硬编码；**JWKS 私钥存放与加密以 SP-07 为准**（若存 D1 由 `BETTER_AUTH_SECRET` 派生密钥加密，则必须提供该 secret 的轮换/重加密流程，备份只含密文）；`adminUserIds` 仅作 break-glass（≤2 个），使用即审计、每季度复核 |
| FR-B35 | 平台必须做到租户接入零改动 | Must | 1 | Given 第二个租户 R 接入，When 只做后台配置 + 客户端按规范实现，Then SSO 通过；`zeph-auth` 仓库无该租户的分支、常量、表名或 claim 名；CI 关键词扫描 0 命中 |
| FR-B36 | 必须交付沙箱与接入规范 | Must | 1 | Given 租户开发者 R，When 仅依据《租户接入规范》与沙箱联调，Then 在不要求平台维护者提供代码或改动的前提下通过 [验收：R 提出的"需平台方澄清"问题 ≤5 条且全部沉淀回规范]；规范含三套环境 redirect_uri、logout token 校验示例、静默续期示例（顶层跳转）、claim 管理接口调用示例、回执端点示例 |

### 7.6 基础服务 F：多登录标识符（FR-B37a ~ FR-B40）
> 登录方式集中在平台层，租户不自建登录。
> **存放（SP-05 核实）**：email、username、phoneNumber 存 `user` 表列；社交账号（含微信）存 `account(providerId, accountId)`；密码哈希存 `account(providerId='credential')`。所有标识符全局唯一、最终指向同一 `user_id`。

| 编号 | 需求 | 优先级 | 阶段 | 验收标准（GWT） |
|---|---|---|---|---|
| FR-B37a | **模型与规则**：身份主键是 `user_id`；绑定规则、合成邮箱规则、解绑防锁死生效 | Must | 1 | 以**行为**验收（挂通用 OIDC 测试 provider）：① 同邮箱、不同 provider 登录**不得**自动合并，响应不泄露账号存在性；② 仅用户**已登录**时可显式绑定；③ 不存在可绕过邮箱验证直接合并的"受信 provider"（`trustedProviders` 留空）；④ **解绑防锁死**：因 `username`/`phoneNumber` 在 `user` 表而非 `account` 表，`allowUnlinkingAll:false` 不足，服务端必须自行计数——剩余可用方式 =（有 credential 且（真实邮箱已验证 或 有 username）?1:0）+（phoneNumberVerified?1:0）+ 已绑 OAuth 账号数，**结果必须 ≥1，否则拒绝**；⑤ `email_synthetic=true` 账号：不可找回密码、不进 token/UserInfo、不作关联键、不适用域名策略；⑥ 显式绑定时邮箱不一致的处理写入配置并经测试。配置项以 SP-05 为准 |
| FR-B37b | **多标识符联调** | Must | 2 | Given 同一用户绑定 email + username + phone + 微信，When 用任一方式登录，Then 解析到同一 `user_id`，租户收到的 `sub` 不变；token 中不出现 `user_id` 字段 |
| FR-B38 | 必须支持用户名登录 | Must | 2 | Given 用户已设用户名且存在 `credential` 记录，When 以用户名+密码登录，Then 通过；归一化小写，长度 3–30，保留字黑名单；注册时 email 仍必填；**关闭**公开的 username 可用性查询端点；错误提示统一。**无密码账号前置**：Given 用户经手机号 OTP 或微信注册（无 `credential`），When 启用用户名或密码登录，Then 必须先经已验证会话调用"首次设置密码"接口创建 `credential`（走 FR-B04），未设密前密码登录返回明确引导 |
| FR-B39 | 必须支持手机号 OTP 登录 | Must（受 SP-13 阻塞） | 2 | Given 手机号（未命中墓碑），When 发送并验证 OTP，Then 建立会话并置 `phoneNumberVerified`；OTP 6 位、5 min、最多 3 次；换号需原手机号或已验证邮箱；仅手机号注册时生成合成邮箱并 `email_synthetic=1`；**防短信盗刷**：Turnstile + 同号 60 s 冷却 + 每号每日 ≤5 条 + 全局日量熔断 + 号段白名单（均估算）；**号码回收**：每 180 天或风险事件重验，敏感操作 step-up |
| FR-B40 | 必须支持微信扫码登录（仅网站应用） | Should（受 SP-13 阻塞） | 2 | Given 微信开放平台网站应用与可用回调域名，When 扫码登录，Then **v2.2.1 已拍板：必须取得非空 `unionid` 并以 `unionid` 作 `accountId`；缺失 `unionid` 则拒绝登录并服务端告警**，不得退化为单应用 `openid` 落库（防止后续补绑开放平台导致 ID 突变）。**注意：Better Auth 原生为 unionid 优先、缺失退化为 openid，严格拒登是我们用 `mapProfileToUser` / hook 加的策略，不改 provider 源码**；无 email 时生成合成邮箱；回调域名必须与开放平台配置一致；未配置不展示入口；**不支持**微信内网页授权（公众号）。**降级模式（默认关闭，须 Super Admin 显式开启并接受风险提示）**：允许以 `openid` 落库，同时记录 `provider_app_id`，后续取得 `unionid` 时必须走"账号合并审核"而非自动改 ID。**TLPU 本期不开此方式（FR-B50），即使平台已配置也不展示入口** |

### 7.7 基础服务 G：协议基线、投递、自助与运维（FR-B41 ~ FR-B55）
| 编号 | 需求 | 优先级 | 阶段 | 验收标准（GWT） |
|---|---|---|---|---|
| FR-B41 | 协议基线参数必须固化 | Must | 1 | issuer 预期为 `https://auth.api.band`，**上线后不得变更**（变更会使所有租户与 pairwise 失效）；authorization code 60 s、单次；access token 为 opaque，TTL 10 min；ID token TTL 10 min；**仅开放 `authorization_code`**，禁用 `refresh_token`、`client_credentials`、implicit；scope 目录：`openid`/`profile`/`email` + 按 client 白名单的 claim scope；同机构 verified 租户可 `skipConsent`，跨机构必须显示 consent；token 端点认证 `client_secret_basic`/`post`；TTL 配置项见 SP-09 |
| FR-B42 | back-channel logout token 规范 | Must | 1 | logout token 为 JWT（`typ: logout+jwt`），由平台 JWKS 签名；含 `iss`、`aud`=client_id、`iat`、`jti`、`events`（标准 backchannel-logout 事件；`account_deleted` 用平台定义的自有 event URI）、`sub`=**该 client 专属 sub**、`sid`（可选）；不含 `nonce`；POST `application/x-www-form-urlencoded`，超时 5 s，**2xx 即回执**；租户须校验 typ/iss/aud/jti 去重/events（FR-C07）。是否原生见 SP-02 |
| FR-B43 | 事件 outbox、投递与回执 | Must | 1 | ① 事件写 `security_event`，每个目标 client 一行 `event_delivery`，与状态变更同一 D1 `batch()` 提交（D1 无交互式事务）；② 投递器由 Queues（优选）或 Cron（退路）驱动（SP-04）；③ 失败重试 3 次（1 s/5 s/25 s；Cron 退路时重估）；仍失败标 `failed`，后台告警，Super Admin/Operator 可**手动重投**；④ 事件以 `jti` 幂等；⑤ M1 数据源 = `event_delivery.acked_at − security_event.created_at`；⑥ 租户离线时靠 FR-C04 的 15 min 静默续期兜底，计入 M2 |
| FR-B44 | 必须提供 claim 管理接口 | Must | 1 | 租户以 `client_id + client_secret`（HTTP Basic，非 OAuth grant）调用，**只能读写本 client 的**已在 `claim_definition` 登记且标记 `tenant_writable` 的 claim；值类型 string/bool/number/string[]，单值 ≤1 KB、数组 ≤20 项（估算）；跨 client 访问 403；写入记 `source=tenant` 与审计；变更无需平台代码改动 |
| FR-B45 | 必须提供终端用户自助中心 | Must | 阶段 1：邮箱/密码/会话/授权/注销；阶段 2：绑定/解绑 | Given 已登录用户，Then 可：改邮箱（新邮箱验证后生效，旧邮箱收通知）、改密码（撤销其它会话）、**首次设置密码（无密码账号，原生 `auth.api.setPassword`，非自研接口）**、查看/撤销会话、查看/撤销已授权应用、可选开启 2FA、发起账号注销（B09，可撤销）；阶段 2 增：绑定/解绑 username/phone/微信（禁止解绑最后一个） |
| FR-B46 | 必须禁用危险的内置端点 | Must | 1 | 平台路由层采用 **allowlist**：admin 插件的 impersonate、removeUser 等未在后台矩阵登记的端点一律 404/403；Given 请求 impersonate 或 removeUser，Then 拒绝并记审计；jwt 的 `/token` 与 `set-auth-jwt` 头按 §11.2 禁用（SP-07/SP-08） |
| FR-B47 | 必须支持租户级阻断 | Must | 1 | Given 站点管理员或平台管理员对"用户 × client"设置阻断，When 该用户对该 client 授权/静默续期，Then 拒绝（`access_denied`）并触发该 client 的 back-channel；**全局 `banned` 与其他租户不受影响**；记 `client_user_block` 与审计；可解除 |
| FR-B48 | 必须满足 Web 安全基线 | Must | 1 | 登录/同意/后台页：CSP 禁内联脚本、`frame-ancestors 'none'`；cookie `Secure`+`HttpOnly`+`SameSite=Lax`，可行处用 `__Host-` 前缀；所有跳转目标走精确白名单（防 open redirect）；CORS 仅允许平台自有 origin；管理端点校验 Origin；CI 含依赖漏洞扫描，高危 ≤7 天修复（估算）；上线前完成威胁建模与渗透测试（可第三方）。**出站请求（v2.3.1a 补）**：`fetch` 用 `redirect:'manual'`；discovery 返回的 `jwks_uri`/`token_endpoint`/`end_session_endpoint` 等必须与 issuer 同源或逐一通过同一白名单校验；私网/环回/链路本地及 IPv6 映射地址（含 `[::ffff:7f00:1]`、`[fd00::]`）全拒；域名先 DNS 解析再校验解析结果（防 `127.0.0.1.nip.io`）；禁止仅靠字符串前缀判断 |
| FR-B49 | 必须有备份恢复与降级预案 | Must | 1 | D1 Time Travel（保留期以 SP-12 为准）+ 每日加密导出到独立存储；目标 RPO ≤24 h（导出）、RTO ≤4 h（估算）；**每季度一次恢复演练并留记录**；IdP 不可用降级：租户已有本站会话在 TTL 内继续可用、不可新登录/续期，TLPU 保留本地登录作 break-glass；可用性 99.9% 为**内部目标（估算）**，不引用 Cloudflare 赔付 SLA |
| **FR-B50** | **登录方式必须可配置且服务端强制生效** | Must | 1（配置模型）/ 2（具体方式） | 三层控制：① 平台级总开关（是否注册 provider / 短信 / 阶段开关，服务端配置）；② 租户级开关（`client_login_method` 表：`client_id`/`method`/`enabled`/`config`/`updated_by`/`updated_at`；`method` 枚举 `email_password`/`username_password`/`phone_otp`/`wechat_qr`）；③ 用户级资格（已验证邮箱、已设用户名、已验证手机、微信有 unionid 等）。最终可用性 = 平台已启用 ∧ 租户已开放 ∧ 用户满足条件。**GWT**：Given 租户 A 关闭微信扫码，When 用户从 A 登录页发起或直接调用微信登录接口，Then 均 403 并记审计；Given 平台未配置短信，When 站点管理员尝试开启手机号 OTP，Then 禁止开启并显示原因；Given 租户所有方式被关闭，When 保存，Then 拒绝（至少保留一种）；Given 用户未设密码，When 租户启用用户名登录，Then 登录页不提示密码登录，自助中心提示"首次设置密码"。**TLPU 当前配置：email_password=on、username_password=阶段 2 开、phone_otp=off、wechat_qr=off**；敏感凭证走 Cloudflare secrets，不进数据库与后台页面 |

| **FR-B51** | **全局用户池与跨租户身份识别** | Must | 1（模型 + S/R 验证）/ 2（TLPU 实接入） | Given 同一已验证邮箱已在平台存在，When 在另一租户/网站注册，Then **不得创建第二个 `user`**；必须让用户证明邮箱控制权（登录已有账号或邮件确认），通过后仅创建 `cidTenantMembership` + `cidSiteGrant`；未证明前不得授予任何租户访问；响应不得泄露邮箱是否存在；同一人多邮箱经本人分别登录确认后可关联/合并，禁止管理员静默合并；全局删除/封禁影响所有租户，租户移除/封禁只影响该租户；同一邮箱被多人共用的边缘场景按 §15.9 处理 |
| **FR-B52** | **静默登录必须是网站级选项** | Must | 1（配置模型 + 多站行为，S/R 验证） | `silentSso` 枚举 `off`/`on`/`ask`，默认 `off`；`off` 时一律显示交互页；`on` 时顶层跳转 `prompt=none`，`login_required` 降级交互页；多账号用 `prompt=select_account`，**必须配置 `selectAccount.page`**（1.7.29 未配置直接返回 `unsupported_prompt_select_account`）；禁止 iframe/fetch；`on` 时“退出本站”**升级为退出统一登录**（只向本租户所有 site 发 back-channel），**不写站点级抑制标记**（租户域 cookie 平台读不到、平台侧标记需租户额外调 API）；不得退出后立即被静默重登；租户可设默认值，网站可覆盖；变更记审计 |

| **FR-B53** | **租户侧 SDK 必须作为 P0 交付物** | Must | 1 | 交付 `@zeph/sdk-nextjs` 与 `@zeph/sdk-workers`：封装 authorize 跳转、state/nonce/PKCE 绑定 httpOnly 临时 cookie、redirect_uri 固定配置、JWKS 验签 + 强制刷新冷却、back-channel 验签 + jti 去重、revoke-all 覆盖本站与 OIDC 会话、Origin/CSRF 校验、OIDC 模式口令通道限流。**SDK 不得成为唯一接入方式**：参考租户 R 必须能仅依据《租户接入规范》以标准 OIDC 接入（FR-B36）。**P2 待办（纳 SDK backlog，非本期 DoD）**：callback `error_description` 固定文案不回显、`kty`/`alg` 对照、ID token `alg` 与 discovery 交集、logout token 禁带 `nonce`、`client_secret_basic/post` 按 discovery 自动选择、续期计时器防频繁跳转与草稿保存、`markPreviewVerified` 状态检查、`requestedBy` 校验或改注释 |
| **FR-B54** | **`sub` 作用域必须租户级可配** | Must | 1 | `subScope` 枚举 `tenant`/`site`，默认 `tenant`；`tenant` = 同租户所有网站派生同一 `sub`（对齐 Auth0 Organizations 的 org 级 pairwise）；`site` = 每个 client 独立派生。两者均基于 `pairwiseSecret`，对外不可反推 `user_id`；`user_id` 永不作为独立 claim；**与 `sub_strategy`（FR-B23）正交：B23 决定派生算法，本条决定 pairwise 作用域**；租户级策略可覆盖默认值，变更记审计 |
| **FR-B55** | **用户端 client 管理端点必须禁用** | Must | 1 | Given 普通注册用户，When 调用 `/oauth2/create-client`、`/oauth2/update-client`、`/oauth2/delete-client`、`/oauth2/get-clients`（**路径以实测/源码为准，A-S3 已证明官方端点名并非 `admin-update-client`**），Then 一律 403/404；client 创建/更新仅经管理员 server route（FR-B25）；`public-client-prelogin` 只返回 `site_registry.verified` 的审核元数据；Given 用户自建名为“TLPU”的 client，Then 登录页不得显示该名称 |

> FR-B50 的实现落点：策略判定放自有插件并参与认证链路（`packages/zeph-auth-plugin`），配置表加 `cid_` 前缀；前端隐藏按钮不算配置化，服务端必须按 `client_id` 强制校验。

### 7.8 租户通用接入契约（FR-C01 ~ FR-C14）
> 由基础服务团队定义并交付规范，各租户（含 TLPU）实现。

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-C01 | 必须注册 client 并保管 secret | Must | secret 只经环境变量注入，不进前端/仓库 |
| FR-C02 | 登录入口必须跳转 IdP | Must | 携带 state + nonce + PKCE S256 + client_id；回跳校验 code/state/iss |
| FR-C03 | 必须服务端换 token 并建本站会话 | Must | 服务端 POST token；用 JWKS 验签 ID token（state/nonce/iss/aud/exp）；建立本站会话并**记录 `sub` 与 `sid`**（二者均非秘密）；**不申请 offline_access**；**不把 token 发给浏览器、不落业务库、不进日志**；access token 默认用完即弃（introspection 模式例外见 C04⑤） |
| FR-C04 | 本站会话 TTL 与续期必须受控 | Must | ① 本站会话**绝对 TTL ≤15 min**，且每次敏感写操作前必须重新校验会话有效性；② 到期必须向 IdP 发起**静默重新授权**：`prompt=none` + **顶层跳转**（禁止 iframe/fetch，SP-14），带 `state` 与回跳参数，续期后返回原页面；触发时机**优先在用户交互时**（路由切换、提交前），不做后台定时轮询；③ IdP 返回 `login_required`/`access_denied`/租户停用/阻断/封禁 → 租户**立即结束本站会话**；④ **默认不依赖 introspection、不保存 token**；⑤ 可选"introspection 模式"：租户在 client 配置声明后，可将 opaque access token 保存于**服务端会话存储**（加密，不进业务库、不进日志，生命周期 ≤ 本站会话），用于敏感操作前调用 introspection；该模式须在《接入规范》中标注为"非常规路径" |
| FR-C05 | 必须以 `sub` 为关联键 | Must | Given 用户改邮箱/换手机，When 再次登录，Then 仍映射同一本地用户；禁止按 email/phone 关联；不假设一定有 `email` claim |
| FR-C06 | 本站 RBAC 必须独立 | Must | 中央用户为普通身份，访问租户后台仍按本站矩阵；IdP 不授予站点角色 |
| FR-C07 | 必须处理 logout 与安全事件通知 | Must | 提供 back-channel 端点；校验 `typ`、签名（JWKS）、`iss`、`aud`、`events`、`jti` 去重；清除对应 `sub`/`sid` 的本站会话；收到 `account_deleted` 清除 `sub` 映射；2xx 表示已处理 |
| FR-C08 | 本站业务库禁止存身份秘密 | Must | Given OIDC 登录完成，When 检查租户**业务库**，Then 无 password_hash、access_token、refresh_token；仅存 `sub` 映射（introspection 模式的会话存储例外见 C04⑤） |
| **FR-C09** | **租户必须提供本站用户管理页** | Must | 页面在**租户后台**（如 TLPU admin）自建，数据源以 `sub` 为键；覆盖：本站用户列表、本地 RBAC 与业务字段、邀请/预登记（不代建平台账号）、盲匹配（FR-B24）、claim 值维护（仅 `tenant_writable`）、租户级阻断/解除（FR-B47）、本站会话与回执只读视图。**禁止**：把平台后台 iframe 嵌入（与 FR-B48 `frame-ancestors 'none'` 冲突，且第三方 cookie 会失效）；在租户后台做全局封禁/改密/改邮箱/改 2FA/删除/全局角色/撤销 IdP 会话/创建或轮换 client secret/改 sub 策略。**集成方式**：浏览器只访问租户后台，租户后端用 `client_id + client_secret + actor_sub` 调平台管理 API，平台校验 `tenant_admin` / `site_admin` 分层授权并写审计；高危操作要求近期 TOTP step-up。**区分管理员来源**：平台侧租户/网站管理员（授权来自 `cidTenantAdmin`）与租户本地 RBAC 管理员来源不同，不自动继承 |
| **FR-C10** | **必须支持一个租户下多个网站** | Must | Given 租户 T，When 创建/绑定多个网站，Then `cidTenant`/`cidTenantSite`/`cidTenantMembership`/`cidSiteGrant` 正确；同租户多站共享 `user` 与中央 session，每站独立 `client_id`；`subScope=tenant`（默认）时同租户各站 `sub` 相同，`site` 时各站不同（FR-B54）；`tenant_admin` 看全租户，`site_admin` 只看单站；跨站/跨租户隔离由 `tenantId`/`siteId` 复合约束保证，不能只靠应用层过滤 |
| **FR-C11** | **必须提供租户后台一键接入向导** | Must | Given 非技术租户管理员，When 在租户后台点“一键接入”，Then 6 步向导（机构/网站/回调/登录方式/策略/创建测试）≤10 分钟完成；默认回调 `${origin}/api/auth/callback`、pairwise、`subScope=tenant`、`enableEndSession`、`skipConsent`（第一方）；secret 只显示一次；测试连接给可读结果；全程不需要 Cloudflare/D1/CLI；支持“添加第二个网站”。**Tenant bootstrap**：首个租户及每个新租户由平台 Super Admin 创建并指定 `tenant_admin`，不提供公开租户注册。**配置一致性守卫**：预演 ticket 绑定 `{issuer, clientId, redirectUri}`（env 合并后的生效值），切换守卫比对清洗后落盘值，禁止“预演 A、切换 B”与“守卫放行但落盘清空” |
| **FR-C12** | **必须支持同租户多站 SSO 与三档登出** | Must | Given 用户在站 A 登录，When 访问站 B 且 `silentSso=on`，Then 顶层 `prompt=none` 静默建 B 会话；`off` 则显示交互页；登出分“本站 / 统一登录 / 全局”：统一/全局必须 back-channel 到所有相关 site；`silentSso=on` 时本站退出不得被立即静默重登（FR-B52） |
| **FR-C13** | **租户/网站策略必须分层继承** | Must | Given 平台默认、租户策略、网站策略，When 解析登录方式、`require_real_email`、session TTL、claim、`silentSso`、`subScope`，Then 网站覆盖租户、租户覆盖平台；未配置继承上层；变更记审计；不得跨租户读取策略；策略解析结果对同一请求稳定 |
| **FR-C14** | **OIDC 模式下口令通道必须受限** | Must | Given 租户站以 OIDC 模式运行，When 未设置 `BQL_AUTH_FORCE_MODE=true`，Then 后台口令登录入口不可用且接口返回 403；Given 强制模式开启，When 口令登录失败，Then 按 IP 失败限流并写审计；口令登录不得绕过管理员强制 2FA（FR-B33）。参考实现由 P0 SDK 提供（FR-B53） |

### 7.9 租户业务层：TLPU 作为第一个业务租户（FR-L01 ~ FR-L10）
> **阶段 2，不属于基础服务交付范围**。启动前须通过阶段 2 合规前置（§13.1）。

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-L01 | 申请人必须使用独立登录入口 | Must | Given 申请人，When 访问 `/apply/login`，Then 跳转 IdP；本地员工/学生登录与 `admin_users` 链路**零改动**，现有 77/77 安全测试原样通过 |
| FR-L02 | 必须支持双认证共存 | Must | 本地管理员 token 与申请人 OIDC 会话到达 `requireAuth` 时两类身份均能识别；角色来源不混用；申请人不获得 `admin_users` 角色 |
| FR-L03 | 匿名申请必须保持并支持防预抓取认领 | Must | ① 确认邮件带一次性认领链接（72 h）；② **`GET /apply/claim?token=` 必须是幂等只读页**：只渲染申请摘要与当前登录状态，**绝不消耗 token**（防企业邮箱 Safe Links 预扫描把链接废掉）；未登录则引导 `/apply/login` 并回跳；③ 用户点击按钮才发起 **`POST /api/applications/claim`**（校验 Origin/CSRF），此时才核销 token 并原子写入（`UPDATE … WHERE idp_sub IS NULL`）；④ **认领条件**：链接有效 + IdP 返回 `email_verified=true` 且为真实邮箱 + 与申请邮箱一致（规范化比较）；⑤ 禁止仅凭邮箱相等自动绑定；链接被转发时，非申请邮箱持有人无法完成认领 |
| FR-L04 | 申请人必须能读取本人状态 | Must | `GET /api/applications/mine` 只返回该 `sub` 的申请；不得复用管理员列表端点 |
| FR-L05 | 已登录提交必须写 `sub` | Must | `applications` 增加 **`idp_sub`**（命名避免与平台 `user_id` 混淆；若 TLPU 沿用 `user_id` 列名，须在 TLPU 文档注明其值为 `sub`）；匿名记录认领后回填 |
| FR-L06 | 录取不得产生第二套密码身份 | Must | 申请人已有中央身份时，`enrollStudent()` 只建立 `students → sub` 映射，不创建学号本地密码账号 |
| FR-L07 | 必须维持双 schema 纪律 | Must | 生产 D1 `students.year`、本地 SQLite `enrollmentYear`，写入映射时显式按环境传列名，不破坏对齐门禁 |
| FR-L08 | 必须实现 back-channel 端点 | Must | 满足 FR-C07；平台下发 logout/删除事件，TLPU 校验后清本地会话与映射；记录 `sub`/`sid`；**不使用"按 sid 做 introspection"**（非标准） |
| FR-L09 | 本站 13 权限点必须不受 IdP 影响 | Must | 中央用户改角色，TLPU 权限仍按 `Super Admin/Editor/Student` 与 13 权限点判定 |
| FR-L10 | 业务邮件必须与平台密钥隔离 | Must | TLPU 使用自己的 Resend key 与已验证发信域，不共用平台密钥 |

### 7.10 平台用户体验：登录页面与邮件模板（FR-U01 ~ FR-U04）
> 对外服务不能只给 OIDC 端点；页面与邮件是平台交付物，不是租户自己拼。

| 编号 | 需求 | 优先级 | 验收标准（GWT） |
|---|---|---|---|
| FR-U01 | **必须提供完整登录页面集** | Must | 至少覆盖：`/login`、`/register`、`/verify-email`、`/verify-email/sent`、`/forgot-password`、`/reset-password`、`/2fa`、`/2fa/setup`、`/2fa/recovery`、`/consent`、`/logout`、`/error`、`/locked`；账号中心覆盖 `/account`（资料/安全/会话/授权应用/改邮箱/删除）。每页有 loading / empty / error / expired 状态；按 `client_id` 解析 site→tenant 并显示网站名；中英双语；移动端可用、键盘可达 |
| FR-U02 | **页面必须可品牌化且不泄露内部错误** | Must | Given 租户/网站品牌配置，When 渲染登录页，Then 显示审核过的名称/logo/主色；错误映射为可读文案 + 下一步，不显示堆栈/内部 code；WCAG AA；错误 `aria-live`；不泄露账号是否存在；品牌配置只取平台审核字段，不渲染 client 自述元数据 |
| FR-U03 | **必须提供完整事务邮件模板** | Must | 覆盖：验证邮箱、重发验证、重置密码、改邮箱（旧/新）、密码已修改、2FA 开启/关闭、新设备登录、删除账号确认、账号已删除、租户邀请、安全告警；每类含 HTML + 纯文本、中英双语、租户/网站品牌、变量白名单；模板可预览、可发送测试邮件；不得只发 HTML。**改邮箱撞到已存在邮箱时不得静默覆盖**，走本人确认后合并；未确认前新邮箱保持 unverified、旧邮箱继续可用 |
| FR-U04 | **邮件必须安全可送达** | Must | 链接只指向 `auth.api.band`；token 单次、短 TTL；不把用户输入当跳转地址；发件域完成 SPF/DKIM/DMARC；按模板/邮箱/IP 限流；退信/投诉进抑制列表；provider 失败可重试/降级并记录；发送日志不含正文敏感信息；任意收件人发送需 Cloudflare Workers Paid，未开通时给明确配置提示 |

### 7.11 分层需求汇总
| 层 | 编号段 | 条数 | 实现方 | 阶段 |
|---|---|---|---|---|
| 基础服务 A–E | FR-B01 ~ B36 | 36 | zeph-auth | 1 |
| 基础服务 F | FR-B37a/B37b/B38/B39/B40 | 5 | zeph-auth | B37a 阶段 1；其余阶段 2 |
| 基础服务 G | FR-B41 ~ B55 | 15 | zeph-auth | 1（B45 部分阶段 2；B50 阶段 1；**B52 阶段 1 含多站行为 + S/R 验证，DoD #7 验收**；B53/B54/B55 均阶段 1，工程落点见 PLAN Phase 2.5 / Phase 2 / Phase 1） |
| 租户通用契约 | FR-C01 ~ C14 | 14 | 各租户 + 平台 P0 SDK | 全部阶段 1（规范/沙箱/SDK/C10~C13/C14；C10~C13 工程落 PLAN Phase 3，DoD #7 验收）；**C09 在阶段 1 为 S/R 最小实现，TLPU 完整租户用户管理页（FR-L）在阶段 2** |
| 平台体验 | FR-U01 ~ U04 | 4 | zeph-auth | 1（U03/U04 + MFA 必需页先行；U01/U02 完整页同在阶段 1 后半段，不属阶段 3） |
| TLPU | FR-L01 ~ L10 | 10 | TLPU 仓库 | 2 |
| **合计** | | **84**（v2.3.1 新增 B53/B54/B55、C14；v2.3 为 80，v2.2.1 为 70） | | |

---

## 八、非功能需求

### 8.1 性能（目标均为估算，上线前压测）
| 项 | 指标 | 口径 |
|---|---|---|
| 登录端到端 P95 | ≤ 800 ms（含 Turnstile） | 边缘实测；服务端 P95 ≤ 300 ms（不含人机验证），**scrypt 参数须在此预算内**（FR-B04，SP-12） |
| discovery 响应 | ≤ 200 ms | 边缘缓存 |
| 后台列表首屏 | ≤ 1.5 s | 1000 条分页 |
| 登录/账号页首屏 | ≤ 1.5 s（4G，边缘缓存静态资源） | 不含邮件/第三方字体；LCP 目标 |
| 事务邮件发送 | API P95 ≤ 2 s；异步重试不阻塞登录 | provider 回执；模板构建期预渲染，不在请求内渲染 |
| M1 | P95 ≤ 60 s | 见 §2.3 |
| 容量 | D1 单库上限、单次调用查询数以 Cloudflare 当前官方限制为准（SP-12） | — |

> **开发启动门禁**：确认 Workers Paid 的 CPU 限额（Free 的 10 ms 不足以支撑 scrypt）；scrypt、discovery、授权端点均在 Paid 环境压测，超限则调参或改 Durable Objects。

### 8.2 安全
- 密码：scrypt；`minPasswordLength:12`、`maxPasswordLength:128`、弱口令黑名单。
- 传输：全站 HTTPS。
- Token：confidential client；code→token 服务端完成；**统一 opaque access token**：不配置 `resource` 即原生 opaque，禁用 JWT access token（其 `sub` 为真实 user ID，会破坏 pairwise）；DPoP 视 SP 结果，不作本期验收项。
- CSRF/Origin：管理端点与认领 POST 均验 Origin。
- 后台：强制 TOTP + 备份码 + step-up + cookie 隔离（FR-B33）；禁用危险端点（FR-B46）。
- 账号绑定：行为级验收（FR-B37a），含解绑防锁死计数。
- 合成邮箱：不参与任何身份判定，不出现在 token。
- 限流：database 存储、只读 `cf-connecting-ip`、账号 + IP 双维度；OTP 加成本熔断。
- 审计：管理动作全留痕，只读，180–400 天。
- 会话：不启用 KV secondary caching / cookieCache；续期只用顶层跳转。
- Web 基线：FR-B48。

### 8.3 可用性 / 兼容
- 内部可用性目标 99.9%（估算，非 SLA 引用），降级预案见 FR-B49。
- 浏览器：Chrome / Safari / Edge 最近两个大版本；微信内置浏览器（阶段 2 微信登录）。
- 无障碍：关键操作键盘可达，对比度符合 WCAG AA。

### 8.4 视觉主题
设计规范已移出 PRD，见 §15.7（设计输入，非需求）。

---

## 九、业务流程与状态流转

### 9.1 OIDC 授权码流程（PKCE）与本站会话续期
```
[租户] 顶层跳转 /oauth2/authorize（code_challenge=S256、state、nonce、scope）
  → [平台] 无 session → loginPage（后台 2FA 不在此流程）；需同意 → consentPage
  → [平台] 校验：未 banned、未在冷静期、未被租户级阻断、client Active、
             域名策略 / require_real_email / 合成邮箱
  → [平台] 回调 redirect_uri（code/state/iss）
  → [租户] 服务端 POST /oauth2/token → opaque access_token + ID token（含 sid）
  → [租户] JWKS 验签 ID token → 建本站会话（记录 sub、sid；绝对 TTL ≤15 min）
  → [租户] access_token 默认丢弃

本站会话到期或敏感操作前：
  [租户] 顶层跳转 /oauth2/authorize?prompt=none&state=…（带回跳地址）
    → 成功：重建本站会话（并刷新 claim 值）→ 返回原页面
    → login_required / access_denied / 租户停用：结束本站会话 → 登录页
```
> 路径以 discovery 为准。机密客户端不申请 refresh token。
> **禁止**用隐藏 iframe 或 `fetch` 调 `/oauth2/authorize` 做续期（SP-14）：第三方上下文下 IdP cookie 不可靠，会误判为登出。

### 9.1.1 同租户多网站 SSO（v2.3）

```
Site A 登录 → auth.api.band 建中央 session → 回 A 换 code → A 建本站 session
访问 Site B：
  silentSso=on  → 顶层 /oauth2/authorize?prompt=none → 有中央 session → 直接回 code
  silentSso=off → 正常交互页（可显示已登录账号，要求确认）
  silentSso=ask → “继续使用当前账号登录？”确认页
→ B 换 code → B 建本站 session；`subScope=tenant`（默认）时 sub 相同、`site` 时不同；client_id 各站不同
```

**三档登出**

| 操作 | 平台行为 | 租户网站行为 |
|---|---|---|
| 退出本站 | `silentSso=off` 不动中央 session；`on` 时**升级为退出统一登录**，只向本租户所有 site 发 back-channel | 清本站 session；**不再写站点级抑制标记**（v2.3.1，FR-B52） |
| 退出统一登录 | 清中央 session + 向同租户所有 site 发 back-channel logout | 各 site 清本地会话 |
| 全局退出 | 清中央 session + 向所有租户 site 发 back-channel logout | 各 site 清本地会话 |

> 跨租户同邮箱：不复制 user；在第二个租户注册时验证邮箱控制权，通过后加 `cidTenantMembership` + `cidSiteGrant`（FR-B51）。租户 A 看不到租户 B 的 membership。

### 9.2 封禁与安全事件扩散
```
管理员/系统触发 → D1 batch（原子）：
   ① 写 user.banned（或阻断/删除/改密标记）
   ② 删除 IdP session
   ③ 写 security_event + 每个目标 client 一条 event_delivery(pending)
   ④ 写 audit_log
投递器（Queues/Cron）→ POST logout_token 到各租户 backchannel_logout_uri
   → 2xx：acked，记录 acked_at（M1）
   → 失败：重试 3 次 → failed → 后台告警，可手动重投
租户离线：本站会话到期（≤15 min）时静默续期被拒（M2 兜底）
```

### 9.3 租户状态机
| 状态 | 触发 | 目标 | 后续 |
|---|---|---|---|
| 未注册 | 管理员创建 | Active | 编辑、停用、删除 |
| Active | 停用 | Disabled | 拒签、续期报错、下发撤销；可恢复 |
| Disabled | 恢复 | Active | 无需重新注册 |
| Active/Disabled | 删除 | Deleted | 保留审计快照 |

### 9.4 用户状态机
| 状态 | 触发 | 目标 | 说明 |
|---|---|---|---|
| 未验证 | 邮箱验证 / 首次绑定真实邮箱 | 已验证 | **未验证不可登录/授权**（合成邮箱账号以手机/社交验证替代） |
| 已验证 | 全局封禁 | 已封禁 | 撤销会话 + 下发 |
| 已封禁 | 解封 | 已验证 | 需重新登录 |
| 已验证/已封禁 | 删除（Super Admin 或自助） | 冷静期（30 天） | 禁止登录与同标识符重注册；可撤销（见 B09） |
| 冷静期 | 撤销删除 | 已验证 | 清空 `deleted_at`/`banned`，恢复原账号与租户关联 |
| 冷静期 | 到期（Cron） | 已删除 | 硬删，写标识符哈希墓碑（365 天），发 `account_deleted` |
> 租户级阻断是"用户 × client"的独立状态，不改变上表。

### 9.5 TLPU 申请人流程（阶段 2）
```
匿名提交 → 确认邮件（一次性认领链接 72 h）
  → 安全网关预扫描 GET /apply/claim?token=… → 只读页，不消耗 token
  → 申请人打开 → 未登录则 /apply/login → IdP 注册/验证/登录 → 回跳
  → 确认页展示申请摘要 → 点击「确认认领」→ POST /api/applications/claim（验 Origin/CSRF）
  → 校验 email_verified + 邮箱一致 → 原子 UPDATE … WHERE idp_sub IS NULL
  → GET /api/applications/mine
  → 录取：有中央身份者只建 students → sub 映射
```

---

## 十、数据与埋点需求

### 10.1 基础服务数据表
> **命名约定**：数据库列用 snake_case，应用层属性用 camelCase（如 `email_synthetic` ↔ `emailSynthetic`），两者在 ORM/映射层显式转换，禁止两套并存。

| 表 | 用途 | 关键字段 |
|---|---|---|
| `user` | 统一身份 | id, email（唯一）, emailVerified, **email_synthetic**, name, role, banned, banReason, banExpires, deletedAt, deletionInitiator, **username**(唯一, 阶段 2), displayUsername, **phoneNumber**(唯一, 阶段 2), phoneNumberVerified, twoFactorEnabled；**不存租户业务字段** |
| `session` | IdP 会话 | id, token, userId, expiresAt, ipAddress, userAgent |
| `account` | 凭证与社交绑定 | id, userId, providerId（credential / wechat / 其他）, accountId（credential 为 userId，wechat 为 unionid）, password（scrypt，仅 credential）, provider_app_id（微信降级模式用） |
| `two_factor` | 2FA | id, userId, secret（加密 TOTP 种子）, backupCodes（加密） |
| `verification` | 验证令牌 / OTP | identifier, value, expiresAt |
| `user_claim_value` | 通用 claim 值 | user_id, client_id, claim_name, value, source, updated_at；唯一键 (user_id, client_id, claim_name) |
| OAuth Provider 相关 | client/consent/token | client_id, redirect_uris, scopes, disabled, subject_type |
| `rate_limit` | 限流计数 | key, count, window（落库） |
| `jwks`（插件表） | 签名密钥 | 以 SP-07 为准 |

> **v2.3 全局用户池约束**：`user` 在平台内全局唯一，**不加 `tenant_id`**；用户属于哪个租户、能访问哪个网站由 `cidTenantMembership` / `cidSiteGrant` 表达。同一邮箱在第二个租户注册时，不创建第二个 `user`（FR-B51）。租户本地业务字段放租户库，不塞 `user`。

### 10.2 平台自建表
> v2.2.1 起新增表统一 `cid_` 前缀，与 Better Auth 插件表区分（§5.8）；本版 FR 引用的已有表名保持不变，按迁移计划逐步对齐。

| 表 | 用途 | 关键字段 |
|---|---|---|
| **`cidTenant`** | 机构/租户 | id, name, slug, status（active/suspended/deleted）, default_policy_json, branding_json, created_at |
| **`cidTenantSite`** | 机构下的网站 | id, tenant_id, client_id（唯一）, name, domains_json, status, branding_json, created_at；`tenant_id + client_id` 唯一 |
| **`cidTenantMembership`** | 用户属于哪个租户 | tenant_id, user_id, status（pending/active/suspended/removed）, joined_at, removed_at；**唯一 (tenant_id, user_id)**；**不放租户业务 profile（v2.3.1）** |
| **`cidSiteGrant`** | 用户能访问哪个网站 | site_id, user_id, status, granted_at, revoked_at；**唯一 (site_id, user_id)**；**降为 `oauthConsent` 的只读投影，不放 roles/claims（v2.3.1）** |
| **`cidTenantAdmin`** | 租户/网站管理员 | tenant_id, site_id（可空，空=全租户）, user_id, role（tenant_admin/site_admin）, granted_by, revoked_at |
| **`cidTenantPolicy`** | 租户级策略 | tenant_id, login_methods_json, require_real_email, session_ttl, claim_policy_json, silent_sso（off/on/ask）, **sub_scope（tenant/site，默认 tenant）**, updated_by |
| **`cidSitePolicy`** | 网站级覆盖 | site_id, login_methods_json, redirect_uris, branding_json, silent_sso, **sub_scope（可空，覆盖租户默认；v2.3.1a）**, updated_by |
| `audit_log` | 管理动作 | actor_id, action, tenant_id, site_id, target_type, target_id, result, timestamp, target_snapshot（脱敏）；留存 180–400 天 |
| `site_registry` | 兼容旧名；建议由 `cidTenantSite` 取代 | tenant_id, client_id, site_name, domain, owner, logo, contact, sub_strategy, require_real_email, allowed_email_domains, backchannel_logout_uri, backchannel_logout_session_required, introspection_mode, verified；**协议字段（redirect_uris、scopes、disabled）以 OAuth client 表为准，仅通过 B25 单一服务函数同步** |
| `claim_definition` | claim 定义 | client_id, claim_name, type, max_len, tenant_writable |
| `client_admin_grant` | 站点管理员委托 | client_id, user_id, granted_by, visible_fields, revoked_at |
| `client_user_block` | 租户级阻断 | client_id, user_id, blocked_by, reason, created_at, revoked_at；联合主键 (client_id, user_id) |
| `client_login_method`（FR-B50） | 租户登录方式策略 | client_id, method（email_password/username_password/phone_otp/wechat_qr）, enabled, config（非敏感）, updated_by, updated_at；联合主键 (client_id, method) |
| `security_event` | 安全事件 | id, type, user_id, tenant_id, site_id, jti_base, created_at |
| `event_delivery` | 每 client 投递状态 | event_id, client_id, status, attempts, next_attempt_at, acked_at, last_error |
| **`cidConnectLink`** | 租户后台一键接入短时链接 | id, tenant_id, created_by, token_hash, return_url, expires_at, consumed_at |
| **`cidEmailLog`** | 事务邮件发送结果（不存正文） | id, tenant_id, site_id, template, locale, status, provider_message_id, error_code, created_at |
| **`deleted_identity_tombstone`** | 删除墓碑（多标识符） | identifier_hash（HMAC-SHA256）, identifier_type（email/phone/wechat_unionid）, created_at, expires_at；唯一键 (identifier_hash, identifier_type) |
| `bootstrap_state` | 引导状态 | done, consumed_at |

### 10.3 租户侧数据表（不属于平台）
| 租户 | 表/字段 | 说明 |
|---|---|---|
| TLPU | `applications.idp_sub` | 存 `sub`；认领后回填 |
| TLPU | `students` 映射列 | 存 `sub`；不存密码哈希（列名见 FR-L05/L07） |
| TLPU | 本站 `audit_log` | 业务动作审计 |

> 平台不设 `application_user_link`；租户本地映射仍以 `sub` 为键。平台侧用 `cidTenantMembership` / `cidSiteGrant` 表达“用户属于哪个租户、能访问哪个网站”，不复制 `user`。

### 10.4 埋点事件
| 事件名 | 触发 | 字段 |
|---|---|---|
| `auth.register` | 注册成功 | user_id（脱敏）, timestamp |
| `auth.email_verified` | 验证完成 | user_id, timestamp |
| `auth.login_success` | 登录成功 | user_id, client_id, method |
| `auth.login_failed` | 登录失败 | client_id, reason_class（credential/system/ratelimit）, ip（脱敏） |
| `oauth.token_issued` | token 签发 | client_id, grant_type, scope |
| `oauth.silent_renew` | 静默续期 | client_id, result |
| `auth.silent_sso` | 静默登录尝试（v2.3） | tenant_id, site_id, client_id, result（success/login_required/error） |
| `tenant.site_created` | 机构添加网站 | tenant_id, site_id, actor_id |
| `tenant.connect_completed` | 一键接入完成 | tenant_id, site_id, duration_ms, failed_step |
| `tenant.membership_added` | 同邮箱加入第二租户 | tenant_id, user_id（脱敏）, method（login/email_confirm） |
| `email.sent` | 事务邮件发送 | template, locale, status, provider_message_id（不含正文） |
| `security.event_created` | 安全事件产生 | event_id, type, target_clients |
| `security.ban_propagated` | 单个 client 回执 | event_id, client_id, latency_ms, result |
| `admin.action` | 管理动作 | actor_id, action, target_id, result |

> 不记录密码、token、完整 IP、完整手机号；留存 ≥180 天，到期归档删除（由系统任务执行）。

### 10.5 最小数据能力
- 总览：用户数、租户数、今日登录数、系统失败率、M1 P95、M2 未回执租户数。
- 审计可查"谁在何时改了什么"；`security.ban_propagated` 可算 M1。

---

## 十一、权限与安全要求

### 11.1 基础服务权限矩阵
| 功能 | Super Admin | Operator | Auditor | 站点管理员 |
|---|---|---|---|---|
| 租户增删改停用 | ✅ | ❌ | ❌ | ❌ |
| 租户查看 | ✅ | ✅ | ✅ | 仅本站 |
| 轮换 client_secret | ✅ | ❌ | ❌ | ❌ |
| 用户**全局**封禁/解封 | ✅ | ✅ | ❌ | ❌（严禁） |
| **租户级阻断/解除** | ✅ | ✅ | ❌ | 仅本站 |
| 用户改角色/删除/冷静期恢复 | ✅ | ❌ | ❌ | ❌ |
| 用户信息查看 | 全部 | 全部 | 全部（只读） | 本站授权用户；pairwise 脱敏 + 盲匹配（B24） |
| claim 值维护 | ✅ | ❌ | ❌ | 仅本站 |
| 查看会话 | ✅ | ✅ | ❌ | 仅本站授权记录 |
| 撤销会话 | ✅ | ✅ | ❌ | 仅"撤销本站授权"，**不撤销 IdP 会话** |
| 手动重投 back-channel | ✅ | ✅ | ❌ | ❌ |
| 重置管理员 2FA | ✅（须他人操作，B33） | ❌ | ❌ | ❌ |
| 审计日志 | ✅ | ✅ | ✅ 只读 | 本站只读 |
| 总览 | ✅ | ✅ | ✅ | ❌ |

> 模拟登录不提供；对应端点禁用（FR-B46）。所有后台角色须通过 2FA。
>
> **v2.3 角色分层补充**：上表“站点管理员”指 `site_admin`（仅单站）。新增 `tenant_admin`（全租户）：
>
> | 能力 | tenant_admin | site_admin |
> |---|---|---|
> | 查看租户/网站列表 | 本租户全部 | 仅本站 |
> | 租户级阻断/解除 | ✅ 本租户 | 仅本站 |
> | claim 值维护 | ✅ 本租户 | 仅本站 |
> | 审计日志 | 本租户只读 | 本站只读 |
> | 创建/轮换 client secret | ✅ 本租户（高风险 step-up） | ❌ |
> | 全局封禁/删除/改密/改邮箱 | ❌ | ❌ |
>
> 每次请求必须同时校验 `tenantId` + `siteId`；只校验 `client_id` 不足以防止同租户跨站越权。

### 11.2 安全约束
1. `adminCreateOAuthClient`/`adminUpdateOAuthClient` 不校验管理员，必须置于仅管理员 server route，先验 session + Origin。
2. 必须配置 `clientPrivileges`，禁止任意已登录用户创建 client。
3. 不用 KV secondary session caching / cookieCache；会话以 D1 为准。
4. `verification.storeInDatabase: true`、`rateLimit.storage: "database"`。
5. 配 `jwt()` 时禁用 `/token` 路由与 `set-auth-jwt` header，避免 session JWT 与 access token 共用密钥。
6. 所有管理端点校验 session、2FA 与权限；`tenant_admin` / `site_admin` 额外校验 `tenant_id`/`site_id`/`client_id` 归属；全局 `ban`/`session` 写路径与租户管理员物理隔离。
7. 租户一律 confidential client；secret 只走环境变量；浏览器永不接触 IdP token。
8. pairwise 租户：redirect_uri 同 host+port；`pairwiseSecret` 永不轮换；`resource` 必须拒绝或剥离。
9. 限流只读 `cf-connecting-ip`，不用 `X-Forwarded-For`。
10. 联名登录页只用 `cidTenantSite.verified` 的展示字段，不渲染 client 自述元数据。
11. 数据最小化：PII 仅 email / name / ipAddress / userAgent / phoneNumber；审计快照脱敏；删除按 B09；墓碑只存 HMAC。
12. 同邮箱跨租户注册的响应必须防枚举：不得直接返回“该邮箱已注册”；统一走“请登录/查收邮件”文案，并限流。
13. 静默登录默认关闭；开启站点必须接受“`silentSso=on` 时退出本站升级为退出统一登录（向本租户所有 site 发 back-channel）”的约束；禁止用 iframe 或 fetch 触发 authorize。
14. 邮件 token 单次、短 TTL；链接只指向 `auth.api.band`；不得把用户输入拼进跳转 URL；发送日志不含正文与 token。
12. 禁止隐式账号合并（行为验收，FR-B37a）。
13. 合成邮箱不参与身份判定，不出现在 token/UserInfo；保留域禁止外部注册。
14. 路由 allowlist：未登记的内置端点一律拒绝（FR-B46）。
15. 后台与 SSO 会话隔离；危险操作 step-up（FR-B31/B33）。
16. 静默续期只用顶层跳转，禁用 iframe/fetch（SP-14）。

---

## 十二、异常处理清单
| 场景 | 系统行为 | 用户提示 |
|---|---|---|
| 邮箱已注册或命中墓碑 | 通用响应（防枚举） | 「如果该邮箱可注册，我们已发送邮件」 |
| 外部尝试注册合成保留域 | 拒绝（400） | 「该邮箱域名不可用」 |
| 邮箱域不被某 client 允许 | 授权阶段 403（FR-B05） | 「请使用机构邮箱」 |
| 同邮箱不同 provider 登录 | 拒绝隐式合并，统一文案，不泄露账号是否存在 | 「无法使用该方式登录，请换用其他方式或联系支持」 |
| 合成邮箱请求找回密码 | 拒绝，引导补充真实邮箱 | 「请先在账号设置中补充可用邮箱」 |
| 仅有合成邮箱的用户授权要求真实邮箱的 client | 暂停授权，引导补充并验证 | 「该应用需要真实邮箱，请先补充」 |
| 无密码账号尝试密码/用户名登录 | 拦截，引导先"首次设置密码" | 「请先为账号设置登录密码」 |
| 解绑最后一个登录方式 | 服务端计数拦截（400） | 「至少保留一种登录方式」 |
| 未验证邮箱登录 | 拒绝并引导重发 | 「请先验证邮箱」 |
| 手机号 OTP 超 3 次/过期 | 拒绝并删除 OTP | 「验证码无效，请重新获取」 |
| 短信量触发熔断 | 拒绝发送并告警 | 「服务繁忙，请稍后再试」 |
| 微信响应缺失 unionid（默认模式） | 拒绝登录 + 服务端告警 | 「微信登录配置异常，请改用其他方式」 |
| 微信回调域名不一致 | 拒绝授权，不展示入口 | 「当前域名不支持微信登录」 |
| 验证链接过期/已用 | 拒绝 | 「链接已失效，请重新发送」 |
| 登录失败超阈值 | 429（落库计数，渐进延迟） | 「尝试过多，请稍后再试」 |
| 密码低于 12 位/弱口令 | 拒绝 | 「密码至少 12 位且不能是常见弱口令」 |
| Turnstile 密钥缺失 | fail closed 503 | 「服务暂不可用」 |
| redirect_uri 不匹配 | 拒绝 + 审计，不跳转 | — |
| client 停用 | 拒签 + 续期报错 + 下发撤销 | 租户显示「登录暂不可用」 |
| 用户被租户级阻断 | 授权拒绝 `access_denied` | 租户显示「您无权访问本站」 |
| back-channel 投递失败 | 重试 3 次，仍失败标 failed 并告警，可手动重投 | 后台显示「某租户未回执」 |
| 静默续期被拒 | 租户结束本站会话 | 重新登录页 |
| 静默续期返回 login_required（3P cookie 受限） | 降级为普通授权跳转；连续失败计入 SP-14 观测 | 「请重新登录」 |
| 后台管理员未启用 2FA | 仅放行 `/admin/setup-2fa` | 「请先设置二步验证」 |
| 管理员丢失 2FA 设备 | 另一 Super Admin 重置或 CLI break-glass | — |
| 用户处于冷静期 | 禁止登录与同标识符重注册 | 「账号正在注销流程中」 |
| 认领链接过期/已认领/邮箱不一致 | 拒绝绑定，匿名记录不变 | 「链接已失效或邮箱不匹配」 |
| 安全网关预扫描认领链接 | GET 只读，不消耗 token | 用户后续仍可正常认领 |
| pairwise 多域名 redirect / 传 resource | 注册时拒绝；请求时拒绝或剥离 | 「pairwise 租户需共用同一 host+port」 |
| 缺 post-logout URI | RP-initiated 回跳被拒，后台标红 | 配置提示 |
| D1 过载 | overloaded | 「服务繁忙，请重试」 |
| 邮件发送失败 | 不阻断主流程，记日志 | 管理员可见告警 |

---

## 十三、上线计划、依赖与验证

### 13.0 阶段 1 最小合规基线（新增，回答"阶段 1 到底要过哪些合规"）
阶段 1 **只处理** email、姓名、IP、UA，不涉及手机号、微信 unionid、未成年人、跨境敏感数据。因此阶段 1 的合规门槛是 6 项，全部可自证，不依赖法务前置结论：

| # | 项 | 落地要求 |
|---|---|---|
| 1 | 告知同意 | 注册页明示收集项（email/姓名/IP/UA）、目的、留存期、联系方式；隐私政策可访问 |
| 2 | 删除与导出 | 用户可自助发起注销（B09，30 天冷静期）与数据导出（B45） |
| 3 | 数据最小化 | 不采集生日、地址、证件号、头像以外的敏感信息；name 可选 |
| 4 | 处理者协议 | Resend、Cloudflare 的 DPA 存档；邮件内容不含密码与 token |
| 5 | 日志脱敏 | 审计 `target_snapshot` 与埋点不含明文 PII；IP 可截断 |
| 6 | 留存上限 | 会话 7 天、审计 180–400 天、墓碑 **365 天（v2.2.1 已拍板，法务可下调至 90 天）**、投递记录 90 天 |

> **阶段 2 才需要**：手机号实名与短信资质、微信第三方共享告知、数据出境评估、未成年人监护人同意。这些**不阻塞阶段 1**，但阻塞 B39/B40 与 TLPU 开放注册。

### 13.1 依赖评估
| 依赖 | 所属 | 状态 | 分级 | 最晚就绪 | 影响/替代 |
|---|---|---|---|---|---|
| SP-01~SP-16 技术核实 | zeph-auth | **部分已核实**（02/03/05/08/09/10/11/15/16 完成，其余待做） | 部分阻塞 | 阶段 1 对应 FR 开工前 | 见 §5.7；SP-14 建议立即做 |
| Workers Paid | Cloudflare | 待确认 | **阻塞** | 开发启动前 | Free 10 ms CPU 不够 |
| D1 数据库（dev/staging/prod 各一） | Cloudflare | 未创建 | 阻塞 | 开发启动前 | 无替代 |
| issuer 域名（含后台独立子域） | 域名/DNS | 待定 | **阻塞** | 阶段 1 开始前 | 上线后不可改（B41） |
| `better-auth` 及 OAuth Provider 插件成套版本 | npm | **已核实 1.7.29（2026-11-29）** | 并行 | FR-B10 前 | lockfile 锁精确版本；升级流程见 §5.8 |
| Cloudflare Queues（或 Cron 退路） | Cloudflare | 待选型 | 阻塞 | FR-B43 前 | SP-04 |
| 事务邮件 provider（Cloudflare Email Service 或 Resend） | Cloudflare / 独立配置 | 待选型 | 阻塞 | 邮件联调前 | 任意收件人发送需 Workers Paid；平台自己的 key + 已验证发信域（SPF/DKIM/DMARC）；**仅 dev** 可暂用测试 key |
| Turnstile（平台自己的 widget） | Cloudflare | 待建 | 并行 | 生产登录上线前 | 不复用 TLPU；dev/staging 可关闭 |
| 参考租户 R（独立仓库） | zeph-auth 团队 | 未开始 | 阻塞 | DoD 前 | 平台交付物 |
| 沙箱 S + 《租户接入规范》 | zeph-auth | 未开始 | 阻塞 | R 接入前 | 平台交付物 |
| **【阶段 2 阻塞】** 数据驻留与个人信息合规（手机号、微信 unionid、未成年人） | 法务/合规 | 未开始 | **阻塞阶段 2** | 阶段 2 启动前 | SP-13 |
| **【阶段 2 阻塞】** 短信服务资质（签名/模板/实名） | 第三方 | 未选型 | 阻塞 B39 | 手机号上线前 | 不阻塞基础服务 DoD |
| **【阶段 2 阻塞】** 微信开放平台认证 + 回调域名可行性 | 微信 | 未申请 | 阻塞 B40 | 微信上线前 | 不可行则不上线或境内独立部署 |
| TLPU 租户改造 | TLPU 仓库 | 未开始 | 阻塞阶段 2 | DoD 后 | 不影响基础服务 |
| ~~Cloudflare Access~~ | — | — | 可绕过 | 阶段 4 | 本期不部署 |

**环境矩阵**
| 项 | dev | staging | prod |
|---|---|---|---|
| issuer | localhost / 临时域 | 独立域 | 固化域 |
| D1 | 本地/独立 | 独立 | 独立 |
| Secrets | 独立 | 独立 | 独立 |
| Turnstile | 可关 | 可关 | 必开 |
| 邮件 provider | 测试 key/可关 | 独立发信域 | 独立发信域 + DMARC |
| 租户 redirect_uri | 每租户三套，分别注册 | | |

### 13.2 上线步骤
**阶段 0**：完成剩余 SP（04/06/07/12/13/14，其中 14 优先）；确认 Paid、issuer、环境矩阵；按 §5.8 建好 `packages/auth` 与自有插件骨架、lockfile 与升级 CI。
**阶段 1：基础服务**
1. 创建 Workers + D1，部署 Better Auth 骨架（按请求创建实例，D1 binding 直连）。
2. 身份内核（B01~B09）、限流、审计；压测 scrypt。
3. OAuth Provider（B10~B18）+ 协议基线（B41）。
4. back-channel：B42/B43（outbox + 投递 + 回执），先联调沙箱 S。
5. 租户注册配置与后台（B19~B31、B44、B47）；机构层与多网站（C10/C13）。
6. 一键接入向导（C11）+ 多站 SSO/三档登出（C12）；静默登录配置（B52）。
7. 完整页面集（U01/U02）与事务邮件模板（U03/U04）；邮件 provider 联调。
8. 安全：B32~B36、B46、B48、B49；B37a 行为测试；自助中心（B45 阶段 1 部分）；§13.0 合规 6 项。
9. **P0 SDK（FR-B53）**：交付 `@zeph/sdk-nextjs` 与 `@zeph/sdk-workers`；两个 SDK 参考租户仅凭 SDK + 配置完成登录/登出；验证 state/nonce/PKCE 的 httpOnly cookie 绑定、JWKS 冷却、back-channel 验签与 jti 去重、revoke-all 覆盖 OIDC 会话（DoD #9）。
10. 参考租户 R 按《租户接入规范》**仅用标准 OIDC** 接入（接入期间**平台源码零改动**，非租户零改动），执行 DoD 审计；同邮箱跨租户/多网站 SSO 演练；M1/M2 演练；SP-14 续期真机验证；SDK 路径与规范路径双轨都通过。
11. 灰度：仅内部账号 + S + R；**不开放申请人注册**。
**阶段 2：多标识符 + TLPU**（通过合规前置后）
1. B37b/B38/B39；配置短信服务。
2. B40（条件满足时），否则不展示入口。
3. 注册 TLPU client（三套环境）；实现 FR-L01~L10。
4. 端到端验证 + 77/77 原样回归；开放申请人注册。

### 13.3 上线后验证清单
**基础服务**
- [ ] SP-01~SP-16 全部有结论并回填 PRD；已核实的 9 项复核仍成立（尤其 1.7.29 升级后）
- [ ] 安全测试套件全部通过
- [ ] discovery / JWKS / authorize / token / UserInfo / introspection 实测
- [ ] 错误 redirect_uri 被拒；停用 client 无法签发、静默续期被拒
- [ ] **M1** 有压测记录；**M2** 有演练记录（租户离线场景）
- [ ] **SP-14**：Safari/Chrome/Edge/微信 WebView 各 20 次续期成功率记录；iframe 方案被明确禁用
- [ ] back-channel：重试、`failed` 告警、手动重投、`jti` 幂等
- [ ] logout token 字段校验（typ/aud/sub 为该 client 专属/events）
- [ ] 四层权限矩阵逐项验证；站点管理员无法改全局 banned；pairwise 租户看不到 email；盲匹配只回 sub
- [ ] secret 仅显示一次；双 secret 重叠窗口与失效（或退路说明）
- [ ] 用户删除：冷静期、可撤销规则、撤销恢复、多标识符 HMAC 墓碑、同标识符禁重注册、`account_deleted` 送达；审计快照无明文
- [ ] claim 值按 client 释放且无跨租户泄露；claim 管理接口跨 client 403
- [ ] pairwise 租户：token 中无 `user_id`；`sub` 不可反推；access token 为 opaque（**禁用 JWT access token**，防止真实 user ID 随 sub 泄露）
- [ ] **FR-B50 登录方式策略**：三层开关生效；直接调用被关方式的登录接口也 403 且记审计；全部关闭时保存被拒；TLPU 的 `wechat_qr` 确认关闭且登录页无入口
- [ ] **FR-B51 全局用户池**：同邮箱在第二租户注册不产生第二个 user；未验证控制权前无 membership；租户 A/B 互不可见；全局封禁 vs 租户封禁爆炸半径正确
- [ ] **FR-B52 静默登录**：默认 off 时必显示交互页；on 时 `prompt=none` 生效且 `login_required` 能降级；多账号 `select_account` 且已配 `selectAccount.page`；本站退出后不被立即静默重登
- [ ] **FR-B53 SDK P0**：Next.js/Workers 两个参考租户可仅凭 SDK + 配置完成登录/登出；state cookie 绑定、JWKS 冷却、revoke-all 覆盖 OIDC 会话均有效
- [ ] **FR-B54 subScope**：默认 tenant 时同租户两站 sub 一致；显式 site 时各站不同；两者 token 均不含 user_id
- [ ] **FR-B55 端点禁用**：普通用户调用 create/update/delete/get-clients 一律 403/404；登录页不显示未审核 client 元数据
- [ ] **FR-C14 口令通道**：OIDC 模式默认禁用口令登录；强制模式开启后失败限流与审计生效
- [ ] **开放重定向回归**：`returnTo` 含 Tab/换行/控制字符一律拒绝（已知绕过用例写入单测）
- [ ] **出站请求 SSRF 防护（FR-B48）**：`redirect:'manual'`；私网/环回/链路本地与 IPv6 映射地址全拒；DNS 解析后校验；discovery 各端点与 issuer 同源校验；`nip.io` 类域名解析到私网被拒
- [ ] **配置一致性守卫**：预演 ticket 与实际生效配置一致；清洗后落盘值与守卫校验值一致
- [ ] **OAuth client 三字段直写**：`subject_type`、`enable_end_session`、`skip_consent` 经单一服务函数受控写入后逐字段读回一致；已配 `selectAccount.page`；用户端 `create/update/delete/get-clients` 一律 403/404（端点路径以实测/源码为准）
- [ ] **FR-C10/C12 多网站 SSO**：同租户 A 站登录 → B 站按配置静默/交互；三档登出与 back-channel 覆盖所有相关 site
- [ ] **FR-C11 一键接入**：非技术管理员 ≤10 分钟完成；secret 只显示一次；测试连接给可读结果；无需 CLI/Cloudflare
- [ ] **FR-U01~U04 页面与邮件**：页面清单全覆盖且含 error/expired；邮件 10 类模板双语、纯文本同步、可预览/测试；主流客户端可读
- [ ] **升级回归（§5.8）**：`auth@latest check schema` 通过、schema diff 已审、插件类型测试通过；Renovate PR 能自动跑完行为回归
- [ ] 静态扫描 0 命中；R 接入期间平台源码提交数 0
- [ ] 后台：`twoFactorEnabled=false` 访问 `/admin/*` 仅能到 `/admin/setup-2fa`；备份码、他人重置、CLI break-glass 演练；与 SSO cookie 隔离；impersonate/removeUser 被拒
- [ ] B37a 行为测试：同邮箱不同 provider 不合并、解绑最后方式被拒（含 user 表标识符计数）、合成邮箱无法找回且不出现在 token、保留域禁止注册
- [ ] 无密码账号"首次设置密码"流程可用
- [ ] 渗透测试与 CSP/cookie 检查通过；备份恢复演练记录
- [ ] §13.0 合规 6 项逐项留证
- [ ] 后台截图与设计输入对比确认
**TLPU（阶段 2）**
- [ ] 77/77 原样通过；pipeline:check 222/222 等价检查通过
- [ ] 双认证共存互不干扰
- [ ] 认领：GET 幂等（模拟 5 次预扫描不消耗）、POST 核销、过期、重复、邮箱不一致、并发（原子）
- [ ] 录取不产生本地密码账号；双 schema 对齐门禁通过
- [ ] **FR-C09 本站用户管理页**：以 `sub` 为键、盲匹配只回命中与 sub、租户级阻断不影响全局；确认**没有 iframe 嵌入平台后台**；平台站点管理员与租户本地管理员权限来源分离

---

## 十四、风险与遗留问题
> 等级 = 概率(1–5) × 影响(1–5)：≥15 高，8–14 中，≤7 低。

| 编号 | 风险 | 类别 | 概率 | 影响 | 等级 | 应对 | 状态 |
|---|---|---|---|---|---|---|---|
| RK-01 | `adminCreateOAuthClient` 不校验管理员 | 安全 | 3 | 5 | 15 高 | server route + Origin + clientPrivileges + 2FA | 待处理 |
| RK-02 | 邮箱必填，存量账号无邮箱无法迁移 | 数据 | 4 | 4 | 16 高 | 阶段 3 前补邮箱 | 跟踪中 |
| RK-03 | M1/M2 在跨区/租户离线时达不到 | 技术 | 3 | 4 | 12 中 | 不用 KV、outbox 重试、15 min 续期兜底；压测校准 | 跟踪中 |
| RK-04 | claim 值由租户写入造成越权污染 | 安全 | 3 | 4 | 12 中 | `claim_definition.tenant_writable` + client_id 隔离 | 待处理 |
| RK-05 | CF Access 双层兼容 | 技术 | — | — | — | 本期不用 | **已关闭** |
| RK-06 | Workers Paid 未开通 | 依赖 | 3 | 5 | 15 高 | 开发前确认 | 阻塞 |
| RK-07 | TLPU 双 schema 纪律被破坏 | 技术 | 3 | 4 | 12 中 | 显式传列名 | 跟踪中 |
| RK-08 | `pairwiseSecret` 变更导致所有 pairwise `sub` 变化 | 隐私 | 2 | 5 | 10 中 | 一次生成存 secrets，不进轮换 | 跟踪中 |
| RK-09 | 租户停用后旧会话仍可用 | 安全 | 3 | 4 | 12 中 | 下发撤销 + 15 min 续期拒绝 | 待处理 |
| RK-10 | 项目命名未确认 | 需求 | 2 | 1 | 2 低 | 暂用 | 已收口 |
| RK-11 | 数据驻留/个人信息合规（手机号、unionid、未成年人） | 合规 | 3 | 5 | 15 高 | 阶段 2 阻塞项；法务结论前不上线 B39/B40 | 待处理 |
| RK-12 | 多标识符隐式合并导致账号接管 | 安全 | 3 | 5 | 15 高 | 行为级验收 + 测试 provider | 待处理 |
| RK-13 | 微信认证/备案/海外托管可行性；unionid 缺失导致 ID 突变 | 依赖/数据 | 3 | 3 | 9 中 | SP-13；**v2.2.1 已拍板严格拒登**（hook 拦截，非改 provider），降级模式默认关闭；**TLPU 本期不开微信**，风险不阻塞阶段 1 | 跟踪中 |
| RK-14 | 合成邮箱误用于找回/关联/出现在 token | 安全 | 3 | 4 | 12 中 | `email_synthetic` + 释放规则 + 保留域拦截 + 测试 | 待处理 |
| RK-15 | back-channel **可靠性层**范围与工期被低估（原生只下发，不重试/无回执） | 技术 | 3 | 4 | 12 中 | SP-02 **已核实**；outbox + 重试 + 回执 + 手动重投 + M1/M2 明确为增量；SP-04 仍待定 | 跟踪中 |
| RK-16 | 全局 `sub` 行为与三层 ID 承诺不一致 | 技术 | 3 | 4 | 12 中 | 默认 pairwise；SP-03 核实 | 待处理 |
| RK-17 | 2FA 与 oauth 续跳不兼容 | 技术 | 3 | 4 | 12 中 | SP-06；独立后台登录入口退路 | 待处理 |
| RK-18 | `prompt=none` 不支持导致续期有可见跳转 | 技术 | 2 | 3 | 6 低 | SP-09；普通授权退路 | 跟踪中 |
| RK-19 | IdP 为全租户单点 | 可用性 | 2 | 5 | 10 中 | 降级预案、备份演练（B49） | 跟踪中 |
| RK-20 | 站点管理员越权影响全局状态 | 安全 | 2 | 5 | 10 中 | 租户级阻断 + 字段脱敏 + 写路径隔离（B24/B47） | 待处理 |
| RK-21 | 短信盗刷成本风险 | 财务 | 3 | 3 | 9 中 | 熔断、冷却、号段白名单 | 待处理 |
| **RK-22** | **第三方 cookie 受限导致静默续期误判登出**，用户被频繁踢出 | 技术 | 4 | 4 | **16 高** | SP-14 真机 POC；禁用 iframe；改交互时触发 + 顶层跳转；退路见 §5.7 | 待处理 |
| **RK-23** | **无密码账号（手机/微信注册）无法设密**，用户名登录形同虚设 | 技术 | 3 | 3 | 9 中 | FR-B38 前置设密流程 + B45 自助入口 | 待处理 |
| **RK-24** | **墓碑只存 email 导致手机/微信重注册可绕过** | 安全/合规 | 3 | 3 | 9 中 | `deleted_identity_tombstone` 存三类标识符哈希 | 待处理 |
| **RK-25** | **上游 Better Auth 大版本升级破坏自有插件/hook/schema** | 工程/升级 | 3 | 4 | 12 中 | §5.8：peer dependency、lockfile、升级 CI 四项回归、大版本人工评审、等价能力上线后下线自有实现；禁 fork 核心 | 待处理 |
| **RK-26** | **登录方式只做前端隐藏，服务端未强制导致策略可绕过** | 安全 | 2 | 4 | 8 中 | FR-B50：策略判定进插件并参与认证链路；直接调用接口也按 `client_id` 校验 | 待处理 |
| **RK-27** | **同邮箱被两个人共用，全局池强制共享账号** | 产品/数据 | 3 | 3 | 9 中 | 引导独立邮箱；租户 profile 分开；极端情况评估租户独立用户池例外（FR-B51） | 跟踪中 |
| **RK-28** | **多站登出/静默登录语义不一致，用户以为已退出** | 安全/体验 | 3 | 4 | 12 中 | 三档登出 + back-channel；`silentSso=on` 时本站退出升级 end-session（不发站点级抑制标记）；默认 `silentSso=off`（FR-B52/C12） | 待处理 |
| **RK-29** | **事务邮件送达率/模板渲染失败** | 依赖/体验 | 3 | 4 | 12 中 | Cloudflare Email Service/Resend 适配；SPF/DKIM/DMARC；退信监控；构建期预渲染（FR-U03/U04） | 待处理 |
| **RK-30** | **tenant_admin/site_admin 权限层级混淆导致跨站越权** | 安全 | 3 | 5 | 15 高 | API 每次校验 tenant_id + site_id；复合外键/索引；越权测试（FR-C10/C13） | 待处理 |
| **RK-31** | **租户手写 OIDC 对接重复踩坑**（state 未绑定、redirect_uri 由请求头推导、JWKS 放大、revoke-all 漏 OIDC 会话） | 安全 | 4 | 4 | 16 高 | P0 SDK 封装安全默认；标准 OIDC + 规范仍可接入；参考租户 R 双路径验证（FR-B53/B36） | 待处理 |
| **RK-32** | **配置生效链路多源不一致**（草稿/已保存/env/清洗四态；预演与切换对象不同） | 安全 | 3 | 4 | 12 中 | 预演 ticket 绑定生效配置；守卫校验清洗后落盘值；单测覆盖（FR-B20/C11） | 待处理 |

---

## 十五、附录

### 15.1 原型思路（线框描述）
- **管理员 2FA 强制绑定页（`/admin/setup-2fa`）**：`twoFactorEnabled=false` 时全屏拦截 → TOTP 二维码与密钥 → 输 6 位码 → 展示一次性备份码并勾选"已安全保存" → 解锁后台。
- **租户管理页**：「新建租户」→ 列表（名称/域名/状态/sub 策略/client_id 前缀/未回执标记）→ 详情抽屉（redirect_uri、back-channel URI、secret 轮换与重叠窗口、claims、sub 策略、停用/删除）。
- **机构与网站页（v2.3）**：租户详情 → 网站列表（名称/域名/client_id/状态/最近登录/授权用户数）→ 添加网站；`tenant_admin` 看全租户，`site_admin` 只看单站。
- **一键接入向导（v2.3，FR-C11）**：① 机构/网站 → ② 回调地址（默认 `${origin}/api/auth/callback`）→ ③ 登录方式（继承租户，可覆盖）→ ④ 策略（真实邮箱/TTL/claim/silentSso）→ ⑤ 创建并展示 `issuer`/`client_id`/`secret`（一次）→ ⑥ 测试连接（绿/红 + 可读原因）；完成后可“添加下一个网站”。
- **登录页/账号中心/邮件预览（v2.3，FR-U01~U04）**：按 `client_id` 显示网站名与品牌；覆盖 error/expired/locked 状态；后台提供邮件模板预览、样例数据、发送测试邮件。
- **用户管理页**：搜索 → 表 → 详情（基本信息、已绑定登录方式视图、合成邮箱标注、按 client 的 claim、会话与授权、全局封禁/租户级阻断、改角色、冷静期恢复）。无模拟登录入口。
- **站点管理员视图**：仅本站；用户以 `sub` 展示；提供"按邮箱/手机号查是否本站用户"的盲匹配输入框，结果只显示命中与授权时间。
- **审计日志页**：筛选 → 只读表 → 详情；`security_event` 可展开各租户回执与时延。
- **自助中心**：邮箱/密码（含首次设密）、已绑定登录方式、会话、已授权应用、2FA、注销账号。
- **登录方式策略页（FR-B50，v2.2.1 新增）**：租户详情 →「登录方式」；逐项显示平台级状态（可用/未配置/阶段未开放）、租户级开关、用户资格提示；保存时校验"至少保留一种"；微信/手机号变更提示合规约束；变更入审计。
- **租户本站用户管理页（FR-C09，v2.2.1 新增）**：在租户后台（非 iframe）；本站用户列表以 `sub` 展示；盲匹配输入框只回命中与 sub；本地 RBAC、claim 值、租户级阻断、回执只读视图。
- **回执页（已有线框，明确归属）**：展示每个租户的投递状态、时延、失败与手动重投入口，仅平台后台可见。

### 15.2 需求追踪矩阵（RTM）
> 测试编号规则：**TC-<FR 编号>**，84 条 FR 均有对应测试用例位（v2.3.1 为 84；v2.3 为 80；v2.2.1 为 70）。下表只列来源为评审/决策的条目，其余来源为"初始需求/用户诉求"。

| 编号 | 层 | 来源 | PRD 章节 | 状态 |
|---|---|---|---|---|
| FR-B02/B05/B06/B08/B09 | 基础服务 | 第 4 轮 P1 + 第 5 轮整合 | 7.1 | 待开发 |
| FR-B07 | 基础服务 | 第 2 轮 P0-1 + GitHub 参考 | 7.1 | 待开发 |
| FR-B13 | 基础服务 | 第 4 轮 P0-1/P0-6/P1-3 + 第 5 轮（合成邮箱省略 email） | 7.2 | 待开发 |
| FR-B16/B42/B43 | 基础服务 | 第 4 轮 P0-3/P0-4 | 7.2/7.7 | 待开发 |
| FR-B17 | 基础服务 | 第 2 轮 P0-2 | 7.2 | 待开发 |
| FR-B21/B23 | 基础服务 | 第 4 轮 P1-1/P1-2 + 第 5 轮（resource 剥离） | 7.3 | 待开发 |
| FR-B24/B47 | 基础服务 | 第 4 轮 P0-8 + 第 5 轮（盲匹配） | 7.3/7.7 | 待开发 |
| FR-B33/B46 | 基础服务 | 第 3 轮（原生 2FA）+ 第 4 轮 P0-7 + 第 5 轮（setup-2fa 路由） | 7.5/7.7 | 待开发 |
| FR-B37a/b | 基础服务 | 第 3 轮 + 第 4 轮 P0-5/P0-6 + 第 5 轮（解绑计数公式） | 7.6 | 待开发 |
| FR-B38/B39/B40 | 基础服务 | 第 4 轮 P1 + 第 5 轮（无密码设密 / 墓碑 / unionid 严格） | 7.6 | 待开发 |
| FR-B41/B44/B45/B48/B49 | 基础服务 | 第 4 轮 P1 | 7.7 | 待开发 |
| FR-C03/C04/C07/C08 | 通用契约 | 第 4 轮 P0-2 + 第 5 轮（顶层跳转） | 7.8 | 待开发 |
| FR-L03/L05/L08/L10 | TLPU | 第 4 轮 P1/P0-2 + 第 5 轮（GET/POST 分离） | 7.9 | 待开发 |
| FR-B50 | 基础服务 | 第 6 轮（登录方式可配置）+ 用户"是否开放微信"诉求 | 7.7 | 待开发 |
| FR-C09 | 通用契约 | 第 6 轮（租户后台用户管理） | 7.8 | 待开发 |
| FR-B51 | 基础服务 | 第 7 轮（全局用户池/跨租户同邮箱） | 7.7 | 待开发 |
| FR-B52 | 基础服务 | 第 7 轮（静默登录选项） | 7.7 | 待开发 |
| FR-C10/C11/C12/C13 | 通用契约 | 第 7 轮（机构层/多网站/一键接入/策略继承） | 7.8 | 待开发 |
| FR-U01/U02/U03/U04 | 平台体验 | 第 7 轮（完整页面/邮件模板） | 7.10 | 待开发 |
| FR-B53/B54/B55、FR-C14 | 基础服务/通用契约 | 第 8 轮（审核整合） | 7.7/7.8 | 待开发 |
| §5.8 升级机制 | 工程约束 | 第 6 轮（跟随上游升级） | 5.8 | 待落地 |

### 15.3 参考材料（v2.2.1 已联网核实 2026-11-29）
- **Better Auth 官方文档（已核实）**：`oauth-provider`（含 `openid-connect`、`clients`、`tokens` 子页）、`plugins/admin`、`plugins/organization`、`plugins/username`、`plugins/phone-number`、`plugins/wechat`、`plugins/2fa`、`plugins/captcha`、`plugins/have-i-been-pwned`、`concepts/users-accounts`（accountLinking）、`concepts/database`、`concepts/rate-limit`、`concepts/plugins`、`plugins/create-plugin`、`guides/cloudflare`
- **Better Auth 官方源码（已核实）**：`packages/core/src/social-providers/wechat.ts`（`accountSubject 优先取 unionid、缺失则取 openid`）、`packages/core/src/types/plugin.ts`（`BetterAuthPlugin` 契约）
- **npm registry（已核实）**：`better-auth@1.7.29`
- **GitHub 参考（已核实）**：`better-auth/better-auth/demo/nextjs`（登录/2FA/consent/admin 页面，MIT）、`satnaing/shadcn-admin`（Vite+React 后台壳，MIT）、`kriasoft/react-starter-kit`（Workers+Vite+Better Auth 接线，MIT）、`t3-oss/create-t3-turbo`（`packages/auth` 独立包）、`TryGhost/Ghost`（自有插件）、`convex/better-auth`（init+hooks+endpoint）、`zpg6/better-auth-cloudflare`
- **同类产品调研**：Auth0 Organizations（一个用户池 + 多组织 membership，支持 users shared between organizations）、Keycloak 26（realm-per-tenant / Organizations；跨 realm 同邮箱是不同实体）、ZITADEL（Instance→Organization→Project→Application，用户属于一个 org，同邮箱跨 org 有登录歧义）、FusionAuth（user.registrations 每 application 独立状态）。**机构层已在 v2.3 本期落地**；域名路由、managed/unmanaged、scope 模板等仍在 §15.9。
- **ADR 参考**：`kevogaba/finaxis-platform` 的 `0011-global-user-with-tenant-membership`（全局 user + membership、`(org_id,user_id)` 唯一、复合外键把租户边界带进数据库）
- Cloudflare：D1 limits、Workers limits（`waitUntil` 30 s）、Time Travel、Queues、Access 验签（SP-12 仍未核实）
- RFC：OIDC Back-Channel Logout 1.0、RFC 7662（introspection）、RFC 7636（PKCE）、RFC 8414（metadata）、RFC 7009（revocation）
- 浏览器 cookie 策略：Safari ITP、Chrome 第三方 cookie 限制（SP-14 依据，待真机 POC）
- 现有项目：`taylor-polytechnic-university` 的 `functions/api/applications.js`、`functions/_shared/enroll.js`、`schema.sql`

### 15.4 存量迁移方案模板（阶段 3，本期不执行）
| 环节 | 内容 |
|---|---|
| 对象 | `admin_users`、`students.email`、`applications.data.c1` |
| 前置 | 基础服务 DoD + TLPU 接入稳定 30 天 + 补邮箱策略确认 |
| 映射 | 学生按 `students.email` 匹配并写 `user_claim_value`；管理员按 role 映射 |
| 冲突 | 邮箱重复挂起人工核对，不自动合并；无邮箱暂不迁移 |
| 双写 | 新注册直接进中央库；存量双端并行 30 天 |
| 回退 | 保留 `admin_users` 只读快照；TLPU 保留 local provider 开关 |
| 验收 | 抽 20 个存量账号登录成功；角色映射正确率 100% |

### 15.5 需求变更评估与评审决策

**变更来源**
| 来源 | 原始诉求 | 结论 |
|---|---|---|
| 用户 | 独立项目 + 完善后台 | 采纳 |
| 用户 | 多机构与联名登录 | 采纳 |
| 用户 | 拆基础服务与业务，基础服务先行 | 采纳（v2.0） |
| 用户 | CF Access 是否必须；多登录标识符 | 采纳（v2.1） |
| 用户 | 严谨审核并修正 | 采纳（v2.2） |
| 用户 | 两份 v2.2 草稿整合研判 | 采纳（v2.2.1） |
| 用户 | 中央 IdP；一租户多网站统一登录 | 采纳（v2.3，D-55） |
| 用户 | 一键接入：租户后台最简单方式使用服务 | 采纳（v2.3，D-57） |
| 用户 | 完整登录页面与邮件模板 | 采纳（v2.3，D-58） |
| 用户 | 静默登录作为选项 | 采纳（v2.3，D-59，默认 off） |

**第 1–3 轮决策（D-07~D-23）摘要**：详见 v2.0/v2.1。**D-16 与 D-19 重复，已由 D-19 取代**（D-16 的悬空引用"原 D-04"一并删除）。

**第 4 轮评审决策（D-24~D-38）**
| 编号 | 评审项 | 决策 | 落点 |
|---|---|---|---|
| D-24 | P0-1 三层 ID 第③层对全局 sub 不成立 | 默认 pairwise；global 须显式选择；`user_id` 永不作为独立 claim | §三、B13/B23 |
| D-25 | P0-2 token 不落库与 introspection 冲突 | 续期改静默重新授权；introspection 为可选模式；定 TTL | B41、C03/C04/C08、§9.1 |
| D-26 | P0-3 back-channel 自研范围 | 新增 B42/B43、outbox/回执表、logout token 规范；统一 opaque token | B16/B42/B43、§10.2 |
| D-27 | P0-4 封禁指标口径矛盾 | 拆 M1/M2，定义分母；M2 口径明确为"被拒" | §2.3、B16 |
| D-28 | P0-5 阶段与 DoD 矛盾 | B37 拆 a/b；DoD 改 S+R；阶段 1 不开放申请人注册；优先级与阶段分列 | §4、§5.3、§7.6 |
| D-29 | P0-6 多标识符存储与合成邮箱泄露 | 改存放描述；`email_synthetic`；不出 token；B05 交互定义 | §三、§7.6、B13/B05 |
| D-30 | P0-7 后台安全闭环 | 强制 2FA/备份码/重置/break-glass；禁用危险端点；cookie 隔离；step-up | B31/B32/B33/B34/B46 |
| D-31 | P0-8 站点管理员越权 | 租户级阻断；"本站用户"定义；pairwise 脱敏 | B24/B47、§11.1 |
| D-32 | P0-9 合规前置 | 升为阶段 2 阻塞项；RK-11 升高；SP-13 | §13.1、RK-11 |
| D-33 | P1 协议基线、环境矩阵、自助中心、claim 接口、Web 基线、备份与降级、SLA 表述 | 新增 B41/B44/B45/B48/B49 | §7.7 |
| D-34 | P1 密码/验证/域策略/限流/Turnstile/Resend/JWKS/删除 | 改 B02/B05/B06/B08/B09/B34、§13.1 | §7.1、§7.5 |
| D-35 | P1 secret 轮换、pairwiseSecret 混淆、email 释放 | 采纳 | B13/B21/B23 |
| D-36 | P1 认领、微信 accountId、手机号回收 | 采纳 | L03/L05、B39/B40 |
| D-37 | P1 site_registry 与 oauthClient 双源 | 协议字段以 OAuth client 表为准，单一服务函数同步 | B25、§10.2 |
| D-38 | P2 文档质量（RTM 重复、CF Access 残留、决策重复、计数、自评、视觉移出、枚举泄露） | RTM 重做；删残留；去重；自评改为"须附证据" | §12、§15.2、§15.5–15.7 |

**第 5 轮整合决策（D-39~D-44，v2.2）**
| 编号 | 研判项 | 决策 | 落点 |
|---|---|---|---|
| D-39 | 两份草稿取舍 | **以待核实项稿为骨架**；吸收源码对齐稿 8 处硬机制：① 合成邮箱 `email:null`+`email_verified:false`；② `user`/`account` 表字段与 `two_factor` 表；③ 2FA 强制引导态路由 `/admin/setup-2fa` + 端点 allowlist；④ 无密码账号首次设密；⑤ 解绑防锁死计数公式（user 表标识符不能被 `allowUnlinkingAll` 覆盖）；⑥ pairwise 强制剥离 `resource`；⑦ 认领 GET 幂等页 + POST 核销；⑧ 墓碑扩为 email/phone/unionid 三类哈希 | 全文 |
| D-40 | 微信 unionid 策略 | **默认严格拒登**（缺失 unionid 不落库）；`openid` 降级模式默认关闭，须显式开启并接受风险提示，后续取得 unionid 走人工合并而非自动改 ID | B40、RK-13 |
| D-41 | 墓碑保留期与范围 | 存 email/phone/unionid 三类 HMAC；**默认 365 天，可调 90–365**，待法务 | B09、§10.2 |
| D-42 | 静默续期机制 | **禁用 iframe/fetch**；改顶层跳转 `prompt=none` + `state` 回跳；触发时机优先在用户交互时；新增 **SP-14** 真机 POC；RK-22 升为高 | §5.5-4、C04、§9.1、SP-14 |
| D-43 | 站点管理员看不到用户是谁 | 新增**盲匹配**：提交邮箱/手机号只回 `{命中, sub, 授权时间}`，不回 PII；查询审计 + 每日配额 | B24、§6.2 |
| D-44 | 阶段 1 合规边界不清 | 新增 §13.0 最小合规基线 6 项，不依赖法务前置；阶段 2 才处理手机号/微信/跨境/未成年人 | §13.0、§5.3 DoD-5 |

**第 6 轮决策（D-45~D-54，v2.2.1 本版）**
| 编号 | 研判项 | 决策 | 落点 |
|---|---|---|---|
| D-45 | 差异化与跟随上游升级如何兼得 | **不 fork 核心**；差异做在自有插件 + 平台服务 + 自有 UI + 防腐适配层；lockfile + peer dependency + 升级 CI + 大版本人工评审 | §5.8、RK-25 |
| D-46 | v2.2 外部事实未复核 | 联网核实 Better Auth 官方源码/文档与 npm registry；版本 **1.7.29**；回填 SP-02/03/05/08/09/10/11 | §5.7、§15.3 |
| D-47 | back-channel 自研范围误判 | 原生支持 back-channel + `sid`，但 5 s 超时、不重试、无回执、无 outbox；**只自研可靠性层**，不重造协议 | §5.2、B42/B43、RK-15 |
| D-48 | 多处把原生能力写成自研 | `prompt=none`、pairwise、`setPassword`、`captcha`、HIBP、`validateUserInfo`、admin/organization API 均为原生；从自研清单移除 | §5.2、SP-08~11、B08/B45 |
| D-49 | B23 "强制剥离 resource" 表述不准 | 官方做法是"不配 `resource` 即 opaque"；真正风险是 JWT access token 保留真实 user ID 作 sub，破坏 pairwise → **禁用 JWT access token** | B23、§8.2、§13.3 |
| D-50 | step-up 用 `acr` 不成立 | 官方 `acr` 固定 `"0"`，不支持自定义 ACR 策略；改用服务端近期 TOTP 验证时间戳 + 自有策略 | B31 |
| D-51 | 登录方式是否可配置 | 新增 **FR-B50** 三层策略（平台/租户/用户资格）+ `client_login_method` 表 + 服务端强制；**TLPU 当前 `wechat_qr=off`** | §7.7、§10.2、§15.1 |
| D-52 | 租户用户管理放哪里 | 新增 **FR-C09**：租户后台自建"本站用户"页，服务端代调平台 API；**禁止 iframe**；平台站点管理员与租户本地管理员权限来源分离 | §7.8、§15.1 |
| D-53 | 微信严格拒登 / 墓碑 365 天 | **均按保守选项拍板**：微信必须 unionid（hook 拦截，不改 provider）；墓碑 365 天（法务可下调至 90 天）；**TLPU 本期不开微信登录** | B40、B09、§13.0 |
| D-54 | 多站点扩展范围 | **已被 D-55 取代**（v2.2.1 原决策：单租户先行，机构层/域名路由留未来；v2.3 起机构层本期落地） | §2.2、§4.3、§15.9 |

**第 7 轮决策（D-55~D-60，v2.3 本版）**
| 编号 | 研判项 | 决策 | 落点 |
|---|---|---|---|
| D-55 | 机构层与多站点范围 | **机构层提前**：引入 `Tenant → Site → Client`；一个租户可挂多个网站；`cidTenant`/`cidTenantSite`/`cidTenantAdmin`/`cidTenantPolicy` 本期落地；取代 D-54 | §1.3、§4.2、§7.8、§10.2 |
| D-56 | 全局用户池与同邮箱跨租户 | **全局 user + membership**：同邮箱只建一个 user；验证控制权后加 `cidTenantMembership` + `cidSiteGrant`；租户互不可见；删除/封禁分全局与租户两级；同邮箱多人共用走独立邮箱引导/例外 | §1.4、§4.4、FR-B51、§10.2 |
| D-57 | 租户接入方式 | **租户后台一键接入向导** `/connect` + 平台租户控制台 `/tenant` 兜底；租户无需 Cloudflare/D1/CLI；6 步、默认值、secret 一次性、测试连接 | §2、FR-C11、FR-C13 |
| D-58 | 页面与邮件是否属于平台交付 | **属于本期 Must**：完整登录/账号页面 + 10 类事务邮件；HTML + 纯文本、双语、品牌、预览/测试发送；页面不是“后续再说” | §3.5/§3.6、FR-U01~U04 |
| D-59 | 静默登录策略 | `silentSso=off/on/ask` 网站级选项，**默认 off**；只用顶层 `prompt=none`；开启后本站退出升级为退出统一登录（向本租户所有 site 发 back-channel），**不写站点级抑制标记**（D-65 修正）；禁止 iframe | §2.6、FR-B52、FR-C12 |
| D-60 | FR 计数与文档基线 | v2.3 共 **80 条 FR**（新增 B51/B52、C10~C13、U01~U04）；v2.2.1 保留为历史基线，不覆盖 | §7.11、§15.2 |

**第 8 轮决策（D-61~D-66，v2.3.1 本版）**
| 编号 | 研判项 | 决策 | 落点 |
|---|---|---|---|
| D-61 | SDK 是否进 P0 | **进 P0**：交付 `@zeph/sdk-nextjs` + `@zeph/sdk-workers`；标准 OIDC 与规范仍是契约底线，SDK 不唯一 | §4.7、FR-B53、PLAN Phase 2.5 |
| D-62 | `subScope` 默认值 | 租户级 `tenant`/`site`，**默认 `tenant`**；对齐 Auth0 org 级 pairwise；需要隔离的租户显式选 `site` | FR-B20/B54、FR-B23 |
| D-63 | OIDC 模式口令通道 | 默认禁用，仅 `BQL_AUTH_FORCE_MODE` 开放作为逃生口；限流 + 审计 | FR-C14、PLAN §3.1 |
| D-64 | 官方 API 缺口更正 | `create-client` 不含 `subject_type`/`enable_end_session`/`skip_consent`，`update-client` 也不含后两个；端点名不是 `admin-update-client` → 三字段全部平台服务直写，并配 `selectAccount.page` | §5.2、FR-B20/B25、PLAN §3.2 |
| D-65 | 登出抑制标记与 membership 落点 | 砍掉站点级 `sso_logged_out`，`silentSso=on` 时本站退出升级 end-session；注册请求携带签名 `oauth_query`，`user.create.after` 写 membership；改邮箱冲突走确认后合并 | FR-B52/B51/U03、§9.1.1 |
| D-66 | grant/凭据/阶段一致性 | `cidSiteGrant` 降为 consent 只读投影，去掉 roles/claims；不引入 tenant API key，复用 `client_id + client_secret`；**U01/U02 在阶段 1 后半段交付（PLAN Phase 2 后半程），Phase 1 先做 MFA 必需页；阶段 3 仅存量迁移** | §10.2、FR-B20/B51、§7.11 |

### 15.6 评审检查清单（出稿自评，须附证据）
| 检查项 | 结果 | 证据/说明 |
|---|---|---|
| 15 段结构齐全 | ✅ | 一至十五 |
| 每条 FR 编号 + GWT | ⚠️ 部分 | 共 **84 条**（v2.3.1 新增 B53/B54/B55、C14）；B20/B41/B42 以字段/数值列出；多处"估算"待压测校准 |
| 分层清晰 | ✅ | 基础服务 / 通用契约 / 业务租户三层独立编号 |
| 外部事实可追溯 | ✅ 部分已核实 | 2026-11-29 核实 Better Auth 1.7.29 源码/文档；SP-02/03/05/08/09/10/11 已回填，其余保留假设与退路 |
| 阶段、DoD 可执行 | ✅ | §5.3 DoD 八条均可审计 |
| 依赖三档 + 最晚时限 | ✅ | §13.1 |
| 最小数据能力 | ✅ | §10.5 |
| 变更评估 + 决策留痕 | ✅ | §15.5，D-24~D-66（本版 D-61~D-66） |
| 两份草稿可追溯 | ✅ | `docs/archive/2026-11-28-v2.2-draft-a.md` 与 `draft-b.md` |
| 跟随升级架构 | ✅ | §5.8 包组织/导入边界/升级机制/红线；RK-25 |
| 本期范围收敛 | ✅ | §2.2 机构层本期落地、仍只接 1 个真实租户；§4.3 未来项已收窄；FR-B50 TLPU 微信关闭 |
| 模糊词 | ⚠️ | 数值标注"估算"，不虚构基线 |

### 15.7 设计输入（非需求）
后台视觉主题独立成 token 层（DTCG 三层 Primitive → Semantic → Component），不沿用任何租户品牌色，组件禁止硬编码 HEX。建议方向 A「档案室 / 工业实用」：背景 `#FBFAF7`、面板 `#FFFFFF`、正文 `#1A1D1B`、次要 `#6B6A64`、边线 `#D8D4C9`、强调 `#24425E`、危险 `#B4472E`；IBM Plex Mono + Noto Sans SC；禁止渐变、大圆角、紫/靛蓝、三卡布局、装饰性图标。后台开发前出方向对比页并截图确认（可用 `oil-ui` / `frontend-design`）。

**开源界面基底（v2.2.1 核实，GitHub）**：

| 用途 | 仓库 | 可用程度与限制 |
|---|---|---|
| 后台 UI 骨架 | `satnaing/shadcn-admin`（17k+ stars，MIT） | **高**：Vite + React + TanStack Router + shadcn/ui + Tailwind，与本项目栈一致；无认证逻辑，五个业务模块自研 |
| 登录 / 2FA / consent 页面参考 | `better-auth/better-auth/demo/nextjs`（MIT） | **高**：有 sign-in / forgot-password / reset-password / two-factor/otp / oauth/consent / oauth/select-account / admin；**不整仓照搬**（Next.js、含被禁用的 impersonate/removeUser） |
| Workers 接线参考 | `kriasoft/react-starter-kit`（23k+ stars，MIT） | **中**：栈是 Neon Postgres + Drizzle + Hono + tRPC + Bun，不是我们的 D1；只借接线与组件拆分 |

**GitHub 上没有现成方案的页面**（必须自研）：租户管理、盲匹配、back-channel 回执、四角色权限矩阵、强制 2FA 引导态、claim 管理、认领 GET 幂等页 + POST 核销、登录方式策略页、租户本站用户管理页。**结论：功能级方案有，视觉稿仍缺；开工前至少补登录页与后台总览/用户管理/租户管理三张高保真页。**

### 15.8 合规声明与决策状态
**合规声明**：本方案为产品设计参考，具体实施请结合合规与法务要求确认。涉及个人信息（邮箱、姓名、手机号、IP、UA、微信标识）的存储、留存与跨境传输，需按适用法域完成告知同意、最小化采集与留存清理设计；微信登录涉及第三方数据共享，需在告知中单列；如申请人包含未成年人，需单独评估监护人同意要求。阶段 1 的边界见 §13.0。

**已拍板（v2.2.1，用户 2026-11-29 确认）**
1. **默认 pairwise `sub`**，同机构 global 须显式选择（D-24）。
2. **本站会话绝对 TTL = 15 min，续期用顶层跳转的静默重新授权**，默认不保存 token（D-25/D-42）；SP-14 真机 POC 仍待执行。
3. **微信严格拒登**（必须 unionid），openid 降级默认关闭（D-40/D-53）；用 hook 拦截，不改 Better Auth provider。
4. **墓碑 365 天**（覆盖一个招生周期，法务可下调至 90 天）、审计 180–400 天（D-41/D-32/D-53）。
5. **阶段 1 不开放真实申请人注册**，DoD 由参考租户 R 完成；TLPU 在阶段 2。
6. **站点管理员采用"盲匹配"**（只回命中与 sub），而非直接看邮箱（D-43）。
7. **TLPU 本期不开微信登录**（用户 2026-11-29 明确）；平台保留微信能力，TLPU 的 `wechat_qr` 策略关闭（FR-B50）。
8. **只接 1 个真实租户（TLPU）**，但**数据模型与 API 支持一个租户下多个网站**；机构层本期落地，不再留到未来（D-55）。
9. **跟随上游升级架构**：不 fork 核心，差异放自有插件 + 平台服务 + 自有 UI + 防腐层（D-45、§5.8）。
10. **全局用户池 + tenant membership**：同邮箱跨租户不复制 user，验证控制权后加 membership/grant；租户互不可见（D-56、FR-B51）。
11. **租户后台一键接入向导** + 平台租户控制台兜底；租户不需要 Cloudflare/D1/CLI（D-57、FR-C11）。
12. **静默登录是网站级选项，默认关闭**；开启后本站退出升级为退出统一登录（向本租户所有 site 发 back-channel），**不写站点级抑制标记**（D-59/D-65、FR-B52）。
13. **完整登录页面与事务邮件模板属于本期 Must**，不是后续补充（D-58、FR-U01~U04）。
14. **P0 SDK**：`@zeph/sdk-nextjs` + `@zeph/sdk-workers` 是 P0 交付物；SDK 不唯一，标准 OIDC + 规范仍是契约（D-61、FR-B53）。
15. **`subScope` 默认 `tenant`**：租户级可选 `site`；`user_id` 永不作为 claim（D-62、FR-B54）。
16. **OIDC 模式口令通道仅 `BQL_AUTH_FORCE_MODE` 开放**，且限流 + 审计（D-63、FR-C14）。
17. **U01/U02 属于阶段 1 后半段**（工程上在 PLAN Phase 2 后半程，依赖 client 注册表），阶段 3 仅为存量迁移（第 9 轮修订）。
18. **出站请求必须防 SSRF**（FR-B48）：不跟随重定向、拒 IPv4/IPv6 私网与映射地址、DNS 解析后校验、discovery 端点与 issuer 同源。

**仍未拍板 / 待执行（不阻塞开工）**
- SP-14 真机 POC 结果（决定 M2 口径是否需要重估）。
- 法务对墓碑 365 天、审计留存期的最终确认。
- SP-13 微信/短信资质结论（只影响阶段 2，且 TLPU 不开微信）。
- 正式对外品牌名（内部名 `zeph-auth` 暂定）。

### 15.9 未来考虑（有触发条件，本期不进 FR）
> 来源：ZITADEL / Keycloak 26 / FusionAuth 等同类产品调研（2026-11-29）。只记机制与触发条件，不提前背工时。

| 机制 | 来源 | 解决我们什么问题 | 触发条件 |
|---|---|---|---|
| **域名所有权验证 + 域名路由** | ZITADEL DNS/HTTP challenge、按 login name 切组织上下文 | `allowed_email_domains` 现在只是"拒绝域外"；成熟做法是路由到正确机构，从拦截变引导 | 多站点出现域名归属冲突，或需要按域名自动路由到租户 |
| **managed / unmanaged 成员** | Keycloak Organizations | 联邦创建的用户随租户注销清理，手工加入的独立留存；补 B09 删除边界 | 租户开始自助成员管理 |
| **可复用 client scope 模板** | Keycloak client scope | `claim_definition` 每 client 单独配，做不到真"零改动接入" | 租户数 >3 |
| **required actions 队列** | Keycloak | 把 B33 强制 2FA 引导泛化，后续加"同意条款/强制改密"不改代码 | 首次出现第二种强制动作 |
| **`not_before` 时间点撤销** | Keycloak per realm/app/user | 比逐个删 session 优雅，直接支撑 M1/M2 | 封禁事件量上来后评估替代部分 session 遍历 |
| **IdP 调试模式** | SecureAuth CIAM 2.26 | 捕获脱敏 token payload、映射输入输出入审计，降低租户接入排障成本 | 租户接入"1 人日"目标出现达标困难 |
| **`org_id` / `tenant_id` claim（受控释放）** | Auth0 / Keycloak | 同机构跨站受限互通的基础，不给租户业务权限 | 跨网站 token 需要携带租户上下文且确有互通需求 |

**明确不借鉴**：SAML / LDAP / SCIM 联邦、租户自定义认证流（Auth0 Actions / Keycloak SPI）、FGA/UMA 细粒度授权、百万级 CIAM 画像、每租户独立 Realm——我们是 1 个真实租户起步、OIDC-only、授权归租户，搬进来只会拖垮阶段 1。

> 历史版本 v1.x、v2.0/v2.1 与两份 v2.2 草稿保留在同目录及 `docs/archive/`，供追溯。

---

**下一步建议（v2.3）**
1. **先落机构层 schema**：`cidTenant` / `cidTenantSite` / `cidTenantMembership` / `cidSiteGrant` / `cidTenantAdmin` / `cidTenantPolicy`；把 `site_registry` 迁到 `cidTenantSite`（或加 `tenant_id`），并写 ADR-001（全局用户池 + membership）。
2. **再做一键接入向导 + 租户控制台**：6 步、默认值、secret 一次性、测试连接；先让 TLPU 单站走通，再加第二个网站验证 SSO。
3. **页面与邮件模板并行**：FR-U01~U04；邮件用 React Email 开发期预览、构建期预渲染；provider 先选 Cloudflare Email Service 或 Resend。
4. **补 SP-14 真机 POC**：Safari/Chrome/Edge/微信 WebView 各 20 次 `prompt=none` 顶层跳转；结果决定 M2 口径与 C04 措辞；SP-04/06/07/12 同步补。
5. 先补工程基线（git/CI/Renovate/staging）与 P0 SDK；逐条把 FR 转成测试用例（84 条，编号 `TC-<FR>`），含开放重定向 Tab 绕过与 SSRF 出站校验回归用例。

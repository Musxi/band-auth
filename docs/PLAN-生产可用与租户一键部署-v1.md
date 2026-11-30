# Zeph Auth 生产可用与租户一键接入计划

> 版本：v1.3（2026-11-29）
> 决策更新：
> - **中央 IdP（平台统一管理）**；自托管版移到 P2，不作为当前方案。
> - **“一键部署”= 用最简单的方式接入服务**：租户后台的“一键接入”向导，不要求租户碰 Cloudflare/D1/CLI。
> - **一个租户下可以有多个网站**，共享统一登录；租户是机构，网站是 client。
> - **全局用户池 + tenant membership**；同邮箱跨租户注册不复制账号，验证控制权后加 membership/grant。
> - **静默登录是网站级选项，默认关闭**；开启后必须处理“退出本站又被静默登录”的问题。
> - **对外服务必须提供完整登录页面与邮件模板**，不是只给 API。
> - 许可证后续再定。

---

## 0. 结论先行

1. **中央 IdP = 平台统一管理**：只有一套 `auth.api.band` 身份核心，平台持有 D1、签名密钥、OAuth client 注册表、登录策略、升级与监控；租户不是“再部署一套 IdP”，而是“在平台上开一个受管的接入配置”。
2. **一键接入 = 租户后台点一下，走完向导就能用**：租户管理员不需要 Cloudflare 账号、D1、wrangler、代码部署，只需要在自家后台点“开启统一登录”，填站点域名、确认回调地址、选登录方式，平台自动创建 OAuth client 并给出配置。
3. **一个租户可以有多个网站**：租户是机构（如 TLPU），网站是机构下的 client（主站、招生站、校友站等）。它们共享同一套用户与登录会话，但在每个网站拿到不同的 `sub`；租户级策略统一，网站级可覆盖。这要求新增“租户 → 网站”对象层，不能再用“一个 client = 一个租户”。
4. **当前仍不是生产可用**：OIDC 主路径已在 mba13 容器端到端跑通，但身份生命周期、2FA、找回密码、租户/网站治理、完整页面、邮件模板、管理面、审计、备份、监控、CI 都还没落地。
5. **对外服务卖的是完整体验，不是 API**：登录、注册、验证邮箱、找回密码、2FA、同意、账号中心、错误页、邮件模板、品牌与多语言都要产品化；只给 OIDC 端点，租户无法直接对外服务。
6. **全局用户池下同邮箱跨租户注册**：只建一个 `user`，用 `cidTenantMembership` + `cidSiteGrant` 授权；不复制账号、不复制密码。验证控制权后加 membership，租户之间互不可见。细节见 §1.4。

---

## 1. 中央 IdP 的边界

### 1.1 谁负责什么

| 角色 | 负责 | 不负责 |
|---|---|---|
| 平台（Zeph Auth） | issuer、用户池、D1、签名密钥、OAuth client 注册、登录方式策略、升级、监控、审计、备份 | 租户业务角色、租户站内权限、租户页面 |
| 租户站点 | 登录入口按钮、回调地址、本站 session、本站角色与业务授权、品牌文案 | 用户密码、2FA、OIDC 签名、client secret 管理 |
| 租户管理员 | 在租户后台发起接入、配置登录方式、查看本站授权用户、撤销本站授权 | 平台全局用户、其他租户、平台密钥 |

### 1.2 身份模型（Phase 0 必须拍板）

| 模型 | 含义 | 优点 | 代价 |
|---|---|---|---|
| **全局用户池（推荐）** | 一个 `user_id` 在平台内唯一；租户通过授权关系看到“本站用户” | 跨租户 SSO、统一风控、账号合并简单；符合“平台只管你是谁” | 租户不能物理隔离用户；需要严格的租户授权与 PII 释放策略 |
| 租户隔离用户池 | 同一邮箱在 A、B 租户是两个账号，数据按 `tenant_id` 隔离 | 租户数据边界清晰，适合强合规 | 跨租户 SSO 需要额外联邦/账号关联；schema 和查询都要加 `tenant_id` |

当前 `user` / `session` / `account` 表没有 `tenant_id`，是全局用户池。若选隔离模型，Phase 1 前必须改 schema，越晚改代价越大。

> 建议：**全局用户池 + 租户级授权**。TLPU 与后续租户共享身份，但租户只能看到“已授权/已登录过本站”的用户；PII 按 claim 策略释放。

### 1.3 租户 → 多网站模型

```text
Tenant（机构，如 TLPU）
  ├─ Site A（主站，client_id=...）
  ├─ Site B（招生站，client_id=...）
  └─ Site C（校友站，client_id=...）
        ↓
   同一个全局 user_id，每个 site 得到不同的 pairwise sub
```

**对象层**

| 对象 | 作用 | 关键字段 |
|---|---|---|
| `cidTenant` | 机构/租户 | id、name、slug、status、defaultPolicy、branding |
| `cidTenantSite` | 机构下的网站 | id、tenantId、clientId、name、domains、status |
| `cidTenantMembership` | 用户属于哪个租户 | tenantId、userId、status、profileJson、joinedAt |
| `cidSiteGrant` | 用户能访问哪个网站 | siteId、userId、status、roles、claims |
| `cidTenantAdmin` | 租户管理员 | tenantId、userId、role（tenant_admin / site_admin） |
| `cidTenantPolicy` | 租户级策略 | loginMethods、requireRealEmail、sessionTtl、claimPolicy、silentSso |
| `cidSitePolicy` | 网站级覆盖 | siteId、loginMethods、redirectUris、branding、silentSso |

现有 `cidSiteRegistry` 只有 client 级配置，没有机构层；需要迁移为 `cidTenant` + `cidTenantSite`，或保留 `cidSiteRegistry` 并加 `tenantId` 外键。**不能再用“一个 client = 一个租户”**。

**统一登录（SSO）怎么发生**

1. 用户在 Site A 点登录 → 跳 `auth.api.band/oauth2/authorize`。
2. 平台没有 session → 登录页；登录成功后在 `auth.api.band` 建中央 session。
3. 回 Site A 换 code，Site A 建本站 session。
4. 用户访问 Site B → 跳 authorize；平台已有中央 session → 不再要求登录，直接签发 code。
5. Site B 换 code，建本站 session。用户感知是“一次登录，多站通用”。

**登出语义必须定义**（Phase 0 拍板）：

| 操作 | 行为 |
|---|---|
| 退出本站 | 只清 Site 本站 session；中央 session 保留，其他站不受影响 |
| 退出统一登录 | 清中央 session + 向该租户所有 site 发 back-channel logout；各站清本站 session |
| 全局退出 | 清中央 session + 所有租户 site 的 back-channel logout（仅用户自助/平台管理员） |

**权限层级**

- 平台 Super Admin：所有租户、所有 site、平台配置。
- 租户管理员 `tenant_admin`：本租户所有 site、本租户用户、策略、接入配置；不能看其他租户。
- 网站管理员 `site_admin`：单个 site 的配置与本站用户；不能改租户级策略。
- 租户开发者：只读 client 配置 + 轮换密钥（可选角色）。

### 1.4 全局用户池下，同一个邮箱在两个租户注册怎么处理

这是全局用户池最容易让人困惑的地方，单独说清楚。

**结论：同一个邮箱只建一个 `user`，不同租户通过 membership / grant 授权，不复制账号。**

```text
user: zhang@example.com（全局唯一，1 条记录）
  ├─ cidTenantMembership(TLPU, status=active, profile=学生)
  │    ├─ cidSiteGrant(TLPU 主站, roles=student)
  │    └─ cidSiteGrant(TLPU 招生站, roles=applicant)
  └─ cidTenantMembership(Acme, status=active, profile=员工)
       └─ cidSiteGrant(Acme 官网, roles=member)
```

**首次在 TLPU 主站注册**

- 创建 `user` + `account`（密码/社交凭据）+ `cidTenantMembership(TLPU)` + `cidSiteGrant(主站)`。
- 验证邮箱后激活。

**再在 TLPU 招生站注册（同租户，不同网站）**

- 邮箱已存在 → 不创建新 user。
- 验证“这个邮箱是你的”（登录已有账号，或邮件确认）→ 只增加 `cidSiteGrant(招生站)`。
- 用户仍然是同一个 `user_id`，主站和招生站共享登录；`sub` 各自 pairwise，互不相同。

**再到另一个租户 Acme 的网站注册（不同租户）**

- 平台发现 email 已存在 → **不允许静默创建第二个账号**。
- 流程：提示“该邮箱已有账号，请登录后继续”，或发一封“确认加入 Acme”的邮件；用户证明控制权后，创建 `cidTenantMembership(Acme)` + `cidSiteGrant`。
- 租户 A 和租户 B 各自只看到自己的 membership 与 profile；A 的管理员看不到 B 的 membership。
- 密码、2FA、社交账号是全局凭据，只维护一套；租户不能给同一个 user 设第二套密码。

**如果同一个人在不同租户用了不同邮箱**

- 平台会看到两个 `user`。这是“同一人、两个身份”。
- 需要“账号关联/合并”：用户分别登录两个账号并确认，或管理员发起合并（带审计）。合并后保留一个主 user，另一个变为 alias/被合并。
- 成熟产品（Auth0 account linking、Keycloak federated identity、Better Auth account linking）都提供类似机制；我们只做“本人确认后合并”，不做管理员静默合并。

**如果同一个邮箱其实是两个人共用（家庭邮箱、班级邮箱）**

- 全局用户池会强制他们共享一个账号，这是全局池的已知代价。
- 处理方式：
  1. 引导使用独立邮箱（首选）；
  2. 租户级“本地档案”允许同一 user 在不同租户显示不同姓名/角色，但不能解决同时登录冲突；
  3. 极端情况下，为该租户开“独立用户池”例外（成本高，默认不做）。

**删除与封禁的爆炸半径**

| 操作 | 影响 |
|---|---|
| 用户删除全局账号 | 所有 tenant membership / site grant / session 失效，写墓碑 |
| 租户移除成员 | 只撤销该 tenant membership / grant；其他租户不受影响 |
| 租户封禁成员 | 只禁止该租户登录；全局账号仍可用于其他租户 |
| 平台全局封禁 | 所有租户立即失效 |

> 这正是 Auth0 Organizations 的“users shared between organizations”模型：一个用户池 + 多组织 membership；Keycloak 的 realm-per-tenant 则相反，同一邮箱在不同 realm 是不同实体，无法跨 realm 共享身份。我们选前者。

**与 PRD 的冲突**

~~PRD v2.2.1 的 D-54 写的是“单租户先行”~~。**已解决（2026-11-29）**：PRD 已升 **v2.3**，机构层本期落地（D-55~D-60），新增 FR-B51/B52、C10~C13、U01~U04，共 80 条 FR。

---

## 2. 一键接入的用户体验

### 2.1 入口

租户后台（TLPU 后台、后续其他站点后台）增加一张卡片：

```text
统一登录
  让用户用 Zeph Auth 账号登录本站，无需再记一套密码。
  [ 一键接入 ]   状态：未接入
```

点击后进入平台托管的接入向导（推荐），或租户后台内嵌的 SDK 组件（后续）。

没有后端改造能力的租户，也可以直接登录平台租户控制台 `auth.api.band/tenant`，用 `tenant_admin` 账号完成同样流程；这条路不要求租户改代码。

首次接入先创建机构（Tenant），已经有的机构直接“添加网站”。一个机构下可以添加多个网站，它们共享用户池与中央 session，但每个网站有独立 `client_id` 和 pairwise `sub`。

### 2.2 向导流程（6 步）

1. **确认机构与网站**：选择已有机构，或新建机构；再填网站名称、主域名、显示名。
2. **确认回调地址**：默认 `${origin}/api/auth/callback`，允许租户改；平台校验 HTTPS、域名归属、禁止通配符。
3. **选择登录方式**：邮箱密码（默认开）、用户名、手机 OTP、微信扫码；按平台能力与租户资质显示，未开放项灰掉并说明原因。默认继承租户策略，可做网站级覆盖。
4. **策略选项**：是否要求真实邮箱、是否允许租户级阻断、session 绝对 TTL、claim 释放范围。
5. **创建并展示配置**：平台创建 OAuth client，展示 `issuer`、`client_id`、`client_secret`（**只显示一次**）、discovery URL、复制按钮、`.env` 片段。
6. **测试连接**：平台跑 discovery 校验 + 构造 authorize URL；租户点“测试登录”跳转一次，回调成功即绿；失败给出可读原因（回调不匹配、域名未验证、client 禁用等）。

完成后租户后台显示“已接入”，并提供“查看配置 / 轮换密钥 / 停用 / 查看授权用户 / 添加下一个网站”。

### 2.3 小白保护

- 默认值优先：回调地址、scope、pairwise、end-session 全部预填，租户只确认。
- 不暴露 OAuth 术语：界面上写“登录回调地址”“应用 ID”，把 `client_secret` 叫“应用密钥”。
- 密钥只显示一次，强制“我已保存”勾选；丢失只能轮换，不能找回。
- 测试连接失败时，直接告诉租户“回调地址和平台登记的不一致”，不要只给 `invalid_redirect_uri`。
- 每一步可返回修改；创建前展示摘要。
- 租户管理员不需要理解 Cloudflare、D1、wrangler。

### 2.4 托管向导 vs 内嵌组件

| 方式 | 做法 | 评价 |
|---|---|---|
| **平台托管向导（推荐）** | 租户后台点按钮 → 跳转 `auth.api.band/connect?...` → 完成后带 `return_url` 回租户后台 | 最快落地；平台统一升级；无需给租户发 SDK；用短时签名链接绑定租户身份 |
| 内嵌 SDK 组件 | 租户后台引入 `@zeph/connect` React 组件，调平台 API | 体验更原生，但要多维护一套前端包和租户构建兼容 |
| iframe | 租户后台 iframe 平台页面 | 不推荐：cookie/第三方上下文问题，和现有“禁 iframe”原则冲突 |

### 2.5 同一租户添加第二个网站

- 租户控制台显示“网站列表”：名称、域名、client_id、状态、最近登录、已授权用户数。
- 点“添加网站”复用同一向导，但跳过机构创建，默认继承租户策略与品牌；可做网站级覆盖。
- 新网站接入后，用户无需重新注册：中央 session 存在时 `prompt=none` 或直接 authorize 即可静默登录。
- 每个网站有独立 `client_id` 与 pairwise `sub`；租户管理员用内部 `user_id` 看跨站统一用户，但界面不展示 user_id。
- 网站停用只影响该 site 的新授权与 token；租户停用影响所有 site。
- 登出按 §1.3 的“本站 / 统一登录 / 全局”三档执行。

### 2.6 静默登录是选项，不是默认

`prompt=none`（静默登录）只作为网站级选项，默认关闭；租户可设置默认值，网站可覆盖。

| 配置 | 行为 |
|---|---|
| `silentSso=off`（默认） | 点登录一律进交互页；即使用户已有中央 session，也显示账号确认/登录页 |
| `silentSso=on` | 先顶层跳转 `prompt=none`；有 session 直接回 code，无 session 回 `login_required` 再降级到交互页 |
| `silentSso=ask` | 显示“继续使用当前账号登录？”确认页，用户点确认后再静默 |

**约束**

- 只用顶层跳转，不用隐藏 iframe；第三方 cookie 不可靠，且现有 PRD 已禁 iframe。
- 多账号时用 `prompt=select_account`，不要默认选第一个。
- 开启静默后，“退出本站”不能只清本站 session，否则下次访问会被静默重新登录；必须同时写一个站点级 `sso_logged_out` 标记，或把“退出本站”升级为“退出统一登录”。这个必须在 UI 文案里说清楚。
- 记录指标：静默成功、`login_required` 降级、用户主动切换账号的比例。
- 对教育/招生类场景，默认关闭更稳：用户看到登录页和账号，减少“怎么自动登录了”的投诉。

---

## 3. 平台端需要做什么

### 3.1 P0：一键接入的最小闭环

| 能力 | 说明 |
|---|---|
| 租户接入 API | `POST /zeph/tenants/:id/integrations` 创建 client；`GET` 列表；`POST .../rotate-secret`；`PATCH .../policy`；`POST .../disable` |
| 租户服务端凭据 | 每个租户一个 tenant API key（可轮换），用于租户后端调平台；权限仅限本站 tenant |
| 连接链接 API | `POST /zeph/connect-links`：租户后端用 tenant key 换一次性、短 TTL 的向导 URL；带 `return_url` |
| 租户控制台（兜底） | `auth.api.band/tenant`：`tenant_admin` 登录后完成接入、看全租户网站与用户、轮换密钥；不要求租户改代码 |
| 托管接入向导 | `/connect` 页面：6 步、默认值、复制、测试连接、返回租户后台 |
| Client 默认值服务 | 创建后强制 `subjectType=pairwise`、`enableEndSession=true`、`skipConsent`（第一方）、redirect 白名单；这些字段官方 create API 不全支持，需要平台服务补齐 |
| 密钥一次性展示 | `client_secret` 只返回一次；平台存哈希；轮换后旧 secret 立即失效（或 60s 宽限，需明确） |
| 测试连接 | 校验 discovery、issuer、client_id、redirect_uri；可选真实 authorize 跳转 |
| 登录方式策略 | 平台总开关 + 租户开关 + 用户资格三层；向导里只显示可用项 |
| 租户管理员认证 | `tenant_admin`（全租户）/ `site_admin`（单站）分层；托管向导用短时签名链接绑定身份 |
| 审计 | 谁在何时创建/轮换/停用/修改策略；记录 tenant_id、client_id、操作者、IP |
| 配置片段 | Next.js / Express / WordPress / 通用 OIDC 四组；复制即可用 |
| 错误可读化 | 把 `invalid_redirect_uri`、`invalid_client`、`EMAIL_NOT_VERIFIED` 映射成租户能懂的话 |

### 3.2 官方 API 的实际缺口

Better Auth `oauth-provider` 1.7.29 的 `create-client` body 不包含 `subject_type` 和 `enable_end_session`；`admin-update-client` 支持 `enable_end_session`、`skip_consent`，但没有 `subject_type`。因此平台创建租户 client 需要：

1. 调 `create-client` 创建基础 client；
2. 调 `admin-update-client` 设 `enable_end_session=true`、`skip_consent`；
3. 由平台服务直接更新 `oauthClient.subjectType='pairwise'`（受控 SQL，带审计），或向上游提 PR 增加字段。

这一步必须封装在平台服务里，不能让租户或前端直接写库。

### 3.3 P1：体验与规模化

- `@zeph/connect` SDK / React 组件。
- 租户自助诊断：回调不匹配、域名未验证、client 禁用、邮件未验证的原因与修复建议。
- claim 映射 UI（哪些字段给哪些租户）。
- 租户配额与速率限制（按 client）。
- 租户品牌：登录页显示租户 logo/名称（平台统一页面，按 client 渲染）。
- 租户管理员操作日志导出。

### 3.4 P2：未来自托管（暂不做）

- 公开模板 + Deploy to Cloudflare 按钮。
- 一次性 bootstrap、升级命令、CLI。
- 与中央 IdP 的 OIDC 联邦。

> 这些在 v1.0 计划里写过，但当前不排期；中央 IdP 稳定后再评估。

### 3.5 登录相关页面清单（对外服务的最低完整度）

**认证流程页**

| 页面 | 作用 | 关键状态 |
|---|---|---|
| `/login` | 邮箱/用户名/手机入口 | 密码错误、邮箱未验证、账号锁定、限流、client 无效 |
| `/register` | 注册 | 邮箱已存在（防枚举）、弱密码、Turnstile 失败 |
| `/verify-email` | 验证链接落地 | 成功、过期、已使用、token 无效 |
| `/verify-email/sent` | 提示查收 | 重发倒计时、重发上限 |
| `/forgot-password` | 发起重置 | 通用响应（防枚举）、限流 |
| `/reset-password` | 设置新密码 | 链接过期、密码不合规、与旧密码相同 |
| `/2fa` | TOTP 挑战 | 验证码错误、备用码、锁定 |
| `/2fa/setup` | 绑定 TOTP | 二维码、密钥、备用码下载 |
| `/2fa/recovery` | 备用码使用/重生成 | 已用完、需重新认证 |
| `/consent` | 授权同意 | scope 列表、拒绝、租户/网站名 |
| `/logout` | 退出确认 | 本站 / 统一登录 / 全局三档 |
| `/error` | 统一错误页 | 错误码、可读说明、返回入口 |
| `/locked` | 账号锁定/风控 | 解锁方式、联系支持 |

**账号中心**

| 页面 | 作用 |
|---|---|
| `/account` | 概览：姓名、邮箱、头像、语言 |
| `/account/security` | 密码、2FA、登录方式 |
| `/account/sessions` | 设备/会话列表、撤销单个/全部 |
| `/account/apps` | 已授权网站、撤销授权 |
| `/account/email` | 改邮箱（旧/新邮箱双确认） |
| `/account/delete` | 删除账号、冷静期说明、确认 |

**页面质量要求**

- 中英双语；文案可被租户品牌覆盖（名称/logo/主色）。
- 移动端优先；WCAG AA；键盘可达；错误用 `aria-live`。
- 每个页面都有 loading / empty / error / expired 状态。
- 不暴露内部错误码给终端用户；给可读原因 + 下一步。
- 登录页按 `client_id` 解析 site → tenant，显示“登录到 TLPU 招生站”，而不是只显示平台名。
- 页面归属平台（`auth.api.band`），租户站只放登录按钮，不复制登录页。

### 3.6 邮件模板系统

**模板清单**

| 模板 | 触发 | 关键变量 |
|---|---|---|
| 验证邮箱 | 注册/重发 | user.name、verifyUrl、expiresIn、tenantName、siteName |
| 重置密码 | 忘记密码 | resetUrl、expiresIn、ip、device |
| 改邮箱确认（旧/新） | 修改邮箱 | oldEmail、newEmail、confirmUrl |
| 密码已修改 | 安全通知 | changedAt、ip、device、resetUrl |
| 2FA 已开启/关闭 | 安全通知 | method、changedAt、ip |
| 新设备登录 | 风控 | device、ip、location、revokeUrl |
| 删除账号确认 | 自助删除 | confirmUrl、冷静期截止日 |
| 账号已删除 | 完成通知 | deletedAt、supportEmail |
| 租户邀请 | 管理员邀请 | tenantName、inviteUrl、inviterName |
| 安全告警 | 封禁/异常 | reason、supportEmail |

**渲染策略**

- 用 React Email 做**开发期模板与预览**，但**构建时预渲染成 HTML + plain text**，Worker 只做变量替换，不在请求里跑 React render。
  - 原因：React Email 运行时在 Worker 会增加数百 KB gzip，且有 OOM 风险（社区实测）。
- 模板放在 `packages/email-templates`：`src/*.tsx` + `build` 输出 `dist/*.html`、`dist/*.txt`、`manifest.json`。
- Worker 侧只依赖预渲染产物；预览/测试发送在后台完成。
- 变量用显式白名单替换，禁止把用户输入直接拼进 HTML。

**发送与送达**

- Provider 适配层：Cloudflare Email Service `env.EMAIL.send()`（Workers Paid）或 Resend HTTP API；接口统一 `send({to, template, locale, vars})`。
- From：平台默认 `no-reply@auth.api.band`；租户自定义发件域需先完成域名验证（SPF/DKIM/DMARC），否则用平台 From + 租户显示名。
- 每模板/每邮箱/每 IP 限流；失败重试走队列；退信/投诉进抑制列表。
- 纯文本必须与 HTML 同步生成；不要只发 HTML。
- 链接只指向 `auth.api.band`，不把用户输入当跳转地址；token 单次、短 TTL。
- 后台提供模板预览、样例数据、发送测试邮件、最近发送记录（不含正文敏感信息）。

---

## 4. 阶段计划

> 估算假设：2 名全栈 + 1 名兼职安全/运维；不含外部审计等待时间。

### Phase 0：决策与基线（1 周）

**交付**
- 身份模型拍板（全局用户池 vs 租户隔离）。
- 租户 → 多网站对象模型与 `cidTenant` / `cidTenantSite` schema 落地；以 PRD v2.3（D-55~D-60）为准。
- 租户接入 API 契约（请求/响应/错误码）。
- 托管向导信息架构与文案。
- 页面清单与邮件模板清单；邮件 provider 选型。
- 威胁模型 v1：租户越权、client secret 泄露、开放重定向、向导签名链接重放、bootstrap 滥用。
- CI 骨架：install → typecheck → build → migration diff → smoke。
- 生产验收清单 v1。

**退出条件**
- 身份模型、租户/网站模型、向导入口、client 默认值四项签字；staging 环境可用。

### Phase 1：身份内核生产化（4 周）

- 邮箱验证发送/重发、找回密码、改邮箱、账号删除/冷静期/墓碑。
- 2FA（TOTP + 备用码）、强制管理员 2FA、step-up。
- 会话/设备管理、撤销单设备/全部、绝对与空闲 TTL。
- Turnstile、HIBP、分端点限流、密码策略、登录审计。
- 管理面认证与 RBAC。
- **完整页面集**（§3.5）：登录、注册、验证、重置、2FA、错误、锁定、账号中心。
- **邮件模板系统**（§3.6）：预渲染、双语、品牌、预览/测试发送、provider 适配。

**退出条件**：生命周期 E2E 全绿；所有页面有 loading/error/expired 状态；邮件在主流客户端可读；删除后不可重注册；审计完整；无 P0 缺陷。

### Phase 2：OIDC 生产化（3 周）

- client 注册/更新/轮换/禁用；redirect 精确匹配。
- pairwise 默认、`sid`、end-session、back-channel outbox + 回执。
- consent、登出、JWKS 轮换、introspection/revocation。
- 租户级阻断、封禁/改密后的会话扩散。

**退出条件**：OIDC 基础一致性通过；pairwise 不可反推；back-channel 有回执。

### Phase 3：租户平台 + 一键接入（5 周）

- 租户注册表、租户创建/停用、`cidTenant` / `cidTenantSite` / `cidTenantMembership` / `cidSiteGrant` 落地。
- 一个租户多网站：网站列表、添加第二个网站、租户级策略继承与网站级覆盖。
- 跨站 SSO：静默登录作为租户/网站选项（默认关）；A 站登录 → B 站可选静默或交互。
- 同邮箱跨租户注册：已有 user → 验证控制权 → 加 membership/grant，不建重复账号。
- 三档登出与 back-channel；`silentSso=on` 时本站退出的抑制逻辑。
- 平台后台真实数据：总览、租户、网站、用户、会话、审计。
- 租户管理员 `tenant_admin` / 网站管理员 `site_admin`。
- 托管接入向导 `/connect`：6 步、默认值、密钥一次性、测试连接、配置片段。
- 租户后台“统一登录”卡片与返回链接；平台租户控制台兜底。

**退出条件**
- 非技术租户管理员在 10 分钟内完成首个网站接入，全程不碰 CLI/Cloudflare。
- 同一租户添加第二个网站后，A 站登录可在 B 站按配置静默生效；关闭静默时 B 站必须显示交互页。
- 同邮箱在第二个租户注册时，不会产生第二个 user；membership/grant 正确建立。
- 三档登出行为符合定义；静默开启时“退出本站”不会被立即静默登录。
- 测试连接绿；停用后立即无法新授权；轮换后旧密钥失效。
- 租户管理员看不到其他租户数据；site_admin 看不到同租户其他网站数据。

### Phase 4：加固与上线（3 周）

- 负载测试、渗透测试、D1 Time Travel + 每日导出、恢复演练。
- 监控告警、runbook、状态页、隐私政策、租户接入文档。
- staging soak 7 天；canary 10%；回滚演练 <5 分钟。

**退出条件**：生产评审签字；SLO 达标；无 Critical/High 安全问题。

---

## 5. 生产验收门槛

### 5.1 功能

- 所有 Must/阶段 1 FR 通过。
- 登录方式至少邮箱密码 + 一种第二方式（用户名或手机 OTP；按资质裁剪）。
- 2FA、找回密码、改邮箱、删除账号、会话撤销、租户阻断 E2E。
- 一键接入：创建 → 配置 → 测试 → 登录 → 轮换 → 停用，全流程可重复。
- 同一租户两个网站：A 站登录后 B 站按配置静默或交互；本站/统一登录/全局三档登出符合定义。
- 同邮箱跨租户注册：不产生重复 user；membership/grant 正确；租户间互不可见。
- 静默登录默认关闭；开启后 `prompt=none` 生效，`login_required` 能降级；退出本站后不会被立即静默登录。
- 页面清单（§3.5）全部可用，含 loading/error/expired/锁定状态。
- 邮件模板（§3.6）全部可预览、可测试发送、双语、纯文本同步；主流客户端（Gmail/Outlook/Apple Mail）可读。
- 租户隔离：A 租户管理员无法读取 B 租户用户、网站、client、审计；site_admin 无法读取同租户其他网站。

### 5.2 安全

- 外部渗透测试无 Critical/High。
- OWASP ASVS L2 自查；CSP、CORS、CSRF、Cookie（HttpOnly/Secure/SameSite）。
- 管理员强制 2FA；向导签名链接一次性、短 TTL；client secret 只存哈希。
- 依赖漏洞无 Critical；High 有豁免记录与截止日期。

### 5.3 可靠性

- 认证端点月可用性 ≥99.9%（不含 Cloudflare 平台故障）。
- p95：authorize/token <300ms，userinfo <200ms（同区域）。
- D1 Time Travel 可用；每日导出 R2 成功；恢复演练通过。
- outbox 无长期积压；back-channel 回执可查。

### 5.4 运维与合规

- Runbook 覆盖泄露、封禁、误删、迁移失败、域名/证书、D1 故障、回滚。
- 告警与 on-call；状态页。
- 隐私政策、服务条款、数据处理说明；保留/删除策略验证。
- 租户数据隔离说明与审计导出。

---

## 6. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 全局用户池与租户隔离预期不符 | 租户认为“我的用户是我的” | Phase 0 拍板；租户只看到授权用户；必要时提供租户隔离版 |
| 同一邮箱被两个人共用 | 全局池强制共享账号 | 引导独立邮箱；租户 profile 分开；极端情况开租户独立池例外 |
| 静默登录引发“怎么自动登录了” | 用户投诉/隐私质疑 | 默认关闭；`ask` 确认页；退出本站抑制标记 |
| client secret 丢失 | 租户无法登录 | 只显示一次 + 强制保存；轮换流程；轮换宽限期可选 |
| 回调地址配错 | 接入失败 | 默认推导 + 精确校验 + 可读错误 + 测试连接 |
| 向导签名链接被重放 | 租户越权 | 一次性 token、短 TTL、绑定 tenant_id + admin_id |
| 租户/网站权限层级混淆 | 跨网站泄露 | `tenant_admin` 管全租户、`site_admin` 只管单站；API 每次校验 tenantId + siteId |
| 多站登出语义不一致 | 用户以为已退出、实际仍可静默登录 | Phase 0 定义三档登出；back-channel 覆盖所有 site；UI 明确文案 |
| 邮件模板在 Worker 运行时渲染 | bundle 膨胀/OOM | React Email 只在构建期渲染；Worker 只做变量替换 |
| pairwise 字段无官方 API | 实现绕过上游 | 平台服务受控更新 + 审计；向上游提 PR；升级时回归 |
| 中央 IdP 单点 | 所有租户一起不可用 | 多区域/多实例预案；D1 备份；状态页；SLO |
| 上游升级破坏插件 | 登录不可用 | lockfile、升级 CI、schema diff、行为回归、大版本人工评审 |
| 邮件到达率 | 验证/重置失败 | Cloudflare Email Service / Resend 适配；退信监控；备用 magic link |
| 许可证未定 | 影响未来开源/自托管 | 当前不做公开模板；商业化前再定 |

---

## 7. 未来 10 个工作日

| 天 | 任务 | 产出 |
|---|---|---|
| D1 | 拍板全局用户池 vs 租户隔离；写 ADR | `docs/adr/001-identity-model.md` |
| D2 | 落地 `cidTenant` / `cidTenantSite` schema；按 PRD v2.3 D-55 执行 | schema 迁移 + ADR-001 |
| D3 | 定义租户/网站接入 API 契约与错误码 | OpenAPI/类型草案 |
| D4 | 实现创建 client 服务（create + admin update + pairwise 受控更新） | 可创建带正确默认值的 client |
| D5 | 托管向导骨架 `/connect` + 签名链接 | 可进入向导 |
| D6 | 向导 6 步 + 默认值 + 复制 + 添加第二个网站 | 多网站接入可用 |
| D7 | 密钥一次性展示 + 轮换 + 停用 | 密钥生命周期闭环 |
| D8 | `tenant_admin` / `site_admin` 分层 + 审计 | 越权防护 |
| D9 | 页面清单落地排期 + 邮件模板 build-time 渲染 spike | 页面/邮件可开工 |
| D10 | 生产验收清单评审；排 Phase 1 | 评审记录 |

> 这些任务不依赖许可证，也不依赖自托管模板；可以直接开工。D2 以 PRD v2.3 D-55 为准，无需再确认。

---

## 8. GitHub / 官方资料参考

| 来源 | 用途 | 结论 |
|---|---|---|
| [Better Auth OAuth Provider](https://www.better-auth.com/docs/plugins/oauth-provider) | client 注册、consent、end-session、pairwise | 原生能力够用；`subject_type` 需平台补齐 |
| [Auth0 Organizations](https://auth0.com/docs/manage-users/organizations/organizations-overview) | 一个用户池 + 多组织 membership | 明确支持“users shared between organizations”，与我们的全局用户池一致 |
| [Keycloak Organizations](https://www.keycloak.org/) | realm / organization 多租户 | realm-per-tenant 下同一邮箱是不同实体，无法跨 realm 共享身份；反面参考 |
| [ZITADEL B2B 场景](https://zitadel.com/docs/guides/solution-scenarios/b2b) | Organization→Project→Application | 用户属于一个 org；同邮箱跨 org 需 org prompt，官方尚未支持，说明“复制用户”有代价 |
| [Global user + tenant membership ADR](https://github.com/kevogaba/finaxis-platform/blob/main/docs/adr/0011-global-user-with-tenant-membership.md) | 全局 user + membership 的 schema/约束 | 可借鉴：`(tenant_id,user_id)` 唯一、复合外键把租户边界带进数据库 |
| [Better Auth Email](https://www.better-auth.com/docs/concepts/email) | 验证邮件、重置密码、邮件变更 | 提供 `sendVerificationEmail` / `sendResetPassword` 钩子，模板由平台实现 |
| [`resend/react-email`](https://github.com/resend/react-email) | 邮件模板开发与预览 | 适合开发期；Worker 运行时渲染体积大，改为构建期预渲染 |
| [`zpg6/better-auth-cloudflare`](https://github.com/zpg6/better-auth-cloudflare) | Better Auth + D1/KV/R2、CLI generate/migrate | D1 多租户 roadmap 未完成；只借鉴 D1/CLI，不借鉴租户模型 |
| [`StringKe/xid`](https://github.com/StringKe/xid) | 中央 IdP + 多租户 `TenantContext`、bootstrap、issuer 不可变 | 可作为租户上下文与运维设计的参考；pre-1.0，不直接依赖 |
| [`cloudflare/templates/d1-template`](https://github.com/cloudflare/templates/tree/main/d1-template) | D1 迁移/部署脚本 | 仅未来自托管模板用；当前不做 |
| [Cloudflare D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) | 备份恢复 | 30 天点时间恢复，默认开启 |
| [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) | 验证/重置邮件 | 任意收件人需 Workers Paid |
| [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) | CI/CD | 当前中央 IdP 用 GitHub Actions/Workers Builds 均可 |

---

## 9. 还需要确认的三件事

1. **身份模型**：全局用户池（推荐）还是租户隔离用户池？这决定 `user`/`session` 是否加 `tenant_id`。
2. **向导形态**：平台托管 `/connect` 页面（推荐，最快），还是租户后台内嵌 SDK 组件（体验更原生，但多一套前端包）？
3. **静默登录默认值**：建议默认关闭，租户/网站可开；是否接受？

许可证不阻塞，先按中央 IdP 推进。

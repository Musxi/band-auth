# Zeph Auth 生产可用与租户一键接入计划

> **已被 v1.5.0 取代（2026-11-30）**：PRD 已升级到 v2.4.0，新增社交登录必做、原项目功能全量接入、邮件闭环与无损升级契约。阶段/工期口径以 `docs/PLAN-生产可用与租户一键部署-v1.5.md` 为准；本版仅保留历史追溯。

> 版本：v1.4.3（2026-11-30，第 11 轮审核修订；v1.4.2 同日）
> 基于 v1.3 修订，来源：`docs/REVIEW-审核整合与整改清单-v1.md`（平台方案审核 A + 租户端 OIDC 接入代码审核 B）。v1.3 保留供追溯。
>
> **v1.4.1 审核修订要点**：① §7 十天表只保留 Phase 0，D4–D9 归入对应 Phase；② U01/U02 完整页改在 Phase 2 后半程（依赖 client 注册表），Phase 3 不再承担页面交付，与 PRD §5.3/§7.11 对齐；③ §1.3 `cidSitePolicy` 补 `subScope`；④ §3.1 连接链接 API 删除"第五种凭据"措辞，改为 `actor_sub` 参数；⑤ §5.1 澄清 84 条含 Should/阶段 2 项；⑥ 新增 PRD 阶段 ↔ PLAN Phase 对照表。
>
> **v1.4.2 第 10 轮修订要点**：① 对照表改 Phase 3 归 PRD 阶段 1、TLPU 阶段 2 不在本 PLAN；② §5.2 补出站请求 SSRF 验收；③ Phase 2 3→4 周 / Phase 3 5→4 周（总量仍 18 周）；④ Phase 1 补 FR-B37a 行为规则；⑤ client 端点路径标注"以实测为准"、D5 测试骨架补回归用例；⑥ §9 增阶段语义防混淆决策。
>
> **v1.4.3 第 11 轮修订要点**：① §3.1 client 端点路径中的 `|` 转义，修复表格被切成 5 列的渲染缺陷；② Phase 0 退出条件补入生产验收清单评审（与 D4 产出一致）。PRD 侧同步补 §13.2 SDK 上线步骤与 §13.3 三字段直写验收（v2.3.1c）。
>
> **v1.4 决策更新（2026-11-30 用户拍板）**
> - **SDK 进 P0**：不再只发凭据，`@zeph/sdk-nextjs` 与 `@zeph/sdk-workers` 是 P0 交付物；口径仍是"标准 OIDC + 规范为准"，SDK 不得成为唯一接入方式。
> - **`subScope` 默认 `tenant`**：租户级选项 `tenant|site`；默认同租户所有网站派生同一 `sub`，需要跨站隔离的租户显式选 `site`。
> - **OIDC 模式下口令通道仅强制模式开放**：租户后台在 OIDC 模式默认禁用口令登录，仅 `BQL_AUTH_FORCE_MODE`（租户站环境变量）打开作为逃生口，且必须限流 + 审计。
>
> **承 v1.3 已定边界**
> - 中央 IdP（平台统一管理）；自托管版 P2，不排期。
> - "一键部署" = 租户后台一键接入向导，租户不碰 Cloudflare/D1/CLI。
> - 一个租户下多个网站，共享统一登录；租户是机构，网站是 client。
> - 全局用户池 + tenant membership；同邮箱跨租户不复制账号。
> - 静默登录是网站级选项，默认关闭。
> - 对外服务提供完整登录页面与邮件模板。
> - 许可证后续再定。

---

## 0. 结论先行

1. **中央 IdP = 平台统一管理**：只有一套 `auth.api.band` 身份核心，平台持有 D1、签名密钥、OAuth client 注册表、登录策略、升级与监控；租户是"在平台上开一个受管的接入配置"。
2. **一键接入 = 配置一键化 + SDK 兜底**：租户管理员不碰 Cloudflare/D1/CLI；平台提供 P0 SDK，把 state 绑定、redirect_uri 固定、JWKS 验签与冷却、back-channel 验签、会话吊销这些"必错项"封装掉。v1.3 的"无需后端改造"口径已废止。
3. **一个租户可以有多个网站**：租户是机构（TLPU），网站是机构下的 client。共享用户与中央 session；`subScope=tenant`（默认）时同租户各站 `sub` 一致，`site` 时各站不同。
4. **工程基线先于功能**：v1.3 无 git / CI / staging / 测试却直接排功能，已纠正。Phase 0 必须先建仓库、CI、staging 和升级四件套，否则后续所有回归都不可信。
5. **登录页与 IdP 必须同域**：由 IdP Worker 用 Workers Static Assets 托管，删掉 `AUTH_UI_ORIGIN` 重定向。跨域会因 Better Auth 默认 `SameSite=Lax` 写不进中央 cookie，同域配置则会 302 死循环。
6. **当前仍不是生产可用**：OIDC 主路径在 mba13 跑通，但身份生命周期、2FA、租户治理、完整页面、邮件、审计、备份、监控都还没落地。
7. **对外服务卖的是完整体验**：登录、注册、验证、找回、2FA、同意、账号中心、错误页、邮件模板、品牌、多语言都要产品化。
8. **同邮箱跨租户**：只建一个全局 `user`，用 `cidTenantMembership` + `cidSiteGrant` 授权；注册时写 membership 的落点已定义（§1.4）。

---

## 1. 中央 IdP 的边界

### 1.1 谁负责什么

| 角色 | 负责 | 不负责 |
|---|---|---|
| 平台（Zeph Auth） | issuer、用户池、D1、签名密钥、OAuth client 注册、登录方式策略、SDK、升级、监控、审计、备份 | 租户业务角色、租户站内权限、租户页面 |
| 租户站点 | 登录入口按钮、本站 session、本站角色与业务授权、品牌文案 | 用户密码、2FA、OIDC 签名、client secret 管理 |
| 租户管理员 | 在租户后台发起接入、配置登录方式、查看本站授权用户、撤销本站授权 | 平台全局用户、其他租户、平台密钥 |

### 1.2 身份模型（已定，不再拍板）

**已定：全局用户池 + 租户级授权**（用户 2026-11-29 拍板，PRD v2.3 D-56）。`user`/`session`/`account` 不加 `tenant_id`；Phase 0 的任务是**落 schema + 写 ADR**（`docs/adr/001-identity-model.md`），不是重新讨论模型。

- 租户只看到"已授权/已登录过本站"的用户；PII 按 claim 策略释放。
- 全局唯一邮箱；同邮箱跨租户只建一个 user，多点 membership/grant。
- 平台后台界面不展示 `user_id`；跨站关联由平台内部使用，不作为对外 claim。

### 1.3 租户 → 多网站模型

```text
Tenant（机构，如 TLPU）
  ├─ Site A（主站，client_id=...）
  ├─ Site B（招生站，client_id=...）
  └─ Site C（校友站，client_id=...）
        ↓
   同一个全局 user_id
   subScope=tenant（默认）→ 三站 sub 相同
   subScope=site          → 三站 sub 各自派生
```

**对象层**

| 对象 | 作用 | 关键字段 |
|---|---|---|
| `cidTenant` | 机构/租户 | id、name、slug、status、defaultPolicy、branding |
| `cidTenantSite` | 机构下的网站 | id、tenantId、clientId、name、domains、status、subStrategy、allowlistedRedirectHosts |
| `cidTenantMembership` | 用户属于哪个租户 | tenantId、userId、status、joinedAt（**不放租户业务 profile**） |
| `cidSiteGrant` | 用户能访问哪个网站 | siteId、userId、status、grantedAt（**oauthConsent 的只读投影，不放 roles/claims**） |
| `cidTenantAdmin` | 租户管理员 | tenantId、userId、role（tenant_admin / site_admin） |
| `cidTenantPolicy` | 租户级策略 | loginMethods、requireRealEmail、sessionTtl、claimPolicy、silentSso、**subScope** |
| `cidSitePolicy` | 网站级覆盖 | siteId、loginMethods、redirectUris、branding、silentSso、**subScope（可选，覆盖租户默认）** |

原 `cidSiteRegistry` 的 client 级配置（`subStrategy` / `allowlistedRedirectHosts` / `deletedAt`）已合并进 `cidTenantSite`，不再保留第二来源；机构层由 `cidTenant` + `cidTenantSite` 承担。**不能再用"一个 client = 一个租户"**。

**sub 作用域（v1.4 决策）**

- `subScope=tenant`（默认）：同一租户所有网站的 `sub` 相同，对齐 Auth0 Organizations 的 org 级 pairwise；租户内部可跨站关联用户而无需暴露 `user_id`。
- `subScope=site`：每个网站独立派生 `sub`，适合有强隔离诉求的租户；租户跨站关联只能靠平台内部 `user_id`，界面不展示。
- 两者都基于 `pairwiseSecret` 派生，对外仍不可反推 `user_id`；不得把 `user_id` 作为独立 claim 释放。

**统一登录（SSO）怎么发生**

1. 用户在 Site A 点登录 → 跳 `auth.api.band/oauth2/authorize`。
2. 平台没有 session → **同域**登录页；登录成功后在 `auth.api.band` 建中央 session。
3. 回 Site A 换 code，Site A 建本站 session。
4. 用户访问 Site B → 跳 authorize；平台已有中央 session → 按 `silentSso` 决定静默或交互。
5. Site B 换 code，建本站 session。

**登出语义（v1.4 修订）**

| 操作 | 平台行为 | 租户行为 |
|---|---|---|
| 退出本站 | `silentSso=off` 时不动中央 session；`silentSso=on` 时**升级为"退出统一登录"**，只向本租户所有 site 发 back-channel | 清本站 session；不再写站点级 `sso_logged_out` 抑制标记 |
| 退出统一登录 | 清中央 session + 向该租户所有 site 发 back-channel logout | 各站清本站 session |
| 全局退出 | 清中央 session + 所有租户 site 的 back-channel logout（仅用户自助/平台管理员） | 各站清本站 session |

> 砍掉抑制标记的原因：租户域 cookie 平台读不到，存平台侧又要租户后端额外调 API；把本站登出升级为 end-session 更简单且语义一致。

**权限层级**

- 平台 Super Admin：所有租户、所有 site、平台配置。
- 租户管理员 `tenant_admin`：本租户所有 site、本租户用户、策略、接入配置。
- 网站管理员 `site_admin`：单个 site 的配置与本站用户。
- 租户开发者：只读 client 配置 + 轮换密钥（可选角色）。

### 1.4 全局用户池下，同一个邮箱在两个租户注册怎么处理

**结论：同一个邮箱只建一个 `user`，不同租户通过 membership / grant 授权。**

```text
user: zhang@example.com（全局唯一，1 条记录）
  ├─ cidTenantMembership(TLPU, status=active)
  │    ├─ cidSiteGrant(TLPU 主站)
  │    └─ cidSiteGrant(TLPU 招生站)
  └─ cidTenantMembership(Acme, status=active)
       └─ cidSiteGrant(Acme 官网)
```

**注册时写 membership 的落点（v1.4 补齐）**：sign-up 是全局端点、不带 client 上下文。向导/登录入口下发**签名 `oauth_query`**（含 client_id、redirect_uri、state 摘要、短 TTL、一次性），注册请求携带它；平台在 `user.create.after` 钩子里验签并写 `cidTenantMembership` + `cidSiteGrant`。没有有效 `oauth_query` 的注册只建 `user`，不授予任何租户访问。

**首次在 TLPU 主站注册**：创建 `user` + `account` + `cidTenantMembership(TLPU)` + `cidSiteGrant(主站)`；验证邮箱后激活。

**同租户不同网站注册**：邮箱已存在 → 不创建新 user；验证控制权 → 只增加 `cidSiteGrant(招生站)`。

**不同租户注册**：提示"该邮箱已有账号，请登录后继续"或发"确认加入"邮件；证明控制权后加 membership/grant。密码、2FA、社交账号是全局凭据，只维护一套。

**改邮箱撞到已存在邮箱**：不得静默覆盖。走合并流程——用户分别登录两个账号并确认，或由用户发起带审计的合并；未确认前新邮箱保持 unverified，旧邮箱继续可用（FR-U03 补充）。

**同一人在不同租户用了不同邮箱**：平台看到两个 `user`；只允许本人分别登录确认后合并，禁止管理员静默合并。

**同一邮箱两人共用**：全局池的已知代价；引导独立邮箱，租户侧显示不同档案，极端情况评估独立用户池例外。

**删除与封禁的爆炸半径**

| 操作 | 影响 |
|---|---|
| 用户删除全局账号 | 所有 membership / grant / session 失效，写墓碑 |
| 租户移除成员 | 只撤该 tenant membership / grant |
| 租户封禁成员 | 只禁止该租户登录 |
| 平台全局封禁 | 所有租户立即失效 |

### 1.5 Tenant bootstrap（v1.4 补齐）

接入前租户没有任何凭据（鸡生蛋）。**首个租户及后续每个新租户，由平台 Super Admin 在后台创建并指定 `tenant_admin`**；租户管理员首次登录强制 2FA 后才能进入接入向导。不提供公开租户注册。

---

## 2. 一键接入的用户体验

### 2.1 入口

租户后台增加"统一登录"卡片 → 点击后进平台托管向导 `/connect`（短时签名链接绑定租户身份）。平台租户控制台 `/tenant` 是兜底路径，不要求租户改代码。

首次接入先创建机构（Tenant），已有机构直接"添加网站"。

### 2.2 向导流程（6 步）

1. **确认机构与网站**：选已有机构或新建；填网站名称、主域名、显示名。
2. **确认回调地址**：默认 `${origin}/api/auth/callback`；平台校验 HTTPS、域名归属、禁止通配符；**实际生效值落 `oauthClient`，SDK 从配置读取，不从请求头推导**。
3. **选择登录方式**：按 FR-B50 当前配置显示（TLPU：`email_password=on`、`username_password=阶段 2 开`、`phone_otp=off`、`wechat_qr=off`）；候选方式含邮箱密码、用户名、手机 OTP、微信扫码，受平台能力与租户资质约束。
4. **策略选项**：真实邮箱、租户阻断、session TTL、claim 范围、`silentSso`、**`subScope`**。
5. **创建并展示配置**：平台创建 OAuth client，展示 `issuer`、`client_id`、`client_secret`（只显示一次）、discovery URL、复制按钮、**SDK 安装与配置片段**。
6. **测试连接**：平台跑 discovery 校验 + 真实 authorize 跳转；失败给可读原因。

**配置一致性守卫（v1.4 补齐）**：预演 ticket 必须绑定 `{issuer, clientId, redirectUri}` 三元组（env 合并后的实际生效值）；切换守卫体检的必须是**清洗后的实际落盘值**，不能是前端草稿。否则会出现"预演 A、切换 B"绕过和"守卫通过但落盘清空"两类事故。

### 2.3 小白保护

- 默认值优先；不暴露 OAuth 术语；密钥只显示一次。
- 测试连接失败给可读原因。
- **SDK 是默认路径**：向导直接给出 Next.js / Workers 两种可复制的最小接入代码，包含 state cookie、PKCE、回调验签。
- 租户管理员不需要理解 Cloudflare、D1、wrangler。

### 2.4 托管向导 vs SDK 组件

| 方式 | 做法 | 评价 |
|---|---|---|
| **平台托管向导（P0）** | 租户后台点按钮 → 跳 `/connect?...` → 完成后带 `return_url` 回租户后台 | 最快落地；平台统一升级；短时签名链接绑定身份 |
| **租户侧 SDK（P0，v1.4 新增）** | `@zeph/sdk-nextjs` / `@zeph/sdk-workers`：封装登录跳转、回调、验签、会话、登出、back-channel | 消除手写 OIDC 的必错项；不是唯一接入方式，标准 OIDC + 规范仍是契约 |
| iframe | 租户后台 iframe 平台页面 | 不推荐：cookie/第三方上下文问题，违反禁 iframe 原则 |

### 2.5 同一租户添加第二个网站

- 网站列表：名称、域名、client_id、状态、最近登录、已授权用户数。
- "添加网站"复用向导，跳过机构创建，默认继承租户策略与品牌。
- 新网站无需重新注册：中央 session 存在时按 `silentSso` 静默或交互。
- `subScope=tenant`（默认）时两站 `sub` 一致；`site` 时各自独立。
- 网站停用只影响该 site；租户停用影响所有 site。

### 2.6 静默登录是选项，不是默认

| 配置 | 行为 |
|---|---|
| `silentSso=off`（默认） | 一律进交互页 |
| `silentSso=on` | 顶层 `prompt=none`；有 session 直接回 code，`login_required` 降级交互页 |
| `silentSso=ask` | "继续使用当前账号登录？"确认页 |

**约束**

- 只用顶层跳转，不用隐藏 iframe / fetch。
- 多账号用 `prompt=select_account`；**必须配置 `selectAccount.page`**，否则 1.7.29 直接返回 `unsupported_prompt_select_account`（源码 8773 行）。
- `silentSso=on` 时"退出本站"升级为 end-session（§1.3），不再依赖站点级抑制标记。
- 记录静默成功、`login_required` 降级、主动切换账号比例。

---

## 3. 平台端需要做什么

### 3.1 P0：一键接入的最小闭环

| 能力 | 说明 |
|---|---|
| **工程基线** | git init → 私有仓库 `zeph-auth` → GitHub Actions CI（install/typecheck/build/migration diff/smoke）→ Renovate → staging；升级四件套（Renovate、CI、smoke 脚本、UPGRADING.md） |
| **同域页面托管** | IdP Worker 用 Workers Static Assets 托管 login/consent/account；删 `AUTH_UI_ORIGIN` 重定向；session cookie 保持 first-party `SameSite=Lax` |
| 租户接入 API | `POST /zeph/tenants/:id/integrations` 创建 client；`GET` 列表；`POST .../rotate-secret`；`PATCH .../policy`；`POST .../disable` |
| 连接链接 API | `POST /zeph/connect-links`：用**管理员会话 + 租户上下文**换一次性短 TTL 向导 URL；不引入第五种凭据，租户后端调平台管理 API 用 `client_id + client_secret` 鉴权，并传 `actor_sub` 调用者参数（非凭据，平台据此校验 `tenant_admin`/`site_admin` 授权并写审计） |
| 租户控制台（兜底） | `auth.api.band/tenant`：`tenant_admin` 登录后完成接入、看全租户网站与用户、轮换密钥 |
| 托管接入向导 | `/connect`：6 步、默认值、复制、测试连接、返回租户后台；含配置一致性守卫 |
| Client 默认值服务 | 创建后强制 `subjectType=pairwise`、`subScope=tenant`、`enableEndSession=true`、`skipConsent`（第一方）、redirect 白名单；见 §3.2 的直写清单 |
| 用户端 client 管理端点禁用 | `/oauth2/create-client\|update-client\|delete-client\|get-clients`（**路径以实测/源码为准**，A-S3 已证明官方端点名并非 `admin-update-client`）仅管理员可调用；普通注册用户一律 403/404；`public-client-prelogin` 只返回平台审核过的元数据，防品牌钓鱼 |
| 密钥一次性展示 | `client_secret` 只显示一次；平台存哈希；重叠窗口默认 24 h |
| 测试连接 | 校验 discovery、issuer、client_id、redirect_uri；真实 authorize 跳转 |
| 登录方式策略 | 平台总开关 + 租户开关 + 用户资格三层；服务端强制 |
| **P0 SDK** | `@zeph/sdk-nextjs`、`@zeph/sdk-workers`：state/nonce/PKCE 绑定 httpOnly cookie、redirect_uri 固定、JWKS 验签 + 冷却、back-channel 验签与 jti 去重、revoke-all 覆盖本站与 OIDC 会话、Origin/CSRF 校验、口令通道限流 |
| 租户管理员认证 | `tenant_admin` / `site_admin` 分层；强制 2FA；短时签名链接绑定身份 |
| 审计 | 创建/轮换/停用/改策略；记录 tenant_id、client_id、操作者、IP |
| 配置片段 | SDK 安装片段 + 通用 OIDC 片段（Next.js / Workers / Express / WordPress） |
| 错误可读化 | 把 `invalid_redirect_uri`、`invalid_client`、`EMAIL_NOT_VERIFIED` 映射成可读话术 |

**OIDC 模式下的口令通道（v1.4 决策）**：租户后台在 OIDC 模式默认禁用口令登录；仅当租户站设置 `BQL_AUTH_FORCE_MODE=true` 时开放，且必须按 IP 失败限流 + 写审计。平台 SDK 提供该开关的参考实现。

### 3.2 官方 API 的实际缺口（v1.4 更正）

实测 Better Auth `oauth-provider` 1.7.29：

- `create-client` body **不含** `subject_type`、`enable_end_session`、`skip_consent`；
- `update-client` 只接受元数据字段（redirect_uris、client_name 等），**不含** `enable_end_session`、`skip_consent`；
- 端点名不是 `admin-update-client`；
- `select_account` 必须配 `selectAccount.page`，否则报错。

因此平台创建租户 client 需要：

1. 调 `create-client` 创建基础 client；
2. 由平台服务**直写** `enable_end_session`、`skip_consent`、`subject_type=pairwise`、`subScope=tenant`（受控 SQL + 审计 + schema diff 回归）；
3. 配置 `selectAccount.page`；
4. 全部封装在单一服务函数，禁止租户或前端直接写库。

v1.3 §3.2 写的"两个能走 API、一个直写"是错的，已更正为"三个字段全部直写"。

### 3.3 P1：体验与规模化

- `@zeph/connect` 租户后台内嵌 React 组件（向导本体 P0，内嵌版降 P1）。
- 租户自助诊断：回调不匹配、域名未验证、client 禁用、邮件未验证的原因与修复建议。
- claim 映射 UI、租户配额与速率限制、租户品牌预览、操作日志导出。
- 更多语言/框架 SDK（Express、WordPress）。

### 3.4 P2：未来自托管（暂不做）

公开模板 + Deploy to Cloudflare、一次性 bootstrap CLI、与中央 IdP 的 OIDC 联邦。

### 3.5 登录相关页面清单

**认证流程页**：`/login`、`/register`、`/verify-email`、`/verify-email/sent`、`/forgot-password`、`/reset-password`、`/2fa`、`/2fa/setup`、`/2fa/recovery`、`/consent`、`/logout`、`/error`、`/locked`。

**账号中心**：`/account`、`/account/security`、`/account/sessions`、`/account/apps`、`/account/email`、`/account/delete`。

**页面质量要求**

- **同域托管**（Workers Static Assets），cookie first-party；不重定向到独立 UI 域。
- 中英双语；租户品牌覆盖（仅审核过的名称/logo/主色）；移动端优先、WCAG AA、键盘可达、错误 `aria-live`。
- 每页有 loading / empty / error / expired 状态；不暴露内部错误码。
- 登录页按 `client_id` 解析 site → tenant，显示"登录到 TLPU 招生站"；禁止渲染 client 自述 `logo_uri`。

**阶段归属（v1.4.1 修正）**：Phase 1 做 MFA 前必需页（login/register/2fa/consent/error/locked）+ U03/U04 邮件模板；U01/U02 完整登录页与账号中心在 **Phase 2 后半程**（需 Phase 2 的 client 注册表才能按 `client_id` 解析 site→tenant 品牌），仍属 PRD §5.3 **阶段 1 DoD**；Phase 3 不再承担页面交付，只做租户品牌联调收尾。

### 3.6 邮件模板系统

**模板清单**：验证邮箱、重置密码、改邮箱确认（旧/新）、密码已修改、2FA 开启/关闭、新设备登录、删除账号确认、账号已删除、租户邀请、安全告警。

**渲染策略**：React Email 做开发期模板与预览，构建期预渲染成 HTML + plain text，Worker 只做变量替换。理由修正为"避免 Worker 运行时渲染的体积与 OOM 风险（待 SP 压测确认）"，不再写成已核实的绝对结论；模板引擎保持可替换（eta/MJML）。

**发送与送达**：provider 适配层（Cloudflare Email Service / Resend）；平台 From + 租户显示名，自定义发件域需 SPF/DKIM/DMARC；每模板/邮箱/IP 限流；退信进抑制列表；链接只指向 `auth.api.band`，token 单次短 TTL。

---

## 4. 阶段计划

> 估算假设：2 名全栈 + 1 名兼职安全/运维。**v1.4 重估为 18 周**（v1.3 为 16 周，SDK 进 P0 +2 周）；若实际单人，约 28–32 周。不含外部审计等待时间。v1.4.2 工期再平衡：U01/U02 移入 Phase 2，**Phase 2 3→4 周、Phase 3 5→4 周**，总量仍 18 周。

**PRD 阶段 ↔ PLAN Phase 对照（v1.4.1 新增）**

| PRD §5.3 阶段 | PLAN Phase | 说明 |
|---|---|---|
| 阶段 0（工程基线/技术核实） | Phase 0 | SP-14 真机 POC 贯穿全程 |
| 阶段 1（基础服务 DoD） | Phase 1 + Phase 2（含后半程 U01/U02）+ Phase 2.5 + **Phase 3** | SDK/OIDC 生产化与 DoD #6/#7 依赖 Phase 3 交付的向导、多站、membership；U01/U02 在 Phase 2 后半程 |
| 阶段 2（业务租户 TLPU） | **不在本 PLAN 18 周内**（FR-L01~L10 属 TLPU 仓库，按规范/SDK 自建） | 触发条件：基础服务 DoD 通过 + §13.1 合规前置通过 |
| 阶段 3（存量迁移） | 未排期 | **不再承载页面交付** |
| 阶段 4/5（Passkey/动态注册） | 未排期 | P2 之后 |

### Phase 0：工程基线与决策落地（1 周）

- git init → 私有仓库 `zeph-auth` → CI（install/typecheck/build/migration diff/smoke）→ Renovate → staging。
- 写 ADR-001（全局用户池 + membership）；落 `cidTenant`/`cidTenantSite`/`cidTenantMembership`/`cidSiteGrant` schema。
- 租户接入 API 契约与错误码；向导信息架构与文案。
- 威胁模型 v1：租户越权、client secret 泄露、开放重定向、create-client 滥用、品牌钓鱼、向导链接重放。
- 生产验收清单 v1；生产环境（D1、secrets、DNS）搭建任务入表。

**退出条件**：仓库 + CI + staging 可用；schema 与 ADR 签字；威胁模型评审通过；生产验收清单 v1 评审通过（D4 产出）。

### Phase 1：身份内核生产化（4 周）

- 邮箱验证、找回密码、改邮箱（含冲突合并）、删除/冷静期/墓碑。
- **FR-B37a 行为规则**（PRD DoD #3）：同邮箱不同 provider 不合并、解绑最后一种登录方式被拒、合成邮箱无法找回且不出现在 token。
- 2FA（TOTP + 备用码）、强制管理员 2FA、step-up。
- 会话/设备管理、撤销单设备/全部；**撤销必须同时清本地会话与 OIDC 会话**。
- Turnstile、HIBP、分端点限流、密码策略、登录审计。
- 管理面认证与 RBAC；用户端 client 管理端点禁用。
- **MFA 前必需页**（§3.5）；邮件模板系统（§3.6）——对应 PRD U03/U04。
- U01/U02 完整页依赖 Phase 2 的 client 注册表，安排在 Phase 2 后半程，不放在本 Phase。

**退出条件**：生命周期 E2E 全绿；改邮箱冲突走合并；无 P0 缺陷。

### Phase 2：OIDC 生产化（4 周，v1.4.2）

- client 注册/更新/轮换/禁用；redirect 精确匹配；三字段直写封装。
- pairwise 默认、`subScope=tenant|site`、`sid`、end-session、back-channel outbox + 回执。
- `selectAccount.page`；consent、登出、JWKS 轮换 + 冷却、introspection/revocation。
- 租户级阻断、封禁/改密后的会话扩散。
- **U01/U02 完整登录页与账号中心**（后半程；按 `client_id` 解析 site→tenant 品牌，§3.5）。

**退出条件**：OIDC 一致性通过；pairwise 不可反推；back-channel 有回执；JWKS 刷新有冷却；U01/U02 完整页可用。

### Phase 2.5：租户侧 SDK（2 周，P0，v1.4 新增）

- `@zeph/sdk-nextjs`、`@zeph/sdk-workers`：登录跳转、回调、state cookie、PKCE、验签、会话、登出、back-channel、revoke-all。
- 每个 SDK 配一个可跑的参考租户；`BQL_AUTH_FORCE_MODE` 口令逃生口参考实现。
- 安全默认：redirect_uri 固定、JWKS 冷却、Origin/CSRF 校验、口令限流、OPEN REDIRECT 白名单（拒绝 Tab/控制字符）。

**退出条件**：参考租户仅用 SDK + 配置完成登录与登出；SDK 安全测试全绿；不强制使用 SDK 也能按规范接入（参考租户 R 验证）。

### Phase 3：租户平台 + 一键接入（4 周，v1.4.2）

- 租户注册表、bootstrap（Super Admin 创建 + 指定 tenant_admin）、停用。
- 一租户多网站：列表、添加第二站、策略继承与覆盖、`subScope` 生效。
- 跨站 SSO；三档登出（silentSso=on 时本站登出升级 end-session）。
- 同邮箱跨租户注册：签名 `oauth_query` + `user.create.after` 写 membership。
- 平台后台真实数据：总览、租户、网站、用户、会话、审计。
- 托管向导 `/connect`：配置一致性守卫、密钥一次性、测试连接、SDK 片段。
- 租户后台"统一登录"卡片与返回链接；租户品牌与页面集联调收尾（U01/U02 主体已在 Phase 2 后半程完成）。

**退出条件**

- 非技术租户管理员 ≤10 分钟完成首个网站接入，全程不碰 CLI/Cloudflare。
- 同一租户添加第二网站后，按 `subScope` 与 `silentSso` 行为正确。
- 同邮箱跨租户注册不产生第二个 user；membership/grant 正确。
- 三档登出符合定义；`silentSso=on` 时本站退出不被立即静默登录。
- 测试连接绿；停用后立即无法新授权；轮换后旧密钥失效。
- 租户/网站权限隔离；租户管理员看不到其他租户数据。

### Phase 4：加固与上线（3 周）

- 负载/渗透测试、D1 Time Travel + 每日导出、恢复演练。
- 监控告警、runbook、状态页、隐私政策、租户接入文档。
- staging soak 7 天；canary 10%；回滚演练 <5 分钟。

**退出条件**：生产评审签字；SLO 达标；无 Critical/High 安全问题。

---

## 5. 生产验收门槛

### 5.1 功能

- 所有 Must FR 通过（v2.3.1 全量 FR 共 84 条；其中 Should 与阶段 2 项不要求本期通过）。
- 2FA、找回密码、改邮箱含冲突合并、删除、会话撤销、租户阻断 E2E。
- 一键接入：创建 → 配置 → 测试 → 登录 → 轮换 → 停用，全流程可重复。
- SDK：Next.js + Workers 两个参考租户仅用 SDK + 配置完成接入；不强制 SDK 也能按规范接入。
- 同一租户两站：`subScope` 与 `silentSso` 行为正确；三档登出符合定义。
- 同邮箱跨租户注册：不产生重复 user；签名 `oauth_query` 落 membership/grant。
- 页面清单与邮件模板全部可用；改邮箱冲突走合并。
- 租户隔离：跨租户、跨网站越权均 403。

### 5.2 安全

- 外部渗透测试无 Critical/High；OWASP ASVS L2 自查。
- **开放重定向回归**：`returnTo` 传入 Tab/换行/控制字符一律拒绝（已知绕过用例必须写进单测）。
- **出站请求 SSRF 防护（FR-B48）**：重定向不跟随（`redirect:'manual'`）；私网/环回/链路本地及 IPv6 映射地址（如 `[::ffff:7f00:1]`）全拒；域名先 DNS 解析再校验（防 `127.0.0.1.nip.io`）；discovery 返回的 `jwks_uri`/`token_endpoint` 等与 issuer 同源校验。
- **会话吊销覆盖**：revoke-all 同时失效本地会话与 OIDC 会话。
- **预演守卫一致性**：切换后实际生效配置 = 预演时配置；草稿与落盘值一致。
- **用户端 client 管理端点不可达**；联名登录页只显示审核过的元数据。
- OIDC 模式下口令通道仅强制模式开放，且有 IP 限流与审计。
- 管理员强制 2FA；向导签名链接一次性、短 TTL；secret 只存哈希。
- 依赖无 Critical；High 有豁免记录与截止日期。

### 5.3 可靠性

- 认证端点月可用性 ≥99.9%（内部目标）；p95 authorize/token <300ms。
- D1 Time Travel 可用；每日导出 R2 成功；恢复演练通过。
- JWKS 强制刷新有冷却；back-channel outbox 无长期积压、回执可查。

### 5.4 运维与合规

- Runbook 覆盖泄露、封禁、误删、迁移失败、域名/证书、D1 故障、回滚。
- 告警与 on-call；状态页；隐私政策、服务条款、数据处理说明。
- 租户数据隔离说明与审计导出。

---

## 6. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 全局用户池与租户隔离预期不符 | 租户认为"我的用户是我的" | ADR-001 已定；租户只看到授权用户；必要时提供隔离版 |
| 同一邮箱被两个人共用 | 强制共享账号 | 引导独立邮箱；租户 profile 分开；极端情况独立池例外 |
| 静默登录引发投诉 | 隐私质疑 | 默认关闭；`ask` 确认页；`on` 时本站登出升级 end-session |
| `subScope` 默认 tenant 导致跨站可关联 | 租户担心隔离不足 | 文档明示；需要隔离的租户选 `site`；`user_id` 永不作为 claim |
| SDK 成为新单点 | SDK bug 影响所有租户 | SDK 不唯一；标准 OIDC + 规范仍可接入；SDK 有独立版本与回归 |
| client secret 丢失 | 租户无法登录 | 只显示一次；轮换重叠窗口；轮换流程 |
| 回调地址配错 | 接入失败 | 默认推导 + 精确校验 + 可读错误 + 测试连接 + SDK 固定配置 |
| 向导签名链接重放 | 租户越权 | 一次性 token、短 TTL、绑定 tenant_id + admin_id |
| 租户/网站权限混淆 | 跨站泄露 | `tenant_admin`/`site_admin` 分层；API 每次校验 tenantId + siteId |
| 多站登出语义不一致 | 用户以为已退出 | 三档登出；`silentSso=on` 升级 end-session；UI 明确文案 |
| 邮件 Worker 运行时渲染 | bundle 膨胀 | 构建期预渲染；模板引擎可替换；压测验证 |
| pairwise 字段无官方 API | 绕过上游 | 平台服务受控直写 + 审计 + schema diff 回归；向上游提 PR |
| 中央 IdP 单点 | 所有租户不可用 | Cloudflare 状态依赖 + 降级策略 + 恢复演练（不写"多区域预案"） |
| 上游升级破坏插件 | 登录不可用 | lockfile、升级 CI、schema diff、行为回归、大版本人工评审 |
| 邮件到达率 | 验证/重置失败 | Cloudflare Email Service / Resend 适配；退信监控；备用 magic link |
| 许可证未定 | 影响未来开源 | 当前不做公开模板；商业化前再定 |

---

## 7. Phase 0 的 10 个工作日（v1.4.1 修正）

> v1.4.1：下表**只列 Phase 0 的 10 个工作日**。原 v1.4 把 D4–D9 的 Phase 1–3 功能任务混排进来，造成"两周做完 SDK + 向导"的误读；功能任务改按各 Phase 首周启动。

| 天 | Phase 0 任务 | 产出 |
|---|---|---|
| D1 | git init → 私有仓库 `zeph-auth` → push → CI → Renovate → staging | 工程基线可用 |
| D2 | ADR-001（全局用户池 + membership）；落 `cidTenant`/`cidTenantSite`/`cidTenantMembership`/`cidSiteGrant` schema | ADR + schema 迁移 |
| D3 | 租户/网站接入 API 契约与错误码；`subScope` 字段定义 | OpenAPI/类型草案 |
| D4 | 威胁模型 v1 + 生产验收清单 v1 评审；生产环境（D1、secrets、DNS）任务入表 | 评审记录 + 任务表 |
| D5 | staging 冒烟脚本接入 CI；FR 测试用例骨架（84 条编号，含开放重定向 Tab 绕过与 SSRF 出站回归用例） | 冒烟脚本 + 测试骨架 |
| D6–D10 | **不排入 Phase 0**，按下表归属 | — |

**原 D4–D9 功能任务的 Phase 归属**

| 原任务 | 归属 Phase | 说明 |
|---|---|---|
| D4 同域页面托管 | Phase 1 首周 | 删 `AUTH_UI_ORIGIN`；完整交付在 Phase 1 |
| D5 创建 client 服务 | Phase 2 首周 | 三字段直写 + `selectAccount.page` + 端点禁用 |
| D6 SDK 骨架 | Phase 2.5 第 1 周 | 完整 SDK 交付 2 周 |
| D7 配置一致性守卫 | Phase 3 首周 | 与向导共用同一校验函数 |
| D8 托管向导骨架 | Phase 3 首周 | 6 步完整交付在 5 周内 |
| D9 密钥轮换 + revoke-all | Phase 2（密钥）/ Phase 1（revoke-all） | 分两处落地，不合并成一个任务 |
| D10 验收清单评审 | 已在 Phase 0 的 D4 完成 | — |

> 不依赖许可证，也不依赖自托管模板；可以直接开工。

---

## 8. GitHub / 官方资料参考

| 来源 | 用途 | 结论 |
|---|---|---|
| [Better Auth OAuth Provider](https://www.better-auth.com/docs/plugins/oauth-provider) | client 注册、consent、end-session、pairwise | 原生够用；`subject_type`/`enable_end_session`/`skip_consent` 需直写 |
| [Auth.js checks.ts](https://github.com/nextauthjs/next-auth/blob/main/packages/core/src/lib/actions/callback/oauth/checks.ts) | state/PKCE/nonce cookie 绑定 | SDK 对应实现参考（审核 B-5） |
| [panva/jose createRemoteJWKSet](https://github.com/panva/jose) | JWKS 冷却 | 对应审核 B-9 |
| [panva/openid-client](https://github.com/panva/openid-client) | 按 discovery 选 client 认证方式、alg 白名单 | 对应 SDK 验签基线 |
| [Auth0 Organizations](https://auth0.com/docs/manage-users/organizations/organizations-overview) | org 级 pairwise | 支撑 `subScope=tenant` 默认 |
| [Keycloak Organizations](https://www.keycloak.org/) | 组织模型 | realm-per-tenant 是反面参考 |
| [ZITADEL B2B](https://zitadel.com/docs/guides/solution-scenarios/b2b) | Organization→Project→Application | 同邮箱跨 org 歧义的代价参考 |
| [Global user + tenant membership ADR](https://github.com/kevogaba/finaxis-platform/blob/main/docs/adr/0011-global-user-with-tenant-membership.md) | `(tenant_id,user_id)` 唯一、复合外键 | schema 参考 |
| [Better Auth Email](https://www.better-auth.com/docs/concepts/email) | 验证/重置邮件钩子 | 模板由平台实现 |
| [`resend/react-email`](https://github.com/resend/react-email) | 构建期模板预览 | 运行时渲染改为预渲染 |
| [`zpg6/better-auth-cloudflare`](https://github.com/zpg6/better-auth-cloudflare) | D1/CLI | 只借鉴 D1/CLI，不借鉴租户模型 |
| [`StringKe/xid`](https://github.com/StringKe/xid) | TenantContext、bootstrap、issuer 不可变 | 参考，pre-1.0 不依赖 |
| [Cloudflare D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) | 备份恢复 | 30 天恢复，默认开启 |
| [Cloudflare Email Service](https://developers.cloudflare.com/email-service/) | 验证/重置邮件 | 任意收件人需 Workers Paid |
| [Cloudflare Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) | CI/CD | 与 GitHub Actions 均可 |

---

## 9. 已拍板决策记录（v1.3 §9 的过期"待确认"已替换）

| # | 决策 | 状态 | 落点 |
|---|---|---|---|
| 1 | 身份模型 = 全局用户池 + tenant membership | 已定（2026-11-29） | §1.2、ADR-001 |
| 2 | 向导形态 = 平台托管 `/connect` + 租户控制台兜底 | 已定（2026-11-29） | §2.4 |
| 3 | 静默登录默认关闭 | 已定（2026-11-29） | §2.6 |
| 4 | SDK 进 P0 | 已定（2026-11-30） | §3.1、Phase 2.5 |
| 5 | `subScope` 默认 `tenant`，可选 `site` | 已定（2026-11-30） | §1.3、PRD FR-B54 |
| 6 | OIDC 模式口令通道仅 `BQL_AUTH_FORCE_MODE` 开放 | 已定（2026-11-30） | §3.1、PRD FR-C14 |
| 7 | 许可证 | 未定，不阻塞 | — |
| 8 | U01/U02 交付归属（审核修订） | 已定（2026-11-30） | §3.5；Phase 2 后半程完成，属 PRD 阶段 1 DoD，阶段 3 仅存量迁移 |
| 9 | 阶段语义防混淆 | 已定（2026-11-30 第 10 轮） | PRD 阶段 3 = 存量迁移；PLAN Phase 3 = 租户平台 + 向导（属 PRD 阶段 1 DoD）；TLPU 阶段 2 不在本 PLAN 18 周内 |

> 本版与 `docs/PRD-中央身份平台-v2.3.1.md` 配套；审核依据见 `docs/REVIEW-审核整合与整改清单-v1.md`。

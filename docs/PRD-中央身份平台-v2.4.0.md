# 中央身份平台（Zeph Auth）PRD v2.4.0（全量能力接入整合版）

> **本版定位**：v2.4.0 是对 v2.3.1c 的**范围整合与口径重置**，不是小修订。v2.3.1c 及更早版本保留供追溯；凡本版与旧版冲突，**一律以本版为准**。
>
> **用户新拍板（2026-11-30）**：
> 1. **社交登录是必做**，不再接受“阶段 1 生产不开放任意社交登录”。
> 2. **原项目的功能全部接过来**；本期要求“代码级全量接入”，不允许只做数据模型或占位页。
> 3. **邮件验证、找回密码必须闭环**，不能以 `requireEmailVerification: true` 但没有发信钩子的方式上线。
> 4. **必须保持原项目可无损升级**：不 fork Better Auth 核心，不 vendored 核心源码，不直接改 `node_modules`；所有差异走官方插件契约、自有插件、平台服务、自有 UI 与防腐适配层。
>
> **本版尚未包含施工计划**：PLAN v1.4.3 与 FR 测试矩阵的同步将是下一步；本文件先作为需求基线与冲突裁决依据。

---

## 一、文档信息

| 项 | 内容 |
|---|---|
| 文档版本 | **v2.4.0（社交登录必做 + 原项目全量接入 + 无损升级架构）** |
| 作者 | 司南（资深产品经理 Agent） |
| 日期 | 2026-11-30 |
| 项目名称 | Zeph Auth（内部名 `zeph-auth`；本地目录 `auth-api-band/`；预期部署域名 `auth.api.band`） |
| 项目定位 | 多租户、多网站的中央身份平台。平台负责“你是谁”，租户负责“你能做什么”。TLPU 是第一个业务租户，不是平台本体。 |
| 上一基线 | `docs/PRD-中央身份平台-v2.3.1.md`（v2.3.1c，84 条 FR） |
| 本版 FR 数 | **92 条**：保留 v2.3.1c 的 84 条，新增 FR-B56 ~ FR-B63；旧 FR 中冲突条款按 §九 作废或改写 |
| 架构红线 | 不 fork Better Auth 核心；跟随上游版本；差异只放 `packages/zeph-auth-plugin`、`packages/auth` 的 feature registry、平台服务、自有 UI、防腐适配层 |
| “原项目”定义 | 本版特指两条能力来源：① `reference/better-auth` 官方 demo/核心能力面；② TLPU 既有身份相关能力（匿名申请、录取创号、用户名/学号、临时密码、封禁、会话等）。业务功能仍归租户，不进平台。 |
| 能力面基准 | `reference/better-auth` 当前参考副本 @ `e5a6c24`；施工时必须按项目锁定版本 `better-auth@1.7.29` 逐项核对插件可用性；上游有而 1.7.29 没有的能力进入升级队列，**不得通过 fork 提前实现**。 |

---

## 二、本版变更摘要

| 编号 | 变更 | 影响 |
|---|---|---|
| C-01 | **撤销** v2.3.1c §4.3 “阶段 1 的生产环境不开放任意社交登录” | 社交登录成为平台必做能力，按平台/租户/用户三层开关启用 |
| C-02 | 新增 FR-B56：社交登录全量接入 | 官方 9 provider + Google One Tap + OAuth Proxy + 自有微信 provider 接线 |
| C-03 | 新增 FR-B57：邮件验证/找回密码/OTP 闭环 | `sendVerificationEmail`、`sendResetPassword`、2FA OTP、邀请邮件、自有模板与发信服务 |
| C-04 | 新增 FR-B58：原项目功能全量接入 | 上游 demo 能力逐项“代码注册 + feature flag + 测试 + 文档”，不允许只留占位 |
| C-05 | 新增 FR-B59：无损升级契约 | 版本锁、schema diff、插件契约测试、行为回归、备份恢复演练 |
| C-06 | 新增 FR-B60：官方插件全量注册 | 2FA、passkey、admin API、organization、oneTap、multiSession、lastLoginMethod、deviceAuthorization、bearer、openAPI、customSession、oAuthProxy、nextCookies、jwt、oauthProvider 等 |
| C-07 | 新增 FR-B61：微信 provider 与严格拒登 | 代码级接入；`unionid` 缺失严格拒登用自有 hook，不改 provider；TLPU 默认关闭但 capability 必须存在 |
| C-08 | 新增 FR-B62：账号关联/合成邮箱/解绑防锁死 | 禁止同邮箱隐式合并；合成邮箱不进 token/UserInfo；解绑最后一个标识符必须拒绝 |
| C-09 | 新增 FR-B63：危险端点与租户隔离 allowlist | `impersonate`、`removeUser`、JWT/token 类敏感端点必须按平台策略封禁或审计 |
| C-10 | 阶段语义重写 | “阶段”只决定**生产启用优先级**；全量接入的代码完成度不以阶段为借口延后 |
| C-11 | SAML/SCIM/Stripe/Electron/MCP 等旧 Won't 口径撤销 | 纳入全量接入清单；默认关闭，启用需单独审批，但不允许不接线 |

---

## 三、范围与分层契约

### 3.1 平台负责

- 全局用户池、统一身份主键 `user_id`、登录标识符管理。
- 所有社交/官方登录能力的注册、配置、策略开关与账号关联规则。
- OIDC/OAuth 2.1 授权服务器：`discovery`、`JWKS`、authorization code + PKCE、ID token、UserInfo、introspection、revocation、end-session、back-channel logout。
- 平台治理：租户注册、站点注册、site/tenant policy、登录方式策略、盲匹配、回执、审计、墓碑。
- 邮件验证、找回密码、2FA OTP、邀请邮件的模板与发送闭环。
- 升级门禁与版本锁定；确保上游可无损升级。

### 3.2 租户负责

- 业务授权、角色、业务流程与业务数据。
- 本站用户页、申请流程、录取流程、课程内容等。
- 在平台登记的 `client_id`、回调地址、域名、登录方式配置、管理员资格。

### 3.3 明确不在平台实现

- 入学申请表单、录取、课程、成绩等业务。
- 租户自己的业务角色体系；平台只提供 `sub`、稳定的身份事件与最小 profile。
- 任何对 Better Auth 核心源码的修改或复制。

---

## 四、无损升级架构（本版最高约束）

### 4.1 四层落点

| 层 | 位置 | 允许做什么 | 禁止做什么 |
|---|---|---|---|
| 官方核心/插件层 | `packages/auth/src/index.ts` 的 `buildAuthOptions(env)` | 注册官方插件、官方 provider、官方配置项；跟随上游升级 | fork、patch-package、改 `node_modules`、复制核心源码到仓库 |
| 自有插件层 | `packages/zeph-auth-plugin` | 只用官方 `BetterAuthPlugin` 契约提供 `schema` / `endpoints` / `hooks`；承载平台治理差异 | 重造 OIDC 协议、直接改上游表语义、依赖上游内部私有函数 |
| 平台服务层 | `packages/events`、后台服务、Cloudflare secrets/D1 | outbox、回执、审计、密钥、发信、SSRF 守卫、迁移与回滚 | 把密钥写仓库；把外部回调写成无约束 fetch |
| 自有 UI / 适配层 | `apps/auth-ui`、`apps/admin`、`packages/contracts`、`@zeph/sdk-*` | 页面、租户向导、SDK、DTO、防腐映射 | 让业务代码直接 import Better Auth 内部类型；把 provider 差异泄漏给租户 |

### 4.2 Feature Registry

`packages/auth` 必须维护一张能力注册表，字段至少包括：

```ts
capability        // 如 social.github、mfa.totp、passkey、sso.saml
officialPackage   // better-auth / @better-auth/passkey / @better-auth/sso ...
pluginFactory     // 官方插件或配置项入口
platformDefault   // on | off | config-required
tenantOverride    // allow | deny | inherit
userEligibility   // verifiedEmail | hasPassword | hasUnionId ...
stage             // P0 | P1 | P2，只代表启用优先级
migrationPolicy   // 官方 schema 自动纳入 / 自有 cid* 表 / 无表
testSuite         // FR/TC 编号
```

规则：

1. **能力接入完成 ≠ 生产默认开启**。所有能力都必须先完成代码注册、schema 生成、测试与文档，再由平台/租户/用户三层开关决定是否开放。
2. 官方已有能力不得自研替代；自有实现只能补官方没有的策略、审计、租户治理与可靠性。
3. 当上游原生能力覆盖自有实现时，必须进入“下线自有实现”的升级任务，不得长期并存两套真相源。

### 4.3 三层开关

最终可用性 = 平台已注册且开启 ∧ 租户已开放 ∧ 用户满足资格。

- **平台级**：环境变量/Cloudflare secrets 决定是否注册 provider 或插件；未配置密钥时 capability 必须显示“未配置”，不能显示可登录按钮。
- **租户级**：`cidLoginMethod`、`cidTenantPolicy.loginMethodsJson`、`cidSitePolicy.loginMethodsJson` 必须服务端强制；前端隐藏只是体验，不是安全边界。
- **用户级**：已验证邮箱、已设密码、已验证手机、微信有非空 `unionid`、已绑定 passkey 等。

### 4.4 升级红线

- 锁定 `better-auth` 与所有 `@better-auth/*` 的精确版本；Renovate 分组升级，禁止自动合并。
- 每次升级必须跑：typecheck、官方 migration diff、schema/DDL 外键一致性、端点 allowlist、行为回归、FR 关键路径、备份恢复演练。
- 自有 `cid*` 表与官方表严格分离；官方表结构只能由官方生成器产出。
- 升级失败必须 fail closed：保留旧版本运行，不允许半迁移状态接收登录流量。
- 任何新增 hook 必须只依赖官方公开 hook context；不得引用上游内部未导出函数。

---

## 五、原项目功能全量清单

### 5.1 身份内核与登录方式

| 能力 | 上游来源 | 接入方式 | 本期要求 | 备注 |
|---|---|---|---|---|
| 邮箱密码 | Better Auth `emailAndPassword` | 官方配置 | P0 已接 | 继续保留 12–128 位与策略 |
| 邮箱验证 | `emailVerification.sendVerificationEmail` | 官方钩子 + 自有模板/发信服务 | **P0 必补** | 当前代码缺发信钩子，属于上线阻塞 |
| 找回密码 | `sendResetPassword` | 官方钩子 + 自有模板/发信服务 | **P0 必补** | 登录页补齐入口与状态反馈 |
| 社交登录：Facebook/GitHub/Google/Discord/Microsoft/Twitch/Twitter/PayPal/Vercel | `socialProviders` | 官方配置 + 密钥注入 + UI 按钮 | **P0 必做** | 平台能力全量注册；租户按需开放 |
| Google One Tap | `oneTap` | 官方插件 + 客户端配置 | P1 接入 | 受三方 cookie 与浏览器策略影响，需真机验证 |
| OAuth Proxy | `oAuthProxy` | 官方插件 | P1 接入 | 用于社交回调链路，不改变 issuer |
| 微信扫码 | 自有 provider + 官方 account 模型 | 自有插件 hook + 严格拒登策略 | **P0 代码接入**，TLPU 默认关 | `unionid` 缺失拒登；不修改 provider 源码 |
| 用户名登录 | `username` 插件 | 官方插件 | P0 接入，租户默认关 | 保留字黑名单、首次设密流程 |
| 手机号 OTP | `phoneNumber` 插件 | 官方插件 + 短信服务适配 | P0 接入，租户默认关 | 短信资质未满足前生产不启用 |
| Passkey | `@better-auth/passkey` | 官方插件 | **P0 接入** | 撤销“阶段 4”；租户可开 |
| Magic link / Email OTP | 官方 emailOTP/magicLink 能力 | 官方插件 | P1 接入 | 作为邮件到达率退路，租户可开 |
| 2FA/TOTP | `twoFactor` | 官方插件 + OTP 发信 + 自有页面 | **P0 必做** | 管理员强制 2FA、恢复码、自助中心入口 |
| 账号关联 | `account.accountLinking` | 官方配置 + 自有 hook | **P0 必做** | 禁止同邮箱隐式合并；解绑防锁死 |
| 多会话 | `multiSession()` | 官方插件 | P0 已接 | 账号选择页已落地 |
| 最近登录方式 | `lastLoginMethod` | 官方插件 | P1 接入 | UI 仅作提示，不作为授权依据 |
| 自定义 Session | `customSession` | 官方插件 | P1 接入 | 不得把 `user_id` 泄漏给租户 |

### 5.2 OIDC / 授权服务器

| 能力 | 上游来源 | 接入方式 | 本期要求 | 备注 |
|---|---|---|---|---|
| OIDC Provider | `@better-auth/oauth-provider` | 官方插件 | P0 已接 | issuer 固定 `https://auth.api.band` |
| JWT / JWKS | `jwt()` | 官方插件 | P0 已接 | ID token 非对称签名 |
| Dynamic client registration | `oauthProvider` 配置 | 官方配置 + 平台开关 | P0 接线，默认关 | 平台后台审批后开启，不允许匿名开放 |
| Device authorization | `deviceAuthorization` | 官方插件 | P1 接入，默认关 | 需要独立审计与控制页面 |
| Bearer token | `bearer` | 官方插件 | P1 接入 | 与 OIDC access token 边界需写清 |
| OpenAPI | `openAPI` | 官方插件 | P1 接入 | 文档端点不得暴露敏感管理 API |
| MCP / resources | `@better-auth/mcp` + `oauthProvider.resources` | 官方插件/配置 | P2 接入，默认关 | 租户启用前需安全评审 |
| Back-channel logout | `oauthProvider` 原生 | 官方能力 + 自有 outbox | P0 已设计，待服务层 | 必须保留回执与重试 |

### 5.3 管理、组织与联邦

| 能力 | 上游来源 | 接入方式 | 本期要求 | 备注 |
|---|---|---|---|---|
| Admin API | `admin()` | 官方 API + 自有后台 UI + allowlist | **P0 接入** | 危险端点按 FR-B63 封禁/审计；不照搬 demo 的危险按钮 |
| Organization | `organization()` | 官方插件 + 自有 UI | P1 接入 | 不得替代 `cidTenant`；需写清与租户 membership 的映射边界 |
| SAML SSO | `@better-auth/sso` | 官方插件 | P2 接入，默认关 | 撤销“不借鉴 SAML”旧口径 |
| OIDC provider federation | `@better-auth/sso` / oauthProvider 配置 | 官方插件 | P2 接入，默认关 | 与平台自身 OIDC 出口区分 |
| SCIM | `@better-auth/scim` | 官方插件 | P2 接入，默认关 | 需租户级授权与审计 |
| Stripe billing | `@better-auth/stripe` | 官方插件 | P2 接入，默认关 | 撤销“计费 Won't”旧口径；不改变平台身份边界 |
| Electron | `@better-auth/electron` | 官方插件 | P2 接入，默认关 | 自定义 scheme 走 trustedOrigins |
| Dash / Sentinel | `@better-auth/infra` | 官方插件 | P2 评估后接入 | 仅内部运维使用，不进入租户面 |

### 5.4 平台自有能力（官方没有，必须自研）

| 能力 | 落点 | 说明 |
|---|---|---|
| 租户/站点注册与一键接入 | `packages/zeph-auth-plugin` + `apps/admin` | `cidTenant`、`cidTenantSite`、client 三字段直写 |
| 全局用户池 + membership | `packages/zeph-auth-plugin` | 官方 `organization` 不能替代 |
| 登录方式策略三层开关 | `packages/zeph-auth-plugin` hooks | FR-B50/B58 |
| 盲匹配、认领、冲突消解 | 自有 endpoints + 自有 UI | 防止同邮箱错误合并 |
| 合成邮箱规则 | token/UserInfo 钩子 | 合成邮箱不进 token、不找回、不关联 |
| 多标识符墓碑与冷静期 | `cidDeletedIdentityTombstone` + 删除 hook | email/phone/unionid 分别 HMAC，365 天 |
| 事件投递与回执 | `packages/events` | outbox、重试、租户回执 |
| 邮件模板与发信服务 | 平台服务 | 验证/重置/OTP/邀请/安全通知 |
| SSRF 出站守卫 | `lib/url-guard.mjs` | https-only、DNS 解析校验、IPv6 私网拒绝 |
| SDK | `@zeph/sdk-nextjs`、`@zeph/sdk-workers` | state/nonce/PKCE cookie 绑定、JWKS 冷却、back-channel 验签 |

### 5.5 TLPU 存量身份能力迁移

| 旧能力 | 平台承接方式 | 约束 |
|---|---|---|
| 匿名申请邮箱留存 | 租户业务仍存 `applications`；平台提供可认领身份接口 | 不在平台重建申请业务 |
| 录取时 `enrollStudent()` 创号 | 租户调用平台 admin API/迁移服务创建用户 | 学号/用户名作为登录标识符，不作为身份主键 |
| 临时密码 + `must_change_password` | 平台策略标记 + 首次登录强制改密 | 密码哈希由 Better Auth 官方 credential 存储 |
| 自制 token / 会话 | 迁移到 OIDC + 平台会话 | 旧 token 只做过渡验证，不长期并存 |
| 封禁/解封 | 平台用户状态 + 事件扩散 | 租户收到事件后同步本地授权 |

---

## 六、功能需求变更

### 6.1 新增 FR-B56：社交登录必做

- **优先级**：Must / P0。
- **范围**：官方 9 provider + Google One Tap + OAuth Proxy + 自有微信 provider。
- **GWT**：
  - Given 平台已配置某 provider 密钥且租户已开放，When 用户点击该 provider 登录，Then 完成官方 OAuth/OIDC 回调并进入本平台会话。
  - Given 平台未配置密钥或租户未开放，When 直接调用该 provider 登录端点，Then 403 且无按钮、无回调放行。
  - Given 同邮箱已存在不同 provider 账号，When 发生登录，Then **禁止隐式合并**，进入盲匹配/认领流程。
  - Given 微信回调缺 `unionid`，When 默认模式登录，Then 拒绝登录并告警；降级模式必须 Super Admin 显式开启。
- **验收**：每个 provider 有证书/密钥配置说明、回调域名说明、端到端测试、错误映射、审计事件；TLPU 登录页至少开放 Google 与 GitHub 的租户开关证据。

### 6.2 新增 FR-B57：邮件验证、找回密码与 OTP 闭环

- **优先级**：Must / P0。
- **GWT**：
  - Given 用户注册成功，Then 系统发出验证邮件；未验证前不得完成需验证的登录与授权。
  - Given 用户忘记密码，Then 可通过邮件重置链接在有效期内设置新密码；链接一次性、绑定请求指纹、可撤销。
  - Given 2FA/Email OTP/邀请流程触发，Then 对应模板发送成功；发送失败时 fail closed 并记录审计。
  - Given 处于开发环境，Then 可使用 outbox sink 验证内容，但生产必须配置真实发信服务。
- **验收**：`sendVerificationEmail`、`sendResetPassword`、2FA `sendOTP`、邀请邮件钩子全部接线；模板纳入自有 UI/邮件规范；发信失败不可静默跳过。

### 6.3 新增 FR-B58：原项目功能全量接入

- **优先级**：Must / P0（代码级全量接入）；生产启用按 §七。
- **GWT**：
  - Given 上游 demo 有一项能力，When 检查 feature registry，Then 必须存在一条记录：已接入 / 上游 1.7.29 不可用并进入升级队列 / 明确不适用且有批准理由。
  - Given 某能力已接入，Then 具备官方依赖、配置项、必要 schema、feature flag、测试用例、文档与审计事件。
  - Given 某能力生产未启用，Then 平台级开关为 off 或 config-required，租户后台不得单独绕过。
- **验收**：§五全量清单逐项打勾；CI 检查 feature registry 与依赖清单一致；不存在“只有表、没有 hook/endpoint”的假接入。

### 6.4 新增 FR-B59：无损升级契约

- **优先级**：Must / P0。
- **GWT**：
  - Given 升级 Better Auth 小版本，When 跑升级流水线，Then typecheck、schema diff、DDL 外键一致性、行为回归、备份恢复演练全部通过。
  - Given 上游表结构发生变化，Then 平台自有 `cid*` 表不受破坏；官方表只由官方迁移生成器产出。
  - Given 升级导致官方能力覆盖自有实现，Then 产生一条“下线自有实现”任务，禁止两套实现长期并存。
- **验收**：仓库无 Better Auth 核心 fork/patch；`UPGRADING.md` 更新到 v2.4 流程；每次升级有可追溯检查报告。

### 6.5 新增 FR-B60：官方插件全量注册

- **优先级**：Must（接线）/ P0~P2（启用）。
- **范围**：`twoFactor`、`passkey`、`admin`、`organization`、`oneTap`、`lastLoginMethod`、`deviceAuthorization`、`bearer`、`openAPI`、`customSession`、`oAuthProxy`、`nextCookies`、`jwt`、`oauthProvider`、`multiSession`。
- **约束**：`admin` 只接 API，不照搬 demo UI；`organization` 不得替代 `cidTenant`；所有插件必须进入 feature registry。

### 6.6 新增 FR-B61：微信 provider 与严格拒登

- **优先级**：Must（代码接入）/ TLPU 默认关。
- **GWT**：默认模式必须取得非空 `unionid`；缺失则拒绝登录并告警；降级模式需 Super Admin 显式开启并记录风险接受；回调域名必须与开放平台配置一致。

### 6.7 新增 FR-B62：账号关联、合成邮箱与解绑防锁死

- **优先级**：Must / P0。
- **GWT**：社交账号与邮箱账号不得因同邮箱隐式合并；合成邮箱使用保留域 `@no-reply.zeph-auth.internal`，不进入 token/UserInfo，不可找回密码；用户不得解绑最后一个可用登录方式。

### 6.8 新增 FR-B63：危险端点 allowlist

- **优先级**：Must / P0。
- **GWT**：`impersonate`、`removeUser`、JWT/token 类敏感端点默认禁用；确需启用只能由 Super Admin 在平台级开启并记审计；租户管理员永远不可调用；删除用户必须走冷静期与墓碑流程，不得直接硬删。

---

## 七、阶段与启用策略

### 7.1 阶段定义

| 阶段 | 含义 | 本版要求 |
|---|---|---|
| P0 | 上线/闭环必需 | 社交登录、邮件验证/重置、2FA、passkey、账号关联、危险端点 allowlist、全量接入工程基线、无损升级门禁 |
| P1 | 代码必须接入，生产按租户启用 | One Tap、OAuth Proxy、organization、deviceAuthorization、lastLoginMethod、bearer、openAPI、customSession、emailOTP/magicLink、SMS 适配 |
| P2 | 代码必须接入或明确进入升级队列，默认关 | SAML SSO、SCIM、Stripe、Electron、MCP、Dash/Sentinel；启用需单独安全/合规评审 |

### 7.2 TLPU 初始配置建议

| 能力 | TLPU 默认 |
|---|---|
| 邮箱密码 | on |
| Google / GitHub | on（P0 验收必须证明可开） |
| 其他官方 provider | off |
| 微信扫码 | off（SP-13 未决） |
| Passkey | on（如租户后台开启） |
| 2FA | 管理员强制，普通用户可开 |
| 手机号 OTP | off（资质未决） |
| Stripe / SAML / SCIM / Electron / MCP | off |

---

## 八、验收标准

### 8.1 社交登录验收

- 平台配置 Google、GitHub 后，租户后台可独立开关并显示密钥状态。
- 登录页按钮按平台 ∧ 租户 ∧ 用户资格显示；直接调用禁用 provider 的端点返回 403。
- 回调、错误映射、账号冲突/认领、审计事件均有自动化或手工验收记录。
- 微信严格拒登有单元测试与端到端测试，默认 TLPU 无入口。

### 8.2 邮件闭环验收

- 注册、验证、重置、2FA OTP、邀请五类邮件均有模板与发送日志。
- 未验证邮箱不能完成需验证授权；重置链接一次性且过期失效。
- 发信失败 fail closed，租户和用户 receive 明确错误。

### 8.3 全量接入验收

- §五表格没有“未评估”项；每项都有 FR/TC 编号。
- CI 检查 `packages/auth/package.json` 依赖、feature registry、schema diff 三者一致。
- 不存在只有 `cid*` 表、没有 endpoint/hook 的“假接入”。

### 8.4 无损升级验收

- Better Auth 核心零 fork；`git diff` 对上游核心为空。
- 升级演练：锁定版本 → 升级 → typecheck → migration diff → guardrails → 回归 → 备份恢复 → 回滚演练，全部通过。
- 自有 `cid*` 表与官方表外键、索引、迁移来源清晰可追溯。

---

## 九、对旧版口径的作废与改写

| 旧口径 | 出处 | 本版处理 |
|---|---|---|
| 阶段 1 生产不开放任意社交登录 | v2.3.1c §4.3 | **作废**。改为 P0 必做，按三层开关启用 |
| 微信阶段 2、TLPU 本期不开 | v2.3.1c §4.2 / §15.8 | **改写**。TLPU 默认关闭仍保留，但平台必须 P0 代码接入 |
| Passkey 阶段 4 | v2.3.1c §4.3 / §13.1 | **作废**。改为 P0 接入 |
| 用户名/手机号阶段 2 | v2.3.1c §7.6 | **改写**。P0 代码接入，生产启用受资质与策略控制 |
| 不借鉴 SAML/LDAP/SCIM | v2.3.1c §15.9 | **作废**。SAML/SCIM 纳入 P2 接入 |
| 计费 Won't | v2.3.1c §4.3 | **作废**。Stripe 纳入 P2 接入，默认关 |
| 动态客户端注册阶段 5 | v2.3.1c §4.3 / §13.1 | **改写**。P0 接线，默认关，后台审批 |
| admin 插件禁用/自建 | v2.3.1c §5.2 | **改写**。官方 API 接入，自有 UI，危险端点 allowlist |
| organization 不是多租户 IdP | v2.3.1c §5.2 | **保留并加强**。可接官方成员/邀请，但不得替代 `cidTenant` |

---

## 十、风险与遗留问题

| 风险 | 严重度 | 处理 |
|---|---|---|
| 上游 demo 基于比 1.7.29 更新的源码 | 高 | 按 1.7.29 逐项核对，不可用的进升级队列；不得 fork |
| 全量接入导致配置面膨胀 | 高 | feature registry + 三层开关 + 默认关；禁止租户绕过平台级开关 |
| 社交登录与全局用户池冲突合并 | 高 | 禁止隐式合并；盲匹配/认领；冲突消解审计 |
| 微信 `unionid` 缺失导致 ID 漂移 | 高 | 默认严格拒登；降级模式需显式审批 |
| 邮件服务不可达 | 高 | fail closed；outbox 重试；生产模板与发送日志 |
| 官方 admin 危险端点 | 高 | allowlist；Super Admin 专属；审计 |
| 官方 organization 与 cidTenant 双真相源 | 中 | 明确映射：organization 仅成员/邀请体验，租户真相仍在 cid* |
| 短信/微信资质 | 中 | 代码先接，生产开关受合规前置约束 |

---

## 十一、下一步交付物

1. `docs/PLAN-生产可用与租户一键部署-v1.5.md`：按本版重排阶段与工期。
2. `tests/FR-TEST-MATRIX.md`：新增 TC-FR-B56 ~ TC-FR-B63，改写旧测试口径。
3. `docs/adr/ADR-002-upstream-lossless-upgrade.md`：记录不 fork、feature registry、升级门禁的架构决策。
4. 代码实施顺序：feature registry → 邮件闭环 → 社交登录 → 2FA/passkey → 官方插件全量注册 → 治理 hooks → 升级演练。

> 本版只定义“要什么”和“怎么保证不把原项目改坏”。具体施工计划与代码变更需在上述交付物完成后推进。

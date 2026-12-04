# ADR-005：官方能力释放、`@band-auth/*` 分层 SDK、MIT UI 移植与 M2M/Widget 治理架构

- 状态：Accepted（2026-12-04）
- 决策者：项目负责人
- 关联：[ADR-002](./ADR-002-lossless-upgrade-capability-integration.md)、[ADR-004](./ADR-004-user-pools.md)、[THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)

---

## 上下文

完成 [ADR-004](./ADR-004-user-pools.md) 确立的「租户 → 用户池 → 应用」三层隔离后，平台需要将 Better Auth 1.7.29 及其官方插件的能力全面释放给多租户接入方，同时解决以下工程与商业化约束：

1. **避免自研重造与 Fork 陷阱**：账户中心、多租户组织/团队/邀请/动态角色、API Key、Device Authorization 与管理台表格若全部从零手写，维护成本高且交互状态机容易遗漏；而直接复制闭源或未注明协议的代码存在开源合规风险；
2. **前后端边界与拆仓就绪**：前端门户（`apps/portal`）、管理台（`apps/admin`）以及公开 SDK（`sdks/*`）必须与平台服务端内核（`@idp/auth`、`@idp/governance`、`better-auth`）彻底解耦，确保未来可随时拆分前端与 SDK 仓库独立发布；
3. **B2B 客户嵌入后台需求**：客户希望把用户管理、组织权限、SSO/SCIM 与审计日志直接嵌入自有 SaaS 管理后台，但绝不能将高权限平台管理员会话或 `client_secret` 暴露到浏览器，更不能允许跨池越权或使用 `impersonate`（冒充）能力；
4. **租户自主短信通道与可靠事件通知**：平台不强制代收发短信，需提供池级自定义短信网关和符合行业标准的 Webhook 投递。

---

## 决策

### 1. Better Auth 无 Fork 官方插件释放与池能力矩阵（`POOL_TOGGLEABLE_CAPABILITIES`）

- 严格遵守 ADR-002 零 Fork 底线，在 `packages/auth/src/index.ts` 统一挂载并由 `packages/auth/src/pool-capabilities.ts` 按池裁剪：
  - 14 项池级可切换能力（`emailPassword`、`username`、`phoneNumber`、`emailOtp`、`magicLink`、`passkey`、`wechatQr`、`socialProviders`、`anonymous`、`oneTap`、`lastLoginMethod`、`organization`、`apiKey`、`deviceAuthorization`）；
  - 通过平台上限策略约束（`poolCapabilities <= platformLimit`）与短信网关前置验证门控，防止超配或开启未配置通道的能力。
- 全部新增插件表（Organization / Team / Invitation / Dynamic Access Control / API Key / Device Code / Rate Limit 等）统一在 `packages/auth/src/pool-scope.ts` `MODEL_SCOPE` 中登记，并受 `scripts/check-architecture.mjs` 100% 覆盖校验保护。

### 2. `@band-auth/*` 分层开源 SDK 体系与依赖方向铁律

将面向租户与开源生态的 SDK 统一收拢到 `sdks/` 目录与 `@band-auth/*` 命名空间，全量 ESM + TypeScript + `sideEffects` 声明，并受 `scripts/check-sdk.mjs` gzip 体积门禁强控：

| 层级 | 包名 | 核心定位与体积预算 |
|---|---|---|
| 底层客户端 | `@band-auth/oidc-client` | 零依赖标准 OIDC + PKCE + EdDSA/RS256/ES256 验签与 Back-Channel Logout |
| 浏览器无头 SDK | `@band-auth/js` | Experience / Account / Organization / Device / API Key / 三态传输（`<= 15 KB`） |
| React UI 套件 | `@band-auth/react`<br>`@band-auth/react/admin` | C 端完整组件与 B 端管理组件套件，`.band-auth` 样式隔离（`<= 70 KB` / `<= 90 KB`，CSS `<= 25 KB`） |
| 服务端与适配器 | `@band-auth/server`<br>`@band-auth/{astro,hono,pages,next}` | Web 标准 OIDC 5 路由、D1/内存会话存储、M2M、Widget Token、Webhook/短信验签及框架薄适配（server `<= 15 KB`，适配器各 `<= 3 KB`） |

**依赖方向铁律**：`packages/*` 平台内核与共享契约**严禁反向依赖或导入 `@band-auth/*`**；`apps/portal` 与 `apps/admin` 及 `sdks/*` **严禁依赖任何服务端包**（`scripts/check-architecture.mjs` 与 `scripts/export-frontend-workspace.mjs --dry-run` 双重校验）。

### 3. MIT 协议 `better-auth-ui` 组件移植合规机制

- `@band-auth/react` 与 `@band-auth/react/admin` 参考并移植自 MIT 许可的 `better-auth-ui`（见 [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md)）；
- 在移植过程中统一替换底层调用为 `@band-auth/js` 与 `BandAuthAdminClient`，内置中文优先多语言（`zh-CN` / `en-US`）与 `.band-auth` + `ba:` 前缀 CSS 隔离；
- 架构门禁强制检验每个声明移植的文件头部均保留原始仓库 URL 与 MIT License 声明，且根目录存在完整版权文件。

### 4. 三态传输层与 15 分钟 Widget JWT 隔离边界

定义统一 `BandAuthTransport` 三态模型：
1. `session`：C 端浏览器 Cookie 会话模式；
2. `console`：平台 `/admin/` 控制台模式（支持 2FA Step-Up 与受控冒充）；
3. `widget`：客户端 B 端嵌入式管理微件模式：
   - 接入方 BFF 校验业务管理员身份后，使用 M2M 凭据向 `POST /platform/widgets/token` 申请 **15 分钟短期 Widget JWT**（由当前池 JWKS 私钥签名，`typ = "band-auth-widget+jwt"`、`aud = "band-auth:widgets"`）；
   - 所有微件请求打往独立的 `/platform/widgets/api/*` 隔离端点，服务端硬性校验 `poolId`、`siteId`、`exp` 与 `scopes`，**彻底禁用跨池操作与 `impersonate`**；
   - 令牌过期严格返回 `401 widget_token_expired`，触发前端 SDK 自动调用 `getToken()` 续期重试 1 次。

### 5. Standard Webhooks 统一出站引擎与池自定义短信网关

- 将出站 HMAC-SHA256 签名（`webhook-id` / `webhook-timestamp` / `webhook-signature`）、密钥加密存储、双密钥轮换与 SSRF 防护统一收敛到 `packages/governance/src/domains/standard-webhook.ts`；
- 租户 Webhook 订阅与用户池自定义短信网关（`sms-gateway.ts`）共同复用该引擎，并与 `@band-auth/server` 的 `verifyWebhook()` / `verifySmsGatewayRequest()` 保持 100% 协议一致。

---

## 后果

- **正面**：`apps/portal` 与 `apps/admin` 成为 `@band-auth/react` 与 `@band-auth/react/admin` 的第一方“活体样板”，大幅消除 UI 重复代码；前端与 SDK 层彻底具备独立拆仓与开源发版条件；客户站点可通过 15 分钟短期 Widget JWT 安全嵌入用户与组织治理能力。
- **约束**：新增或改动任何公共组件与 API 契约需同步维护 `@band-auth/*` 体积预算与向后兼容导出；所有 M2M 与 Widget 写操作均强制写审计并锁定单池边界。

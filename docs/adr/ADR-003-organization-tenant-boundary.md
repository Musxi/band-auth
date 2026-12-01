# ADR-003：Better Auth `organization` 与平台多租户 `cidTenant` 正交隔离边界

- **状态**：已采纳（2026-12-01）
- **关联能力**：`org.organization`、`governance`、`cidTenant`、`cidTenantSite`、`cidTenantAdmin`
- **关联需求**：FR-B23 / FR-B30 / FR-B51 / FR-B58 / FR-C10

## 1. 背景

平台需引入 Better Auth 官方 `organization()` 插件，满足终端客户内部团队协作、成员邀请、角色分配（`owner` / `admin` / `member`）与多团队切换诉求；同时平台自身存在治理级多租户体系 `cidTenant` / `cidTenantSite`（承载 OIDC 站点、pairwise `subScope`、登录策略上限、加密密钥轮换、SCIM/SSO 授权、计费与合规阻断）。

若将 `organization` 与 `cidTenant` 混为同一概念，极易引发越权与协议语义混乱：
1. 终端用户自己创建或成为某 `organization` 的 `owner` 后，可能误认为其拥有管理平台 OIDC 站点、改写租户策略或轮换密钥的权限；
2. 跨多个 SaaS 租户共用的全局终端账号（FR-B51），其业务团队归属（`organization`）与应用托管多租户边界（`cidTenant`）生命周期并不完全重合。

## 2. 架构决策

明确采用 **双层正交模型**，业务协作组织与平台治理租户严格分离、互不隐式提权：

1. **职责划界**
   - **`cidTenant`（平台多租户 / 发行方边界）**：
     - 归属 `@idp/governance` 管理，表为 `cidTenant`、`cidTenantSite`、`cidTenantPolicy`、`cidTenantAdmin`、`cidTenantMembership`、`cidSsoTenantBinding`、`cidScimTenantToken`；
     - 仅平台管理员（`super_admin` / `operator` / `auditor`）与显式授权的 `tenant_admin` / `site_admin` 可通过 `/platform/*` API（配合 2FA + step-up + Origin 校验）操作。
   - **`organization`（终端业务协作组织）**：
     - 归属 Better Auth 官方 `organization()` 插件，表为官方 `organization`、`member`、`invitation` 及 `session.activeOrganizationId`；
     - 面向已认证终端用户提供 `/organization/*` 自助工作空间协作能力。

2. **强制权限隔离不变量（Invariants）**
   - 终端用户在任意 `organization` 中的角色（包含 `owner` / `admin`）**永不映射、永不授予**任何 `/platform/*` 平台或租户管理权限；
   - 访问 `/platform/*` 仅校验 `user.role`、`cidTenantAdmin` 与 `cidClientAdminGrant`（`resolveActorAccess`），完全忽略 `member` 表的组织角色；
   - 终端用户创建 `organization`（`POST /organization/create`）永远不会自动生成或变更任何 `cidTenant`、`cidTenantSite`、`oauthClient` 或三层登录策略；
   - 企业级 SSO 接入若选配组织映射（`cidSsoTenantBinding.organizationId`），仍必须先通过 `cidSsoTenantBinding.tenantId` 验证当前请求租户与站点是否获准使用该 SSO Provider，不允许仅凭 `organizationId` 跨租户登录；
   - 全局 `cidTenantMembership` 状态为 `suspended`（租户阻断）或 `user.banned=true`（全局封禁）的用户，其受阻断站点的 OAuth 授权与会话均保持失效，不因所属 `organization` 状态而豁免。

## 3. 后果与验证

- **正面收益**：
  - 保持官方 `organization()` 插件零魔改（100% 跟随 Better Auth 上游升级）；
  - 从设计上杜绝「终端用户建个团队即可访问管理面」的高危水平/垂直越权漏洞。
- **自动化验证**：
  - `apps/idp/test/p5-enterprise-extensions.test.ts` 中覆盖校验：`organization` 的 `owner` 调用 `/platform/tenants`、`/platform/sites`、`/platform/policy` 等管理接口全部返回 `403 forbidden`。

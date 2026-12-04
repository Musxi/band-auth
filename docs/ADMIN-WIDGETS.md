# B 端嵌入式管理微件指南（`@band-auth/react/admin` & Widget Token）

Band Auth 提供独立子包入口 `@band-auth/react/admin`，使接入方应用既可在平台控制台运行，也可以 **Widget 模式**直接将用户治理、组织角色、SSO/SCIM 配置与审计日志等管理能力嵌入自己的业务后台中。

---

## 1. 双传输层架构：`console` vs `widget`

管理端组件通过 `BandAuthAdminClient` 与服务端通信，支持两种严格隔离的传输模式：

| 传输模式 | `transport.kind` | 访问路径前缀 | 认证凭据 | 允许能力边界 |
|---|---|---|---|---|
| **平台控制台模式** | `"console"` | `/platform/*` + `/admin/*` | 管理员登录态 Cookie + 2FA + Step-Up | 全量平台与租户治理，含受控冒充（`impersonate`） |
| **嵌入式微件模式** | `"widget"` | `/platform/widgets/api/*` | 15 分钟短期 Widget JWT (`Authorization: Bearer ...`) | **严格锁定在签发应用的 `poolId` / `siteId` 与授予的 `scopes` 内**，彻底禁用 `impersonate` 与跨池读写 |

### 安全边界铁律

1. **后端按 `poolId` 与 `scopes` 硬性校验**：即使前端传入别的 `poolId` 或尝试隐藏禁用字段，服务端也会返回 `403 pool_mismatch` 或 `403 forbidden`；
2. **禁止在 Widget 模式下开放冒充**：`BandAuthAdminClient.canImpersonate` 在 `widget` 模式下恒为 `false`，且服务端 `/platform/widgets/api/*` 不暴露冒充接口；
3. **401 自动续期重试**：当 15 分钟 Widget JWT 过期时，服务端返回 `401 widget_token_expired`，客户端 SDK 会自动重新调用 `transport.getToken()` 获取新令牌并重放请求 1 次。

---

## 2. 服务端 BFF 签发 15 分钟 Widget Token

接入方绝不能把 `client_secret` 放进前端代码。请先在平台控制台为应用勾选中对应的 `widgets:*` 权限，再由接入方自己的服务端（BFF）验证当前业务管理员身份后，调用 `@band-auth/server` 的 `issueWidgetToken()`：

```ts
import { issueWidgetToken } from "@band-auth/server";

// 接入方 BFF 接口：POST /api/band-auth/widget-token
export async function handleIssueWidgetToken(adminSub: string) {
  // 1. 先校验当前请求确实来自你业务系统内有权限的管理员
  // 2. 向 Band Auth 申请仅限本应用与本用户池的 15 分钟短期 JWT
  return issueWidgetToken(
    {
      baseUrl: process.env.OIDC_ISSUER!,
      clientId: process.env.OIDC_CLIENT_ID!,
      clientSecret: process.env.OIDC_CLIENT_SECRET!,
    },
    {
      actorSub: adminSub,
      scopes: [
        "widgets:users:read",
        "widgets:users:manage",
        "widgets:claims:write",
      ],
    },
  );
}
```

### 可选 `WidgetScope` 列表

| Scope | 映射到管理操作 |
|---|---|
| `widgets:users:read` | 查看用户列表、详情、活跃会话、组织成员 |
| `widgets:users:manage` | 创建、封禁、解封用户与强制踢下线（注：修改用户资料、重设密码、删除用户为平台控制台专属操作，统一走 `/platform/users/*`，Widget 模式不开放） |
| `widgets:claims:write` | 定义与读写站点级用户扩展 Claims |
| `widgets:orgs:manage` | 管理用户池下的组织、团队、邀请与动态角色权限 |
| `widgets:sso:manage` | 查看与配置企业 SAML/OIDC SSO 及 SCIM 连接 |
| `widgets:audit:read` | 查询与导出本应用/池的审计日志 |

---

## 3. 在业务前端挂载管理组件

```tsx
import "@band-auth/react/styles.css";
import { BandAuthProvider } from "@band-auth/react";
import {
  BandAuthAdminConsole,
  UsersManagement,
  OrganizationsManagement,
  AuditLogViewer,
} from "@band-auth/react/admin";

async function fetchWidgetToken(): Promise<string> {
  const res = await fetch("/api/band-auth/widget-token", {
    method: "POST",
    credentials: "include",
  });
  const data = (await res.json()) as { token: string };
  return data.token;
}

export function EmbeddedAdminPanel() {
  return (
    <BandAuthProvider
      transport={{
        kind: "widget",
        baseUrl: "https://auth.example.com",
        getToken: fetchWidgetToken,
      }}
      autoLoad={false}
    >
      {/* 方式 A：直接渲染一体化管理工作台（支持按需隐藏部分标签） */}
      <BandAuthAdminConsole defaultTab="users" />

      {/* 方式 B：按业务页面拆开嵌入单模块组件 */}
      {/* <UsersManagement allowImpersonate={false} /> */}
      {/* <OrganizationsManagement /> */}
      {/* <AuditLogViewer /> */}
    </BandAuthProvider>
  );
}
```

---

## 4. 全量导出组件清单

`@band-auth/react/admin` 导出的主要可独立组合组件包括：

- `<BandAuthAdminConsole />`：一体化多标签管理容器（用户 / 组织 / 团队 / 邀请 / 角色权限 / API Key / SSO & SCIM / 会话 / 审计 / Webhooks）
- `<UsersManagement />` + `<UserDetailSheet />` + `<CreateUserDialog />` + `<InviteUserDialog />`
- `<OrganizationsManagement />` + `<TeamsManagement />` + `<InvitationsManagement />` + `<RolesPermissions />`
- `<ApiKeysManagement />`
- `<SsoScimPortal />`（含 OIDC/SAML 提供商与 SCIM 连接管理；SSO 域名验证本期暂不开放）
- `<SessionsManagement />`
- `<AuditLogViewer />`（支持游标分页与 CSV / JSON 脱敏导出）
- `<WebhooksManagement />`

> 同页同时嵌入 C 端 `<AccountView />`（`session`）与 B 端 `<UsersManagement />`（`widget`）的完整示例见 [`examples/react-embedded/`](../examples/react-embedded/README.md)。

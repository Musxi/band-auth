# Band Auth 平台化完善实施计划（对接租户前）

> 版本：v1.6（2026-11-30）｜状态：**已确认执行**
> 目标：在 **Cloudflare（Workers + D1 + Static Assets + Cron）** 上，把**登录**与**管理**做到可生产；**Better Auth 1.7.29 的全部官方能力都以代码级接入**；**上游升级通道不受影响**。完成后进入下一阶段：对接租户（SDK + TLPU 联调）。

---

## 一、目标与范围

### 本计划做什么（平台化）

| 范围 | 内容 |
|---|---|
| 登录 | 用户端完整页面集：登录、注册、找回/重置密码、邮箱验证、2FA、Passkey、社交/微信、授权同意、选号、自助中心 |
| 管理 | `auth.api.band/admin/*` 后台：总览、租户与站点、用户、会话与事件回执、平台策略与通道、审计、管理员与角色 |
| 平台治理 | `/platform/*` 治理 API、三层登录策略服务端强制、盲匹配、墓碑与冷静期、事件 outbox（Cron 投递）、审计 |
| 原项目能力 | Better Auth 1.7.29 全部官方插件与官方扩展包，逐项登记 Feature Registry，代码接入 + 测试 + 开关 |
| 升级通道 | 零 fork、精确版本锁定、官方生成器产出 schema、升级演练脚本 |
| 生产就绪 | OIDC Conformance、安全回归、备份恢复/回滚演练、Cloudflare 部署配置 |

### 本计划不做什么（下一阶段：对接租户）

- `@idp/sdk-workers` / `@idp/sdk-nextjs` 正式 SDK 发布（本计划只做测试用的**参考 RP**，用来验证协议）
- TLPU 业务侧改造与联调（FR-L01~L10、B37b）
- 存量账号迁移

---

## 二、已确认的架构决策

1. **后台部署方式：同一个 IdP Worker 托管 `/admin/*`（域名随时可配置）**
   后台与登录页同源（`auth.api.band`），直接复用平台会话 Cookie，无需额外 CORS 与第三方 Cookie。`apps/admin` 构建 `base` 支持通过 `VITE_ADMIN_BASE` 配置（默认 `"/admin/"`），后台写接口强制管理员角色 + 2FA + `Origin` 校验 + 审计。
2. **原项目功能接入原则**
   按 Better Auth 1.7.29 实际可用的全部官方能力接入（代码接入 + schema + 测试 + 开关），生产默认是否开启按安全原则决定（危险或需外部资质的能力默认关闭）。
3. **不接入项登记**
   - `@better-auth/infra`（Dash/Sentinel）：npm 版本未与 1.7.29 对齐 → 登记为 `deferred`。
   - `siwe`（以太坊钱包登录）：与机构身份平台定位无关 → 登记为 `not-applicable`。
4. **外部资源策略**
   开发与自动化验收阶段全部使用容器内 Mock（邮件 sink、Mock OAuth Provider、SMS mock、Turnstile 测试密钥），外部生产密钥不阻塞平台化交付。

---

## 三、总体架构（Cloudflare）

1. **一个 Worker、两套前端**：构建时通过 `scripts/assemble-assets.mjs` 把 `apps/auth-ui/dist` 放到 `apps/idp/.assets/` 根目录、`apps/admin/dist` 放到 `apps/idp/.assets/admin/`，统一由 Worker + Static Assets 提供服务并下发防点击劫持等安全响应头。
2. **能力开关 = 代码接入 ≠ 默认暴露**：`buildAuthOptions(env, { capabilities })` 按平台开关注册插件。迁移 SQL（`packages/auth/scripts/generate-d1-sql.ts`）永远以**全开模式**（`ALL_CAPABILITIES_ENABLED`）生成，避免开启能力时临时改表。
3. **网关 Allowlist 与用户端 Client 禁用**：进入 `auth.handler(request)` 之前由 `evaluateEndpointGuard` 显式拒绝用户端 client 管理端点（FR-B55 / A-2）及未在 allowlist 中的内置危险端点（FR-B46）。
4. **零 fork 升级通道**：只通过 `BetterAuthPlugin` 公共契约扩展；所有 `better-auth` / `@better-auth/*` 精确锁定同版本；官方生成器产出 schema 并做逐字节 diff 门禁。

---

## 四、阶段路线（P1–P6）

| 阶段 | 核心内容 | 状态 |
|---|---|---|
| **P1** | Cloudflare 运行态与测试栈（`vitest` + `@cloudflare/vitest-pool-workers` + Playwright + 参考 RP）、能力开关框架、危险端点 allowlist 与用户端 client 禁用、合并 `/admin/*` 静态资源、`reference/shadcn-admin` 7 模块后台外壳、`scrypt` 基准 | 已完成 |
| **P2** | `/platform/*` 平台治理 API（租户/站点/三层策略/接入向导预演/RBAC/审计/盲匹配）、管理员安全中间件、后台 7 模块接入真实 API | 已完成 |
| **P3** | 账号生命周期（注册/跨租户复用/冷静期/多标识符墓碑）、合成邮箱隔离、`scheduled()` Cron Outbox 投递与回执、`/sign-up` 与 `/account` 自助中心、10 类双语事务邮件模板 | 已完成 |
| **P4** | 全量登录能力（9 社交 + One Tap + OAuth Proxy + 微信 unionid 严格拒登 + 用户名 + 手机 OTP + Email OTP/Magic Link + 2FA + Passkey + Turnstile + HIBP）与三层策略服务端强制 | 待实施 |
| **P5** | 管理（admin + 冒充受控）、组织（organization 与 cidTenant 边界 ADR-003）、联邦（SSO/SCIM）、扩展（api-key/stripe/electron/device/bearer/openAPI/oneTimeToken/customSession）、Feature Registry 全量门禁 | 待实施 |
| **P6** | OpenID Conformance Suite（4 计划）、威胁模型全量安全回归、升级演练脚本、D1 备份恢复与墓碑重放演练、Cloudflare 生产部署手册与冷启动/包体积实测 | 待实施 |

---

## 五、统一验证标准（容器内执行）

所有依赖安装、构建、迁移校验与测试均在 Docker 容器内执行，宿主机仓库只读挂载，不向远程磁盘写入 `node_modules`。

```bash
pnpm install --frozen-lockfile
pnpm -r typecheck
pnpm build && node scripts/assemble-assets.mjs
node scripts/check-idp-bundle.mjs
node scripts/check-guardrails.mjs
node scripts/check-migration.mjs
node scripts/check-fr-catalog.mjs && node scripts/generate-fr-matrix.mjs --check
node --test tests/regression/*.test.mjs tests/infra.test.mjs
pnpm --filter @idp/worker exec vitest run
pnpm exec playwright test
node scripts/smoke.mjs --offline
```

完整测试用例矩阵见 [tests/PLATFORM-TEST-CASES.md](../tests/PLATFORM-TEST-CASES.md)。

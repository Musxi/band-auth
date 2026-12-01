# Band Auth 平台化完善实施计划（对接租户前）

> 版本：v1.6（2026-11-30）｜状态：**已确认执行**
> 目标：在 **Cloudflare（Workers + D1 + Static Assets + Cron）** 上，把**登录**与**管理**做到可生产；**Better Auth 1.7.29 的全部官方能力都以代码级接入**；**上游升级通道不受影响**。完成后进入下一阶段：对接租户（SDK + TLPU 联调）。

---

## 一、目标与范围

### 本计划做什么（平台化）

| 范围 | 内容 |
|---|---|
| 登录 | 用户端完整页面集：登录、注册、找回/重置密码、邮箱验证、2FA、Passkey、社交/微信、授权同意、选号、自助中心 |
| 管理 | `auth.api.band/admin/*` 后台：总览、租户与站点、用户、会话与事件回执、平台策略与通道、审计、管理员与角色、系统升级与自动校验 |
| 平台治理 | `/platform/*` 治理 API、三层登录策略服务端强制、盲匹配、墓碑与冷静期、事件 outbox（Cron 投递）、审计 |
| 原项目能力 | Better Auth 1.7.29 全部官方插件与官方扩展包，逐项登记 Feature Registry，代码接入 + 测试 + 开关 |
| 升级通道 | 零 fork、精确版本锁定、官方生成器产出 schema、升级演练脚本、管理后台一键触发升级与自动校验流水线 |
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
| **P4** | 全量登录能力（9 社交 + One Tap + OAuth Proxy + 微信 unionid 严格拒登 + 用户名 + 手机 OTP + Email OTP/Magic Link + 2FA + Passkey + Turnstile + HIBP）与三层策略服务端强制 | 已完成 |
| **P5** | 管理（admin + 冒充受控）、组织（organization 与 cidTenant 边界 ADR-003）、联邦（SSO/SCIM）、扩展（api-key/stripe/electron/device/bearer/openAPI/oneTimeToken/customSession）、Feature Registry 全量门禁 | 已完成 |
| **P6** | OpenID Conformance Suite（4 计划）、威胁模型全量安全回归、升级演练脚本与**管理后台一键升级及自动校验**（`/platform/upgrades/*` + `upgrade-verify.yml` / `upgrade-release.yml` 双流水线 + 后台升级控制台 + 带外回滚）、D1 备份恢复与墓碑重放演练、Cloudflare 生产部署手册与包体积/哈希基准实测 | 已完成 |

---

## 五、管理后台一键升级与自动校验方案（纳入 P6）

由于运行态部署在 **Cloudflare Workers** 上（静态打包 bundle，无法在边缘运行 `pnpm install`、`vitest` 或 `Playwright`），且管理后台本身亦运行在被升级的 Worker 中，后台一键升级采用 **「管理后台控制面（只读与调度）→ `upgrade-verify.yml` 校验 PR 与增量迁移生成 → OIDC/主动拉取核验 → 双人审批触发 `upgrade-release.yml` 安全发布」** 的纵深防御闭环架构：

1. **版本检测、供应链护栏与包对齐检查（`GET /platform/upgrades/status`）**
   - 读取当前锁定版本与已接入官方 `@better-auth/*` 包列表，经 `lib/url-guard.mjs` 守卫查询 npm registry；
   - **供应链与版本安全护栏**：仅允许同大版本 minor/patch 升级且版本号必须严格高于当前锁定版本；校验 npm `provenance` 签名且目标包非 `deprecated`；默认实施 **3–7 天观察期冷却**（针对上游安全公告，允许 `super_admin` 显式勾选豁免并记入 `cidAuditLog`）；
   - **子包齐平校验**：逐一核对全部已接入的 `@better-auth/*` 子包是否已发布对齐的目标版本，缺包时直接标为不可升级；
   - **与 Renovate 统一**：复用已有的 Renovate 上游升级 PR（同一目标版本存在开放 PR 时直接关联展示，避免后台触发与 Renovate 产生双套冲突 PR）；
   - 从 D1 `cidUpgradeRun` 表返回最近升级任务状态、8 项校验明细、增量 DDL Schema Diff、超时状态与历史记录。

2. **安全触发、并发锁与超时自愈（`POST /platform/upgrades/trigger`）**
   - **权限与安全校验**：仅限 `super_admin` + 5 分钟 2FA step-up + `Origin`/`Sec-Fetch-Site` 同源校验 + 填写升级原因；
   - **参数、并发锁与 2 小时超时解锁**：目标版本号强制匹配严格 SemVer 白名单 `/^\d+\.\d+\.\d+$/` 且满足同大版本递增规则；D1 同一时刻只允许存在 1 个 `queued`/`running` 升级任务（并发触发返回 `409`）；若任务处于 `queued`/`running` 超过 **2 小时**，系统自动标记为 `timed_out` 并释放 D1 并发锁（同时配合 GitHub Actions `concurrency` 分组清理滞留运行）；
   - **最小权限隔离（禁止 Worker 直写代码）**：Cloudflare Worker 侧**不持有**可写入代码或合并 `main` 的高权限 PAT，优先使用单仓最小权限 GitHub App（或仅授 `actions:write` + 只读权限令牌）触发 `.github/workflows/upgrade-verify.yml` 的 `workflow_dispatch`，`main` 分支开启保护规则。

3. **自动化校验与增量迁移流水线（`.github/workflows/upgrade-verify.yml`）**
   - 自动检出并创建独立升级分支 `upgrade/better-auth-<version>`（或复用同版本 Renovate PR），将全部 `better-auth` 与 `@better-auth/*` 依赖升至目标版本并更新 `pnpm-lock.yaml`（**仅开 PR，严禁直接合并 `main`**）；
   - **自动生成增量迁移与非破坏性 DDL 门禁**：若发现官方模型表结构变化，流水线自动在 PR 内生成增量迁移草稿 `apps/idp/migrations/000N_upgrade_better_auth_<version>.sql`；门禁强制校验「历史迁移 + 新增增量迁移的最终结构 == 新版全能力基线」，且**禁止破坏性 DDL（`DROP TABLE` / `DROP COLUMN` / 破坏性 `ALTER`）**；
   - 自动执行 **8 项强制校验**（统一开启全能力配置）：
     1. 零 fork 与全 `@better-auth/*` 版本齐平门禁（`check-guardrails`）；
     2. 全 workspace 类型检查（`pnpm -r typecheck`）；
     3. 增量迁移自动生成、新全开基线一致与非破坏性 DDL 门禁（`check-migration`）；
     4. 前端构建与 Worker 打包体量检查（`pnpm build && assemble-assets && check-idp-bundle`）；
     5. 真实 workerd + D1 集成回归（`pnpm test:idp`）；
     6. 5 大上游核心耦合点专项回归测试；
     7. OIDC Conformance Suite（Basic 与 Config 自动化合规套件）；
     8. Playwright 真实浏览器端到端验收（`pnpm test:e2e`）。
   - **防伪造与防重放状态同步**：废弃纯共享密钥静态回调为主的设计，改为 **GitHub Actions OIDC JWT 验签**（严格校验 `repository`、`workflow_ref`、`run_id`、`head_sha` 防重放）并结合 **Worker 主动向 GitHub API 拉取 Check Runs / PR 状态 / 产物摘要核验**后写回 D1 `cidUpgradeRun`。

4. **后台「系统升级」控制台、双人审批与发布编排（`.github/workflows/upgrade-release.yml`）**
   - 管理台「系统升级」页面展示当前版本、候选版本（含观察期倒计时/安全公告豁免开关与 Renovate PR 关联状态）、一键触发（2FA step-up 弹窗）、8 项校验卡片与内联增量迁移 SQL Diff；
   - **Fail-Closed 闸门**：8 项校验中有任意一项未通过或包含破坏性 DDL 时，禁用批准按钮（服务端 `POST /platform/upgrades/:id/approve` 返回 `409` 拒绝）；
   - **Schema Diff 强制审阅**：存在非空增量迁移草稿时，必须勾选「已审阅增量迁移 SQL 与 Schema Diff」（提交 `acknowledgedSchemaDiff: true`）才允许批准；
   - **生产双人审批隔离**：批准合并与发布的 `super_admin` 必须满足 `approvedBy !== triggeredBy`（发起人与批准人不可为同一账号，需通过 2FA step-up），批准操作写入 `cidAuditLog` 并仅触发 `.github/workflows/upgrade-release.yml`（取消则经 `/cancel` 触发关闭 PR 并标记 `cancelled`）；
   - **严格先迁移后灰度发布（`upgrade-release.yml`）**：流水线使用临时提权令牌合并升级 PR，并严格按顺序执行：**记录 D1 Time Travel 书签 → 执行增量迁移 → staging 部署与在线冒烟 → 生产 Workers 灰度发布（10% → 100%）**，任一步骤失败即自动触发回滚；
   - **带外应急回滚路径**：鉴于后台运行于被升级的 Worker 自身，界面与部署手册明确标注**带外回滚标准操作（`<5 分钟`）**：使用控制台/CLI 带外命令 `wrangler rollback`（或 Cloudflare Dashboard 回退 Worker 部署版本）并结合记录的 D1 Time Travel 书签回退数据库状态，确保控制台异常时仍可秒级恢复业务。

---

## 六、统一验证标准（容器内执行）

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

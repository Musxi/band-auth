# 升级手册（Better Auth 跟随上游）

本仓库**不 fork Better Auth 核心**。差异只放在自有插件、平台服务、自有 UI 与防腐适配层
（PRD §5.8 / 架构决策 D-45）。因此升级的主线是：升依赖 → 看 schema diff → 跑类型与行为回归 → 灰度。

## 升级四件套

| 件 | 位置 | 作用 |
|---|---|---|
| Renovate | `renovate.json` | `better-auth-upstream` 分组，人工审阅，不自动合并 |
| CI | `.github/workflows/ci.yml` | `install/typecheck/build/migration-diff/smoke`；依赖变更时额外跑 `upgrade-regression` |
| 冒烟脚本 | `scripts/smoke.mjs` | 离线结构检查 + 在线 staging 健康检查/discovery |
| 本手册 | `UPGRADING.md` | 人工步骤与判定标准 |

## 标准升级步骤

1. **读上游 release notes**，确认 `better-auth` / `@better-auth/core` / `@better-auth/oauth-provider`
   三个包版本一致（当前 `1.7.29`）。
2. Renovate 提 `better-auth-upstream` PR（或手工 `pnpm --filter @zeph/auth add ...`）。
3. 本地执行：
   ```bash
   pnpm install --frozen-lockfile
   pnpm typecheck
   pnpm build
   node scripts/check-migration.mjs
   node scripts/smoke.mjs --offline
   ```
4. **`check-migration` 失败时不要直接覆盖迁移**：先看它打印的逐行 diff，判断是
   - 上游新增表/字段 → 审阅后更新 `apps/idp/migrations/0001_init.sql`，并写 ADR 说明影响；
   - 内部配置变更（插件 schema / `buildAuthOptions`）→ 确认符合预期再更新迁移；
   - 非预期漂移 → 停在 PR，回退依赖升级。
5. **插件契约回归**：`packages/zeph-auth-plugin` 对上游 `BetterAuthPlugin` 类型敏感；
   typecheck 失败优先检查 `schema` 字段声明与 `endpoints` 签名。
6. **行为回归**：按 PRD §13.3 跑 discovery / JWKS / authorize / token / UserInfo /
   introspection / back-channel；重跑开放重定向 Tab 绕过与 SSRF 出站校验用例。
7. **staging 灰度**：部署到 staging 后跑 `SMOKE_BASE_URL=https://<staging> node scripts/smoke.mjs`，
   soak 后再生产灰度（PRD §5.3 阶段 3 门槛：SSO 成功率 ≥99%）。

## 不可跨越的红线

- 不改 `node_modules` 内的上游源码；差异一律走自有插件或服务层。
- 不把 `user_id` 作为独立 claim 释放；`sub` 作用域由 `subScope` 决定（PRD FR-B54）。
- 不把 `AUTH_UI_ORIGIN` 用作生产登录页跳转目标（S1：同域托管，避免 cookie third-party 与死循环）。
- 不提交 `wrangler.deploy.jsonc`、`.dev.vars`、`.workbuddy/`（见 `.gitignore`）。

## 已知需人工确认的上游点

| 项 | 说明 |
|---|---|
| `selectAccount.page` | 1.7.29 未配置 `prompt=select_account` 会返回 `unsupported_prompt_select_account`；升级后复核是否仍成立 |
| client 管理端点 | `create-client`/`update-client` 均不含 `subject_type`/`enable_end_session`/`skip_consent`；端点名也不是 `admin-update-client`；三字段由平台单一服务函数直写 |
| 官方 API 路径 | 以实际安装版本的源码为准，PRD 中的路径仅作索引 |

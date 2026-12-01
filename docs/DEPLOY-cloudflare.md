# Cloudflare 生产部署与运维手册（Workers Paid + D1 + Static Assets）

> 适用版本：Band Auth v1.x（Better Auth 1.7.29 零 fork）  
> 目标域名：`https://auth.api.band`（登录页 `/` 与管理台 `/admin/*` 同域托管）  
> 配置模板：[apps/idp/wrangler.template.jsonc](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/apps/idp/wrangler.template.jsonc)

---

## 一、资源规格与容器实测基线

| 维度 | 配置要求 / 容器实测指标 | 限额预算 |
|---|---|---|
| **Worker 运行计划** | Cloudflare **Workers Paid**（`limits.cpu_ms = 30000`） | 最大 30,000 ms CPU / 请求 |
| **Bundle 打包体积** | `check-idp-bundle.mjs` 实测：`raw = 7234.7 KiB`, `gzip = 1263.1 KiB` | Workers Paid 上限 `10,240 KiB`（占 ~12.3%） |
| **密码哈希 (`scrypt`) 耗时** | 容器 `workerd` 实测：注册 `hash = 51.0 ms`、登录 `verify = 49.0 ms` | `< 5000 ms` 预算，充裕余量 |
| **D1 数据库与表规模** | 单库全开基线 `0001_init.sql`（58 张表，含 `cidUpgradeRun` 与 31 个外键约束） | 开启 D1 Time Travel（Paid 30 天回溯） |
| **Static Assets 路由** | `scripts/assemble-assets.mjs` 合并 `auth-ui`（`/`）与 `admin`（`/admin/`）到 `apps/idp/.assets/` | 全静态页面挂安全头 `X-Frame-Options: DENY` + `CSP frame-ancestors 'none'` |
| **Cron Triggers** | `* * * * *`（每分钟执行：Outbox 退避重投、`0/1m/5m/25m/dead_letter`、墓碑与审计到期清理） | Worker `scheduled()` 入口 |

> 注：冷启动与真边缘 TLS RTT 将在部署至 Staging/Production 后经由 `node scripts/smoke.mjs --url https://<domain>` 实测补录。

---

## 二、首次生产部署步骤

### 1. 创建 D1 数据库并生成正式 `wrangler.jsonc`

```bash
npx wrangler login
npx wrangler d1 create band-auth-db
```

基于 [apps/idp/wrangler.template.jsonc](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/apps/idp/wrangler.template.jsonc) 复制生成环境使用的 `apps/idp/wrangler.jsonc`（已被 `.gitignore` 忽略），填入真实的 `database_id` 与域名路由（勿将真实密钥写入仓库）。

### 2. 配置 Secrets（严禁写入 `wrangler.jsonc` 明文）

```bash
cd apps/idp
npx wrangler secret put BETTER_AUTH_SECRET        # 32+ 字节高熵密钥
npx wrangler secret put PAIRWISE_SECRET           # OIDC pairwise sub HMAC 密钥（切换会使全部站点 sub 改变）
npx wrangler secret put TOMBSTONE_SECRET          # 墓碑多标识符 HMAC 密钥
npx wrangler secret put RESEND_API_KEY            # Resend 事务邮件密钥（未配将 Fail-Closed 拒绝发信）
npx wrangler secret put UPGRADE_GITHUB_TOKEN      # （可选）最小权限令牌，仅用于后台触发 upgrade-verify/release 与读取 PR/CheckRuns
```

按需配置的能力密钥（仅在开启对应功能时添加）：
- Turnstile：`TURNSTILE_SITE_KEY`（`vars`）、`TURNSTILE_SECRET_KEY`（`secret`）
- 社交/微信登录：`OAUTH_<PROVIDER>_CLIENT_ID` / `OAUTH_<PROVIDER>_CLIENT_SECRET`、`WECHAT_APP_ID` / `WECHAT_APP_SECRET`
- 扩展：Stripe Webhook (`STRIPE_WEBHOOK_SECRET`)

### 3. 核对 `vars` 生产红线

- 确认 `ENVIRONMENT = "prod"`（生产严禁配置 `AUTH_UI_ORIGIN` / `ADMIN_UI_ORIGIN` / `UPGRADE_ALLOW_DEV_LOCALHOST` / `MAIL_API_URL`）。
- 配置 `APP_NAME`（应用显示名，如 `Band Auth`）、`BETTER_AUTH_URL = "https://auth.api.band"`、`MAIL_FROM`。
- 按最小暴露原则配置 `PLATFORM_CAPABILITIES` JSON（危险/企业能力按需打开，默认关闭）。

### 4. 应用 D1 迁移、构建并部署

```bash
pnpm install --frozen-lockfile
node scripts/check-migration.mjs
node scripts/check-guardrails.mjs
pnpm build && node scripts/assemble-assets.mjs
node scripts/check-idp-bundle.mjs

npx wrangler d1 migrations apply band-auth-db --remote --config apps/idp/wrangler.jsonc
npx wrangler deploy --config apps/idp/wrangler.jsonc
```

### 5. 首个平台管理员安全引导与在线冒烟

1. 在目标域名使用注册页或引导流程创建首个邮箱账号，通过管理员维护命令行（带外 D1 SQL）授予其 `role = 'super_admin'`；
2. 登录 `/admin/` 后系统将**强制要求先绑定 2FA（TOTP）**，完成后方可执行全部后台写操作；
3. 建议在后台创建至少 **两位** `super_admin`（满足 `upgrade-release` 生产发布双人审批隔离规则 `approvedBy !== triggeredBy`）；
4. 执行在线冒烟校验：
   ```bash
   node scripts/smoke.mjs --url https://auth.api.band
   ```

---

## 三、GitHub Actions 升级双流水线配置指南

要启用管理后台「系统升级」模块，请在 GitHub 仓库 Settings → **Secrets and variables** → **Actions** 中配置：

- **Repository Variables**:
  - `IDP_CONTROL_URL`: `https://auth.api.band`（用于 Actions 获取 OIDC JWT 的 `audience` 并回传状态）
  - `STAGING_IDP_URL`: Staging 验证域名
  - `CLOUDFLARE_D1_DB_NAME`: `band-auth-db`
- **Repository Secrets**:
  - `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`（建议限定仅 Deployment + D1 权限）
  - `UPGRADE_PR_MERGE_TOKEN`（如受分支保护限制需要用于自动 Squash Merge 已双人审批通过的 PR）
- **Environment Protection（`production`）**：在 GitHub Environment 中开启 Required reviewers / Deployment branches 保护仅允许 `main` 发布。

---

## 四、带外应急回滚手册（`<5 分钟`）

详见 [REPORT-Backup-Rollback-Drill.md](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/docs/REPORT-Backup-Rollback-Drill.md) 第二节：`wrangler rollback --yes` + D1 Time Travel `wrangler d1 time-travel restore`（不依赖被升级的 Worker 后台界面）。

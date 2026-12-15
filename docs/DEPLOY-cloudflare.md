# Cloudflare 部署与运维手册（Workers Free 优先验证 + Paid 平滑升级）

> 适用版本：Band Auth v1.x（Better Auth 1.7.29 零 fork）  
> 目标域名示例：`https://auth.example.com`（支持 `embedded` 同域托管门户 `/` 与管理台 `/admin/*`，或 `external` 独立子域无头模式）  
> 配置模板：[apps/idp/wrangler.template.jsonc](../apps/idp/wrangler.template.jsonc)
>
> **域名职责固定**：生产 `https://auth.api.band` 只作为认证服务入口，`/` 保持重定向 `/login`，保留 `/login`、`/admin/*`、`/api/*`、`/oauth2/*`、`/t/{tenant}[/{pool}]/*`、`/healthz`；Band Auth 产品介绍统一由 `https://api.band/auth/` 承担。OIDC issuer 固定为 `https://auth.api.band`，不得变更。**不要**为旧官网新增任何可能影响 `/api`、`/oauth2`、OIDC 回调、邮件链接或 CORS 的跳转规则；租户白标域与平台兜底路径保持不变。

---

## 一、免费档（Free）优先验证 vs 付费档（Paid）一键升级

本项目默认面向 **Cloudflare 免费档（Workers Free + D1 Free）** 开箱即用，并支持通过环境变量零迁移平滑切换回 Workers Paid 强安全档位：

| 维度 | 免费档默认配置（`$0/月`，适合先期验证） | Paid 档切换配置（`$5/月`，适合多租户正式生产） |
|---|---|---|
| **`DEPLOY_WORKERS_PLAN`** | `free`（默认，渲染时不写入 `limits.cpu_ms`） | `paid`（渲染保留 `limits.cpu_ms = 30000`） |
| **`PASSWORD_HASH_ALGO`** | `pbkdf2`（默认，Web Crypto 原生 C++ `PBKDF2-SHA256` 100k，适配 10 ms CPU 上限） | `scrypt`（可选回退 Better Auth 原生 `@noble/hashes/scrypt`，单次 ~50 ms CPU） |
| **存量账号兼容** | Free → Paid 升级零迁移无缝兼容；**注意**：Paid → Free 反向降级时，存量 `scrypt` 账号受 Free 10 ms CPU 限制会触发超时，需重置密码为 PBKDF2 或保持 Paid | 验密逻辑按前缀（`pbkdf2$` vs 原 `scrypt`）自动分流识别，升级过程不锁死存量用户 |
| **Worker 请求 & D1 配额** | 10 万请求/天；D1 读 500 万行/天、**写 10 万行/天**（约 4,000–8,000 次完整 OIDC 登录/天，超限停服至 UTC 0:00） | 1,000 万请求/月；D1 写 5,000 万行/月，Time Travel 30 天回溯 |
| **Bundle 打包体积** | `check-idp-bundle.mjs` 实测：`raw = 7640.1 KiB`, `gzip = 1337.9 KiB` | 均远低于 Cloudflare 64 MiB 未压缩上限 |
| **Static Assets 路由** | `scripts/assemble-assets.mjs` 合并 `portal`（`/`）与 `admin`（`/admin/`）到 `apps/idp/.assets/` | 全静态页面挂安全头 `X-Frame-Options: DENY` + `CSP frame-ancestors 'none'` |
| **Cron Triggers** | `* * * * *`（每分钟执行：Outbox 重投、冷静期删号、墓碑与审计清理；占约 1,440 次请求/天；若免费档负载升高可在模板调低至如 `*/5 * * * *`） | Worker `scheduled()` 入口 |

> 注：冷启动与真边缘 TLS RTT 将在部署至 Staging/Production 后经由 `node scripts/smoke.mjs --url https://<domain>` 实测补录。

---

## 二、首次生产部署步骤

### 1. 创建 D1 数据库并生成正式 `wrangler.jsonc`

```bash
npx wrangler login
npx wrangler d1 create idp-db
```

构建与部署通过 `scripts/render-wrangler.mjs` 从环境变量生成被 `.gitignore` 忽略的 `apps/idp/wrangler.deploy.jsonc`（勿将真实 ID 或密钥写入仓库）：
- `DEPLOY_D1_DATABASE_ID`（必填）：D1 数据库 UUID
- `DEPLOY_WORKER_NAME`（可选，默认 `idp-worker`）：目标 Cloudflare Worker 服务名称
- `DEPLOY_D1_DATABASE_NAME`（可选，默认 `idp-db`）：D1 数据库名称
- `DEPLOY_CUSTOM_DOMAIN`（可选）：自定义域名路由（如 `auth.example.com`）
- `DEPLOY_WORKERS_PLAN`（可选，默认 `free`）：`free` 不输出 `limits.cpu_ms` 直接兼容免费档；升级 Paid 时设为 `paid` 启用 `cpu_ms: 30000`

### 2. 配置 Secrets（严禁写入 `wrangler.jsonc` 明文）

```bash
cd apps/idp
npx wrangler secret put BETTER_AUTH_SECRET        # 32+ 字节高熵密钥
npx wrangler secret put PAIRWISE_SECRET           # OIDC pairwise sub HMAC 密钥（切换会使全部站点 sub 改变）
npx wrangler secret put TOMBSTONE_SECRET          # 墓碑多标识符 HMAC 密钥
npx wrangler secret put RESEND_API_KEY            # 默认 resend 通道密钥（未配且未切其他 MAIL_PROVIDER 时 Fail-Closed 拒绝发信）
# 如切换至其他免费邮件通道（brevo / mailjet / smtp2go / webhook），改配 MAIL_API_KEY（mailjet 另配 MAIL_API_SECRET）
npx wrangler secret put UPGRADE_GITHUB_TOKEN      # （可选）最小权限令牌，仅用于后台触发 upgrade-verify/release 与读取 PR/CheckRuns
```

#### 多通道免费事务邮件配置（Workers Free 纯 `fetch` 零依赖）

为避免单一邮件提供商免费日上限卡住验证或自部署项目，`@idp/mailer` 内置 5 种零外部依赖、纯 `fetch` 的事务邮件通道，通过 `MAIL_PROVIDER`（`vars`，默认 `resend`，非法值 Fail-Closed 抛错）切换：

| `MAIL_PROVIDER` | 免费档参考配额 | 必填环境变量 | 可选环境变量与说明 |
|---|---|---|---|
| `resend`（默认） | 3,000 封/月、100 封/天 | `RESEND_API_KEY`（或回退 `MAIL_API_KEY`） | `MAIL_API_URL`（可选，自定义 Resend 兼容 HTTPS 网关，dev 允许 HTTP）、`MAIL_FROM` |
| `brevo` | 300 封/天 | `MAIL_API_KEY` | `MAIL_FROM`、`MAIL_API_URL`（可选代理覆盖） |
| `mailjet` | 200 封/天、6,000 封/月 | `MAIL_API_KEY` + `MAIL_API_SECRET` | `MAIL_FROM`（两密钥缺任一即 Fail-Closed） |
| `smtp2go` | 1,000 封/月 | `MAIL_API_KEY` | `MAIL_FROM` |
| `webhook` | 自定义中继（自建 VPS / Worker / 内部网关） | `MAIL_API_URL`（非 dev 强制公网 HTTPS 并拒绝内网/回环 IP；dev 允许 `localhost`） | `MAIL_API_KEY`（可选，以 `Authorization: Bearer` 透传）、`MAIL_FROM` |

> 说明：所有通道均共享同一套安全底线——合成邮箱（`@no-reply.idp.internal`）零发信直接跳过，网络异常或非 2xx 严格 Fail-Closed 并记录脱敏审计日志。

按需配置的能力密钥（仅在开启对应功能时添加）：
- Turnstile：`TURNSTILE_SITE_KEY`（`vars`）、`TURNSTILE_SECRET_KEY`（`secret`）
- 社交/微信登录：`OAUTH_<PROVIDER>_CLIENT_ID` / `OAUTH_<PROVIDER>_CLIENT_SECRET`、`WECHAT_APP_ID` / `WECHAT_APP_SECRET`
- 扩展：Stripe Webhook (`STRIPE_WEBHOOK_SECRET`)

### 3. 核对 `vars` 生产红线

- 确认 `ENVIRONMENT = "prod"`（`embedded` 同域模式下无需配置 `PORTAL_ORIGIN` / `ADMIN_UI_ORIGIN`；`external` 无头模式下必须配置合法 HTTPS `PORTAL_ORIGIN`）。
- 确认 `PASSWORD_HASH_ALGO`：免费档保持未配置或设为 `pbkdf2`（默认）；正式切换至 Workers Paid 后可按需设为 `scrypt` 提高抗离线破解强度，存量 PBKDF2 账号仍可无缝登录（非法拼写会 Fail-Closed 报错以防误降级；若从 Paid 反向降级回 Free，存量 `scrypt` 用户需重置密码为 `pbkdf2`）。
- 配置 `APP_NAME`（自定义展示品牌名，默认 `Band Auth`）、`BETTER_AUTH_URL = "https://auth.example.com"`、`MAIL_FROM`。
- 按最小暴露原则配置 `PLATFORM_CAPABILITIES` JSON（危险/企业能力按需打开，默认关闭）。前期以邮箱认证体系为主、关闭手机号登录时，推荐在 Cloudflare Dashboard `vars` 中配置如下 `PLATFORM_CAPABILITIES`：

```json
{
  "phoneNumber": false,
  "emailOtp": true,
  "magicLink": true,
  "passkey": true,
  "haveIBeenPwned": true,
  "lastLoginMethod": true,
  "adminImpersonation": false
}
```

> 说明：
> - 显式关闭 `phoneNumber: false` 后，短信登录路由自动不可用，且后台「平台策略与通道」及服务端 `PUT /platform/policy` 均会自动防呆拦截误开启 `phone_otp`；
> - `emailOtp`、`magicLink` 依赖事务邮件通道（默认 Resend `RESEND_API_KEY`，或通过 `MAIL_PROVIDER` 切换为 `brevo` / `mailjet` / `smtp2go` / `webhook` 并配齐对应密钥与 `MAIL_FROM`），可在后台「基础消息通道健康状态」中实时确认通道就绪情况；
> - `adminImpersonation`（受控管理员冒充，强制 TOTP Step-Up 与审计留痕）可按运维需要置为 `true` 或保持 `false`；
> - **OIDC 站点 `claimPolicy`（按需开启，零额外迁移）**：各站点或租户策略中的 `claimPolicy` 默认关闭以保持零额外 D1 查询开销；按需配置 `includeOrgClaims: true` 可在 `id_token` 与 `/oauth2/userinfo` 自动透出当前池内的组织身份（`org_id` / `org_slug` / `org_name` / `org_role` / `org_ids`，多组织未激活时不盲猜），配置 `includeSiteClaims: true` 可透出站点自定义用户 Claim（自动跳过 OIDC 保留字段）。

### 4. 应用 D1 迁移、构建并部署

```bash
pnpm install --frozen-lockfile
node scripts/check-migration.mjs
node scripts/check-guardrails.mjs
pnpm build && node scripts/assemble-assets.mjs
node scripts/check-idp-bundle.mjs

node scripts/render-wrangler.mjs
npx wrangler d1 migrations apply idp-db --remote --config apps/idp/wrangler.deploy.jsonc
npx wrangler deploy --config apps/idp/wrangler.deploy.jsonc
```

迁移前记录 `d1_migrations` 书签并备份数据库，迁移后先核对表、索引与迁移记录再部署 Worker。完整步骤见 [`apps/idp/migrations/README.md`](../apps/idp/migrations/README.md)。

### 5. 首个平台管理员安全引导与在线冒烟

1. 在目标域名使用注册页完成首个管理员邮箱注册并点击验证邮件（确保 D1 中该用户 `emailVerified = 1`），然后通过离线引导脚本生成带外 `wrangler d1 execute` 提权命令：
   ```bash
   node scripts/bootstrap-admin.mjs --email admin@example.com --db idp-db
   ```
   人工核对输出的 SQL 后执行该命令，仅对 `emailVerified = 1` 的目标邮箱授予 `role = 'super_admin'`；
2. 提权完成后**立即登录 `/admin/`**，系统将**强制要求先绑定 2FA（TOTP）**，完成后方可执行全部后台写操作；
3. 建议在后台创建至少 **两位** `super_admin`（满足 `upgrade-release` 生产发布双人审批隔离规则 `approvedBy !== triggeredBy`）；
4. 执行在线冒烟校验：
   ```bash
   node scripts/smoke.mjs --url https://auth.example.com
   ```

---

## 三、GitHub Actions 升级双流水线配置指南

要启用管理后台「系统升级」模块，请在 GitHub 仓库 Settings → **Secrets and variables** → **Actions** 中配置：

- **Repository Variables**:
  - `IDP_CONTROL_URL`: `https://auth.example.com`（用于 Actions 获取 OIDC JWT 的 `audience` 并回传状态）
  - `STAGING_IDP_URL`: Staging 验证域名
  - `CLOUDFLARE_D1_DB_NAME`: `idp-db`
- **Repository Secrets**:
  - `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`（建议限定仅 Deployment + D1 权限）
  - `UPGRADE_PR_MERGE_TOKEN`（如受分支保护限制需要用于自动 Squash Merge 已双人审批通过的 PR）
- **Environment Protection（`production`）**：在 GitHub Environment 中开启 Required reviewers / Deployment branches 保护仅允许 `main` 发布。

---

## 四、Cloudflare for SaaS 自定义域名与平台入口配置

为支持第三方租户绑定自有子域名（如 `auth.tenant.com`）与平台兜底路径（`https://auth.example.com/t/{tenant}`），需按以下步骤配置：

### 1. 平台入口与注册守卫环境变量
| 变量 | 建议值 / 说明 |
|---|---|
| `PLATFORM_HOST` | 平台主域名 Host（如 `auth.api.band`；多值逗号分隔）。非平台 Host 仅放行已激活 `cidTenantDomain`，未知域名返回 404 |
| `PLATFORM_SIGNUP_ENABLED` | 平台主域是否允许路人自主注册。**生产保持留空或 `false`**（管理员由 `bootstrap-admin.mjs` 引导） |
| `CF_SAAS_ZONE_ID` | 平台主域名所在的 Cloudflare Zone ID |
| `CF_SAAS_API_TOKEN` | Cloudflare API Token（最小权限：仅授予目标 Zone 的 `SSL and Certificates: Edit` / `Custom Hostnames: Edit`） |
| `CF_SAAS_FALLBACK_ORIGIN` | Cloudflare for SaaS 回源域名（例如 `proxy-fallback.api.band`，展示在租户 CNAME 引导卡片中） |

### 2. Cloudflare DNS 与 Workers 路由准备
1. 在平台 Zone 开启 **Cloudflare for SaaS**；
2. 新建一条已开启代理（橙云）的占位记录（如 `proxy-fallback.api.band`），并将其设为 SaaS 的 **Fallback Origin**；
3. 为认证 Worker 配置通配路由（如 `*/*` 绑至本 Zone 下的自定义主机名流量），使租户 CNAME 指向的自定义域名流量全部落入 Worker `fetch` 入口；
4. `wrangler` Cron 触发器会自动调用 `pollPendingCustomDomains` 轮询 `pending` 状态的自定义域名，待域名验证与 SSL 证书双双 `active` 后自动激活（租户也可在控制台手动点击刷新状态）。

---

## 五、带外应急回滚手册（`<5 分钟`）

详见 [REPORT-Backup-Rollback-Drill.md](./REPORT-Backup-Rollback-Drill.md) 第二节：`wrangler rollback --yes` + D1 Time Travel `wrangler d1 time-travel restore`（不依赖被升级的 Worker 后台界面）。

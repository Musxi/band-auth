# 全栈生产上线检查清单、门禁与运维排障手册

本文档面向平台管理员、SRE 与发布工程师，覆盖上线前静态/动态门禁、生产环境变量、日常运维排查与回滚标准流程。

---

## 一、发布前自动化门禁（CI / 预发必过）

在独立构建目录或 CI Runner 上执行全量冷启动校验（严禁绕过或跳过任一门禁）：

```bash
corepack pnpm@10.15.0 install --frozen-lockfile --prefer-offline
corepack pnpm@10.15.0 verify
corepack pnpm@10.15.0 test:idp
```

`pnpm verify` 自动串联以下全部检查：
1. **全工作区类型检查与编译**：`pnpm -r typecheck` & `pnpm -r --if-present build`；
2. **Worker 资源组装与体积校验**：`assemble-assets.mjs` & `check-idp-bundle.mjs`（Worker + 静态资源 gzip <= 10 MiB）；
3. **代码与架构合规门禁**：
   - `check-guardrails.mjs`：SSRF、重定向、合成邮箱零发信等安全红线；
   - `check-architecture.mjs`：前后端零越界依赖、唯一 SSRF 守卫源、`MODEL_SCOPE` 全覆盖（100% 覆盖 `0001_init.sql`）、文件行数上限（UI `<= 600` / 后端 `<= 800`）、依赖方向铁律（`packages/*` 禁止反向依赖 `@band-auth/*`）、MIT 第三方声明合规、`docs/internal/` 未被 Git 跟踪；
   - `export-frontend-workspace.mjs --dry-run`：独立前端拆仓零后端依赖校验；
   - `check-migration.mjs` & `check-fr-catalog.mjs` & `generate-fr-matrix.mjs --check`；
4. **全量单测与离线冒烟**：Regression + Infra + 8 个 SDK 包 `node --test` 与 `smoke.mjs --offline`；
5. **SDK 包契约与 Gzip 预算门禁**：`check-sdk.mjs`（ESM、`sideEffects`、`exports` 与 8 包产物 gzip 字节级上限）；
6. **Workerd + D1 集成测试**：`pnpm test:idp` 实测完整 Worker、D1 迁移、双模式密码哈希（默认 PBKDF2-SHA256 100k，可切换 scrypt）与全链路协议。

---

## 二、生产上线核查表

| 核查项 | 验收标准 | 参考文档 |
|---|---|---|
| Cloudflare Workers & D1 | `wrangler.deploy.jsonc` 由 `render-wrangler.mjs` 渲染；支持通过 `DEPLOY_WORKERS_PLAN`（`free`/`paid`）与 `PASSWORD_HASH_ALGO`（`pbkdf2`/`scrypt`）按需切换运行档位；生产 Secrets 已注入，仓库零真实密钥/D1 ID | [DEPLOY-cloudflare.md](./DEPLOY-cloudflare.md) |
| D1 数据库迁移 | 生产 D1 已执行全部基线与增量迁移（`apps/idp/migrations/*.sql`），且升级状态无待审批差异 | [UPGRADING.md](../UPGRADING.md) |
| 平台主域安全基线 | `PLATFORM_SIGNUP_ENABLED` 注册默认关闭（留空或 `false`）；`tenantSelfSignup` 默认关闭；管理员全部绑定 TOTP | [SECURITY-威胁模型-v1.md](./SECURITY-威胁模型-v1.md) |
| 自定义域名 & SSL | 租户自定义域名 CNAME 与所有权 TXT 验证均为 `active` | [TENANT-INTEGRATION-GUIDE.md](./TENANT-INTEGRATION-GUIDE.md) |
| 池能力与短信网关 | 开启 `phone_otp` 的用户池已通过短信网关连通性测试（`verified: true`） | [SMS-GATEWAY.md](./SMS-GATEWAY.md) |
| Outbox / Webhook Cron | 定时任务已配置并正常消费事件队列与 Webhook 重试 | [WEBHOOKS.md](./WEBHOOKS.md) |
| SDK 发版（如需发 npm） | 执行 `pnpm check:sdk` 与 `pnpm release:sdk --dry-run` 校验无误后打包或发布 | [SERVER-SDK.md](./SERVER-SDK.md) |

---

## 三、常见运维排障速查

### 1. 域名访问返回 `404`
- 检查请求 `Host` 是否命中 `PLATFORM_HOST` 或 `cidTenantDomain` 中 `status = "active"` 的记录；
- 若正在使用 Cloudflare for SaaS，在控制台「域名管理」点击刷新确认证书状态已变为 `active`；
- 兜底路径确认前缀格式为 `/t/{tenantSlug}/` 或 `/t/{tenantSlug}/{poolSlug}/`。

### 2. 登录正常但业务端或嵌入组件拿不到会话（跨根域 Cookie 问题）
- 若业务站与认证域分属不同注册根域（如 `app.example.org` 与 `auth.example.com`），浏览器会拦截第三方 Cookie；
- 方案一：为租户绑定同根自定义域名（`auth.example.org`）并将前端 Origin 加入 `allowedCorsOrigins`；
- 方案二：使用 `@band-auth/hono` `authProxy()` 或 `@band-auth/next` `createNextAuthProxy()` 在业务服务端挂载同域反代。

### 3. M2M / Widget 调用报 `403 pool_mismatch` 或 `401 widget_token_expired`
- `pool_mismatch`：核对请求发往的域名/路径前缀与签发令牌的 `clientId` 是否属于同一个用户池；
- `widget_token_expired`：Widget JWT 固定 15 分钟有效期；客户端确认使用 `@band-auth/js` / `@band-auth/react` 的 `widget` transport 并实现 `getToken`（SDK 会自动续期重放 1 次）。

### 4. 升级与安全事件回滚
- **版本升级回滚**：Better Auth 无损升级演练与异常回退流程详见 [REPORT-Upgrade-Drill.md](./REPORT-Upgrade-Drill.md)；
- **备份恢复演练**：D1 备份恢复后**必须按规程重放 365 天多标识符墓碑**，防止已注销账号在冷却期后被错误恢复或覆盖（详见 [REPORT-Backup-Rollback-Drill.md](./REPORT-Backup-Rollback-Drill.md)）；
- **紧急吊销会话**：在 `/admin/` 管理台对目标用户执行「踢全部会话」或「全局封禁 / 租户访问阻断」，事件通过 Back-Channel Logout 与 Webhook 队列扩散至下游应用。

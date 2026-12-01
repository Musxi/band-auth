# Better Auth 零 Fork 升级演练与控制面实测报告（P6）

> 演练日期：2026-12-01  
> 当前锁定版本：`1.7.29`（零 `patches/`、零 `patch-package`、共 `9` 个 `@idp/auth` 官方依赖精确锁定无 `^`/`~`）  
> 演练脚本：[scripts/upgrade-drill.mjs](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/scripts/upgrade-drill.mjs)  
> 集成与端到端用例：[p6-upgrade-control.test.ts](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/apps/idp/test/p6-upgrade-control.test.ts)、[p6-upgrades-and-audit.spec.ts](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/tests/e2e/p6-upgrades-and-audit.spec.ts)

---

## 一、升级演练执行结果（`node scripts/upgrade-drill.mjs`）

| 序号 | 演练项 | 校验内容 | 结果 |
|---|---|---|---|
| 1–2 | **耦合点 1：OIDC & Pairwise** | 确认禁用 `offline_access` / `refresh_token`，确认 `derivePairwiseSub` 在不同 `clientId` 下严格隔离且确定性一致 | **PASS** |
| 3–4 | **耦合点 2：D1 Schema & 事务桥接** | 验证 `governanceSchema` 全部外键声明与 `0001_init.sql` 一致（含 `cidUpgradeRun`），确认 SCIM D1 请求内事务桥接 `cfg.transaction` 存在 | **PASS** |
| 5–6 | **耦合点 3：Endpoint Guard** | 验证 A-2 用户端 Client 管理与编码绕过变体返 `403`；默认关闭 `adminImpersonation` 时 `/admin/impersonate-user` 被拦截 | **PASS** |
| 7 | **耦合点 4：Session 与关联安全** | 验证 `cookieCache.enabled=false`、`storeSessionInDatabase=true`、`disableImplicitLinking=true` | **PASS** |
| 8 | **耦合点 5：零 Fork 与精确版本锁定** | 确认无 `patches/` 目录、无 `patch-package`、9 个集成包与 `LOCKED_BETTER_AUTH_VERSION=1.7.29` 精确对齐、`FEATURE_REGISTRY` `planned=0` | **PASS** |
| 9 | **增量迁移合法性演练** | 在现有 58 张表 SQLite 内存基线上模拟执行 `alter table "cidTenant" add column "upgradeDrillNote" text;`，验证 `detectDestructiveDdl` 安全放行且最终 Schema 精确匹配 | **PASS** |
| 10 | **破坏性 DDL 拦截对抗** | 验证 `DROP TABLE`、`ALTER TABLE ... DROP COLUMN`、`RENAME COLUMN`、`MODIFY COLUMN` 均 100% 拦截，且纯 SQL 注释内含上述关键字不产生误报 | **PASS** |

- **汇总统计**：`total=10, passed=10, failed=0, durationMs=343`。

---

## 二、后台一键升级控制面与双流水线验证摘要

1. **供应链与版本护栏（`GET /platform/upgrades/status` + `POST /platform/upgrades/trigger`）**：
   - 已通过真实 `workerd` 集成测试：验证缺失任意 `@better-auth/*` 子包版本、跨大版本（`2.0.0`）、已废弃版本及缺失 npm `provenance` 签名均被阻止。
   - 3–7 天观察期冷却与 `super_admin` 显式安全公告豁免闭环通过，触发原因与豁免标识全部落入 `cidAuditLog`。
   - 同一目标版本存在开放 Renovate PR 时自动关联并复用 PR 分支，不产生重复冲突 PR。
   - 验证 D1 并发锁（并发触发返 `409`）及 `> 2 小时` 自动标记 `timed_out` 并释放锁的自愈机制。
2. **Actions OIDC JWT 验签与主动核验（`POST /platform/upgrades/:id/sync`）**：
   - 使用 WebCrypto 原生 RSA-2048 JWKS 验签（并支持 ES256）：伪造签名返回 `401`、非法 `repository` 或 `workflow_ref` 返回 `403`、`jti` 重放返回 `409`。
   - Worker 主动向 GitHub API 拉取 Check Runs 与 PR 状态二次核验，同时对上报的 `schemaDiffSql` 做服务端二次破坏性 DDL 扫描（命中即强制标 `failed` 并触发 Fail-Closed 拦截）。
3. **双人审批、Schema Diff 审阅与取消关闭 PR（`POST /platform/upgrades/:id/approve` & `/cancel`）**：
   - 验证 Fail-Closed：8 项检查中任意一项未过或存在破坏性 DDL 时，审批返回 `409`。
   - 验证双人审批隔离：`approvedBy === triggeredBy` 返回 `403`。
   - 验证 Schema Diff 强制确认：存在非空 `schemaDiffSql` 且未传 `acknowledgedSchemaDiff=true` 时返回 `400`。
   - 审批通过仅向 GitHub 触发 `.github/workflows/upgrade-release.yml`（先 D1 书签 → 增量迁移 → staging 冒烟 → 生产 10%/100% 灰度）；取消任务同步关闭远端 PR。
4. **端到端浏览器验收（`tests/e2e/p6-upgrades-and-audit.spec.ts`）**：
   - 在真实 Chromium 浏览器中完成超管 A 触发 + OIDC 同步 + 超管 B 审阅 Schema Diff 并批准全链路及移动端 `375×812` 零溢出验证，单次耗时 `5.5s`（套件总计 `7.9s`）。

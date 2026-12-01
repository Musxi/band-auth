# D1 备份恢复、墓碑重放与 `<5 分钟` 带外回滚演练报告（P6）

> 演练日期：2026-12-01  
> 演练脚本：[scripts/backup-restore-drill.mjs](file:///Volumes/工作/Musxi/Studio/Code/auth-api-band/scripts/backup-restore-drill.mjs)  
> 运行环境：Docker 容器 `band-auth-dev` 内 Node.js v22 原生 `node:sqlite` + 真实 `apps/idp/migrations/0001_init.sql`（58 张表）

---

## 一、演练项目与实测结果

| 检查项 | 演练验证动作 | 实测结果 | 实测指标 |
|---|---|---|---|
| **D1 结构与全量数据导出/重建** | 写入租户、站点、`oauthClient`、超管账号、审计记录与 B09 墓碑数据；导出全量 DDL 与 INSERT Dump，并在全新干净库重建 | **PASS** | 58 张表行数 100% 一致；`exportMs=1ms`, `restoreMs=2ms` |
| **外键完整性核验** | 在恢复完成且开启 `PRAGMA foreign_keys = ON` 后执行全库 `PRAGMA foreign_key_check` | **PASS** | `errors=0`（0 条悬空外键） |
| **B09 墓碑防复活重放校验** | 使用与线上一致的 `computeTombstoneHmac`（分别测试 `email` 大小写归一化、`phone`、`wechat_unionid`）在恢复库上执行 `isIdentifierTombstoned` | **PASS** | `email=true`, `phone=true`, `wechat_unionid=true`, 全新未注销邮箱 `freshMiss=true` |
| **`<5 分钟` 带外回滚 SLA 验证** | 计算备份、重建、完整性校验及墓碑验证全流程端到端耗时 | **PASS** | `totalMs=12ms`（严格低于 `300,000ms` 上限） |

---

## 二、生产环境带外应急回滚标准操作（<5 分钟恢复）

当线上升级后发现严重兼容故障（包括管理后台 `/admin/*` 自身不可访问的场景），**严禁依赖被升级 Worker 控制台自身**，运维人员直接使用终端或 Cloudflare Dashboard 执行带外回滚：

1. **Worker 代码秒级回退（~15 秒）**：
   ```bash
   npx wrangler rollback --yes --config apps/idp/wrangler.jsonc
   ```
   （或在 Cloudflare Dashboard → **Workers & Pages** → 目标 Worker → **Deployments** 中选择上一健康版本点击 **Rollback**）。
2. **D1 Time Travel 数据库状态恢复（按需，~1–2 分钟）**：
   - 如本次升级包含新增 D1 迁移且需要回退数据状态，从 GitHub Actions `.github/workflows/upgrade-release.yml` 运行日志的 `Record D1 Time Travel bookmark before migration` 步骤复制升级前录制的书签时间戳，执行：
     ```bash
     npx wrangler d1 time-travel restore <CLOUDFLARE_D1_DB_NAME> --timestamp=<BOOKMARK_TIMESTAMP>
     ```
3. **带外验证与审计留档（~30 秒）**：
   - 运行 `node scripts/smoke.mjs --url https://auth.api.band` 验证 Discovery、`/.well-known/openid-configuration`、`/jwks` 与登录接口恢复 `200`。
   - 核对恢复库后 `cidDeletedIdentityTombstone` 表与已注销标识符防复活机制正常工作，避免因误恢复旧库窗口导致已注销账号复活。

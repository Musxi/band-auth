# 数据库迁移运行手册

本目录是 IdP Worker 的 D1 迁移唯一来源。`wrangler d1 migrations apply` 以 D1 的 `d1_migrations` 表为准：已应用的文件不会重复执行，未应用的增量按文件名顺序补齐。

## 文件清单

- `0001_init.sql`：全量基线，包含 Better Auth 1.7.29 全部表与平台治理表。用户池内的 organization `invitation` 表属于该基线。
- `0002_workspace_admin_invitations.sql`：独立增量，新增工作空间管理员邀请表 `cidTenantAdminInvitation`（3 个索引、2 个唯一约束、3 个外键）。该表与 Better Auth 的用户池 `invitation` 分开存储，不能相互替代。

## 已有 0001 的生产库升级（0001 → 0002）

1. **升级前备份与书签**
   - 记录迁移书签：`SELECT name FROM d1_migrations ORDER BY id;`，预期只有 `0001_init.sql`。
   - 逻辑备份：使用 D1 控制台 Export 或 `wrangler d1 export <DB> --remote --output backup.sql`，备份文件保存在数据库之外。
   - 记录当前时间点作为 D1 Time Travel 恢复参考；恢复时以升级前的书签时间为准。
2. **预检**：`wrangler d1 migrations list <DB> --remote`，确认待应用项只有 `0002`。
3. **应用**：`wrangler d1 migrations apply <DB> --remote`，命令只执行未应用的迁移，重复执行安全。
4. **执行后验收**：按下文查询核对表、索引与迁移记录。
5. **部署应用**：验收通过后再部署引用新表的新版本 Worker。

## 全新安装

空库直接执行 `wrangler d1 migrations apply <DB> --remote`，会按文件名顺序执行 `0001` 与 `0002`。验收要求与升级相同。

## 执行后验收

```sql
SELECT name FROM d1_migrations ORDER BY id;
-- 预期包含 0001_init.sql 与 0002_workspace_admin_invitations.sql

SELECT count(*) FROM sqlite_master
WHERE type = 'table' AND name = 'cidTenantAdminInvitation';
-- 预期 1

SELECT name FROM sqlite_master
WHERE type = 'index' AND tbl_name = 'cidTenantAdminInvitation'
ORDER BY name;
-- 预期 3 个显式索引

PRAGMA foreign_key_check;
-- 预期无返回行
```

本地等价验证：

- `node scripts/check-migration.mjs`：按序叠加全部迁移后与新版全开基线零漂移，并确认增量迁移不含破坏性 DDL。
- `pnpm test:idp`：Workerd + D1 运行时测试。

## 可重复执行说明

- 幂等性由 `d1_migrations` 记录保证，`migrations apply` 可以重复执行。
- 不要手动重放 SQL 原文；`CREATE TABLE` 重复执行会报“已存在”。
- 若 `d1_migrations` 记录与实际表结构不一致，先停止迁移并核对恢复点，不要继续 apply。

## 回滚边界

- 应用层：`0002` 只新增表与索引，旧版 Worker 不引用该表，回退 Worker 不受影响。
- 数据层：迁移后新写入的邀请数据不在升级前恢复点中。确需恢复数据库时，先评估升级后的新增写入，不要盲目整体回滚。
- 不提供 `DROP TABLE` 回滚，新增表数据不可逆；故障恢复以备份或 Time Travel 恢复点为准。

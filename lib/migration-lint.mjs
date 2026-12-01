/**
 * 增量 D1 迁移安全校验与 Schema 规范化工具（TC-P6-21）。
 * 复用：scripts/check-migration.mjs、scripts/upgrade-drill.mjs、@idp/governance 升级控制面。
 */

const DESTRUCTIVE_PATTERNS = [
  { name: "DROP_TABLE", re: /\bDROP\s+TABLE\b/i, message: "禁止在自动升级迁移中使用 DROP TABLE" },
  { name: "DROP_COLUMN", re: /\bDROP\s+COLUMN\b/i, message: "禁止在自动升级迁移中使用 DROP COLUMN" },
  { name: "DROP_INDEX", re: /\bDROP\s+INDEX\b/i, message: "禁止在自动升级迁移中擅自 DROP INDEX" },
  { name: "TRUNCATE_TABLE", re: /\bTRUNCATE\b/i, message: "禁止在迁移中使用 TRUNCATE" },
  {
    name: "DESTRUCTIVE_ALTER",
    re: /\bALTER\s+TABLE\b[\s\S]*?\b(?:RENAME\s+TO|RENAME\s+COLUMN|ALTER\s+COLUMN|MODIFY\s+COLUMN)\b/i,
    message: "禁止包含重命名或修改列类型的破坏性 ALTER TABLE",
  },
];

/**
 * 去除 SQL 单行/块注释，防止通过注释隐藏 DDL 或误触发检查。
 */
export function stripSqlComments(sql) {
  return String(sql || "")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/--[^\n\r]*/g, " ");
}

/**
 * 扫描增量迁移 SQL 中是否包含破坏性 DDL。
 */
export function detectDestructiveDdl(sql) {
  const cleaned = stripSqlComments(sql);
  const violations = [];
  for (const rule of DESTRUCTIVE_PATTERNS) {
    if (rule.re.test(cleaned)) {
      violations.push({ code: rule.name, message: rule.message });
    }
  }
  return {
    safe: violations.length === 0,
    hasDestructiveDdl: violations.length > 0,
    violations,
  };
}

/**
 * 将迁移 SQL 拆分为独立 SQL 语句，兼容多条 DDL。
 */
export function splitSqlStatements(sql) {
  const cleaned = stripSqlComments(sql);
  return cleaned
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * 从已建好的 SQLite / D1 连接中提取规范化的 Schema 快照（表列结构 + 索引），
 * 用于验证「历史迁移 + 增量迁移」叠加后的最终结构与新版全开基线完全等价。
 */
export function extractNormalizedSqliteSchema(db) {
  const tables = {};
  const tableRows = db
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`,
    )
    .all();

  for (const row of tableRows) {
    const tableName = String(row.name);
    const cols = db.prepare(`PRAGMA table_info("${tableName.replace(/"/g, '""')}")`).all();
    const indexes = db
      .prepare(`PRAGMA index_list("${tableName.replace(/"/g, '""')}")`)
      .all()
      .filter((idx) => !String(idx.name).startsWith("sqlite_autoindex_"))
      .map((idx) => {
        const idxName = String(idx.name);
        const info = db
          .prepare(`PRAGMA index_info("${idxName.replace(/"/g, '""')}")`)
          .all()
          .map((c) => c.name);
        return { name: idxName, unique: Boolean(idx.unique), columns: info };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    tables[tableName] = {
      columns: cols.map((c) => ({
        name: String(c.name),
        type: String(c.type || "").toLowerCase(),
        notnull: Boolean(c.notnull),
        pk: Boolean(c.pk),
      })),
      indexes,
    };
  }
  return tables;
}

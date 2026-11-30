// Wave 0 D1 内存夹具：零依赖，覆盖 D1Database 的 prepare/bind/all/first/run 子集。
// 用途：迁移 DDL 建表、按 D1 语义读写、让每条 FR 用例拿到独立数据库。
// 不模拟事务、索引与真实 SQLite 类型；需要真实方言时在 Wave 1 升级为 Miniflare。
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function splitTopLevel(input) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const ch of input) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function parseCreateTable(sql) {
  const match = sql.match(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`[]?([\w]+)["`\]]?\s*\(([\s\S]*)\)\s*$/i);
  if (!match) return null;
  const columns = [];
  for (const raw of splitTopLevel(match[2])) {
    const part = raw.trim();
    if (!part || /^(CONSTRAINT|FOREIGN\s+KEY|PRIMARY\s+KEY|UNIQUE|CHECK)\b/i.test(part)) continue;
    const column = part.match(/^["`[]?([\w]+)["`\]]?/);
    if (column) columns.push(column[1]);
  }
  return { name: match[1], columns };
}

function parseWhere(text, params, offset) {
  if (!text) return () => true;
  const conditions = text.split(/\s+AND\s+/i);
  const checks = conditions.map((raw, index) => {
    const match = raw.trim().match(/^(["`[]?[\w]+["`\]]?)\s*=\s*\?$/);
    if (!match) throw new Error(`[d1-fixture] unsupported WHERE clause: ${raw}`);
    const column = match[1].replace(/["`[\]]/g, "");
    return (row) => row[column] === params[offset + index];
  });
  return (row) => checks.every((check) => check(row));
}

class Statement {
  constructor(sql, db) {
    this.sql = sql;
    this.params = [];
    this.db = db;
  }

  bind(...params) {
    this.params = params;
    return this;
  }

  async all() {
    return { results: this.db._query(this.sql, this.params) };
  }

  async first() {
    const results = this.db._query(this.sql, this.params);
    return results[0] ?? null;
  }

  async run() {
    const results = this.db._query(this.sql, this.params);
    return { success: true, results };
  }
}

export function createD1Fixture() {
  const tables = new Map();
  let migrationDdl = "";

  function requireTable(name) {
    if (!tables.has(name)) throw new Error(`[d1-fixture] unknown table: ${name}`);
    return tables.get(name);
  }

  const db = {
    prepare(sql) {
      return new Statement(sql, db);
    },

    exec(sql) {
      for (const raw of String(sql).split(/;\s*(?:\r?\n|$)/)) {
        const statement = raw.trim();
        if (!statement) continue;
        const table = parseCreateTable(statement);
        if (table) {
          if (!tables.has(table.name)) tables.set(table.name, { columns: table.columns, rows: [] });
        }
      }
      return db;
    },

    // 从仓库迁移文件建表；只处理 CREATE TABLE，足够验证 DDL 外键与字段。
    loadMigration(relativePath = "apps/idp/migrations/0001_init.sql") {
      const file = path.join(ROOT, relativePath);
      migrationDdl = readFileSync(file, "utf8");
      return db.exec(migrationDdl);
    },

    migrationDdl() {
      return migrationDdl;
    },

    insert(tableName, row) {
      const table = requireTable(tableName);
      for (const key of Object.keys(row)) {
        if (!table.columns.includes(key)) throw new Error(`[d1-fixture] ${tableName} has no column ${key}`);
      }
      table.rows.push({ ...row });
      return row;
    },

    select(tableName, predicate = () => true) {
      return requireTable(tableName).rows.filter(predicate).map((row) => ({ ...row }));
    },

    all(tableName) {
      return db.select(tableName);
    },

    schema() {
      return Object.fromEntries([...tables].map(([name, t]) => [name, [...t.columns]]));
    },

    dump() {
      return Object.fromEntries([...tables].map(([name, t]) => [name, t.rows.map((r) => ({ ...r }))]));
    },

    reset() {
      for (const table of tables.values()) table.rows = [];
      return db;
    },

    _query(sql, params = []) {
      const text = String(sql).trim().replace(/\s+/g, " ");
      let match;

      if ((match = text.match(/^SELECT\s+\*\s+FROM\s+(["`[]?[\w]+["`\]]?)(?:\s+WHERE\s+(.+))?$/i))) {
        const name = match[1].replace(/["`[\]]/g, "");
        return requireTable(name).rows.filter(parseWhere(match[2], params, 0)).map((row) => ({ ...row }));
      }

      if ((match = text.match(/^INSERT\s+INTO\s+(["`[]?[\w]+["`\]]?)\s*\(([^)]+)\)\s*VALUES\s*\(([^)]+)\)$/i))) {
        const name = match[1].replace(/["`[\]]/g, "");
        const columns = match[2].split(",").map((c) => c.trim().replace(/["`[\]]/g, ""));
        const values = match[3].split(",").map((v) => v.trim());
        if (values.length !== columns.length || values.some((v) => v !== "?")) {
          throw new Error(`[d1-fixture] only parameterized INSERT is supported: ${text}`);
        }
        const row = Object.fromEntries(columns.map((c, i) => [c, params[i]]));
        return [db.insert(name, row)];
      }

      if ((match = text.match(/^UPDATE\s+(["`[]?[\w]+["`\]]?)\s+SET\s+(.+?)(?:\s+WHERE\s+(.+))?$/i))) {
        const name = match[1].replace(/["`[\]]/g, "");
        const table = requireTable(name);
        const assignments = match[2].split(",").map((pair) => {
          const a = pair.trim().match(/^(["`[]?[\w]+["`\]]?)\s*=\s*\?$/);
          if (!a) throw new Error(`[d1-fixture] unsupported SET clause: ${pair}`);
          return a[1].replace(/["`[\]]/g, "");
        });
        const whereCount = match[3] ? match[3].split(/\s+AND\s+/i).length : 0;
        if (assignments.length + whereCount !== params.length) {
          throw new Error(`[d1-fixture] UPDATE parameter count mismatch: ${text}`);
        }
        const predicate = parseWhere(match[3], params, assignments.length);
        const updated = [];
        for (const row of table.rows) {
          if (!predicate(row)) continue;
          assignments.forEach((column, i) => (row[column] = params[i]));
          updated.push({ ...row });
        }
        return updated;
      }

      if ((match = text.match(/^DELETE\s+FROM\s+(["`[]?[\w]+["`\]]?)(?:\s+WHERE\s+(.+))?$/i))) {
        const name = match[1].replace(/["`[\]]/g, "");
        const table = requireTable(name);
        const predicate = parseWhere(match[2], params, 0);
        const removed = [];
        table.rows = table.rows.filter((row) => {
          if (!predicate(row)) return true;
          removed.push({ ...row });
          return false;
        });
        return removed;
      }

      if (/^(PRAGMA|BEGIN|COMMIT|ROLLBACK)\b/i.test(text)) return [];
      throw new Error(`[d1-fixture] unsupported SQL: ${text}`);
    },
  };

  return db;
}

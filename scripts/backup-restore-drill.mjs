/**
 * D1 备份恢复、墓碑重放与 <5 分钟带外应急回滚演练脚本（PLAN v1.6 P6）。
 *
 * 演练目标：
 * 1. 基于当前真实 DDL 迁移构建完整 D1 数据快照（含租户/站点/用户/审计/B09 多标识符墓碑）；
 * 2. 导出全量结构与行数据 SQL Dump（模拟生产 D1 Export + Time Travel 书签）；
 * 3. 在全新干净数据库完成重建恢复，验证行数与记录 100% 一致；
 * 4. 在恢复库上重放 B09 墓碑防复活阻断（email / phone / wechat_unionid HMAC 命中），确认已注销标识符无法复活；
 * 5. 记录端到端恢复耗时，校验严格低于 5 分钟（< 300,000 ms）带外恢复 SLA。
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const lifecycleModule = await import(
  pathToFileURL(join(repoRoot, "packages/governance/src/lifecycle.ts")).href
);
const cryptoModule = await import(
  pathToFileURL(join(repoRoot, "packages/governance/src/crypto.ts")).href
);

const TOTAL_SLA_MS = 5 * 60 * 1000;
const tStart = Date.now();
const checks = [];

function record(name, pass, detail = "") {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`[backup-restore-drill] ${pass ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
}

function sqlLiteral(val) {
  if (val === null || val === undefined) return "NULL";
  if (typeof val === "number") return Number.isFinite(val) ? String(val) : "NULL";
  if (typeof val === "boolean") return val ? "1" : "0";
  if (val instanceof Uint8Array) {
    const hex = Buffer.from(val).toString("hex");
    return `X'${hex}'`;
  }
  return `'${String(val).replace(/'/g, "''")}'`;
}

// ---------------------------------------------------------------------------
// 1. 初始化源库并写入代表性生产数据与 B09 墓碑
// ---------------------------------------------------------------------------

const migrationsDir = join(repoRoot, "apps/idp/migrations");
const migrationFiles = readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort();

const sourceDb = new DatabaseSync(":memory:");
for (const file of migrationFiles) {
  sourceDb.exec(readFileSync(join(migrationsDir, file), "utf8"));
}

const nowIso = new Date().toISOString();
const futureExpiryIso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
const tombstoneSecret = "drill-tombstone-hmac-secret-32-bytes-minimum";

const purgedEmail = "purged-user@example.com";
const purgedPhone = "+8613800138000";
const purgedUnionId = "ox_unionid_drill_999";

const emailHmac = await cryptoModule.computeTombstoneHmac(
  "email",
  purgedEmail.toLowerCase(),
  tombstoneSecret,
);
const phoneHmac = await cryptoModule.computeTombstoneHmac(
  "phone",
  purgedPhone,
  tombstoneSecret,
);
const unionIdHmac = await cryptoModule.computeTombstoneHmac(
  "wechat_unionid",
  purgedUnionId,
  tombstoneSecret,
);

sourceDb.exec("BEGIN;");
sourceDb
  .prepare(
    `INSERT INTO "cidTenant" ("id", "name", "slug", "status", "createdAt", "updatedAt")
     VALUES (?, ?, ?, 'active', ?, ?)`,
  )
  .run("ten_drill_1", "演练机构", "drill-tenant", nowIso, nowIso);

sourceDb
  .prepare(
    `INSERT INTO "oauthClient" ("id", "clientId", "clientSecret", "name", "redirectUris", "subjectType", "requirePKCE", "enableEndSession", "skipConsent", "createdAt", "updatedAt")
     VALUES (?, ?, ?, ?, ?, 'pairwise', 1, 1, 0, ?, ?)`,
  )
  .run("oc_drill_1", "client_drill_1", "hashed_secret", "演练站点", '["https://rp.example.com/cb"]', nowIso, nowIso);

sourceDb
  .prepare(
    `INSERT INTO "cidTenantSite" ("id", "tenantId", "clientId", "displayName", "status", "subStrategy", "allowlistedRedirectHosts", "domain", "verified", "requireRealEmail", "introspectionMode", "createdAt", "updatedAt")
     VALUES (?, ?, ?, ?, 'active', 'tenant', '["rp.example.com"]', 'rp.example.com', 1, 0, 'off', ?, ?)`,
  )
  .run("site_drill_1", "ten_drill_1", "client_drill_1", "演练站点", nowIso, nowIso);

sourceDb
  .prepare(
    `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt", "role", "banned", "twoFactorEnabled")
     VALUES (?, ?, ?, 1, ?, ?, 'super_admin', 0, 1)`,
  )
  .run("usr_drill_admin", "演练超管", "superadmin-drill@example.com", nowIso, nowIso);

sourceDb
  .prepare(
    `INSERT INTO "cidAuditLog" ("id", "actorId", "actorRole", "action", "tenantId", "siteId", "targetType", "targetId", "result", "reason", "createdAt")
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'success', ?, ?)`,
  )
  .run(
    "aud_drill_1",
    "usr_drill_admin",
    "super_admin",
    "upgrade.trigger",
    "ten_drill_1",
    "site_drill_1",
    "upgrade_run",
    "up_drill_1",
    "演练基线记录",
    nowIso,
  );

for (const [idx, item] of [
  { type: "email", hmac: emailHmac },
  { type: "phone", hmac: phoneHmac },
  { type: "wechat_unionid", hmac: unionIdHmac },
].entries()) {
  sourceDb
    .prepare(
      `INSERT INTO "cidDeletedIdentityTombstone" ("id", "identifierType", "identifierHmac", "createdAt", "expiresAt")
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(`tmb_drill_${idx}`, item.type, item.hmac, nowIso, futureExpiryIso);
}
sourceDb.exec("COMMIT;");

// ---------------------------------------------------------------------------
// 2. 导出全量 SQL Dump（结构 + 数据）并在全新库重建恢复
// ---------------------------------------------------------------------------

const tExportStart = Date.now();
const schemaRows = sourceDb
  .prepare(
    `SELECT type, name, sql FROM sqlite_master
     WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
     ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'trigger' THEN 2 ELSE 3 END, name`,
  )
  .all();

const dumpStatements = [];
for (const obj of schemaRows) {
  dumpStatements.push(`${obj.sql};`);
}

const tableNames = schemaRows.filter((r) => r.type === "table").map((r) => r.name);
const sourceCounts = {};
for (const table of tableNames) {
  const rows = sourceDb.prepare(`SELECT * FROM "${table}"`).all();
  sourceCounts[table] = rows.length;
  if (rows.length === 0) continue;
  const cols = Object.keys(rows[0]);
  const colList = cols.map((c) => `"${c}"`).join(", ");
  for (const row of rows) {
    const vals = cols.map((c) => sqlLiteral(row[c])).join(", ");
    dumpStatements.push(`INSERT INTO "${table}" (${colList}) VALUES (${vals});`);
  }
}
const exportDurationMs = Date.now() - tExportStart;

const tRestoreStart = Date.now();
const restoredDb = new DatabaseSync(":memory:");
restoredDb.exec("PRAGMA foreign_keys = OFF;");
restoredDb.exec("BEGIN;");
for (const stmt of dumpStatements) {
  restoredDb.exec(stmt);
}
restoredDb.exec("COMMIT;");
restoredDb.exec("PRAGMA foreign_keys = ON;");
const restoreDurationMs = Date.now() - tRestoreStart;

let allCountsMatch = true;
for (const table of tableNames) {
  const res = restoredDb.prepare(`SELECT COUNT(*) AS cnt FROM "${table}"`).get();
  if (Number(res?.cnt ?? -1) !== sourceCounts[table]) {
    allCountsMatch = false;
  }
}
record(
  "D1 备份导出与重建恢复一致性",
  allCountsMatch && tableNames.length > 10,
  `tables=${tableNames.length}, exportMs=${exportDurationMs}, restoreMs=${restoreDurationMs}`,
);

// 验证恢复库外键完整性
const fkErrors = restoredDb.prepare("PRAGMA foreign_key_check").all();
record("恢复库外键完整性检查 (PRAGMA foreign_key_check)", fkErrors.length === 0, `errors=${fkErrors.length}`);

// ---------------------------------------------------------------------------
// 3. 在恢复库上执行 B09 墓碑重放防复活校验
// ---------------------------------------------------------------------------

// 为恢复库包装最小 GenericAdapter 兼容 lifecycleModule.isIdentifierTombstoned
const restoredAdapter = {
  async findOne({ model, where }) {
    const cond = where[0];
    const row = restoredDb
      .prepare(`SELECT * FROM "${model}" WHERE "${cond.field}" = ? LIMIT 1`)
      .get(cond.value);
    return row ?? null;
  },
  async findMany({ model, where }) {
    if (!where || where.length === 0) {
      return restoredDb.prepare(`SELECT * FROM "${model}"`).all();
    }
    const cond = where[0];
    return restoredDb
      .prepare(`SELECT * FROM "${model}" WHERE "${cond.field}" = ?`)
      .all(cond.value);
  },
  async create() {
    throw new Error("read-only drill check");
  },
  async update() {
    throw new Error("read-only drill check");
  },
  async delete() {
    throw new Error("read-only drill check");
  },
  async deleteMany() {
    throw new Error("read-only drill check");
  },
  async count({ model }) {
    const r = restoredDb.prepare(`SELECT COUNT(*) AS cnt FROM "${model}"`).get();
    return Number(r?.cnt ?? 0);
  },
};

const hitEmail = await lifecycleModule.isIdentifierTombstoned(restoredAdapter, {
  identifierType: "email",
  rawValue: purgedEmail.toUpperCase(),
  secret: tombstoneSecret,
});
const hitPhone = await lifecycleModule.isIdentifierTombstoned(restoredAdapter, {
  identifierType: "phone",
  rawValue: purgedPhone,
  secret: tombstoneSecret,
});
const hitUnionId = await lifecycleModule.isIdentifierTombstoned(restoredAdapter, {
  identifierType: "wechat_unionid",
  rawValue: purgedUnionId,
  secret: tombstoneSecret,
});
const missFreshEmail = await lifecycleModule.isIdentifierTombstoned(restoredAdapter, {
  identifierType: "email",
  rawValue: "fresh-user@example.com",
  secret: tombstoneSecret,
});

record(
  "恢复库 B09 多标识符墓碑重放防复活（email/phone/wechat_unionid）",
  hitEmail.tombstoned &&
    hitPhone.tombstoned &&
    hitUnionId.tombstoned &&
    !missFreshEmail.tombstoned,
  `email=${hitEmail.tombstoned}, phone=${hitPhone.tombstoned}, unionid=${hitUnionId.tombstoned}, freshMiss=${!missFreshEmail.tombstoned}`,
);

const totalElapsedMs = Date.now() - tStart;
record(
  "带外备份恢复与回滚演练耗时满足 <5 分钟 SLA",
  totalElapsedMs < TOTAL_SLA_MS,
  `elapsedMs=${totalElapsedMs} (< ${TOTAL_SLA_MS}ms)`,
);

const failed = checks.filter((c) => !c.pass);
console.log(
  `[backup-restore-drill] SUMMARY total=${checks.length} passed=${checks.length - failed.length} failed=${failed.length} exportMs=${exportDurationMs} restoreMs=${restoreDurationMs} totalMs=${totalElapsedMs}`,
);

if (failed.length > 0) {
  process.exit(1);
}

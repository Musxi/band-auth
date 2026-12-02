// CI 升级门禁：用当前锁定的 Better Auth 版本生成最新全开 DDL，
// 并按序叠加 apps/idp/migrations/0001_*.sql .. 000N_*.sql 验证最终结构一致。
//
// 目的（PLAN §5.8 升级四件套 / A-S3 / TC-P6-21）：
// - 只有 0001_init.sql 时保持逐字节基线比对；
// - 存在 0002+ 增量迁移时，使用 node:sqlite 依次执行后与新版全开基线精确比对最终表/列/索引结构；
// - 强制对 0002+ 增量迁移执行非破坏性 DDL 阻断门禁（禁止 DROP TABLE / DROP COLUMN / 破坏性 ALTER）。
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import {
  detectDestructiveDdl,
  extractNormalizedSqliteSchema,
} from "../lib/migration-lint.mjs";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const migrationsDir = join(repoRoot, "apps/idp/migrations");

function fail(message) {
  console.error(`[check-migration] FAIL: ${message}`);
  process.exit(1);
}

const migrationFiles = readdirSync(migrationsDir)
  .filter((name) => /^\d{4}_.+\.sql$/i.test(name))
  .sort((a, b) => a.localeCompare(b));

if (migrationFiles.length === 0 || !migrationFiles[0].startsWith("0001_")) {
  fail("apps/idp/migrations 缺少 0001_*.sql 基线迁移");
}

const dir = await mkdtemp(join(tmpdir(), "idp-migration-"));
const generatedPath = join(dir, "generated.sql");

try {
  const options = {
    cwd: repoRoot,
    env: { ...process.env, SQL_OUTPUT: generatedPath },
    encoding: "utf8",
    timeout: 120_000,
  };

  const tsxCandidates = [
    join(repoRoot, "packages/auth/node_modules/.bin/tsx"),
    join(repoRoot, "node_modules/.bin/tsx"),
  ];
  const tsxBin = tsxCandidates.find((candidate) => existsSync(candidate));
  const scriptPath = join(repoRoot, "packages/auth/scripts/generate-d1-sql.ts");

  let result = tsxBin
    ? spawnSync(tsxBin, [scriptPath], options)
    : spawnSync("pnpm", ["--filter", "@idp/auth", "exec", "tsx", "scripts/generate-d1-sql.ts"], options);
  if (result.error?.code === "ENOENT") {
    result = spawnSync(
      "corepack",
      ["pnpm@10.15.0", "--filter", "@idp/auth", "exec", "tsx", "scripts/generate-d1-sql.ts"],
      options,
    );
  }

  if (result.error) fail(`无法执行 DDL 生成器：${result.error.message}`);
  if (result.status !== 0) {
    console.error(result.stdout ?? "");
    console.error(result.stderr ?? "");
    fail(`DDL 生成器退出码 ${result.status}`);
  }

  const generated = await readFile(generatedPath, "utf8");

  // 1. 若存在 0002+ 增量迁移，先执行非破坏性 DDL 阻断检查
  for (const file of migrationFiles.slice(1)) {
    const content = await readFile(join(migrationsDir, file), "utf8");
    const lint = detectDestructiveDdl(content);
    if (!lint.safe) {
      fail(
        `增量迁移 ${file} 包含破坏性 DDL（${lint.violations.map((v) => v.code).join(", ")}）`,
      );
    }
  }

  // 2. 仅有 0001_init.sql 时保持严格逐字节比对（向后 100% 兼容）
  if (migrationFiles.length === 1) {
    const committed = await readFile(join(migrationsDir, migrationFiles[0]), "utf8");
    if (committed !== generated) {
      console.error("[check-migration] 生成的 DDL 与已提交迁移不一致。");
      console.error("[check-migration] 常见原因：Better Auth 升级改变了 schema；请审阅 diff 后更新或新增增量迁移文件。");
      const a = committed.split("\n");
      const b = generated.split("\n");
      const limit = Math.max(a.length, b.length);
      let shown = 0;
      for (let i = 0; i < limit && shown < 40; i++) {
        if (a[i] !== b[i]) {
          console.error(`  L${i + 1} - ${a[i] ?? "(none)"}`);
          console.error(`  L${i + 1} + ${b[i] ?? "(none)"}`);
          shown++;
        }
      }
      fail("migration drift");
    }
  } else {
    // 3. 多文件迁移按序叠加于内存 SQLite，并与最新基线精确等价比对
    const migratedDb = new DatabaseSync(":memory:");
    const baselineDb = new DatabaseSync(":memory:");
    try {
      for (const file of migrationFiles) {
        const sql = await readFile(join(migrationsDir, file), "utf8");
        migratedDb.exec(sql);
      }
      baselineDb.exec(generated);

      const migratedSchema = JSON.stringify(extractNormalizedSqliteSchema(migratedDb));
      const baselineSchema = JSON.stringify(extractNormalizedSqliteSchema(baselineDb));
      if (migratedSchema !== baselineSchema) {
        fail("叠加全部增量迁移后的最终结构与新版全开基线不一致");
      }
    } finally {
      migratedDb.close();
      baselineDb.close();
    }
  }

  console.log(
    `[check-migration] OK — verified ${migrationFiles.length} migration file(s) with zero drift and zero destructive DDL.`,
  );
} finally {
  await rm(dir, { recursive: true, force: true });
}

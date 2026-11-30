// CI 升级门禁：用当前锁定的 Better Auth 版本重新生成 DDL，
// 与已提交的 apps/idp/migrations/0001_init.sql 做逐字节比对。
//
// 目的（PLAN §5.8 升级四件套 / A-S3）：
// - upstream 升级若改变表结构，本脚本必须在 CI 失败，强制人工审阅 schema diff
// - 生成结果写到临时文件，不污染工作区
//
// 退出码：0 = 一致；1 = 漂移或生成失败。
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const committedPath = join(repoRoot, "apps/idp/migrations/0001_init.sql");

function fail(message) {
  console.error(`[check-migration] FAIL: ${message}`);
  process.exit(1);
}

const dir = await mkdtemp(join(tmpdir(), "zeph-migration-"));
const generatedPath = join(dir, "generated.sql");

try {
  const args = ["--filter", "@zeph/auth", "exec", "tsx", "scripts/generate-d1-sql.ts"];
  const options = {
    cwd: repoRoot,
    env: { ...process.env, ZEPH_SQL_OUTPUT: generatedPath },
    encoding: "utf8",
    timeout: 120_000,
  };

  // CI 由 pnpm/action-setup 提供 pnpm；本机可能只有 corepack 或仅装了 tsx。
  let result = spawnSync("pnpm", args, options);
  if (result.error?.code === "ENOENT") {
    result = spawnSync("corepack", ["pnpm", ...args], options);
  }
  if (result.error?.code === "ENOENT") {
    result = spawnSync(
      process.execPath,
      [join(repoRoot, "node_modules/.bin/tsx"), join(repoRoot, "packages/auth/scripts/generate-d1-sql.ts")],
      options,
    );
  }

  if (result.error) fail(`无法执行 DDL 生成器：${result.error.message}`);
  if (result.status !== 0) {
    console.error(result.stdout ?? "");
    console.error(result.stderr ?? "");
    fail(`DDL 生成器退出码 ${result.status}`);
  }

  const committed = await readFile(committedPath, "utf8");
  const generated = await readFile(generatedPath, "utf8");

  if (committed !== generated) {
    console.error("[check-migration] 生成的 DDL 与已提交迁移不一致。");
    console.error("[check-migration] 常见原因：Better Auth 升级改变了 schema；请审阅 diff 后更新迁移文件。");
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

  console.log("[check-migration] OK — generated DDL matches committed migration.");
} finally {
  await rm(dir, { recursive: true, force: true });
}

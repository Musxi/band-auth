/**
 * 生成 D1 初始化 SQL。
 *
 * 目的：DDL 不由人手维护，而是直接调用当前安装的 Better Auth 版本的
 * migration 编译器生成，避免“配置改了、迁移没改”的漂移。
 *
 * 用法：
 *   pnpm --filter @zeph/auth db:sql
 *
 * 说明：
 * - 用 node:sqlite 的内存库做空库内省，不连接生产 D1。
 * - get-migration 是 Better Auth 内部模块，未走 package exports；
 *   这里按包内相对路径加载。升级 Better Auth 时该脚本失败会立刻暴露，
 *   属于有意的升级门禁。
 */
import { DatabaseSync } from "node:sqlite";
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  ALL_CAPABILITIES_ENABLED,
  buildAuthOptions,
  type ZephAuthEnv,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
// 默认写回已提交的迁移文件；CI 的 migration diff 通过 ZEPH_SQL_OUTPUT
// 指到临时文件，避免污染工作区。
const outFile =
  process.env.ZEPH_SQL_OUTPUT?.trim() ||
  join(here, "../../../apps/idp/migrations/0001_init.sql");

const fakeD1 = {
  batch: async () => [],
  exec: async () => ({ success: true }),
  prepare: () => ({
    bind: () => ({}),
    all: async () => ({ results: [] }),
    run: async () => ({ success: true }),
  }),
};

const env: ZephAuthEnv = {
  DB: fakeD1 as unknown as D1Database,
  BETTER_AUTH_SECRET: "schema-generation-only-secret-32chars",
  BETTER_AUTH_URL: "https://auth.api.band",
  AUTH_UI_ORIGIN: "https://auth.api.band",
  PAIRWISE_SECRET: "schema-generation-only-pairwise-secret-32chars",
};

async function main() {
  // 始终以全开能力模式生成迁移 SQL，开启任意能力时无需临时改表（PLAN v1.6 §三）
  const options = buildAuthOptions(env, {
    capabilities: ALL_CAPABILITIES_ENABLED,
  }) as Record<string, unknown>;
  options.database = new DatabaseSync(":memory:");

  const require = createRequire(import.meta.url);
  const betterAuthEntry = require.resolve("better-auth");
  const migrationEntry = join(dirname(betterAuthEntry), "db/get-migration.mjs");
  const { getMigrations } = await import(pathToFileURL(migrationEntry).href);

  const migration = await getMigrations(options);
  const sql = await migration.compileMigrations();

  const header = `-- 由 packages/auth/scripts/generate-d1-sql.ts 生成，请勿手改。
-- Better Auth schema 以 packages/auth 安装的版本为准（better-auth 1.7.29 + @better-auth/oauth-provider 1.7.29）。
-- 应用：wrangler d1 migrations apply zeph-auth --remote
`;

  await mkdir(dirname(outFile), { recursive: true });
  await writeFile(outFile, header + "\n" + sql + "\n", "utf8");
  console.log(`wrote ${outFile}`);
  console.log(`tables: ${migration.toBeCreated.map((t: { table: string }) => t.table).join(", ")}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

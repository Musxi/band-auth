/**
 * 生成 D1 初始化 SQL。
 *
 * 目的：DDL 不由人手维护，而是直接调用当前安装的 Better Auth 版本的
 * migration 编译器生成，避免“配置改了、迁移没改”的漂移。
 *
 * 用法：
 *   pnpm --filter @idp/auth db:sql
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
  type AuthEnv,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
// 默认写回已提交的迁移文件；CI 的 migration diff 通过 SQL_OUTPUT
// 指到临时文件，避免污染工作区。
const outFile =
  process.env.SQL_OUTPUT?.trim() ||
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

const env: AuthEnv = {
  DB: fakeD1 as unknown as D1Database,
  BETTER_AUTH_SECRET: "schema-generation-only-secret-32chars",
  BETTER_AUTH_URL: "https://auth.example.com",
  AUTH_UI_ORIGIN: "https://auth.example.com",
  PAIRWISE_SECRET: "schema-generation-only-pairwise-secret-32chars",
};

const EXPECTED_COMPOSITE_UNIQUE_INDEXES = [
  'create unique index "user_poolId_email_uidx" on "user" ("poolId", "email");',
  'create unique index "user_poolId_username_uidx" on "user" ("poolId", "username");',
  'create unique index "user_poolId_phoneNumber_uidx" on "user" ("poolId", "phoneNumber");',
  'create unique index "account_poolId_providerId_accountId_uidx" on "account" ("poolId", "providerId", "accountId");',
  'create unique index "organization_poolId_slug_uidx" on "organization" ("poolId", "slug");',
  'create unique index "ssoProvider_poolId_providerId_uidx" on "ssoProvider" ("poolId", "providerId");',
  'create unique index "cidSsoTenantBinding_poolId_providerId_uidx" on "cidSsoTenantBinding" ("poolId", "providerId");',
] as const;

const INDEX_UPGRADE_MAP = new Map<string, string>([
  [
    'create index "user_poolId_email_idx" on "user" ("poolId", "email");',
    'create unique index "user_poolId_email_uidx" on "user" ("poolId", "email");',
  ],
  [
    'create index "user_poolId_username_idx" on "user" ("poolId", "username");',
    'create unique index "user_poolId_username_uidx" on "user" ("poolId", "username");',
  ],
  [
    'create index "user_poolId_phoneNumber_idx" on "user" ("poolId", "phoneNumber");',
    'create unique index "user_poolId_phoneNumber_uidx" on "user" ("poolId", "phoneNumber");',
  ],
  [
    'create index "account_poolId_providerId_accountId_idx" on "account" ("poolId", "providerId", "accountId");',
    'create unique index "account_poolId_providerId_accountId_uidx" on "account" ("poolId", "providerId", "accountId");',
  ],
  [
    'create index "organization_poolId_slug_idx" on "organization" ("poolId", "slug");',
    'create unique index "organization_poolId_slug_uidx" on "organization" ("poolId", "slug");',
  ],
  [
    'create index "ssoProvider_poolId_providerId_idx" on "ssoProvider" ("poolId", "providerId");',
    'create unique index "ssoProvider_poolId_providerId_uidx" on "ssoProvider" ("poolId", "providerId");',
  ],
  [
    'create index "cidSsoTenantBinding_poolId_providerId_idx" on "cidSsoTenantBinding" ("poolId", "providerId");',
    'create unique index "cidSsoTenantBinding_poolId_providerId_uidx" on "cidSsoTenantBinding" ("poolId", "providerId");',
  ],
]);

/**
 * 确定性后处理：
 * 移除池隔离表中原本全局唯一的列级 `unique` 约束，并将 `(poolId, ...)` 复合索引升级为
 * `create unique index`，确保同邮箱/用户名/手机号/账号/组织 Slug/SSO 提供商可跨池独立存在。
 */
function postProcessPoolScopedSql(rawSql: string): string {
  const transformed = rawSql
    .split("\n")
    .map((line) => {
      if (line.startsWith('create table "user" ')) {
        return line
          .replace('"email" text not null unique', '"email" text not null')
          .replace('"username" text unique', '"username" text')
          .replace('"phoneNumber" text unique', '"phoneNumber" text');
      }
      if (line.startsWith('create table "organization" ')) {
        return line.replace('"slug" text not null unique', '"slug" text not null');
      }
      if (line.startsWith('create table "ssoProvider" ')) {
        return line.replace('"providerId" text not null unique', '"providerId" text not null');
      }
      return INDEX_UPGRADE_MAP.get(line) ?? line;
    })
    .join("\n");

  for (const expectedIdx of EXPECTED_COMPOSITE_UNIQUE_INDEXES) {
    if (!transformed.includes(expectedIdx)) {
      throw new Error(`Post-processed SQL missing expected composite unique index: ${expectedIdx}`);
    }
  }
  return transformed;
}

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
  const rawSql = await migration.compileMigrations();
  const sql = postProcessPoolScopedSql(rawSql);

  // 内存 SQLite 校验生成的 DDL 可完整无错执行
  const verifyDb = new DatabaseSync(":memory:");
  try {
    verifyDb.exec(sql);
  } finally {
    verifyDb.close();
  }

  const header = `-- 由 packages/auth/scripts/generate-d1-sql.ts 生成，请勿手改。
-- Better Auth schema 以 packages/auth 安装的版本为准（better-auth 1.7.29 + @better-auth/oauth-provider 1.7.29）。
-- 应用：wrangler d1 migrations apply idp-db --remote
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

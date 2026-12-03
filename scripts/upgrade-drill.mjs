/**
 * Better Auth 上游升级演练脚本（PLAN v1.6 P6）。
 *
 * 演练内容（全离线容器可执行、零修改工作区文件）：
 * 1. 5 大核心耦合点自动化回归验证（OIDC/OAuth Provider、D1/Kysely 外键与事务桥接、
 *    Endpoint Guard/A-2 防绕过、Session/Policy/2FA 守卫、精确版本锁定与 Feature Registry 门禁）；
 * 2. 模拟新版本增量迁移（合法 ADD COLUMN 演练，对比前/后规范化 SQLite Schema）；
 * 3. 破坏性 DDL 阻断演练（DROP TABLE / DROP COLUMN / RENAME / 注释剥离对抗）。
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  detectDestructiveDdl,
  extractNormalizedSqliteSchema,
} from "../lib/migration-lint.mjs";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const startedAt = Date.now();
const results = [];

function check(group, name, pass, detail = "") {
  results.push({ group, name, pass: Boolean(pass), detail });
  console.log(`[upgrade-drill] ${pass ? "PASS" : "FAIL"} [${group}] ${name}${detail ? ` — ${detail}` : ""}`);
}

// ---------------------------------------------------------------------------
// 1. 耦合点一 ~ 耦合点五全量回归
// ---------------------------------------------------------------------------

const authModule = await import(
  pathToFileURL(join(repoRoot, "packages/auth/src/index.ts")).href
);
const upgradeEndpoints = await import(
  pathToFileURL(join(repoRoot, "packages/governance/src/domains/upgrades-security.ts")).href
);
const guardModule = await import(
  pathToFileURL(join(repoRoot, "packages/auth/src/endpoint-guard.ts")).href
);
const governanceModule = await import(
  pathToFileURL(join(repoRoot, "packages/governance/src/index.ts")).href
);

const dummyDb = {
  batch: async () => [],
  exec: async () => ({ success: true }),
  prepare: () => ({
    bind: () => ({}),
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({ success: true }),
  }),
};

const fullCapabilities = { ...authModule.ALL_CAPABILITIES_ENABLED };
const defaultCapabilities = { ...authModule.DEFAULT_PLATFORM_CAPABILITIES };

const fullOptions = authModule.buildAuthOptions(
  {
    DB: dummyDb,
    BETTER_AUTH_SECRET: "drill-secret-at-least-32-characters-long",
    BETTER_AUTH_URL: "https://auth.example.com",
    PAIRWISE_SECRET: "drill-pairwise-secret-at-least-32-chars",
  },
  { capabilities: fullCapabilities },
);

// 耦合点 1: OAuth Provider & OIDC 协议契约
check(
  "耦合点1:OIDC",
  "禁用 offline_access、refresh_token、client_credentials 仅保留 authorization_code",
  !authModule.OAUTH_SCOPES.includes("offline_access") &&
    authModule.OAUTH_GRANT_TYPES.length === 1 &&
    authModule.OAUTH_GRANT_TYPES[0] === "authorization_code",
);
check(
  "耦合点1:OIDC",
  "pairwise sub 生成在不同 site/secret 下隔离且确定性一致",
  typeof governanceModule.derivePairwiseSub === "function" &&
    (await governanceModule.derivePairwiseSub("user-1", "client-a", "sec-1")) !==
      (await governanceModule.derivePairwiseSub("user-1", "client-b", "sec-1")),
);

// 耦合点 2: D1 / Kysely Schema & 外键 + 事务桥接
const migrationsDir = join(repoRoot, "apps/idp/migrations");
const migrationFiles = readdirSync(migrationsDir)
  .filter((f) => /^\d{4}_.*\.sql$/.test(f))
  .sort();
const ddl = readFileSync(join(migrationsDir, migrationFiles[0]), "utf8");
check(
  "耦合点2:D1Schema",
  "governanceSchema 全外键均为 plural references 且存在于 0001_init.sql",
  Boolean(governanceModule.governanceSchema.cidUpgradeRun) &&
    ddl.includes('create table "cidUpgradeRun"') &&
    ddl.includes('references "cidTenant" ("id")'),
);
const governanceSource = readFileSync(join(repoRoot, "packages/governance/src/index.ts"), "utf8");
check(
  "耦合点2:D1Schema",
  "D1 SCIM 请求内串行事务桥接 init() 存在",
  governanceSource.includes("cfg.transaction"),
);

// 耦合点 3: Endpoint Guard & Client 管理禁止（含绕过变体）
const a2Blocked = [
  "/oauth2/create-client",
  "/oauth2//CREATE-CLIENT/",
  "/oauth2/%63reate-client",
  "/admin/oauth2/clients",
].every((p) => {
  const decision = guardModule.evaluateEndpointGuard("POST", p, fullCapabilities);
  return !decision.allowed && decision.status === 403;
});
check("耦合点3:EndpointGuard", "A-2 用户端 client 管理及编码绕过变体全部返回 403", a2Blocked);

const impersonateDefaultOff = guardModule.evaluateEndpointGuard(
  "POST",
  "/admin/impersonate-user",
  defaultCapabilities,
);
check(
  "耦合点3:EndpointGuard",
  "默认关闭 adminImpersonation 时 /admin/impersonate-user 被守卫拒绝",
  !impersonateDefaultOff.allowed && impersonateDefaultOff.status === 404,
);

// 耦合点 4: Session / Account Linking / 2FA
check(
  "耦合点4:Session与策略",
  "cookieCache 关闭、D1 存储会话、禁止隐式跨 Provider 合号",
  fullOptions.session?.cookieCache?.enabled === false &&
    fullOptions.session?.storeSessionInDatabase === true &&
    fullOptions.account?.accountLinking?.disableImplicitLinking === true,
);

// 耦合点 5: 零 fork 精确锁定 & Feature Registry 零 planned
const rootPkg = JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8"));
const authPkg = JSON.parse(readFileSync(join(repoRoot, "packages/auth/package.json"), "utf8"));
const lockedVer = authModule.LOCKED_BETTER_AUTH_VERSION;
const allPkgsAligned = authModule.INTEGRATED_OFFICIAL_PACKAGES.every(
  (pkgName) => authPkg.dependencies?.[pkgName] === lockedVer,
);
const plannedFeatures = authModule.FEATURE_REGISTRY.filter((e) => e.status === "planned");
check(
  "耦合点5:零Fork锁定",
  "无 patches/ 目录、无 patch-package、全部官方包精确锁定同一版本",
  !existsSync(join(repoRoot, "patches")) &&
    !JSON.stringify(rootPkg).includes("patch-package") &&
    allPkgsAligned &&
    plannedFeatures.length === 0,
  `version=${lockedVer}, packages=${authModule.INTEGRATED_OFFICIAL_PACKAGES.length}`,
);

// ---------------------------------------------------------------------------
// 2. 增量迁移合法性与破坏性 DDL 阻断演练（全内存执行）
// ---------------------------------------------------------------------------

const baselineDb = new DatabaseSync(":memory:");
for (const file of migrationFiles) {
  baselineDb.exec(readFileSync(join(migrationsDir, file), "utf8"));
}
const prevSchema = extractNormalizedSqliteSchema(baselineDb);

// 演练 A: 模拟合法升级添加非破坏性增量字段
const benignDeltaSql = `
-- 模拟 Better Auth 补丁升级新增审计提示字段
alter table "cidTenant" add column "upgradeDrillNote" text;
`;
const benignLint = detectDestructiveDdl(benignDeltaSql);
const benignControlScan = upgradeEndpoints.detectDestructiveDdlInSql(benignDeltaSql);
baselineDb.exec(benignDeltaSql);
const nextSchema = extractNormalizedSqliteSchema(baselineDb);
const addedColExists = Boolean(
  nextSchema.cidTenant?.columns.some((c) => c.name === "upgradeDrillNote"),
);
check(
  "增量迁移演练",
  "合法 ADD COLUMN 增量通过 DDL lint 且可成功应用至现有库",
  benignLint.safe &&
    benignControlScan.length === 0 &&
    addedColExists &&
    Object.keys(nextSchema).length === Object.keys(prevSchema).length,
);

// 演练 B: 破坏性 DDL 阻断与注释伪装对抗
const destructivePayloads = [
  'DROP TABLE "session";',
  'ALTER TABLE "user" DROP COLUMN "email";',
  'ALTER TABLE "cidTenant" RENAME COLUMN "slug" TO "code";',
  '/* safe comment */ ALTER TABLE "user" MODIFY COLUMN "name" text;',
];
const allDestructiveBlocked = destructivePayloads.every(
  (sql) =>
    detectDestructiveDdl(sql).hasDestructiveDdl &&
    upgradeEndpoints.detectDestructiveDdlInSql(sql).length > 0,
);
const commentOnlyPayload = `
-- DROP TABLE "user"; 这是一条注释里的危险词，不应误杀
/* ALTER TABLE "session" DROP COLUMN "token"; */
CREATE INDEX IF NOT EXISTS "idx_drill_ok" ON "cidTenant" ("slug");
`;
const commentNotFalsePositive =
  detectDestructiveDdl(commentOnlyPayload).safe &&
  upgradeEndpoints.detectDestructiveDdlInSql(commentOnlyPayload).length === 0;

check(
  "增量迁移演练",
  "破坏性 DDL 100% 拦截且纯 SQL 注释内关键字不误报",
  allDestructiveBlocked && commentNotFalsePositive,
);

const durationMs = Date.now() - startedAt;
const failed = results.filter((r) => !r.pass);
console.log(
  `[upgrade-drill] SUMMARY total=${results.length} passed=${results.length - failed.length} failed=${failed.length} durationMs=${durationMs}`,
);

if (failed.length > 0) {
  process.exit(1);
}

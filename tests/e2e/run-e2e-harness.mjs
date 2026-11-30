// Playwright E2E 容器运行环境启动器：
// 1. 生成临时 wrangler.e2e.jsonc（同域托管合并后的 apps/idp/.assets）
// 2. 应用 apps/idp/migrations/0001_init.sql 到本地隔离 D1
// 3. 写入种子管理员用户（真 scrypt 密码哈希）与 Reference RP OAuth Client（SHA-256 base64url secret hash）
// 4. 启动真实 wrangler dev (workerd + D1 + Static Assets) 与 Reference RP HTTP 服务
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(dirname(here));
const assetsDir = join(repoRoot, "apps/idp/.assets");
const migrationsDir = join(repoRoot, "apps/idp/migrations");
const mainEntry = join(repoRoot, "apps/idp/src/index.ts");

const IDP_PORT = Number(process.env.E2E_IDP_PORT || 8787);
const RP_PORT = Number(process.env.E2E_RP_PORT || 8788);
const IDP_URL = `http://127.0.0.1:${IDP_PORT}`;
const RP_URL = `http://127.0.0.1:${RP_PORT}`;

const SEED_USER_ID = "e2e_admin_user_001";
const SEED_EMAIL = process.env.E2E_USER_EMAIL || "admin@example.com";
const SEED_PASSWORD = process.env.E2E_USER_PASSWORD || "AdminPass#2026!";
const SEED_NAME = "E2E 平台管理员";

const RP_CLIENT_ID = process.env.RP_CLIENT_ID || "zeph-reference-rp";
const RP_CLIENT_SECRET = process.env.RP_CLIENT_SECRET || "zeph-reference-rp-secret-for-e2e-only";

if (!existsSync(join(assetsDir, "index.html")) || !existsSync(join(assetsDir, "admin/index.html"))) {
  console.error("[e2e-harness] apps/idp/.assets 不完整，请先运行 pnpm build && node scripts/assemble-assets.mjs");
  process.exit(1);
}

const workDir = await mkdtemp(join(tmpdir(), "zeph-e2e-"));
const persistDir = join(workDir, "state");
const wranglerConfigPath = join(workDir, "wrangler.e2e.jsonc");

const wranglerConfig = {
  name: "zeph-auth-idp-e2e",
  main: mainEntry,
  compatibility_date: "2025-11-18",
  compatibility_flags: ["nodejs_compat"],
  assets: {
    directory: assetsDir,
    binding: "ASSETS",
    not_found_handling: "single-page-application",
    run_worker_first: [
      "/*",
      "!/login",
      "!/consent",
      "!/select-account",
      "!/forgot-password",
      "!/assets/*",
      "!/admin/assets/*",
    ],
  },
  d1_databases: [
    {
      binding: "DB",
      database_name: "zeph-auth-e2e",
      database_id: "00000000-0000-0000-0000-000000000000",
      migrations_dir: migrationsDir,
    },
  ],
  vars: {
    ENVIRONMENT: "dev",
    BETTER_AUTH_URL: IDP_URL,
    BETTER_AUTH_SECRET: "e2e-workerd-high-entropy-secret-92837465!",
    PAIRWISE_SECRET: "e2e-workerd-pairwise-hmac-secret-19283746!",
  },
};

await writeFile(wranglerConfigPath, JSON.stringify(wranglerConfig, null, 2), "utf8");

const wranglerBin = join(repoRoot, "apps/idp/node_modules/.bin/wrangler");
const wranglerEnv = {
  ...process.env,
  CI: "1",
  WRANGLER_SEND_METRICS: "false",
  XDG_CONFIG_HOME: workDir,
};

// 1. 应用 D1 迁移
const migrateRes = spawnSync(
  wranglerBin,
  [
    "d1",
    "migrations",
    "apply",
    "zeph-auth-e2e",
    "--local",
    "--persist-to",
    persistDir,
    "-c",
    wranglerConfigPath,
  ],
  { cwd: repoRoot, env: wranglerEnv, encoding: "utf8" },
);
if (migrateRes.status !== 0) {
  console.error(migrateRes.stdout);
  console.error(migrateRes.stderr);
  await rm(workDir, { recursive: true, force: true });
  process.exit(1);
}

// 2. 定位本地 D1 sqlite 文件并写入种子账号 + Reference RP Client
function findSqliteFile(dir) {
  const entries = readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      const hit = findSqliteFile(full);
      if (hit) return hit;
    } else if (e.isFile() && e.name.endsWith(".sqlite")) {
      return full;
    }
  }
  return null;
}

const sqlitePath = findSqliteFile(persistDir);
if (!sqlitePath) {
  console.error("[e2e-harness] 未找到本地 D1 sqlite 文件");
  await rm(workDir, { recursive: true, force: true });
  process.exit(1);
}

// 动态加载 packages/auth 锁定的 better-auth/crypto hashPassword（真 scrypt）
const cryptoEntry = join(
  repoRoot,
  "packages/auth/node_modules/better-auth/dist/crypto/index.mjs",
);
const { hashPassword } = await import(pathToFileURL(cryptoEntry).href);
const passwordHash = await hashPassword(SEED_PASSWORD);
const hashedClientSecret = createHash("sha256").update(RP_CLIENT_SECRET).digest("base64url");
const nowIso = new Date().toISOString();

const db = new DatabaseSync(sqlitePath);
db.prepare(
  `INSERT INTO "user" ("id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt")
   VALUES (?, ?, ?, 1, NULL, ?, ?)`,
).run(SEED_USER_ID, SEED_NAME, SEED_EMAIL, nowIso, nowIso);

db.prepare(
  `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt")
   VALUES (?, ?, 'credential', ?, ?, ?, ?)`,
).run(randomUUID(), SEED_USER_ID, SEED_USER_ID, passwordHash, nowIso, nowIso);

db.prepare(
  `INSERT INTO "oauthClient" (
     "id", "clientId", "clientSecret", "disabled", "skipConsent", "enableEndSession",
     "subjectType", "scopes", "userId", "createdAt", "updatedAt", "name",
     "redirectUris", "postLogoutRedirectUris", "tokenEndpointAuthMethod",
     "applicationType", "grantTypes", "responseTypes", "requirePKCE"
   ) VALUES (?, ?, ?, 0, 1, 1, 'pairwise', ?, ?, ?, ?, ?, ?, ?, 'client_secret_basic', 'native', ?, ?, 1)`,
).run(
  randomUUID(),
  RP_CLIENT_ID,
  hashedClientSecret,
  JSON.stringify(["openid", "profile", "email"]),
  SEED_USER_ID,
  nowIso,
  nowIso,
  "Reference RP",
  JSON.stringify([`${RP_URL}/callback`]),
  JSON.stringify([`${RP_URL}/logged-out`]),
  JSON.stringify(["authorization_code"]),
  JSON.stringify(["code"]),
);
db.close();

// 3. 启动 wrangler dev（真 workerd + D1 + Static Assets）和 Reference RP
const idpProc = spawn(
  wranglerBin,
  [
    "dev",
    "-c",
    wranglerConfigPath,
    "--ip",
    "127.0.0.1",
    "--port",
    String(IDP_PORT),
    "--local",
    "--persist-to",
    persistDir,
    "--show-interactive-dev-session=false",
  ],
  { cwd: repoRoot, env: wranglerEnv, stdio: ["ignore", "pipe", "pipe"] },
);

const rpProc = spawn(process.execPath, [join(here, "reference-rp.mjs")], {
  cwd: repoRoot,
  env: {
    ...process.env,
    IDP_URL,
    RP_PORT: String(RP_PORT),
    RP_ORIGIN: RP_URL,
    RP_CLIENT_ID,
    RP_CLIENT_SECRET,
  },
  stdio: ["ignore", "pipe", "pipe"],
});

idpProc.stderr.on("data", (d) => process.stderr.write(`[idp] ${d}`));
rpProc.stderr.on("data", (d) => process.stderr.write(`[rp] ${d}`));

async function cleanup() {
  idpProc.kill("SIGTERM");
  rpProc.kill("SIGTERM");
  await rm(workDir, { recursive: true, force: true }).catch(() => {});
}

process.on("SIGINT", async () => {
  await cleanup();
  process.exit(0);
});
process.on("SIGTERM", async () => {
  await cleanup();
  process.exit(0);
});

async function waitForHealth(url, label, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timeout waiting for ${label} at ${url}/health`);
}

try {
  await Promise.all([
    waitForHealth(IDP_URL, "IdP Worker"),
    waitForHealth(RP_URL, "Reference RP"),
  ]);
  console.log(`[e2e-harness] READY — IdP=${IDP_URL}, RP=${RP_URL}`);
} catch (err) {
  console.error("[e2e-harness] FAIL:", err);
  await cleanup();
  process.exit(1);
}

// 保持运行直到父进程（Playwright）终止
await new Promise(() => {});

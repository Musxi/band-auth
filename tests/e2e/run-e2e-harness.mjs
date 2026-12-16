// Playwright E2E 容器运行环境启动器：
// 1. 生成临时 wrangler.e2e.jsonc（同域托管合并后的 apps/idp/.assets）
// 2. 应用并核对 apps/idp/migrations 中的全部 SQL 迁移
// 3. 写入种子管理员用户（真 scrypt 密码哈希）与 Reference RP OAuth Client（SHA-256 base64url secret hash）
// 4. 启动真实 wrangler dev (workerd + D1 + Static Assets) 与 Reference RP HTTP 服务
import { spawn } from "node:child_process";
import { createHash, createHmac, randomUUID } from "node:crypto";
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
const IDP_URL = `http://localhost:${IDP_PORT}`;
const RP_URL = `http://127.0.0.1:${RP_PORT}`;
const RP_LOCALHOST_URL = `http://localhost:${RP_PORT}`;

const SEED_USER_ID = "e2e_admin_user_001";
const SEED_EMAIL = process.env.E2E_USER_EMAIL || "admin@example.com";
const SEED_PASSWORD = process.env.E2E_USER_PASSWORD || "AdminPass#2026!";
const SEED_NAME = "E2E 平台管理员";

const P2_SUPER_ID = "e2e_p2_super_001";
const P2_SUPER_EMAIL = process.env.E2E_P2_SUPER_EMAIL || "p2-super@example.com";
const P2_AUDITOR_ID = "e2e_p2_auditor_001";
const P2_AUDITOR_EMAIL = process.env.E2E_P2_AUDITOR_EMAIL || "auditor@example.com";
const P2_OPERATOR_ID = "e2e_p2_operator_001";
const P2_OPERATOR_EMAIL = process.env.E2E_P2_OPERATOR_EMAIL || "operator@example.com";
const P2_TENANT_ADMIN_ID = "e2e_p2_tenant_admin_001";
const P2_TENANT_ADMIN_EMAIL = process.env.E2E_P2_TENANT_ADMIN_EMAIL || "tenant-admin@example.com";
const P2_SITE_ADMIN_ID = "e2e_p2_site_admin_001";
const P2_SITE_ADMIN_EMAIL = process.env.E2E_P2_SITE_ADMIN_EMAIL || "site-admin@example.com";
const P3_SUPER_ID = "e2e_p3_super_001";
const P3_SUPER_EMAIL = process.env.E2E_P3_SUPER_EMAIL || "p3-super@example.com";
const P4_SUPER_ID = "e2e_p4_super_001";
const P4_SUPER_EMAIL = process.env.E2E_P4_SUPER_EMAIL || "p4-super@example.com";
const P5_SUPER_ID = "e2e_p5_super_001";
const P5_SUPER_EMAIL = process.env.E2E_P5_SUPER_EMAIL || "p5-super@example.com";
const P6_SUPER_A_ID = "e2e_p6_super_a_001";
const P6_SUPER_A_EMAIL = process.env.E2E_P6_SUPER_A_EMAIL || "p6-super-a@example.com";
const P6_SUPER_B_ID = "e2e_p6_super_b_001";
const P6_SUPER_B_EMAIL = process.env.E2E_P6_SUPER_B_EMAIL || "p6-super-b@example.com";
const P5_TARGET_ID = "e2e_p5_target_001";
const P5_TARGET_EMAIL = process.env.E2E_P5_TARGET_EMAIL || "p5-target@example.com";
const P4_USER_ID = "e2e_p4_end_user_001";
const P4_USER_EMAIL = process.env.E2E_P4_USER_EMAIL || "p4-user@example.com";
const P3_USER_ID = "e2e_p3_end_user_001";
const P3_USER_EMAIL = process.env.E2E_P3_USER_EMAIL || "alice-p3@example.com";
const P3_BAN_TARGET_ID = "e2e_p3_ban_target_001";
const P3_BAN_TARGET_EMAIL = process.env.E2E_P3_BAN_TARGET_EMAIL || "target-p3@example.com";
const M6_SUPER_ID = "e2e_m6_super_001";
const M6_SUPER_EMAIL = process.env.E2E_M6_SUPER_EMAIL || "m6-super@example.com";
const M6_WIDGET_SUPER_ID = "e2e_m6_widget_super_001";
const M6_WIDGET_SUPER_EMAIL = process.env.E2E_M6_WIDGET_SUPER_EMAIL || "m6-widget-super@example.com";
const M6_PORTAL_SUPER_ID = "e2e_m6_portal_super_001";
const M6_PORTAL_SUPER_EMAIL = process.env.E2E_M6_PORTAL_SUPER_EMAIL || "m6-portal-super@example.com";
const M6_OWNER_ID = "e2e_m6_owner_001";
const M6_OWNER_EMAIL = process.env.E2E_M6_OWNER_EMAIL || "m6-owner@example.com";
const M6_MEMBER_ID = "e2e_m6_member_001";
const M6_MEMBER_EMAIL = process.env.E2E_M6_MEMBER_EMAIL || "m6-member@example.com";
const MODAL_SUPER_ID = "e2e_modal_super_001";
const MODAL_SUPER_EMAIL = "modal-super@example.com";
const MODAL_FLOW_ID = "e2e_modal_flow_001";
const MODAL_FLOW_EMAIL = "modal-flow@example.com";
const MODAL_MFA_ID = "e2e_modal_mfa_001";
const MODAL_MFA_EMAIL = "modal-mfa@example.com";
const MODAL_PASSKEY_ID = "e2e_modal_passkey_001";
const MODAL_PASSKEY_EMAIL = "modal-passkey@example.com";

const E2E_SECRET = "e2e-workerd-high-entropy-secret-92837465!";
const E2E_PAIRWISE_SECRET = "e2e-workerd-pairwise-hmac-secret-19283746!";

const RP_CLIENT_ID = process.env.RP_CLIENT_ID || "reference-rp";
const RP_CLIENT_SECRET = process.env.RP_CLIENT_SECRET || "reference-rp-secret-for-e2e-only";

if (!existsSync(join(assetsDir, "index.html")) || !existsSync(join(assetsDir, "admin/index.html"))) {
  console.error("[e2e-harness] apps/idp/.assets 不完整，请先运行 pnpm build && node scripts/assemble-assets.mjs");
  process.exit(1);
}

const workDir = await mkdtemp(join(tmpdir(), "idp-e2e-"));
const persistDir = join(workDir, "state");
const wranglerMigrateConfigPath = join(workDir, "wrangler.migrate.jsonc");
const wranglerConfigPath = join(workDir, "wrangler.e2e.jsonc");

const d1Config = [
  {
    binding: "DB",
    database_name: "idp-e2e",
    database_id: "00000000-0000-0000-0000-000000000000",
    migrations_dir: migrationsDir,
  },
];

const wranglerMigrateConfig = {
  name: "idp-e2e",
  compatibility_date: "2025-11-18",
  d1_databases: d1Config,
};

const wranglerConfig = {
  ...wranglerMigrateConfig,
  main: mainEntry,
  compatibility_flags: ["nodejs_compat"],
  assets: {
    directory: assetsDir,
    binding: "ASSETS",
    not_found_handling: "none",
    run_worker_first: ["/*", "!/assets/*", "!/admin/assets/*"],
  },
  vars: {
    ENVIRONMENT: "dev",
    // E2E 全部用例共用一个 workerd 实例且无 cf-connecting-ip，Better Auth 回退单 IP 共享桶；
    // 42 个用例的累计登录会触发 /sign-in/email 10 次/60s 限流造成跨用例假失败，故仅测试环境关闭限流。
    RATE_LIMIT_ENABLED: "false",
    BETTER_AUTH_URL: IDP_URL,
    BETTER_AUTH_SECRET: E2E_SECRET,
    PAIRWISE_SECRET: E2E_PAIRWISE_SECRET,
    PLATFORM_SIGNUP_ENABLED: "true",
    RESEND_API_KEY: "e2e-mock-resend-key",
    MAIL_API_URL: `${RP_URL}/mock-mail/emails`,
    MAIL_FROM: "Band Auth <no-reply@auth.example.com>",
    PLATFORM_CAPABILITIES: JSON.stringify({
      wechatQr: true,
      username: true,
      phoneNumber: true,
      emailOtp: true,
      magicLink: true,
      passkey: true,
      lastLoginMethod: true,
      socialProviders: true,
      anonymous: true,
      adminImpersonation: true,
      organization: true,
      apiKey: true,
      deviceAuthorization: true,
      sso: true,
    }),
    WECHAT_APP_ID: "wx_e2e_app_001",
    WECHAT_APP_SECRET: "wx_e2e_secret_001",
    WECHAT_MOCK_BASE_URL: `${RP_URL}/mock-wechat`,
    SMS_API_URL: `${RP_URL}/mock-sms/send`,
    PASSKEY_RP_ID: "localhost",
    UPGRADE_GITHUB_REPO: "example-org/idp-platform",
    UPGRADE_GITHUB_TOKEN: "mock-e2e-token",
    UPGRADE_COOLDOWN_DAYS: "5",
    UPGRADE_NPM_REGISTRY_URL: `${RP_URL}/mock-npm`,
    UPGRADE_GITHUB_API_URL: `${RP_URL}/mock-github`,
    UPGRADE_OIDC_ISSUER: `${RP_URL}/mock-oidc`,
    UPGRADE_OIDC_JWKS_URL: `${RP_URL}/mock-oidc/.well-known/jwks`,
    UPGRADE_ALLOW_DEV_LOCALHOST: "true",
  },
};

await writeFile(wranglerMigrateConfigPath, JSON.stringify(wranglerMigrateConfig, null, 2), "utf8");
await writeFile(wranglerConfigPath, JSON.stringify(wranglerConfig, null, 2), "utf8");

const wranglerBin = join(repoRoot, "apps/idp/node_modules/.bin/wrangler");
const cleanChildEnv = { ...process.env };
for (const key of ["http_proxy", "https_proxy", "HTTP_PROXY", "HTTPS_PROXY", "all_proxy", "ALL_PROXY"]) {
  delete cleanChildEnv[key];
}
const wranglerEnv = {
  ...cleanChildEnv,
  CI: "1",
  WRANGLER_HIDE_BANNER: "true",
  WRANGLER_SEND_METRICS: "false",
  XDG_CONFIG_HOME: workDir,
};

function findSqliteFile(dir) {
  if (!existsSync(dir)) return null;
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

// Wrangler 会逐份打印成功标记。等命令正常结束后，再按文件名核对已提交的迁移。
async function applyLocalD1Migrations() {
  const expected = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  if (!expected.length) throw new Error(`[e2e-harness] 未找到 SQL 迁移：${migrationsDir}`);

  const timeoutMs = 120_000;
  await new Promise((resolve, reject) => {
    const proc = spawn(
      wranglerBin,
      [
        "d1",
        "migrations",
        "apply",
        "idp-e2e",
        "--local",
        "--persist-to",
        persistDir,
        "-c",
        wranglerMigrateConfigPath,
      ],
      { cwd: repoRoot, env: wranglerEnv, stdio: ["ignore", "pipe", "pipe"] },
    );
    let stdout = "";
    let stderr = "";
    const timeout = setTimeout(() => {
      proc.kill("SIGTERM");
      reject(new Error(`wrangler d1 migrations apply 超时（${timeoutMs} ms）：\n${stdout}\n${stderr}`));
    }, timeoutMs);

    proc.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    proc.stderr.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    proc.once("error", (err) => {
      clearTimeout(timeout);
      reject(new Error(`无法执行 wrangler d1 migrations apply：${err.message}`, { cause: err }));
    });
    proc.once("close", (code, signal) => {
      clearTimeout(timeout);
      if (code === 0 && !signal) {
        resolve();
      } else {
        const reason = signal ? `signal=${signal}` : `exit=${code}`;
        reject(new Error(`wrangler d1 migrations apply 失败 (${reason})：\n${stdout}\n${stderr}`));
      }
    });
  });

  const path = findSqliteFile(persistDir);
  if (!path) throw new Error(`[e2e-harness] 未找到本地 D1 sqlite 文件：${persistDir}`);
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const applied = new Set(db.prepare("SELECT name FROM d1_migrations").all().map((row) => row.name));
    const missing = expected.filter((name) => !applied.has(name));
    if (missing.length) {
      throw new Error(`d1_migrations 缺少：${missing.join(", ")}`);
    }
  } finally {
    db.close();
  }
  console.log(`[e2e-harness] 本地 D1 已核对 ${expected.length} 份迁移：${expected.join(", ")}`);
  return path;
}

let sqlitePath;
try {
  sqlitePath = await applyLocalD1Migrations();
} catch (err) {
  console.error("[e2e-harness] 本地 D1 迁移失败：", err instanceof Error ? err.message : String(err));
  await rm(workDir, { recursive: true, force: true });
  process.exit(1);
}

// 2. 在已核对迁移的本地 D1 中写入种子账号 + Reference RP Client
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
const seedUsers = [
  { id: SEED_USER_ID, name: SEED_NAME, email: SEED_EMAIL, role: "super_admin" },
  { id: P2_SUPER_ID, name: "P2 超级管理员", email: P2_SUPER_EMAIL, role: "super_admin" },
  { id: P2_AUDITOR_ID, name: "P2 只读审计员", email: P2_AUDITOR_EMAIL, role: "auditor" },
  { id: P2_OPERATOR_ID, name: "P2 运维专员", email: P2_OPERATOR_EMAIL, role: "operator" },
  { id: P2_TENANT_ADMIN_ID, name: "P2 租户管理员", email: P2_TENANT_ADMIN_EMAIL, role: "user" },
  { id: P2_SITE_ADMIN_ID, name: "P2 站点管理员", email: P2_SITE_ADMIN_EMAIL, role: "user" },
  { id: P3_SUPER_ID, name: "P3 超级管理员", email: P3_SUPER_EMAIL, role: "super_admin" },
  { id: P4_SUPER_ID, name: "P4 超级管理员", email: P4_SUPER_EMAIL, role: "super_admin" },
  { id: P5_SUPER_ID, name: "P5 超级管理员", email: P5_SUPER_EMAIL, role: "super_admin" },
  { id: P6_SUPER_A_ID, name: "P6 升级发起超管 A", email: P6_SUPER_A_EMAIL, role: "super_admin" },
  { id: P6_SUPER_B_ID, name: "P6 升级审批超管 B", email: P6_SUPER_B_EMAIL, role: "super_admin" },
  { id: P5_TARGET_ID, name: "P5 冒充目标用户", email: P5_TARGET_EMAIL, role: "user" },
  { id: P4_USER_ID, name: "P4 普通用户", email: P4_USER_EMAIL, role: "user" },
  { id: P3_USER_ID, name: "Alice P3 用户", email: P3_USER_EMAIL, role: "user" },
  { id: P3_BAN_TARGET_ID, name: "待治理用户 Target", email: P3_BAN_TARGET_EMAIL, role: "user" },
  { id: M6_SUPER_ID, name: "M6 全栈验收超管", email: M6_SUPER_EMAIL, role: "super_admin" },
  { id: M6_WIDGET_SUPER_ID, name: "M6 Widget 独立超管", email: M6_WIDGET_SUPER_EMAIL, role: "super_admin" },
  { id: M6_PORTAL_SUPER_ID, name: "M6 门户验收超管", email: M6_PORTAL_SUPER_EMAIL, role: "super_admin" },
  { id: M6_OWNER_ID, name: "M6 组织负责人", email: M6_OWNER_EMAIL, role: "user" },
  { id: M6_MEMBER_ID, name: "M6 组织受邀成员", email: M6_MEMBER_EMAIL, role: "user" },
  { id: MODAL_SUPER_ID, name: "Modal 验收超管", email: MODAL_SUPER_EMAIL, role: "super_admin" },
  { id: MODAL_FLOW_ID, name: "Modal 流程验收用户", email: MODAL_FLOW_EMAIL, role: "user" },
  { id: MODAL_MFA_ID, name: "Modal MFA 验收用户", email: MODAL_MFA_EMAIL, role: "user" },
  { id: MODAL_PASSKEY_ID, name: "Modal Passkey 验收用户", email: MODAL_PASSKEY_EMAIL, role: "user" },
];

for (const u of seedUsers) {
  db.prepare(
    `INSERT INTO "user" ("id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt", "role", "banned", "twoFactorEnabled", "poolId")
     VALUES (?, ?, ?, 1, NULL, ?, ?, ?, 0, 0, 'platform')`,
  ).run(u.id, u.name, u.email, nowIso, nowIso, u.role);

  db.prepare(
    `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "password", "createdAt", "updatedAt", "poolId")
     VALUES (?, ?, 'credential', ?, ?, ?, ?, 'platform')`,
  ).run(randomUUID(), u.id, u.id, passwordHash, nowIso, nowIso);
}

db.prepare(
  `INSERT INTO "oauthClient" (
     "id", "clientId", "clientSecret", "disabled", "skipConsent", "enableEndSession",
     "subjectType", "scopes", "userId", "createdAt", "updatedAt", "name",
     "redirectUris", "postLogoutRedirectUris", "backchannelLogoutUri", "tokenEndpointAuthMethod",
     "applicationType", "grantTypes", "responseTypes", "requirePKCE", "poolId"
   ) VALUES (?, ?, ?, 0, 1, 1, 'pairwise', ?, ?, ?, ?, ?, ?, ?, ?, 'client_secret_basic', 'native', ?, ?, 1, 'platform')`,
).run(
  randomUUID(),
  RP_CLIENT_ID,
  hashedClientSecret,
  JSON.stringify(["openid", "profile", "email"]),
  SEED_USER_ID,
  nowIso,
  nowIso,
  "Reference RP",
  JSON.stringify([`${RP_URL}/callback`, `${RP_URL}/api/auth/callback`, `${RP_LOCALHOST_URL}/api/auth/callback`]),
  JSON.stringify([`${RP_URL}/logged-out`, `${RP_LOCALHOST_URL}/web-modal`]),
  `${RP_URL}/backchannel-logout`,
  JSON.stringify(["authorization_code"]),
  JSON.stringify(["code"]),
);

// 预置默认示范租户与 Reference RP 站点元数据（供管理后台 P1/P2 开箱展示）
const demoTenantId = "ten_e2e_demo_001";
const demoPoolId = "pool_e2e_demo_default";
const demoSiteId = "site_e2e_ref_rp_001";
db.prepare(
  `INSERT INTO "cidTenant" ("id", "name", "slug", "status", "createdBy", "createdAt", "updatedAt")
   VALUES (?, '平台示范租户', 'demo-tenant', 'active', ?, ?, ?)`,
).run(demoTenantId, SEED_USER_ID, nowIso, nowIso);

db.prepare(
  `INSERT INTO "cidUserPool" (
     "id", "tenantId", "slug", "name", "isDefault", "signupEnabled", "subScope",
     "loginMethodsJson", "brandingJson", "capabilitiesJson", "smsGatewayJson", "createdAt", "updatedAt"
   ) VALUES ('platform', ?, 'platform', '平台内置用户池', 0, 1, 'platform', NULL, NULL, NULL, NULL, ?, ?)`,
).run(demoTenantId, nowIso, nowIso);

db.prepare(
  `INSERT INTO "cidUserPool" (
     "id", "tenantId", "slug", "name", "isDefault", "signupEnabled", "subScope",
     "loginMethodsJson", "brandingJson", "capabilitiesJson", "smsGatewayJson", "createdAt", "updatedAt"
   ) VALUES (?, ?, 'default', '默认用户池', 1, 1, 'tenant', NULL, NULL, ?, NULL, ?, ?)`,
).run(
  demoPoolId,
  demoTenantId,
  JSON.stringify({
    organization: true,
    apiKey: true,
    deviceAuthorization: true,
    sso: true,
    passkey: true,
    phoneNumber: true,
    emailOtp: true,
    magicLink: true,
    username: true,
    socialProviders: true,
    anonymous: true,
    lastLoginMethod: true,
  }),
  nowIso,
  nowIso,
);

db.prepare(
  `INSERT INTO "cidTenantPolicy" ("id", "tenantId", "loginMethodsJson", "requireRealEmail", "sessionTtl", "claimPolicyJson", "silentSso", "subScope", "updatedBy", "updatedAt")
   VALUES (?, ?, NULL, 0, 900, NULL, 'off', 'tenant', ?, ?)`,
).run(randomUUID(), demoTenantId, SEED_USER_ID, nowIso);

db.prepare(
  `INSERT INTO "cidTenantSite" (
     "id", "tenantId", "poolId", "clientId", "displayName", "status", "subStrategy",
     "allowlistedRedirectHosts", "domain", "allowedCorsOriginsJson", "m2mScopesJson",
     "verified", "requireRealEmail", "introspectionMode", "siteUrl", "createdAt", "updatedAt"
   ) VALUES (?, ?, 'platform', ?, '参考 RP（协议验收站点）', 'active', 'pairwise', ?, ?, ?, ?, 1, 0, 'off', ?, ?, ?)`,
).run(
  demoSiteId,
  demoTenantId,
  RP_CLIENT_ID,
  JSON.stringify([`127.0.0.1:${RP_PORT}`, `localhost:${RP_PORT}`]),
  `127.0.0.1:${RP_PORT}`,
  JSON.stringify([RP_URL, RP_LOCALHOST_URL, "http://127.0.0.1:8790", "http://localhost:8790"]),
  JSON.stringify([
    "users:read",
    "users:manage",
    "widgets:issue",
    "webhooks:manage",
  ]),
  "https://app.example.test",
  nowIso,
  nowIso,
);

db.prepare(
  `INSERT INTO "cidSitePolicy" ("id", "siteId", "loginMethodsJson", "redirectUris", "silentSso", "subScope", "updatedBy", "updatedAt")
   VALUES (?, ?, NULL, ?, NULL, NULL, ?, ?)`,
).run(
  randomUUID(),
  demoSiteId,
  JSON.stringify([`${RP_URL}/callback`, `${RP_URL}/api/auth/callback`, `${RP_LOCALHOST_URL}/api/auth/callback`]),
  SEED_USER_ID,
  nowIso,
);

db.prepare(
  `INSERT INTO "cidSiteGrant" ("id", "siteId", "userId", "status", "grantedAt")
   VALUES (?, ?, ?, 'active', ?)`,
).run(randomUUID(), demoSiteId, SEED_USER_ID, nowIso);

// 授予 P2_TENANT_ADMIN_ID 对示范租户的 tenant_admin 权限（P2 尾项收口：tenant_admin 独立浏览器视角验收）
db.prepare(
  `INSERT INTO "cidTenantAdmin" ("id", "tenantId", "siteId", "userId", "role", "grantedBy", "revokedAt", "createdAt")
   VALUES (?, ?, NULL, ?, 'tenant_admin', ?, NULL, ?)`,
).run(randomUUID(), demoTenantId, P2_TENANT_ADMIN_ID, SEED_USER_ID, nowIso);

// 授予 P2_SITE_ADMIN_ID 对示范站点的 site_admin 权限（用于浏览器端非平台管理员视角验收）
db.prepare(
  `INSERT INTO "cidTenantAdmin" ("id", "tenantId", "siteId", "userId", "role", "grantedBy", "revokedAt", "createdAt")
   VALUES (?, ?, ?, ?, 'site_admin', ?, NULL, ?)`,
).run(randomUUID(), demoTenantId, demoSiteId, P2_SITE_ADMIN_ID, SEED_USER_ID, nowIso);

db.prepare(
  `INSERT INTO "cidClientAdminGrant" ("id", "clientId", "userId", "grantedBy", "visibleFieldsJson", "revokedAt")
   VALUES (?, ?, ?, ?, NULL, NULL)`,
).run(randomUUID(), RP_CLIENT_ID, P2_SITE_ADMIN_ID, SEED_USER_ID);

// P3 种子数据：为 Alice P3 预置示范租户成员关系与 Reference RP 授权，为后台预置 1 条死信 outbox 与 1 条真实墓碑
db.prepare(
  `INSERT INTO "cidTenantMembership" ("id", "tenantId", "userId", "status", "joinedAt", "removedAt")
   VALUES (?, ?, ?, 'active', ?, NULL), (?, ?, ?, 'active', ?, NULL)`,
).run(randomUUID(), demoTenantId, P3_USER_ID, nowIso, randomUUID(), demoTenantId, P3_BAN_TARGET_ID, nowIso);

db.prepare(
  `INSERT INTO "cidSiteGrant" ("id", "siteId", "userId", "status", "grantedAt")
   VALUES (?, ?, ?, 'active', ?), (?, ?, ?, 'active', ?)`,
).run(randomUUID(), demoSiteId, P3_USER_ID, nowIso, randomUUID(), demoSiteId, P3_BAN_TARGET_ID, nowIso);

db.prepare(
  `INSERT INTO "cidEventOutbox" ("id", "eventType", "clientId", "payloadJson", "attempts", "nextAttemptAt", "status", "createdAt")
   VALUES ('evt_e2e_dead_letter_001', 'account_banned', ?, ?, 4, ?, 'dead_letter', ?)`,
).run(
  RP_CLIENT_ID,
  JSON.stringify({ userId: P3_BAN_TARGET_ID, reason: "e2e_dead_letter_seed" }),
  nowIso,
  nowIso,
);

db.prepare(
  `INSERT INTO "cidEventReceipt" ("id", "outboxId", "clientId", "status", "latencyMs", "receivedAt")
   VALUES ('rcp_e2e_dead_001', 'evt_e2e_dead_letter_001', ?, 'http_503', 320, ?)`,
).run(RP_CLIENT_ID, nowIso);

const seededTombstoneEmail = "deleted-seed@example.com";
const seededTombstoneHmac = createHmac("sha256", `idp-tombstone:${E2E_SECRET}`)
  .update(`email:${seededTombstoneEmail}`)
  .digest("hex");
const expires365Iso = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
db.prepare(
  `INSERT INTO "cidDeletedIdentityTombstone" ("id", "poolId", "identifierType", "identifierHmac", "createdAt", "expiresAt")
   VALUES ('tmb_e2e_seed_001', 'platform', 'email', ?, ?, ?)`,
).run(seededTombstoneHmac, nowIso, expires365Iso);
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
    ...cleanChildEnv,
    IDP_URL,
    RP_PORT: String(RP_PORT),
    RP_ORIGIN: RP_URL,
    RP_CLIENT_ID,
    RP_CLIENT_SECRET,
  },
  stdio: ["ignore", "pipe", "pipe"],
});

idpProc.stdout.resume();
rpProc.stdout.resume();
idpProc.stderr.on("data", (d) => process.stderr.write(`[idp] ${d}`));
rpProc.stderr.on("data", (d) => process.stderr.write(`[rp] ${d}`));

async function cleanup() {
  idpProc.kill("SIGTERM");
  rpProc.kill("SIGTERM");
  await rm(workDir, { recursive: true, force: true }).catch((err) => {
    console.warn("[e2e-harness] 清理临时目录失败：", err);
  });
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
  let lastError;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${url}/health`);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`timeout waiting for ${label} at ${url}/health: ${lastError}`);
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

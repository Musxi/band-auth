// Staging / CI 冒烟脚本。
//
// --offline：不访问网络、不需要 secrets，验证仓库结构与关键契约文件。
// 默认：读取 SMOKE_BASE_URL 对 staging 做只读健康检查与 discovery 校验。
//
// 接入 CI：见 .github/workflows/ci.yml 的 "Offline smoke" 步骤。
import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const offline = process.argv.includes("--offline");
const checks = [];

function check(name, condition, detail = "") {
  checks.push({ name, ok: Boolean(condition), detail });
}

async function exists(relativePath) {
  try {
    await stat(join(repoRoot, relativePath));
    return true;
  } catch {
    return false;
  }
}

// ---------- 离线结构检查 ----------
check("迁移文件存在", await exists("apps/idp/migrations/0001_init.sql"));
check("CI workflow 存在", await exists(".github/workflows/ci.yml"));
check("Renovate 配置存在", await exists("renovate.json"));
check("契约包存在", await exists("packages/contracts/src/index.ts"));
check("自有插件存在", await exists("packages/zeph-auth-plugin/src/index.ts"));

const migration = await readFile(join(repoRoot, "apps/idp/migrations/0001_init.sql"), "utf8");
for (const table of [
  "user", "session", "oauthClient", "oauthConsent", "jwks",
  "cidTenant", "cidTenantSite", "cidTenantMembership", "cidSiteGrant",
  "cidTenantPolicy", "cidSitePolicy",
]) {
  check(`迁移含表 ${table}`, migration.includes(`create table "${table}"`));
}
check("迁移不含已合并的 cidSiteRegistry 表", !migration.includes('create table "cidSiteRegistry"'));
const siteRow = migration.split("\n").find((line) => line.startsWith('create table "cidTenantSite" (')) ?? "";
for (const field of ["subStrategy", "allowlistedRedirectHosts", "deletedAt"]) {
  check(`cidTenantSite 含 ${field}`, siteRow.includes(`"${field}"`));
}

// UserInfo 契约语义：合成邮箱时省略 email，不返回 user_id。
// （DDL 里的 userId 是外键，不是 claim，不能用 SQL 文本代替契约检查。）
const contracts = await readFile(join(repoRoot, "packages/contracts/src/index.ts"), "utf8");
const userInfoBlock = contracts.match(/export interface UserInfo \{([\s\S]*?)\n\}/)?.[1] ?? "";
check(
  "UserInfo 契约不暴露 user_id",
  userInfoBlock.length > 0 && !/\buser_id\b/.test(userInfoBlock),
  "pairwise 决策：user_id 永不作为独立 claim",
);

const ci = await readFile(join(repoRoot, ".github/workflows/ci.yml"), "utf8");
for (const step of [
  "pnpm install --frozen-lockfile",
  "pnpm typecheck",
  "pnpm build",
  "check-guardrails.mjs",
  "check-migration.mjs",
  "smoke.mjs",
]) {
  check(`CI 含 ${step}`, ci.includes(step));
}

// ---------- 在线 staging 检查 ----------
if (!offline) {
  const base = process.env.SMOKE_BASE_URL?.replace(/\/$/, "");
  if (!base) {
    console.error("[smoke] 缺少 SMOKE_BASE_URL；在线模式无法继续。");
    process.exit(1);
  }

  const probe = async (path, label, validate) => {
    try {
      const response = await fetch(`${base}${path}`, {
        signal: AbortSignal.timeout(10_000),
        redirect: "manual",
      });
      const body = await response.text();
      check(label, response.status === 200 && validate(body), `HTTP ${response.status}`);
    } catch (error) {
      check(label, false, String(error));
    }
  };

  await probe("/health", "staging /health", (body) => {
    try {
      return JSON.parse(body).ok === true;
    } catch {
      return false;
    }
  });
  await probe("/.well-known/openid-configuration", "staging discovery", (body) => {
    try {
      const doc = JSON.parse(body);
      return typeof doc.issuer === "string" && typeof doc.jwks_uri === "string";
    } catch {
      return false;
    }
  });
}

// ---------- 输出 ----------
let failed = 0;
for (const item of checks) {
  const mark = item.ok ? "PASS" : "FAIL";
  if (!item.ok) failed++;
  console.log(`[smoke] ${mark} ${item.name}${item.detail ? ` — ${item.detail}` : ""}`);
}
console.log(`[smoke] ${checks.length - failed}/${checks.length} passed`);
process.exit(failed ? 1 : 0);

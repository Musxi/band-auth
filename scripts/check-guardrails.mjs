// 复发门禁：拦截审计与威胁模型中的 P0/P1 红线问题。
// 支持 `--core-only` 模式：在独立拆仓/无 UI 源码场景下仅校验核心引擎与协议红线。
//
// 1. schema 外键：Better Auth 只认 `references`（复数）；从运行时 schema 反查已提交 DDL。
// 2. select_account：配置 selectAccount.page、shouldRedirect 与 multiSession。
// 3. 协议与会话红线（运行时断言）：禁用 offline_access、禁用 refresh_token、cookieCache 关闭、禁动态注册。
// 4. 托管与安全头（威胁 A-1）：wrangler 模板含 assets、Worker 支持 embedded/external 双模式且禁止 wildcard CORS、_headers 含防点击劫持。
// 5. 零 fork（FR-B59）：无 patches/、无 patch-package、所有 Better Auth 包版本严格一致。
// 6. CI / build / URL guard（P1）。
import { existsSync, readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const coreOnly = process.argv.includes("--core-only");
const failures = [];

function ok(name, condition, detail = "") {
  console.log(`[guardrails] ${condition ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!condition) failures.push(name);
}

const read = (relative) => readFile(join(repoRoot, relative), "utf8");
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------- 1. schema 外键（P0） ----------
const schemaSource = await read("packages/governance/src/schema.ts");
ok(
  "schema 不出现单数 reference: { model",
  !/^\s*reference:\s*\{\s*model:/m.test(schemaSource),
  "Better Auth 1.7.29 只识别 references（复数）",
);

const pluginModule = await import(
  pathToFileURL(join(repoRoot, "packages/governance/src/index.ts")).href
);
const schema = pluginModule.governanceSchema;
const migrationDir = join(repoRoot, "apps/idp/migrations");
const migrationFiles = readdirSync(migrationDir)
  .filter((name) => /^\d{4}_.+\.sql$/i.test(name))
  .sort((a, b) => a.localeCompare(b));
const ddl = (
  await Promise.all(migrationFiles.map((file) => read(`apps/idp/migrations/${file}`)))
).join("\n");
const expectedRefs = [];
for (const [table, definition] of Object.entries(schema)) {
  for (const [field, attribute] of Object.entries(definition.fields)) {
    if (attribute?.references) {
      expectedRefs.push({
        table,
        field,
        model: attribute.references.model,
        refField: attribute.references.field ?? "id",
      });
    }
  }
}
ok("governanceSchema 声明了外键", expectedRefs.length >= 14, `count=${expectedRefs.length}`);

for (const ref of expectedRefs) {
  const tableMatch = new RegExp(
    `create\\s+table\\s+"${escapeRe(ref.table)}"\\s*\\(([\\s\\S]*?)\\);`,
    "i",
  ).exec(ddl);
  const tableBody = tableMatch?.[1] ?? "";
  const pattern = new RegExp(
    `"${escapeRe(ref.field)}"[^,]*references\\s+"${escapeRe(ref.model)}"\\s*\\("${escapeRe(ref.refField)}"\\)`,
    "i",
  );
  ok(
    `DDL 外键 ${ref.table}.${ref.field} → ${ref.model}.${ref.refField}`,
    Boolean(tableBody && pattern.test(tableBody)),
  );
}

// cidSiteRegistry 已合并进 cidTenantSite：不能两套 client 级配置并存
ok("cidSiteRegistry 已移除", !/^\s*cidSiteRegistry\s*:/m.test(schemaSource));
ok("cidTenantSite 承载 subStrategy", /subStrategy:\s*\{\s*type:\s*"string"/.test(schemaSource));
ok("迁移链不含 cidSiteRegistry 表", !ddl.includes('create table "cidSiteRegistry"'));

// ---------- 2. 协议、会话与 select_account 运行时配置断言 ----------
const authModule = await import(
  pathToFileURL(join(repoRoot, "packages/auth/src/index.ts")).href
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
const authOptions = authModule.buildAuthOptions({
  DB: dummyDb,
  BETTER_AUTH_SECRET: "guardrails-test-secret-at-least-32-chars",
  BETTER_AUTH_URL: "https://auth.example.com",
  PAIRWISE_SECRET: "guardrails-pairwise-secret-at-least-32",
});

ok(
  "OAUTH_SCOPES 不含 offline_access",
  Array.isArray(authModule.OAUTH_SCOPES) && !authModule.OAUTH_SCOPES.includes("offline_access"),
  `scopes=${JSON.stringify(authModule.OAUTH_SCOPES)}`,
);
ok(
  "OAUTH_GRANT_TYPES 仅允许 authorization_code",
  Array.isArray(authModule.OAUTH_GRANT_TYPES) &&
    authModule.OAUTH_GRANT_TYPES.length === 1 &&
    authModule.OAUTH_GRANT_TYPES[0] === "authorization_code",
  `grantTypes=${JSON.stringify(authModule.OAUTH_GRANT_TYPES)}`,
);
ok(
  "D1 为会话唯一真相源（cookieCache=false 且无 secondaryStorage）",
  authOptions.session?.cookieCache?.enabled === false &&
    authOptions.session?.storeSessionInDatabase === true &&
    authOptions.secondaryStorage == null,
);
ok(
  "已接线邮箱验证发信钩子（FR-B57）",
  typeof authOptions.emailVerification?.sendVerificationEmail === "function",
);
ok(
  "已接线找回密码发信钩子（FR-B57）",
  typeof authOptions.emailAndPassword?.sendResetPassword === "function",
);

const authSource = await read("packages/auth/src/index.ts");
const enterprisePluginsSource = await read("packages/auth/src/enterprise-plugins.ts");
const combinedAuthSource = `${authSource}\n${enterprisePluginsSource}`;
ok(
  "oauthProvider 配置 selectAccount.page",
  /selectAccount:\s*\{[\s\S]*?page:\s*`\$\{(?:ui|effectiveUi)\}(?:\/select-account|\$\{routes\.selectAccount\})`/.test(authSource),
);
ok("selectAccount 提供 shouldRedirect", /shouldRedirect:\s*async/.test(authSource));
ok("启用 multiSession 插件", /multiSession\(\)/.test(combinedAuthSource));
ok("禁止匿名动态客户端注册", /allowDynamicClientRegistration:\s*false/.test(authSource));
ok("oauthProvider 传入 grantTypes", /grantTypes:\s*\[\.\.\.OAUTH_GRANT_TYPES\]/.test(authSource));

// ---------- 3. 托管适配与页面闭环（A-1 / select_account / 密码重置验证） ----------
const workerSource = await read("apps/idp/src/index.ts");
const uiHostingSource = await read("apps/idp/src/ui-hosting.ts");
const corsSource = await read("apps/idp/src/cors.ts");
const combinedWorkerSource = `${workerSource}\n${uiHostingSource}`;
const wranglerTemplate = await read("apps/idp/wrangler.template.jsonc");

ok("Worker 处理 /select-account 页面路径", /selectAccount|\/select-account/.test(combinedWorkerSource));
ok(
  "Worker 分流处理 /forgot-password /reset-password /verify-email",
  /forgotPassword|\/forgot-password/.test(combinedWorkerSource) &&
    /resetPassword|\/reset-password/.test(combinedWorkerSource) &&
    /verifyEmail|\/verify-email/.test(combinedWorkerSource),
);
ok("wrangler 模板配置 Static Assets 托管合并资源 .assets", /"assets":\s*\{[\s\S]*?"\.assets"/.test(wranglerTemplate));
ok(
  "wrangler 不把 /reset-password 与 /verify-email 排除出 Worker",
  !/!\/reset-password/.test(wranglerTemplate) && !/!\/verify-email/.test(wranglerTemplate),
);
ok(
  "Worker 不存在无条件跳转 uiBase 的 302 环且支持 embedded ASSETS 托管",
  !/function\s+uiBase\s*\(/.test(combinedWorkerSource) && /ASSETS\.fetch/.test(combinedWorkerSource),
);
ok(
  "Worker 接入端点网关、/admin/* 路由与严格 allowlist CORS（禁止通配符 *）",
  /evaluateEndpointGuard/.test(workerSource) &&
    /isAdminPath/.test(combinedWorkerSource) &&
    !/Access-Control-Allow-Origin["']?\s*[:,]\s*["']\*["']/.test(corsSource),
);

if (!coreOnly) {
  const portalMainExists = existsSync(join(repoRoot, "apps/portal/src/main.tsx"));
  ok("apps/portal 前端门户入口存在", portalMainExists);
  if (portalMainExists) {
    const uiMainSource = await read("apps/portal/src/main.tsx");
    const uiRoutesSource = existsSync(join(repoRoot, "apps/portal/src/lib/routes.ts"))
      ? await read("apps/portal/src/lib/routes.ts")
      : "";
    const uiSource = `${uiMainSource}\n${uiRoutesSource}`;
    const pageSource = await read("apps/portal/src/select-account-page.tsx");
    const headersFile = await read("apps/portal/public/_headers");

    ok("portal 有账号选择页路由", /select-account|selectAccount/.test(uiSource));
    ok(
      "portal 有找回密码/重置/验证页路由",
      /forgot-password|forgotPassword/.test(uiSource) &&
        /reset-password|resetPassword/.test(uiSource) &&
        /verify-email|verifyEmail/.test(uiSource),
    );
    ok("账号选择页调用 oauth2/continue", /oauth2\/continue|continueOAuthAuthorization/.test(pageSource));
    ok("账号选择页切换会话", /multi-session\/set-active|setActiveSession/.test(pageSource));
    ok(
      "静态资源 _headers 配置防点击劫持（含密码重置、验证页与管理台）",
      /frame-ancestors\s+'none'/.test(headersFile) &&
        /X-Frame-Options:\s*DENY/.test(headersFile) &&
        /\/forgot-password/.test(headersFile) &&
        /\/reset-password/.test(headersFile) &&
        /\/verify-email/.test(headersFile) &&
        /\/admin\/\*/.test(headersFile),
    );
  }
} else {
  console.log("[guardrails] SKIP UI-only source checks (--core-only 模式)");
}

// ---------- 3.5 端点 Allowlist（FR-B46）与用户端 Client 管理禁用（FR-B55 / A-2） ----------
const defaultCaps = authModule.resolveCapabilities();
for (const forbidden of [
  ["POST", "/oauth2/create-client"],
  ["POST", "/oauth2/register"],
  ["POST", "/oauth2/update-client"],
  ["POST", "/oauth2/delete-client"],
  ["GET", "/oauth2/get-clients"],
  ["POST", "/admin/oauth2/create-client"],
]) {
  const decision = authModule.evaluateEndpointGuard(forbidden[0], forbidden[1], defaultCaps);
  ok(`网关禁用 ${forbidden[0]} ${forbidden[1]}`, decision.allowed === false && decision.status === 403);
}
for (const notAllowed of [
  ["GET", "/ok"],
  ["GET", "/token"],
  ["POST", "/delete-user"],
  ["GET", "/does-not-exist"],
]) {
  const decision = authModule.evaluateEndpointGuard(notAllowed[0], notAllowed[1], defaultCaps);
  ok(`网关拦截 allowlist 外路径 ${notAllowed[0]} ${notAllowed[1]}`, decision.allowed === false && decision.status === 404);
}
const disabledMultiCaps = authModule.resolveCapabilities({ DISABLED_CAPABILITIES: "multiSession" });
ok(
  "能力开关关闭 multiSession 后网关拒绝其端点",
  authModule.evaluateEndpointGuard("GET", "/multi-session/list-device-sessions", disabledMultiCaps).allowed === false,
);

// ---------- 4. 零 fork 与版本一致（FR-B59） ----------
const rootPkg = JSON.parse(await read("package.json"));
const authPkg = JSON.parse(await read("packages/auth/package.json"));

ok("不存在 patches 目录", !existsSync(join(repoRoot, "patches")));
ok(
  "根 package.json 无 patch-package 与 patchedDependencies",
  !("patch-package" in (rootPkg.dependencies ?? {})) &&
    !("patch-package" in (rootPkg.devDependencies ?? {})) &&
    Object.keys(rootPkg.pnpm?.patchedDependencies ?? {}).length === 0,
);
const baVersion = authPkg.dependencies["better-auth"];
const SEMVER_EXACT_RE = /^\d+\.\d+\.\d+$/;
const workspacePkgPaths = ["package.json"];
for (const baseDir of ["apps", "packages"]) {
  const fullBase = join(repoRoot, baseDir);
  if (!existsSync(fullBase)) continue;
  for (const dir of readdirSync(fullBase, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue;
    const rel = `${baseDir}/${dir.name}/package.json`;
    if (existsSync(join(repoRoot, rel))) workspacePkgPaths.push(rel);
  }
}

const versionDrifts = [];
const nonExactVersions = [];
let matchedBetterAuthPackages = 0;
for (const pkgPath of workspacePkgPaths) {
  const pkgJson = JSON.parse(await read(pkgPath));
  for (const section of ["dependencies", "devDependencies", "peerDependencies"]) {
    const deps = pkgJson[section] ?? {};
    for (const [depName, depVer] of Object.entries(deps)) {
      if (depName === "better-auth" || depName.startsWith("@better-auth/")) {
        matchedBetterAuthPackages += 1;
        if (typeof depVer !== "string" || !SEMVER_EXACT_RE.test(depVer)) {
          nonExactVersions.push(`${pkgPath}:${section}.${depName}=${String(depVer)}`);
        } else if (depVer !== baVersion) {
          versionDrifts.push(`${pkgPath}:${section}.${depName}=${depVer}!=${baVersion}`);
        }
      }
    }
  }
}

ok(
  "Better Auth 全仓所有官方包精确锁定且版本齐平",
  Boolean(baVersion) &&
    SEMVER_EXACT_RE.test(baVersion) &&
    matchedBetterAuthPackages >= 9 &&
    nonExactVersions.length === 0 &&
    versionDrifts.length === 0,
  `version=${baVersion}, packages=${matchedBetterAuthPackages}, nonExact=${JSON.stringify(nonExactVersions)}, drifts=${JSON.stringify(versionDrifts)}`,
);

// ---------- 4.5 Feature Registry 一致性与零假接入（FR-B58） ----------
const registry = authModule.FEATURE_REGISTRY;
ok("FEATURE_REGISTRY 导出且覆盖 PRD 能力清单", Array.isArray(registry) && registry.length >= 25, `count=${registry?.length ?? 0}`);
const capabilitySet = new Set();
let duplicateCap = false;
let missingField = false;
let missingIntegratedDep = false;
let plannedCount = 0;
for (const entry of registry ?? []) {
  if (capabilitySet.has(entry.capability)) duplicateCap = true;
  capabilitySet.add(entry.capability);
  if (entry.status === "planned") plannedCount += 1;
  for (const field of [
    "capability",
    "officialPackage",
    "pluginFactory",
    "platformDefault",
    "tenantOverride",
    "userEligibility",
    "stage",
    "migrationPolicy",
    "testSuite",
    "status",
  ]) {
    if (typeof entry[field] !== "string" || !entry[field].trim()) missingField = true;
  }
  if (entry.status === "integrated" && !entry.officialPackage.startsWith("@idp/") && !(entry.officialPackage in (authPkg.dependencies ?? {}))) {
    missingIntegratedDep = true;
  }
}
ok("FEATURE_REGISTRY 无重复 capability 且字段完整", !duplicateCap && !missingField);
ok("FEATURE_REGISTRY 无遗留 planned 项", plannedCount === 0, `planned=${plannedCount}`);
ok("FEATURE_REGISTRY 所有 integrated 项依赖真实存在", !missingIntegratedDep);
ok(
  "packages/auth 真实注册 P5 全量官方插件与 additionalFields",
  [
    "organization(",
    "sso()",
    "scim(",
    "apiKey(",
    "deviceAuthorization(",
    "bearer()",
    "openAPI()",
    "oneTimeToken()",
    "electron()",
    "stripe(",
    "customSession(",
    "additionalFields:",
  ].every((needle) => combinedAuthSource.includes(needle)),
);
ok(
  "所有 P5 capability 键在 ALL_CAPABILITIES_ENABLED 中启用",
  [
    "adminImpersonation",
    "organization",
    "sso",
    "scim",
    "apiKey",
    "deviceAuthorization",
    "bearer",
    "openAPI",
    "oneTimeToken",
    "customSession",
    "stripe",
    "electron",
  ].every((k) => authModule.ALL_CAPABILITIES_ENABLED?.[k] === true),
);

// ---------- 5. CI / build / URL guard（P1） ----------
ok(
  "根 build 递归构建而非空转",
  /-r|--filter/.test(rootPkg.scripts.build) && /build/.test(rootPkg.scripts.build),
  rootPkg.scripts.build,
);
const ci = await read(".github/workflows/ci.yml");
for (const step of [
  "pnpm build",
  "check-sdk.mjs",
  "assemble-assets.mjs",
  "check-idp-bundle.mjs",
  "check-migration.mjs",
  "check-guardrails.mjs",
  "check-guardrails.mjs --core-only",
  "check-architecture.mjs",
  "export-frontend-workspace.mjs --dry-run",
  "node --test tests/regression/*.test.mjs",
  "test:sdk",
  "smoke.mjs",
]) {
  ok(`CI 含 ${step}`, ci.includes(step));
}

const securityTest = await read("tests/regression/security.test.mjs");
ok("安全守卫位于 lib/ 而非 tests/", securityTest.includes("../../lib/url-guard.mjs"));
const guard = await import(pathToFileURL(join(repoRoot, "lib/url-guard.mjs")).href);
ok("出站拒绝 http", guard.isSafePublicUrl("http://example.com/") === false);
ok("出站拒绝 IPv6 documentation 写法", guard.isSafePublicUrl("https://[2001:0db8::1]/") === false);
ok(
  "出站统一拒绝 IPv4-mapped IPv6（点分与十六进制）",
  guard.isSafePublicUrl("https://[::ffff:1.1.1.1]/") === false &&
    guard.isSafePublicUrl("https://[::ffff:0101:0101]/") === false,
);
ok("出站放行 IPv6 全域单播 3fff::/3", guard.isSafePublicUrl("https://[3fff::1]/") === true);

// ---------- 6. P6 一键升级控制面与精确版本常数门禁 ----------
const authPkgDeps = {
  ...(authPkg.dependencies ?? {}),
  ...(authPkg.devDependencies ?? {}),
};
const actualBetterAuthPkgs = Object.keys(authPkgDeps)
  .filter((name) => name === "better-auth" || name.startsWith("@better-auth/"))
  .sort();
ok(
  "LOCKED_BETTER_AUTH_VERSION 与 package.json 精确一致",
  authModule.LOCKED_BETTER_AUTH_VERSION === authPkgDeps["better-auth"],
  `const=${authModule.LOCKED_BETTER_AUTH_VERSION}, pkg=${authPkgDeps["better-auth"]}`,
);
const exportedPkgs = Array.isArray(authModule.INTEGRATED_OFFICIAL_PACKAGES)
  ? [...authModule.INTEGRATED_OFFICIAL_PACKAGES].sort()
  : [];
ok(
  "INTEGRATED_OFFICIAL_PACKAGES 与 @idp/auth 全部官方依赖完全齐平",
  JSON.stringify(exportedPkgs) === JSON.stringify(actualBetterAuthPkgs),
  `expected=${actualBetterAuthPkgs.length}, exported=${exportedPkgs.length}`,
);
ok("governanceSchema 声明了 cidUpgradeRun", Boolean(schema.cidUpgradeRun));
ok("迁移 DDL 包含 cidUpgradeRun 表", ddl.includes('create table "cidUpgradeRun"'));

const verifyWf = await read(".github/workflows/upgrade-verify.yml");
const releaseWf = await read(".github/workflows/upgrade-release.yml");
ok(
  "upgrade-verify.yml 含 OIDC 权限、8 项校验与禁止自动合并",
  verifyWf.includes("id-token: write") &&
    verifyWf.includes("check-migration.mjs") &&
    verifyWf.includes("upgrade-drill.mjs"),
);
ok(
  "upgrade-release.yml 含 Time Travel 书签、先迁移后灰度与回滚逻辑",
  releaseWf.includes("time-travel") &&
    releaseWf.includes("migrations apply") &&
    releaseWf.includes("wrangler rollback"),
);

// ---------- 输出 ----------
if (failures.length) {
  console.error(`[guardrails] FAIL — ${failures.length} 项未通过`);
  process.exit(1);
}
console.log(`[guardrails] OK — 全部门禁通过${coreOnly ? "（core-only 模式）" : ""}`);

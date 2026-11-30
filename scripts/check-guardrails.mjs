// 复发门禁：拦截审计与威胁模型中的 P0/P1 红线问题。
//
// 1. schema 外键：Better Auth 只认 `references`（复数）；从运行时 schema 反查已提交 DDL。
// 2. select_account：配置 selectAccount.page、shouldRedirect 与 multiSession。
// 3. 协议与会话红线（运行时断言）：禁用 offline_access、禁用 refresh_token、cookieCache 关闭、禁动态注册。
// 4. 同域托管（威胁 A-1）：wrangler 模板含 assets、Worker 不无条件 302、_headers 含防点击劫持。
// 5. 零 fork（FR-B59）：无 patches/、无 patch-package、三个 Better Auth 包版本严格一致。
// 6. CI / build / URL guard（P1）。
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const failures = [];

function ok(name, condition, detail = "") {
  console.log(`[guardrails] ${condition ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!condition) failures.push(name);
}

const read = (relative) => readFile(join(repoRoot, relative), "utf8");
const escapeRe = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ---------- 1. schema 外键（P0） ----------
const pluginSource = await read("packages/zeph-auth-plugin/src/index.ts");
ok(
  "schema 不出现单数 reference: { model",
  !/^\s*reference:\s*\{\s*model:/m.test(pluginSource),
  "Better Auth 1.7.29 只识别 references（复数）",
);

const pluginModule = await import(
  pathToFileURL(join(repoRoot, "packages/zeph-auth-plugin/src/index.ts")).href
);
const schema = pluginModule.zephSchema;
const ddl = await read("apps/idp/migrations/0001_init.sql");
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
ok("zephSchema 声明了外键", expectedRefs.length >= 14, `count=${expectedRefs.length}`);

for (const ref of expectedRefs) {
  const line = ddl
    .split("\n")
    .find((row) => row.startsWith(`create table "${ref.table}" (`));
  const pattern = new RegExp(
    `"${escapeRe(ref.field)}"[^,]*references\\s+"${escapeRe(ref.model)}"\\s*\\("${escapeRe(ref.refField)}"\\)`,
    "i",
  );
  ok(`DDL 外键 ${ref.table}.${ref.field} → ${ref.model}.${ref.refField}`, Boolean(line && pattern.test(line)));
}

// cidSiteRegistry 已合并进 cidTenantSite：不能两套 client 级配置并存
ok("cidSiteRegistry 已移除", !/^\s*cidSiteRegistry\s*:/m.test(pluginSource));
ok("cidTenantSite 承载 subStrategy", /subStrategy:\s*\{\s*type:\s*"string"/.test(pluginSource));
ok("迁移不含 cidSiteRegistry 表", !ddl.includes('create table "cidSiteRegistry"'));

// ---------- 2. 协议、会话与 select_account 运行时配置断言 ----------
const authModule = await import(
  pathToFileURL(join(repoRoot, "packages/auth/src/index.ts")).href
);
const dummyDb = {
  batch: async () => [],
  exec: async () => ({ success: true }),
  prepare: () => ({ bind: () => ({}), all: async () => ({ results: [] }), first: async () => null, run: async () => ({ success: true }) }),
};
const authOptions = authModule.buildAuthOptions({
  DB: dummyDb,
  BETTER_AUTH_SECRET: "guardrails-test-secret-at-least-32-chars",
  BETTER_AUTH_URL: "https://auth.api.band",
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
ok("oauthProvider 配置 selectAccount.page", /selectAccount:\s*\{[\s\S]*?page:\s*`\$\{ui\}\/select-account`/.test(authSource));
ok("selectAccount 提供 shouldRedirect", /shouldRedirect:\s*async/.test(authSource));
ok("启用 multiSession 插件", /multiSession\(\)/.test(authSource));
ok("禁止匿名动态客户端注册", /allowDynamicClientRegistration:\s*false/.test(authSource));
ok("oauthProvider 传入 grantTypes", /grantTypes:\s*\[\.\.\.OAUTH_GRANT_TYPES\]/.test(authSource));

// ---------- 3. 同域托管与页面闭环（A-1 / select_account / 密码重置验证） ----------
const uiSource = await read("apps/auth-ui/src/main.tsx");
const pageSource = await read("apps/auth-ui/src/SelectAccountPage.tsx");
const workerSource = await read("apps/idp/src/index.ts");
const wranglerTemplate = await read("apps/idp/wrangler.template.jsonc");
const headersFile = await read("apps/auth-ui/public/_headers");

ok("auth-ui 有账号选择页路由", /select-account/.test(uiSource));
ok("auth-ui 有找回密码/重置/验证页路由",
  /forgot-password/.test(uiSource) && /reset-password/.test(uiSource) && /verify-email/.test(uiSource),
);
ok("账号选择页调用 oauth2/continue", /oauth2\/continue/.test(pageSource));
ok("账号选择页切换会话", /multi-session\/set-active/.test(pageSource));
ok("Worker 处理 /select-account 页面路径", /\/select-account/.test(workerSource));
ok("Worker 分流处理 /forgot-password /reset-password /verify-email",
  /\/forgot-password/.test(workerSource) && /\/reset-password/.test(workerSource) && /\/verify-email/.test(workerSource),
);
ok("wrangler 模板配置 Static Assets 托管合并资源 .assets", /"assets":\s*\{[\s\S]*?"\.assets"/.test(wranglerTemplate));
ok("wrangler 不把 /reset-password 与 /verify-email 排除出 Worker",
  !/!\/reset-password/.test(wranglerTemplate) && !/!\/verify-email/.test(wranglerTemplate),
);
ok("Worker 不存在无条件跳转 uiBase 的 302 环", !/function\s+uiBase\s*\(/.test(workerSource) && /ASSETS\.fetch/.test(workerSource));
ok("Worker 接入端点网关与 /admin/* 路由", /evaluateEndpointGuard/.test(workerSource) && /isAdminPath/.test(workerSource));
ok("静态资源 _headers 配置防点击劫持（含密码重置、验证页与管理台）",
  /frame-ancestors\s+'none'/.test(headersFile) &&
  /X-Frame-Options:\s*DENY/.test(headersFile) &&
  /\/forgot-password/.test(headersFile) &&
  /\/reset-password/.test(headersFile) &&
  /\/verify-email/.test(headersFile) &&
  /\/admin\/\*/.test(headersFile),
);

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
const disabledMultiCaps = authModule.resolveCapabilities({ ZEPH_DISABLED_CAPABILITIES: "multiSession" });
ok(
  "能力开关关闭 multiSession 后网关拒绝其端点",
  authModule.evaluateEndpointGuard("GET", "/multi-session/list-device-sessions", disabledMultiCaps).allowed === false,
);

// ---------- 4. 零 fork 与版本一致（FR-B59） ----------
const rootPkg = JSON.parse(await read("package.json"));
const authPkg = JSON.parse(await read("packages/auth/package.json"));
const pluginPkg = JSON.parse(await read("packages/zeph-auth-plugin/package.json"));

ok("不存在 patches 目录", !existsSync(join(repoRoot, "patches")));
ok(
  "根 package.json 无 patch-package 与 patchedDependencies",
  !("patch-package" in (rootPkg.dependencies ?? {})) &&
    !("patch-package" in (rootPkg.devDependencies ?? {})) &&
    Object.keys(rootPkg.pnpm?.patchedDependencies ?? {}).length === 0,
);
const baVersion = authPkg.dependencies["better-auth"];
ok(
  "Better Auth 三个核心包版本严格一致",
  Boolean(baVersion) &&
    authPkg.dependencies["@better-auth/core"] === baVersion &&
    authPkg.dependencies["@better-auth/oauth-provider"] === baVersion &&
    pluginPkg.dependencies["@better-auth/core"] === baVersion,
  `version=${baVersion}`,
);

// ---------- 4.5 Feature Registry 一致性（FR-B58） ----------
const registry = authModule.FEATURE_REGISTRY;
ok("FEATURE_REGISTRY 导出且覆盖 PRD 能力清单", Array.isArray(registry) && registry.length >= 20, `count=${registry?.length ?? 0}`);
const capabilitySet = new Set();
let duplicateCap = false;
let missingField = false;
let missingIntegratedDep = false;
for (const entry of registry ?? []) {
  if (capabilitySet.has(entry.capability)) duplicateCap = true;
  capabilitySet.add(entry.capability);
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
  if (entry.status === "integrated" && !(entry.officialPackage in (authPkg.dependencies ?? {}))) {
    missingIntegratedDep = true;
  }
}
ok("FEATURE_REGISTRY 无重复 capability 且字段完整", !duplicateCap && !missingField);
ok("FEATURE_REGISTRY 所有 integrated 项依赖真实存在", !missingIntegratedDep);

// ---------- 5. CI / build / URL guard（P1） ----------
ok(
  "根 build 递归构建而非空转",
  /-r|--filter/.test(rootPkg.scripts.build) && /build/.test(rootPkg.scripts.build),
  rootPkg.scripts.build,
);
const ci = await read(".github/workflows/ci.yml");
for (const step of [
  "pnpm build",
  "assemble-assets.mjs",
  "check-idp-bundle.mjs",
  "check-migration.mjs",
  "check-guardrails.mjs",
  "node --test tests/regression/*.test.mjs",
  "smoke.mjs",
]) {
  ok(`CI 含 ${step}`, ci.includes(step));
}

const securityTest = await read("tests/regression/security.test.mjs");
ok("安全守卫位于 lib/ 而非 tests/", securityTest.includes("../../lib/url-guard.mjs"));
const guard = await import(pathToFileURL(join(repoRoot, "lib/url-guard.mjs")).href);
ok("出站拒绝 http", guard.isSafePublicUrl("http://example.com/") === false);
ok("出站拒绝 IPv6 documentation 写法", guard.isSafePublicUrl("https://[2001:0db8::1]/") === false);
ok("出站统一拒绝 IPv4-mapped IPv6（点分与十六进制）",
  guard.isSafePublicUrl("https://[::ffff:1.1.1.1]/") === false &&
  guard.isSafePublicUrl("https://[::ffff:0101:0101]/") === false,
);
ok("出站放行 IPv6 全域单播 3fff::/3", guard.isSafePublicUrl("https://[3fff::1]/") === true);

// ---------- 输出 ----------
if (failures.length) {
  console.error(`[guardrails] FAIL — ${failures.length} 项未通过`);
  process.exit(1);
}
console.log("[guardrails] OK — 全部门禁通过");

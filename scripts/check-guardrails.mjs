// 复发门禁：专门拦截 2026-11-30 审核中的 P0/P1 问题。
//
// 1. schema 外键：Better Auth 只认 `references`（复数）；写错成 `reference` 时
//    migration diff 仍然“通过”，因为生成结果同样缺外键。这里从运行时 schema
//    反查已提交 DDL，逐条校验外键真实存在。
// 2. select_account：未配置 selectAccount.page 时授权端点直接报
//    unsupported_prompt_select_account；同时必须有可访问的账号选择页。
// 3. build 不能空转、安全守卫不能藏在测试目录、出站必须 https + IPv6 判定正确。
//
// CI：.github/workflows/ci.yml 的 "Guardrails" 步骤。退出码 0 = 全部通过。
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
ok("zephSchema 声明了外键", expectedRefs.length > 0, `count=${expectedRefs.length}`);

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

// ---------- 2. select_account 闭环（P0） ----------
const authSource = await read("packages/auth/src/index.ts");
ok("oauthProvider 配置 selectAccount.page", /selectAccount:\s*\{[\s\S]*?page:\s*`\$\{ui\}\/select-account`/.test(authSource));
ok("selectAccount 提供 shouldRedirect", /shouldRedirect:\s*async/.test(authSource));
ok("启用 multiSession 插件", /multiSession\(\)/.test(authSource));

const uiSource = await read("apps/auth-ui/src/main.tsx");
const pageSource = await read("apps/auth-ui/src/SelectAccountPage.tsx");
const workerSource = await read("apps/idp/src/index.ts");
ok("auth-ui 有账号选择页路由", /select-account/.test(uiSource));
ok("账号选择页调用 oauth2/continue", /oauth2\/continue/.test(pageSource));
ok("账号选择页切换会话", /multi-session\/set-active/.test(pageSource));
ok("Worker 转发 /select-account", /\/select-account/.test(workerSource));

// ---------- 3. CI / build / URL guard（P1） ----------
const rootPkg = JSON.parse(await read("package.json"));
ok(
  "根 build 递归构建而非空转",
  /-r|--filter/.test(rootPkg.scripts.build) && /build/.test(rootPkg.scripts.build),
  rootPkg.scripts.build,
);
const ci = await read(".github/workflows/ci.yml");
for (const step of [
  "pnpm build",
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
ok("出站放行 IPv6 全域单播 3fff::/3", guard.isSafePublicUrl("https://[3fff::1]/") === true);

// ---------- 输出 ----------
if (failures.length) {
  console.error(`[guardrails] FAIL — ${failures.length} 项未通过`);
  process.exit(1);
}
console.log("[guardrails] OK — 全部门禁通过");

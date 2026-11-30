// 验证 apps/idp Workers 代码与 Workers Static Assets 配置可被 wrangler 正常打包。
// 使用临时目录执行 wrangler deploy --dry-run，不污染仓库目录，也不需要 Cloudflare 登录凭据。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const templatePath = join(repoRoot, "apps/idp/wrangler.template.jsonc");
const mainEntry = join(repoRoot, "apps/idp/src/index.ts");
const assetsDir = join(repoRoot, "apps/auth-ui/dist");

function fail(message) {
  console.error(`[check-idp-bundle] FAIL: ${message}`);
  process.exit(1);
}

if (!existsSync(assetsDir)) {
  fail("apps/auth-ui/dist 不存在，请先执行 pnpm build");
}

let template = await readFile(templatePath, "utf8");
const customDomainRegion =
  /^[ \t]*\/\/ #region custom-domain[\s\S]*?\/\/ #endregion custom-domain[ \t]*\r?\n?/m;
template = template
  .replace(customDomainRegion, "")
  .replaceAll("__DEPLOY_D1_DATABASE_ID__", "00000000-0000-0000-0000-000000000000")
  .replaceAll("__DEPLOY_D1_DATABASE_NAME__", "zeph-auth-dry-run")
  .replace('"main": "src/index.ts"', `"main": ${JSON.stringify(mainEntry)}`)
  .replace('"directory": "../auth-ui/dist"', `"directory": ${JSON.stringify(assetsDir)}`);

if (template.includes("__DEPLOY_")) {
  fail("模板存在未替换占位符");
}

const workDir = await mkdtemp(join(tmpdir(), "zeph-idp-bundle-"));
const configPath = join(workDir, "wrangler.dry-run.jsonc");
const outDir = join(workDir, "out");

try {
  await writeFile(configPath, template, "utf8");

  const wranglerBin = join(repoRoot, "apps/idp/node_modules/.bin/wrangler");
  const args = ["deploy", "--dry-run", "--outdir", outDir, "-c", configPath];
  const env = {
    ...process.env,
    CI: "1",
    WRANGLER_SEND_METRICS: "false",
    XDG_CONFIG_HOME: workDir,
  };

  let result = existsSync(wranglerBin)
    ? spawnSync(wranglerBin, args, { cwd: repoRoot, env, encoding: "utf8", timeout: 120_000 })
    : spawnSync("pnpm", ["--filter", "@zeph/idp", "exec", "wrangler", ...args], {
        cwd: repoRoot,
        env,
        encoding: "utf8",
        timeout: 120_000,
      });

  if (result.error) fail(`执行 wrangler 失败: ${result.error.message}`);
  if (result.status !== 0) {
    console.error(result.stdout ?? "");
    console.error(result.stderr ?? "");
    fail(`wrangler deploy --dry-run 退出码 ${result.status}`);
  }

  console.log("[check-idp-bundle] OK — IdP Worker & Static Assets dry-run bundle passed.");
} finally {
  await rm(workDir, { recursive: true, force: true });
}

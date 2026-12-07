// 验证 apps/idp Workers 代码与合并后的 Workers Static Assets 配置可被 wrangler 正常打包，
// 并统计原始体积与 gzip 压缩体积（对照 Workers Paid 10MB 压缩上限）。
// 使用临时目录执行 wrangler deploy --dry-run，不污染仓库目录，也不需要 Cloudflare 登录凭据。
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { resolveUiHostingMode, resolveUiRoutes } from "../packages/contracts/src/deployment.ts";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const templatePath = join(repoRoot, "apps/idp/wrangler.template.jsonc");
const mainEntry = join(repoRoot, "apps/idp/src/index.ts");
const assetsDir = join(repoRoot, "apps/idp/.assets");

// Cloudflare 平台现已统一执行 64 MiB 未压缩上限，此处保留 10 MiB gzip 作为更严格的内部包体预警门禁。
const WORKERS_PAID_GZIP_LIMIT_BYTES = 10 * 1024 * 1024;

function fail(message) {
  console.error(`[check-idp-bundle] FAIL: ${message}`);
  process.exit(1);
}

if (!existsSync(join(assetsDir, "index.html")) || !existsSync(join(assetsDir, "admin/index.html"))) {
  fail("apps/idp/.assets 缺失或不完整，请先执行 pnpm build && node scripts/assemble-assets.mjs");
}

const hostingMode = resolveUiHostingMode(process.env);
const uiRoutes = resolveUiRoutes(process.env);
const runWorkerFirst =
  hostingMode === "external"
    ? ["/*"]
    : [
        "/*",
        `!${uiRoutes.login}`,
        `!${uiRoutes.signUp}`,
        `!${uiRoutes.account}`,
        `!${uiRoutes.consent}`,
        `!${uiRoutes.selectAccount}`,
        `!${uiRoutes.forgotPassword}`,
        "!/organization",
        "!/accept-invitation",
        "!/assets/*",
        "!/admin/assets/*",
      ];

let template = await readFile(templatePath, "utf8");
const customDomainRegion =
  /^[ \t]*\/\/ #region custom-domain[\s\S]*?\/\/ #endregion custom-domain[ \t]*\r?\n?/m;
const paidLimitsRegion =
  /^[ \t]*\/\/ #region paid-limits[\s\S]*?\/\/ #endregion paid-limits[ \t]*\r?\n?/m;
template = template
  .replace(customDomainRegion, "")
  .replace(paidLimitsRegion, "")
  .replace(/^[ \t]*\/\/ #region cron-triggers[ \t]*\r?\n?/m, "")
  .replace(/^[ \t]*\/\/ #endregion cron-triggers[ \t]*\r?\n?/m, "")
  .replaceAll("__DEPLOY_CRON_SCHEDULE__", "*/15 * * * *")
  .replaceAll("__DEPLOY_WORKER_NAME__", "idp-dry-run")
  .replaceAll("__DEPLOY_RUN_WORKER_FIRST__", JSON.stringify(runWorkerFirst))
  .replaceAll("__DEPLOY_D1_DATABASE_ID__", "00000000-0000-0000-0000-000000000000")
  .replaceAll("__DEPLOY_D1_DATABASE_NAME__", "idp-dry-run")
  .replace('"main": "src/index.ts"', `"main": ${JSON.stringify(mainEntry)}`)
  .replace('"directory": ".assets"', `"directory": ${JSON.stringify(assetsDir)}`);

if (template.includes("__DEPLOY_")) {
  fail("模板存在未替换占位符");
}

const workDir = await mkdtemp(join(tmpdir(), "idp-bundle-"));
const configPath = join(workDir, "wrangler.dry-run.jsonc");
const outDir = join(workDir, "out");

try {
  await writeFile(configPath, template, "utf8");

  const wranglerCandidates = [
    join(repoRoot, "apps/idp/node_modules/.bin/wrangler"),
    join(repoRoot, "node_modules/.bin/wrangler"),
  ];
  const wranglerBin = wranglerCandidates.find((candidate) => existsSync(candidate));
  const args = ["deploy", "--dry-run", "--outdir", outDir, "-c", configPath];
  const env = {
    ...process.env,
    CI: "1",
    WRANGLER_HIDE_BANNER: "true",
    WRANGLER_SEND_METRICS: "false",
    XDG_CONFIG_HOME: workDir,
  };

  let result = wranglerBin
    ? spawnSync(wranglerBin, args, { cwd: repoRoot, env, encoding: "utf8", timeout: 120_000 })
    : spawnSync("pnpm", ["--filter", "@idp/worker", "exec", "wrangler", ...args], {
        cwd: repoRoot,
        env,
        encoding: "utf8",
        timeout: 120_000,
      });
  if (result.error?.code === "ENOENT") {
    result = spawnSync(
      "corepack",
      ["pnpm@10.15.0", "--filter", "@idp/worker", "exec", "wrangler", ...args],
      { cwd: repoRoot, env, encoding: "utf8", timeout: 120_000 },
    );
  }

  if (result.error) fail(`执行 wrangler 失败: ${result.error.message}`);
  if (result.status !== 0) {
    console.error(result.stdout ?? "");
    console.error(result.stderr ?? "");
    fail(`wrangler deploy --dry-run 退出码 ${result.status}`);
  }

  // 统计输出目录中 JS/WASM Worker 产物的原始与 gzip 体积
  let totalRaw = 0;
  let totalGzip = 0;
  if (existsSync(outDir)) {
    const entries = await readdir(outDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      if (!/\.(?:m?js|wasm)$/.test(entry.name)) continue;
      const buf = await readFile(join(outDir, entry.name));
      totalRaw += buf.length;
      totalGzip += gzipSync(buf, { level: 9 }).length;
    }
  }

  const rawKb = (totalRaw / 1024).toFixed(1);
  const gzipKb = (totalGzip / 1024).toFixed(1);
  if (totalGzip > WORKERS_PAID_GZIP_LIMIT_BYTES) {
    fail(`Worker gzip 体积 (${gzipKb} KiB) 超出 Workers Paid 10 MiB 上限`);
  }

  console.log(
    `[check-idp-bundle] OK — IdP Worker & Static Assets dry-run bundle passed (raw=${rawKb} KiB, gzip=${gzipKb} KiB / 10240 KiB limit).`,
  );
} finally {
  await rm(workDir, { recursive: true, force: true });
}

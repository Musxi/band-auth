// 渲染 Cloudflare Workers 部署配置（方案 A）。
//
// 输入：apps/idp/wrangler.template.jsonc + 环境变量
// 输出：apps/idp/wrangler.deploy.jsonc（git 忽略，不提交）
//
// 必填：
//   DEPLOY_D1_DATABASE_ID    D1 数据库 UUID（Dashboard D1 详情页复制）
// 可选：
//   DEPLOY_WORKER_NAME       Worker 服务名称，默认 idp-worker
//   DEPLOY_D1_DATABASE_NAME  D1 数据库名称，默认 idp-db
//   DEPLOY_CUSTOM_DOMAIN     例如 auth.example.com；留空则不写 routes
//   DEPLOY_WORKERS_PLAN      free（默认，去除 limits.cpu_ms）或 paid（保留 cpu_ms: 30000）
//   UI_HOSTING_MODE          embedded（默认）或 external（无头模式，run_worker_first 全走 Worker）
//   UI_*_PATH                自定义门户路由（embedded 模式下同步生成 run_worker_first 排除项）
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveUiHostingMode, resolveUiRoutes } from "../packages/contracts/src/deployment.ts";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const templatePath = join(repoRoot, "apps/idp/wrangler.template.jsonc");
const outputPath = join(repoRoot, "apps/idp/wrangler.deploy.jsonc");

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`[render-wrangler] 缺少必填环境变量 ${name}`);
    console.error("[render-wrangler] 该值应从 Cloudflare Dashboard 的构建变量注入，不要写进仓库。");
    process.exit(1);
  }
  return value;
}

const databaseId = required("DEPLOY_D1_DATABASE_ID");
const workerName = process.env.DEPLOY_WORKER_NAME?.trim() || "idp-worker";
const databaseName = process.env.DEPLOY_D1_DATABASE_NAME?.trim() || "idp-db";
const customDomain = process.env.DEPLOY_CUSTOM_DOMAIN?.trim() || "";
const workersPlan = process.env.DEPLOY_WORKERS_PLAN?.trim().toLowerCase() || "free";

if (workersPlan !== "free" && workersPlan !== "paid") {
  console.error(`[render-wrangler] DEPLOY_WORKERS_PLAN 仅允许 free 或 paid（收到：${workersPlan}）`);
  process.exit(1);
}

if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(workerName)) {
  console.error("[render-wrangler] DEPLOY_WORKER_NAME 只能包含小写字母、数字或连字符（1-63位，首尾不能为连字符）");
  process.exit(1);
}

if (!/^[a-zA-Z0-9_-]{1,64}$/.test(databaseName)) {
  console.error("[render-wrangler] DEPLOY_D1_DATABASE_NAME 只能包含字母、数字、下划线或连字符（1-64位）");
  process.exit(1);
}

if (
  customDomain &&
  (!/^[a-zA-Z0-9.-]{1,253}$/.test(customDomain) ||
    customDomain.includes("..") ||
    /^[.-]|[.-]$/.test(customDomain))
) {
  console.error("[render-wrangler] DEPLOY_CUSTOM_DOMAIN 格式非法");
  process.exit(1);
}

if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(databaseId)) {
  console.warn("[render-wrangler] DEPLOY_D1_DATABASE_ID 不是标准 UUID，本地开发可用占位值，生产请填真实 D1 ID。");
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

let config = await readFile(templatePath, "utf8");

if (customDomain) {
  config = config.replaceAll("__DEPLOY_CUSTOM_DOMAIN__", customDomain);
} else {
  const region = /^[ \t]*\/\/ #region custom-domain[\s\S]*?\/\/ #endregion custom-domain[ \t]*\r?\n?/m;
  if (!region.test(config)) {
    console.error("[render-wrangler] 模板缺少 custom-domain 区块标记");
    process.exit(1);
  }
  config = config.replace(region, "");
}

const paidLimitsRegion = /^[ \t]*\/\/ #region paid-limits[\s\S]*?\/\/ #endregion paid-limits[ \t]*\r?\n?/m;
if (!paidLimitsRegion.test(config)) {
  console.error("[render-wrangler] 模板缺少 paid-limits 区块标记");
  process.exit(1);
}
if (workersPlan === "free") {
  config = config.replace(paidLimitsRegion, "");
} else {
  config = config
    .replace(/^[ \t]*\/\/ #region paid-limits[ \t]*\r?\n?/m, "")
    .replace(/^[ \t]*\/\/ #endregion paid-limits[ \t]*\r?\n?/m, "");
}

config = config
  .replaceAll("__DEPLOY_WORKER_NAME__", workerName)
  .replaceAll("__DEPLOY_RUN_WORKER_FIRST__", JSON.stringify(runWorkerFirst))
  .replaceAll("__DEPLOY_D1_DATABASE_ID__", databaseId)
  .replaceAll("__DEPLOY_D1_DATABASE_NAME__", databaseName);

if (config.includes("__DEPLOY_")) {
  console.error("[render-wrangler] 仍有未替换的占位符，请检查模板");
  process.exit(1);
}

const header = `// 由 scripts/render-wrangler.mjs 生成，请勿提交或手改。
// Worker: ${workerName} (mode=${hostingMode}, plan=${workersPlan})
// D1: ${databaseName}
// Custom domain: ${customDomain || "(未配置)"}
`;

await writeFile(outputPath, header + config, "utf8");
console.log(`[render-wrangler] wrote ${outputPath}`);

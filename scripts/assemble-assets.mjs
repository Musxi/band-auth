// 合并前端构建产物到 apps/idp/.assets/（PLAN v1.6 §三 / P1）：
//   apps/auth-ui/dist -> apps/idp/.assets/
//   apps/admin/dist   -> apps/idp/.assets/admin/
//
// 该目录为构建产物（已写入 .gitignore），供 Wrangler Static Assets 与 IdP Worker 同域托管。
import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const authUiDist = join(repoRoot, "apps/auth-ui/dist");
const adminDist = join(repoRoot, "apps/admin/dist");
const targetDir = join(repoRoot, "apps/idp/.assets");
const targetAdminDir = join(targetDir, "admin");

function fail(message) {
  console.error(`[assemble-assets] FAIL: ${message}`);
  process.exit(1);
}

if (!existsSync(join(authUiDist, "index.html"))) {
  fail("apps/auth-ui/dist/index.html 不存在，请先执行 pnpm build");
}
if (!existsSync(join(adminDist, "index.html"))) {
  fail("apps/admin/dist/index.html 不存在，请先执行 pnpm build");
}

await rm(targetDir, { recursive: true, force: true });
await mkdir(targetDir, { recursive: true });

await cp(authUiDist, targetDir, { recursive: true });
await mkdir(targetAdminDir, { recursive: true });
await cp(adminDist, targetAdminDir, { recursive: true });

// 确保 _headers 涵盖 /admin 与 /admin/* 防点击劫持头
const headersPath = join(targetDir, "_headers");
let headersContent = existsSync(headersPath) ? await readFile(headersPath, "utf8") : "";
if (!headersContent.includes("/admin/*")) {
  headersContent =
    headersContent.trimEnd() +
    `

/admin
  X-Frame-Options: DENY
  Content-Security-Policy: frame-ancestors 'none'

/admin/*
  X-Frame-Options: DENY
  Content-Security-Policy: frame-ancestors 'none'
`;
  await writeFile(headersPath, headersContent, "utf8");
}

if (!existsSync(join(targetDir, "index.html")) || !existsSync(join(targetAdminDir, "index.html"))) {
  fail("合并后缺少根目录或 /admin/ index.html");
}

console.log("[assemble-assets] OK — merged auth-ui + admin into apps/idp/.assets/");

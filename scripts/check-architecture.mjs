// 架构、命名规范与开源中性化门禁：
// 1. 前后端零越界依赖：apps/portal、apps/admin、packages/ui、packages/contracts 严禁依赖或导入服务端包。
// 2. 唯一 URL/SSRF 守卫源：严禁在 packages/contracts/src/url-guard.ts 外重复实现 IPv4/IPv6 解析。
// 3. 禁止阶段编号命名文件（如 p1-*.ts ~ p6-*.ts）残留于生产源码与测试目录。
// 4. 前端与共享组件库文件名统一 kebab-case，且共享组件库导出不带冗余 Ui* 前缀。
// 5. 开源去品牌硬编码：源码与 SDK 禁止出现 @band-auth、band_auth_、band-auth- 内部标识符。
// 6. 单文件行数上限：UI 文件 <= 600 行，后端领域文件 <= 800 行。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const failures = [];

function ok(name, condition, detail = "") {
  console.log(`[arch] ${condition ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!condition) failures.push(name);
}

function walkFiles(dirPath, predicate) {
  const results = [];
  if (!existsSync(dirPath)) return results;
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist" || entry.name === ".assets") continue;
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full, predicate));
    } else if (predicate(full, entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const FORBIDDEN_BACKEND_PACKAGES = [
  "@idp/auth",
  "@idp/governance",
  "@idp/events",
  "@idp/mailer",
  "better-auth",
  "@better-auth/",
];

const FRONTEND_PACKAGES = [
  "apps/portal",
  "apps/admin",
  "packages/ui",
  "packages/contracts",
];

// ---------- 1. 前后端零越界依赖（拆仓就绪红线） ----------
const pkgViolations = [];
const importViolations = [];
const IMPORT_SPECIFIER_RE = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\sfrom\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

for (const pkgDir of FRONTEND_PACKAGES) {
  const pkgJsonPath = join(repoRoot, pkgDir, "package.json");
  if (existsSync(pkgJsonPath)) {
    const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
    for (const sec of ["dependencies", "devDependencies", "peerDependencies"]) {
      for (const dep of Object.keys(pkgJson[sec] ?? {})) {
        if (FORBIDDEN_BACKEND_PACKAGES.some((bad) => dep === bad || dep.startsWith(bad))) {
          pkgViolations.push(`${pkgDir}/package.json:${sec}.${dep}`);
        }
      }
    }
  }

  const srcFiles = walkFiles(join(repoRoot, pkgDir, "src"), (_, name) => /\.(ts|tsx|js|mjs)$/.test(name));
  for (const file of srcFiles) {
    const content = readFileSync(file, "utf8");
    for (const match of content.matchAll(IMPORT_SPECIFIER_RE)) {
      const spec = match[1] || match[2] || "";
      if (FORBIDDEN_BACKEND_PACKAGES.some((bad) => spec === bad || spec.startsWith(bad))) {
        importViolations.push(`${relative(repoRoot, file)} -> ${spec}`);
      }
    }
  }
}

ok(
  "交互层与共享契约 package.json 零后端依赖",
  pkgViolations.length === 0,
  pkgViolations.length ? pkgViolations.join(", ") : "clean",
);
ok(
  "交互层与共享契约源码零后端 import",
  importViolations.length === 0,
  importViolations.length ? importViolations.join(", ") : "clean",
);

// ---------- 2. 唯一 URL/IPv6 守卫源 ----------
const urlGuardDuplicates = [];
for (const dir of ["packages", "apps", "lib"]) {
  const files = walkFiles(join(repoRoot, dir), (_, name) => /\.(ts|tsx|mjs|js)$/.test(name));
  for (const file of files) {
    const rel = relative(repoRoot, file);
    if (rel === "packages/contracts/src/url-guard.ts") continue;
    const text = readFileSync(file, "utf8");
    if (/\bfunction\s+(expandIpv6|isPrivateIpv4|isPrivateIpv6)\s*\(/.test(text)) {
      urlGuardDuplicates.push(rel);
    }
  }
}
ok(
  "IPv4/IPv6 安全守卫唯一单一实现（packages/contracts/src/url-guard.ts）",
  urlGuardDuplicates.length === 0,
  urlGuardDuplicates.length ? urlGuardDuplicates.join(", ") : "single source of truth",
);

// ---------- 3. 禁止阶段编号命名文件（生产源码与测试套件） ----------
const milestoneFiles = [];
for (const dir of [
  "packages/auth/src",
  "packages/governance/src",
  "apps/idp/src",
  "apps/idp/test",
  "tests/e2e",
  "tests/regression",
]) {
  const files = walkFiles(join(repoRoot, dir), (_, name) => /^p\d+[-_].*\.(ts|tsx|js|mjs)$/i.test(name));
  for (const file of files) milestoneFiles.push(relative(repoRoot, file));
}
ok(
  "源码与测试目录无阶段编号命名文件（p1-* ~ p6-*）",
  milestoneFiles.length === 0,
  milestoneFiles.length ? milestoneFiles.join(", ") : "clean",
);

// ---------- 4. 前端文件名 kebab-case 与无前缀共享组件导出 ----------
const KEBAB_FILE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.d)?\.(?:ts|tsx)$/;
const nonKebabUiFiles = [];
for (const dir of ["apps/portal/src", "apps/admin/src", "packages/ui/src"]) {
  const files = walkFiles(join(repoRoot, dir), (_, name) => /\.(ts|tsx)$/.test(name));
  for (const file of files) {
    const base = file.split("/").pop() ?? "";
    if (!KEBAB_FILE_RE.test(base)) {
      nonKebabUiFiles.push(relative(repoRoot, file));
    }
  }
}
ok(
  "前端与共享 UI 源码文件名全量符合 kebab-case",
  nonKebabUiFiles.length === 0,
  nonKebabUiFiles.length ? nonKebabUiFiles.join(", ") : "clean",
);

const uiEntrySource = readFileSync(join(repoRoot, "packages/ui/src/index.ts"), "utf8");
ok(
  "@idp/ui 导出使用标准无前缀组件名（零 Ui* 导出）",
  !/\bUi[A-Z]\w*/.test(uiEntrySource),
);

// ---------- 5. 开源代码与 SDK 去项目名硬编码 ----------
const BRAND_COUPLED_ID_RE = /@band-auth\/|band_auth_|band-auth-|BandAuth-PasswordChecker/;
const brandViolations = [];
for (const dir of ["packages", "apps", "sdks"]) {
  const files = walkFiles(
    join(repoRoot, dir),
    (full, name) =>
      !full.includes("/test/") &&
      !full.includes("/migrations/") &&
      /\.(ts|tsx|js|mjs|json)$/.test(name),
  );
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    if (BRAND_COUPLED_ID_RE.test(text)) {
      brandViolations.push(relative(repoRoot, file));
    }
  }
}
ok(
  "生产源码与客户端 SDK 无项目私有前缀硬编码",
  brandViolations.length === 0,
  brandViolations.length ? brandViolations.join(", ") : "brand-neutral",
);

// ---------- 6. 单文件行数上限 ----------
const UI_LINE_LIMIT = 600;
const BACKEND_LINE_LIMIT = 800;

const uiOversized = [];
for (const dir of ["apps/portal/src", "apps/admin/src", "packages/ui/src"]) {
  const files = walkFiles(join(repoRoot, dir), (_, name) => /\.(ts|tsx)$/.test(name));
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n").length;
    if (lines > UI_LINE_LIMIT) {
      uiOversized.push(`${relative(repoRoot, file)} (${lines}L > ${UI_LINE_LIMIT}L)`);
    }
  }
}
ok(
  `前端单文件行数 <= ${UI_LINE_LIMIT}`,
  uiOversized.length === 0,
  uiOversized.length ? uiOversized.join(", ") : "all within limit",
);

const backendOversized = [];
for (const dir of ["packages/auth/src", "packages/governance/src", "apps/idp/src"]) {
  const files = walkFiles(join(repoRoot, dir), (_, name) => /\.(ts|tsx)$/.test(name));
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n").length;
    if (lines > BACKEND_LINE_LIMIT) {
      backendOversized.push(`${relative(repoRoot, file)} (${lines}L > ${BACKEND_LINE_LIMIT}L)`);
    }
  }
}
ok(
  `后端单文件行数 <= ${BACKEND_LINE_LIMIT}`,
  backendOversized.length === 0,
  backendOversized.length ? backendOversized.join(", ") : "all within limit",
);

if (failures.length) {
  console.error(`[arch] FAIL — ${failures.length} 项架构门禁未通过`);
  process.exit(1);
}
console.log("[arch] OK — 全部架构、命名与开源中性化门禁通过");

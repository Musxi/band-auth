// 架构、命名规范与开源中性化门禁：
// 1. 前后端零越界依赖：apps/portal、apps/admin、packages/ui、packages/contracts 与全部 sdks/* 严禁依赖或导入服务端包（非 @band-auth/react 的 SDK 亦严禁导入 @idp/*）。
// 2. 唯一 URL/SSRF 守卫源：严禁在 packages/contracts/src/url-guard.ts 外重复实现 IPv4/IPv6 解析（覆盖 packages/apps/lib/sdks）。
// 3. 禁止阶段编号命名文件（如 p1-*.ts ~ p6-*.ts）残留于生产源码、SDK 与测试目录。
// 4. 前端、共享组件库与 SDK 源码文件名统一 kebab-case，且共享组件库导出不带冗余 Ui* 前缀。
// 5. 开源去品牌硬编码：放行对外 SDK 前缀 @band-auth/*，严禁内部代号 @zeph/、zeph-auth、aistudio、band_auth_、BandAuth-PasswordChecker 与私人域名（覆盖 packages/apps/sdks/docs/README.md/examples/tests）。
// 6. 单文件行数上限：UI 与 SDK 源码文件 <= 600 行，后端领域文件 <= 800 行。
// 7. 内部文档隔离：.gitignore 必须忽略 docs/internal/ 且 docs/internal/ 不得被 Git 跟踪。
// 8. 模型隔离覆盖率：packages/auth/src/pool-scope.ts 的 MODEL_SCOPE 必须全量覆盖基线迁移表清单。
// 9. 依赖方向铁律：packages/* 平台后端核心与共享契约严禁反向依赖或导入 @band-auth/*。
// 10. 第三方开源移植合规：根目录存在 THIRD_PARTY_NOTICES.md（MIT），且清单一一双向对齐 sdks/** 实际带 Ported from better-auth-ui 来源注释的源码文件。
import { execFileSync } from "node:child_process";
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

const SDK_PACKAGES = [
  "sdks/oidc-client",
  "sdks/js",
  "sdks/react",
  "sdks/server",
  "sdks/astro",
  "sdks/hono",
  "sdks/pages",
  "sdks/next",
];

const FRONTEND_PACKAGES = [
  "apps/portal",
  "apps/admin",
  "packages/ui",
  "packages/contracts",
  ...SDK_PACKAGES,
];

// ---------- 1. 前后端零越界依赖（拆仓与 SDK 独立发布红线） ----------
const pkgViolations = [];
const importViolations = [];
const IMPORT_SPECIFIER_RE = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\sfrom\s+["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)/g;

for (const pkgDir of FRONTEND_PACKAGES) {
  const isNonReactSdk = pkgDir.startsWith("sdks/") && pkgDir !== "sdks/react";
  const pkgJsonPath = join(repoRoot, pkgDir, "package.json");
  if (existsSync(pkgJsonPath)) {
    const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
    for (const sec of ["dependencies", "devDependencies", "peerDependencies"]) {
      for (const dep of Object.keys(pkgJson[sec] ?? {})) {
        if (
          FORBIDDEN_BACKEND_PACKAGES.some((bad) => dep === bad || dep.startsWith(bad)) ||
          (isNonReactSdk && dep.startsWith("@idp/"))
        ) {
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
      if (
        FORBIDDEN_BACKEND_PACKAGES.some((bad) => spec === bad || spec.startsWith(bad)) ||
        (isNonReactSdk && spec.startsWith("@idp/"))
      ) {
        importViolations.push(`${relative(repoRoot, file)} -> ${spec}`);
      }
    }
  }
}

ok(
  "交互层、共享契约与 SDK package.json 零后端依赖",
  pkgViolations.length === 0,
  pkgViolations.length ? pkgViolations.join(", ") : "clean",
);
ok(
  "交互层、共享契约与 SDK 源码零后端 import",
  importViolations.length === 0,
  importViolations.length ? importViolations.join(", ") : "clean",
);

// ---------- 2. 唯一 URL/IPv6 守卫源 ----------
const urlGuardDuplicates = [];
for (const dir of ["packages", "apps", "lib", "sdks"]) {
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

// ---------- 3. 禁止阶段编号命名文件（生产源码、SDK 与测试套件） ----------
const milestoneFiles = [];
for (const dir of [
  "packages/auth/src",
  "packages/governance/src",
  "apps/idp/src",
  "apps/idp/test",
  "tests/e2e",
  "tests/regression",
  ...SDK_PACKAGES.flatMap((sdk) => [`${sdk}/src`, `${sdk}/test`]),
]) {
  const files = walkFiles(join(repoRoot, dir), (_, name) => /^p\d+[-_].*\.(ts|tsx|js|mjs)$/i.test(name));
  for (const file of files) milestoneFiles.push(relative(repoRoot, file));
}
ok(
  "源码、SDK 与测试目录无阶段编号命名文件（p1-* ~ p6-*）",
  milestoneFiles.length === 0,
  milestoneFiles.length ? milestoneFiles.join(", ") : "clean",
);

// ---------- 4. 前端与 SDK 文件名 kebab-case 与无前缀共享组件导出 ----------
const KEBAB_FILE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.d)?\.(?:ts|tsx|js|mjs)$/;
const nonKebabUiFiles = [];
for (const dir of [
  "apps/portal/src",
  "apps/admin/src",
  "packages/ui/src",
  ...SDK_PACKAGES.map((sdk) => `${sdk}/src`),
]) {
  const files = walkFiles(join(repoRoot, dir), (_, name) => /\.(ts|tsx|js|mjs)$/.test(name));
  for (const file of files) {
    const base = file.split("/").pop() ?? "";
    if (!KEBAB_FILE_RE.test(base)) {
      nonKebabUiFiles.push(relative(repoRoot, file));
    }
  }
}
ok(
  "前端、共享 UI 与 SDK 源码文件名全量符合 kebab-case",
  nonKebabUiFiles.length === 0,
  nonKebabUiFiles.length ? nonKebabUiFiles.join(", ") : "clean",
);

const uiEntrySource = readFileSync(join(repoRoot, "packages/ui/src/index.ts"), "utf8");
ok(
  "@idp/ui 导出使用标准无前缀组件名（零 Ui* 导出）",
  !/\bUi[A-Z]\w*/.test(uiEntrySource),
);

// ---------- 5. 开源代码、文档、示例与测试内部代号/私人域名拦截与外部沙箱元数据校验 ----------
// 正式放行对外 SDK 包名与导入前缀 @band-auth/* 及全大写公开常量（如 BAND_AUTH_LOCALIZATIONS），继续严禁小写内部前缀 band_auth_ 与内部代号
const BRAND_COUPLED_ID_RE = /BandAuth-PasswordChecker|@zeph\/|zeph-auth|aistudio/i;
// 仅从 Git 忽略的本机文件读取私有词表；日志只报告文件名。
const termsFile = join(repoRoot, "docs/internal/private-terms.txt");
const privateTerms = existsSync(termsFile)
  ? readFileSync(termsFile, "utf8").split(/\r?\n/).map((term) => term.trim().toLowerCase()).filter(Boolean)
  : [];
// 发版门禁（ARCH_REQUIRE_PRIVATE_TERMS=1）下私有词表缺失即失败，杜绝词表被误删后静默放行私有域名泄露。
const requirePrivateTerms = process.env.ARCH_REQUIRE_PRIVATE_TERMS === "1";
if (!privateTerms.length) {
  if (requirePrivateTerms) {
    ok(
      "发版门禁要求本机私有词表已配置（ARCH_REQUIRE_PRIVATE_TERMS=1）",
      false,
      "docs/internal/private-terms.txt 缺失或为空：发版前必须配置本机私有词表",
    );
  } else {
    console.warn("[arch] 未配置本机私有词表，仅执行通用公开内容检查（发版门禁会强制要求）");
  }
}
function containsPrivateTerm(text) {
  const normalized = text.toLowerCase().replaceAll("\\.", ".");
  return privateTerms.some((term) => normalized.includes(term));
}
const BRAND_COUPLED_LOWER_RE = /band_auth_/;
const BRAND_SCAN_EXT_RE = /\.(ts|tsx|js|mjs|json|jsonc|md|yaml|yml|html|css|sql|toml)$/;
const BRAND_SCAN_ALLOWLIST = new Set(["scripts/check-architecture.mjs"]);
const brandViolations = [];

function isBrandScanExcluded(rel) {
  return (
    BRAND_SCAN_ALLOWLIST.has(rel) ||
    rel.startsWith("docs/internal/") ||
    rel === "docs/internal" ||
    rel.startsWith("docs/brand/") ||
    rel === "docs/brand" ||
    rel.includes("/migrations/") ||
    rel.includes("/test/")
  );
}

const brandScanTargets = [
  ...["packages", "apps", "sdks", "docs", "examples", "tests"].flatMap((dir) =>
    walkFiles(join(repoRoot, dir), (full, name) => {
      const rel = relative(repoRoot, full);
      return !isBrandScanExcluded(rel) && BRAND_SCAN_EXT_RE.test(name);
    }),
  ),
  ...(existsSync(join(repoRoot, "README.md")) ? [join(repoRoot, "README.md")] : []),
];

for (const file of brandScanTargets) {
  const rel = relative(repoRoot, file);
  const text = readFileSync(file, "utf8");
  if (BRAND_COUPLED_ID_RE.test(text) || BRAND_COUPLED_LOWER_RE.test(text) || containsPrivateTerm(text)) {
    brandViolations.push(rel);
  }
}
ok(
  "源码、SDK、文档、示例与测试无项目私有前缀或私人域名硬编码",
  brandViolations.length === 0,
  brandViolations.length ? brandViolations.join(", ") : "brand-neutral",
);

// 更新日志、更新碎片、AGENTS.md 等与发版相关的公开文档：禁止出现私有项目/站点名。
// 公开发版文档不得包含本机路径、私库地址或未审核的外链。
const RELEASE_DOC_INTERNAL_RE = /(?:\/Users\/|\/home\/|[a-z]:\\Users\\|git@[^\s:]+:|https?:\/\/(?!github\.com\/Musxi\/band-auth(?:[\s/#?]|$)))/i;
const releaseDocTargets = [
  "CHANGELOG.md",
  "AGENTS.md",
  "CLAUDE.md",
  ...walkFiles(join(repoRoot, ".changes"), (_full, name) => name.endsWith(".md")).map((f) => relative(repoRoot, f)),
].filter((rel) => existsSync(join(repoRoot, rel)));
const releaseDocViolations = releaseDocTargets.filter((rel) => {
  const text = readFileSync(join(repoRoot, rel), "utf8");
  return RELEASE_DOC_INTERNAL_RE.test(text) || containsPrivateTerm(text);
});
ok(
  "更新日志 / 更新碎片 / AGENTS.md 不含私有项目或站点名",
  releaseDocViolations.length === 0,
  releaseDocViolations.length ? releaseDocViolations.join(", ") : "clean",
);

const sandboxArtifacts = ["metadata.json", "public/assets/aistudio", ".aistudio"].filter((rel) =>
  existsSync(join(repoRoot, rel)),
);
ok(
  "仓库无外部预览沙箱残留文件（metadata.json / aistudio）",
  sandboxArtifacts.length === 0,
  sandboxArtifacts.length ? sandboxArtifacts.join(", ") : "clean",
);

// ---------- 6. 单文件行数上限 ----------
const UI_LINE_LIMIT = 600;
const BACKEND_LINE_LIMIT = 800;

const uiOversized = [];
for (const dir of [
  "apps/portal/src",
  "apps/admin/src",
  "packages/ui/src",
  ...SDK_PACKAGES.map((sdk) => `${sdk}/src`),
]) {
  const files = walkFiles(join(repoRoot, dir), (_, name) => /\.(ts|tsx|js|mjs)$/.test(name));
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n").length;
    if (lines > UI_LINE_LIMIT) {
      uiOversized.push(`${relative(repoRoot, file)} (${lines}L > ${UI_LINE_LIMIT}L)`);
    }
  }
}
ok(
  `前端与 SDK 单文件行数 <= ${UI_LINE_LIMIT}`,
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

// ---------- 7. 内部文档隔离门禁（docs/internal/ 仅本地保留，禁止纳入 Git 跟踪） ----------
const gitignorePath = join(repoRoot, ".gitignore");
const gitignoreText = existsSync(gitignorePath) ? readFileSync(gitignorePath, "utf8") : "";
const hasInternalIgnoreRule = /^\s*docs\/internal\/?\s*$/m.test(gitignoreText);
let trackedInternalDocs = [];
let internalDocsGitError = null;
if (existsSync(join(repoRoot, ".git"))) {
  try {
    const output = execFileSync("git", ["ls-files", "docs/internal"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
    trackedInternalDocs = output ? output.split(/\r?\n/).filter(Boolean) : [];
  } catch (err) {
    if (err && err.code === "ENOENT") {
      // git 可执行文件缺失：非标准环境，仅保留 .gitignore 规则校验
      console.warn("[arch] 未找到 git 可执行文件，跳过 docs/internal 跟踪校验");
    } else {
      // git 存在但命令失败：不得静默当作“未跟踪”，必须暴露为门禁失败
      internalDocsGitError = err instanceof Error ? err.message : String(err);
    }
  }
}
ok(
  "内部文档目录 docs/internal/ 已忽略且未被 Git 跟踪",
  hasInternalIgnoreRule && trackedInternalDocs.length === 0 && !internalDocsGitError,
  internalDocsGitError
    ? `git ls-files 执行失败：${internalDocsGitError}`
    : !hasInternalIgnoreRule
      ? ".gitignore 缺少 docs/internal/ 规则"
      : trackedInternalDocs.length
        ? `tracked: ${trackedInternalDocs.join(", ")}`
        : "gitignored & untracked",
);

// ---------- 8. Better Auth 模型隔离登记覆盖率校验（MODEL_SCOPE 全覆盖迁移链） ----------
const VALID_MODEL_SCOPES = new Set(["pool", "global", "key_prefixed"]);
const poolScopePath = join(repoRoot, "packages/auth/src/pool-scope.ts");
const migrationsDir = join(repoRoot, "apps/idp/migrations");

const modelScopeMap = new Map();
const invalidScopeEntries = [];
if (existsSync(poolScopePath)) {
  const poolScopeText = readFileSync(poolScopePath, "utf8");
  const scopeBlockMatch = /export\s+const\s+MODEL_SCOPE\b[^=]*=\s*\{([\s\S]*?)\n\};/.exec(
    poolScopeText,
  );
  if (scopeBlockMatch) {
    const cleanedBlock = scopeBlockMatch[1]
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    const entryRe = /(?:["']([A-Za-z0-9_]+)["']|([A-Za-z0-9_]+))\s*:\s*["']([^"']+)["']/g;
    for (const match of cleanedBlock.matchAll(entryRe)) {
      const modelName = match[1] || match[2];
      const scopeValue = match[3];
      if (!VALID_MODEL_SCOPES.has(scopeValue)) {
        invalidScopeEntries.push(`${modelName}=${scopeValue}`);
      } else {
        modelScopeMap.set(modelName, scopeValue);
      }
    }
  }
}

const sqlTables = [];
if (existsSync(migrationsDir)) {
  const migrationFiles = readdirSync(migrationsDir)
    .filter((name) => /^\d{4}_.+\.sql$/i.test(name))
    .sort((a, b) => a.localeCompare(b));
  const migrationText = migrationFiles
    .map((name) => readFileSync(join(migrationsDir, name), "utf8"))
    .join("\n");
  const createTableRe = /create\s+table\s+(?:if\s+not\s+exists\s+)?["`]?([A-Za-z0-9_]+)["`]?/gi;
  const seen = new Set();
  for (const match of migrationText.matchAll(createTableRe)) {
    const tableName = match[1];
    if (!seen.has(tableName)) {
      seen.add(tableName);
      sqlTables.push(tableName);
    }
  }
}

const missingModelScopes = sqlTables.filter((tableName) => !modelScopeMap.has(tableName));
const modelCoverageOk =
  modelScopeMap.size > 0 &&
  sqlTables.length > 0 &&
  invalidScopeEntries.length === 0 &&
  missingModelScopes.length === 0;

ok(
  "Better Auth 模型隔离登记覆盖率校验（MODEL_SCOPE 全覆盖迁移链）",
  modelCoverageOk,
  modelScopeMap.size === 0
    ? "packages/auth/src/pool-scope.ts 缺少有效 MODEL_SCOPE 登记"
    : sqlTables.length === 0
      ? "apps/idp/migrations/ 未解析到建表语句"
      : invalidScopeEntries.length
        ? `非法作用域值: ${invalidScopeEntries.join(", ")}`
        : missingModelScopes.length
          ? `未在 MODEL_SCOPE 登记: ${missingModelScopes.join(", ")}`
          : `${sqlTables.length}/${sqlTables.length} tables covered (${modelScopeMap.size} registered)`,
);

// ---------- 9. 依赖方向铁律（packages/* 严禁反向引用或依赖 @band-auth/*） ----------
const reverseDepViolations = [];
const packagesRoot = join(repoRoot, "packages");
if (existsSync(packagesRoot)) {
  for (const entry of readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const pkgDir = join(packagesRoot, entry.name);
    const pkgJsonPath = join(pkgDir, "package.json");
    if (existsSync(pkgJsonPath)) {
      const pkgJson = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
      for (const sec of ["dependencies", "devDependencies", "peerDependencies"]) {
        for (const dep of Object.keys(pkgJson[sec] ?? {})) {
          if (dep.startsWith("@band-auth/")) {
            reverseDepViolations.push(`packages/${entry.name}/package.json:${sec}.${dep}`);
          }
        }
      }
    }
    const srcFiles = walkFiles(join(pkgDir, "src"), (_, name) => /\.(ts|tsx|js|mjs)$/.test(name));
    for (const file of srcFiles) {
      const content = readFileSync(file, "utf8");
      for (const match of content.matchAll(IMPORT_SPECIFIER_RE)) {
        const spec = match[1] || match[2] || "";
        if (spec.startsWith("@band-auth/")) {
          reverseDepViolations.push(`${relative(repoRoot, file)} -> ${spec}`);
        }
      }
    }
  }
}
ok(
  "依赖方向铁律（packages/* 严禁引用或依赖 @band-auth/*）",
  reverseDepViolations.length === 0,
  reverseDepViolations.length ? reverseDepViolations.join(", ") : "clean",
);

// ---------- 10. 第三方开源移植合规门禁（双向对齐 THIRD_PARTY_NOTICES.md 与源码头注释） ----------
const noticesPath = join(repoRoot, "THIRD_PARTY_NOTICES.md");
const noticesExists = existsSync(noticesPath);
const noticesText = noticesExists ? readFileSync(noticesPath, "utf8") : "";
const noticesValid = noticesExists && /\bMIT\b/.test(noticesText) && /better-auth-ui/i.test(noticesText);

function parsePortedManifestFromNotices(markdown) {
  const manifest = new Set();
  const sectionMatch = /##\s*1\.\s*better-auth-ui([\s\S]*?)(?:\n---\n|\n##\s*2\.)/.exec(markdown);
  if (!sectionMatch) return manifest;
  for (const line of sectionMatch[1].split(/\r?\n/)) {
    if (!/^\s*-\s+\*\*/.test(line) || /源码标注约定/.test(line)) continue;
    const colonIdx = line.indexOf("：");
    const labelPart = colonIdx >= 0 ? line.slice(0, colonIdx) : line;
    const itemsPart = colonIdx >= 0 ? line.slice(colonIdx + 1) : "";
    const dirHints = [...labelPart.matchAll(/`([a-z0-9-]+\/)`/g)].map((m) => m[1]);
    const defaultPrefix = dirHints.length >= 1 ? dirHints[0] : "";
    for (const m of itemsPart.matchAll(/`([^`]+\.(?:ts|tsx|js|mjs))`/g)) {
      const entry = m[1];
      if (entry.startsWith("sdks/")) {
        manifest.add(entry);
        continue;
      }
      const relFromReactSrc = entry.includes("/") ? entry : `${defaultPrefix}${entry}`;
      manifest.add(`sdks/react/src/${relFromReactSrc}`);
    }
  }
  return manifest;
}

const listedPortedFiles = parsePortedManifestFromNotices(noticesText);
const actualPortedFiles = new Set();
const portedComplianceViolations = [];
const sdkSrcFiles = walkFiles(join(repoRoot, "sdks"), (_, name) => /\.(ts|tsx|js|mjs)$/.test(name));
for (const file of sdkSrcFiles) {
  const rel = relative(repoRoot, file);
  const content = readFileSync(file, "utf8");
  if (/Ported from better-auth-ui/i.test(content)) {
    actualPortedFiles.add(rel);
    const hasRepo = /(?:daveycodez|daveyplate)\/better-auth-ui|https:\/\/github\.com\/(?:daveycodez|daveyplate)\/better-auth-ui/i.test(content);
    const hasLicense = /\bMIT\b/i.test(content);
    if (!hasRepo || !hasLicense) {
      portedComplianceViolations.push(rel);
    }
  }
}
const missingInNotices = [...actualPortedFiles].filter((f) => !listedPortedFiles.has(f)).sort();
const missingInSource = [...listedPortedFiles]
  .filter((f) => !actualPortedFiles.has(f))
  .sort();
const bidirectionalAligned =
  listedPortedFiles.size > 0 &&
  missingInNotices.length === 0 &&
  missingInSource.length === 0;

ok(
  "第三方开源移植合规门禁（THIRD_PARTY_NOTICES.md 与 MIT 来源注释双向对齐）",
  noticesValid && portedComplianceViolations.length === 0 && bidirectionalAligned,
  !noticesExists
    ? "缺少根目录 THIRD_PARTY_NOTICES.md"
    : !noticesValid
      ? "THIRD_PARTY_NOTICES.md 缺少 MIT 或 better-auth-ui 声明"
      : portedComplianceViolations.length
        ? `移植文件缺少仓库或 MIT 注释: ${portedComplianceViolations.join(", ")}`
        : missingInNotices.length
          ? `源码已标注移植但未列入 THIRD_PARTY_NOTICES.md: ${missingInNotices.join(", ")}`
          : missingInSource.length
            ? `THIRD_PARTY_NOTICES.md 清单文件缺失或未标注来源注释: ${missingInSource.join(", ")}`
            : `notices & headers bidirectional aligned (${actualPortedFiles.size} files)`,
);

if (failures.length) {
  console.error(`[arch] FAIL — ${failures.length} 项架构门禁未通过`);
  process.exit(1);
}
console.log("[arch] OK — 全部架构、命名与开源中性化门禁通过");

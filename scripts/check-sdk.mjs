// SDK 打包契约与 gzip 产物体积门禁：
// 1. 校验全部 8 个 @band-auth/* 包的 type="module"、sideEffects、exports 映射与对应产物/声明文件存在性；
// 2. 使用 zlib.gzipSync(..., { level: 9 }) 按字节数 (KB = 1024) 强制校验 gzip 体积上限。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const KB = 1024;
const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

const SDK_DIRS = [
  "oidc-client",
  "js",
  "react",
  "server",
  "astro",
  "hono",
  "pages",
  "next",
];

const failures = [];

function record(ok, label, detail = "") {
  console.log(`[sdk] ${ok ? "PASS" : "FAIL"} ${label}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures.push(`${label}${detail ? ` (${detail})` : ""}`);
}

function collectExportTargets(value, out = []) {
  if (typeof value === "string") {
    out.push(value);
    return out;
  }
  if (value && typeof value === "object") {
    for (const val of Object.values(value)) {
      collectExportTargets(val, out);
    }
  }
  return out;
}

function collectJsFiles(dirPath) {
  if (!existsSync(dirPath)) return [];
  const results = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.name.endsWith(".js")) {
      results.push(full);
    }
  }
  return results.sort();
}

function measureGzipBytes(filePaths) {
  let rawBytes = 0;
  let gzipBytes = 0;
  for (const filePath of filePaths) {
    const buf = readFileSync(filePath);
    rawBytes += buf.length;
    gzipBytes += gzipSync(buf, { level: 9 }).length;
  }
  return { rawBytes, gzipBytes };
}

function formatKiB(bytes) {
  return `${(bytes / KB).toFixed(2)} KiB (${bytes} B)`;
}

// 1. 校验 8 个 SDK 包清单与 exports 目标文件存在性
for (const dir of SDK_DIRS) {
  const pkgRoot = join(repoRoot, "sdks", dir);
  const pkgJsonPath = join(pkgRoot, "package.json");
  if (!existsSync(pkgJsonPath)) {
    record(false, `sdks/${dir}/package.json 存在性`, "文件缺失");
    continue;
  }

  const pkg = JSON.parse(readFileSync(pkgJsonPath, "utf8"));
  const pkgName = pkg.name ?? `sdks/${dir}`;

  record(
    pkg.type === "module",
    `${pkgName} ESM 声明`,
    `type=${String(pkg.type)}`,
  );

  const sideEffectsOk =
    pkgName === "@band-auth/react"
      ? Array.isArray(pkg.sideEffects) && pkg.sideEffects.includes("*.css")
      : pkg.sideEffects === false;
  record(
    sideEffectsOk,
    `${pkgName} sideEffects 配置`,
    `sideEffects=${JSON.stringify(pkg.sideEffects)}`,
  );

  const hasExportsObj =
    Boolean(pkg.exports) &&
    typeof pkg.exports === "object" &&
    !Array.isArray(pkg.exports) &&
    Object.keys(pkg.exports).length > 0;

  if (!hasExportsObj) {
    record(false, `${pkgName} exports 映射`, "缺少有效的 exports 对象");
    continue;
  }

  const targets = collectExportTargets(pkg.exports);
  const missing = [];
  const invalidPaths = [];
  for (const relTarget of targets) {
    if (!relTarget.startsWith("./")) {
      invalidPaths.push(relTarget);
      continue;
    }
    const resolved = resolve(pkgRoot, relTarget);
    const relFromPkg = relative(pkgRoot, resolved);
    if (relFromPkg.startsWith("..")) {
      invalidPaths.push(relTarget);
      continue;
    }
    if (!existsSync(resolved)) {
      missing.push(relTarget);
    }
  }

  record(
    invalidPaths.length === 0 && missing.length === 0,
    `${pkgName} exports 产物与类型声明存在性 (${targets.length} 项)`,
    invalidPaths.length
      ? `非法路径: ${invalidPaths.join(", ")}`
      : missing.length
        ? `缺失产物（请先运行 pnpm build）: ${missing.join(", ")}`
        : "all present",
  );
}

// 2. Gzip (level=9) 产物体积预算强校验（1 KB = 1024 B）
const reactChunksDir = join(repoRoot, "sdks/react/dist/chunks");
const reactChunks = collectJsFiles(reactChunksDir);

const BUDGETS = [
  {
    label: "@band-auth/js (dist/*.js)",
    files: () => collectJsFiles(join(repoRoot, "sdks/js/dist")),
    maxKb: 15,
  },
  {
    label: "@band-auth/react (dist/index.js + chunks)",
    files: () => [
      join(repoRoot, "sdks/react/dist/index.js"),
      ...reactChunks,
    ],
    maxKb: 70,
  },
  {
    label: "@band-auth/react/admin (dist/admin/index.js + chunks)",
    files: () => [
      join(repoRoot, "sdks/react/dist/admin/index.js"),
      ...reactChunks,
    ],
    maxKb: 90,
  },
  {
    label: "@band-auth/react/styles.css",
    files: () => [join(repoRoot, "sdks/react/dist/styles.css")],
    maxKb: 25,
  },
  {
    label: "@band-auth/server (dist/*.js)",
    files: () => collectJsFiles(join(repoRoot, "sdks/server/dist")),
    maxKb: 15,
  },
  {
    label: "@band-auth/astro (dist/index.js)",
    files: () => [join(repoRoot, "sdks/astro/dist/index.js")],
    maxKb: 3,
  },
  {
    label: "@band-auth/hono (dist/index.js)",
    files: () => [join(repoRoot, "sdks/hono/dist/index.js")],
    maxKb: 3,
  },
  {
    label: "@band-auth/pages (dist/index.js)",
    files: () => [join(repoRoot, "sdks/pages/dist/index.js")],
    maxKb: 3,
  },
  {
    label: "@band-auth/next (dist/index.js)",
    files: () => [join(repoRoot, "sdks/next/dist/index.js")],
    maxKb: 3,
  },
];

for (const budget of BUDGETS) {
  const files = budget.files();
  const missingFiles = files.filter((f) => !existsSync(f));
  if (files.length === 0 || missingFiles.length > 0) {
    record(
      false,
      `${budget.label} gzip <= ${budget.maxKb} KB`,
      files.length === 0
        ? "未找到构建产物（请先运行 pnpm build）"
        : `缺失产物: ${missingFiles.map((f) => relative(repoRoot, f)).join(", ")}`,
    );
    continue;
  }

  const { rawBytes, gzipBytes } = measureGzipBytes(files);
  const maxBytes = budget.maxKb * KB;
  record(
    gzipBytes <= maxBytes,
    `${budget.label} gzip <= ${budget.maxKb} KB`,
    `raw ${formatKiB(rawBytes)} / gzip ${formatKiB(gzipBytes)} (${files.length} files)`,
  );
}

if (failures.length > 0) {
  console.error(`[sdk] FAIL — ${failures.length} 项 SDK 校验未通过`);
  process.exit(1);
}
console.log("[sdk] OK — 全部 8 个 @band-auth/* 包契约与 gzip 体积预算校验通过");

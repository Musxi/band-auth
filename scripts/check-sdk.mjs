// SDK 打包契约与 gzip 产物体积门禁：
// 1. 校验全部 9 个 @band-auth/* 包的 type="module"、sideEffects、exports 映射、files 声明及对应产物/声明/SQL/README 文件存在性；
// 2. 扫描全部 sdks/*/dist/**（.js 与 .d.ts）严禁残留内部工作区引用 (@idp/)；
// 3. 使用 zlib.gzipSync(..., { level: 9 }) 按字节数 (KB = 1024) 强制校验 gzip 体积上限；
// 4. 校验文档、Admin 代码生成器与 examples 中引用的 SDK 导出符号、useSession() 解构字段及 .env 环境变量一致性。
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
  "web",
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

function collectFiles(dirPath, matchFn, skipDirs = new Set()) {
  if (!existsSync(dirPath)) return [];
  const results = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full, matchFn, skipDirs));
    } else if (matchFn(entry.name)) {
      results.push(full);
    }
  }
  return results.sort();
}

const isJsFile = (name) => name.endsWith(".js");
const isDistArtifact = (name) => name.endsWith(".js") || name.endsWith(".d.ts");
const isTsSource = (name) => name.endsWith(".ts") || name.endsWith(".tsx");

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

// 1. 校验 9 个 SDK 包清单与 exports 目标文件存在性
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
      : pkgName === "@band-auth/web"
        ? Array.isArray(pkg.sideEffects) && pkg.sideEffects.includes("dist/index.js")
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

  // 校验 pkg.files 声明的目录/README/SQL 资源存在性
  const filesEntries = Array.isArray(pkg.files) ? pkg.files : [];
  const missingFilesEntries = filesEntries.filter((entry) => !existsSync(resolve(pkgRoot, entry)));
  if (dir === "server" && !existsSync(join(pkgRoot, "sql/session-store.sql"))) {
    missingFilesEntries.push("sql/session-store.sql");
  }
  record(
    filesEntries.length > 0 && missingFilesEntries.length === 0,
    `${pkgName} files 清单资源存在性 (${filesEntries.length} 项)`,
    filesEntries.length === 0
      ? "files 列表为空"
      : missingFilesEntries.length
        ? `缺失资源: ${missingFilesEntries.join(", ")}`
        : "all present",
  );

  // 校验构建产物 dist/** (.js / .d.ts) 严禁残留 @idp/* 内部引用
  if (dir !== "oidc-client") {
    const artifacts = collectFiles(join(pkgRoot, "dist"), isDistArtifact);
    const leakedRefs = [];
    const IDP_LEAK_RE = /from\s+["']@idp\/|import\s*\(\s*["']@idp\//;
    for (const artifactPath of artifacts) {
      const text = readFileSync(artifactPath, "utf8");
      if (IDP_LEAK_RE.test(text)) {
        leakedRefs.push(relative(repoRoot, artifactPath));
      }
    }
    record(
      artifacts.length > 0 && leakedRefs.length === 0,
      `${pkgName} dist 产物纯洁度（零 @idp/ 残留）`,
      artifacts.length === 0
        ? "未找到 dist 产物（请先运行 pnpm build）"
        : leakedRefs.length
          ? `残留内部引用: ${leakedRefs.join(", ")}`
          : `clean (${artifacts.length} files)`,
    );
  }
}

// 2. Gzip (level=9) 产物体积预算强校验（1 KB = 1024 B）
const reactChunksDir = join(repoRoot, "sdks/react/dist/chunks");
const reactChunks = collectFiles(reactChunksDir, isJsFile);

const BUDGETS = [
  {
    label: "@band-auth/oidc-client (src/index.js)",
    files: () => [join(repoRoot, "sdks/oidc-client/src/index.js")],
    maxKb: 10,
  },
  {
    label: "@band-auth/js (dist/*.js)",
    files: () => collectFiles(join(repoRoot, "sdks/js/dist"), isJsFile).filter((file) => {
      const rel = relative(join(repoRoot, "sdks/js/dist"), file).replace(/\\/gu, "/");
      return !rel.startsWith("auth/") && !rel.startsWith("theme/");
    }),
    maxKb: 15,
  },
  {
    label: "@band-auth/js/auth (dist/auth/*.js)",
    files: () => collectFiles(join(repoRoot, "sdks/js/dist/auth"), isJsFile),
    maxKb: 10,
  },
  {
    label: "@band-auth/js/theme (dist/theme/*.js)",
    files: () => collectFiles(join(repoRoot, "sdks/js/dist/theme"), isJsFile),
    maxKb: 7,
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
    label: "@band-auth/web loader (dist/index.js)",
    files: () => [join(repoRoot, "sdks/web/dist/index.js")],
    maxKb: 4,
  },
  {
    label: "@band-auth/web modal chunk (dist/modal-bootstrap-*.js)",
    files: () => collectFiles(join(repoRoot, "sdks/web/dist"), (name) => name.startsWith("modal-bootstrap-") && isJsFile(name)),
    maxKb: 182,
  },
  {
    // 16 KB：回调换票后默认拉取 UserInfo 补充 email/name 等 profile claims（fetchUserInfo），
    // 该合法功能使产物较 15 KB 预算增长约 120 B（gzip），故上调契约上限以反映真实功能范围。
    label: "@band-auth/server (dist/*.js)",
    files: () => collectFiles(join(repoRoot, "sdks/server/dist"), isJsFile),
    maxKb: 16,
  },
  {
    label: "@band-auth/astro (dist/index.js)",
    files: () => [join(repoRoot, "sdks/astro/dist/index.js")],
    maxKb: 4,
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

// 3. 文档 / 代码生成器 / 示例 SDK 导出符号、UseSessionResult 字段与 .env 一致性门禁
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
const SKIP_SCAN_DIRS = new Set(["node_modules", "dist"]);

const SDK_DTS_ENTRIES = {
  "@band-auth/oidc-client": existsSync(join(repoRoot, "sdks/oidc-client/dist/index.d.ts"))
    ? join(repoRoot, "sdks/oidc-client/dist/index.d.ts")
    : join(repoRoot, "sdks/oidc-client/src/index.d.ts"),
  "@band-auth/js": join(repoRoot, "sdks/js/dist/index.d.ts"),
  "@band-auth/js/auth": join(repoRoot, "sdks/js/dist/auth/index.d.ts"),
  "@band-auth/js/theme": join(repoRoot, "sdks/js/dist/theme/index.d.ts"),
  "@band-auth/react": join(repoRoot, "sdks/react/dist/index.d.ts"),
  "@band-auth/react/admin": join(repoRoot, "sdks/react/dist/admin/index.d.ts"),
  "@band-auth/web": join(repoRoot, "sdks/web/dist/index.d.ts"),
  "@band-auth/server": join(repoRoot, "sdks/server/dist/index.d.ts"),
  "@band-auth/astro": join(repoRoot, "sdks/astro/dist/index.d.ts"),
  "@band-auth/hono": join(repoRoot, "sdks/hono/dist/index.d.ts"),
  "@band-auth/pages": join(repoRoot, "sdks/pages/dist/index.d.ts"),
  "@band-auth/next": join(repoRoot, "sdks/next/dist/index.d.ts"),
};

function resolveDtsTarget(fromFile, specifier) {
  if (!specifier.startsWith(".")) return SDK_DTS_ENTRIES[specifier] ?? null;
  const baseDir = dirname(fromFile);
  const candidates = specifier.endsWith(".js")
    ? [resolve(baseDir, `${specifier.slice(0, -3)}.d.ts`), resolve(baseDir, `${specifier.slice(0, -3)}/index.d.ts`)]
    : specifier.endsWith(".d.ts")
      ? [resolve(baseDir, specifier)]
      : [resolve(baseDir, `${specifier}.d.ts`), resolve(baseDir, specifier, "index.d.ts")];
  return candidates.find((p) => existsSync(p)) ?? null;
}

function extractDtsExports(entryPath, visited = new Set()) {
  const symbols = new Set();
  const absPath = resolve(entryPath);
  if (visited.has(absPath) || !existsSync(absPath)) return symbols;
  visited.add(absPath);

  const code = stripComments(readFileSync(absPath, "utf8"));
  let match;
  const starRe = /\bexport\s+\*\s+from\s+["']([^"']+)["']/g;
  while ((match = starRe.exec(code)) !== null) {
    const target = resolveDtsTarget(absPath, match[1]);
    if (target) for (const sym of extractDtsExports(target, visited)) symbols.add(sym);
  }
  const braceRe = /\bexport\s+(?:type\s+)?\{([^}]*)\}(?:\s*from\s*["'][^"']+["'])?/g;
  while ((match = braceRe.exec(code)) !== null) {
    for (const rawItem of match[1].split(",")) {
      const cleaned = rawItem.trim().replace(/^type\s+/, "").trim();
      if (!cleaned) continue;
      const alias = cleaned.match(/^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/);
      if (alias) symbols.add(alias[2]);
      else if (/^[A-Za-z_$][\w$]*$/.test(cleaned)) symbols.add(cleaned);
    }
  }
  const declRe = /\bexport\s+(?:declare\s+)?(?:abstract\s+)?(?:function|const|let|var|class|interface|type|enum)\s+([A-Za-z_$][\w$]*)/g;
  while ((match = declRe.exec(code)) !== null) symbols.add(match[1]);
  return symbols;
}

function extractUseSessionFields(typesPath) {
  const fields = new Set();
  if (!existsSync(typesPath)) return fields;
  const code = stripComments(readFileSync(typesPath, "utf8"));
  const iface = code.match(/\bexport\s+interface\s+UseSessionResult\s*\{([\s\S]*?)\n\}/);
  if (!iface) return fields;
  for (const line of iface[1].split(/\r?\n/)) {
    const prop = line.trim().match(/^([A-Za-z_$][\w$]*)\??\s*:/);
    if (prop) fields.add(prop[1]);
  }
  return fields;
}

function skipQuoted(text, startIdx, quote) {
  for (let i = startIdx + 1; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === quote) return i;
  }
  return text.length - 1;
}

function skipTemplateLiteral(text, startIdx) {
  for (let i = startIdx + 1; i < text.length; i += 1) {
    if (text[i] === "\\") i += 1;
    else if (text[i] === "$" && text[i + 1] === "{") {
      const endExpr = scanBalancedDelimiter(text, i + 1, "{", "}");
      if (endExpr === -1) return text.length - 1;
      i = endExpr;
    } else if (text[i] === "`") return i;
  }
  return text.length - 1;
}

function scanBalancedDelimiter(text, startIdx, openChar, closeChar) {
  let depth = 0;
  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "'" || ch === "\"") i = skipQuoted(text, i, ch);
    else if (ch === "`") i = skipTemplateLiteral(text, i);
    else if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i + 2);
      i = nl === -1 ? text.length : nl;
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else if (ch === openChar) depth += 1;
    else if (ch === closeChar && --depth === 0) return i;
  }
  return -1;
}

function verifyDocsAndExamples() {
  const exportSymbolMap = {};
  const missingDts = [];
  for (const [pkgName, entryPath] of Object.entries(SDK_DTS_ENTRIES)) {
    if (!existsSync(entryPath)) missingDts.push(`${pkgName} (${relative(repoRoot, entryPath)})`);
    else exportSymbolMap[pkgName] = extractDtsExports(entryPath);
  }
  record(
    missingDts.length === 0 && Object.values(exportSymbolMap).every((s) => s.size > 0),
    "SDK .d.ts 导出符号表解析",
    missingDts.length ? `缺失类型声明: ${missingDts.join(", ")}` : `${Object.keys(exportSymbolMap).length} 个入口解析完成`,
  );

  const useSessionFields = extractUseSessionFields(join(repoRoot, "sdks/react/src/types.ts"));
  record(
    useSessionFields.size > 0,
    "UseSessionResult 字段集合解析",
    useSessionFields.size > 0 ? [...useSessionFields].join(", ") : "未能提取 UseSessionResult 字段",
  );

  const targets = [
    "apps/admin/src/modules/tenants/site-snippets-tab.tsx",
    "docs/TENANT-INTEGRATION-GUIDE.md",
    "docs/TENANT-AUTH-LIFECYCLE.md",
    "docs/SERVER-SDK.md",
    "docs/ADMIN-WIDGETS.md",
    "docs/USER-MANAGEMENT-UI-GUIDE.md",
    "docs/WEBHOOKS.md",
    "docs/SMS-GATEWAY.md",
    "docs/HEADLESS-API.md",
    "docs/TENANT-INTEGRATION-v1.md",
    ...SDK_DIRS.map((dir) => `sdks/${dir}/README.md`),
    ...collectFiles(join(repoRoot, "examples"), isTsSource, SKIP_SCAN_DIRS).map((abs) => relative(repoRoot, abs)),
  ];

  const symbolErrors = [];
  const hookErrors = [];
  const missingTargets = [];
  let importCount = 0;
  let hookCount = 0;

  for (const relPath of targets) {
    const fullPath = join(repoRoot, relPath);
    if (!existsSync(fullPath)) {
      missingTargets.push(relPath);
      continue;
    }
    const content = readFileSync(fullPath, "utf8");
    let match;
    const importRe = /\bimport\s+(?:type\s+)?(?:[A-Za-z_$][\w$]*\s*,\s*)?\{([^}]*)\}\s*from\s*["'](@band-auth\/[^"']+)["']/g;
    while ((match = importRe.exec(content)) !== null) {
      const exportsSet = exportSymbolMap[match[2]];
      if (!exportsSet) {
        symbolErrors.push(`${relPath}: 未知入口 ${match[2]}`);
        continue;
      }
      for (const rawSpec of match[1].split(",")) {
        const cleaned = rawSpec.trim().replace(/^type\s+/, "").trim();
        if (!cleaned) continue;
        const importedName = cleaned.split(/\s+as\s+/)[0].trim();
        importCount += 1;
        if (!exportsSet.has(importedName)) symbolErrors.push(`${relPath}: ${match[2]} 未导出 "${importedName}"`);
      }
    }
    const useSessionRe = /\b(?:const|let|var)\s+\{([^}]*)\}\s*=\s*useSession\s*\([^)]*\)/g;
    while ((match = useSessionRe.exec(content)) !== null) {
      for (const rawItem of match[1].split(",")) {
        const item = rawItem.trim();
        if (!item || item.startsWith("...")) continue;
        const fieldName = item.split(/\s*=\s*/)[0].trim().split(/\s*:\s*/)[0].trim();
        hookCount += 1;
        if (!useSessionFields.has(fieldName)) hookErrors.push(`${relPath}: useSession() 不存在字段 "${fieldName}"`);
      }
    }
  }

  record(
    missingTargets.length === 0 && symbolErrors.length === 0,
    `文档/生成器/示例 @band-auth/* 具名导入校验 (${importCount} symbols, ${targets.length} files)`,
    missingTargets.length ? `缺失目标文件: ${missingTargets.join(", ")}` : symbolErrors.length ? symbolErrors.join("; ") : "all valid",
  );
  record(
    hookErrors.length === 0,
    `文档/生成器/示例 useSession() 解构字段校验 (${hookCount} fields)`,
    hookErrors.length ? hookErrors.join("; ") : "all valid",
  );
}

function verifySiteSnippetsEnv() {
  const source = readFileSync(join(repoRoot, "apps/admin/src/modules/tenants/site-snippets-tab.tsx"), "utf8");
  const envErrors = [];
  const modes = ["hosted", "modal", "embedded", "headless", "astro"];
  let envRefCount = 0;

  for (const kind of modes) {
    const kindMatch = new RegExp(`\\b${kind}\\s*:\\s*\\{`).exec(source);
    if (!kindMatch) {
      envErrors.push(`未找到形态 "${kind}" 定义`);
      continue;
    }
    const blockStart = kindMatch.index + kindMatch[0].length - 1;
    const blockEnd = scanBalancedDelimiter(source, blockStart, "{", "}");
    if (blockEnd === -1) {
      envErrors.push(`形态 "${kind}" 对象边界解析失败`);
      continue;
    }
    const blockText = source.slice(blockStart, blockEnd + 1);
    const envField = /\benvTemplate\s*:\s*/.exec(blockText);
    const codeField = /\bcode\s*:\s*`/.exec(blockText);
    if (!envField || !codeField) {
      envErrors.push(`形态 "${kind}" 缺少 envTemplate 或 code 字段`);
      continue;
    }

    const envStart = envField.index + envField[0].length;
    let envRaw = "";
    if (blockText[envStart] === "[") {
      const arrEnd = scanBalancedDelimiter(blockText, envStart, "[", "]");
      if (arrEnd !== -1) envRaw = blockText.slice(envStart, arrEnd + 1);
    } else if (blockText[envStart] === "`") {
      envRaw = blockText.slice(envStart, skipTemplateLiteral(blockText, envStart) + 1);
    }

    const declaredVars = new Set();
    let m;
    const envDeclRe = /(?:^|[\n"`])\s*([A-Z][A-Z0-9_]*)=/g;
    while ((m = envDeclRe.exec(envRaw)) !== null) declaredVars.add(m[1]);

    const codeStart = codeField.index + codeField[0].length - 1;
    const codeBody = blockText.slice(codeStart + 1, skipTemplateLiteral(blockText, codeStart));
    const procEnvRe = /\bprocess\.env\.([A-Z][A-Z0-9_]*)\b/g;
    while ((m = procEnvRe.exec(codeBody)) !== null) {
      envRefCount += 1;
      if (!declaredVars.has(m[1])) {
        envErrors.push(`形态 "${kind}" code 引用了 process.env.${m[1]}，但 envTemplate 未声明 ${m[1]}`);
      }
    }
  }

  record(
    envErrors.length === 0,
    `Admin 代码生成器 .env 与示例代码环境变量一致性 (${modes.length} modes, ${envRefCount} refs)`,
    envErrors.length ? envErrors.join("; ") : "all consistent",
  );
}

function verifyReactVariantOrder() {
  const reactSrcDir = join(repoRoot, "sdks/react/src");
  const files = collectFiles(reactSrcDir, isTsSource);
  const BAD_VARIANT_PREFIX_RE = /(?<=^|[\s"'`])[a-z0-9_\-[\]>&=*:./]+:ba:/g;
  const violations = [];

  for (const absPath of files) {
    const relPath = relative(repoRoot, absPath);
    const lines = readFileSync(absPath, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const matches = lines[i].match(BAD_VARIANT_PREFIX_RE);
      if (matches) {
        violations.push(`${relPath}:${i + 1} (${matches.join(", ")})`);
      }
    }
  }

  record(
    violations.length === 0,
    `sdks/react/src Tailwind v4 变体词序校验 (${files.length} files, 禁止 <variant>:ba:)`,
    violations.length ? violations.join("; ") : "all valid",
  );
}

function verifyWebLoaderPurity() {
  const loaderPath = join(repoRoot, "sdks/web/dist/index.js");
  if (!existsSync(loaderPath)) {
    record(false, "@band-auth/web loader 无 React 运行时依赖", "缺少 dist/index.js");
    return;
  }
  const source = readFileSync(loaderPath, "utf8");
  const reactImportRe = /(?:from\s*|import\s*\(\s*)["'](?:react|react-dom|@band-auth\/react)(?:\/[^"']*)?["']/;
  const dynamicChunks = [...source.matchAll(/import\(\s*["'](\.\/[^"']+)["']\s*\)/g)].map((m) => m[1]);
  record(
    !reactImportRe.test(source) && dynamicChunks.length === 1 && dynamicChunks[0].startsWith("./modal-bootstrap-"),
    "@band-auth/web loader 无 React 运行时依赖且仅懒加载弹窗 chunk",
    reactImportRe.test(source) ? "检测到 React 静态/动态导入" : `lazy chunks: ${dynamicChunks.join(", ") || "none"}`,
  );
}

verifyWebLoaderPurity();
verifyDocsAndExamples();
verifySiteSnippetsEnv();
verifyReactVariantOrder();

if (failures.length > 0) {
  console.error(`[sdk] FAIL — ${failures.length} 项 SDK 校验未通过`);
  process.exit(1);
}
console.log("[sdk] OK — 全部 9 个 @band-auth/* 包契约、gzip 体积预算及文档/生成器一致性校验通过");

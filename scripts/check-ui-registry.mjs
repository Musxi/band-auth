// 设计系统、Token 零漂移与 shadcn 组件注册表自动化门禁：
// 1. 校验 packages/ui/registry.json Schema 合法、所有 files 真实存在、本地 registryDependencies 无悬空引用，
//    且 packages/ui/src/index.ts 导出的全部组件模块均已被 registry.json 覆盖；
// 2. 调用 scripts/build-ui-registry.mjs --check 确认 docs/brand/registry/*.json 零漂移；
// 3. 调用 scripts/sync-design-tokens.mjs --check 确认 docs/brand/tokens.css -> theme.css / band-auth.css 零漂移；
// 4. 扫描 apps/portal/src/** 与 apps/admin/src/**：
//    - 禁止直接导入已在 @idp/ui 注册的 @radix-ui/react-(alert-dialog|dialog|dropdown-menu|separator|switch|tabs|tooltip)
//    - 禁止回潮硬编码 text-emerald-*、text-amber-*、rounded-xl、bg-muted/*
//    - 禁止管理台二级模块 apps/admin/src/modules/** 混用旧 CardHeader（统一改用 @idp/ui 的 PanelHeader）
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const UI_PACKAGE_ROOT = join(repoRoot, "packages/ui");
const UI_SRC_DIR = join(UI_PACKAGE_ROOT, "src");
const UI_INDEX_PATH = join(UI_SRC_DIR, "index.ts");
const REGISTRY_SOURCE_PATH = join(UI_PACKAGE_ROOT, "registry.json");

const KEBAB_NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const VALID_REGISTRY_TYPES = new Set([
  "registry:lib",
  "registry:block",
  "registry:component",
  "registry:ui",
  "registry:hook",
  "registry:theme",
  "registry:page",
  "registry:file",
  "registry:style",
  "registry:item",
]);

const NON_COMPONENT_UI_MODULES = new Set(["packages/ui/src/utils.ts"]);

const FORBIDDEN_APP_RADIX_RE =
  /^@radix-ui\/react-(?:alert-dialog|dialog|dropdown-menu|separator|switch|tabs|tooltip)(?:\/.*)?$/;

const FORBIDDEN_STYLE_PATTERNS = [
  {
    label: "text-emerald-*",
    re: /(?<![a-zA-Z0-9_-])text-emerald-[a-z0-9/[\]-]+/g,
    hint: "请改用 --status-success 或 StatusText",
  },
  {
    label: "text-amber-*",
    re: /(?<![a-zA-Z0-9_-])text-amber-[a-z0-9/[\]-]+/g,
    hint: "请改用 --status-warning 或 StatusText",
  },
  {
    label: "rounded-xl",
    re: /(?<![a-zA-Z0-9_-])rounded-xl(?![a-zA-Z0-9_-])/g,
    hint: "请改用 rounded-lg（8px 面板圆角）",
  },
  {
    label: "bg-muted/*",
    re: /(?<![a-zA-Z0-9_-])bg-muted\/[a-zA-Z0-9/[\].%-]+/g,
    hint: "请统一改用 bg-[var(--surface-header)] 或语义表面变量",
  },
];

const ADMIN_MODULES_PREFIX = "apps/admin/src/modules/";
const FORBIDDEN_ADMIN_MODULE_CARD_HEADER_RE = /\bCardHeader\b/;

const failures = [];

function normalizeSlashes(p) {
  return p.split(sep).join("/");
}

function report(name, passed, detail = "", items = []) {
  console.log(`[ui-registry] ${passed ? "PASS" : "FAIL"} ${name}${detail ? ` — ${detail}` : ""}`);
  for (const item of items) {
    console.log(`  - ${item}`);
  }
  if (!passed) failures.push(name);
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

function resolveRegistryFile(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  const normalized = rawPath.trim().replace(/\\/g, "/").replace(/^\.\//, "");
  const candidates = [resolve(repoRoot, normalized), resolve(UI_PACKAGE_ROOT, normalized)];
  for (const absPath of candidates) {
    if (absPath !== repoRoot && !absPath.startsWith(`${repoRoot}${sep}`)) continue;
    if (existsSync(absPath)) {
      return normalizeSlashes(relative(repoRoot, absPath));
    }
  }
  return null;
}

function resolveExportedUiModule(specifier) {
  if (!specifier.startsWith("./")) return null;
  const base = resolve(UI_SRC_DIR, specifier);
  const candidates = [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    join(base, "index.tsx"),
    join(base, "index.ts"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return normalizeSlashes(relative(repoRoot, candidate));
    }
  }
  return normalizeSlashes(relative(repoRoot, base));
}

function runSubScript(scriptRelPath, args) {
  const res = spawnSync(process.execPath, [join(repoRoot, scriptRelPath), ...args], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  const lines = `${res.stdout ?? ""}\n${res.stderr ?? ""}`
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  return {
    ok: res.status === 0,
    lines,
  };
}

/**
 * 保留换行位置地剔除 // 与 /* *\/ 注释（保护字符串与模板字面量中的字符），
 * 以便逐行扫描时既精准定位行号又避免注释说明引发误报。
 */
function stripCommentsPreservingLines(source) {
  let out = "";
  let i = 0;
  let quote = null;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (quote) {
      out += ch;
      if (ch === "\\" && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === "`") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }

    if (ch === "/" && next === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n") {
        i += 1;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      i += 2;
      while (i < source.length) {
        if (source[i] === "*" && source[i + 1] === "/") {
          i += 2;
          break;
        }
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      continue;
    }

    out += ch;
    i += 1;
  }
  return out;
}

function lineNumberAt(source, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (source.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

// ============================================================================
// 门禁 1：packages/ui/registry.json Schema、文件存在性与 index.ts 导出全覆盖
// ============================================================================
function checkRegistrySchemaAndCoverage() {
  const schemaErrors = [];
  const coveredFiles = new Set();

  if (!existsSync(REGISTRY_SOURCE_PATH)) {
    report(
      "packages/ui/registry.json Schema 与导出覆盖率校验",
      false,
      "缺少 packages/ui/registry.json",
    );
    return;
  }

  let registry;
  try {
    registry = JSON.parse(readFileSync(REGISTRY_SOURCE_PATH, "utf8"));
  } catch (err) {
    report(
      "packages/ui/registry.json Schema 与导出覆盖率校验",
      false,
      `JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`,
    );
    return;
  }

  if (!registry || typeof registry !== "object" || !Array.isArray(registry.items) || registry.items.length === 0) {
    report(
      "packages/ui/registry.json Schema 与导出覆盖率校验",
      false,
      "顶层必须包含非空 items 数组",
    );
    return;
  }

  const itemNames = new Set();
  for (let idx = 0; idx < registry.items.length; idx += 1) {
    const item = registry.items[idx];
    if (!item || typeof item !== "object") {
      schemaErrors.push(`items[${idx}] 不是有效对象`);
      continue;
    }
    if (typeof item.name !== "string" || !KEBAB_NAME_RE.test(item.name) || item.name === "index") {
      schemaErrors.push(`items[${idx}].name 非法: ${JSON.stringify(item.name)}`);
    } else if (itemNames.has(item.name)) {
      schemaErrors.push(`重复注册项名称: ${item.name}`);
    } else {
      itemNames.add(item.name);
    }

    if (typeof item.type !== "string" || !VALID_REGISTRY_TYPES.has(item.type)) {
      schemaErrors.push(`${item.name ?? `items[${idx}]`} 的 type 非法: ${JSON.stringify(item.type)}`);
    }

    if (!Array.isArray(item.files) || item.files.length === 0) {
      schemaErrors.push(`${item.name ?? `items[${idx}]`} 缺少非空 files 数组`);
      continue;
    }

    for (const fileEntry of item.files) {
      const rawPath = typeof fileEntry === "string" ? fileEntry : fileEntry?.path;
      const resolvedRel = resolveRegistryFile(rawPath);
      if (!resolvedRel) {
        schemaErrors.push(`${item.name ?? `items[${idx}]`} 引用文件不存在: ${JSON.stringify(rawPath)}`);
      } else {
        coveredFiles.add(resolvedRel);
      }
    }
  }

  // 校验本地 registryDependencies 不存在悬空引用
  for (const item of registry.items) {
    if (!item || !Array.isArray(item.registryDependencies)) continue;
    for (const dep of item.registryDependencies) {
      if (typeof dep !== "string" || !dep.trim()) {
        schemaErrors.push(`${item.name} 存在非法 registryDependencies 项: ${JSON.stringify(dep)}`);
        continue;
      }
      if (/^https?:\/\//i.test(dep)) continue;
      if (!itemNames.has(dep)) {
        schemaErrors.push(`${item.name} 的 registryDependencies 指向未注册项: ${dep}`);
      }
    }
  }

  // 校验 packages/ui/src/index.ts 导出的全部组件模块均被 registry.json 覆盖
  const missingCoverage = [];
  if (!existsSync(UI_INDEX_PATH)) {
    schemaErrors.push("缺少 packages/ui/src/index.ts");
  } else {
    const indexSrc = stripCommentsPreservingLines(readFileSync(UI_INDEX_PATH, "utf8"));
    const exportFromRe = /\bexport\s+(?:type\s+)?(?:\*(?:\s+as\s+\w+)?|\{[\s\S]*?\})\s+from\s+["']([^"']+)["']/g;
    const exportedModules = new Set();
    for (const match of indexSrc.matchAll(exportFromRe)) {
      const spec = match[1];
      const modRel = resolveExportedUiModule(spec);
      if (!modRel || NON_COMPONENT_UI_MODULES.has(modRel)) continue;
      exportedModules.add(modRel);
    }

    for (const modRel of [...exportedModules].sort()) {
      if (!coveredFiles.has(modRel)) {
        missingCoverage.push(`packages/ui/src/index.ts 导出模块未在 registry.json 注册: ${modRel}`);
      }
    }
  }

  const allErrors = [...schemaErrors, ...missingCoverage];
  report(
    "packages/ui/registry.json Schema、文件存在性与 index.ts 导出全覆盖",
    allErrors.length === 0,
    allErrors.length === 0
      ? `${itemNames.size} 个注册项有效，全部导出组件模块已覆盖`
      : `发现 ${allErrors.length} 项问题`,
    allErrors,
  );
}

// ============================================================================
// 门禁 2：docs/brand/registry/*.json 静态产物零漂移
// ============================================================================
function checkBuiltRegistryArtifacts() {
  const res = runSubScript("scripts/build-ui-registry.mjs", ["--check"]);
  report(
    "docs/brand/registry/*.json 静态注册表产物零漂移",
    res.ok,
    res.ok ? (res.lines.at(-1) ?? "clean") : "检测到注册表产物漂移或缺失",
    res.ok ? [] : res.lines,
  );
}

// ============================================================================
// 门禁 3：docs/brand/tokens.css -> theme.css / band-auth.css 零漂移
// ============================================================================
function checkDesignTokensSync() {
  const res = runSubScript("scripts/sync-design-tokens.mjs", ["--check"]);
  report(
    "设计 Token 单一真源（tokens.css -> theme.css / band-auth.css）零漂移",
    res.ok,
    res.ok ? (res.lines.at(-1) ?? "clean") : "检测到设计 Token 漂移",
    res.ok ? [] : res.lines,
  );
}

// ============================================================================
// 门禁 4：应用层反模式扫描（禁止直引已注册 Radix 原语、旧样式/bg-muted/* 回潮 & 管理台二级模块混用旧 CardHeader）
// ============================================================================
function checkAppSourceAntiPatterns() {
  const appDirs = ["apps/portal/src", "apps/admin/src"];
  const radixViolations = [];
  const styleViolations = [];
  const adminCardHeaderViolations = [];

  const importSpecifierRe =
    /(?:^|[^\w$])(?:import|export)\s+(?:type\s+)?[\s\S]*?\sfrom\s+["']([^"']+)["']|(?:^|[^\w$])import\s*\(\s*["']([^"']+)["']\s*\)/g;

  for (const dir of appDirs) {
    const files = walkFiles(join(repoRoot, dir), (_, name) =>
      /\.(ts|tsx|js|jsx|mjs|css)$/.test(name),
    );
    for (const file of files) {
      const rel = normalizeSlashes(relative(repoRoot, file));
      const raw = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
      const codeOnly = stripCommentsPreservingLines(raw);
      const isCodeFile = !file.endsWith(".css");
      const isAdminModule = isCodeFile && rel.startsWith(ADMIN_MODULES_PREFIX);

      if (isCodeFile) {
        for (const match of codeOnly.matchAll(importSpecifierRe)) {
          const spec = match[1] || match[2] || "";
          if (FORBIDDEN_APP_RADIX_RE.test(spec)) {
            const keywordOffset = match[0].search(/\b(?:import|export)\b/);
            const line = lineNumberAt(codeOnly, (match.index ?? 0) + Math.max(0, keywordOffset));
            radixViolations.push(`${rel}:${line} -> 禁止直引 ${spec}（请改用 @idp/ui）`);
          }
        }
      }

      const lines = codeOnly.split("\n");
      for (let i = 0; i < lines.length; i += 1) {
        const lineText = lines[i];
        for (const { re, hint } of FORBIDDEN_STYLE_PATTERNS) {
          re.lastIndex = 0;
          for (const match of lineText.matchAll(re)) {
            styleViolations.push(`${rel}:${i + 1} -> 禁止硬编码 "${match[0]}"（${hint}）`);
          }
        }
        if (isAdminModule && FORBIDDEN_ADMIN_MODULE_CARD_HEADER_RE.test(lineText)) {
          adminCardHeaderViolations.push(
            `${rel}:${i + 1} -> 管理台二级模块禁止使用旧 CardHeader（请统一改用 @idp/ui 的 PanelHeader）`,
          );
        }
      }
    }
  }

  report(
    "应用层禁止直接导入已在 @idp/ui 注册的 Radix 原语",
    radixViolations.length === 0,
    radixViolations.length === 0 ? "clean" : `发现 ${radixViolations.length} 处违规导入`,
    radixViolations,
  );

  report(
    "应用层禁止回潮硬编码 text-emerald-* / text-amber-* / rounded-xl / bg-muted/*",
    styleViolations.length === 0,
    styleViolations.length === 0 ? "clean" : `发现 ${styleViolations.length} 处违规样式`,
    styleViolations,
  );

  report(
    "管理台二级模块禁止使用旧 CardHeader（统一改用 @idp/ui 的 PanelHeader）",
    adminCardHeaderViolations.length === 0,
    adminCardHeaderViolations.length === 0
      ? "clean"
      : `发现 ${adminCardHeaderViolations.length} 处旧 CardHeader 用法`,
    adminCardHeaderViolations,
  );
}

checkRegistrySchemaAndCoverage();
checkBuiltRegistryArtifacts();
checkDesignTokensSync();
checkAppSourceAntiPatterns();

if (failures.length > 0) {
  console.error(`[ui-registry] FAIL — ${failures.length} 项设计系统与注册表门禁未通过`);
  process.exit(1);
}

console.log("[ui-registry] OK — 全部组件注册表、Token 同步与样式门禁通过");

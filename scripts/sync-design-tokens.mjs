// 设计 Token 单一真源同步与零漂移校验脚本：
// 以 docs/brand/tokens.css 为唯一真源，自动解析 :root、.dark 及全部 [data-brand] / .dark[data-brand] 规则块，
// 同步/校验至：
//   1. packages/ui/src/theme.css 的 /* @design-tokens:start */ ... /* @design-tokens:end */ 受管区块
//   2. sdks/react/src/styles/band-auth.css 的 /* @design-tokens:start */ ... /* @design-tokens:end */ 受管区块
//      （自动将 :root 映射为 .band-auth、.dark 映射为 .band-auth.dark / .dark .band-auth，并保留 --idp-* 白标 fallback 通道）
//
// 用法：
//   node scripts/sync-design-tokens.mjs --write
//   node scripts/sync-design-tokens.mjs --check
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)));

const SOURCE_TOKENS_PATH = join(repoRoot, "docs/brand/tokens.css");
const UI_THEME_PATH = join(repoRoot, "packages/ui/src/theme.css");
const SDK_THEME_PATH = join(repoRoot, "sdks/react/src/styles/band-auth.css");

const START_MARKER = "/* @design-tokens:start */";
const END_MARKER = "/* @design-tokens:end */";

/**
 * 去除 CSS 块注释（保留字符串字面量内部字符）。
 */
function stripCssComments(source) {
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
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      const endIdx = source.indexOf("*/", i + 2);
      if (endIdx < 0) break;
      i = endIdx + 2;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * 解析 CSS 块内部 `property: value;` 声明列表，保持声明顺序。
 */
function parseDeclarations(body) {
  const entries = [];
  let buf = "";
  let quote = null;
  let parenDepth = 0;

  const flush = () => {
    const stmt = buf.trim();
    buf = "";
    if (!stmt) return;
    const colonIdx = stmt.indexOf(":");
    if (colonIdx <= 0) return;
    const prop = stmt.slice(0, colonIdx).trim();
    const val = stmt
      .slice(colonIdx + 1)
      .trim()
      .replace(/\s+/g, " ");
    if (prop && val) {
      entries.push([prop, val]);
    }
  };

  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (quote) {
      buf += ch;
      if (ch === "\\" && i + 1 < body.length) {
        buf += body[i + 1];
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      buf += ch;
      continue;
    }
    if (ch === "(") {
      parenDepth += 1;
      buf += ch;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      buf += ch;
      continue;
    }
    if (ch === ";" && parenDepth === 0) {
      flush();
      continue;
    }
    buf += ch;
  }
  flush();
  return entries;
}

/**
 * 解析 docs/brand/tokens.css 的顶层规则块。
 */
function parseDesignTokens(cssText) {
  const cleaned = stripCssComments(cssText);
  const blocks = [];
  let i = 0;
  let quote = null;

  while (i < cleaned.length) {
    while (i < cleaned.length && /\s/.test(cleaned[i])) i += 1;
    if (i >= cleaned.length) break;

    let header = "";
    while (i < cleaned.length) {
      const ch = cleaned[i];
      if (quote) {
        header += ch;
        if (ch === "\\" && i + 1 < cleaned.length) {
          header += cleaned[i + 1];
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        header += ch;
        i += 1;
        continue;
      }
      if (ch === "{") {
        i += 1;
        break;
      }
      header += ch;
      i += 1;
    }

    let depth = 1;
    let body = "";
    while (i < cleaned.length && depth > 0) {
      const ch = cleaned[i];
      if (quote) {
        body += ch;
        if (ch === "\\" && i + 1 < cleaned.length) {
          body += cleaned[i + 1];
          i += 2;
          continue;
        }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        body += ch;
        i += 1;
        continue;
      }
      if (ch === "{") {
        depth += 1;
        body += ch;
      } else if (ch === "}") {
        depth -= 1;
        if (depth > 0) body += ch;
      } else {
        body += ch;
      }
      i += 1;
    }

    const selector = header.trim().replace(/\s+/g, " ");
    if (!selector || selector.startsWith("@")) continue;
    blocks.push({ selector, declarations: parseDeclarations(body) });
  }

  let rootEntries = null;
  let darkEntries = null;
  const brands = new Map();
  const brandOrder = [];

  const ensureBrand = (slug) => {
    if (!brands.has(slug)) {
      brands.set(slug, { light: null, dark: null });
      brandOrder.push(slug);
    }
    return brands.get(slug);
  };

  for (const block of blocks) {
    if (block.selector === ":root") {
      rootEntries = block.declarations;
      continue;
    }
    if (block.selector === ".dark") {
      darkEntries = block.declarations;
      continue;
    }

    const lightBrandMatch = /^\[data-brand="([a-z0-9-]+)"\]$/i.exec(block.selector);
    if (lightBrandMatch) {
      const slug = lightBrandMatch[1].toLowerCase();
      ensureBrand(slug).light = block.declarations;
      continue;
    }

    if (block.selector.includes(".dark")) {
      const darkBrandMatch = /\[data-brand="([a-z0-9-]+)"\]/i.exec(block.selector);
      if (darkBrandMatch) {
        const slug = darkBrandMatch[1].toLowerCase();
        ensureBrand(slug).dark = block.declarations;
      }
    }
  }

  if (!rootEntries || rootEntries.length === 0) {
    throw new Error("docs/brand/tokens.css 缺少有效的 :root 规则块");
  }
  if (!darkEntries || darkEntries.length === 0) {
    throw new Error("docs/brand/tokens.css 缺少有效的 .dark 规则块");
  }
  for (const requiredBrand of ["api", "auth"]) {
    const entry = brands.get(requiredBrand);
    if (!entry?.light?.length || !entry?.dark?.length) {
      throw new Error(`docs/brand/tokens.css 缺少完整的 [data-brand="${requiredBrand}"] 浅色/暗黑规则块`);
    }
  }

  return {
    rootEntries,
    darkEntries,
    rootMap: new Map(rootEntries),
    darkMap: new Map(darkEntries),
    brands,
    brandOrder,
  };
}

function requireToken(map, key, context) {
  const val = map.get(key);
  if (!val) {
    throw new Error(`docs/brand/tokens.css (${context}) 缺少必需变量 ${key}`);
  }
  return val;
}

function formatBlock(selector, entries) {
  const lines = entries.map(([prop, val]) => `  ${prop}: ${val};`);
  return `${selector} {\n${lines.join("\n")}\n}`;
}

/**
 * 渲染 packages/ui/src/theme.css 的受管区块（100% 源自 docs/brand/tokens.css，中性注释无禁用字面量）。
 */
function renderUiThemeManagedBlock(parsed) {
  const chunks = [
    START_MARKER,
    "/* 由 scripts/sync-design-tokens.mjs 自动同步自 docs/brand/tokens.css，请勿手工修改 */",
    formatBlock(":root", parsed.rootEntries),
    "",
    formatBlock(".dark", parsed.darkEntries),
  ];

  for (const slug of parsed.brandOrder) {
    const entry = parsed.brands.get(slug);
    if (!entry) continue;
    chunks.push("");
    chunks.push(`/* [data-brand="${slug}"] */`);
    if (entry.light?.length) {
      chunks.push(formatBlock(`[data-brand="${slug}"]`, entry.light));
    }
    if (entry.dark?.length) {
      chunks.push("");
      chunks.push(
        formatBlock(
          `.dark[data-brand="${slug}"],\n.dark [data-brand="${slug}"],\n[data-brand="${slug}"] .dark`,
          entry.dark,
        ),
      );
    }
  }

  chunks.push(END_MARKER);
  return chunks.join("\n");
}

/**
 * 渲染 sdks/react/src/styles/band-auth.css 的受管区块：
 * - 将 :root 映射为 .band-auth，保留 --idp-* 白标 fallback 通道；
 * - 将 .dark 映射为 .band-auth.dark, .dark .band-auth；
 * - 默认品牌主色取自 tokens.css 中 [data-brand="auth"] 与 .dark[data-brand="auth"]；
 * - 附带各子品牌显式容器覆盖块（.band-auth[data-brand="<slug>"]）。
 */
function renderSdkThemeManagedBlock(parsed) {
  const { rootMap, darkMap, brands, brandOrder } = parsed;
  const authLight = new Map(brands.get("auth").light);
  const authDark = new Map(brands.get("auth").dark);

  const lightCanvas = requireToken(rootMap, "--surface-canvas", ":root");
  const lightPanel = requireToken(rootMap, "--surface-panel", ":root");
  const lightHeader = requireToken(rootMap, "--surface-header", ":root");
  const lightDeep = requireToken(rootMap, "--surface-deep", ":root");
  const lightTextPrimary = requireToken(rootMap, "--text-primary", ":root");
  const lightTextSecondary = requireToken(rootMap, "--text-secondary", ":root");
  const lightTextMuted = requireToken(rootMap, "--text-muted", ":root");
  const lightBorderHairline = requireToken(rootMap, "--border-hairline", ":root");
  const lightBorderInput = requireToken(rootMap, "--border-input", ":root");

  const authLightPrimary = requireToken(authLight, "--primary", '[data-brand="auth"]');
  const authLightPrimaryFg = requireToken(authLight, "--primary-foreground", '[data-brand="auth"]');
  const authLightPrimarySoft = requireToken(authLight, "--primary-soft", '[data-brand="auth"]');

  const sdkLightEntries = [
    ["color-scheme", "light"],
    ["--surface-canvas", lightCanvas],
    ["--surface-panel", lightPanel],
    ["--surface-header", lightHeader],
    ["--surface-deep", lightDeep],
    ["--text-primary", lightTextPrimary],
    ["--text-secondary", lightTextSecondary],
    ["--text-muted", lightTextMuted],
    ["--border-hairline", lightBorderHairline],
    ["--border-input", lightBorderInput],
    ["--status-success", requireToken(rootMap, "--status-success", ":root")],
    ["--status-success-soft", requireToken(rootMap, "--status-success-soft", ":root")],
    ["--status-warning", requireToken(rootMap, "--status-warning", ":root")],
    ["--status-warning-soft", requireToken(rootMap, "--status-warning-soft", ":root")],
    ["--danger", requireToken(rootMap, "--danger", ":root")],
    ["--danger-foreground", requireToken(rootMap, "--danger-foreground", ":root")],
    ["--danger-soft", requireToken(rootMap, "--danger-soft", ":root")],
    ["--status-danger", requireToken(rootMap, "--status-danger", ":root")],
    ["--status-danger-soft", requireToken(rootMap, "--status-danger-soft", ":root")],
    ["--radius-panel", requireToken(rootMap, "--radius-panel", ":root")],
    ["--radius-control", requireToken(rootMap, "--radius-control", ":root")],
    ["--radius-badge", requireToken(rootMap, "--radius-badge", ":root")],
    ["--radius", "var(--idp-radius, var(--radius-panel))"],
    ["--band-control-height", "40px"],
    ["--band-control-sm-height", "32px"],
    ["--band-control-font-size", "0.875rem"],
    ["--shell-sidebar-width", requireToken(rootMap, "--shell-sidebar-width", ":root")],
    ["--shell-topbar-height", requireToken(rootMap, "--shell-topbar-height", ":root")],
    ["--motion-duration", requireToken(rootMap, "--motion-duration", ":root")],
    ["--motion-ease", requireToken(rootMap, "--motion-ease", ":root")],
    ["--shadow-btn-highlight", requireToken(rootMap, "--shadow-btn-highlight", ":root")],
    ["--focus-ring-width", requireToken(rootMap, "--focus-ring-width", ":root")],
    ["--font-display", requireToken(rootMap, "--font-display", ":root")],
    ["--font-sans", requireToken(rootMap, "--font-sans", ":root")],
    ["--font-mono", requireToken(rootMap, "--font-mono", ":root")],
    ["--background", `var(--idp-bg, ${lightCanvas})`],
    ["--foreground", `var(--idp-fg, ${lightTextPrimary})`],
    ["--card", `var(--idp-card-bg, ${lightPanel})`],
    ["--card-foreground", "var(--foreground)"],
    ["--popover", "var(--card)"],
    ["--popover-foreground", "var(--foreground)"],
    ["--primary", `var(--idp-primary, ${authLightPrimary})`],
    ["--primary-foreground", `var(--idp-primary-foreground, ${authLightPrimaryFg})`],
    ["--primary-soft", authLightPrimarySoft],
    ["--tenant-fallback-primary", requireToken(rootMap, "--tenant-fallback-primary", ":root")],
    ["--tenant-fallback-primary-fg", requireToken(rootMap, "--tenant-fallback-primary-fg", ":root")],
    ["--secondary", "var(--surface-header)"],
    ["--secondary-foreground", "var(--foreground)"],
    ["--muted", "var(--surface-header)"],
    ["--muted-foreground", `var(--idp-muted, ${lightTextMuted})`],
    ["--accent", "var(--surface-header)"],
    ["--accent-foreground", "var(--foreground)"],
    ["--destructive", "var(--danger)"],
    ["--destructive-foreground", "var(--danger-foreground)"],
    ["--border", `var(--idp-border, ${lightBorderHairline})`],
    ["--input", `var(--idp-input-border, ${lightBorderInput})`],
    ["--ring", "var(--primary)"],
    ["--status-nominal", "var(--status-success)"],
    ["--sidebar", "var(--card)"],
    ["--sidebar-foreground", "var(--foreground)"],
    ["--sidebar-primary", "var(--primary)"],
    ["--sidebar-primary-foreground", "var(--primary-foreground)"],
    ["--sidebar-accent", "var(--surface-header)"],
    ["--sidebar-accent-foreground", "var(--foreground)"],
    ["--sidebar-border", "var(--border)"],
    ["--sidebar-ring", "var(--ring)"],
  ];

  const authDarkPrimary = requireToken(authDark, "--primary", '.dark[data-brand="auth"]');
  const authDarkPrimaryFg = requireToken(authDark, "--primary-foreground", '.dark[data-brand="auth"]');
  const authDarkPrimarySoft = requireToken(authDark, "--primary-soft", '.dark[data-brand="auth"]');

  const sdkDarkEntries = [
    ["color-scheme", "dark"],
    ["--surface-canvas", requireToken(darkMap, "--surface-canvas", ".dark")],
    ["--surface-panel", requireToken(darkMap, "--surface-panel", ".dark")],
    ["--surface-header", requireToken(darkMap, "--surface-header", ".dark")],
    ["--surface-deep", requireToken(darkMap, "--surface-deep", ".dark")],
    ["--text-primary", requireToken(darkMap, "--text-primary", ".dark")],
    ["--text-secondary", requireToken(darkMap, "--text-secondary", ".dark")],
    ["--text-muted", requireToken(darkMap, "--text-muted", ".dark")],
    ["--border-hairline", requireToken(darkMap, "--border-hairline", ".dark")],
    ["--border-input", requireToken(darkMap, "--border-input", ".dark")],
    ["--status-success", requireToken(darkMap, "--status-success", ".dark")],
    ["--status-success-soft", requireToken(darkMap, "--status-success-soft", ".dark")],
    ["--status-warning", requireToken(darkMap, "--status-warning", ".dark")],
    ["--status-warning-soft", requireToken(darkMap, "--status-warning-soft", ".dark")],
    ["--danger", requireToken(darkMap, "--danger", ".dark")],
    ["--danger-foreground", requireToken(darkMap, "--danger-foreground", ".dark")],
    ["--danger-soft", requireToken(darkMap, "--danger-soft", ".dark")],
    ["--status-danger", requireToken(darkMap, "--status-danger", ".dark")],
    ["--status-danger-soft", requireToken(darkMap, "--status-danger-soft", ".dark")],
    ["--background", "var(--idp-bg, var(--surface-canvas))"],
    ["--foreground", "var(--idp-fg, var(--text-primary))"],
    ["--card", "var(--idp-card-bg, var(--surface-panel))"],
    ["--card-foreground", "var(--foreground)"],
    ["--popover", "var(--card)"],
    ["--popover-foreground", "var(--foreground)"],
    ["--primary", `var(--idp-primary, ${authDarkPrimary})`],
    ["--primary-foreground", `var(--idp-primary-foreground, ${authDarkPrimaryFg})`],
    ["--primary-soft", authDarkPrimarySoft],
    ["--tenant-fallback-primary", requireToken(darkMap, "--tenant-fallback-primary", ".dark")],
    ["--tenant-fallback-primary-fg", requireToken(darkMap, "--tenant-fallback-primary-fg", ".dark")],
    ["--secondary", "var(--surface-header)"],
    ["--secondary-foreground", "var(--foreground)"],
    ["--muted", "var(--surface-header)"],
    ["--muted-foreground", "var(--idp-muted, var(--text-muted))"],
    ["--accent", "var(--surface-header)"],
    ["--accent-foreground", "var(--foreground)"],
    ["--destructive", "var(--danger)"],
    ["--destructive-foreground", "var(--danger-foreground)"],
    ["--border", "var(--idp-border, var(--border-hairline))"],
    ["--input", "var(--idp-input-border, var(--border-input))"],
    ["--ring", "var(--primary)"],
    ["--status-nominal", "var(--status-success)"],
    ["--sidebar", "var(--card)"],
  ];

  const chunks = [
    START_MARKER,
    "/* 由 scripts/sync-design-tokens.mjs 自动同步自 docs/brand/tokens.css，请勿手工修改 */",
    formatBlock(".band-auth", sdkLightEntries),
    "",
    formatBlock(".band-auth.dark,\n.dark .band-auth", sdkDarkEntries),
  ];

  for (const slug of brandOrder) {
    const entry = brands.get(slug);
    if (!entry) continue;
    const lightBrand = entry.light ? new Map(entry.light) : null;
    const darkBrand = entry.dark ? new Map(entry.dark) : null;
    chunks.push("");
    chunks.push(`/* [data-brand="${slug}"] */`);
    if (lightBrand) {
      chunks.push(
        formatBlock(`.band-auth[data-brand="${slug}"]`, [
          ["--primary", `var(--idp-primary, ${requireToken(lightBrand, "--primary", slug)})`],
          [
            "--primary-foreground",
            `var(--idp-primary-foreground, ${requireToken(lightBrand, "--primary-foreground", slug)})`,
          ],
          ["--primary-soft", requireToken(lightBrand, "--primary-soft", slug)],
          ["--ring", "var(--primary)"],
        ]),
      );
    }
    if (darkBrand) {
      chunks.push("");
      chunks.push(
        formatBlock(
          `.band-auth.dark[data-brand="${slug}"],\n.dark .band-auth[data-brand="${slug}"]`,
          [
            ["--primary", `var(--idp-primary, ${requireToken(darkBrand, "--primary", `${slug}.dark`)})`],
            [
              "--primary-foreground",
              `var(--idp-primary-foreground, ${requireToken(darkBrand, "--primary-foreground", `${slug}.dark`)})`,
            ],
            ["--primary-soft", requireToken(darkBrand, "--primary-soft", `${slug}.dark`)],
            ["--ring", "var(--primary)"],
          ],
        ),
      );
    }
  }

  chunks.push(END_MARKER);
  return chunks.join("\n");
}

/**
 * 定位目标文件中的受管区块或初次迁移的旧 Token 区块范围。
 */
function findManagedRange(content, targetKind) {
  const startIdx = content.indexOf(START_MARKER);
  const endIdx = content.indexOf(END_MARKER);

  if (startIdx >= 0 || endIdx >= 0) {
    if (startIdx < 0 || endIdx < 0 || endIdx < startIdx) {
      throw new Error(`受管区块标记不成对或顺序非法（需要 ${START_MARKER} ... ${END_MARKER}）`);
    }
    if (content.indexOf(START_MARKER, startIdx + START_MARKER.length) >= 0) {
      throw new Error(`检测到重复的 ${START_MARKER} 标记`);
    }
    if (content.indexOf(END_MARKER, endIdx + END_MARKER.length) >= 0) {
      throw new Error(`检测到重复的 ${END_MARKER} 标记`);
    }
    return {
      hasMarkers: true,
      start: startIdx,
      end: endIdx + END_MARKER.length,
    };
  }

  // 尚未写入标记时，为 --write 模式提供一次性精准锚点探测
  const themeInlineIdx = content.indexOf("@theme inline");
  if (themeInlineIdx < 0) {
    return { hasMarkers: false, start: -1, end: -1 };
  }

  const headAnchor = targetKind === "ui" ? ":root {" : ".band-auth {";
  const anchorIdx = content.indexOf(headAnchor);
  if (anchorIdx < 0 || anchorIdx > themeInlineIdx) {
    return { hasMarkers: false, start: -1, end: -1 };
  }

  // 向上吸附紧邻的一段头部注释（如分节标题）
  let start = anchorIdx;
  const before = content.slice(0, anchorIdx);
  const leadingCommentMatch = /(?:\/\*[\s\S]*?\*\/\s*)+$/.exec(before);
  if (leadingCommentMatch) {
    const commentStart = anchorIdx - leadingCommentMatch[0].length;
    if (commentStart > 0) start = commentStart;
  }

  // 向下在 @theme inline 之前的分节注释处截断
  let end = themeInlineIdx;
  const between = content.slice(start, themeInlineIdx);
  const trailingSectionMatch = /\n+(\/\*[\s\S]*?\*\/\s*)$/.exec(between);
  if (trailingSectionMatch) {
    end = start + trailingSectionMatch.index;
  } else {
    while (end > start && /\s/.test(content[end - 1])) end -= 1;
  }

  return { hasMarkers: false, start, end };
}

function summarizeFirstDiff(expected, actual) {
  const expLines = expected.split("\n");
  const actLines = actual.split("\n");
  const max = Math.max(expLines.length, actLines.length);
  for (let i = 0; i < max; i += 1) {
    if (expLines[i] !== actLines[i]) {
      return `第 ${i + 1} 行不一致：期望 ${JSON.stringify(expLines[i] ?? "<EOF>")}，实际 ${JSON.stringify(actLines[i] ?? "<EOF>")}`;
    }
  }
  return "内容不一致";
}

function syncTarget({ filePath, targetKind, renderedBlock, writeMode }) {
  const rel = relative(repoRoot, filePath);
  if (!existsSync(filePath)) {
    return { ok: false, rel, message: `目标文件不存在: ${rel}` };
  }

  const raw = readFileSync(filePath, "utf8");
  const normalized = raw.replace(/\r\n/g, "\n");
  const range = findManagedRange(normalized, targetKind);

  if (!writeMode) {
    if (!range.hasMarkers) {
      return {
        ok: false,
        rel,
        message: `缺少 ${START_MARKER} ... ${END_MARKER} 受管区块，请运行 pnpm tokens:sync 初始化`,
      };
    }
    const existingBlock = normalized.slice(range.start, range.end);
    if (existingBlock !== renderedBlock) {
      return {
        ok: false,
        rel,
        message: `与 docs/brand/tokens.css 发生漂移（${summarizeFirstDiff(renderedBlock, existingBlock)}），请运行 pnpm tokens:sync`,
      };
    }
    return { ok: true, rel, message: "零漂移（与 docs/brand/tokens.css 完全一致）" };
  }

  if (range.start < 0 || range.end < 0) {
    return {
      ok: false,
      rel,
      message: `未定位到受管区块或可替换的初始 Token 区域，请手动添加 ${START_MARKER} 与 ${END_MARKER} 后重试`,
    };
  }

  const nextContent =
    normalized.slice(0, range.start) + renderedBlock + normalized.slice(range.end);

  if (nextContent === normalized) {
    return { ok: true, rel, message: "已是最新（无需写入）" };
  }

  writeFileSync(filePath, nextContent, "utf8");
  return {
    ok: true,
    rel,
    message: range.hasMarkers ? "已同步受管区块" : "已初始化受管区块并完成同步",
  };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const writeMode = args.has("--write");
  const checkMode = args.has("--check");

  if (writeMode === checkMode) {
    console.error("[tokens] 用法: node scripts/sync-design-tokens.mjs <--write | --check>");
    process.exit(1);
  }

  if (!existsSync(SOURCE_TOKENS_PATH)) {
    console.error(`[tokens] FAIL — 缺少唯一真源文件: ${relative(repoRoot, SOURCE_TOKENS_PATH)}`);
    process.exit(1);
  }

  const sourceCss = readFileSync(SOURCE_TOKENS_PATH, "utf8");
  const parsed = parseDesignTokens(sourceCss);
  const uiBlock = renderUiThemeManagedBlock(parsed);
  const sdkBlock = renderSdkThemeManagedBlock(parsed);

  const targets = [
    { filePath: UI_THEME_PATH, targetKind: "ui", renderedBlock: uiBlock },
    { filePath: SDK_THEME_PATH, targetKind: "sdk", renderedBlock: sdkBlock },
  ];

  let hasFailure = false;
  for (const target of targets) {
    try {
      const result = syncTarget({ ...target, writeMode });
      console.log(`[tokens] ${result.ok ? "PASS" : "FAIL"} ${result.rel} — ${result.message}`);
      if (!result.ok) hasFailure = true;
    } catch (err) {
      hasFailure = true;
      console.error(
        `[tokens] FAIL ${relative(repoRoot, target.filePath)} — ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  if (hasFailure) {
    if (checkMode) {
      console.error("[tokens] FAIL — 检测到设计 Token 漂移，请运行 pnpm tokens:sync 同步后重新校验");
    }
    process.exit(1);
  }

  console.log(
    `[tokens] OK — ${writeMode ? "全部目标文件已与 docs/brand/tokens.css 同步" : "设计 Token 唯一真源零漂移校验通过"} (${parsed.brandOrder.length} 个品牌配置)`,
  );
}

main();

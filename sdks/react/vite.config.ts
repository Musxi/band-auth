import { defineConfig, transformWithEsbuild, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const currentDir = dirname(fileURLToPath(import.meta.url));
const uiSrcDir = resolve(currentDir, "../../packages/ui/src");
const uiSafelistPath = resolve(currentDir, "src/styles/ui-safelist.css");
const UI_CLASS_VAR_NAMES = new Set([
  "MR", "ANI", "PULSE", "BTN", "CARD_BOX", "COL_CENTER", "FLEX_ROW", "toneClasses", "columns",
]);

function isCustomUnprefixedClass(token: string): boolean {
  return token.startsWith("ba:") || token.startsWith("idp-") || token.startsWith("ba-");
}

function prefixUiClassString(raw: string): string {
  return raw.replace(/\S+/g, (tok) => (isCustomUnprefixedClass(tok) ? tok : `ba:${tok}`));
}

function getPropertyNameText(name: ts.PropertyName): string {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return "";
}

function shouldTransformUiStringNode(node: ts.Node): boolean {
  let cur: ts.Node = node;
  while (cur.parent) {
    const p = cur.parent;
    if (ts.isPropertyAssignment(p) && p.name === cur) return false;
    if (ts.isConditionalExpression(p) && p.condition === cur) return false;
    if (ts.isBinaryExpression(p)) {
      const k = p.operatorToken.kind;
      if (k !== ts.SyntaxKind.AmpersandAmpersandToken && k !== ts.SyntaxKind.BarBarToken) return false;
      if (p.left === cur) return false;
    }
    if (ts.isJsxAttribute(p) && (p.name.text === "className" || p.name.text === "cls")) return true;
    if (ts.isCallExpression(p)) {
      const fn = ts.isIdentifier(p.expression) ? p.expression.text : "";
      if (fn === "cn" || fn === "clsx") return true;
      if (fn === "cva") {
        let check: ts.Node | undefined = node;
        while (check && check !== p) {
          if (
            check.parent &&
            ts.isPropertyAssignment(check.parent) &&
            getPropertyNameText(check.parent.name) === "defaultVariants"
          ) {
            return false;
          }
          check = check.parent;
        }
        return true;
      }
      return false;
    }
    if (ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && UI_CLASS_VAR_NAMES.has(p.name.text)) return true;
    if (ts.isParameter(p) && ts.isIdentifier(p.name) && UI_CLASS_VAR_NAMES.has(p.name.text)) return true;
    if (ts.isBindingElement(p) && p.initializer === cur && ts.isIdentifier(p.name) && UI_CLASS_VAR_NAMES.has(p.name.text)) return true;
    if (
      ts.isArrayLiteralExpression(p) &&
      p.parent &&
      ts.isPropertyAccessExpression(p.parent) &&
      p.parent.name.text === "map" &&
      p.getText().includes("w-16")
    ) {
      return true;
    }
    if (
      ts.isPropertyAssignment(p) &&
      p.parent &&
      ts.isObjectLiteralExpression(p.parent) &&
      p.parent.parent &&
      ts.isVariableDeclaration(p.parent.parent) &&
      ts.isIdentifier(p.parent.parent.name) &&
      UI_CLASS_VAR_NAMES.has(p.parent.parent.name.text)
    ) {
      return true;
    }
    cur = p;
  }
  return false;
}

function collectUiClassLiterals(fileName: string, code: string) {
  const sf = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const ranges: Array<{ start: number; end: number; text: string }> = [];
  function visit(n: ts.Node) {
    if (
      ts.isStringLiteral(n) ||
      ts.isNoSubstitutionTemplateLiteral(n) ||
      ts.isTemplateHead(n) ||
      ts.isTemplateMiddle(n) ||
      ts.isTemplateTail(n)
    ) {
      if (shouldTransformUiStringNode(n)) {
        const start = n.getStart(sf) + 1;
        const tailLen = ts.isTemplateHead(n) || ts.isTemplateMiddle(n) ? 2 : 1;
        const end = n.getEnd() - tailLen;
        if (end > start) ranges.push({ start, end, text: n.text });
      }
    }
    ts.forEachChild(n, visit);
  }
  visit(sf);
  return ranges;
}

function generateUiSafelistCss(): void {
  const tokens = new Set<string>();
  for (const file of readdirSync(uiSrcDir).sort()) {
    if (!file.endsWith(".tsx")) continue;
    const code = readFileSync(resolve(uiSrcDir, file), "utf8");
    for (const item of collectUiClassLiterals(file, code)) {
      for (const tok of item.text.trim().split(/\s+/)) {
        if (tok && !isCustomUnprefixedClass(tok)) tokens.add(`ba:${tok}`);
      }
    }
  }
  const escaped = [...tokens].sort().join(" ").replace(/"/g, '\\"');
  const nextCss = `/* 构建期自动生成自 packages/ui/src/*.tsx，请勿手工修改 */\n@source inline("${escaped}");\n`;
  mkdirSync(dirname(uiSafelistPath), { recursive: true });
  const prevCss = existsSync(uiSafelistPath) ? readFileSync(uiSafelistPath, "utf8") : "";
  if (prevCss !== nextCss) writeFileSync(uiSafelistPath, nextCss, "utf8");
}

function bandAuthUiPrefixPlugin(): Plugin {
  const normalizedUiPrefix = `${uiSrcDir.replace(/\\/g, "/")}/`;
  return {
    name: "band-auth-ui-prefix",
    enforce: "pre",
    buildStart() {
      generateUiSafelistCss();
    },
    transform(code, id) {
      const cleanId = id.split("?")[0]!.replace(/\\/g, "/");
      if (!cleanId.startsWith(normalizedUiPrefix) || !cleanId.endsWith(".tsx")) return null;
      const ranges = collectUiClassLiterals(cleanId, code);
      if (ranges.length === 0) return null;
      let out = "";
      let cursor = 0;
      for (const r of ranges) {
        out += code.slice(cursor, r.start) + prefixUiClassString(code.slice(r.start, r.end));
        cursor = r.end;
      }
      out += code.slice(cursor);
      return { code: out, map: null };
    },
  };
}

/**
 * 将非 :root / @property / @keyframes 等选择器限定在 `.band-auth` 作用域内，防止样式污染宿主站点。
 */
function scopeSelectorList(selectorText: string): string {
  const parts: string[] = [];
  let current = "";
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < selectorText.length; i += 1) {
    const ch = selectorText[i]!;
    if (ch === "\\" && i + 1 < selectorText.length) {
      current += ch + selectorText[i + 1]!;
      i += 1;
      continue;
    }
    if (ch === "(") parenDepth += 1;
    else if (ch === ")" && parenDepth > 0) parenDepth -= 1;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]" && bracketDepth > 0) bracketDepth -= 1;

    if (ch === "," && parenDepth === 0 && bracketDepth === 0) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);

  return parts
    .map((raw) => {
      const sel = raw.trim();
      if (!sel) return sel;
      if (
        sel.includes(".band-auth") ||
        sel.includes(":root")
      ) {
        return sel;
      }
      if (sel === "html" || sel === "body") {
        return ".band-auth";
      }
      if (sel.startsWith("html ") || sel.startsWith("body ")) {
        return `.band-auth ${sel.slice(5)}`;
      }
      return `.band-auth ${sel}`;
    })
    .join(", ");
}

function splitCssStatements(css: string): string[] {
  const statements: string[] = [];
  let start = 0;
  let depth = 0;
  let inComment = false;
  let quote: string | null = null;

  for (let i = 0; i < css.length; i += 1) {
    const ch = css[i]!;
    const next = css[i + 1];

    if (inComment) {
      if (ch === "*" && next === "/") {
        inComment = false;
        i += 1;
      }
      continue;
    }

    if (quote) {
      if (ch === "\\") {
        i += 1;
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "/" && next === "*") {
      inComment = true;
      i += 1;
      continue;
    }

    if (ch === "\\") {
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }

    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        statements.push(css.slice(start, i + 1));
        start = i + 1;
      }
    } else if (ch === ";" && depth === 0) {
      statements.push(css.slice(start, i + 1));
      start = i + 1;
    }
  }

  const tail = css.slice(start);
  if (tail.trim()) statements.push(tail);
  return statements;
}

function splitLeadingTrivia(text: string): { trivia: string; body: string } {
  let idx = 0;
  while (idx < text.length) {
    const ch = text[idx]!;
    if (/\s/.test(ch)) {
      idx += 1;
      continue;
    }
    if (ch === "/" && text[idx + 1] === "*") {
      const close = text.indexOf("*/", idx + 2);
      if (close === -1) break;
      idx = close + 2;
      continue;
    }
    break;
  }
  return {
    trivia: text.slice(0, idx),
    body: text.slice(idx),
  };
}

function scopeCssBody(css: string): string {
  return splitCssStatements(css)
    .map((stmt) => {
      const { trivia, body } = splitLeadingTrivia(stmt);
      const trimmed = body.trim();
      if (!trimmed || !trimmed.endsWith("}")) {
        return stmt;
      }
      const openIdx = body.indexOf("{");
      if (openIdx === -1) return stmt;

      const prelude = body.slice(0, openIdx);
      const inner = body.slice(openIdx + 1, -1);
      const cleanPrelude = prelude.trim();

      if (
        cleanPrelude.startsWith("@property") ||
        cleanPrelude.startsWith("@keyframes") ||
        cleanPrelude.startsWith("@-webkit-keyframes") ||
        cleanPrelude.startsWith("@font-face") ||
        cleanPrelude.startsWith("@page")
      ) {
        return stmt;
      }

      if (cleanPrelude.startsWith("@")) {
        return `${trivia}${prelude}{${scopeCssBody(inner)}}`;
      }

      const trailingSpace = prelude.match(/\s*$/)?.[0] ?? "";
      return `${trivia}${scopeSelectorList(cleanPrelude)}${trailingSpace}{${inner}}`;
    })
    .join("");
}

function bandAuthCssIsolationPlugin(): Plugin {
  return {
    name: "band-auth-css-isolation",
    enforce: "post",
    async generateBundle(_options, bundle) {
      for (const [fileName, item] of Object.entries(bundle)) {
        if (item.type === "chunk" && fileName === "styles.js") {
          delete bundle[fileName];
          continue;
        }
        if (item.type === "chunk") {
          const transformed = await transformWithEsbuild(item.code, fileName, {
            loader: "js",
            minifyWhitespace: true,
            minifySyntax: true,
            minifyIdentifiers: false,
            legalComments: "inline",
          });
          let code = transformed.code;
          if (
            (fileName === "index.js" || fileName === "admin/index.js") &&
            !code.startsWith('"use client";') &&
            !code.startsWith("'use client';")
          ) {
            code = `"use client";\n${code}`;
          }
          item.code = code;
          continue;
        }
        if (item.type === "asset" && fileName.endsWith(".css")) {
          const rawCss = typeof item.source === "string" ? item.source : item.source.toString();
          item.source = scopeCssBody(rawCss);
        }
      }
    },
  };
}

function buildEntries() {
  const target = process.env.BAND_AUTH_BUILD_TARGET;
  const index = resolve(currentDir, "src/index.ts");
  const admin = resolve(currentDir, "src/admin/index.ts");
  const styles = resolve(currentDir, "src/styles/band-auth.css");
  if (target === "index") return { index, styles };
  if (target === "admin") return { "admin/index": admin };
  return { index, "admin/index": admin, styles };
}

function bandAuthAdminSharedContextPlugin(): Plugin {
  return {
    name: "band-auth-admin-shared-context",
    enforce: "pre",
    resolveId(source, importer) {
      if (
        source === "../auth-context.js" &&
        importer?.replace(/\\/g, "/").includes("/sdks/react/src/admin/")
      ) {
        return { id: "../index.js", external: true };
      }
      return null;
    },
  };
}

export default defineConfig({
  plugins: [
    bandAuthUiPrefixPlugin(),
    ...(process.env.BAND_AUTH_BUILD_TARGET === "admin" ? [bandAuthAdminSharedContextPlugin()] : []),
    react(),
    tailwindcss(),
    bandAuthCssIsolationPlugin(),
  ],
  resolve: {
    alias: [
      { find: /^@idp\/ui\/utils(?:\.ts)?$/, replacement: resolve(currentDir, "../../packages/ui/src/utils.ts") },
      { find: /^@idp\/ui\/(.+?)(?:\.tsx)?$/, replacement: resolve(currentDir, "../../packages/ui/src/$1.tsx") },
      { find: "@idp/ui", replacement: resolve(currentDir, "../../packages/ui/src/index.ts") },
    ],
  },
  build: {
    emptyOutDir: false,
    cssCodeSplit: true,
    lib: {
      entry: buildEntries(),
      formats: ["es"],
      cssFileName: "styles",
    },
    rollupOptions: {
      treeshake: {
        moduleSideEffects: (id, external) =>
          !external && (/\.css(?:$|\?)/.test(id) || id.startsWith("\0")),
      },
      external: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "@band-auth/js",
        /^@radix-ui\//,
        "class-variance-authority",
        "clsx",
        "lucide-react",
        "tailwind-merge",
      ],
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
        assetFileNames: (assetInfo) => {
          if (assetInfo.names?.some((name) => name.endsWith(".css"))) {
            return "styles.css";
          }
          return "assets/[name]-[hash][extname]";
        },
      },
    },
  },
});

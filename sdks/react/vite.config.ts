import { defineConfig, transformWithEsbuild, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));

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
        sel.includes(":root") ||
        sel.includes(":host")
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

export default defineConfig({
  plugins: [react(), tailwindcss(), bandAuthCssIsolationPlugin()],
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
      entry: {
        index: resolve(currentDir, "src/index.ts"),
        "admin/index": resolve(currentDir, "src/admin/index.ts"),
        styles: resolve(currentDir, "src/styles/band-auth.css"),
      },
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

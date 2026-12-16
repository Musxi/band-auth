import { defineConfig, transformWithEsbuild } from "vite";
import react from "@vitejs/plugin-react";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDir = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [
    react(),
    {
      name: "band-auth-minify-esm",
      apply: "build",
      async generateBundle(_options, bundle) {
        for (const item of Object.values(bundle)) {
          if (item.type !== "chunk" || !item.fileName.endsWith(".js")) continue;
          const result = await transformWithEsbuild(item.code, item.fileName, {
            loader: "js",
            minify: true,
            target: "es2022",
            format: "esm",
          });
          item.code = result.code;
        }
      },
    },
  ],
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  resolve: {
    alias: [
      { find: /^@band-auth\/js\/auth$/, replacement: resolve(currentDir, "../js/src/auth/index.ts") },
      { find: /^@band-auth\/js\/theme$/, replacement: resolve(currentDir, "../js/src/theme/index.ts") },
      { find: /^@band-auth\/js$/, replacement: resolve(currentDir, "../js/src/index.ts") },
      { find: /^@band-auth\/react$/, replacement: resolve(currentDir, "../react/src/index.ts") },
      { find: /^@band-auth\/react\/styles\.css$/, replacement: resolve(currentDir, "../react/dist/styles.css") },
      { find: /^@idp\/ui\/utils(?:\.ts)?$/, replacement: resolve(currentDir, "../../packages/ui/src/utils.ts") },
      { find: /^@idp\/ui\/(.+?)(?:\.tsx)?$/, replacement: resolve(currentDir, "../../packages/ui/src/$1.tsx") },
      { find: /^@idp\/ui$/, replacement: resolve(currentDir, "../../packages/ui/src/index.ts") },
    ],
  },
  build: {
    target: "es2022",
    emptyOutDir: false,
    cssCodeSplit: false,
    lib: {
      entry: resolve(currentDir, "src/index.ts"),
      formats: ["es"],
      fileName: () => "index.js",
    },
    rollupOptions: {
      output: {
        inlineDynamicImports: false,
        entryFileNames: "index.js",
        chunkFileNames: "modal-bootstrap-[hash].js",
        assetFileNames: "assets/[name]-[hash][extname]",
      },
    },
  },
});

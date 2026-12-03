import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { escapeHtml, resolveViteAppName } from "@idp/contracts";

// 支持随时切换部署路径或独立域名（如改为 "/"）；默认挂在同源 /admin/
const rawBase = process.env.VITE_ADMIN_BASE?.trim() || "/admin/";
const base = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, "VITE_");
  const appName = resolveViteAppName(process.env.VITE_APP_NAME, env.VITE_APP_NAME);

  const allowedHosts = String(process.env.VITE_ALLOWED_HOSTS || env.VITE_ALLOWED_HOSTS || "")
    .split(",")
    .map((h: string) => h.trim())
    .filter(Boolean);

  return {
    base,
    ...(allowedHosts.length > 0 ? { server: { allowedHosts } } : {}),
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "html-app-title",
        transformIndexHtml(html) {
          return html.replace(
            /<title>[^<]*<\/title>/i,
            () => `<title>${escapeHtml(appName)} 管理平台</title>`,
          );
        },
      },
    ],
    resolve: {
      alias: { "@": path.resolve(__dirname, "./src") },
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/scheduler/")) {
              return "react-vendor";
            }
            if (id.includes("node_modules/@radix-ui/")) {
              return "radix-vendor";
            }
            if (id.includes("node_modules/lucide-react/")) {
              return "icons-vendor";
            }
          },
        },
      },
    },
  };
});

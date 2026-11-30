import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

// 支持随时切换部署路径或独立域名（如改为 "/"）；默认挂在同源 /admin/
const rawBase = process.env.VITE_ADMIN_BASE?.trim() || "/admin/";
const base = rawBase.endsWith("/") ? rawBase : `${rawBase}/`;

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function normalizeViteAppName(raw?: string): string | undefined {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned || undefined;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, "VITE_");
  const rawAppName =
    process.env.VITE_APP_NAME !== undefined ? process.env.VITE_APP_NAME : env.VITE_APP_NAME;
  const appName = normalizeViteAppName(rawAppName) ?? "Band Auth";

  return {
    base,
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
  };
});

import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, "VITE_");
  const appName =
    (process.env.VITE_APP_NAME || env.VITE_APP_NAME || "")
      .replace(/[\x00-\x1f\x7f]+/g, " ")
      .trim() || "Band Auth";

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "html-app-title",
        transformIndexHtml(html) {
          return html.replace(
            /<title>[^<]*<\/title>/i,
            `<title>登录 · ${escapeHtml(appName)}</title>`,
          );
        },
      },
    ],
    resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  };
});

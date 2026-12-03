import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { escapeHtml, resolveViteAppName } from "@idp/contracts";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, "VITE_");
  const appName = resolveViteAppName(process.env.VITE_APP_NAME, env.VITE_APP_NAME);

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "html-app-title",
        transformIndexHtml(html) {
          return html.replace(
            /<title>[^<]*<\/title>/i,
            () => `<title>登录 · ${escapeHtml(appName)}</title>`,
          );
        },
      },
    ],
    resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("node_modules/react/") || id.includes("node_modules/react-dom/") || id.includes("node_modules/scheduler/")) {
              return "react-vendor";
            }
            if (id.includes("node_modules/lucide-react/")) {
              return "icons-vendor";
            }
            if (id.includes("node_modules/@radix-ui/")) {
              return "radix-vendor";
            }
          },
        },
      },
    },
  };
});

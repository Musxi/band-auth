import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";

export default defineConfig({
  output: "server",
  adapter: cloudflare({
    platformProxy: { enabled: true },
  }),
  vite: {
    ssr: {
      // @band-auth/web 仅在浏览器按需加载，避免被 Vite 预打包进 SSR 图谱
      external: ["@band-auth/web"],
    },
  },
});

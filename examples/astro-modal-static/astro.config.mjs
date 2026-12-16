import { defineConfig } from "astro/config";

// 最小静态站点示例：仅产出静态 HTML/JS，登录弹窗通过同源 /api/auth 反代或同域 BFF 接入。
export default defineConfig({
  output: "static",
  vite: {
    ssr: {
      external: ["@band-auth/web"],
    },
  },
});

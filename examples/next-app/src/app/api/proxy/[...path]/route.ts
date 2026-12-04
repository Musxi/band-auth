import { createNextAuthProxy } from "@band-auth/next";
import { getAuthTargetUrl } from "../../../../lib/auth-config.js";

/**
 * Next.js App Router 同域反代 Route Handler（供跨根域嵌入式 UI 将请求挂载至 `/api/proxy/*`）。
 */
export const { GET, POST, PUT, PATCH, DELETE } = createNextAuthProxy({
  targetBaseUrl: getAuthTargetUrl(),
  prefix: "/api/proxy",
});

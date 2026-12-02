import { normalizeAppName } from "@idp/contracts";

/**
 * 用户门户界面展示配置。
 * 对外展示名称统一由环境变量 VITE_APP_NAME 控制（回退 contracts 默认展示名），
 * 服务域名展示自动适配 VITE_AUTH_API_ORIGIN / VITE_AUTH_BASE_URL 或当前浏览器主机名。
 */
export const APP_NAME = normalizeAppName(import.meta.env?.VITE_APP_NAME);

function resolveAppHost(): string {
  const configured = (
    import.meta.env?.VITE_AUTH_API_ORIGIN ||
    import.meta.env?.VITE_AUTH_BASE_URL
  )?.trim();
  if (configured) {
    try {
      const host = new URL(configured).host;
      if (host) return host;
    } catch {
      // 忽略无效配置，回退当前浏览器主机名
    }
  }
  if (typeof window !== "undefined" && window.location?.host) {
    return window.location.host;
  }
  return "idp.example.com";
}

export const APP_HOST = resolveAppHost();

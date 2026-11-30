/**
 * 用户认证界面展示配置。
 * 对外展示名称统一由环境变量 VITE_APP_NAME 控制，默认回退 "Band Auth"，
 * 服务域名展示自动适配 VITE_AUTH_BASE_URL 或当前浏览器主机名，业务组件不直接硬编码品牌文案。
 */
export const APP_NAME =
  import.meta.env.VITE_APP_NAME?.replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim() ||
  "Band Auth";

function resolveAppHost(): string {
  const configured = import.meta.env.VITE_AUTH_BASE_URL?.trim();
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
  return "auth.api.band";
}

export const APP_HOST = resolveAppHost();

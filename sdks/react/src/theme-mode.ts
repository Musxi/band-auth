export type BandAuthThemeMode = "auto" | "light" | "dark";

function hasDarkClassToken(className?: string | null): boolean {
  if (!className) return false;
  return className.split(/\s+/).includes("dark");
}

/**
 * 解析当前容器生效的暗黑主题状态（BandAuthProvider 与 AuthCardHeader 共用唯一真相源）：
 * - `darkMode === "dark"` 强制暗色；`darkMode === "light"` 强制亮色；
 * - `darkMode === "auto"`（或缺省）仅跟随容器/宿主 class-driven（`.dark` 类或 `data-ba-theme`），
 *   不再因系统 `prefers-color-scheme` 单独判暗，防止浅色白底卡片误选出白色 `darkLogoUrl` 隐形。
 */
export function resolveEffectiveDarkTheme(options: {
  darkMode?: BandAuthThemeMode | null;
  classTokens?: readonly (string | undefined)[];
  hostEl?: HTMLElement | null;
}): boolean {
  if (options.darkMode === "dark") return true;
  if (options.darkMode === "light") return false;
  if (options.classTokens?.some((token) => hasDarkClassToken(token))) return true;
  if (options.hostEl && typeof options.hostEl.closest === "function") {
    const baScope = options.hostEl.closest(".band-auth[data-ba-theme]");
    const baTheme = baScope?.getAttribute("data-ba-theme");
    if (baTheme === "dark") return true;
    if (baTheme === "light") return false;
    if (options.hostEl.closest(".dark")) return true;
  }
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (root.classList.contains("dark")) return true;
    if (root.classList.contains("light")) return false;
  }
  return false;
}

/** 将租户暗黑配置映射为 `.band-auth` 容器私有属性 `data-ba-theme` */
export function resolveBaThemeAttribute(
  darkMode?: BandAuthThemeMode | null,
): "dark" | "light" | undefined {
  if (darkMode === "dark") return "dark";
  if (darkMode === "light") return "light";
  return undefined;
}

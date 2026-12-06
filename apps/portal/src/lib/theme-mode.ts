import { useEffect, useState } from "react";

export type ThemeModePreference = "light" | "dark";

const THEME_STORAGE_KEY = "band-auth-portal-theme";
const THEME_CHANGE_EVENT = "band-auth-theme-change";

/**
 * 读取本地持久化的浅/暗主题偏好，无持久化记录或存储不可用时返回 null。
 */
export function readStoredThemePreference(): ThemeModePreference | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "dark" || raw === "light") return raw;
    return null;
  } catch {
    return null;
  }
}

/**
 * 根据用户持久化偏好、租户白标配置与系统首选项解析当前是否应激活暗黑主题。
 */
export function resolveEffectiveDarkMode(brandingDarkMode?: "auto" | "light" | "dark"): boolean {
  const stored = readStoredThemePreference();
  if (stored === "dark") return true;
  if (stored === "light") return false;
  if (brandingDarkMode === "dark") return true;
  if (brandingDarkMode === "light") return false;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  return false;
}

/**
 * 切换并持久化 document.documentElement 的 dark 类，同时通知订阅组件同步状态。
 */
export function toggleThemeMode(currentDark: boolean): boolean {
  const nextDark = !currentDark;
  const nextPref: ThemeModePreference = nextDark ? "dark" : "light";
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", nextDark);
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextPref);
    } catch {
      // 忽略无痕模式或存储受限错误
    }
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT));
  }
  return nextDark;
}

/**
 * 订阅本标签页主题切换事件与跨标签页 localStorage 变更事件。
 */
export function subscribeThemePreference(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (!event.key || event.key === THEME_STORAGE_KEY) {
      listener();
    }
  };
  window.addEventListener(THEME_CHANGE_EVENT, listener);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(THEME_CHANGE_EVENT, listener);
    window.removeEventListener("storage", handleStorage);
  };
}

/**
 * 同步并控制文档根节点的浅/暗主题状态。
 */
export function usePortalThemeMode(brandingDarkMode?: "auto" | "light" | "dark") {
  const [isDark, setIsDark] = useState(() => resolveEffectiveDarkMode(brandingDarkMode));

  useEffect(() => {
    const sync = () => {
      const rootHasDark =
        typeof document !== "undefined" && document.documentElement.classList.contains("dark");
      setIsDark(rootHasDark);
    };
    sync();
    const unsubPref = subscribeThemePreference(() => {
      setIsDark(resolveEffectiveDarkMode(brandingDarkMode));
    });
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") {
      return unsubPref;
    }
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });
    return () => {
      observer.disconnect();
      unsubPref();
    };
  }, [brandingDarkMode]);

  const toggle = () => {
    setIsDark(toggleThemeMode(isDark));
  };

  return { isDark, toggle };
}

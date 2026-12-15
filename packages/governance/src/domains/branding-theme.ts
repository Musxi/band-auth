import {
  AppError,
  type TenantThemeColorTokens, type TenantThemeDensity, type TenantThemeFont,
  type TenantThemePreset, type TenantThemeShadow, type TenantThemeTokens,
} from "@idp/contracts";

export const CSS_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;
export const CSS_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;

const THEME_PRESETS = new Set<string>(["minimal-saas", "dark-terminal", "soft-glass", "enterprise-slate", "custom"]);
const THEME_COLOR_KEYS = ["primary", "background", "surface", "foreground", "muted", "border", "ring", "danger", "success"] as const;
const THEME_FONTS = new Set<string>(["system", "serif", "rounded", "mono"]);
const THEME_DENSITIES = new Set<string>(["compact", "comfortable"]);
const THEME_SHADOWS = new Set<string>(["none", "soft", "elevated"]);

export function sanitizeThemePatch(raw: unknown): TenantThemeTokens | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "theme 必须为对象或 null");
  }
  const obj = raw as Record<string, unknown>;
  const theme: TenantThemeTokens = {};
  if (obj.preset !== undefined) {
    if (typeof obj.preset !== "string" || !THEME_PRESETS.has(obj.preset)) {
      throw new AppError("invalid_request", "theme.preset 仅允许 minimal-saas / dark-terminal / soft-glass / enterprise-slate / custom");
    }
    theme.preset = obj.preset as TenantThemePreset;
  }
  if (obj.color !== undefined) {
    if (obj.color === null) {
      theme.color = null;
    } else if (typeof obj.color !== "object" || Array.isArray(obj.color)) {
      throw new AppError("invalid_request", "theme.color 必须为对象或 null");
    } else {
      const colorObj = obj.color as Record<string, unknown>;
      const color: TenantThemeColorTokens = {};
      for (const key of THEME_COLOR_KEYS) {
        if (!(key in colorObj)) continue;
        const v = colorObj[key];
        if (v === undefined) continue;
        if (v === null || v === "") {
          color[key] = null;
        } else if (typeof v === "string" && CSS_COLOR_RE.test(v.trim())) {
          color[key] = v.trim();
        } else {
          throw new AppError("invalid_request", `theme.color.${key} 仅支持合法 HEX/RGB/HSL/OKLCH 颜色值`);
        }
      }
      theme.color = color;
    }
  }
  if (obj.radius !== undefined) {
    if (obj.radius === null || obj.radius === "") {
      theme.radius = null;
    } else if (typeof obj.radius === "string" && CSS_RADIUS_RE.test(obj.radius.trim())) {
      theme.radius = obj.radius.trim();
    } else {
      throw new AppError("invalid_request", "theme.radius 仅支持 0 或 px/rem/em/% 长度值");
    }
  }
  if (obj.font !== undefined) {
    if (typeof obj.font !== "string" || !THEME_FONTS.has(obj.font)) {
      throw new AppError("invalid_request", "theme.font 仅允许 system / serif / rounded / mono");
    }
    theme.font = obj.font as TenantThemeFont;
  }
  if (obj.density !== undefined) {
    if (typeof obj.density !== "string" || !THEME_DENSITIES.has(obj.density)) {
      throw new AppError("invalid_request", "theme.density 仅允许 compact / comfortable");
    }
    theme.density = obj.density as TenantThemeDensity;
  }
  if (obj.shadow !== undefined) {
    if (typeof obj.shadow !== "string" || !THEME_SHADOWS.has(obj.shadow)) {
      throw new AppError("invalid_request", "theme.shadow 仅允许 none / soft / elevated");
    }
    theme.shadow = obj.shadow as TenantThemeShadow;
  }
  return theme;
}

export function mergeThemeLayers(
  base: TenantThemeTokens | null | undefined,
  over: TenantThemeTokens | null | undefined,
): TenantThemeTokens | null | undefined {
  if (over === undefined) return base;
  if (over === null) return null;
  const color =
    base?.color || over.color
      ? { ...(base?.color ?? {}), ...(over.color ?? {}) }
      : undefined;
  return {
    ...(base ?? {}),
    ...over,
    ...(color !== undefined ? { color } : {}),
  };
}

import {
  AppError,
  THEME_SPEC_MAX_BYTES,
  THEME_SPEC_SCHEMA_VERSION,
  type TenantThemeColorTokens, type TenantThemeDensity, type TenantThemeFont,
  type TenantThemeLayoutTokens, type TenantThemePreset, type TenantThemeShadow, type TenantThemeTokens,
  type ThemeSpecMode,
} from "@idp/contracts";

const STRICT_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const LEGACY_CSS_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;
const LEGACY_COLOR_RE = LEGACY_CSS_COLOR_RE;
export const CSS_COLOR_RE = STRICT_HEX_COLOR_RE;
export const CSS_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;

const THEME_PRESETS = new Set<string>(["minimal-saas", "dark-terminal", "soft-glass", "enterprise-slate"]);
const THEME_COLOR_KEYS = ["primary", "background", "surface", "foreground", "muted", "border", "ring", "danger", "success", "warning"] as const;
const THEME_LAYOUT_KEYS = ["controlHeight", "fontSize", "spacing", "maxWidth"] as const;
const THEME_FONTS = new Set<string>(["system", "serif", "rounded", "mono"]);
const THEME_DENSITIES = new Set<string>(["compact", "comfortable"]);
const THEME_SHADOWS = new Set<string>(["none", "soft", "elevated"]);
const THEME_MODES = new Set<string>(["auto", "light", "dark"]);
const REMOVED_THEME_KEYS = ["fontFamily", "fontFamilyMono", "cssVars"] as const;
const ALLOWED_THEME_KEYS = new Set<string>([
  "schemaVersion", "mode", "preset", "color", "colorDark", "radius", "font", "density", "shadow", "layout",
]);

export interface SanitizeThemeOptions {
  /** 读取历史已存配置时忽略已下线字段，避免旧数据导致整层品牌回退 */
  tolerateLegacy?: boolean;
}

function stripLegacyThemeKeys(raw: Record<string, unknown>): Record<string, unknown> {
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (ALLOWED_THEME_KEYS.has(key)) next[key] = value;
  }
  return next;
}

function sanitizeColorTokens(
  raw: unknown,
  field: string,
  options: SanitizeThemeOptions,
): TenantThemeColorTokens | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    if (options.tolerateLegacy) return undefined;
    throw new AppError("invalid_request", `theme.${field} 必须为对象或 null`);
  }
  const colorObj = raw as Record<string, unknown>;
  const color: TenantThemeColorTokens = {};
  for (const [key, value] of Object.entries(colorObj)) {
    if (!THEME_COLOR_KEYS.includes(key as (typeof THEME_COLOR_KEYS)[number])) {
      if (options.tolerateLegacy) continue;
      throw new AppError("invalid_request", `theme.${field}.${key} 不在 ThemeSpec v1 白名单中`);
    }
    if (value === undefined) continue;
    if (value === null || value === "") {
      color[key as keyof TenantThemeColorTokens] = null;
    } else if (
      typeof value === "string" &&
      (STRICT_HEX_COLOR_RE.test(value.trim()) || (options.tolerateLegacy && LEGACY_COLOR_RE.test(value.trim())))
    ) {
      color[key as keyof TenantThemeColorTokens] = value.trim();
    } else if (options.tolerateLegacy) {
      continue;
    } else {
      throw new AppError("invalid_request", `theme.${field}.${key} 仅支持 #RRGGBB 颜色值`);
    }
  }
  return color;
}

function sanitizeLayoutTokens(raw: unknown, options: SanitizeThemeOptions): TenantThemeLayoutTokens | null | undefined {
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    if (options.tolerateLegacy) return undefined;
    throw new AppError("invalid_request", "theme.layout 必须为对象或 null");
  }
  const layoutObj = raw as Record<string, unknown>;
  const layout: TenantThemeLayoutTokens = {};
  for (const [key, value] of Object.entries(layoutObj)) {
    if (!THEME_LAYOUT_KEYS.includes(key as (typeof THEME_LAYOUT_KEYS)[number])) {
      if (options.tolerateLegacy) continue;
      throw new AppError("invalid_request", `theme.layout.${key} 不在 ThemeSpec v1 白名单中`);
    }
    if (value === undefined) continue;
    if (value === null || value === "") {
      layout[key as keyof TenantThemeLayoutTokens] = null;
    } else if (typeof value === "string" && CSS_RADIUS_RE.test(value.trim())) {
      layout[key as keyof TenantThemeLayoutTokens] = value.trim();
    } else if (options.tolerateLegacy) {
      continue;
    } else {
      throw new AppError("invalid_request", `theme.layout.${key} 仅支持 0 或 px/rem/em/% 长度值`);
    }
  }
  return layout;
}

export function sanitizeThemePatch(
  raw: unknown,
  options: SanitizeThemeOptions = {},
): TenantThemeTokens | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    if (options.tolerateLegacy) return undefined;
    throw new AppError("invalid_request", "theme 必须为对象或 null");
  }
  const original = raw as Record<string, unknown>;

  if (!options.tolerateLegacy) {
    for (const key of REMOVED_THEME_KEYS) {
      if (key in original && original[key] !== undefined) {
        throw new AppError("invalid_request", `theme.${key} 已从 ThemeSpec v1 公开契约移除，请使用受限令牌`);
      }
    }
    for (const key of Object.keys(original)) {
      if (!ALLOWED_THEME_KEYS.has(key)) {
        throw new AppError("invalid_request", `theme.${key} 不在 ThemeSpec v1 白名单中`);
      }
    }
    if (original.schemaVersion === undefined) {
      throw new AppError("invalid_request", "theme.schemaVersion 必须为 1");
    }
  }

  const obj = options.tolerateLegacy ? stripLegacyThemeKeys(original) : original;
  if (new TextEncoder().encode(JSON.stringify(obj)).byteLength > THEME_SPEC_MAX_BYTES) {
    if (options.tolerateLegacy) return undefined;
    throw new AppError("invalid_request", `theme 配置体积不能超过 ${THEME_SPEC_MAX_BYTES} 字节`);
  }

  const theme: TenantThemeTokens = {};
  if (obj.schemaVersion !== undefined) {
    if (obj.schemaVersion === THEME_SPEC_SCHEMA_VERSION) {
      theme.schemaVersion = THEME_SPEC_SCHEMA_VERSION;
    } else if (!options.tolerateLegacy) {
      throw new AppError("invalid_request", "theme.schemaVersion 仅支持 1");
    }
  }
  if (obj.mode !== undefined) {
    if (typeof obj.mode === "string" && THEME_MODES.has(obj.mode)) {
      theme.mode = obj.mode as ThemeSpecMode;
    } else if (!options.tolerateLegacy) {
      throw new AppError("invalid_request", "theme.mode 仅允许 auto / light / dark");
    }
  }
  if (obj.preset !== undefined) {
    if (typeof obj.preset === "string" && THEME_PRESETS.has(obj.preset)) {
      theme.preset = obj.preset as TenantThemePreset;
    } else if (!options.tolerateLegacy) {
      throw new AppError("invalid_request", "theme.preset 仅允许 minimal-saas / dark-terminal / soft-glass / enterprise-slate");
    }
  }
  if (obj.color !== undefined) {
    const color = sanitizeColorTokens(obj.color, "color", options);
    if (color !== undefined) theme.color = color;
  }
  if (obj.colorDark !== undefined) {
    const colorDark = sanitizeColorTokens(obj.colorDark, "colorDark", options);
    if (colorDark !== undefined) theme.colorDark = colorDark;
  }
  if (obj.radius !== undefined) {
    if (obj.radius === null || obj.radius === "") {
      theme.radius = null;
    } else if (typeof obj.radius === "string" && CSS_RADIUS_RE.test(obj.radius.trim())) {
      theme.radius = obj.radius.trim();
    } else if (!options.tolerateLegacy) {
      throw new AppError("invalid_request", "theme.radius 仅支持 0 或 px/rem/em/% 长度值");
    }
  }
  if (obj.font !== undefined) {
    if (typeof obj.font === "string" && THEME_FONTS.has(obj.font)) {
      theme.font = obj.font as TenantThemeFont;
    } else if (!options.tolerateLegacy) {
      throw new AppError("invalid_request", "theme.font 仅允许 system / serif / rounded / mono");
    }
  }
  if (obj.density !== undefined) {
    if (typeof obj.density === "string" && THEME_DENSITIES.has(obj.density)) {
      theme.density = obj.density as TenantThemeDensity;
    } else if (!options.tolerateLegacy) {
      throw new AppError("invalid_request", "theme.density 仅允许 compact / comfortable");
    }
  }
  if (obj.shadow !== undefined) {
    if (typeof obj.shadow === "string" && THEME_SHADOWS.has(obj.shadow)) {
      theme.shadow = obj.shadow as TenantThemeShadow;
    } else if (!options.tolerateLegacy) {
      throw new AppError("invalid_request", "theme.shadow 仅允许 none / soft / elevated");
    }
  }
  if (obj.layout !== undefined) {
    const layout = sanitizeLayoutTokens(obj.layout, options);
    if (layout !== undefined) theme.layout = layout;
  }
  return theme;
}

function mergeTokenMap<T extends object>(
  base: T | null | undefined,
  over: T | null | undefined,
): T | undefined {
  return base || over ? ({ ...(base ?? {}), ...(over ?? {}) } as T) : undefined;
}

export function mergeThemeLayers(
  base: TenantThemeTokens | null | undefined,
  over: TenantThemeTokens | null | undefined,
): TenantThemeTokens | null | undefined {
  if (over === undefined) return base;
  if (over === null) return null;
  const color = mergeTokenMap(base?.color, over.color);
  const colorDark = mergeTokenMap(base?.colorDark, over.colorDark);
  const layout = mergeTokenMap(base?.layout, over.layout);
  return {
    ...(base ?? {}),
    ...over,
    ...(color !== undefined ? { color } : {}),
    ...(colorDark !== undefined ? { colorDark } : {}),
    ...(layout !== undefined ? { layout } : {}),
  };
}

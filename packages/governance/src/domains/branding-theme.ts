import {
  AppError,
  type TenantThemeColorTokens, type TenantThemeDensity, type TenantThemeFont,
  type TenantThemeLayoutTokens, type TenantThemePreset, type TenantThemeShadow, type TenantThemeTokens,
} from "@idp/contracts";

export const CSS_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;
export const CSS_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;

const THEME_PRESETS = new Set<string>(["minimal-saas", "dark-terminal", "soft-glass", "enterprise-slate", "custom"]);
const THEME_COLOR_KEYS = ["primary", "background", "surface", "foreground", "muted", "border", "ring", "danger", "success"] as const;
const THEME_LAYOUT_KEYS = ["controlHeight", "fontSize", "spacing", "maxWidth"] as const;
const THEME_FONTS = new Set<string>(["system", "serif", "rounded", "mono"]);
const THEME_DENSITIES = new Set<string>(["compact", "comfortable"]);
const THEME_SHADOWS = new Set<string>(["none", "soft", "elevated"]);

// 与 @band-auth/js/theme 的 sanitizeThemeFontFamily / sanitizeThemeCssVar 共用同一套注入防护规则。
const FONT_FAMILY_FORBIDDEN_RE = /[;{}()<>@\\/\x00-\x1f\x7f]/;
const CSS_VAR_VALUE_FORBIDDEN_RE = /[;{}<>@\\/\x00-\x1f\x7f]/;
const CSS_INJECTION_WORD_RE = /url|expression|javascript|import|behavior/i;
const CSS_VAR_NAME_RE = /^--(?:idp|ba|band)-[a-z0-9-]+$/;
const FONT_FAMILY_MAX_LENGTH = 200;
const CSS_VAR_VALUE_MAX_LENGTH = 200;

function sanitizeColorTokens(raw: unknown, field: string): TenantThemeColorTokens | null {
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", `theme.${field} 必须为对象或 null`);
  }
  const colorObj = raw as Record<string, unknown>;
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
      throw new AppError("invalid_request", `theme.${field}.${key} 仅支持合法 HEX/RGB/HSL/OKLCH 颜色值`);
    }
  }
  return color;
}

function sanitizeFontFamily(raw: unknown, field: string): string | null {
  if (raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new AppError("invalid_request", `theme.${field} 必须为字符串或 null`);
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (
    trimmed.length > FONT_FAMILY_MAX_LENGTH ||
    FONT_FAMILY_FORBIDDEN_RE.test(trimmed) ||
    CSS_INJECTION_WORD_RE.test(trimmed)
  ) {
    throw new AppError("invalid_request", `theme.${field} 超长或含非法字符（上限 ${FONT_FAMILY_MAX_LENGTH}，禁止括号/分号/url/expression 等注入语法）`);
  }
  return trimmed;
}

function sanitizeLayoutTokens(raw: unknown): TenantThemeLayoutTokens | null {
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "theme.layout 必须为对象或 null");
  }
  const layoutObj = raw as Record<string, unknown>;
  const layout: TenantThemeLayoutTokens = {};
  for (const key of THEME_LAYOUT_KEYS) {
    if (!(key in layoutObj)) continue;
    const v = layoutObj[key];
    if (v === undefined) continue;
    if (v === null || v === "") {
      layout[key] = null;
    } else if (typeof v === "string" && CSS_RADIUS_RE.test(v.trim())) {
      layout[key] = v.trim();
    } else {
      throw new AppError("invalid_request", `theme.layout.${key} 仅支持 0 或 px/rem/em/% 长度值`);
    }
  }
  return layout;
}

function sanitizeCssVars(raw: unknown): Record<string, string> | null {
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "theme.cssVars 必须为对象或 null");
  }
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    const cleanName = name.trim();
    if (!CSS_VAR_NAME_RE.test(cleanName)) {
      throw new AppError("invalid_request", `theme.cssVars 变量名「${name}」仅允许 --idp- / --ba- / --band- 前缀`);
    }
    if (typeof value !== "string") {
      throw new AppError("invalid_request", `theme.cssVars.${cleanName} 的值必须为字符串`);
    }
    const cleanValue = value.trim();
    if (
      !cleanValue ||
      cleanValue.length > CSS_VAR_VALUE_MAX_LENGTH ||
      CSS_VAR_VALUE_FORBIDDEN_RE.test(cleanValue) ||
      CSS_INJECTION_WORD_RE.test(cleanValue)
    ) {
      throw new AppError("invalid_request", `theme.cssVars.${cleanName} 值超长或含非法字符（上限 ${CSS_VAR_VALUE_MAX_LENGTH}，禁止 url/expression 等注入语法）`);
    }
    out[cleanName] = cleanValue;
  }
  return out;
}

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
  if (obj.color !== undefined) theme.color = sanitizeColorTokens(obj.color, "color");
  if (obj.colorDark !== undefined) theme.colorDark = sanitizeColorTokens(obj.colorDark, "colorDark");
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
  if (obj.fontFamily !== undefined) theme.fontFamily = sanitizeFontFamily(obj.fontFamily, "fontFamily");
  if (obj.fontFamilyMono !== undefined) theme.fontFamilyMono = sanitizeFontFamily(obj.fontFamilyMono, "fontFamilyMono");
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
  if (obj.layout !== undefined) theme.layout = sanitizeLayoutTokens(obj.layout);
  if (obj.cssVars !== undefined) theme.cssVars = sanitizeCssVars(obj.cssVars);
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
  const cssVars = mergeTokenMap(base?.cssVars, over.cssVars);
  return {
    ...(base ?? {}),
    ...over,
    ...(color !== undefined ? { color } : {}),
    ...(colorDark !== undefined ? { colorDark } : {}),
    ...(layout !== undefined ? { layout } : {}),
    ...(cssVars !== undefined ? { cssVars } : {}),
  };
}
import {
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_RADIUS,
  sanitizeThemeColor,
  sanitizeThemeCssVar,
  sanitizeThemeFontFamily,
  sanitizeThemeLength,
  sanitizeThemeRadius,
} from "./contrast.js";

export type TenantThemePreset = "minimal-saas" | "dark-terminal" | "soft-glass" | "enterprise-slate" | "custom";
export type TenantThemeFont = "system" | "serif" | "rounded" | "mono";
export type TenantThemeDensity = "compact" | "comfortable";
export type TenantThemeShadow = "none" | "soft" | "elevated";

export interface TenantThemeColorTokens {
  primary?: string | null;
  background?: string | null;
  surface?: string | null;
  foreground?: string | null;
  muted?: string | null;
  border?: string | null;
  ring?: string | null;
  danger?: string | null;
  success?: string | null;
}

export interface TenantThemeLayoutTokens {
  controlHeight?: string | null;
  fontSize?: string | null;
  spacing?: string | null;
  maxWidth?: string | null;
}

export interface TenantThemeTokens {
  preset?: TenantThemePreset;
  color?: TenantThemeColorTokens | null;
  colorDark?: TenantThemeColorTokens | null;
  radius?: string | null;
  font?: TenantThemeFont;
  fontFamily?: string | null;
  fontFamilyMono?: string | null;
  density?: TenantThemeDensity;
  shadow?: TenantThemeShadow;
  layout?: TenantThemeLayoutTokens | null;
  cssVars?: Record<string, string> | null;
}

export interface NormalizedTenantThemeTokens {
  preset?: TenantThemePreset;
  color: Record<keyof TenantThemeColorTokens, string | null>;
  colorDark: Record<keyof TenantThemeColorTokens, string | null>;
  radius: string | null;
  font: TenantThemeFont | null;
  fontFamily: string | null;
  fontFamilyMono: string | null;
  density: TenantThemeDensity | null;
  shadow: TenantThemeShadow | null;
  layout: Record<keyof TenantThemeLayoutTokens, string | null>;
  cssVars: Record<string, string>;
}

export interface BrandingThemeInput {
  primaryColor?: string | null;
  borderRadius?: string | null;
  darkMode?: "auto" | "light" | "dark" | null;
  theme?: TenantThemeTokens | null;
}

export interface ResolvedThemeTokens {
  preset: TenantThemePreset;
  isDark: boolean;
  colors: Record<keyof TenantThemeColorTokens, string | null>;
  radius: string | null;
  font: TenantThemeFont;
  fontFamily: string | null;
  fontFamilyMono: string | null;
  density: TenantThemeDensity;
  shadow: TenantThemeShadow;
  layout: Record<keyof TenantThemeLayoutTokens, string | null>;
  cssVars: Record<string, string>;
}

export interface ResolveThemeTokensInput {
  branding?: BrandingThemeInput | null;
  appearance?: { variables?: Record<string, string | undefined> } | null;
  isDark?: boolean;
}

export interface ResolvedTheme extends ResolvedThemeTokens {
  cssVariables: Record<string, string>;
  hasExplicitTheme: boolean;
}

export const THEME_PRESET_NAMES = ["minimal-saas", "dark-terminal", "soft-glass", "enterprise-slate"] as const;
export type BuiltInThemePreset = (typeof THEME_PRESET_NAMES)[number];

export const THEME_PRESETS: Record<BuiltInThemePreset, TenantThemeTokens> = {
  "minimal-saas": {
    color: {
      primary: "#0F766E",
      background: "#F8FAFC",
      surface: "#FFFFFF",
      foreground: "#0F172A",
      muted: "#64748B",
      border: "#E2E8F0",
      ring: "#0F766E",
      danger: "#BE123C",
      success: "#047857",
    },
    radius: "10px",
    font: "system",
    density: "comfortable",
    shadow: "soft",
  },
  "dark-terminal": {
    color: {
      primary: "#38BDF8",
      background: "#0B1120",
      surface: "#111827",
      foreground: "#E2E8F0",
      muted: "#94A3B8",
      border: "#1E293B",
      ring: "#38BDF8",
      danger: "#FB7185",
      success: "#34D399",
    },
    radius: "6px",
    font: "mono",
    density: "compact",
    shadow: "none",
  },
  "soft-glass": {
    color: {
      primary: "#7C3AED",
      background: "#F5F3FF",
      surface: "#FFFFFF",
      foreground: "#1E1B4B",
      muted: "#6B7280",
      border: "#DDD6FE",
      ring: "#7C3AED",
      danger: "#BE123C",
      success: "#047857",
    },
    radius: "14px",
    font: "rounded",
    density: "comfortable",
    shadow: "elevated",
  },
  "enterprise-slate": {
    color: {
      primary: "#1E293B",
      background: "#F1F5F9",
      surface: "#FFFFFF",
      foreground: "#0F172A",
      muted: "#475569",
      border: "#CBD5E1",
      ring: "#334155",
      danger: "#BE123C",
      success: "#047857",
    },
    radius: "8px",
    font: "system",
    density: "compact",
    shadow: "soft",
  },
};

export const DEFAULT_THEME_TOKENS: ResolvedThemeTokens = {
  preset: "custom",
  isDark: false,
  colors: {
    primary: DEFAULT_PRIMARY_COLOR,
    background: "#FFFFFF",
    surface: "#FFFFFF",
    foreground: "#0F172A",
    muted: "#64748B",
    border: "#E2E7F0",
    ring: DEFAULT_PRIMARY_COLOR,
    danger: "#BE123C",
    success: "#047857",
  },
  radius: DEFAULT_RADIUS,
  font: "system",
  fontFamily: null,
  fontFamilyMono: null,
  density: "comfortable",
  shadow: "soft",
  layout: { controlHeight: null, fontSize: null, spacing: null, maxWidth: null },
  cssVars: {},
};

const COLOR_KEYS: Array<keyof TenantThemeColorTokens> = [
  "primary", "background", "surface", "foreground", "muted", "border", "ring", "danger", "success",
];
const LAYOUT_KEYS: Array<keyof TenantThemeLayoutTokens> = [
  "controlHeight", "fontSize", "spacing", "maxWidth",
];
const FONT_SET = new Set<string>(["system", "serif", "rounded", "mono"]);
const DENSITY_SET = new Set<string>(["compact", "comfortable"]);
const SHADOW_SET = new Set<string>(["none", "soft", "elevated"]);
const PRESET_SET = new Set<string>([...THEME_PRESET_NAMES, "custom"]);

export function isTenantThemePreset(value: unknown): value is TenantThemePreset {
  return typeof value === "string" && PRESET_SET.has(value);
}

/**
 * 清洗主题补丁：未知字段丢弃，非法颜色/圆角/枚举置空，不抛错；
 * 服务端保存入口仍由 governance 做严格校验，此处用于客户端读取兜底。
 */
export function normalizeTenantThemeTokens(raw: unknown): NormalizedTenantThemeTokens {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  const normalizeColor = (input: unknown): Record<keyof TenantThemeColorTokens, string | null> => {
    const rawColor = input && typeof input === "object" && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : {};
    return Object.fromEntries(
      COLOR_KEYS.map((key) => [key, sanitizeThemeColor(typeof rawColor[key] === "string" ? rawColor[key] : null)]),
    ) as Record<keyof TenantThemeColorTokens, string | null>;
  };

  const rawLayout = obj?.layout && typeof obj.layout === "object" && !Array.isArray(obj.layout)
    ? (obj.layout as Record<string, unknown>)
    : {};
  const layout = Object.fromEntries(
    LAYOUT_KEYS.map((key) => [key, sanitizeThemeLength(typeof rawLayout[key] === "string" ? rawLayout[key] : null)]),
  ) as Record<keyof TenantThemeLayoutTokens, string | null>;

  const cssVars: Record<string, string> = {};
  if (obj?.cssVars && typeof obj.cssVars === "object" && !Array.isArray(obj.cssVars)) {
    for (const [name, value] of Object.entries(obj.cssVars as Record<string, unknown>)) {
      if (typeof value !== "string") continue;
      const cleaned = sanitizeThemeCssVar(name, value);
      if (cleaned) cssVars[cleaned.name] = cleaned.value;
    }
  }

  return {
    preset: isTenantThemePreset(obj?.preset) ? obj.preset : undefined,
    color: normalizeColor(obj?.color),
    colorDark: normalizeColor(obj?.colorDark),
    radius: sanitizeThemeRadius(typeof obj?.radius === "string" ? obj.radius : null),
    font: typeof obj?.font === "string" && FONT_SET.has(obj.font) ? (obj.font as TenantThemeFont) : null,
    fontFamily: sanitizeThemeFontFamily(typeof obj?.fontFamily === "string" ? obj.fontFamily : null),
    fontFamilyMono: sanitizeThemeFontFamily(typeof obj?.fontFamilyMono === "string" ? obj.fontFamilyMono : null),
    density: typeof obj?.density === "string" && DENSITY_SET.has(obj.density) ? (obj.density as TenantThemeDensity) : null,
    shadow: typeof obj?.shadow === "string" && SHADOW_SET.has(obj.shadow) ? (obj.shadow as TenantThemeShadow) : null,
    layout,
    cssVars,
  };
}

export function isDarkThemeMode(mode: string | null | undefined): boolean {
  return mode === "dark";
}

/**
 * 解析最终主题令牌。
 * 优先级：appearance.variables 显式覆盖 > theme 令牌 > 旧 primaryColor/borderRadius > theme.preset > 中性默认。
 */
export function resolveThemeTokens(input: ResolveThemeTokensInput): ResolvedTheme {
  const branding = input.branding ?? null;
  const rawTheme = branding?.theme ?? null;
  const theme = rawTheme ? normalizeTenantThemeTokens(rawTheme) : null;
  const vars = input.appearance?.variables ?? {};
  const isDark = typeof input.isDark === "boolean" ? input.isDark : isDarkThemeMode(branding?.darkMode);

  const presetName: TenantThemePreset = theme?.preset ?? "custom";
  const presetTokens = presetName !== "custom" ? THEME_PRESETS[presetName] : null;
  const presetNormalized = presetTokens ? normalizeTenantThemeTokens(presetTokens) : null;

  const hasAnyThemeField = Boolean(
    rawTheme ||
    branding?.primaryColor ||
    branding?.borderRadius ||
    vars.primaryColor ||
    vars.borderRadius ||
    vars.background ||
    vars.foreground ||
    vars.borderColor ||
    vars.mutedColor,
  );

  const explicitPrimary =
    sanitizeThemeColor(vars.primaryColor) ??
    (isDark ? theme?.colorDark.primary : null) ??
    theme?.color.primary ??
    sanitizeThemeColor(branding?.primaryColor) ??
    (presetNormalized?.color.primary ?? DEFAULT_THEME_TOKENS.colors.primary);

  const resolveColor = (key: keyof TenantThemeColorTokens, varKey?: string, legacyVarKey?: string): string | null => {
    if (varKey) {
      const v = sanitizeThemeColor(vars[varKey]);
      if (v) return v;
    }
    if (legacyVarKey) {
      const v = sanitizeThemeColor(vars[legacyVarKey]);
      if (v) return v;
    }
    const fromTheme = (isDark ? theme?.colorDark[key] : null) ?? theme?.color[key];
    if (fromTheme) return fromTheme;
    if (key === "primary" || key === "ring") return explicitPrimary ?? null;
    const fromPreset = (presetNormalized?.color[key] ?? null);
    if (fromPreset) return fromPreset;
    return null;
  };

  const colors: Record<keyof TenantThemeColorTokens, string | null> = {
    primary: explicitPrimary ?? null,
    background: resolveColor("background", "background", "backgroundColor"),
    surface: resolveColor("surface", "surface", "cardColor"),
    foreground: resolveColor("foreground", "foreground", "foregroundColor"),
    muted: resolveColor("muted", "mutedColor", "mutedColor"),
    border: resolveColor("border", "borderColor", "borderColor"),
    ring: resolveColor("ring", "ringColor", "ringColor"),
    danger: resolveColor("danger", "dangerColor", "dangerColor"),
    success: resolveColor("success", "successColor", "successColor"),
  };
  if (colors.primary && !colors.ring) colors.ring = colors.primary;

  const radius =
    sanitizeThemeRadius(vars.borderRadius) ??
    theme?.radius ??
    sanitizeThemeRadius(branding?.borderRadius) ??
    (presetNormalized?.radius ?? DEFAULT_THEME_TOKENS.radius);

  const font = theme?.font ?? presetNormalized?.font ?? DEFAULT_THEME_TOKENS.font;
  const density = theme?.density ?? presetNormalized?.density ?? DEFAULT_THEME_TOKENS.density;
  const shadow = theme?.shadow ?? presetNormalized?.shadow ?? DEFAULT_THEME_TOKENS.shadow;

  return {
    preset: presetName,
    isDark,
    colors,
    radius,
    font,
    fontFamily: theme?.fontFamily ?? null,
    fontFamilyMono: theme?.fontFamilyMono ?? null,
    density,
    shadow,
    layout: theme?.layout ?? { controlHeight: null, fontSize: null, spacing: null, maxWidth: null },
    cssVars: theme?.cssVars ?? {},
    cssVariables: {},
    hasExplicitTheme: hasAnyThemeField,
  };
}

import { DEFAULT_PRIMARY_COLOR, DEFAULT_RADIUS, sanitizeThemeColor, sanitizeThemeRadius } from "./contrast.js";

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

export interface TenantThemeTokens {
  preset?: TenantThemePreset;
  color?: TenantThemeColorTokens | null;
  radius?: string | null;
  font?: TenantThemeFont;
  density?: TenantThemeDensity;
  shadow?: TenantThemeShadow;
}

export interface NormalizedTenantThemeTokens {
  preset?: TenantThemePreset;
  color: Record<keyof TenantThemeColorTokens, string | null>;
  radius: string | null;
  font: TenantThemeFont | null;
  density: TenantThemeDensity | null;
  shadow: TenantThemeShadow | null;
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
  density: TenantThemeDensity;
  shadow: TenantThemeShadow;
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
  density: "comfortable",
  shadow: "soft",
};

const COLOR_KEYS: Array<keyof TenantThemeColorTokens> = [
  "primary", "background", "surface", "foreground", "muted", "border", "ring", "danger", "success",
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
  const rawColor = obj?.color && typeof obj.color === "object" && !Array.isArray(obj.color)
    ? (obj.color as Record<string, unknown>)
    : {};
  const color = Object.fromEntries(
    COLOR_KEYS.map((key) => [key, sanitizeThemeColor(typeof rawColor[key] === "string" ? rawColor[key] : null)]),
  ) as Record<keyof TenantThemeColorTokens, string | null>;

  return {
    preset: isTenantThemePreset(obj?.preset) ? obj.preset : undefined,
    color,
    radius: sanitizeThemeRadius(typeof obj?.radius === "string" ? obj.radius : null),
    font: typeof obj?.font === "string" && FONT_SET.has(obj.font) ? (obj.font as TenantThemeFont) : null,
    density: typeof obj?.density === "string" && DENSITY_SET.has(obj.density) ? (obj.density as TenantThemeDensity) : null,
    shadow: typeof obj?.shadow === "string" && SHADOW_SET.has(obj.shadow) ? (obj.shadow as TenantThemeShadow) : null,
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
    theme?.color.primary ??
    sanitizeThemeColor(branding?.primaryColor) ??
    (resolvedPreset(presetNormalized).color.primary ?? DEFAULT_THEME_TOKENS.colors.primary);

  const resolveColor = (key: keyof TenantThemeColorTokens, varKey?: string, legacyVarKey?: string): string | null => {
    if (varKey) {
      const v = sanitizeThemeColor(vars[varKey]);
      if (v) return v;
    }
    if (legacyVarKey) {
      const v = sanitizeThemeColor(vars[legacyVarKey]);
      if (v) return v;
    }
    const fromTheme = theme?.color[key];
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
    (resolvedPreset(presetNormalized).radius ?? DEFAULT_THEME_TOKENS.radius);

  const font = theme?.font ?? resolvedPreset(presetNormalized).font ?? DEFAULT_THEME_TOKENS.font;
  const density = theme?.density ?? resolvedPreset(presetNormalized).density ?? DEFAULT_THEME_TOKENS.density;
  const shadow = theme?.shadow ?? resolvedPreset(presetNormalized).shadow ?? DEFAULT_THEME_TOKENS.shadow;

  return {
    preset: presetName,
    isDark,
    colors,
    radius,
    font,
    density,
    shadow,
    cssVariables: {},
    hasExplicitTheme: hasAnyThemeField,
  };
}

function resolvedPreset(preset: NormalizedTenantThemeTokens | null): {
  color: Record<keyof TenantThemeColorTokens, string | null>;
  radius: string | null;
  font: TenantThemeFont | null;
  density: TenantThemeDensity | null;
  shadow: TenantThemeShadow | null;
} {
  if (!preset) {
    return { color: { ...emptyColors() }, radius: null, font: null, density: null, shadow: null };
  }
  return {
    color: { ...preset.color },
    radius: preset.radius,
    font: preset.font,
    density: preset.density,
    shadow: preset.shadow,
  };
}

function emptyColors(): Record<keyof TenantThemeColorTokens, string | null> {
  return {
    primary: null, background: null, surface: null, foreground: null, muted: null, border: null, ring: null, danger: null, success: null,
  };
}

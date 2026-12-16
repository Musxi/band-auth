import {
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_RADIUS,
  computeContrastRatio,
  sanitizeThemeColor,
  sanitizeThemeLength,
  sanitizeThemeRadius,
} from "./contrast.js";

export const THEME_SPEC_SCHEMA_VERSION = 1 as const;
export const THEME_SPEC_MAX_BYTES = 4096;

export type ThemeSpecMode = "auto" | "light" | "dark";
export type TenantThemePreset = "minimal-saas" | "dark-terminal" | "soft-glass" | "enterprise-slate";
export type BuiltInThemePreset = TenantThemePreset;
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
  warning?: string | null;
}

export interface TenantThemeLayoutTokens {
  controlHeight?: string | null;
  fontSize?: string | null;
  spacing?: string | null;
  maxWidth?: string | null;
}

/** 平台品牌配置中的主题令牌补丁（与 ThemeSpec v1 令牌字段一致） */
export interface TenantThemeTokens {
  schemaVersion?: typeof THEME_SPEC_SCHEMA_VERSION;
  mode?: ThemeSpecMode;
  preset?: TenantThemePreset;
  color?: TenantThemeColorTokens | null;
  colorDark?: TenantThemeColorTokens | null;
  radius?: string | null;
  font?: TenantThemeFont;
  density?: TenantThemeDensity;
  shadow?: TenantThemeShadow;
  layout?: TenantThemeLayoutTokens | null;
}

/** 统一跨端主题契约 ThemeSpec v1（auth / feed 共享规范，见 spec/theme/v1/） */
export interface ThemeSpecV1 extends TenantThemeTokens {
  schemaVersion: typeof THEME_SPEC_SCHEMA_VERSION;
}

export interface NormalizedTenantThemeTokens {
  schemaVersion?: typeof THEME_SPEC_SCHEMA_VERSION;
  mode: ThemeSpecMode | null;
  preset?: TenantThemePreset;
  color: Record<keyof TenantThemeColorTokens, string | null>;
  colorDark: Record<keyof TenantThemeColorTokens, string | null>;
  radius: string | null;
  font: TenantThemeFont | null;
  density: TenantThemeDensity | null;
  shadow: TenantThemeShadow | null;
  layout: Record<keyof TenantThemeLayoutTokens, string | null>;
}

export interface BrandingThemeInput {
  primaryColor?: string | null;
  borderRadius?: string | null;
  darkMode?: ThemeSpecMode | null;
  theme?: TenantThemeTokens | null;
}

export interface ResolvedThemeTokens {
  preset: TenantThemePreset | "custom";
  isDark: boolean;
  colors: Record<keyof TenantThemeColorTokens, string | null>;
  radius: string | null;
  font: TenantThemeFont;
  density: TenantThemeDensity;
  shadow: TenantThemeShadow;
  layout: Record<keyof TenantThemeLayoutTokens, string | null>;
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
      warning: "#854D0E",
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
      warning: "#FBBF24",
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
      warning: "#854D0E",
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
      warning: "#854D0E",
    },
    radius: "8px",
    font: "system",
    density: "compact",
    shadow: "soft",
  },
};

const COLOR_KEYS: Array<keyof TenantThemeColorTokens> = [
  "primary", "background", "surface", "foreground", "muted", "border", "ring", "danger", "success", "warning",
];
const LAYOUT_KEYS: Array<keyof TenantThemeLayoutTokens> = [
  "controlHeight", "fontSize", "spacing", "maxWidth",
];
const FONT_SET = new Set<string>(["system", "serif", "rounded", "mono"]);
const DENSITY_SET = new Set<string>(["compact", "comfortable"]);
const SHADOW_SET = new Set<string>(["none", "soft", "elevated"]);
const PRESET_SET = new Set<string>(THEME_PRESET_NAMES);
const MODE_SET = new Set<string>(["auto", "light", "dark"]);
const STRICT_HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export const DEFAULT_DARK_THEME_COLORS: Record<keyof TenantThemeColorTokens, string> = {
  primary: "#38BDF8",
  background: "#0B1120",
  surface: "#111827",
  foreground: "#E2E8F0",
  muted: "#94A3B8",
  border: "#1E293B",
  ring: "#38BDF8",
  danger: "#FB7185",
  success: "#34D399",
  warning: "#FBBF24",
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
    warning: "#854D0E",
  },
  radius: DEFAULT_RADIUS,
  font: "system",
  density: "comfortable",
  shadow: "soft",
  layout: { controlHeight: null, fontSize: null, spacing: null, maxWidth: null },
};

export function isTenantThemePreset(value: unknown): value is TenantThemePreset {
  return typeof value === "string" && PRESET_SET.has(value);
}

function normalizeColorGroup(
  input: unknown,
  sanitize: (value?: string | null) => string | null,
): Record<keyof TenantThemeColorTokens, string | null> {
  const rawColor = input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
  return Object.fromEntries(
    COLOR_KEYS.map((key) => [key, sanitize(typeof rawColor[key] === "string" ? rawColor[key] : null)]),
  ) as Record<keyof TenantThemeColorTokens, string | null>;
}

function normalizeLayoutGroup(input: unknown): Record<keyof TenantThemeLayoutTokens, string | null> {
  const rawLayout = input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
  return Object.fromEntries(
    LAYOUT_KEYS.map((key) => [key, sanitizeThemeLength(typeof rawLayout[key] === "string" ? rawLayout[key] : null)]),
  ) as Record<keyof TenantThemeLayoutTokens, string | null>;
}

function normalizeMode(value: unknown): ThemeSpecMode | null {
  return typeof value === "string" && MODE_SET.has(value) ? (value as ThemeSpecMode) : null;
}

function stripEmptyColorGroup(group: Record<keyof TenantThemeColorTokens, string | null>): TenantThemeColorTokens | undefined {
  const out: TenantThemeColorTokens = {};
  for (const key of COLOR_KEYS) {
    const value = group[key];
    if (value) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function stripEmptyLayout(group: Record<keyof TenantThemeLayoutTokens, string | null>): TenantThemeLayoutTokens | undefined {
  const out: TenantThemeLayoutTokens = {};
  for (const key of LAYOUT_KEYS) {
    const value = group[key];
    if (value) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * 严格规范化 ThemeSpec v1：
 * - 必须携带 schemaVersion: 1；
 * - 仅接受白名单字段与 #RRGGBB 颜色；
 * - 非法字段/令牌按字段丢弃，未知字段（含旧版 fontFamily/fontFamilyMono/cssVars）忽略；
 * - 主题对象 UTF-8 JSON 超过 4 KiB 返回 null。
 */
export function normalizeThemeSpecTokens(raw: unknown): TenantThemeTokens | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  let serialized: string;
  try {
    serialized = JSON.stringify(raw);
  } catch {
    return null;
  }
  if (new TextEncoder().encode(serialized).byteLength > THEME_SPEC_MAX_BYTES) return null;

  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== THEME_SPEC_SCHEMA_VERSION) return null;
  const out: TenantThemeTokens = { schemaVersion: THEME_SPEC_SCHEMA_VERSION };
  const mode = normalizeMode(obj.mode);
  if (mode) out.mode = mode;
  if (isTenantThemePreset(obj.preset)) out.preset = obj.preset;
  for (const key of ["color", "colorDark"] as const) {
    const group = stripEmptyColorGroup(
      normalizeColorGroup(obj[key], (value) =>
        typeof value === "string" && STRICT_HEX_COLOR_RE.test(value.trim()) ? value.trim() : null),
    );
    if (group) out[key] = group;
  }
  if (obj.radius !== undefined) {
    const radius = sanitizeThemeRadius(typeof obj.radius === "string" ? obj.radius : null);
    if (radius) out.radius = radius;
  }
  if (typeof obj.font === "string" && FONT_SET.has(obj.font)) out.font = obj.font as TenantThemeFont;
  if (typeof obj.density === "string" && DENSITY_SET.has(obj.density)) out.density = obj.density as TenantThemeDensity;
  if (typeof obj.shadow === "string" && SHADOW_SET.has(obj.shadow)) out.shadow = obj.shadow as TenantThemeShadow;
  if (obj.layout !== undefined) {
    const layout = stripEmptyLayout(normalizeLayoutGroup(obj.layout));
    if (layout) out.layout = layout;
  }
  return out;
}

/** 严格校验并返回完整 ThemeSpec v1（必须携带 schemaVersion: 1）。 */
export function normalizeThemeSpecV1(raw: unknown): ThemeSpecV1 | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  if ((raw as Record<string, unknown>).schemaVersion !== THEME_SPEC_SCHEMA_VERSION) return null;
  const normalized = normalizeThemeSpecTokens(raw);
  return normalized && normalized.schemaVersion === 1 ? (normalized as ThemeSpecV1) : null;
}

/**
 * 读取端清洗主题令牌（用于服务端已存配置兼容）：
 * 保留旧颜色格式解析能力，但丢弃已下线的 fontFamily/fontFamilyMono/cssVars 与 preset:"custom"。
 */
export function normalizeTenantThemeTokens(raw: unknown): NormalizedTenantThemeTokens {
  const obj = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  return {
    schemaVersion: obj?.schemaVersion === THEME_SPEC_SCHEMA_VERSION ? THEME_SPEC_SCHEMA_VERSION : undefined,
    mode: normalizeMode(obj?.mode),
    preset: isTenantThemePreset(obj?.preset) ? obj.preset : undefined,
    color: normalizeColorGroup(obj?.color, sanitizeThemeColor),
    colorDark: normalizeColorGroup(obj?.colorDark, sanitizeThemeColor),
    radius: sanitizeThemeRadius(typeof obj?.radius === "string" ? obj.radius : null),
    font: typeof obj?.font === "string" && FONT_SET.has(obj.font) ? (obj.font as TenantThemeFont) : null,
    density: typeof obj?.density === "string" && DENSITY_SET.has(obj.density) ? (obj.density as TenantThemeDensity) : null,
    shadow: typeof obj?.shadow === "string" && SHADOW_SET.has(obj.shadow) ? (obj.shadow as TenantThemeShadow) : null,
    layout: normalizeLayoutGroup(obj?.layout),
  };
}

/** ThemeSpec v1 圆角派生：panel = radius，control = max(0, radius - 2px)，badge = max(0, radius - 4px) */
export function deriveThemeRadii(radius?: string | null): {
  panel: string;
  control: string;
  badge: string;
} {
  const clean = sanitizeThemeRadius(radius) ?? DEFAULT_RADIUS;
  if (clean === "0") return { panel: "0", control: "0", badge: "0" };
  const match = /^([0-9]+(?:\.[0-9]+)?)(px|rem|em|%)$/.exec(clean);
  if (!match) return { panel: DEFAULT_RADIUS, control: deriveThemeRadii(DEFAULT_RADIUS).control, badge: deriveThemeRadii(DEFAULT_RADIUS).badge };
  const value = Number(match[1]);
  const unit = match[2]!;
  const format = (n: number) => {
    const rounded = Math.round(n * 1000) / 1000;
    return `${rounded}${unit}`;
  };
  return {
    panel: clean,
    control: format(Math.max(0, value - 2)),
    badge: format(Math.max(0, value - 4)),
  };
}

export function isDarkThemeMode(mode: string | null | undefined): boolean {
  return mode === "dark";
}

type ColorMap = Record<keyof TenantThemeColorTokens, string | null>;

function fillColorMap(group: ColorMap, base: Record<keyof TenantThemeColorTokens, string>): Record<keyof TenantThemeColorTokens, string> {
  return Object.fromEntries(
    COLOR_KEYS.map((key) => [key, group[key] ?? base[key]]),
  ) as Record<keyof TenantThemeColorTokens, string>;
}

function isColorGroupAccessible(colors: Record<keyof TenantThemeColorTokens, string>): boolean {
  const atLeast = (fg: string, bg: string, min: number) => {
    const ratio = computeContrastRatio(fg, bg);
    return ratio === null || ratio >= min;
  };
  if (!atLeast(colors.foreground, colors.background, 4.5)) return false;
  if (!atLeast(colors.foreground, colors.surface, 4.5)) return false;
  if (!atLeast(colors.danger, colors.background, 3)) return false;
  if (!atLeast(colors.success, colors.background, 3)) return false;
  if (!atLeast(colors.warning, colors.background, 3)) return false;
  return true;
}

/**
 * 解析最终主题令牌。
 * 优先级：appearance.variables 显式覆盖 > theme 令牌/mode > 旧 primaryColor/borderRadius > theme.preset > 中性默认。
 * 颜色组对比度不达标时整组回退到已验证的预设/默认配色。
 */
export function resolveThemeTokens(input: ResolveThemeTokensInput): ResolvedTheme {
  const branding = input.branding ?? null;
  const rawTheme = branding?.theme ?? null;
  const theme = rawTheme ? normalizeTenantThemeTokens(rawTheme) : null;
  const vars = input.appearance?.variables ?? {};
  const mode = theme?.mode;
  const isDark = typeof input.isDark === "boolean"
    ? input.isDark
    : mode === "dark" || mode === "light"
      ? mode === "dark"
      : isDarkThemeMode(branding?.darkMode);

  const presetName: TenantThemePreset | "custom" = theme?.preset ?? "custom";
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

  let colors: ColorMap = {
    primary: explicitPrimary ?? null,
    background: resolveColor("background", "background", "backgroundColor"),
    surface: resolveColor("surface", "surface", "cardColor"),
    foreground: resolveColor("foreground", "foreground", "foregroundColor"),
    muted: resolveColor("muted", "mutedColor", "mutedColor"),
    border: resolveColor("border", "borderColor", "borderColor"),
    ring: resolveColor("ring", "ringColor", "ringColor"),
    danger: resolveColor("danger", "dangerColor", "dangerColor"),
    success: resolveColor("success", "successColor", "successColor"),
    warning: resolveColor("warning", "warningColor", "warningColor"),
  };
  if (colors.primary && !colors.ring) colors.ring = colors.primary;

  const basePalette: Record<keyof TenantThemeColorTokens, string> = presetNormalized
    ? fillColorMap(presetNormalized.color, DEFAULT_THEME_TOKENS.colors as Record<keyof TenantThemeColorTokens, string>)
    : isDark
      ? DEFAULT_DARK_THEME_COLORS
      : DEFAULT_THEME_TOKENS.colors as Record<keyof TenantThemeColorTokens, string>;
  const candidate = fillColorMap(colors, basePalette);
  if (!isColorGroupAccessible(candidate)) {
    colors = { ...basePalette };
  } else if (presetNormalized) {
    // 使用已验证配色填充缺失项，保证下游对比度判断与输出一致
    for (const key of COLOR_KEYS) {
      if (!colors[key] && basePalette[key]) colors[key] = basePalette[key];
    }
  }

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
    density,
    shadow,
    layout: theme?.layout ?? { controlHeight: null, fontSize: null, spacing: null, maxWidth: null },
    cssVariables: {},
    hasExplicitTheme: hasAnyThemeField,
  };
}

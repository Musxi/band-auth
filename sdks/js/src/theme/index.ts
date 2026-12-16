import {
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_PRIMARY_FOREGROUND,
  DEFAULT_RADIUS,
  DARK_CONTRAST_FOREGROUND,
  computeContrastRatio,
  pickContrastForeground,
  resolveAdaptivePrimaryColor,
  sanitizeThemeColor,
  sanitizeThemeLength,
  sanitizeThemeRadius,
} from "./contrast.js";
import {
  resolveThemeTokens,
  type BrandingThemeInput,
  type ResolveThemeTokensInput,
  type ResolvedTheme,
  type TenantThemeDensity,
  type TenantThemeFont,
  type TenantThemeLayoutTokens,
  type TenantThemePreset,
  type TenantThemeShadow,
  type TenantThemeTokens,
  type ThemeSpecV1,
  type ThemeSpecMode,
  type TenantThemeColorTokens,
  type NormalizedTenantThemeTokens,
  type BuiltInThemePreset,
  THEME_PRESETS,
  THEME_PRESET_NAMES,
  THEME_SPEC_SCHEMA_VERSION,
  THEME_SPEC_MAX_BYTES,
  DEFAULT_THEME_TOKENS,
  DEFAULT_DARK_THEME_COLORS,
  deriveThemeRadii,
  isTenantThemePreset,
  normalizeTenantThemeTokens,
  normalizeThemeSpecTokens,
  normalizeThemeSpecV1,
} from "./tokens.js";

export {
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_PRIMARY_FOREGROUND,
  DEFAULT_RADIUS,
  DARK_CONTRAST_FOREGROUND,
  computeContrastRatio,
  pickContrastForeground,
  resolveAdaptivePrimaryColor,
  sanitizeThemeColor,
  sanitizeThemeLength,
  sanitizeThemeRadius,
};

export {
  THEME_PRESETS,
  THEME_PRESET_NAMES,
  THEME_SPEC_SCHEMA_VERSION,
  THEME_SPEC_MAX_BYTES,
  DEFAULT_THEME_TOKENS,
  DEFAULT_DARK_THEME_COLORS,
  deriveThemeRadii,
  isTenantThemePreset,
  normalizeTenantThemeTokens,
  normalizeThemeSpecTokens,
  normalizeThemeSpecV1,
  resolveThemeTokens,
};

export type {
  BrandingThemeInput,
  ResolveThemeTokensInput,
  ResolvedTheme,
  TenantThemeDensity,
  TenantThemeFont,
  TenantThemeLayoutTokens,
  TenantThemePreset,
  TenantThemeShadow,
  TenantThemeTokens,
  ThemeSpecV1,
  ThemeSpecMode,
  TenantThemeColorTokens,
  NormalizedTenantThemeTokens,
  BuiltInThemePreset,
};

const FONT_STACKS: Record<TenantThemeFont, string> = {
  system: 'system-ui, -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  serif: 'Georgia, "Noto Serif SC", "Songti SC", serif',
  rounded: 'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", system-ui, sans-serif',
  mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
};

const DENSITY_VARS: Record<TenantThemeDensity, Record<string, string>> = {
  compact: { "--band-control-height": "38px", "--band-control-sm-height": "30px", "--band-control-font-size": "0.8125rem" },
  comfortable: { "--band-control-height": "44px", "--band-control-sm-height": "34px", "--band-control-font-size": "0.875rem" },
};

const SHADOW_VARS: Record<TenantThemeShadow, Record<string, string>> = {
  none: { "--band-shadow-sm": "none", "--band-shadow-md": "none" },
  soft: { "--band-shadow-sm": "0 1px 2px rgba(15, 23, 42, 0.06)", "--band-shadow-md": "0 12px 32px rgba(15, 23, 42, 0.14)" },
  elevated: { "--band-shadow-sm": "0 2px 8px rgba(15, 23, 42, 0.10)", "--band-shadow-md": "0 24px 64px rgba(15, 23, 42, 0.22)" },
};

export interface ThemeContrastReport {
  primaryForeground: "ok" | "fallback";
  ratio: number | null;
  issues: string[];
}

export function validateThemeContrast(resolved: Pick<ResolvedTheme, "colors">): ThemeContrastReport {
  const issues: string[] = [];
  const primary = resolved.colors.primary;
  if (!primary) return { primaryForeground: "ok", ratio: null, issues };
  const fg = pickContrastForeground(primary);
  const ratio = computeContrastRatio(fg, primary);
  if (ratio !== null && ratio < 4.5) {
    issues.push(`Primary color ${primary} has only ${ratio.toFixed(2)}:1 contrast with ${fg}`);
    return { primaryForeground: "fallback", ratio, issues };
  }
  return { primaryForeground: "ok", ratio, issues };
}

function buildCssVariables(input: ResolveThemeTokensInput): { theme: ResolvedTheme; vars: Record<string, string> } {
  const theme = resolveThemeTokens(input);
  const vars: Record<string, string> = {};

  const primaryRaw = theme.colors.primary;
  const primary = primaryRaw ? resolveAdaptivePrimaryColor(primaryRaw, theme.isDark) : null;
  const explicitFg = sanitizeThemeColor(input.appearance?.variables?.primaryForeground);
  if (primary) {
    vars["--idp-primary"] = primary;
    vars["--primary"] = primary;
    vars["--ring"] = primary;
    vars["--idp-ring"] = theme.colors.ring ?? primary;
    const fg = explicitFg ?? pickContrastForeground(primary);
    vars["--idp-primary-foreground"] = fg;
    vars["--primary-foreground"] = fg;
  }

  const setColor = (key: keyof TenantThemeColorTokens, names: string[]) => {
    const value = sanitizeThemeColor(theme.colors[key]);
    if (value) for (const name of names) vars[name] = value;
  };
  setColor("background", ["--idp-bg", "--background"]);
  setColor("foreground", ["--idp-fg", "--foreground", "--card-foreground"]);
  setColor("surface", ["--card", "--surface", "--surface-header"]);
  setColor("border", ["--idp-border", "--border", "--input"]);
  setColor("muted", ["--idp-muted", "--muted-foreground"]);
  setColor("danger", ["--status-danger", "--danger"]);
  setColor("success", ["--status-success", "--success"]);
  setColor("warning", ["--status-warning", "--warning"]);

  if (theme.radius) {
    const radii = deriveThemeRadii(theme.radius);
    vars["--idp-radius"] = radii.panel;
    vars["--radius"] = radii.panel;
    vars["--radius-sm"] = radii.badge;
    vars["--radius-md"] = radii.control;
    vars["--radius-lg"] = radii.panel;
  }
  if (input.branding?.theme) {
    const fontSans = FONT_STACKS[theme.font];
    vars["--band-font-sans"] = fontSans;
    vars["--font-sans"] = fontSans;
    const fontMono = FONT_STACKS.mono;
    vars["--band-font-mono"] = fontMono;
    vars["--font-mono"] = fontMono;
    Object.assign(vars, DENSITY_VARS[theme.density], SHADOW_VARS[theme.shadow]);
    if (theme.layout.controlHeight) vars["--band-control-height"] = theme.layout.controlHeight;
    if (theme.layout.fontSize) vars["--band-control-font-size"] = theme.layout.fontSize;
    if (theme.layout.spacing) vars["--band-spacing"] = theme.layout.spacing;
    if (theme.layout.maxWidth) vars["--band-auth-max-width"] = theme.layout.maxWidth;
  }
  return { theme, vars };
}

/**
 * 新签名：resolveThemeCssVariables({ branding, appearance, isDark })；
 * 旧签名：resolveThemeCssVariables(brandingResponse, appearance, isDark) 保持兼容。
 * 两者均返回可直接写到 `.band-auth` / 根节点的 CSS 变量映射；无任何品牌配置时返回 `{}`。
 */
export function resolveThemeCssVariables(
  inputOrBranding?: ResolveThemeTokensInput | { branding?: BrandingThemeInput | null } | null,
  appearance?: { variables?: Record<string, string | undefined> } | null,
  isDark?: boolean,
): Record<string, string> {
  let input: ResolveThemeTokensInput;
  const explicitDark = isDark === undefined ? {} : { isDark };
  const isLegacyBrandingResponse =
    Boolean(inputOrBranding && typeof inputOrBranding === "object" && "mode" in inputOrBranding && "branding" in inputOrBranding);
  if (isLegacyBrandingResponse) {
    const raw = inputOrBranding as { branding?: BrandingThemeInput | null };
    input = { branding: raw.branding ?? null, appearance, ...explicitDark };
  } else if (
    inputOrBranding &&
    typeof inputOrBranding === "object" &&
    ("branding" in inputOrBranding || "appearance" in inputOrBranding || "isDark" in inputOrBranding)
  ) {
    input = inputOrBranding as ResolveThemeTokensInput;
  } else {
    input = { branding: (inputOrBranding as BrandingThemeInput | null | undefined) ?? null, appearance, ...explicitDark };
  }
  const { theme, vars } = buildCssVariables(input);
  if (!theme.hasExplicitTheme) return {};
  return vars;
}

/** 解析完整主题（含默认值回填），供 portal / web / 管理台预览使用。 */
export function resolveTheme(input: ResolveThemeTokensInput): ResolvedTheme {
  const { theme, vars } = buildCssVariables(input);
  const colors = { ...theme.colors };
  for (const key of Object.keys(colors) as (keyof TenantThemeColorTokens)[]) {
    colors[key] = colors[key] ?? DEFAULT_THEME_TOKENS.colors[key];
  }
  colors.ring = theme.colors.ring ?? theme.colors.primary ?? DEFAULT_PRIMARY_COLOR;
  return { ...theme, colors, radius: theme.radius ?? DEFAULT_RADIUS, cssVariables: vars };
}

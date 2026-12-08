import type { CSSProperties } from "react";
import type { BrandingResponse } from "@band-auth/js";
import type { BandAuthAppearance } from "./types.js";

const SAFE_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;
const SAFE_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const DEFAULT_PRIMARY_COLOR = "#0F766E";
export const DEFAULT_PRIMARY_FOREGROUND = "#FFFFFF";
export const DARK_CONTRAST_FOREGROUND = "#0B1120";
export const DEFAULT_RADIUS = "8px";

const DARK_FOREGROUND_LUMINANCE = relativeLuminanceFromRgb(11, 17, 32);

function sanitizeColor(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : null;
}

function sanitizeRadius(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_RADIUS_RE.test(trimmed) ? trimmed : null;
}

function relativeLuminanceFromRgb(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const n = c / 255;
    return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function parseHexRgb(hex: string): [number, number, number] | null {
  const match = HEX_COLOR_RE.exec(hex.trim());
  if (!match) return null;
  const raw = match[1];
  if (raw.length === 3 || raw.length === 4) {
    return [
      Number.parseInt(raw[0] + raw[0], 16),
      Number.parseInt(raw[1] + raw[1], 16),
      Number.parseInt(raw[2] + raw[2], 16),
    ];
  }
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
  return `#${clamp(r)}${clamp(g)}${clamp(b)}`.toUpperCase();
}

/**
 * 依据 WCAG 2.1 sRGB 相对亮度，为显式传入的 HEX 主色自动选择对比度更高的前景色（`#FFFFFF` 或 `#0B1120`）。
 */
export function pickContrastForeground(hex: string): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return DEFAULT_PRIMARY_FOREGROUND;

  const lum = relativeLuminanceFromRgb(rgb[0], rgb[1], rgb[2]);
  const contrastWithWhite = (1.0 + 0.05) / (lum + 0.05);
  const contrastWithDark = (lum + 0.05) / (DARK_FOREGROUND_LUMINANCE + 0.05);
  return contrastWithDark > contrastWithWhite
    ? DARK_CONTRAST_FOREGROUND
    : DEFAULT_PRIMARY_FOREGROUND;
}

/**
 * 暗黑模式下对偏暗品牌色做自适应提亮，确保按钮与 `#0B1120` 深海蓝前景/暗背景之间满足清晰可辨对比度。
 */
export function resolveAdaptivePrimaryColor(color: string, isDark: boolean): string {
  if (!isDark) return color;
  const rgb = parseHexRgb(color);
  if (!rgb) return color;
  const lum = relativeLuminanceFromRgb(rgb[0], rgb[1], rgb[2]);
  const contrastWithDarkText = (lum + 0.05) / (DARK_FOREGROUND_LUMINANCE + 0.05);
  if (contrastWithDarkText >= 5.5) return color;

  for (let step = 1; step <= 20; step += 1) {
    const t = step / 20;
    const nr = rgb[0] + (255 - rgb[0]) * t;
    const ng = rgb[1] + (235 - rgb[1]) * t;
    const nb = rgb[2] + (195 - rgb[2]) * t;
    const nl = relativeLuminanceFromRgb(nr, ng, nb);
    if ((nl + 0.05) / (DARK_FOREGROUND_LUMINANCE + 0.05) >= 5.8) {
      return rgbToHex(nr, ng, nb);
    }
  }
  return color;
}

/**
 * 按需解析并生成 `--idp-*` 与标准 `--primary`/`--ring` 主题覆盖 CSS 变量映射：
 * 仅当 `branding.branding` 或 `appearance.variables` 显式配置了对应字段时才写入键值，
 * 两者皆无时返回 `{}`，确保不污染宿主浅色画布与 `.dark .band-auth` 暗黑级联。
 */
export function resolveThemeCssVariables(
  branding?: BrandingResponse | null,
  appearance?: BandAuthAppearance,
  isDark = false,
): Record<string, string> {
  const vars = appearance?.variables;
  const result: Record<string, string> = {};

  const rawPrimary =
    sanitizeColor(vars?.primaryColor) ??
    sanitizeColor(branding?.branding?.primaryColor);
  const primary = rawPrimary ? resolveAdaptivePrimaryColor(rawPrimary, isDark) : null;
  const explicitPrimaryForeground = sanitizeColor(vars?.primaryForeground);
  const radius =
    sanitizeRadius(vars?.borderRadius) ??
    sanitizeRadius(branding?.branding?.borderRadius);

  if (primary) {
    result["--idp-primary"] = primary;
    result["--primary"] = primary;
    result["--ring"] = primary;
  }
  if (explicitPrimaryForeground) {
    result["--idp-primary-foreground"] = explicitPrimaryForeground;
    result["--primary-foreground"] = explicitPrimaryForeground;
  } else if (primary) {
    const fg = pickContrastForeground(primary);
    result["--idp-primary-foreground"] = fg;
    result["--primary-foreground"] = fg;
  }
  if (radius) result["--idp-radius"] = result["--radius"] = result["--radius-md"] = radius;
  for (const [key, prop] of [["--idp-bg", "background"], ["--idp-fg", "foreground"], ["--idp-border", "borderColor"], ["--idp-muted", "mutedColor"]] as const) {
    const clean = sanitizeColor(vars?.[prop]);
    if (clean) result[key] = clean;
  }

  return result;
}

const FONT_SANS_STACK = "var(--font-sans, system-ui, sans-serif)";
const CARD_BG = "var(--card, #FFFFFF)";
const FG_TEXT = "var(--foreground, #0F172A)";
const BDR_LINE = "1px solid var(--border, #E2E7F0)";
const RAD_MD = "var(--radius-md, 6px)";
const CTRL_H = "var(--band-control-height, 40px)";

export const cardStyle: CSSProperties = {
  backgroundColor: CARD_BG,
  color: FG_TEXT,
  border: BDR_LINE,
  borderRadius: RAD_MD,
  padding: "1.5rem",
  maxWidth: "26rem",
  width: "100%",
  boxSizing: "border-box",
  fontFamily: FONT_SANS_STACK,
};

export const panelCardStyle: CSSProperties = {
  backgroundColor: CARD_BG,
  color: FG_TEXT,
  border: BDR_LINE,
  borderRadius: RAD_MD,
  padding: 0,
  gap: 0,
  overflow: "hidden",
  width: "100%",
  maxWidth: "100%",
  boxSizing: "border-box",
  fontFamily: FONT_SANS_STACK,
};

export const panelHeaderStyle: CSSProperties = {
  background: "var(--surface-header, #F8FAFC)",
  borderBottom: BDR_LINE,
  padding: "12px 18px",
  margin: 0,
};

export const panelBodyStyle: CSSProperties = {
  padding: "16px 18px",
};

export const listItemRowStyle: CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  gap: "0.75rem",
  padding: "0.625rem 0.75rem",
  border: BDR_LINE,
  borderRadius: RAD_MD,
  fontSize: "0.8125rem",
  backgroundColor: CARD_BG,
};

export const inputStyle: CSSProperties = {
  width: "100%",
  height: CTRL_H,
  minHeight: CTRL_H,
  boxSizing: "border-box",
  fontSize: "var(--band-control-font-size, 0.875rem)",
  lineHeight: "1.25rem",
  borderRadius: RAD_MD,
  padding: "0.5rem 0.75rem",
  border: "1px solid var(--input, #8492A6)",
  backgroundColor: CARD_BG,
  color: FG_TEXT,
};

export const primaryButtonStyle: CSSProperties = {
  width: "100%",
  height: CTRL_H,
  minHeight: CTRL_H,
  boxSizing: "border-box",
  fontSize: "var(--band-control-font-size, 0.875rem)",
  lineHeight: "1.25rem",
  borderRadius: RAD_MD,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0 0.9rem",
  cursor: "pointer",
  fontWeight: 600,
  border: "none",
  backgroundColor: "var(--primary, #0F766E)",
  color: "var(--primary-foreground, #FFFFFF)",
  boxShadow: "var(--shadow-btn-highlight, inset 0 1px 0 rgba(255,255,255,0.22))",
};

export const outlineButtonStyle: CSSProperties = {
  width: "100%",
  height: CTRL_H,
  minHeight: CTRL_H,
  boxSizing: "border-box",
  fontSize: "var(--band-control-font-size, 0.875rem)",
  lineHeight: "1.25rem",
  borderRadius: RAD_MD,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0 0.9rem",
  cursor: "pointer",
  fontWeight: 500,
  border: BDR_LINE,
  backgroundColor: "transparent",
  color: FG_TEXT,
};

export const compactOutlineButtonStyle: CSSProperties = {
  width: "auto",
  height: "var(--band-control-sm-height, 32px)",
  minHeight: "var(--band-control-sm-height, 32px)",
  boxSizing: "border-box",
  lineHeight: "1.25rem",
  borderRadius: RAD_MD,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0 0.625rem",
  cursor: "pointer",
  fontWeight: 500,
  border: BDR_LINE,
  backgroundColor: "transparent",
  color: FG_TEXT,
  fontSize: "0.75rem",
  whiteSpace: "nowrap",
};

export const alertErrorStyle: CSSProperties = {
  padding: "0.5rem 0.625rem",
  fontSize: "0.75rem",
  lineHeight: "1.45",
  borderRadius: RAD_MD,
  border: "1px solid color-mix(in srgb, var(--status-danger, #BE123C) 30%, transparent)",
  backgroundColor: "var(--status-danger-soft, rgba(190, 18, 60, 0.10))",
  color: "var(--status-danger, #BE123C)",
};

export const alertInfoStyle: CSSProperties = {
  padding: "0.5rem 0.625rem",
  fontSize: "0.75rem",
  lineHeight: "1.45",
  borderRadius: RAD_MD,
  border: BDR_LINE,
  backgroundColor: "var(--surface-header, #F8FAFC)",
  color: FG_TEXT,
};

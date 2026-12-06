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

function srgbChannelToLinear(channel255: number): number {
  const normalized = channel255 / 255;
  return normalized <= 0.04045
    ? normalized / 12.92
    : ((normalized + 0.055) / 1.055) ** 2.4;
}

function relativeLuminanceFromRgb(r: number, g: number, b: number): number {
  return (
    0.2126 * srgbChannelToLinear(r) +
    0.7152 * srgbChannelToLinear(g) +
    0.0722 * srgbChannelToLinear(b)
  );
}

/**
 * 依据 WCAG 2.1 sRGB 相对亮度，为显式传入的 HEX 主色自动选择对比度更高的前景色（`#FFFFFF` 或 `#0B1120`）。
 */
export function pickContrastForeground(hex: string): string {
  const match = HEX_COLOR_RE.exec(hex.trim());
  if (!match) return DEFAULT_PRIMARY_FOREGROUND;

  const raw = match[1];
  let r: number;
  let g: number;
  let b: number;
  if (raw.length === 3 || raw.length === 4) {
    r = Number.parseInt(raw[0] + raw[0], 16);
    g = Number.parseInt(raw[1] + raw[1], 16);
    b = Number.parseInt(raw[2] + raw[2], 16);
  } else {
    r = Number.parseInt(raw.slice(0, 2), 16);
    g = Number.parseInt(raw.slice(2, 4), 16);
    b = Number.parseInt(raw.slice(4, 6), 16);
  }

  const lum = relativeLuminanceFromRgb(r, g, b);
  const contrastWithWhite = (1.0 + 0.05) / (lum + 0.05);
  const contrastWithDark = (lum + 0.05) / (DARK_FOREGROUND_LUMINANCE + 0.05);
  return contrastWithDark > contrastWithWhite
    ? DARK_CONTRAST_FOREGROUND
    : DEFAULT_PRIMARY_FOREGROUND;
}

/**
 * 按需解析并生成 `--idp-*` 主题覆盖 CSS 变量映射：
 * 仅当 `branding.branding` 或 `appearance.variables` 显式配置了对应字段时才写入键值，
 * 两者皆无时返回 `{}`，确保不污染宿主浅色画布与 `.dark .band-auth` 暗黑级联。
 */
export function resolveThemeCssVariables(
  branding?: BrandingResponse | null,
  appearance?: BandAuthAppearance,
): Record<string, string> {
  const vars = appearance?.variables;
  const result: Record<string, string> = {};

  const primary =
    sanitizeColor(vars?.primaryColor) ??
    sanitizeColor(branding?.branding?.primaryColor);
  const explicitPrimaryForeground = sanitizeColor(vars?.primaryForeground);
  const radius =
    sanitizeRadius(vars?.borderRadius) ??
    sanitizeRadius(branding?.branding?.borderRadius);
  const background = sanitizeColor(vars?.background);
  const foreground = sanitizeColor(vars?.foreground);
  const borderColor = sanitizeColor(vars?.borderColor);
  const mutedColor = sanitizeColor(vars?.mutedColor);

  if (primary) {
    result["--idp-primary"] = primary;
  }
  if (explicitPrimaryForeground) {
    result["--idp-primary-foreground"] = explicitPrimaryForeground;
  } else if (primary) {
    result["--idp-primary-foreground"] = pickContrastForeground(primary);
  }
  if (radius) {
    result["--idp-radius"] = radius;
  }
  if (background) {
    result["--idp-bg"] = background;
  }
  if (foreground) {
    result["--idp-fg"] = foreground;
  }
  if (borderColor) {
    result["--idp-border"] = borderColor;
  }
  if (mutedColor) {
    result["--idp-muted"] = mutedColor;
  }

  return result;
}

const FONT_SANS_STACK =
  'var(--font-sans, "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif)';

export const cardStyle: CSSProperties = {
  backgroundColor: "var(--card, #FFFFFF)",
  color: "var(--foreground, #0F172A)",
  border: "1px solid var(--border, #E2E7F0)",
  borderRadius: "var(--radius-lg, var(--radius, 8px))",
  padding: "1.5rem",
  maxWidth: "26rem",
  width: "100%",
  boxSizing: "border-box",
  fontFamily: FONT_SANS_STACK,
};

export const panelCardStyle: CSSProperties = {
  backgroundColor: "var(--card, #FFFFFF)",
  color: "var(--foreground, #0F172A)",
  border: "1px solid var(--border, #E2E7F0)",
  borderRadius: "var(--radius-lg, 8px)",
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
  borderBottom: "1px solid var(--border, #E2E7F0)",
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
  border: "1px solid var(--border, #E2E7F0)",
  borderRadius: "var(--radius-md, 6px)",
  fontSize: "0.8125rem",
  backgroundColor: "var(--card, #FFFFFF)",
};

export const inputStyle: CSSProperties = {
  width: "100%",
  height: "var(--band-control-height, 40px)",
  minHeight: "var(--band-control-height, 40px)",
  boxSizing: "border-box",
  padding: "0.5rem 0.75rem",
  fontSize: "var(--band-control-font-size, 0.875rem)",
  lineHeight: "1.25rem",
  border: "1px solid var(--input, #8492A6)",
  borderRadius: "var(--radius-md, 6px)",
  backgroundColor: "var(--card, #FFFFFF)",
  color: "var(--foreground, #0F172A)",
};

export const primaryButtonStyle: CSSProperties = {
  width: "100%",
  height: "var(--band-control-height, 40px)",
  minHeight: "var(--band-control-height, 40px)",
  boxSizing: "border-box",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0 0.9rem",
  fontSize: "var(--band-control-font-size, 0.875rem)",
  lineHeight: "1.25rem",
  fontWeight: 600,
  border: "none",
  borderRadius: "var(--radius-md, 6px)",
  backgroundColor: "var(--primary, #0F766E)",
  color: "var(--primary-foreground, #FFFFFF)",
  boxShadow: "var(--shadow-btn-highlight, inset 0 1px 0 rgba(255,255,255,0.22))",
  cursor: "pointer",
};

export const outlineButtonStyle: CSSProperties = {
  width: "100%",
  height: "var(--band-control-height, 40px)",
  minHeight: "var(--band-control-height, 40px)",
  boxSizing: "border-box",
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: "0 0.9rem",
  fontSize: "var(--band-control-font-size, 0.875rem)",
  lineHeight: "1.25rem",
  fontWeight: 500,
  border: "1px solid var(--border, #E2E7F0)",
  borderRadius: "var(--radius-md, 6px)",
  backgroundColor: "transparent",
  color: "var(--foreground, #0F172A)",
  cursor: "pointer",
};

export const compactOutlineButtonStyle: CSSProperties = {
  ...outlineButtonStyle,
  width: "auto",
  height: "var(--band-control-sm-height, 32px)",
  minHeight: "var(--band-control-sm-height, 32px)",
  padding: "0 0.625rem",
  fontSize: "0.75rem",
  whiteSpace: "nowrap",
};

export const alertErrorStyle: CSSProperties = {
  padding: "0.5rem 0.75rem",
  fontSize: "0.8125rem",
  borderRadius: "var(--radius-md, 6px)",
  border: "1px solid color-mix(in srgb, var(--status-danger, #BE123C) 30%, transparent)",
  backgroundColor: "var(--status-danger-soft, rgba(190, 18, 60, 0.10))",
  color: "var(--status-danger, #BE123C)",
};

export const alertInfoStyle: CSSProperties = {
  padding: "0.5rem 0.75rem",
  fontSize: "0.8125rem",
  borderRadius: "var(--radius-md, 6px)",
  border: "1px solid var(--border, #E2E7F0)",
  backgroundColor: "var(--surface-header, #F8FAFC)",
  color: "var(--foreground, #0F172A)",
};

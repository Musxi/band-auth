import type { CSSProperties } from "react";
import type { BrandingResponse } from "@band-auth/js";
import type { BandAuthAppearance } from "./types.js";

const SAFE_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;
const SAFE_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;

export const DEFAULT_PRIMARY_COLOR = "#18181b";
export const DEFAULT_PRIMARY_FOREGROUND = "#fafafa";
export const DEFAULT_RADIUS = "0.5rem";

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

/**
 * 解析并生成 `--idp-primary`、`--idp-radius` 等主题 CSS 变量映射。
 */
export function resolveThemeCssVariables(
  branding?: BrandingResponse | null,
  appearance?: BandAuthAppearance,
): Record<string, string> {
  const vars = appearance?.variables;
  const primary =
    sanitizeColor(vars?.primaryColor) ??
    sanitizeColor(branding?.branding?.primaryColor) ??
    DEFAULT_PRIMARY_COLOR;
  const radius =
    sanitizeRadius(vars?.borderRadius) ??
    sanitizeRadius(branding?.branding?.borderRadius) ??
    DEFAULT_RADIUS;
  const primaryForeground =
    sanitizeColor(vars?.primaryForeground) ?? DEFAULT_PRIMARY_FOREGROUND;

  return {
    "--idp-primary": primary,
    "--idp-primary-foreground": primaryForeground,
    "--idp-radius": radius,
    "--idp-bg": sanitizeColor(vars?.background) ?? "#ffffff",
    "--idp-fg": sanitizeColor(vars?.foreground) ?? "#0f172a",
    "--idp-border": sanitizeColor(vars?.borderColor) ?? "#e2e8f0",
    "--idp-muted": sanitizeColor(vars?.mutedColor) ?? "#64748b",
  };
}

export const cardStyle: CSSProperties = {
  backgroundColor: "var(--idp-bg, #ffffff)",
  color: "var(--idp-fg, #0f172a)",
  border: "1px solid var(--idp-border, #e2e8f0)",
  borderRadius: "var(--idp-radius, 0.5rem)",
  padding: "1.5rem",
  maxWidth: "26rem",
  width: "100%",
  boxSizing: "border-box",
  fontFamily: "system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
};

export const inputStyle: CSSProperties = {
  width: "100%",
  boxSizing: "border-box",
  padding: "0.5rem 0.75rem",
  fontSize: "0.875rem",
  lineHeight: "1.25rem",
  border: "1px solid var(--idp-border, #e2e8f0)",
  borderRadius: "var(--idp-radius, 0.5rem)",
  backgroundColor: "var(--idp-bg, #ffffff)",
  color: "var(--idp-fg, #0f172a)",
};

export const primaryButtonStyle: CSSProperties = {
  width: "100%",
  padding: "0.55rem 0.9rem",
  fontSize: "0.875rem",
  fontWeight: 600,
  border: "none",
  borderRadius: "var(--idp-radius, 0.5rem)",
  backgroundColor: "var(--idp-primary, #18181b)",
  color: "var(--idp-primary-foreground, #fafafa)",
  cursor: "pointer",
};

export const outlineButtonStyle: CSSProperties = {
  width: "100%",
  padding: "0.5rem 0.9rem",
  fontSize: "0.875rem",
  fontWeight: 500,
  border: "1px solid var(--idp-border, #e2e8f0)",
  borderRadius: "var(--idp-radius, 0.5rem)",
  backgroundColor: "transparent",
  color: "var(--idp-fg, #0f172a)",
  cursor: "pointer",
};

export const alertErrorStyle: CSSProperties = {
  padding: "0.5rem 0.75rem",
  fontSize: "0.8125rem",
  borderRadius: "var(--idp-radius, 0.5rem)",
  border: "1px solid #fca5a5",
  backgroundColor: "#fef2f2",
  color: "#b91c1c",
};

export const alertInfoStyle: CSSProperties = {
  padding: "0.5rem 0.75rem",
  fontSize: "0.8125rem",
  borderRadius: "var(--idp-radius, 0.5rem)",
  border: "1px solid var(--idp-border, #e2e8f0)",
  backgroundColor: "#f8fafc",
  color: "var(--idp-fg, #0f172a)",
};

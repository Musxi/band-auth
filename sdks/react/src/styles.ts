import type { CSSProperties } from "react";

export {
  DEFAULT_PRIMARY_COLOR,
  DEFAULT_PRIMARY_FOREGROUND,
  DARK_CONTRAST_FOREGROUND,
  DEFAULT_RADIUS,
  pickContrastForeground,
  resolveAdaptivePrimaryColor,
  resolveThemeCssVariables,
  resolveTheme,
  resolveThemeTokens,
  normalizeTenantThemeTokens,
  normalizeThemeSpecTokens,
  normalizeThemeSpecV1,
  deriveThemeRadii,
  validateThemeContrast,
  THEME_PRESETS,
  computeContrastRatio,
} from "@band-auth/js/theme";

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
  boxShadow: "var(--band-shadow-sm, inset 0 1px 0 rgba(255,255,255,0.22))",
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

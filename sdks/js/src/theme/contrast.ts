const SAFE_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;
const SAFE_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;
const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export const DEFAULT_PRIMARY_COLOR = "#0F766E";
export const DEFAULT_PRIMARY_FOREGROUND = "#FFFFFF";
export const DARK_CONTRAST_FOREGROUND = "#0B1120";
export const DEFAULT_RADIUS = "8px";

const DARK_FOREGROUND_LUMINANCE = relativeLuminanceFromRgb(11, 17, 32);

export function sanitizeThemeColor(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : null;
}

export function sanitizeThemeRadius(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return SAFE_RADIUS_RE.test(trimmed) ? trimmed : null;
}

/** 布局长度令牌（控件高度/字号/间距/最大宽度）与圆角共用同一套 px/rem/em/% 安全规则 */
export const sanitizeThemeLength = sanitizeThemeRadius;

const FONT_FAMILY_FORBIDDEN_RE = /[;{}()<>@\\/\x00-\x1f\x7f]/;
const FONT_FAMILY_FORBIDDEN_WORD_RE = /url|expression|javascript|import|behavior/i;

/**
 * 校验自定义 CSS font-family 栈：拒绝可注入语法（分号/括号/url/expression 等），
 * 允许引号包裹的字体名与通用族，长度上限 200。返回清洗后的字符串或 null。
 */
export function sanitizeThemeFontFamily(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 200) return null;
  if (FONT_FAMILY_FORBIDDEN_RE.test(trimmed)) return null;
  if (FONT_FAMILY_FORBIDDEN_WORD_RE.test(trimmed)) return null;
  return trimmed;
}

const CSS_VAR_NAME_RE = /^--(?:idp|ba|band)-[a-z0-9-]+$/;
const CSS_VAR_VALUE_FORBIDDEN_RE = /[;{}<>@\\/\x00-\x1f\x7f]/;
const CSS_VAR_VALUE_FORBIDDEN_WORD_RE = /url|expression|javascript|import|behavior/i;

/**
 * 校验受控附加 CSS 变量：仅允许 --idp-/--ba-/--band- 前缀的安全变量名，
 * 值拒绝可注入语法与 url/expression 等关键字，长度上限 200。
 */
export function sanitizeThemeCssVar(name: string, value: string): { name: string; value: string } | null {
  if (typeof name !== "string" || typeof value !== "string") return null;
  const cleanName = name.trim();
  const cleanValue = value.trim();
  if (!CSS_VAR_NAME_RE.test(cleanName)) return null;
  if (!cleanValue || cleanValue.length > 200) return null;
  if (CSS_VAR_VALUE_FORBIDDEN_RE.test(cleanValue)) return null;
  if (CSS_VAR_VALUE_FORBIDDEN_WORD_RE.test(cleanValue)) return null;
  return { name: cleanName, value: cleanValue };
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
      Number.parseInt(raw[0]! + raw[0]!, 16),
      Number.parseInt(raw[1]! + raw[1]!, 16),
      Number.parseInt(raw[2]! + raw[2]!, 16),
    ];
  }
  return [
    Number.parseInt(raw.slice(0, 2), 16),
    Number.parseInt(raw.slice(2, 4), 16),
    Number.parseInt(raw.slice(4, 6), 16),
  ];
}

function parseColorRgb(color: string): [number, number, number] | null {
  const hex = parseHexRgb(color);
  if (hex) return hex;
  const rgb = /^rgba?\(\s*([0-9.]+)[\s,/]+([0-9.]+)[\s,/]+([0-9.]+)/i.exec(color.trim());
  if (!rgb) return null;
  const values = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])];
  if (values.some((v) => !Number.isFinite(v) || v < 0 || v > 255)) return null;
  return [values[0]!, values[1]!, values[2]!];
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
  return contrastWithDark > contrastWithWhite ? DARK_CONTRAST_FOREGROUND : DEFAULT_PRIMARY_FOREGROUND;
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

/** 计算两种颜色之间的 WCAG 对比度；无法解析 HEX/RGB 时返回 null。 */
export function computeContrastRatio(foreground: string, background: string): number | null {
  const fg = parseColorRgb(foreground);
  const bg = parseColorRgb(background);
  if (!fg || !bg) return null;
  const l1 = relativeLuminanceFromRgb(fg[0], fg[1], fg[2]);
  const l2 = relativeLuminanceFromRgb(bg[0], bg[1], bg[2]);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

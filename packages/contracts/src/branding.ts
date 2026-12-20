/**
 * 租户 / 用户池 / 应用三层白标品牌与自定义域名契约（ADR-004 Phase 2）。
 * 零服务端依赖，供 @idp/governance、@idp/auth、@idp/mailer 与前端门户共享。
 */
import type { AccountUiMode, LoginUiMode, PoolMode } from "./pool-context.ts";

/** 门户明暗主题偏好 */
export type TenantBrandingDarkMode = "auto" | "light" | "dark";

/** 可自定义的界面文案映射 */
export interface TenantBrandingCopy {
  loginTitle?: string;
  loginSubtitle?: string;
  signUpTitle?: string;
  signUpSubtitle?: string;
  forgotPasswordTitle?: string;
  forgotPasswordSubtitle?: string;
  resetPasswordTitle?: string;
  resetPasswordSubtitle?: string;
  verifyEmailTitle?: string;
  verifyEmailSubtitle?: string;
  footerText?: string;
  [key: string]: string | undefined;
}

/** 租户法律协议链接 */
export interface TenantBrandingLegalLinks {
  termsUrl?: string | null;
  privacyUrl?: string | null;
}

/** 鉴权等待态预设风格 */
export type TenantLoadingPreset = "bar" | "skeleton" | "ring";

/** 租户鉴权等待态配置 */
export interface TenantLoadingConfig {
  preset: TenantLoadingPreset;
  /** 租户自定义提示语（<= 40 字符，纯文本清洗；为空时走平台多语言标准自然文案） */
  message?: string | null;
  showTopProgress: boolean;
}

/** 局部加载态覆盖补丁（用于三层品牌继承合并） */
export type TenantLoadingConfigPatch = Partial<TenantLoadingConfig>;

/** 渐进式加载护栏常量（前后端与 UI 组件单一真相源） */
export const LOADING_GUARDRAILS = {
  delayMs: 150,
  minDisplayMs: 300,
  timeoutMs: 5000,
  maxMessageLength: 40,
} as const;

/** 零配置默认加载态配置 */
export const DEFAULT_TENANT_LOADING_CONFIG: TenantLoadingConfig = {
  preset: "bar",
  message: null,
  showTopProgress: true,
};

export const THEME_SPEC_SCHEMA_VERSION = 1 as const;
export const THEME_SPEC_MAX_BYTES = 4096;

/** 统一主题令牌（与 @band-auth/js/theme、门户、Web 弹窗、管理台预览共享 ThemeSpec v1 契约） */
export type TenantThemePreset = "minimal-saas" | "dark-terminal" | "soft-glass" | "enterprise-slate";
export type ThemeSpecMode = "auto" | "light" | "dark";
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

/** ThemeSpec v1 布局令牌：让租户内嵌界面与本站控件尺寸/字号/间距保持一致 */
export interface TenantThemeLayoutTokens {
  /** 控件（输入框/按钮）高度，如 "40px" */
  controlHeight?: string | null;
  /** 基础正文字号，如 "14px" */
  fontSize?: string | null;
  /** 基础间距单位，如 "8px" */
  spacing?: string | null;
  /** 卡片/表单最大宽度，如 "420px" */
  maxWidth?: string | null;
}

/** 平台品牌配置内的主题令牌补丁（保留 branding.theme 兼容，字段受 ThemeSpec v1 白名单约束） */
export interface TenantThemeTokens {
  schemaVersion?: typeof THEME_SPEC_SCHEMA_VERSION;
  mode?: ThemeSpecMode;
  preset?: TenantThemePreset;
  color?: TenantThemeColorTokens | null;
  /** 暗色独立色板；缺省时由解析器从亮色/预设推导 */
  colorDark?: TenantThemeColorTokens | null;
  radius?: string | null;
  font?: TenantThemeFont;
  density?: TenantThemeDensity;
  shadow?: TenantThemeShadow;
  layout?: TenantThemeLayoutTokens | null;
}

/** 跨端统一主题契约 ThemeSpec v1（见 spec/theme/v1/schema.json） */
export interface ThemeSpecV1 extends TenantThemeTokens {
  schemaVersion: typeof THEME_SPEC_SCHEMA_VERSION;
}

/** 零配置租户保底主色常量（与 docs/brand/tokens.css 中 --tenant-fallback-primary 对齐） */
export const TENANT_FALLBACK_PRIMARY_LIGHT = "#1E293B";
export const TENANT_FALLBACK_PRIMARY_FG_LIGHT = "#FFFFFF";
export const TENANT_FALLBACK_PRIMARY_DARK = "#E2E8F0";
export const TENANT_FALLBACK_PRIMARY_FG_DARK = "#0F172A";

/** 白标品牌配置结构（租户模板 / 用户池 / 应用覆盖共用） */
export interface TenantBrandingConfig {
  logoType?: "auto" | "wordmark" | "icon";
  loginTitleMode?: "auto" | "branded";
  loginSubtitleMode?: "auto" | "hidden";
  defaultLocale?: "zh-CN" | "en-US";
  localizedCopy?: Partial<Record<"zh-CN" | "en-US", { loginTitle?: string; loginSubtitle?: string }>>;
  brandName?: string | null;
  logoUrl?: string | null;
  darkLogoUrl?: string | null;
  faviconUrl?: string | null;
  primaryColor?: string | null;
  borderRadius?: string | null;
  darkMode?: TenantBrandingDarkMode;
  copy?: TenantBrandingCopy | null;
  legalLinks?: TenantBrandingLegalLinks | null;
  loading?: TenantLoadingConfig | null;
  theme?: TenantThemeTokens | null;
  mailFromName?: string | null;
  mailFromEmail?: string | null;
  hidePlatformBrand: boolean;
}

/** 局部品牌覆盖补丁（用于用户池或站点配置保存） */
export type TenantBrandingPatch = Partial<Omit<TenantBrandingConfig, "loading">> & {
  loading?: TenantLoadingConfigPatch | null;
};

const LOADING_PRESET_SET = new Set<string>(["bar", "skeleton", "ring"]);
const HTML_TAG_RE = /<[^>]*>/g;
const CONTROL_AND_ANGLE_RE = /[\x00-\x1f\x7f<>]+/g;
const SAFE_SVG_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;

/** 清洗加载态自定义提示语：去除 HTML 标签、尖括号与控制字符，按码点安全截断至 40 字符 */
export function sanitizeTenantLoadingMessage(raw: string): string | null {
  const cleaned = raw.replace(HTML_TAG_RE, " ").replace(CONTROL_AND_ANGLE_RE, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) return null;
  const chars = Array.from(cleaned);
  return chars.length > LOADING_GUARDRAILS.maxMessageLength
    ? chars.slice(0, LOADING_GUARDRAILS.maxMessageLength).join("")
    : cleaned;
}

function escapeXmlEntity(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function firstUnicodeGrapheme(input: string): string {
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const segmenter = new Intl.Segmenter("und", { granularity: "grapheme" });
    for (const seg of segmenter.segment(input)) {
      if (seg.segment) return seg.segment;
    }
  }
  const codePoints = Array.from(input);
  return codePoints[0] ?? "";
}

/** 判断值是否为合法的租户加载态预设 */
export function isTenantLoadingPreset(value: unknown): value is TenantLoadingPreset {
  return typeof value === "string" && LOADING_PRESET_SET.has(value);
}

/** 清洗并规范化租户加载态配置（越界值自动回退至安全默认，供读取端与前端共用） */
export function normalizeTenantLoadingConfig(raw: unknown): TenantLoadingConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...DEFAULT_TENANT_LOADING_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  const preset: TenantLoadingPreset = isTenantLoadingPreset(obj.preset)
    ? obj.preset
    : DEFAULT_TENANT_LOADING_CONFIG.preset;
  const showTopProgress =
    typeof obj.showTopProgress === "boolean"
      ? obj.showTopProgress
      : DEFAULT_TENANT_LOADING_CONFIG.showTopProgress;

  const message = typeof obj.message === "string" ? sanitizeTenantLoadingMessage(obj.message) : null;

  return {
    preset,
    message,
    showTopProgress,
  };
}

/** Unicode 码点与字素簇安全首字符提取（防中文/Emoji 双码点截断乱码） */
export function extractBrandInitial(
  brandName: string | null | undefined,
  fallback = "A",
): string {
  const cleaned = typeof brandName === "string" ? brandName.trim() : "";
  const candidate = cleaned ? firstUnicodeGrapheme(cleaned) : "";
  const chosen = candidate || firstUnicodeGrapheme(fallback.trim()) || "A";
  return /^[a-z]$/.test(chosen) ? chosen.toUpperCase() : chosen;
}

/** XML 实体安全转义生成微圆角单色几何徽章 SVG（边缘 HTML 注入与前端组件共用同一实现） */
export function buildBrandMonogramSvg(params: {
  initial: string;
  bgColor: string;
  fgColor: string;
  rx?: number;
}): string {
  const rawInitial = typeof params.initial === "string" ? params.initial.trim() : "";
  const escapedInitial = escapeXmlEntity(rawInitial || "A");
  const bg = SAFE_SVG_COLOR_RE.test(params.bgColor.trim())
    ? params.bgColor.trim()
    : TENANT_FALLBACK_PRIMARY_LIGHT;
  const fg = SAFE_SVG_COLOR_RE.test(params.fgColor.trim())
    ? params.fgColor.trim()
    : TENANT_FALLBACK_PRIMARY_FG_LIGHT;
  const rx =
    typeof params.rx === "number" && Number.isFinite(params.rx)
      ? Math.max(0, Math.min(32, Math.round(params.rx)))
      : 14;
  const fontSize = Array.from(rawInitial || "A").length > 2 ? 18 : 32;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="${escapedInitial}"><rect width="64" height="64" rx="${rx}" fill="${escapeXmlEntity(bg)}"/><text x="50%" y="52%" dominant-baseline="central" text-anchor="middle" fill="${escapeXmlEntity(fg)}" font-family="-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI',sans-serif" font-size="${fontSize}" font-weight="600">${escapedInitial}</text></svg>`;
}

/** 将 SVG 字符串编码为标准 UTF-8 Data URI */
export function toSvgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/** 前后端共用的有效品牌身份计算结果 */
export interface EffectiveBrandIdentity {
  brandName: string;
  initial: string;
  hidePlatformBrand: boolean;
  primaryColor: string | null;
  primaryForeground: string | null;
  logoUrl: string | null;
  faviconUrl: string | null;
  monogramSvg: string;
  monogramDataUri: string;
  loading: TenantLoadingConfig;
}

function pickSimpleContrastFg(color: string, fallback: string): string {
  const hex = color.trim().replace(/^#/, "");
  let r: number;
  let g: number;
  let b: number;
  if (hex.length === 3 || hex.length === 4) {
    r = Number.parseInt(hex[0]! + hex[0]!, 16);
    g = Number.parseInt(hex[1]! + hex[1]!, 16);
    b = Number.parseInt(hex[2]! + hex[2]!, 16);
  } else if (hex.length === 6 || hex.length === 8) {
    r = Number.parseInt(hex.slice(0, 2), 16);
    g = Number.parseInt(hex.slice(2, 4), 16);
    b = Number.parseInt(hex.slice(4, 6), 16);
  } else {
    return fallback;
  }
  if (![r, g, b].every(Number.isFinite)) return fallback;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#0F172A" : "#FFFFFF";
}

/** 统一计算有效品牌身份（零配置自动启用炭蓝保底主色与首字母几何徽章，绝不回退平台品牌） */
export function resolveEffectiveBrandIdentity(params: {
  branding?: Partial<TenantBrandingConfig> | null;
  siteDisplayName?: string | null;
  tenantName?: string | null;
  tenantSlug?: string | null;
  fallbackAppName?: string;
  isDark?: boolean;
}): EffectiveBrandIdentity {
  const cfg = params.branding ?? null;
  const hidePlatformBrand = Boolean(cfg?.hidePlatformBrand);
  const isDark = Boolean(params.isDark);
  const brandName =
    cfg?.brandName?.trim() ||
    params.siteDisplayName?.trim() ||
    params.tenantName?.trim() ||
    (hidePlatformBrand ? params.tenantSlug?.trim() || "认证中心" : params.fallbackAppName?.trim() || "Band Auth");
  const initial = extractBrandInitial(brandName);

  const rawPrimary = cfg?.primaryColor?.trim();
  const hasValidPrimary = Boolean(rawPrimary && SAFE_SVG_COLOR_RE.test(rawPrimary));
  const fallbackBg = isDark ? TENANT_FALLBACK_PRIMARY_DARK : TENANT_FALLBACK_PRIMARY_LIGHT;
  const fallbackFg = isDark ? TENANT_FALLBACK_PRIMARY_FG_DARK : TENANT_FALLBACK_PRIMARY_FG_LIGHT;

  const primaryColor = hasValidPrimary ? rawPrimary! : hidePlatformBrand ? fallbackBg : null;
  const primaryForeground = hasValidPrimary
    ? pickSimpleContrastFg(rawPrimary!, fallbackFg)
    : hidePlatformBrand
      ? fallbackFg
      : null;

  const lightLogo = cfg?.logoUrl?.trim() || null;
  const darkLogo = cfg?.darkLogoUrl?.trim() || null;
  const logoUrl = isDark ? (darkLogo ?? lightLogo) : lightLogo;
  const faviconUrl = cfg?.faviconUrl?.trim() || lightLogo || null;

  const monogramSvg = buildBrandMonogramSvg({
    initial,
    bgColor: primaryColor ?? fallbackBg,
    fgColor: primaryForeground ?? fallbackFg,
  });

  return {
    brandName,
    initial,
    hidePlatformBrand,
    primaryColor,
    primaryForeground,
    logoUrl,
    faviconUrl,
    monogramSvg,
    monogramDataUri: toSvgDataUri(monogramSvg),
    loading: normalizeTenantLoadingConfig(cfg?.loading),
  };
}

/** 认证域名类型与状态 */
export type TenantDomainKind = "custom" | "platform_subdomain";
export type TenantDomainStatus = "pending" | "active" | "failed";

/** DNS 验证指引记录 */
export interface TenantDomainVerificationRecord {
  type: "cname" | "txt";
  name: string;
  value: string;
  reason?: string;
}

/** 租户认证域名 DTO */
export interface TenantDomainDto {
  id: string;
  hostname: string;
  tenantId: string;
  poolId: string;
  poolSlug?: string;
  poolName?: string;
  kind: TenantDomainKind;
  status: TenantDomainStatus;
  cfHostnameId?: string | null;
  sslStatus?: string | null;
  cnameTarget?: string | null;
  verificationRecords?: TenantDomainVerificationRecord[];
  verification?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
}

/** 站点登录界面配置快照 */
export interface SiteUiConfigInfo {
  mode: LoginUiMode;
  customLoginUrl: string | null;
  customAccountUrl: string | null;
  /** 账户中心承载模式（与登录 mode 解耦） */
  accountMode: AccountUiMode;
  /** 租户业务站首页 URL，用于「返回网站」与安全回跳 origin 校验 */
  siteUrl: string | null;
}

/** 公开品牌解析响应 DTO（GET /platform/branding 与 /api/platform/branding） */
export interface BrandingResponseDto {
  mode: PoolMode;
  tenantId: string;
  tenantSlug: string;
  poolId: string;
  poolSlug: string;
  signupEnabled: boolean;
  loginUiMode: LoginUiMode;
  customLoginUrl?: string | null;
  customAccountUrl?: string | null;
  accountUiMode?: AccountUiMode;
  siteUrl?: string | null;
  ui: SiteUiConfigInfo;
  client: {
    clientId: string;
    siteId: string;
    displayName: string;
  } | null;
  branding: TenantBrandingConfig;
}

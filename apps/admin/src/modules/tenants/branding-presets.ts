import type { TenantBrandingDarkMode, TenantLoadingPreset } from "@idp/contracts";
import { THEME_PRESETS, type TenantThemeColorTokens, type TenantThemeTokens } from "@band-auth/js/theme";

/** 租户白标一键视觉主题预设（仅作用于视觉变量，不覆盖品牌名称、Logo 与文案）。 */
export interface BrandingThemePreset {
  id: "minimal-saas" | "dark-terminal" | "soft-glass" | "enterprise-slate";
  name: string;
  description: string;
  primaryColor: string;
  borderRadius: string;
  darkMode: TenantBrandingDarkMode;
  swatches: readonly [string, string, string];
  theme: TenantThemeTokens;
}

const PRESET_META: Record<BrandingThemePreset["id"], Omit<BrandingThemePreset, "id" | "primaryColor" | "borderRadius" | "theme">> = {
  "minimal-saas": {
    name: "极简浅色 SaaS",
    description: "清爽留白与克制微影，适合通用 SaaS 与效率工具",
    darkMode: "auto",
    swatches: ["#0F766E", "#F8FAFC", "#FFFFFF"],
  },
  "dark-terminal": {
    name: "暗黑金融/极客",
    description: "高对比锐利细框终端风，适合量化、安全与开发者平台",
    darkMode: "dark",
    swatches: ["#F59E0B", "#090D16", "#111827"],
  },
  "soft-glass": {
    name: "柔和圆角卡片",
    description: "柔光卡片背景与亲和圆角，适合社区与消费级应用",
    darkMode: "auto",
    swatches: ["#4F46E5", "#EEF2FF", "#FFFFFF"],
  },
  "enterprise-slate": {
    name: "沉稳企业炭蓝",
    description: "经典商务炭蓝与精密边框，适合政企与组织内部门户",
    darkMode: "auto",
    swatches: ["#1E293B", "#F1F5F9", "#CBD5E1"],
  },
};

/** 4 套内置一键视觉主题预设，令牌定义与 @band-auth/js/theme 共享单一真相源。 */
export const BRANDING_THEME_PRESETS: readonly BrandingThemePreset[] = (
  Object.keys(PRESET_META) as BrandingThemePreset["id"][]
).map((id) => {
  const theme: TenantThemeTokens = { ...THEME_PRESETS[id], preset: id };
  const meta = PRESET_META[id];
  return {
    id,
    ...meta,
    primaryColor: theme.color?.primary ?? "#0F766E",
    borderRadius: theme.radius ?? "8px",
    theme,
  };
});

/** 匹配当前表单视觉字段是否对应某套内置预设。 */
export function matchBrandingThemePresetId(state: {
  primaryColor: string;
  borderRadius: string;
  darkMode: TenantBrandingDarkMode;
  theme?: TenantThemeTokens | null;
}): BrandingThemePreset["id"] | null {
  const preset = state.theme?.preset;
  if (preset && preset !== "custom" && preset in PRESET_META) return preset;
  const color = state.primaryColor.trim().toLowerCase();
  const radius = state.borderRadius.trim().toLowerCase();
  const matched = BRANDING_THEME_PRESETS.find(
    (item) =>
      item.primaryColor.toLowerCase() === color &&
      item.borderRadius.toLowerCase() === radius &&
      item.darkMode === state.darkMode,
  );
  return matched?.id ?? null;
}

/** 判断主题令牌是否含任何有效覆盖（v1 + v2），用于决定保存 theme 还是置 null。 */
export function hasThemeTokens(theme: TenantThemeTokens | null | undefined): boolean {
  if (!theme) return false;
  const hasColor = (color?: TenantThemeColorTokens | null) =>
    Object.values(color ?? {}).some((value) => typeof value === "string" && value.trim());
  const hasLayout = Object.values(theme.layout ?? {}).some((value) => typeof value === "string" && value.trim());
  const hasCssVars = Object.keys(theme.cssVars ?? {}).length > 0;
  return Boolean(
    theme.preset || theme.radius || theme.font || theme.density || theme.shadow ||
    theme.fontFamily || theme.fontFamilyMono ||
    hasColor(theme.color) || hasColor(theme.colorDark) || hasLayout || hasCssVars,
  );
}

export const LOADING_PRESET_OPTIONS: ReadonlyArray<{
  value: TenantLoadingPreset;
  label: string;
  hint: string;
}> = [
  { value: "bar", label: "品牌滑轨", hint: "默认保底 · 托管页通用" },
  { value: "skeleton", label: "同构骨架屏", hint: "与登录卡等高 · 零跳动" },
  { value: "ring", label: "弹窗微环", hint: "内容站 Modal 轻量加载" },
];

export const RECOMMENDED_LOADING_MESSAGES: readonly string[] = [
  "正在确认登录状态…",
  "正在安全跳转至登录页…",
  "正在核验身份信息…",
];

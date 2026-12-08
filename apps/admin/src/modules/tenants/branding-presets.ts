import type { TenantBrandingDarkMode, TenantLoadingPreset } from "@idp/contracts";

/** 租户白标一键视觉主题预设（仅作用于视觉变量，不覆盖品牌名称、Logo 与文案）。 */
export interface BrandingThemePreset {
  id: "minimal-saas" | "dark-terminal" | "soft-glass" | "enterprise-slate";
  name: string;
  description: string;
  primaryColor: string;
  borderRadius: string;
  darkMode: TenantBrandingDarkMode;
  swatches: readonly [string, string, string];
  customCss: string;
}

/**
 * 4 套内置一键视觉主题预设。
 * customCss 严格遵守服务端 sanitizeCustomCss 白名单（零 @import / url() / expression() / HTML 标签）。
 */
export const BRANDING_THEME_PRESETS: readonly BrandingThemePreset[] = [
  {
    id: "minimal-saas",
    name: "极简浅色 SaaS",
    description: "清爽留白与克制微影，适合通用 SaaS 与效率工具",
    primaryColor: "#1D4ED8",
    borderRadius: "8px",
    darkMode: "auto",
    swatches: ["#1D4ED8", "#F8FAFC", "#FFFFFF"],
    customCss: [
      ":root:not(.dark), :root:not(.dark) .band-auth:not(.dark) {",
      "  --surface-canvas: #F8FAFC;",
      "  --surface-panel: #FFFFFF;",
      "  --border-hairline: #E2E8F0;",
      "  --idp-bg: #F8FAFC;",
      "  --idp-card-bg: #FFFFFF;",
      "  --idp-border: #E2E8F0;",
      "}",
      "",
      ":root:not(.dark) [data-idp-signin], :root:not(.dark) [data-idp-signup], :root:not(.dark) [data-band-auth-forgot-password], :root:not(.dark) [data-band-auth-reset-password], :root:not(.dark) .idp-login-card {",
      "  --border: #E2E8F0;",
      "  border: 1px solid #E2E8F0;",
      "  box-shadow: 0 12px 32px rgba(15, 23, 42, 0.06);",
      "}",
      "",
      ".dark [data-idp-signin], .dark [data-idp-signup], .dark [data-band-auth-forgot-password], .dark [data-band-auth-reset-password], .dark .idp-login-card {",
      "  --border: #1E293B;",
      "  border: 1px solid #1E293B;",
      "  box-shadow: 0 16px 36px rgba(2, 6, 23, 0.52);",
      "}",
    ].join("\n"),
  },
  {
    id: "dark-terminal",
    name: "暗黑金融/极客",
    description: "高对比锐利细框终端风，适合量化、安全与开发者平台",
    primaryColor: "#B45309",
    borderRadius: "2px",
    darkMode: "dark",
    swatches: ["#B45309", "#090D16", "#111827"],
    customCss: [
      ":root, .dark, .band-auth, .dark .band-auth {",
      "  --surface-canvas: #090D16;",
      "  --surface-panel: #111827;",
      "  --surface-header: #182234;",
      "  --border-hairline: #273449;",
      "  --border-input: #475569;",
      "  --idp-bg: #090D16;",
      "  --idp-card-bg: #111827;",
      "  --idp-border: #273449;",
      "  --idp-input-border: #475569;",
      "}",
      "",
      "[data-idp-signin], [data-idp-signup], [data-band-auth-forgot-password], [data-band-auth-reset-password], .idp-login-card {",
      "  --card: #111827;",
      "  --border: #334155;",
      "  background-color: #111827;",
      "  border: 1px solid #334155;",
      "  box-shadow: 0 0 0 1px rgba(180, 83, 9, 0.25), 0 16px 40px rgba(0, 0, 0, 0.45);",
      "  letter-spacing: 0.01em;",
      "}",
    ].join("\n"),
  },
  {
    id: "soft-glass",
    name: "柔和圆角卡片",
    description: "柔光卡片背景与亲和圆角，适合社区与消费级应用",
    primaryColor: "#4F46E5",
    borderRadius: "12px",
    darkMode: "auto",
    swatches: ["#4F46E5", "#EEF2FF", "#FFFFFF"],
    customCss: [
      ":root:not(.dark), :root:not(.dark) .band-auth:not(.dark) {",
      "  --surface-canvas: #F4F5FB;",
      "  --surface-panel: #FFFFFF;",
      "  --border-hairline: #E0E7FF;",
      "  --idp-bg: #F4F5FB;",
      "  --idp-card-bg: #FFFFFF;",
      "  --idp-border: #E0E7FF;",
      "}",
      "",
      ":root:not(.dark) [data-idp-signin], :root:not(.dark) [data-idp-signup], :root:not(.dark) [data-band-auth-forgot-password], :root:not(.dark) [data-band-auth-reset-password], :root:not(.dark) .idp-login-card {",
      "  --border: rgba(79, 70, 229, 0.16);",
      "  background-image: linear-gradient(180deg, rgba(255, 255, 255, 0.96), rgba(238, 242, 255, 0.72));",
      "  border: 1px solid rgba(79, 70, 229, 0.16);",
      "  box-shadow: 0 18px 44px rgba(79, 70, 229, 0.10);",
      "}",
      "",
      ".dark [data-idp-signin], .dark [data-idp-signup], .dark [data-band-auth-forgot-password], .dark [data-band-auth-reset-password], .dark .idp-login-card {",
      "  --border: rgba(129, 140, 248, 0.24);",
      "  background-image: linear-gradient(180deg, rgba(15, 23, 42, 0.94), rgba(30, 27, 75, 0.42));",
      "  border: 1px solid rgba(129, 140, 248, 0.24);",
      "  box-shadow: 0 18px 44px rgba(2, 6, 23, 0.56);",
      "}",
    ].join("\n"),
  },
  {
    id: "enterprise-slate",
    name: "沉稳企业炭蓝",
    description: "经典商务炭蓝与精密边框，适合政企与组织内部门户",
    primaryColor: "#1E293B",
    borderRadius: "6px",
    darkMode: "auto",
    swatches: ["#1E293B", "#F1F5F9", "#CBD5E1"],
    customCss: [
      ":root:not(.dark), :root:not(.dark) .band-auth:not(.dark) {",
      "  --surface-canvas: #F1F5F9;",
      "  --surface-panel: #FFFFFF;",
      "  --border-hairline: #CBD5E1;",
      "  --idp-bg: #F1F5F9;",
      "  --idp-card-bg: #FFFFFF;",
      "  --idp-border: #CBD5E1;",
      "}",
      "",
      ":root:not(.dark) [data-idp-signin], :root:not(.dark) [data-idp-signup], :root:not(.dark) [data-band-auth-forgot-password], :root:not(.dark) [data-band-auth-reset-password], :root:not(.dark) .idp-login-card {",
      "  --border: #CBD5E1;",
      "  border: 1px solid #CBD5E1;",
      "  box-shadow: 0 4px 16px rgba(15, 23, 42, 0.05);",
      "}",
      "",
      ".dark [data-idp-signin], .dark [data-idp-signup], .dark [data-band-auth-forgot-password], .dark [data-band-auth-reset-password], .dark .idp-login-card {",
      "  --border: #334155;",
      "  border: 1px solid #334155;",
      "  box-shadow: 0 8px 24px rgba(2, 6, 23, 0.48);",
      "}",
    ].join("\n"),
  },
];

/** 匹配当前表单视觉字段是否对应某套内置预设。 */
export function matchBrandingThemePresetId(state: {
  primaryColor: string;
  borderRadius: string;
  darkMode: TenantBrandingDarkMode;
  customCss: string;
}): BrandingThemePreset["id"] | null {
  const color = state.primaryColor.trim().toLowerCase();
  const radius = state.borderRadius.trim().toLowerCase();
  const css = state.customCss.trim();
  const matched = BRANDING_THEME_PRESETS.find(
    (preset) =>
      preset.primaryColor.toLowerCase() === color &&
      preset.borderRadius.toLowerCase() === radius &&
      preset.darkMode === state.darkMode &&
      preset.customCss.trim() === css,
  );
  return matched?.id ?? null;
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

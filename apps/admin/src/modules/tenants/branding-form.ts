import { DEFAULT_TENANT_LOADING_CONFIG, normalizeTenantLoadingConfig, sanitizeTenantLoadingMessage,
  type TenantBrandingDarkMode, type TenantLoadingConfig, type TenantBrandingPatch } from "@idp/contracts";
import type { TenantThemeTokens } from "@band-auth/js/theme";
import { hasThemeTokens } from "./branding-presets";
import type { BrandingPreviewFormInput } from "./branding-preview-card";

export interface BrandingFormState extends BrandingPreviewFormInput {
  signUpTitle: string; signUpSubtitle: string;
  forgotPasswordTitle: string; forgotPasswordSubtitle: string;
  resetPasswordTitle: string; resetPasswordSubtitle: string;
  verifyEmailTitle: string; verifyEmailSubtitle: string;
  faviconUrl: string;
  darkMode: TenantBrandingDarkMode;
  theme: TenantThemeTokens;
}

export const EMPTY_FORM: BrandingFormState = {
  brandName: "", logoUrl: "", darkLogoUrl: "", faviconUrl: "", primaryColor: "",
  borderRadius: "", darkMode: "auto", loginTitle: "", loginSubtitle: "", footerText: "",
  signUpTitle: "", signUpSubtitle: "",
  forgotPasswordTitle: "", forgotPasswordSubtitle: "", resetPasswordTitle: "", resetPasswordSubtitle: "",
  verifyEmailTitle: "", verifyEmailSubtitle: "",
  termsUrl: "", privacyUrl: "", hidePlatformBrand: false, theme: {},
  loadingPreset: DEFAULT_TENANT_LOADING_CONFIG.preset, loadingMessage: "",
  loadingShowTopProgress: DEFAULT_TENANT_LOADING_CONFIG.showTopProgress,
};

type TextFieldKey = Exclude<
  keyof BrandingFormState,
  "logoType" | "primaryColor" | "darkMode" | "hidePlatformBrand" | "theme" | "loadingPreset" | "loadingMessage" | "loadingShowTopProgress"
>;

export const EXTRA_TEXT_FIELDS: Array<{ key: TextFieldKey; label: string; placeholder: string }> = [
  { key: "brandName", label: "品牌名称", placeholder: "例如：星辰开发者中心" },
  { key: "borderRadius", label: "卡片/按钮圆角", placeholder: "8px 或 0.75rem" },
  { key: "logoUrl", label: "浅色 Logo URL", placeholder: "https://cdn.example.com/logo.svg" },
  { key: "darkLogoUrl", label: "深色 Logo URL（可选）", placeholder: "https://cdn.example.com/logo-dark.svg" },
  { key: "faviconUrl", label: "Favicon 图标 URL", placeholder: "https://cdn.example.com/favicon.ico" },
  { key: "loginTitle", label: "登录卡主标题", placeholder: "欢迎登录" },
  { key: "loginSubtitle", label: "登录卡副标题", placeholder: "使用您的账号继续访问" },
  ...([
    ["signUpTitle", "注册页主标题"], ["signUpSubtitle", "注册页副标题"],
    ["forgotPasswordTitle", "找回密码主标题"], ["forgotPasswordSubtitle", "找回密码副标题"],
    ["resetPasswordTitle", "重置密码主标题"], ["resetPasswordSubtitle", "重置密码副标题"],
    ["verifyEmailTitle", "邮箱验证主标题"], ["verifyEmailSubtitle", "邮箱验证副标题"],
  ] as const).map(([key, label]) => ({ key, label, placeholder: "留空使用多语言默认文案" })),
  { key: "footerText", label: "页脚辅助文案", placeholder: "© 2026 示例团队" },
  { key: "termsUrl", label: "服务条款 URL", placeholder: "https://example.com/terms" },
  { key: "privacyUrl", label: "隐私政策 URL", placeholder: "https://example.com/privacy" },
];

export const SELECT_CLS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export function patchToForm(
  patch: TenantBrandingPatch | null | undefined,
  inheritedLoading?: TenantLoadingConfig | Partial<TenantLoadingConfig> | null,
): BrandingFormState {
  const lc = normalizeTenantLoadingConfig(patch?.loading ?? inheritedLoading);
  const base = { ...EMPTY_FORM, loadingPreset: lc.preset, loadingMessage: lc.message ?? "", loadingShowTopProgress: lc.showTopProgress };
  if (!patch) return base;
  return {
    ...base,
    logoType: patch.logoType,
    brandName: patch.brandName ?? "", logoUrl: patch.logoUrl ?? "", darkLogoUrl: patch.darkLogoUrl ?? "",
    faviconUrl: patch.faviconUrl ?? "", primaryColor: patch.primaryColor ?? "", borderRadius: patch.borderRadius ?? "",
    darkMode: patch.darkMode ?? "auto", loginTitle: patch.copy?.loginTitle ?? "",
    loginSubtitle: patch.copy?.loginSubtitle ?? "", footerText: patch.copy?.footerText ?? "",
    signUpTitle: patch.copy?.signUpTitle ?? "", signUpSubtitle: patch.copy?.signUpSubtitle ?? "",
    forgotPasswordTitle: patch.copy?.forgotPasswordTitle ?? "", forgotPasswordSubtitle: patch.copy?.forgotPasswordSubtitle ?? "",
    resetPasswordTitle: patch.copy?.resetPasswordTitle ?? "", resetPasswordSubtitle: patch.copy?.resetPasswordSubtitle ?? "",
    verifyEmailTitle: patch.copy?.verifyEmailTitle ?? "", verifyEmailSubtitle: patch.copy?.verifyEmailSubtitle ?? "",
    termsUrl: patch.legalLinks?.termsUrl ?? "", privacyUrl: patch.legalLinks?.privacyUrl ?? "",
    hidePlatformBrand: Boolean(patch.hidePlatformBrand),
    theme: patch.theme ?? {},
  };
}

const nullableTrim = (v: string) => v.trim() || null;
const undefinedTrim = (v: string) => v.trim() || undefined;

export function formToPatch(form: BrandingFormState, original: TenantBrandingPatch | null, inherited: TenantBrandingPatch | null): TenantBrandingPatch {
  const hasTheme = hasThemeTokens(form.theme);
  const before = patchToForm(original, inherited?.loading);
  const next: TenantBrandingPatch = {
    ...original,
    logoType: form.logoType,
    brandName: nullableTrim(form.brandName), logoUrl: nullableTrim(form.logoUrl),
    darkLogoUrl: nullableTrim(form.darkLogoUrl), faviconUrl: nullableTrim(form.faviconUrl),
    primaryColor: nullableTrim(form.primaryColor), borderRadius: nullableTrim(form.borderRadius),
    darkMode: form.darkMode, hidePlatformBrand: form.hidePlatformBrand,
    copy: {
      ...original?.copy,
      loginTitle: undefinedTrim(form.loginTitle),
      loginSubtitle: undefinedTrim(form.loginSubtitle),
      signUpTitle: undefinedTrim(form.signUpTitle), signUpSubtitle: undefinedTrim(form.signUpSubtitle),
      forgotPasswordTitle: undefinedTrim(form.forgotPasswordTitle), forgotPasswordSubtitle: undefinedTrim(form.forgotPasswordSubtitle),
      resetPasswordTitle: undefinedTrim(form.resetPasswordTitle), resetPasswordSubtitle: undefinedTrim(form.resetPasswordSubtitle),
      verifyEmailTitle: undefinedTrim(form.verifyEmailTitle), verifyEmailSubtitle: undefinedTrim(form.verifyEmailSubtitle),
      footerText: undefinedTrim(form.footerText),
    },
    legalLinks: { termsUrl: nullableTrim(form.termsUrl), privacyUrl: nullableTrim(form.privacyUrl) },
    loading: { preset: form.loadingPreset, message: sanitizeTenantLoadingMessage(form.loadingMessage), showTopProgress: form.loadingShowTopProgress },
    theme: hasTheme ? { schemaVersion: 1, ...form.theme } : null,
  };
  // A theme edit must not materialize inherited values as site overrides.
  const result = { ...original };
  for (const key of Object.keys(next) as (keyof TenantBrandingPatch)[]) {
    const dirty = key === "copy"
      ? Object.keys(next.copy ?? {}).some(k => k in form && form[k as keyof BrandingFormState] !== before[k as keyof BrandingFormState])
      : key === "legalLinks" ? form.termsUrl !== before.termsUrl || form.privacyUrl !== before.privacyUrl
      : key === "loading" ? form.loadingPreset !== before.loadingPreset || form.loadingMessage !== before.loadingMessage || form.loadingShowTopProgress !== before.loadingShowTopProgress
      : key in form && JSON.stringify(form[key as keyof BrandingFormState]) !== JSON.stringify(before[key as keyof BrandingFormState]);
    if (dirty) Object.assign(result, { [key]: next[key] });
  }
  return result;
}

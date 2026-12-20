import { resolveLoginPresentation } from "@band-auth/js";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import {
  TENANT_FALLBACK_PRIMARY_DARK,
  TENANT_FALLBACK_PRIMARY_LIGHT,
  sanitizeTenantLoadingMessage,
  type TenantBrandingDarkMode,
  type TenantBrandingPatch,
  type TenantLoadingConfig,
  type TenantLoadingPreset,
} from "@idp/contracts";
import { Button, Switch } from "@idp/ui";
import { BrandingPreviewStage } from "./branding-preview-stage";

export type BrandingPreviewMode = "form" | "modal" | "loading" | "timeout" | "error";

export interface BrandingPreviewFormInput {
  logoType?: TenantBrandingPatch["logoType"];
  brandName: string;
  logoUrl: string;
  darkLogoUrl: string;
  primaryColor: string;
  borderRadius: string;
  loginTitle: string;
  loginSubtitle: string;
  footerText: string;
  termsUrl: string;
  privacyUrl: string;
  hidePlatformBrand: boolean;
  loadingPreset: TenantLoadingPreset;
  loadingMessage: string;
  loadingShowTopProgress: boolean;
}

export interface BrandingPreviewConfig {
  destination?: string | null;
  brandLine?: string | null;
  brandName: string;
  logoUrl: string;
  primaryColor: string;
  borderRadius: string;
  loginTitle: string;
  loginSubtitle: string;
  footerText: string;
  termsUrl: string;
  privacyUrl: string;
  hidePlatformBrand: boolean;
  loading: TenantLoadingConfig;
}

export function resolveSafePreviewRadius(radius: string): string {
  const trimmed = radius.trim();
  return /^(0|[0-9]+(\.[0-9]+)?(px|rem|em|%))$/.test(trimmed) ? trimmed : "8px";
}

export function buildBrandingPreviewConfig(
  form: BrandingPreviewFormInput,
  base: TenantBrandingPatch | null,
  effectiveDarkPreview: boolean,
  siteName?: string, logoError = false, original?: TenantBrandingPatch | null,
): BrandingPreviewConfig {
  const pick = (cur: string, inherited?: string | null) => cur.trim() || inherited?.trim() || "";
  const logo = effectiveDarkPreview
    ? pick(form.darkLogoUrl, base?.darkLogoUrl) || pick(form.logoUrl, base?.logoUrl)
    : pick(form.logoUrl, base?.logoUrl);
  const fallbackPrimary = effectiveDarkPreview
    ? TENANT_FALLBACK_PRIMARY_DARK
    : TENANT_FALLBACK_PRIMARY_LIGHT;
  const brandName = pick(form.brandName, base?.brandName) || siteName || "应用登录";
  const localized = { ...base?.localizedCopy?.["zh-CN"], ...original?.localizedCopy?.["zh-CN"] };
  const view = resolveLoginPresentation({
    ...base, ...original,
    locale: "zh-CN", brand: brandName, target: siteName,
    relation: !siteName ? "none" : siteName === brandName ? "same" : "cross",
    logoVisible: Boolean(logo && !logoError), logoType: form.logoType ?? base?.logoType,
    loginTitle: localized.loginTitle ?? pick(form.loginTitle, base?.copy?.loginTitle),
    loginSubtitle: localized.loginSubtitle ?? pick(form.loginSubtitle, base?.copy?.loginSubtitle),
  });
  return {
    brandName, destination: view.destination, brandLine: view.brandLine,
    logoUrl: logo,
    primaryColor: pick(form.primaryColor, base?.primaryColor) || fallbackPrimary,
    borderRadius: resolveSafePreviewRadius(pick(form.borderRadius, base?.borderRadius) || "8px"),
    loginTitle: view.title, loginSubtitle: view.subtitle ?? "",
    footerText: pick(form.footerText, base?.copy?.footerText),
    termsUrl: pick(form.termsUrl, base?.legalLinks?.termsUrl),
    privacyUrl: pick(form.privacyUrl, base?.legalLinks?.privacyUrl),
    hidePlatformBrand: form.hidePlatformBrand || Boolean(base?.hidePlatformBrand),
    loading: {
      preset: form.loadingPreset,
      message: sanitizeTenantLoadingMessage(form.loadingMessage),
      showTopProgress: form.loadingShowTopProgress,
    },
  };
}

export interface BrandingPreviewCardProps {
  config: BrandingPreviewConfig;
  /** 共享主题解析器输出的 CSS 变量（含预设展开、自适应前景色、字体/密度/阴影） */
  themeVars?: Record<string, string>;
  effectiveDarkPreview: boolean;
  darkModeSetting: TenantBrandingDarkMode;
  previewDark: boolean;
  onPreviewDarkChange: (dark: boolean) => void;
  logoLoadError: boolean;
  onLogoLoadError: () => void;
}

const PREVIEW_MODE_OPTIONS: ReadonlyArray<{ id: BrandingPreviewMode; label: string }> = [
  { id: "form", label: "登录表单" },
  { id: "modal", label: "弹窗" },
  { id: "loading", label: "等待加载态" },
  { id: "timeout", label: ">5秒兜底" },
  { id: "error", label: "错误态" },
];

/**
 * 管理台品牌编辑器右侧实时预览卡：
 * 支持切换登录表单 / 弹窗 / 等待加载 / 慢网兜底 / 错误态，并可切换桌面与 390px 移动端视口。
 */
export function BrandingPreviewCard({
  config,
  themeVars,
  effectiveDarkPreview,
  darkModeSetting,
  previewDark,
  onPreviewDarkChange,
  logoLoadError,
  onLogoLoadError,
}: BrandingPreviewCardProps) {
  const [previewMode, setPreviewMode] = useState<BrandingPreviewMode>("form");
  const [previewMobile, setPreviewMobile] = useState(false);
  const loadingMessage = config.loading.message?.trim() || "正在确认登录状态…";
  const messageCharCount = Array.from(config.loading.message ?? "").length;
  const vars = themeVars ?? {};
  const primaryColor = vars["--primary"] ?? config.primaryColor;
  const primaryTextColor = vars["--primary-foreground"] ?? (effectiveDarkPreview ? "#0F172A" : "#FFFFFF");
  const borderRadius = vars["--radius"] ?? config.borderRadius;
  const surfaceBg = vars["--background"] ?? (effectiveDarkPreview ? "#09090b" : "#fafafa");
  const cardBg = vars["--card"] ?? (effectiveDarkPreview ? "#18181b" : "#ffffff");
  const borderColor = vars["--border"] ?? (effectiveDarkPreview ? "#27272a" : "#e4e4e7");
  const foreground = vars["--foreground"] ?? (effectiveDarkPreview ? "#f4f4f5" : "#18181b");
  const mutedForeground = vars["--muted-foreground"] ?? (effectiveDarkPreview ? "#a1a1aa" : "#71717a");
  const surfaceStyle: React.CSSProperties = {
    backgroundColor: surfaceBg,
    color: foreground,
    borderColor,
    fontFamily: vars["--font-sans"],
  };
  const cardStyle: React.CSSProperties = {
    backgroundColor: cardBg,
    color: foreground,
    borderColor,
    borderRadius,
  };
  const subtleStyle: React.CSSProperties = {
    backgroundColor: surfaceBg,
    color: mutedForeground,
    borderColor,
    borderRadius,
  };

  const isMobileModal = previewMode === "modal" && previewMobile;
  const stagePaddingCls = isMobileModal ? "p-0" : previewMobile ? "p-3" : "p-6";

  return (
    <div className="space-y-3 lg:col-span-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5" />
          实时预览
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="预览视口切换"
            className="flex items-center gap-1 rounded-md border border-border bg-[var(--surface-header)] p-0.5"
          >
            <Button
              type="button"
              size="sm"
              variant={!previewMobile ? "default" : "ghost"}
              className="h-6 px-2 text-[11px]"
              aria-pressed={!previewMobile}
              onClick={() => setPreviewMobile(false)}
            >
              桌面
            </Button>
            <Button
              type="button"
              size="sm"
              variant={previewMobile ? "default" : "ghost"}
              className="h-6 px-2 text-[11px]"
              aria-pressed={previewMobile}
              onClick={() => setPreviewMobile(true)}
            >
              390px 移动端
            </Button>
          </div>
          {darkModeSetting === "auto" && (
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span>预览深色</span>
              <Switch
                checked={previewDark}
                onCheckedChange={onPreviewDarkChange}
                aria-label="切换实时预览深浅色"
              />
            </div>
          )}
        </div>
      </div>

      <div
        role="tablist"
        aria-label="预览状态切换"
        className="grid grid-cols-5 gap-1 rounded-md border border-border bg-[var(--surface-header)] p-1"
      >
        {PREVIEW_MODE_OPTIONS.map((opt) => (
          <Button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={previewMode === opt.id}
            size="sm"
            variant={previewMode === opt.id ? "default" : "ghost"}
            className="h-7 px-2 text-xs"
            onClick={() => setPreviewMode(opt.id)}
          >
            {opt.label}
          </Button>
        ))}
      </div>

      <div
        className={`relative flex min-h-[410px] flex-col items-center justify-center overflow-hidden rounded-lg border transition-colors ${previewMobile ? "mx-auto w-[390px] max-w-full" : "w-full"} ${stagePaddingCls}`}
        style={surfaceStyle}
      >
        {previewMobile && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-lg border-x border-dashed border-current/15"
          />
        )}
        {previewMode !== "form" && config.loading.showTopProgress && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] overflow-hidden"
            style={{ backgroundColor: `${primaryColor}24` }}
          >
            <div
              className="h-full w-2/5 rounded-r-full"
              style={{ backgroundColor: primaryColor }}
            />
          </div>
        )}

        <BrandingPreviewStage
          mode={previewMode}
          config={config}
          effectiveDarkPreview={effectiveDarkPreview}
          logoLoadError={logoLoadError}
          onLogoLoadError={onLogoLoadError}
          isMobileModal={isMobileModal}
          loadingMessage={loadingMessage}
          messageCharCount={messageCharCount}
          primaryColor={primaryColor}
          primaryTextColor={primaryTextColor}
          borderRadius={borderRadius}
          cardStyle={cardStyle}
          subtleStyle={subtleStyle}
        />
      </div>
    </div>
  );
}

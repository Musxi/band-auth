import { useState } from "react";
import { AlertTriangle, RotateCw, Sparkles, X } from "lucide-react";
import {
  LOADING_GUARDRAILS,
  TENANT_FALLBACK_PRIMARY_DARK,
  TENANT_FALLBACK_PRIMARY_LIGHT,
  extractBrandInitial,
  sanitizeTenantLoadingMessage,
  type TenantBrandingDarkMode,
  type TenantBrandingPatch,
  type TenantLoadingConfig,
  type TenantLoadingPreset,
} from "@idp/contracts";
import { Button, Switch } from "@idp/ui";

export type BrandingPreviewMode = "form" | "loading" | "timeout";

export interface BrandingPreviewFormInput {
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
): BrandingPreviewConfig {
  const pick = (cur: string, inherited?: string | null) => cur.trim() || inherited?.trim() || "";
  const logo = effectiveDarkPreview
    ? pick(form.darkLogoUrl, base?.darkLogoUrl) || pick(form.logoUrl, base?.logoUrl)
    : pick(form.logoUrl, base?.logoUrl);
  const fallbackPrimary = effectiveDarkPreview
    ? TENANT_FALLBACK_PRIMARY_DARK
    : TENANT_FALLBACK_PRIMARY_LIGHT;
  return {
    brandName: pick(form.brandName, base?.brandName) || "应用登录",
    logoUrl: logo,
    primaryColor: pick(form.primaryColor, base?.primaryColor) || fallbackPrimary,
    borderRadius: resolveSafePreviewRadius(pick(form.borderRadius, base?.borderRadius) || "8px"),
    loginTitle: pick(form.loginTitle, base?.copy?.loginTitle) || "欢迎登录",
    loginSubtitle:
      pick(form.loginSubtitle, base?.copy?.loginSubtitle) || "使用您的账号安全访问当前应用",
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
  { id: "loading", label: "等待加载态" },
  { id: "timeout", label: ">5秒慢网兜底" },
];

const PRESET_LABELS: Record<TenantLoadingConfig["preset"], string> = {
  bar: "品牌滑轨 (bar)",
  skeleton: "同构骨架屏 (skeleton)",
  ring: "弹窗微环 (ring)",
};

function BrandBadgeMark({
  config,
  effectiveDarkPreview,
  logoLoadError,
  onLogoLoadError,
  sizeClass = "h-9 w-9",
  primaryColor,
  primaryForeground,
  borderRadius,
}: {
  config: BrandingPreviewConfig;
  effectiveDarkPreview: boolean;
  logoLoadError: boolean;
  onLogoLoadError: () => void;
  sizeClass?: string;
  primaryColor?: string;
  primaryForeground?: string;
  borderRadius?: string;
}) {
  if (config.logoUrl && !logoLoadError) {
    return (
      <img
        src={config.logoUrl}
        alt={config.brandName}
        className={`${sizeClass} max-w-[160px] object-contain`}
        onError={onLogoLoadError}
      />
    );
  }
  const initial = extractBrandInitial(config.brandName, "A");
  const fgColor = primaryForeground ?? (effectiveDarkPreview ? "#0F172A" : "#FFFFFF");
  const bgColor =
    primaryColor ||
    config.primaryColor ||
    (effectiveDarkPreview ? TENANT_FALLBACK_PRIMARY_DARK : TENANT_FALLBACK_PRIMARY_LIGHT);
  return (
    <div
      className={`flex ${sizeClass} items-center justify-center text-sm font-semibold`}
      style={{
        backgroundColor: bgColor,
        color: fgColor,
        borderRadius: borderRadius ?? config.borderRadius,
      }}
    >
      {initial}
    </div>
  );
}

/**
 * 管理台品牌编辑器右侧实时预览卡：
 * 支持一键切换「登录表单 | 等待加载态 | >5秒慢网兜底」三种预览状态。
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
  const loadingMessage = config.loading.message?.trim() || "正在确认登录状态…";
  const messageCharCount = Array.from(config.loading.message ?? "").length;
  const vars = themeVars ?? {};
  const primaryColor = vars["--primary"] ?? config.primaryColor;
  const primaryTextColor = vars["--primary-foreground"] ?? (effectiveDarkPreview ? "#0F172A" : "#FFFFFF");
  const borderRadius = vars["--radius"] ?? config.borderRadius;
  const surfaceBg = vars["--background"] ?? (effectiveDarkPreview ? "#09090b" : "#fafafa");
  const cardBg = vars["--card"] ?? (effectiveDarkPreview ? "#18181b" : "#ffffff");
  const subtleBg = vars["--background"] ?? surfaceBg;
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
    backgroundColor: subtleBg,
    color: mutedForeground,
    borderColor,
    borderRadius,
  };

  const surfaceCls = "transition-colors";
  const cardCls = "";
  const subtleBoxCls = "";
  const skeletonBlockCls = "";

  return (
    <div className="space-y-3 lg:col-span-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Sparkles className="h-3.5 w-3.5" />
          实时预览
        </span>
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

      <div
        role="tablist"
        aria-label="预览状态切换"
        className="grid grid-cols-3 gap-1 rounded-md border border-border bg-[var(--surface-header)] p-1"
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
        className={`relative flex min-h-[410px] flex-col items-center justify-center overflow-hidden rounded-lg border p-6 transition-colors ${surfaceCls}`}
        style={surfaceStyle}
      >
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

        {previewMode === "form" && (
          <div
            className={`w-full max-w-xs border p-5 shadow-sm transition-all ${cardCls}`}
            style={cardStyle}
          >
            <div className="mb-4 flex flex-col items-center text-center">
              <div className="mb-2.5">
                <BrandBadgeMark
                  config={config}
                  effectiveDarkPreview={effectiveDarkPreview}
                  logoLoadError={logoLoadError}
                  onLogoLoadError={onLogoLoadError}
                  primaryColor={primaryColor}
                  primaryForeground={primaryTextColor}
                  borderRadius={borderRadius}
                />
              </div>
              <div className="text-xs font-medium opacity-70">{config.brandName}</div>
              <h4 className="mt-1 text-base font-semibold">{config.loginTitle}</h4>
              <p className="mt-1 text-xs opacity-65">{config.loginSubtitle}</p>
            </div>
            <div className="space-y-2.5">
              <div
                className={`border px-3 py-2 text-xs ${subtleBoxCls}`}
                style={subtleStyle}
              >
                user@example.com
              </div>
              <div
                className={`flex items-center justify-between border px-3 py-2 text-xs ${subtleBoxCls}`}
                style={subtleStyle}
              >
                <span>••••••••</span>
                <span className="text-[11px] opacity-60">显示</span>
              </div>
              <div
                className="flex h-9 w-full items-center justify-center text-xs font-medium shadow-xs"
                style={{
                  backgroundColor: primaryColor,
                  color: primaryTextColor,
                  borderRadius,
                }}
              >
                登录
              </div>
            </div>
            {(config.termsUrl || config.privacyUrl) && (
              <div className="mt-3 flex justify-center gap-3 text-xs underline-offset-2 opacity-70">
                {config.termsUrl && <span className="underline">服务条款</span>}
                {config.privacyUrl && <span className="underline">隐私政策</span>}
              </div>
            )}
            {(config.footerText || !config.hidePlatformBrand) && (
              <div className="mt-4 border-t border-current/10 pt-2.5 text-center text-xs opacity-60">
                {config.footerText && <div>{config.footerText}</div>}
                {!config.hidePlatformBrand && <div className="mt-0.5">由统一身份服务提供支持</div>}
              </div>
            )}
          </div>
        )}

        {previewMode === "loading" && (
          <div className="w-full max-w-xs space-y-3">
            {config.loading.preset === "bar" && (
              <div className="flex flex-col items-center py-8 text-center">
                <BrandBadgeMark
                  config={config}
                  effectiveDarkPreview={effectiveDarkPreview}
                  logoLoadError={logoLoadError}
                  onLogoLoadError={onLogoLoadError}
                  sizeClass="h-10 w-10"
                />
                <div className="mt-4 h-1 w-40 overflow-hidden rounded-full bg-current/10">
                  <div
                    className="h-full w-1/2 rounded-full"
                    style={{ backgroundColor: primaryColor }}
                  />
                </div>
                <p className="mt-3 text-xs font-medium opacity-80">{loadingMessage}</p>
              </div>
            )}

            {config.loading.preset === "skeleton" && (
              <div
                className={`w-full border p-5 shadow-sm ${cardCls}`}
                style={cardStyle}
              >
                <div className="mb-4 flex flex-col items-center gap-2">
                  <div
                    className={`h-9 w-9 ${skeletonBlockCls}`}
                    style={{ ...subtleStyle, borderRadius }}
                  />
                  <div className={`h-3.5 w-24 rounded ${skeletonBlockCls}`} />
                  <div className={`h-3 w-36 rounded ${skeletonBlockCls}`} />
                </div>
                <div className="space-y-2.5">
                  <div
                    className={`h-9 w-full ${skeletonBlockCls}`}
                    style={{ ...subtleStyle, borderRadius }}
                  />
                  <div
                    className={`h-9 w-full ${skeletonBlockCls}`}
                    style={{ ...subtleStyle, borderRadius }}
                  />
                  <div
                    className="h-9 w-full opacity-25"
                    style={{
                      backgroundColor: primaryColor,
                      borderRadius,
                    }}
                  />
                </div>
                <p className="mt-3 text-center text-xs opacity-65">{loadingMessage}</p>
              </div>
            )}

            {config.loading.preset === "ring" && (
              <div
                className={`relative flex w-full flex-col items-center justify-center border px-5 py-10 text-center shadow-sm ${cardCls}`}
                style={cardStyle}
              >
                <span
                  aria-hidden="true"
                  className="absolute right-3 top-3 flex h-6 w-6 items-center justify-center rounded opacity-45"
                >
                  <X className="h-3.5 w-3.5" />
                </span>
                <div className="relative flex h-14 w-14 items-center justify-center">
                  <span
                    className="absolute inset-0 rounded-full border-2 border-current/10"
                    style={{ borderTopColor: primaryColor }}
                  />
                  <BrandBadgeMark
                    config={config}
                    effectiveDarkPreview={effectiveDarkPreview}
                    logoLoadError={logoLoadError}
                    onLogoLoadError={onLogoLoadError}
                    sizeClass="h-8 w-8"
                  />
                </div>
                <p className="mt-3 text-xs font-medium opacity-80">{loadingMessage}</p>
              </div>
            )}

            <div className="flex items-center justify-between text-xs opacity-65">
              <span>当前预设：{PRESET_LABELS[config.loading.preset]}</span>
              <span className="tabular-nums">
                文案 {messageCharCount}/{LOADING_GUARDRAILS.maxMessageLength}
              </span>
            </div>
          </div>
        )}

        {previewMode === "timeout" && (
          <div
            className={`w-full max-w-xs border p-5 text-center shadow-sm ${cardCls}`}
            style={cardStyle}
          >
            <div className="mb-3 flex flex-col items-center">
              <div className="mb-2">
                <BrandBadgeMark
                  config={config}
                  effectiveDarkPreview={effectiveDarkPreview}
                  logoLoadError={logoLoadError}
                  onLogoLoadError={onLogoLoadError}
                  primaryColor={primaryColor}
                  primaryForeground={primaryTextColor}
                  borderRadius={borderRadius}
                />
              </div>
              <span className="inline-flex items-center gap-1 text-xs font-medium opacity-75">
                <AlertTriangle className="h-3.5 w-3.5" />
                {config.brandName}
              </span>
            </div>
            <p className="text-xs leading-relaxed opacity-85">
              当前网络响应较慢，您可以重新检测或直接前往登录。
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <div
                className="flex h-9 w-full items-center justify-center gap-1.5 text-xs font-medium shadow-xs"
                style={{
                  backgroundColor: primaryColor,
                  color: primaryTextColor,
                  borderRadius,
                }}
              >
                <RotateCw className="h-3.5 w-3.5" />
                重新检测
              </div>
              <div
                className={`flex h-9 w-full items-center justify-center border text-xs font-medium ${subtleBoxCls}`}
                style={{ ...subtleStyle, borderRadius }}
              >
                直接前往登录
              </div>
            </div>
            <p className="mt-3 text-xs opacity-60">
              超过 {Math.round(LOADING_GUARDRAILS.timeoutMs / 1000)} 秒未完成自动展示恢复操作
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

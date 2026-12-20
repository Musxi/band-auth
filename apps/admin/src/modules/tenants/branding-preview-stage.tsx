import type { CSSProperties } from "react";
import { AlertTriangle, RotateCw, X } from "lucide-react";
import {
  LOADING_GUARDRAILS,
  TENANT_FALLBACK_PRIMARY_DARK,
  TENANT_FALLBACK_PRIMARY_LIGHT,
  extractBrandInitial,
  type TenantLoadingConfig,
} from "@idp/contracts";
import type { BrandingPreviewConfig, BrandingPreviewMode } from "./branding-preview-card";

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

export interface BrandingPreviewStageProps {
  mode: BrandingPreviewMode;
  config: BrandingPreviewConfig;
  effectiveDarkPreview: boolean;
  logoLoadError: boolean;
  onLogoLoadError: () => void;
  isMobileModal: boolean;
  loadingMessage: string;
  messageCharCount: number;
  primaryColor: string;
  primaryTextColor: string;
  borderRadius: string;
  cardStyle: CSSProperties;
  subtleStyle: CSSProperties;
}

export function BrandingPreviewStage({
  mode,
  config,
  effectiveDarkPreview,
  logoLoadError,
  onLogoLoadError,
  isMobileModal,
  loadingMessage,
  messageCharCount,
  primaryColor,
  primaryTextColor,
  borderRadius,
  cardStyle,
  subtleStyle,
}: BrandingPreviewStageProps) {
  return (
    <>
      {mode === "form" && (
        <div className="w-full max-w-xs border p-5 shadow-sm transition-all" style={cardStyle}>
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
            {config.brandLine && <div>{config.brandLine}</div>}
            <h4 className="mt-1 text-base font-semibold">{config.loginTitle}</h4>
            {config.loginSubtitle && <p className="mt-1 text-xs opacity-65">{config.loginSubtitle}</p>}
            {config.destination && <p className="mt-1 text-xs">{config.destination}</p>}
          </div>
          <div className="space-y-2.5">
            <div className="border px-3 py-2 text-xs" style={subtleStyle}>
              user@example.com
            </div>
            <div className="flex items-center justify-between border px-3 py-2 text-xs" style={subtleStyle}>
              <span>••••••••</span>
              <span className="text-[11px] opacity-60">显示</span>
            </div>
            <div
              className="flex h-9 w-full items-center justify-center text-xs font-medium shadow-xs"
              style={{ backgroundColor: primaryColor, color: primaryTextColor, borderRadius }}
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

      {mode === "modal" && (
        <>
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{ backgroundColor: "rgba(9, 9, 11, 0.45)" }}
          />
          <div
            className={`relative z-10 w-full border p-5 shadow-xl ${isMobileModal ? "max-w-none rounded-t-2xl border-b-0" : "max-w-xs rounded-lg"}`}
            style={cardStyle}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <BrandBadgeMark
                  config={config}
                  effectiveDarkPreview={effectiveDarkPreview}
                  logoLoadError={logoLoadError}
                  onLogoLoadError={onLogoLoadError}
                  sizeClass="h-6 w-6"
                  primaryColor={primaryColor}
                  primaryForeground={primaryTextColor}
                  borderRadius={borderRadius}
                />
                <span className="truncate text-xs font-medium opacity-75">{config.brandName}</span>
              </div>
              <span
                aria-hidden="true"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded opacity-50"
              >
                <X className="h-3.5 w-3.5" />
              </span>
            </div>
            <div className="mb-3 text-center">
              <h4 className="text-base font-semibold">{config.loginTitle}</h4>
              {config.loginSubtitle && <p className="mt-1 text-xs opacity-65">{config.loginSubtitle}</p>}
            {config.destination && <p className="mt-1 text-xs">{config.destination}</p>}
            </div>
            <div className="space-y-2.5">
              <div className="border px-3 py-2 text-xs" style={subtleStyle}>
                user@example.com
              </div>
              <div className="flex items-center justify-between border px-3 py-2 text-xs" style={subtleStyle}>
                <span>••••••••</span>
                <span className="text-[11px] opacity-60">显示</span>
              </div>
              <div
                className="flex h-9 w-full items-center justify-center text-xs font-medium shadow-xs"
                style={{ backgroundColor: primaryColor, color: primaryTextColor, borderRadius }}
              >
                登录
              </div>
            </div>
            {(config.footerText || !config.hidePlatformBrand) && (
              <div className="mt-4 border-t border-current/10 pt-2.5 text-center text-xs opacity-60">
                {config.footerText && <div>{config.footerText}</div>}
                {!config.hidePlatformBrand && <div className="mt-0.5">由统一身份服务提供支持</div>}
              </div>
            )}
          </div>
        </>
      )}

      {mode === "error" && (
        <div className="w-full max-w-xs border p-5 text-center shadow-sm" style={cardStyle}>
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
            <span className="inline-flex items-center gap-1 text-xs font-medium opacity-80">
              <AlertTriangle className="h-3.5 w-3.5" />
              {config.brandName}
            </span>
          </div>
          <p className="text-sm font-semibold">登录组件加载失败</p>
          <p className="mt-1.5 text-xs leading-relaxed opacity-75">
            请检查网络连接后重试，或前往托管登录页完成登录。
          </p>
          <div className="mt-4 flex flex-col gap-2">
            <div
              className="flex h-9 w-full items-center justify-center gap-1.5 text-xs font-medium shadow-xs"
              style={{ backgroundColor: primaryColor, color: primaryTextColor, borderRadius }}
            >
              <RotateCw className="h-3.5 w-3.5" />
              重试
            </div>
            <div
              className="flex h-9 w-full items-center justify-center border text-xs font-medium"
              style={{ ...subtleStyle, borderRadius }}
            >
              前往托管登录页
            </div>
          </div>
        </div>
      )}

      {mode === "loading" && (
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
                <div className="h-full w-1/2 rounded-full" style={{ backgroundColor: primaryColor }} />
              </div>
              <p className="mt-3 text-xs font-medium opacity-80">{loadingMessage}</p>
            </div>
          )}

          {config.loading.preset === "skeleton" && (
            <div className="w-full border p-5 shadow-sm" style={cardStyle}>
              <div className="mb-4 flex flex-col items-center gap-2">
                <div className="h-9 w-9" style={{ ...subtleStyle, borderRadius }} />
                <div className="h-3.5 w-24 rounded" />
                <div className="h-3 w-36 rounded" />
              </div>
              <div className="space-y-2.5">
                <div className="h-9 w-full" style={{ ...subtleStyle, borderRadius }} />
                <div className="h-9 w-full" style={{ ...subtleStyle, borderRadius }} />
                <div
                  className="h-9 w-full opacity-25"
                  style={{ backgroundColor: primaryColor, borderRadius }}
                />
              </div>
              <p className="mt-3 text-center text-xs opacity-65">{loadingMessage}</p>
            </div>
          )}

          {config.loading.preset === "ring" && (
            <div
              className="relative flex w-full flex-col items-center justify-center border px-5 py-10 text-center shadow-sm"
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

      {mode === "timeout" && (
        <div className="w-full max-w-xs border p-5 text-center shadow-sm" style={cardStyle}>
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
              style={{ backgroundColor: primaryColor, color: primaryTextColor, borderRadius }}
            >
              <RotateCw className="h-3.5 w-3.5" />
              重新检测
            </div>
            <div
              className="flex h-9 w-full items-center justify-center border text-xs font-medium"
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
    </>
  );
}

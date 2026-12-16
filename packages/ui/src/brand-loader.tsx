import type * as React from "react";
import { LOADING_GUARDRAILS, type TenantLoadingPreset } from "../../contracts/src/branding.ts";
import {
  AuthLoadingBarPreset,
  AuthLoadingRingPreset,
  AuthLoadingSkeletonPreset,
  AuthTimeoutRecoveryCard,
  useProgressiveLoaderState,
} from "./auth-loading-presets.tsx";
import { BandAuthMark } from "./brand-mark.tsx";
import { cn } from "./utils.ts";

export interface BrandPageLoaderProps {
  loading?: boolean;
  preset?: TenantLoadingPreset;
  logoUrl?: string | null;
  brandName?: string | null;
  hidePlatformBrand?: boolean;
  primaryColor?: string | null;
  primaryForeground?: string | null;
  label?: string;
  showTopProgress?: boolean;
  delayMs?: number;
  minDisplayMs?: number;
  timeoutMs?: number;
  timeoutMessage?: string;
  timeoutRetryLabel?: string;
  timeoutDirectLoginLabel?: string;
  onRetry?: () => void;
  onDirectLogin?: () => void;
  directLoginHref?: string;
  loadingFallback?: React.ReactNode;
  className?: string;
}

/**
 * 标准品牌级渐进加载容器：
 * - 强制执行三道时间护栏（150ms 防闪 / 300ms 防频闪 / 5000ms 慢网超时兜底）
 * - 支持 `bar` / `skeleton` / `ring` 三套预设与自定义 `loadingFallback` 插槽
 * - 缺失 `logoUrl` 且 `hidePlatformBrand=true` 时呈现炭蓝首字母几何徽章，绝不回退平台 `BandAuthMark`
 */
export function BrandPageLoader({
  loading = true,
  preset = "bar",
  logoUrl,
  brandName,
  hidePlatformBrand = true,
  primaryColor,
  primaryForeground,
  label = "正在确认登录状态…",
  showTopProgress = true,
  delayMs = LOADING_GUARDRAILS.delayMs,
  minDisplayMs = LOADING_GUARDRAILS.minDisplayMs,
  timeoutMs = LOADING_GUARDRAILS.timeoutMs,
  timeoutMessage,
  timeoutRetryLabel,
  timeoutDirectLoginLabel,
  onRetry,
  onDirectLogin,
  directLoginHref,
  loadingFallback,
  className,
}: BrandPageLoaderProps) {
  const phase = useProgressiveLoaderState({
    loading,
    delayMs,
    minDisplayMs,
    timeoutMs,
  });

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="brand-page-loader"
      data-phase={phase}
      className={cn(
        "relative flex w-full items-center justify-center overflow-hidden bg-background p-4",
        preset === "ring" ? "min-h-[220px]" : "min-h-svh",
        className,
      )}
    >
      <span className="sr-only">{label}</span>

      {phase === "active" &&
        (loadingFallback ? (
          <>{loadingFallback}</>
        ) : preset === "skeleton" ? (
          <AuthLoadingSkeletonPreset
            logoUrl={logoUrl}
            brandName={brandName}
            hidePlatformBrand={hidePlatformBrand}
            primaryColor={primaryColor}
            primaryForeground={primaryForeground}
            platformFallback={<BandAuthMark size={32} />}
            message={label}
            showTopProgress={showTopProgress}
          />
        ) : preset === "ring" ? (
          <AuthLoadingRingPreset
            logoUrl={logoUrl}
            brandName={brandName}
            hidePlatformBrand={hidePlatformBrand}
            primaryColor={primaryColor}
            primaryForeground={primaryForeground}
            platformFallback={<BandAuthMark size={32} />}
            message={label}
            showTopProgress={showTopProgress}
          />
        ) : (
          <AuthLoadingBarPreset
            logoUrl={logoUrl}
            brandName={brandName}
            hidePlatformBrand={hidePlatformBrand}
            primaryColor={primaryColor}
            primaryForeground={primaryForeground}
            platformFallback={<BandAuthMark size={40} />}
            message={label}
            showTopProgress={showTopProgress}
          />
        ))}

      {phase === "timeout" && (
        <AuthTimeoutRecoveryCard
          message={timeoutMessage}
          retryLabel={timeoutRetryLabel}
          directLoginLabel={timeoutDirectLoginLabel}
          onRetry={onRetry}
          onDirectLogin={onDirectLogin}
          directLoginHref={directLoginHref}
        />
      )}
    </div>
  );
}

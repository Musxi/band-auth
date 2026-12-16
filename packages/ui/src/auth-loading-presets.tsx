import * as React from "react";
import {
  buildBrandMonogramSvg,
  extractBrandInitial,
  toSvgDataUri,
  type TenantLoadingPreset,
} from "../../contracts/src/branding.ts";
import { cn } from "./utils.ts";

export type ProgressiveLoaderPhase = "hidden" | "active" | "timeout";

export interface UseProgressiveLoaderStateOptions {
  loading: boolean;
  delayMs?: number;
  minDisplayMs?: number;
  timeoutMs?: number;
  restartKey?: number;
}

const MR = "motion-reduce:animate-none";
const ANI = `animate-pulse ${MR}`;
const PULSE = `rounded-sm bg-muted ${ANI}`;
const BTN = "inline-flex h-10 items-center justify-center rounded-md px-4 text-sm";
const FADE = "idp-brand-fade-in";
const CARD_BOX = "rounded-lg border border-border bg-card";
const COL_CENTER = `${FADE} flex flex-col items-center justify-center text-center`;
const FLEX_ROW = "flex items-center justify-between";

function Box({ cls, w, sk = "sk-bar" }: { cls: string; w?: number; sk?: string }) {
  return <div data-sk={sk} className={cn(PULSE, cls)} style={w ? { width: `${w}%` } : undefined} />;
}

/** 统一渐进加载时间护栏状态机（150ms 防闪 / 300ms 防频闪 / 5000ms 超时恢复） */
export function useProgressiveLoaderState({
  loading, delayMs = 150, minDisplayMs = 300, timeoutMs = 5000, restartKey = 0,
}: UseProgressiveLoaderStateOptions): ProgressiveLoaderPhase {
  const [phase, setPhase] = React.useState<ProgressiveLoaderPhase>(loading && delayMs <= 0 ? "active" : "hidden");
  const shownAt = React.useRef<number | null>(loading && delayMs <= 0 ? Date.now() : null);

  React.useEffect(() => {
    if (!loading) {
      if (shownAt.current === null) return;
      const rem = minDisplayMs - (Date.now() - shownAt.current);
      const hide = () => { shownAt.current = null; setPhase("hidden"); };
      if (rem <= 0) { hide(); return; }
      const h = setTimeout(hide, rem);
      return () => clearTimeout(h);
    }

    const show = (next: ProgressiveLoaderPhase) => {
      if (next === "timeout") shownAt.current = 0;
      else shownAt.current ??= Date.now();
      setPhase((p) => (p === "timeout" && next === "active" ? "timeout" : next));
    };
    shownAt.current = null;
    let a: ReturnType<typeof setTimeout> | undefined;
    if (delayMs > 0) {
      setPhase("hidden");
      a = setTimeout(() => show("active"), delayMs);
    } else {
      show("active");
    }
    const b = timeoutMs > 0 ? setTimeout(() => show("timeout"), timeoutMs) : undefined;
    return () => { clearTimeout(a); clearTimeout(b); };
  }, [loading, delayMs, minDisplayMs, timeoutMs, restartKey]);

  return phase;
}

export function sanitizeBrandLogoUrl(raw: string | null | undefined): string | null {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return null;
  if (s[0] === "/" && s[1] !== "/") return s;
  try { return /^https?:$/.test(new URL(s).protocol) ? s : null; } catch { return null; }
}

export interface BrandMonogramBadgeProps {
  logoUrl?: string | null;
  brandName?: string | null;
  hidePlatformBrand?: boolean;
  primaryColor?: string | null;
  primaryForeground?: string | null;
  platformFallback?: React.ReactNode;
  size?: number;
  alt?: string;
  className?: string;
}

/** 租户品牌微标：缺 logoUrl 且 hidePlatformBrand=true 时使用 @idp/contracts 炭蓝首字母几何徽章 */
export function BrandMonogramBadge({
  logoUrl, brandName, hidePlatformBrand = true, primaryColor, primaryForeground, platformFallback,
  size = 40, alt, className,
}: BrandMonogramBadgeProps) {
  const [failed, setFailed] = React.useState(false);
  const safeUrl = sanitizeBrandLogoUrl(logoUrl);
  React.useEffect(() => setFailed(false), [safeUrl]);
  const imgAlt = alt ?? (brandName?.trim() || "Logo");
  const useRemote = Boolean(safeUrl && !failed);
  if (!useRemote && !hidePlatformBrand && platformFallback) return <>{platformFallback}</>;

  const initial = useRemote ? "" : extractBrandInitial(brandName);
  const src = useRemote ? safeUrl! : toSvgDataUri(buildBrandMonogramSvg({
    initial,
    bgColor: primaryColor ?? "",
    fgColor: primaryForeground ?? "",
  }));
  return (
    <img
      src={src} alt={imgAlt} width={size} height={size}
      onError={useRemote ? () => setFailed(true) : undefined}
      data-brand-monogram={useRemote ? undefined : initial}
      className={cn("rounded-lg object-contain", className)}
      style={{ width: size, height: size }}
    />
  );
}

export interface AuthLoadingPresetProps {
  preset?: TenantLoadingPreset;
  logoUrl?: string | null;
  brandName?: string | null;
  hidePlatformBrand?: boolean;
  primaryColor?: string | null;
  primaryForeground?: string | null;
  platformFallback?: React.ReactNode;
  message?: string | null;
  showTopProgress?: boolean;
  className?: string;
}

export function AuthLoadingTopProgress({ visible = true }: { visible?: boolean }) {
  return visible ? (
    <div aria-hidden="true" data-slot="auth-top-progress" className={cn(FADE, "fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-primary/15")}>
      <div data-sk="progress-fill" className={cn("idp-brand-progress-bar h-full w-2/5 rounded-full bg-primary", MR)} />
    </div>
  ) : null;
}

/** 预设 ①：品牌滑轨（bar） */
export function AuthLoadingBarPreset({ message = "正在确认登录状态…", showTopProgress = true, className, ...badge }: Omit<AuthLoadingPresetProps, "preset">) {
  return (
    <div data-loading-preset="bar" className={cn(COL_CENTER, "relative gap-3.5", className)}>
      {showTopProgress && <AuthLoadingTopProgress />}
      <div data-sk="bar-badge" className="relative flex size-12 items-center justify-center">
        <span data-sk="bar-glow" aria-hidden="true" className={cn("idp-brand-pulse absolute size-20 rounded-full bg-primary/12 blur-md", MR)} />
        <div data-sk="bar-logo" className="relative flex size-11 items-center justify-center"><BrandMonogramBadge {...badge} size={40} /></div>
      </div>
      <div data-sk="bar-track" aria-hidden="true" className="h-1.5 w-36 overflow-hidden rounded-full bg-border">
        <div data-sk="bar-fill" className={cn("idp-brand-progress-bar h-full w-1/2 rounded-full bg-primary", MR)} />
      </div>
      {message && <p data-sk="msg" className="text-xs font-medium text-muted-foreground">{message}</p>}
    </div>
  );
}

/** 预设 ②：与 408px 登录卡同构的表单骨架屏（skeleton） */
export function AuthLoadingSkeletonPreset({ message = "正在加载登录表单…", showTopProgress = true, className, ...badge }: Omit<AuthLoadingPresetProps, "preset">) {
  return (
    <div data-loading-preset="skeleton" className={cn(FADE, CARD_BOX, "w-full max-w-[408px] p-6", className)}>
      {showTopProgress && <AuthLoadingTopProgress />}
      <div data-sk="sk-head" className="mb-5 flex items-center gap-3">
        <BrandMonogramBadge {...badge} size={32} />
        <div data-sk="sk-head-lines" className="flex-1 space-y-2"><Box cls="h-4 w-32" /><Box cls="h-3 w-44" /></div>
      </div>
      <div data-sk="sk-body" className="space-y-3.5">
        {["w-16", "w-14"].map((w, i) => (
          <div key={i} data-sk="sk-row" className="space-y-1.5"><Box cls={cn("h-3.5", w)} /><Box cls="h-10 w-full rounded-md border border-border" sk="sk-inp" /></div>
        ))}
        <div data-sk="sk-btn" className={cn("h-10 w-full rounded-md bg-primary/25", ANI)} />
      </div>
      {message && <p data-sk="msg" className="mt-4 text-center text-xs text-muted-foreground">{message}</p>}
    </div>
  );
}

/** 预设 ③：弹窗内轻量品牌微环（ring） */
export function AuthLoadingRingPreset({ message = "加载中…", showTopProgress = false, className, ...badge }: Omit<AuthLoadingPresetProps, "preset">) {
  return (
    <div data-loading-preset="ring" className={cn(COL_CENTER, "gap-3 py-8", className)}>
      {showTopProgress && <AuthLoadingTopProgress />}
      <div data-sk="ring-wrap" className="relative flex size-14 items-center justify-center">
        <span data-sk="ring-spinner" aria-hidden="true" className={cn("absolute inset-0 animate-spin rounded-full border-2 border-border border-t-primary", MR)} />
        <BrandMonogramBadge {...badge} size={32} className="rounded-full" />
      </div>
      {message && <p data-sk="msg" className="text-xs font-medium text-muted-foreground">{message}</p>}
    </div>
  );
}

export interface AuthTimeoutRecoveryCardProps {
  message?: string;
  retryLabel?: string;
  directLoginLabel?: string;
  onRetry?: () => void;
  retrying?: boolean;
  onDirectLogin?: () => void;
  directLoginHref?: string;
  className?: string;
}

/** 超时（> 5s）慢网兜底恢复卡片 */
export function AuthTimeoutRecoveryCard({
  message = "登录状态确认耗时较长，请重试或直接前往登录。",
  retryLabel = "重新检测", directLoginLabel = "直接前往登录",
  onRetry, retrying = false, onDirectLogin, directLoginHref, className,
}: AuthTimeoutRecoveryCardProps) {
  const pri = cn(BTN, "bg-primary font-semibold text-primary-foreground");
  const busy = retrying || undefined;
  return (
    <div
      data-loading-timeout=""
      role="status"
      aria-busy={busy}
      className={cn(FADE, CARD_BOX, "max-w-md p-6 text-center", className)}
    >
      <p className="text-sm font-medium">{message}</p>
      <div className="mt-4 flex justify-center gap-2">
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            disabled={retrying}
            aria-busy={busy}
            className={cn(BTN, "border border-border bg-card", retrying && "cursor-not-allowed opacity-60")}
          >
            {retryLabel}
          </button>
        )}
        {onDirectLogin ? <button type="button" onClick={onDirectLogin} className={pri}>{directLoginLabel}</button> : directLoginHref && <a href={directLoginHref} className={pri}>{directLoginLabel}</a>}
      </div>
    </div>
  );
}

export interface AuthHeaderSlotProps {
  loading?: boolean;
  authenticated?: boolean;
  signedInFallback?: React.ReactNode;
  signedOutFallback?: React.ReactNode;
  width?: number | string;
  height?: number | string;
  label?: string;
  className?: string;
}

/** 公开内容站顶栏防 CLS 固定宽高微骨架占位槽 */
export function AuthHeaderSlot({
  loading = false, authenticated = false, signedInFallback = null, signedOutFallback = null,
  width = 64, height = 32, label = "加载中…", className,
}: AuthHeaderSlotProps) {
  return (
    <div
      role={loading ? "status" : undefined}
      aria-live={loading ? "polite" : undefined}
      data-slot="auth-header-slot"
      data-state={loading ? "loading" : authenticated ? "authenticated" : "unauthenticated"}
      className={cn("inline-flex shrink-0 items-center", loading ? `justify-center rounded-md ${PULSE}` : "justify-end", className)}
      style={loading ? { width, height } : { minWidth: width, minHeight: height }}
    >
      {loading ? <span className="sr-only">{label}</span> : authenticated ? signedInFallback : signedOutFallback}
    </div>
  );
}

export interface AppShellSkeletonProps {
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
  className?: string;
}

/** 管理台与 SaaS 工作台 1:1 同构骨架屏 */
export function AppShellSkeleton({
  label = "加载中…", showTopProgress = true,
  delayMs, minDisplayMs, timeoutMs,
  timeoutMessage, timeoutRetryLabel, timeoutDirectLoginLabel,
  onRetry, onDirectLogin, directLoginHref, className,
}: AppShellSkeletonProps) {
  const phase = useProgressiveLoaderState({ loading: true, delayMs, minDisplayMs, timeoutMs });
  return (
    <div role="status" aria-live="polite" data-slot="app-shell-skeleton" data-phase={phase} className={cn("flex min-h-svh bg-background", className)}>
      <span className="sr-only">{label}</span>
      {phase === "active" && (
        <>
          {showTopProgress && <AuthLoadingTopProgress />}
          <aside data-sk="shell-aside" aria-hidden="true" className="hidden w-60 shrink-0 flex-col gap-4 border-r border-border bg-card p-4 lg:flex">
            <div className="flex items-center gap-2 pb-2"><Box cls="h-8 w-8" /><Box cls="h-4 w-32" /></div>
            {[84, 72, 92].map((w, i) => <Box key={i} cls="h-8" w={w} />)}
          </aside>
          <div data-sk="shell-main" aria-hidden="true" className="flex min-w-0 flex-1 flex-col">
            <header data-sk="shell-header" className={cn(FLEX_ROW, "h-14 border-b border-border bg-card px-4")}><Box cls="h-4 w-32" /><Box cls="h-8 w-24" /></header>
            <div data-sk="shell-content" className="mx-auto w-full max-w-7xl space-y-4 p-4">
              <div data-sk="shell-toolbar" className={FLEX_ROW}><Box cls="h-4 w-32" /><Box cls="h-8 w-24" /></div>
              <div data-sk="shell-grid" className="grid grid-cols-1 gap-4 sm:grid-cols-3">{[0, 1, 2].map((i) => <div key={i} data-sk="shell-card" className={cn("h-32", ANI, CARD_BOX)} />)}</div>
              <div data-sk="shell-panel" className={cn("h-64", ANI, CARD_BOX)} />
            </div>
          </div>
        </>
      )}
      {phase === "timeout" && (
        <div className="flex flex-1 items-center justify-center p-4">
          <AuthTimeoutRecoveryCard
            message={timeoutMessage}
            retryLabel={timeoutRetryLabel}
            directLoginLabel={timeoutDirectLoginLabel}
            onRetry={onRetry}
            onDirectLogin={onDirectLogin}
            directLoginHref={directLoginHref}
          />
        </div>
      )}
    </div>
  );
}

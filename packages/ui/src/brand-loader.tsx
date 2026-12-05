import { useEffect, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { cn } from "./utils.ts";

export interface BrandPageLoaderProps {
  logoUrl?: string | null;
  label?: string;
  delayMs?: number;
  className?: string;
}

function sanitizeBrandLogoUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return trimmed;
    }
  } catch {
    // 忽略非法品牌图标地址并回退默认图标
  }
  return null;
}

/**
 * 极简品牌级全屏过渡加载器：
 * - `delayMs` 内保持轻量透明背景占位，避免快速跳转闪屏
 * - 超出阈值后淡入顶部 2px 线性进度条与居中呼吸品牌图标，无卡片边框或多余文案
 */
export function BrandPageLoader({
  logoUrl,
  label = "正在加载",
  delayMs = 150,
  className,
}: BrandPageLoaderProps) {
  const [visible, setVisible] = useState(delayMs <= 0);
  const [logoFailed, setLogoFailed] = useState(false);

  const safeLogoUrl = sanitizeBrandLogoUrl(logoUrl);

  useEffect(() => {
    setLogoFailed(false);
  }, [safeLogoUrl]);

  useEffect(() => {
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    setVisible(false);
    const timer = window.setTimeout(() => {
      setVisible(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [delayMs]);

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "relative flex min-h-svh w-full items-center justify-center overflow-hidden bg-background",
        className,
      )}
    >
      <span className="sr-only">{label}</span>

      {visible && (
        <>
          <div
            aria-hidden="true"
            className="idp-brand-fade-in pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden bg-primary/10"
          >
            <div className="idp-brand-progress-bar h-full w-2/5 rounded-full bg-primary/85" />
          </div>

          <div
            aria-hidden="true"
            className="idp-brand-fade-in relative flex items-center justify-center"
          >
            <span className="idp-brand-pulse absolute size-20 rounded-full bg-primary/12 blur-md" />
            <div className="relative flex size-11 items-center justify-center">
              {safeLogoUrl && !logoFailed ? (
                <img
                  src={safeLogoUrl}
                  alt={label}
                  width={40}
                  height={40}
                  onError={() => setLogoFailed(true)}
                  className="size-10 rounded-xl object-contain"
                />
              ) : (
                <ShieldCheck className="size-8 text-primary" aria-hidden="true" />
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

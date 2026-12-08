import { useEffect, useRef, useState, type JSX } from "react";
import { CardDescription, CardHeader, CardTitle } from "@idp/ui/atoms";
import { useBandAuth, useBranding } from "../auth-context.js";
import { cn, type BandAuthClassNameSlot } from "../class-names.js";
import { sanitizeNavigationUrl } from "../safe-url.js";

/**
 * 安全提取品牌名的首个完整 Unicode 字符（兼容中文与代理对字符，默认回退 "A"）。
 */
export function extractCardBrandInitial(brandName?: string | null): string {
  const trimmed = typeof brandName === "string" ? brandName.trim() : "";
  const first = trimmed ? Array.from(trimmed)[0] : "";
  if (!first) return "A";
  return /^[a-z]$/.test(first) ? first.toUpperCase() : first;
}

function hasDarkClassToken(className?: string | null): boolean {
  if (!className) return false;
  return className.split(/\s+/).includes("dark");
}

function detectCardDarkMode(
  darkMode?: "auto" | "light" | "dark",
  classTokens?: readonly (string | undefined)[],
  hostEl?: HTMLElement | null,
): boolean {
  if (darkMode === "dark") return true;
  if (darkMode === "light") return false;
  if (classTokens?.some((token) => hasDarkClassToken(token))) return true;
  if (hostEl && typeof hostEl.closest === "function" && hostEl.closest(".dark")) {
    return true;
  }
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (root.classList.contains("dark")) return true;
    if (root.classList.contains("light")) return false;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  return false;
}

export interface AuthCardHeaderProps {
  title: string;
  description?: string | null;
  slot: (name: BandAuthClassNameSlot, base?: string) => string | undefined;
  /** 是否在标题上方渲染品牌 Logo / 首字母几何徽章（默认 true） */
  showBrand?: boolean;
}

/**
 * 统一认证卡片居中头部：
 * - 支持暗黑模式下优先采用 `branding.data?.branding?.darkLogoUrl`（自动退回 `branding.logoUrl`）；
 * - 无可用 Logo 时按零配置保底规范渲染 44px 圆角首字母几何徽章（绝不回退 Band Auth 平台绿）。
 */
export function AuthCardHeader({
  title,
  description,
  slot,
  showBrand = true,
}: AuthCardHeaderProps): JSX.Element {
  const auth = useBandAuth();
  const branding = useBranding();
  const brandRef = useRef<HTMLDivElement | null>(null);

  const darkMode = branding.data?.branding?.darkMode;
  const appearanceClass = auth.appearance?.className;
  const rootSlotClass = auth.classNames?.root;

  const [isDark, setIsDark] = useState<boolean>(() =>
    detectCardDarkMode(darkMode, [appearanceClass, rootSlotClass]),
  );
  const [failedUrls, setFailedUrls] = useState<string[]>([]);

  const safeLightLogo = sanitizeNavigationUrl(branding.logoUrl, {
    allowExternalHttp: true,
    allowHash: false,
  });
  const safeDarkLogo = sanitizeNavigationUrl(branding.data?.branding?.darkLogoUrl, {
    allowExternalHttp: true,
    allowHash: false,
  });

  useEffect(() => {
    setFailedUrls([]);
  }, [safeLightLogo, safeDarkLogo]);

  useEffect(() => {
    const update = () => {
      setIsDark(detectCardDarkMode(darkMode, [appearanceClass, rootSlotClass], brandRef.current));
    };
    update();
    const observer =
      typeof document !== "undefined" && typeof MutationObserver !== "undefined"
        ? new MutationObserver(update)
        : null;
    if (observer && typeof document !== "undefined") {
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    }
    const mql =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;
    mql?.addEventListener?.("change", update);
    return () => {
      observer?.disconnect();
      mql?.removeEventListener?.("change", update);
    };
  }, [darkMode, appearanceClass, rootSlotClass]);

  const candidates = isDark
    ? [safeDarkLogo, safeLightLogo].filter((url): url is string => Boolean(url))
    : [safeLightLogo].filter((url): url is string => Boolean(url));
  const activeLogo = candidates.find((url) => !failedUrls.includes(url)) ?? null;
  const initial = extractCardBrandInitial(branding.brandName);

  return (
    <CardHeader className={cn("ba-card-head", slot("header"))}>
      {showBrand && (
        <div ref={brandRef} className="ba-card-brand" data-band-auth-card-brand="">
          {activeLogo ? (
            <img
              src={activeLogo}
              alt={branding.brandName}
              className="ba-card-logo"
              onError={() => {
                setFailedUrls((prev) => (prev.includes(activeLogo) ? prev : [...prev, activeLogo]));
              }}
            />
          ) : (
            <div
              role="img"
              aria-label={branding.brandName}
              data-brand-monogram={initial}
              className="ba-card-monogram"
            >
              {initial}
            </div>
          )}
        </div>
      )}
      <CardTitle className={cn("ba-card-title", slot("title"))}>{title}</CardTitle>
      {description ? (
        <CardDescription className={cn("ba-card-desc", slot("description"))}>
          {description}
        </CardDescription>
      ) : null}
    </CardHeader>
  );
}

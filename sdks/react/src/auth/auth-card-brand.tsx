import { loginHeader } from "@band-auth/js";
import { useEffect, useRef, useState, type JSX } from "react";
import { CardDescription, CardHeader, CardTitle } from "@idp/ui/atoms";
import { useBandAuth, useBranding } from "../auth-context.js";
import { cn, type BandAuthClassNameSlot } from "../class-names.js";
import { resolvePublicAssetUrl } from "../safe-url.js";
import { resolveEffectiveDarkTheme } from "../theme-mode.js";

/**
 * 安全提取品牌名的首个完整 Unicode 字符（兼容中文与代理对字符，默认回退 "A"）。
 */
export function extractCardBrandInitial(brandName?: string | null): string {
  const trimmed = typeof brandName === "string" ? brandName.trim() : "";
  const first = trimmed ? Array.from(trimmed)[0] : "";
  if (!first) return "A";
  return /^[a-z]$/.test(first) ? first.toUpperCase() : first;
}

export interface AuthCardHeaderProps {
  login?: boolean;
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
  login, title,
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
    resolveEffectiveDarkTheme({ darkMode, classTokens: [appearanceClass, rootSlotClass] }),
  );
  const [failedUrls, setFailedUrls] = useState<string[]>([]);
  const safeLightLogo = branding.logoUrl;
  const safeDarkLogo = resolvePublicAssetUrl(branding.data?.branding?.darkLogoUrl);

  useEffect(() => {
    setFailedUrls([]);
  }, [safeLightLogo, safeDarkLogo]);

  useEffect(() => {
    const update = () => {
      setIsDark(
        resolveEffectiveDarkTheme({
          darkMode,
          classTokens: [appearanceClass, rootSlotClass],
          hostEl: brandRef.current,
        }),
      );
    };
    update();
    if (typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, [darkMode, appearanceClass, rootSlotClass]);

  const activeLogo = [isDark && safeDarkLogo, safeLightLogo]
    .find((url): url is string => Boolean(url && !failedUrls.includes(url)));
  const [loadedLogo, setLoadedLogo] = useState("");
  const view = login ? loginHeader(auth, branding.brandName, Boolean(showBrand && activeLogo === loadedLogo)) : null;

  const initial = extractCardBrandInitial(branding.brandName);

  return (
    <CardHeader className={cn("ba-card-head", slot("header"))}>
      {showBrand && (
        <div ref={brandRef} className="ba-card-brand" data-band-auth-card-brand="">
          {activeLogo ? (
            <img
              src={activeLogo}
              alt={view?.logoAlt ?? branding.brandName}
              onLoad={() => setLoadedLogo(activeLogo)}
              className="ba-card-logo"
              onError={() => {
                setFailedUrls(prev => [...prev, activeLogo]);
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
      {view?.brandLine && <span>{view.brandLine}</span>}
      <CardTitle className={cn("ba-card-title", slot("title"))}>{view?.title ?? title}</CardTitle>
      {[view ? view.subtitle : description, view?.destination].map((text, index) => text ? (
        <CardDescription key={index} className={cn("ba-card-desc", slot("description"))}>
          {text}
        </CardDescription>
      ) : null)}
    </CardHeader>
  );
}

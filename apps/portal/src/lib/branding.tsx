import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { useBandAuth, pickContrastForeground, resolveAdaptivePrimaryColor } from "@band-auth/react";
import { BandAuthMark } from "@idp/ui";
import {
  TENANT_FALLBACK_PRIMARY_DARK,
  TENANT_FALLBACK_PRIMARY_FG_DARK,
  TENANT_FALLBACK_PRIMARY_FG_LIGHT,
  TENANT_FALLBACK_PRIMARY_LIGHT,
  buildBrandMonogramSvg,
  extractBrandInitial,
  normalizeTenantLoadingConfig,
  toSvgDataUri,
  type BrandingResponseDto,
  type TenantBrandingCopy,
  type TenantBrandingLegalLinks,
  type TenantLoadingConfig,
} from "@idp/contracts";
import { APP_HOST, APP_NAME } from "./app-config.ts";
import { AUTH_BASE_URL } from "./http.ts";
import { isSafeNavigateUrl } from "./safe-navigate.ts";
import { readStoredThemePreference, subscribeThemePreference } from "./theme-mode.ts";

const CUSTOM_STYLE_ELEMENT_ID = "idp-tenant-custom-css";
const FAVICON_LINK_ELEMENT_ID = "idp-tenant-favicon";

const SAFE_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;
const SAFE_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;

export interface BrandingContextValue {
  loaded: boolean;
  data: BrandingResponseDto | null;
  brandName: string;
  hidePlatformBrand: boolean;
  signupEnabled: boolean;
  logoUrl: string | null;
  faviconUrl: string | null;
  subtitleHost: string | null;
  copy: TenantBrandingCopy;
  legalLinks: TenantBrandingLegalLinks;
  loading: TenantLoadingConfig;
}

function isSafeBrandAssetUrl(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return isSafeNavigateUrl(trimmed, typeof window !== "undefined" ? window.location.origin : undefined)
    ? trimmed
    : null;
}

function computeContrastForegroundForHex(hex: string): string | null {
  const clean = hex.trim().replace(/^#/, "");
  let r: number;
  let g: number;
  let b: number;
  if (clean.length === 3 || clean.length === 4) {
    r = Number.parseInt(clean[0]! + clean[0]!, 16);
    g = Number.parseInt(clean[1]! + clean[1]!, 16);
    b = Number.parseInt(clean[2]! + clean[2]!, 16);
  } else if (clean.length === 6 || clean.length === 8) {
    r = Number.parseInt(clean.slice(0, 2), 16);
    g = Number.parseInt(clean.slice(2, 4), 16);
    b = Number.parseInt(clean.slice(4, 6), 16);
  } else {
    return null;
  }
  if (![r, g, b].every(Number.isFinite)) return null;
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.62 ? "#0f172a" : "#f8fafc";
}

function resolveDarkActive(
  mode: "auto" | "light" | "dark" | undefined,
  root: HTMLElement | null = typeof document !== "undefined" ? document.documentElement : null,
): boolean {
  if (mode === "light") return false;
  if (mode === "dark") return true;
  const stored = readStoredThemePreference();
  if (stored === "dark") return true;
  if (stored === "light") return false;
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  ) {
    return true;
  }
  return Boolean(root?.classList.contains("dark"));
}

function setOrClearBrandingColor(
  root: HTMLElement,
  rawColor: string | null | undefined,
  isDark: boolean,
  hidePlatformBrand: boolean,
) {
  if (rawColor && SAFE_COLOR_RE.test(rawColor.trim())) {
    const color = resolveAdaptivePrimaryColor(rawColor.trim(), isDark);
    root.removeAttribute("data-brand");
    root.style.setProperty("--primary", color);
    root.style.setProperty("--ring", color);
    root.style.setProperty("--idp-primary", color);
    root.style.setProperty("--idp-ring", color);
    if (color.startsWith("#")) {
      const fg = pickContrastForeground(color);
      root.style.setProperty("--primary-foreground", fg);
      root.style.setProperty("--idp-primary-foreground", fg);
    } else {
      const fg = computeContrastForegroundForHex("#0F766E") ?? "#f8fafc";
      root.style.setProperty("--primary-foreground", fg);
      root.style.setProperty("--idp-primary-foreground", fg);
    }
    return;
  }

  if (hidePlatformBrand) {
    const fallbackPrimary = isDark ? TENANT_FALLBACK_PRIMARY_DARK : TENANT_FALLBACK_PRIMARY_LIGHT;
    const fallbackFg = isDark ? TENANT_FALLBACK_PRIMARY_FG_DARK : TENANT_FALLBACK_PRIMARY_FG_LIGHT;
    root.removeAttribute("data-brand");
    root.style.setProperty("--primary", fallbackPrimary);
    root.style.setProperty("--primary-foreground", fallbackFg);
    root.style.setProperty("--ring", fallbackPrimary);
    root.style.setProperty("--idp-primary", fallbackPrimary);
    root.style.setProperty("--idp-primary-foreground", fallbackFg);
    root.style.setProperty("--idp-ring", fallbackPrimary);
    return;
  }

  root.setAttribute("data-brand", "auth");
  root.style.removeProperty("--primary");
  root.style.removeProperty("--primary-foreground");
  root.style.removeProperty("--ring");
  root.style.removeProperty("--idp-primary");
  root.style.removeProperty("--idp-primary-foreground");
  root.style.removeProperty("--idp-ring");
}

function replaceDocumentFavicon(href: string, type?: string) {
  const existingLinks = document.head.querySelectorAll(
    'link[rel*="icon"], link[rel="apple-touch-icon"]',
  );
  existingLinks.forEach((node) => node.remove());

  const linkEl = document.createElement("link");
  linkEl.id = FAVICON_LINK_ELEMENT_ID;
  linkEl.rel = "icon";
  if (type) linkEl.type = type;
  linkEl.href = href;
  document.head.appendChild(linkEl);
}

export function applyBrandingTheme(
  dto: BrandingResponseDto | null,
  onDarkChange?: (isDark: boolean) => void,
): () => void {
  if (typeof document === "undefined") return () => {};
  const root = document.documentElement;
  const cfg = dto?.branding;
  const hidePlatformBrand = dto ? Boolean(cfg?.hidePlatformBrand) : true;

  if (cfg?.borderRadius && SAFE_RADIUS_RE.test(cfg.borderRadius.trim())) {
    const radius = cfg.borderRadius.trim();
    root.style.setProperty("--radius", radius);
    root.style.setProperty("--idp-radius", radius);
  } else {
    root.style.removeProperty("--radius");
    root.style.removeProperty("--idp-radius");
  }

  let lastAppliedDark: boolean | null = null;
  const syncBrandingForDark = (active: boolean, toggleClass: boolean) => {
    lastAppliedDark = active;
    if (toggleClass && root.classList.contains("dark") !== active) {
      root.classList.toggle("dark", active);
    }
    setOrClearBrandingColor(root, cfg?.primaryColor, active, hidePlatformBrand);
    onDarkChange?.(active);
  };

  const updateDarkClass = () => {
    const active = resolveDarkActive(cfg?.darkMode, root);
    syncBrandingForDark(active, true);
  };
  updateDarkClass();

  let observer: MutationObserver | null = null;
  if (typeof MutationObserver !== "undefined") {
    observer = new MutationObserver(() => {
      const active = root.classList.contains("dark");
      if (lastAppliedDark === active) return;
      syncBrandingForDark(active, false);
    });
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["class"],
    });
  }

  let cleanupMedia: (() => void) | null = null;
  if ((!cfg?.darkMode || cfg.darkMode === "auto") && typeof window.matchMedia === "function") {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => updateDarkClass();
    mql.addEventListener?.("change", listener);
    cleanupMedia = () => mql.removeEventListener?.("change", listener);
  }
  const cleanupThemePref = subscribeThemePreference(updateDarkClass);

  const existingStyle = document.getElementById(CUSTOM_STYLE_ELEMENT_ID);
  if (cfg?.customCss?.trim()) {
    const styleEl =
      existingStyle instanceof HTMLStyleElement ? existingStyle : document.createElement("style");
    styleEl.id = CUSTOM_STYLE_ELEMENT_ID;
    styleEl.textContent = cfg.customCss;
    if (!styleEl.parentNode) document.head.appendChild(styleEl);
  } else if (existingStyle) {
    existingStyle.remove();
  }

  if (dto) {
    const safeFavicon = isSafeBrandAssetUrl(cfg?.faviconUrl);
    const safeLogo = isSafeBrandAssetUrl(cfg?.logoUrl);
    if (safeFavicon) {
      replaceDocumentFavicon(safeFavicon);
    } else if (safeLogo) {
      replaceDocumentFavicon(safeLogo);
    } else if (hidePlatformBrand) {
      const brandLabel =
        cfg?.brandName?.trim() || dto.client?.displayName?.trim() || dto.tenantSlug || "A";
      const bg =
        cfg?.primaryColor && SAFE_COLOR_RE.test(cfg.primaryColor.trim())
          ? cfg.primaryColor.trim()
          : TENANT_FALLBACK_PRIMARY_LIGHT;
      const fg = bg.startsWith("#") ? pickContrastForeground(bg) : TENANT_FALLBACK_PRIMARY_FG_LIGHT;
      const svg = buildBrandMonogramSvg({
        initial: extractBrandInitial(brandLabel),
        bgColor: bg,
        fgColor: fg,
      });
      replaceDocumentFavicon(toSvgDataUri(svg), "image/svg+xml");
    } else {
      replaceDocumentFavicon("/favicon.svg", "image/svg+xml");
    }
  }

  return () => {
    observer?.disconnect();
    cleanupMedia?.();
    cleanupThemePref();
  };
}

export async function fetchTenantBranding(
  clientId?: string | null,
): Promise<BrandingResponseDto | null> {
  const qs = clientId ? `?client_id=${encodeURIComponent(clientId)}` : "";
  try {
    const res = await fetch(`${AUTH_BASE_URL}/api/platform/branding${qs}`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const ct = res.headers.get("Content-Type") ?? "";
    if (!ct.includes("application/json")) return null;
    return (await res.json()) as BrandingResponseDto;
  } catch {
    return null;
  }
}

function buildContextValue(
  loaded: boolean,
  data: BrandingResponseDto | null,
  isDark: boolean,
): BrandingContextValue {
  const inFallbackPath =
    typeof window !== "undefined" &&
    /^\/t\/[^/]+/.test(window.location.pathname);

  const hidePlatformBrand = !loaded
    ? true
    : data
      ? Boolean(data.branding.hidePlatformBrand)
      : inFallbackPath;

  const rawBrandName = data?.branding.brandName?.trim() || data?.client?.displayName?.trim() || "";
  const brandName = !loaded
    ? ""
    : hidePlatformBrand
      ? rawBrandName || data?.tenantSlug || "认证中心"
      : rawBrandName || APP_NAME;

  const lightLogo = isSafeBrandAssetUrl(data?.branding.logoUrl);
  const darkLogo = isSafeBrandAssetUrl(data?.branding.darkLogoUrl);
  const logoUrl = isDark ? (darkLogo ?? lightLogo) : lightLogo;
  const faviconUrl = isSafeBrandAssetUrl(data?.branding.faviconUrl);

  const rawTerms = isSafeBrandAssetUrl(data?.branding.legalLinks?.termsUrl);
  const rawPrivacy = isSafeBrandAssetUrl(data?.branding.legalLinks?.privacyUrl);

  return {
    loaded,
    data,
    brandName,
    hidePlatformBrand,
    signupEnabled: data ? Boolean(data.signupEnabled) : false,
    logoUrl,
    faviconUrl,
    subtitleHost: hidePlatformBrand ? null : APP_HOST,
    copy: data?.branding.copy ?? {},
    legalLinks: {
      ...(rawTerms ? { termsUrl: rawTerms } : {}),
      ...(rawPrivacy ? { privacyUrl: rawPrivacy } : {}),
    },
    loading: normalizeTenantLoadingConfig(data?.branding.loading),
  };
}

const DEFAULT_CONTEXT = buildContextValue(false, null, false);
const BrandingContext = createContext<BrandingContextValue>(DEFAULT_CONTEXT);

export function BrandingProvider({ children }: { children: ReactNode }) {
  // 直接复用外层 BandAuthProvider 已拉取的 branding 状态，消除页面挂载重复 /branding 请求
  const { branding, brandingLoaded } = useBandAuth();
  const data = (branding as BrandingResponseDto | null) ?? null;
  const loaded = brandingLoaded;
  const [isDark, setIsDark] = useState(() => resolveDarkActive("auto"));

  useEffect(() => {
    return applyBrandingTheme(data, setIsDark);
  }, [data]);

  const value = buildContextValue(loaded, data, isDark);

  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding(): BrandingContextValue {
  return useContext(BrandingContext);
}

/**
 * 门户统一品牌标识渲染：自定义 Logo > 白标首字母中性徽章（严禁泄露 BandAuthMark） > 平台 BandAuthMark。
 */
export function PortalBrandBadge({
  size = 44,
  icon,
}: {
  size?: number;
  icon?: ReactNode;
}) {
  const branding = useBranding();

  if (icon) {
    return (
      <div
        style={{ width: size, height: size }}
        className="flex shrink-0 items-center justify-center rounded-[8px] border border-border bg-card text-primary"
      >
        {icon}
      </div>
    );
  }

  if (branding.logoUrl) {
    return (
      <img
        src={branding.logoUrl}
        alt={branding.brandName}
        style={{ maxHeight: size }}
        className="max-w-[200px] shrink-0 object-contain"
      />
    );
  }

  if (branding.hidePlatformBrand) {
    const initial = extractBrandInitial(branding.brandName);
    return (
      <div
        role="img"
        aria-label={branding.brandName}
        style={{ width: size, height: size, fontSize: Math.max(14, Math.round(size * 0.44)) }}
        className="flex shrink-0 items-center justify-center rounded-[8px] bg-primary font-semibold tracking-tight text-primary-foreground shadow-sm select-none"
      >
        {initial}
      </div>
    );
  }

  return <BandAuthMark size={size} />;
}

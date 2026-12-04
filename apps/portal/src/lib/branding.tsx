import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type {
  BrandingResponseDto,
  TenantBrandingCopy,
  TenantBrandingLegalLinks,
} from "@idp/contracts";
import { APP_HOST, APP_NAME } from "./app-config.ts";
import { AUTH_BASE_URL } from "./http.ts";
import { isSafeNavigateUrl } from "./safe-navigate.ts";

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

function resolveDarkActive(mode: "auto" | "light" | "dark" | undefined): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  return false;
}

export function applyBrandingTheme(dto: BrandingResponseDto | null): () => void {
  if (typeof document === "undefined") return () => {};
  const root = document.documentElement;
  const cfg = dto?.branding;

  if (cfg?.primaryColor && SAFE_COLOR_RE.test(cfg.primaryColor.trim())) {
    const color = cfg.primaryColor.trim();
    root.style.setProperty("--primary", color);
    if (color.startsWith("#")) {
      const fg = computeContrastForegroundForHex(color);
      if (fg) root.style.setProperty("--primary-foreground", fg);
    }
  } else {
    root.style.removeProperty("--primary");
    root.style.removeProperty("--primary-foreground");
  }

  if (cfg?.borderRadius && SAFE_RADIUS_RE.test(cfg.borderRadius.trim())) {
    root.style.setProperty("--radius", cfg.borderRadius.trim());
  } else {
    root.style.removeProperty("--radius");
  }

  const updateDarkClass = () => {
    const active = resolveDarkActive(cfg?.darkMode);
    root.classList.toggle("dark", active);
  };
  updateDarkClass();

  let cleanupMedia: (() => void) | null = null;
  if ((!cfg?.darkMode || cfg.darkMode === "auto") && typeof window.matchMedia === "function") {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const listener = () => updateDarkClass();
    mql.addEventListener?.("change", listener);
    cleanupMedia = () => mql.removeEventListener?.("change", listener);
  }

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

  const safeFavicon = isSafeBrandAssetUrl(cfg?.faviconUrl);
  const existingFavicon = document.getElementById(FAVICON_LINK_ELEMENT_ID);
  if (safeFavicon) {
    const linkEl =
      existingFavicon instanceof HTMLLinkElement ? existingFavicon : document.createElement("link");
    linkEl.id = FAVICON_LINK_ELEMENT_ID;
    linkEl.rel = "icon";
    linkEl.href = safeFavicon;
    if (!linkEl.parentNode) document.head.appendChild(linkEl);
  } else if (existingFavicon) {
    existingFavicon.remove();
  }

  return () => {
    cleanupMedia?.();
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

  const hidePlatformBrand = data
    ? Boolean(data.branding.hidePlatformBrand)
    : inFallbackPath;

  const rawBrandName = data?.branding.brandName?.trim() || data?.client?.displayName?.trim() || "";
  const brandName = hidePlatformBrand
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
  };
}

const DEFAULT_CONTEXT = buildContextValue(false, null, false);
const BrandingContext = createContext<BrandingContextValue>(DEFAULT_CONTEXT);

export function BrandingProvider({ children }: { children: ReactNode }) {
  const [loaded, setLoaded] = useState(false);
  const [data, setData] = useState<BrandingResponseDto | null>(null);
  const [isDark, setIsDark] = useState(() => resolveDarkActive("auto"));

  useEffect(() => {
    let active = true;
    const params =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const clientId = params?.get("client_id")?.trim() || params?.get("clientId")?.trim() || null;

    void fetchTenantBranding(clientId).then((res) => {
      if (!active) return;
      setData(res);
      setLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const cleanup = applyBrandingTheme(data);
    setIsDark(resolveDarkActive(data?.branding.darkMode));

    let mqlCleanup: (() => void) | null = null;
    if (
      (!data?.branding.darkMode || data.branding.darkMode === "auto") &&
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function"
    ) {
      const mql = window.matchMedia("(prefers-color-scheme: dark)");
      const listener = () => setIsDark(resolveDarkActive("auto"));
      mql.addEventListener?.("change", listener);
      mqlCleanup = () => mql.removeEventListener?.("change", listener);
    }

    return () => {
      cleanup();
      mqlCleanup?.();
    };
  }, [data]);

  const value = buildContextValue(loaded, data, isDark);

  return <BrandingContext.Provider value={value}>{children}</BrandingContext.Provider>;
}

export function useBranding(): BrandingContextValue {
  return useContext(BrandingContext);
}

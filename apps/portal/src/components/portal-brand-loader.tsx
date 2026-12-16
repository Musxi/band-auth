import { pickContrastForeground, resolveAdaptivePrimaryColor } from "@band-auth/react";
import {
  DEFAULT_TENANT_LOADING_CONFIG,
  TENANT_FALLBACK_PRIMARY_DARK,
  TENANT_FALLBACK_PRIMARY_FG_DARK,
  TENANT_FALLBACK_PRIMARY_FG_LIGHT,
  TENANT_FALLBACK_PRIMARY_LIGHT,
} from "@idp/contracts";
import { BrandPageLoader, type BrandPageLoaderProps } from "@idp/ui";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { resolveEffectiveDarkMode } from "@/lib/theme-mode";
import { usePortalI18n } from "@/lib/use-portal-i18n";

const SAFE_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;

export type PortalBrandLoaderProps = BrandPageLoaderProps;

function resolveEffectiveBrandColors(
  rawPrimary: string | null | undefined,
  hidePlatformBrand: boolean,
  darkMode?: "auto" | "light" | "dark",
): { primaryColor: string | null; primaryForeground: string | null } {
  const isDark = resolveEffectiveDarkMode(darkMode);
  const trimmed = typeof rawPrimary === "string" ? rawPrimary.trim() : "";
  if (trimmed && SAFE_COLOR_RE.test(trimmed)) {
    const primaryColor = resolveAdaptivePrimaryColor(trimmed, isDark);
    const primaryForeground = primaryColor.startsWith("#")
      ? pickContrastForeground(primaryColor)
      : isDark
        ? TENANT_FALLBACK_PRIMARY_FG_DARK
        : TENANT_FALLBACK_PRIMARY_FG_LIGHT;
    return { primaryColor, primaryForeground };
  }
  if (hidePlatformBrand) {
    return {
      primaryColor: isDark ? TENANT_FALLBACK_PRIMARY_DARK : TENANT_FALLBACK_PRIMARY_LIGHT,
      primaryForeground: isDark
        ? TENANT_FALLBACK_PRIMARY_FG_DARK
        : TENANT_FALLBACK_PRIMARY_FG_LIGHT,
    };
  }
  return { primaryColor: null, primaryForeground: null };
}

function reloadCurrentPage() {
  if (typeof window !== "undefined") {
    window.location.reload();
  }
}

/**
 * 门户统一品牌加载器：
 * 自动消费 BrandingContext 中的 loading 预设、品牌名、Logo、白标开关与有效主色，
 * 并在极端 Provider 外层 fallback 场景下安全回退至零配置中性默认参数。
 */
export function PortalBrandLoader({
  preset,
  logoUrl,
  brandName,
  hidePlatformBrand,
  primaryColor,
  primaryForeground,
  label,
  showTopProgress,
  onRetry,
  directLoginHref,
  ...restProps
}: PortalBrandLoaderProps) {
  const branding = useBranding();
  const { sdk } = usePortalI18n();
  const loadingConfig = branding?.loading ?? DEFAULT_TENANT_LOADING_CONFIG;
  const effectiveHidePlatformBrand = hidePlatformBrand ?? branding?.hidePlatformBrand ?? true;
  const effectiveBrandName =
    brandName !== undefined
      ? brandName
      : branding?.brandName ||
        branding?.data?.branding.brandName ||
        branding?.data?.client?.displayName ||
        branding?.data?.tenantSlug ||
        null;
  const effectiveLogoUrl = logoUrl !== undefined ? logoUrl : (branding?.logoUrl ?? null);
  const effectiveColors = resolveEffectiveBrandColors(
    branding?.data?.branding.primaryColor,
    effectiveHidePlatformBrand,
    branding?.data?.branding.darkMode,
  );
  const resolvedLabel =
    label !== undefined ? label : loadingConfig.message?.trim() || undefined;
  const defaultDirectLoginHref = withPortalPrefix(PORTAL_ROUTES.login) || "/login";

  return (
    <BrandPageLoader
      preset={preset ?? loadingConfig.preset ?? DEFAULT_TENANT_LOADING_CONFIG.preset}
      logoUrl={effectiveLogoUrl}
      brandName={effectiveBrandName}
      hidePlatformBrand={effectiveHidePlatformBrand}
      primaryColor={primaryColor !== undefined ? primaryColor : effectiveColors.primaryColor}
      primaryForeground={
        primaryForeground !== undefined ? primaryForeground : effectiveColors.primaryForeground
      }
      label={resolvedLabel}
      timeoutMessage={sdk.common.loadingTimeoutMessage}
      timeoutRetryLabel={sdk.common.loadingRetry}
      timeoutDirectLoginLabel={sdk.common.loadingDirectLogin}
      showTopProgress={
        showTopProgress ??
        loadingConfig.showTopProgress ??
        DEFAULT_TENANT_LOADING_CONFIG.showTopProgress
      }
      onRetry={onRetry ?? reloadCurrentPage}
      directLoginHref={directLoginHref ?? defaultDirectLoginHref}
      {...restProps}
    />
  );
}

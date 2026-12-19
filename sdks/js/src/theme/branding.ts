import type { BrandingConfig, BrandingResponse } from "../types.js";
import { normalizeThemeSpecTokens } from "./tokens.js";

export function mergeBrandingWithFallback(
  server: BrandingResponse | null,
  fallback: BrandingResponse | null,
): BrandingResponse | null {
  if (!server || !fallback) return server ?? fallback;
  const base = fallback.branding as unknown as Record<string, unknown>;
  const branding: Record<string, unknown> = { ...base, ...(server.branding as unknown as Record<string, unknown>) };
  for (const key in branding) {
    const value = branding[key];
    if (value == null || value === "" || (typeof value === "object" && !Object.values(value).some(Boolean))) {
      branding[key] = base[key];
    }
  }
  return { ...server, branding: branding as unknown as BrandingResponse["branding"] };
}

function mergeObjectField<T extends Record<string, unknown>>(
  base: T | null | undefined,
  override: Partial<T> | null | undefined,
): T | null | undefined {
  if (override === undefined) return base;
  if (override === null) return null;
  if (!base) return override as T;
  const merged: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (value !== undefined) merged[key] = value;
  }
  return merged as T;
}

function mergeThemeSpecTokens(
  base: BrandingConfig["theme"] | null | undefined,
  override: Partial<NonNullable<BrandingConfig["theme"]>>,
): NonNullable<BrandingConfig["theme"]> {
  const merged: Record<string, unknown> = { ...(base ?? {}), ...override };
  for (const key of ["color", "colorDark", "layout"] as const) {
    const baseGroup = base?.[key] as Record<string, unknown> | null | undefined;
    const overrideGroup = override[key] as Record<string, unknown> | null | undefined;
    if (baseGroup || overrideGroup) {
      merged[key] = {
        ...(baseGroup ?? {}),
        ...Object.fromEntries(
          Object.entries(overrideGroup ?? {}).filter(([, value]) => value !== undefined && value !== null),
        ),
      };
    }
  }
  return merged as NonNullable<BrandingConfig["theme"]>;
}

function applyBrandingFields(
  source: BrandingConfig,
  override: Partial<BrandingConfig>,
): BrandingConfig {
  const next: BrandingConfig = { ...source };
  for (const [key, value] of Object.entries(override)) {
    if (value === undefined) continue;
    if (key === "theme") {
      if (value === null) {
        next.theme = null;
        continue;
      }
      const normalized = normalizeThemeSpecTokens(value);
      if (!normalized) continue;
      next.theme = mergeThemeSpecTokens(source.theme, normalized);
      continue;
    }
    if (key === "copy" || key === "legalLinks" || key === "loading") {
      (next as unknown as Record<string, unknown>)[key] = mergeObjectField(
        source[key as keyof BrandingConfig] as Record<string, unknown> | null | undefined,
        value as Record<string, unknown> | null | undefined,
      );
    } else {
      (next as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return next;
}

export function applyBrandingOverride(
  base: BrandingResponse | null,
  override?: Partial<BrandingConfig> | null,
): BrandingResponse | null {
  if (!override || Object.keys(override).length === 0) return base;
  if (!base) {
    const next = applyBrandingFields({ hidePlatformBrand: false }, override);
    return {
      mode: "platform",
      tenantId: "",
      tenantSlug: "",
      poolId: "",
      poolSlug: "",
      signupEnabled: false,
      loginUiMode: "hosted",
      client: null,
      branding: next,
    };
  }
  return { ...base, branding: applyBrandingFields(base.branding, override) };
}

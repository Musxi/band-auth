import { describe, expect, it } from "vitest";
import type { BrandingResponseDto } from "@idp/contracts";
import { buildBrandingCssVars } from "../src/html-branding-injector";

function brandingWith(overrides: Record<string, unknown>): BrandingResponseDto {
  return {
    mode: "tenant",
    tenantId: "t1",
    tenantSlug: "t1",
    poolId: "p1",
    poolSlug: "p1",
    signupEnabled: true,
    loginUiMode: "hosted",
    branding: {
      brandName: "Theme Co",
      hidePlatformBrand: true,
      ...overrides,
    },
  } as unknown as BrandingResponseDto;
}

function varsToMap(cssVars: string[]): Record<string, string> {
  return Object.fromEntries(
    cssVars.map((entry) => {
      const idx = entry.indexOf(":");
      return [entry.slice(0, idx), entry.slice(idx + 1)];
    }),
  );
}

describe("edge HTML theme tokens", () => {
  it("keeps legacy primary/radius fallback without explicit theme", () => {
    const vars = varsToMap(
      buildBrandingCssVars(brandingWith({ primaryColor: "#C2410C", borderRadius: "4px" })),
    );
    expect(vars["--primary"]).toBe("#C2410C");
    expect(vars["--idp-primary"]).toBe("#C2410C");
    expect(vars["--radius"]).toBe("4px");
    expect(vars["--idp-radius"]).toBe("4px");
    expect(vars["--background"]).toBeUndefined();
  });

  it("expands shared theme presets and tokens in edge first paint", () => {
    const vars = varsToMap(
      buildBrandingCssVars(
        brandingWith({
          primaryColor: "#C2410C",
          theme: { preset: "dark-terminal", color: { primary: "#0EA5E9" } },
        }),
      ),
    );
    expect(vars["--primary"]).toBe("#0EA5E9");
    expect(vars["--idp-primary"]).toBe("#0EA5E9");
    expect(vars["--background"]).toBe("#0B1120");
    expect(vars["--card"]).toBe("#111827");
    expect(vars["--foreground"]).toBe("#E2E8F0");
    expect(vars["--radius"]).toBe("6px");
    expect(vars["--font-sans"]).toBeTruthy();
    expect(vars["--band-font-sans"]).toBeTruthy();
    expect(vars["--band-control-height"]).toBe("38px");
    expect(vars["--band-shadow-sm"]).toBe("none");
  });

  it("resolves adaptive foreground for explicit dark primary", () => {
    const vars = varsToMap(
      buildBrandingCssVars(
        brandingWith({
          darkMode: "dark",
          theme: { color: { primary: "#0B1120" } },
        }),
      ),
    );
    expect(vars["--primary"]).not.toBe("#0B1120");
    expect(vars["--primary"]).toBe("#9D9482");
    expect(vars["--primary-foreground"]).toBe("#0B1120");
  });
});

import * as React from "react";
import { cn } from "./utils.ts";

export type BrandSub = "api" | "auth" | "feed";
export type BrandTheme = "light" | "dark" | "auto";
export type BrandMarkVariant = BrandTheme;

export interface BrandMarkProps {
  sub?: BrandSub;
  size?: number;
  theme?: BrandTheme;
  /** @deprecated 请使用 theme，保留以向后兼容 */
  variant?: BrandTheme;
  className?: string;
  title?: string;
}

export interface BrandLogoProps {
  sub?: BrandSub;
  size?: number;
  /** @deprecated 请使用 size，保留以向后兼容 */
  height?: number;
  theme?: BrandTheme;
  /** @deprecated 请使用 theme，保留以向后兼容 */
  variant?: BrandTheme;
  className?: string;
  title?: string;
}

export interface BandAuthMarkProps {
  size?: number;
  className?: string;
  theme?: BrandTheme;
  variant?: BrandTheme;
  title?: string;
}

export interface BandAuthLogoProps {
  height?: number;
  size?: number;
  className?: string;
  theme?: BrandTheme;
  variant?: BrandTheme;
  title?: string;
}

interface BrandPalette {
  outer: string;
  cabin: string;
  upperText: string;
  bandText: string;
  lockupAccent: string;
  lockupDomain: string;
}

const BRAND_PALETTES: Record<BrandSub, Record<"light" | "dark", BrandPalette>> = {
  api: {
    light: {
      outer: "#1D4ED8",
      cabin: "#FFFFFF",
      upperText: "#1D4ED8",
      bandText: "#FFFFFF",
      lockupAccent: "#1D4ED8",
      lockupDomain: "#0F172A",
    },
    dark: {
      outer: "#3B82F6",
      cabin: "#0B1120",
      upperText: "#93C5FD",
      bandText: "#FFFFFF",
      lockupAccent: "#93C5FD",
      lockupDomain: "#FFFFFF",
    },
  },
  auth: {
    light: {
      outer: "#0F766E",
      cabin: "#FFFFFF",
      upperText: "#0F766E",
      bandText: "#FFFFFF",
      lockupAccent: "#0F766E",
      lockupDomain: "#0F172A",
    },
    dark: {
      outer: "#14B8A6",
      cabin: "#0B1120",
      upperText: "#5EEAD4",
      bandText: "#FFFFFF",
      lockupAccent: "#5EEAD4",
      lockupDomain: "#FFFFFF",
    },
  },
  feed: {
    light: {
      outer: "#C2410C",
      cabin: "#FFFFFF",
      upperText: "#C2410C",
      bandText: "#FFFFFF",
      lockupAccent: "#C2410C",
      lockupDomain: "#0F172A",
    },
    dark: {
      outer: "#F97316",
      cabin: "#0B1120",
      upperText: "#FDBA74",
      bandText: "#FFFFFF",
      lockupAccent: "#FDBA74",
      lockupDomain: "#FFFFFF",
    },
  },
};

const BADGE_OUTER_PATH =
  "M52 24 H204 A28 28 0 0 1 232 52 V204 A28 28 0 0 1 204 232 H52 A28 28 0 0 1 24 204 V52 A28 28 0 0 1 52 24 Z";

const BADGE_UPPER_CABIN_PATH =
  "M52 31.5 H204 A20.5 20.5 0 0 1 224.5 52 V124 L145.42 144.49 Q128 149 110.58 144.49 L31.5 124 V52 A20.5 20.5 0 0 1 52 31.5 Z";

const BADGE_BAND_TEXT_PATH =
  "M 45.38 155.5 H 54.58 V 174.78 A 18.9 18.9 0 1 1 54.58 207.22 V 209 H 45.38 Z M 64.28 181.3 A 9.7 9.7 0 1 0 64.28 200.7 A 9.7 9.7 0 1 0 64.28 181.3 Z M 126.53 173 V 209 H 117.33 V 207.22 A 18.9 18.9 0 1 1 117.33 174.78 V 173 Z M 107.63 181.3 A 9.7 9.7 0 1 0 107.63 200.7 A 9.7 9.7 0 1 0 107.63 181.3 Z M 133.04 173 H 142.24 V 173.85 A 16.63 16.63 0 0 1 166.3 188.73 V 209 H 157.1 V 188.73 A 7.43 7.43 0 0 0 142.24 188.73 V 209 H 133.04 Z M 210.61 155.5 V 209 H 201.41 V 207.22 A 18.9 18.9 0 1 1 201.41 174.78 V 155.5 Z M 191.71 181.3 A 9.7 9.7 0 1 0 191.71 200.7 A 9.7 9.7 0 1 0 191.71 181.3 Z";

const BADGE_SUB_TEXT_PATHS: Record<BrandSub, string> = {
  api: "M 116.76 62 V 98 H 108.56 V 95.58 A 18.9 18.9 0 1 1 108.56 64.42 V 62 Z M 97.86 69.3 A 10.7 10.7 0 1 0 97.86 90.7 A 10.7 10.7 0 1 0 97.86 69.3 Z M 122.61 62 H 130.81 V 64.42 A 18.9 18.9 0 1 1 130.81 95.58 V 109 H 122.61 Z M 141.51 69.3 A 10.7 10.7 0 1 0 141.51 90.7 A 10.7 10.7 0 1 0 141.51 69.3 Z M 168.83 62 H 177.03 V 98 H 168.83 Z M 172.93 46.82 A 4.59 4.59 0 1 1 172.93 56 A 4.59 4.59 0 1 1 172.93 46.82 Z",
  auth: "M 95.38 62 V 98 H 87.18 V 95.58 A 18.9 18.9 0 1 1 87.18 64.42 V 62 Z M 76.48 69.3 A 10.7 10.7 0 1 0 76.48 90.7 A 10.7 10.7 0 1 0 76.48 69.3 Z M 100.58 62 H 108.78 V 82.27 A 8.43 8.43 0 0 0 125.64 82.27 V 62 H 133.84 V 98 H 125.64 V 96.6 A 16.63 16.63 0 0 1 100.58 82.27 Z M 144.52 50.84 H 152.72 V 62 H 160.74 V 69.22 H 152.72 V 82.68 A 8.02 8.02 0 0 0 160.74 90.7 V 98.9 A 16.22 16.22 0 0 1 144.52 82.68 V 69.22 H 138.62 V 62 H 144.52 Z M 165.16 44 H 173.36 V 63.4 A 16.63 16.63 0 0 1 198.42 77.73 V 98 H 190.22 V 77.73 A 8.43 8.43 0 0 0 173.36 77.73 V 98 H 165.16 Z",
  feed: "M 76.5 43.1 V 51.3 A 7.79 7.79 0 0 0 68.7 59.09 V 62 H 76.5 V 69.22 H 68.7 V 98 H 60.5 V 69.22 H 54.92 V 62 H 60.5 V 59.09 A 15.99 15.99 0 0 1 76.5 43.1 Z M 117.34 83.53 H 88.67 A 10.7 10.7 0 0 0 107.2 86.59 L 113.66 91.64 A 18.9 18.9 0 1 1 117.34 83.53 Z M 108.88 76.48 A 10.7 10.7 0 0 0 88.67 76.48 Z M 159.05 83.53 H 130.38 A 10.7 10.7 0 0 0 148.91 86.59 L 155.37 91.64 A 18.9 18.9 0 1 1 159.05 83.53 Z M 150.57 76.48 A 10.7 10.7 0 0 0 130.38 76.48 Z M 201.07 44 V 98 H 192.88 V 95.58 A 18.9 18.9 0 1 1 192.88 64.42 V 44 Z M 182.18 69.3 A 10.7 10.7 0 1 0 182.18 90.7 A 10.7 10.7 0 1 0 182.18 69.3 Z",
};

const SMALL_INNER_CABIN_PATH =
  "M58 28 H198 A30 30 0 0 1 228 58 V150 A30 30 0 0 1 198 180 H58 A30 30 0 0 1 28 150 V58 A30 30 0 0 1 58 28 Z";

const SMALL_FRAME_PATH =
  "M58 24 H198 A34 34 0 0 1 232 58 V198 A34 34 0 0 1 198 232 H58 A34 34 0 0 1 24 198 V58 A34 34 0 0 1 58 24 Z M58 36 H198 A22 22 0 0 1 220 58 V146 L145.22 168.76 Q128 174 110.78 168.76 L36 146 V58 A22 22 0 0 1 58 36 Z";

const SMALL_GLYPH_PATHS: Record<
  BrandSub,
  { d: string; fillRule?: "evenodd" }
> = {
  api: {
    d: "M92 54 H112 A8 8 0 0 1 120 62 V82 A8 8 0 0 1 112 90 H92 A8 8 0 0 1 84 82 V62 A8 8 0 0 1 92 54 Z M144 54 H164 A8 8 0 0 1 172 62 V82 A8 8 0 0 1 164 90 H144 A8 8 0 0 1 136 82 V62 A8 8 0 0 1 144 54 Z M92 106 H112 A8 8 0 0 1 120 114 V134 A8 8 0 0 1 112 142 H92 A8 8 0 0 1 84 134 V114 A8 8 0 0 1 92 106 Z M144 106 H164 A8 8 0 0 1 172 114 V134 A8 8 0 0 1 164 142 H144 A8 8 0 0 1 136 134 V114 A8 8 0 0 1 144 106 Z",
  },
  auth: {
    d: "M96 92 H98 V78 A30 30 0 0 1 158 78 V92 H160 A12 12 0 0 1 172 104 V136 A12 12 0 0 1 160 148 H96 A12 12 0 0 1 84 136 V104 A12 12 0 0 1 96 92 Z M116 92 V78 A12 12 0 0 1 140 78 V92 Z M123 121.48 A9 9 0 1 1 133 121.48 V136 H123 Z",
    fillRule: "evenodd",
  },
  feed: {
    d: "M95 120 A11 11 0 1 1 95 142 A11 11 0 1 1 95 120 Z M95 105 A9 9 0 0 1 95 87 A44 44 0 0 1 139 131 A9 9 0 0 1 121 131 A26 26 0 0 0 95 105 Z M95 72 A9 9 0 0 1 95 54 A77 77 0 0 1 172 131 A9 9 0 0 1 154 131 A59 59 0 0 0 95 72 Z",
  },
};

function resolveBrandHost(sub: BrandSub): string {
  return sub === "api" ? "api.band" : `${sub}.api.band`;
}

function StandardSymbolPaths({
  sub,
  mode,
}: {
  sub: BrandSub;
  mode: "light" | "dark";
}) {
  const palette = BRAND_PALETTES[sub][mode];
  return (
    <>
      <path fill={palette.outer} d={BADGE_OUTER_PATH} />
      <path fill={palette.cabin} d={BADGE_UPPER_CABIN_PATH} />
      <path
        fill={palette.upperText}
        fillRule="evenodd"
        d={BADGE_SUB_TEXT_PATHS[sub]}
      />
      <path
        fill={palette.bandText}
        fillRule="evenodd"
        d={BADGE_BAND_TEXT_PATH}
      />
    </>
  );
}

function SmallSymbolPaths({
  sub,
  mode,
}: {
  sub: BrandSub;
  mode: "light" | "dark";
}) {
  const palette = BRAND_PALETTES[sub][mode];
  const glyph = SMALL_GLYPH_PATHS[sub];
  return (
    <>
      <path fill={palette.cabin} d={SMALL_INNER_CABIN_PATH} />
      <path fill={palette.outer} fillRule="evenodd" d={SMALL_FRAME_PATH} />
      <path
        fill={palette.upperText}
        fillRule={glyph.fillRule}
        d={glyph.d}
      />
    </>
  );
}

/**
 * api.band 家族通用方形双舱徽章矢量组件（无 `<text>`，支持 `api` / `auth` / `feed` 多子品牌与浅色/暗黑切换）。
 * 当 `size < 32` 时自动切换为 `symbol-small` 简化图形母版以保证极小尺寸下的识别清晰度。
 */
export function BrandMark({
  sub = "api",
  size = 32,
  theme,
  variant,
  className,
  title,
}: BrandMarkProps) {
  const titleId = React.useId();
  const resolvedTheme: BrandTheme = theme ?? variant ?? "auto";
  const resolvedTitle = title ?? resolveBrandHost(sub);
  const useSmallMaster = size < 32;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 256 256"
      width={size}
      height={size}
      role="img"
      aria-labelledby={resolvedTitle ? titleId : undefined}
      aria-hidden={resolvedTitle ? undefined : true}
      data-slot="brand-mark"
      data-brand-sub={sub}
      data-master={useSmallMaster ? "small" : "standard"}
      className={cn("shrink-0", className)}
    >
      {resolvedTitle && <title id={titleId}>{resolvedTitle}</title>}
      {resolvedTheme !== "dark" && (
        <g className={resolvedTheme === "auto" ? "dark:hidden" : undefined}>
          {useSmallMaster ? (
            <SmallSymbolPaths sub={sub} mode="light" />
          ) : (
            <StandardSymbolPaths sub={sub} mode="light" />
          )}
        </g>
      )}
      {resolvedTheme !== "light" && (
        <g
          className={resolvedTheme === "auto" ? "hidden dark:block" : undefined}
        >
          {useSmallMaster ? (
            <SmallSymbolPaths sub={sub} mode="dark" />
          ) : (
            <StandardSymbolPaths sub={sub} mode="dark" />
          )}
        </g>
      )}
    </svg>
  );
}

function BrandWordmarkText({
  sub,
  mode,
  fontSize,
}: {
  sub: BrandSub;
  mode: "light" | "dark";
  fontSize: number;
}) {
  const palette = BRAND_PALETTES[sub][mode];
  const host = resolveBrandHost(sub);
  const suffix = host.slice(sub.length);

  return (
    <span
      className="font-semibold tracking-tight leading-none select-none"
      style={{ fontSize: `${fontSize}px`, fontFamily: "var(--font-display)" }}
    >
      <span style={{ color: palette.lockupAccent }}>{sub}</span>
      <span style={{ color: palette.lockupDomain }}>{suffix}</span>
    </span>
  );
}

/**
 * api.band 家族通用横版品牌锁标（`BrandMark` + 参数化域名排版，支持浅色/暗黑切换）。
 */
export function BrandLogo({
  sub = "api",
  size,
  height,
  theme,
  variant,
  className,
  title,
}: BrandLogoProps) {
  const resolvedTheme: BrandTheme = theme ?? variant ?? "auto";
  const resolvedSize = size ?? height ?? 32;
  const host = resolveBrandHost(sub);
  const resolvedTitle = title ?? host;
  const fontSize = Math.max(13, Math.round(resolvedSize * 0.52));

  return (
    <span
      data-slot="brand-logo"
      data-brand-sub={sub}
      aria-label={resolvedTitle}
      className={cn("inline-flex shrink-0 items-center gap-2", className)}
    >
      <BrandMark
        sub={sub}
        size={resolvedSize}
        theme={resolvedTheme}
        title=""
      />
      {resolvedTheme !== "dark" && (
        <span
          aria-hidden="true"
          className={resolvedTheme === "auto" ? "dark:hidden" : undefined}
        >
          <BrandWordmarkText sub={sub} mode="light" fontSize={fontSize} />
        </span>
      )}
      {resolvedTheme !== "light" && (
        <span
          aria-hidden="true"
          className={
            resolvedTheme === "auto" ? "hidden dark:inline" : undefined
          }
        >
          <BrandWordmarkText sub={sub} mode="dark" fontSize={fontSize} />
        </span>
      )}
    </span>
  );
}

/**
 * Band Auth 方形双舱徽章矢量组件（`BrandMark sub="auth"` 向后兼容别名）。
 */
export function BandAuthMark({
  size = 32,
  className,
  theme,
  variant = "auto",
  title = "Band Auth",
}: BandAuthMarkProps) {
  return (
    <BrandMark
      sub="auth"
      size={size}
      theme={theme ?? variant}
      className={className}
      title={title}
    />
  );
}

/**
 * Band Auth 横版品牌锁标（`BrandLogo sub="auth"` 向后兼容别名）。
 */
export function BandAuthLogo({
  height,
  size,
  className,
  theme,
  variant = "auto",
  title = resolveBrandHost("auth"),
}: BandAuthLogoProps) {
  return (
    <BrandLogo
      sub="auth"
      size={size ?? height ?? 32}
      theme={theme ?? variant}
      className={className}
      title={title}
    />
  );
}

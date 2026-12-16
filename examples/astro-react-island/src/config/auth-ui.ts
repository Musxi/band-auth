import {
  normalizeThemeSpecV1,
  type AccountViewCard,
  type BandAuthCapabilities,
  type BandAuthLocalizationOverrides,
  type BandAuthProviderProps,
  type ThemeSpecMode,
  type ThemeSpecV1,
} from "@band-auth/react";

/** 宿主后台可配置的主题来源：只保存 ThemeSpec v1 约束内的令牌，不直接暴露 CSS 或任意字体栈 */
export interface HostThemeConfig {
  mode: ThemeSpecMode;
  tokens: Omit<ThemeSpecV1, "schemaVersion" | "mode">;
}

export interface ResolvedThemeSpec {
  tokens: ThemeSpecV1;
  mode: ThemeSpecMode;
}

/** 宿主配置 → ThemeSpec v1 适配器：统一归一化后再交给 SDK，非法配置在接入期即失败 */
export function toThemeSpec(config: HostThemeConfig): ResolvedThemeSpec {
  const normalized = normalizeThemeSpecV1({ schemaVersion: 1, ...config.tokens });
  if (!normalized) throw new Error("HostThemeConfig 不符合 ThemeSpec v1（检查颜色 #RRGGBB / 4 KiB 上限）");
  return { tokens: normalized, mode: normalized.mode ?? config.mode };
}

export interface HostAuthUiConfig {
  locale: "zh-CN" | "en-US";
  branding: Omit<NonNullable<BandAuthProviderProps["brandingOverride"]>, "theme">;
  theme: HostThemeConfig;
  localization: BandAuthLocalizationOverrides;
  hiddenCards: readonly AccountViewCard[];
  capabilities?: Partial<BandAuthCapabilities>;
}

// 由宿主后台在构建期或服务端渲染时读取，修改配置即可替换主题与文案，无需改 SDK。
export const hostAuthUiConfig: HostAuthUiConfig = {
  locale: "zh-CN",
  branding: {
    brandName: "Example Cloud",
    logoUrl: "/brand/logo.svg",
    hidePlatformBrand: true,
    darkMode: "auto",
    copy: {
      loginTitle: "登录 Example Cloud",
      loginSubtitle: "使用你的 Example Cloud 账号继续",
      footerText: "© Example Cloud",
    },
  },
  theme: {
    mode: "auto",
    tokens: {
      color: {
        primary: "#2563EB",
        background: "#F8FAFC",
        surface: "#FFFFFF",
        foreground: "#0F172A",
        muted: "#64748B",
        border: "#E2E8F0",
        ring: "#2563EB",
        danger: "#BE123C",
        success: "#047857",
        warning: "#854D0E",
      },
      colorDark: {
        primary: "#60A5FA",
        background: "#0B1120",
        surface: "#111827",
        foreground: "#E2E8F0",
        muted: "#94A3B8",
        border: "#1E293B",
        ring: "#60A5FA",
        danger: "#FB7185",
        success: "#34D399",
        warning: "#FBBF24",
      },
      radius: "10px",
      font: "system",
      density: "comfortable",
      shadow: "soft",
      layout: {
        controlHeight: "40px",
        fontSize: "14px",
        spacing: "0.75rem",
        maxWidth: "56rem",
      },
    },
  },
  localization: {
    providers: {
      google: "企业邮箱",
      github: "代码托管",
    },
    errors: {
      invalid_credentials: "邮箱或密码不正确",
      rate_limited: "操作过于频繁，请稍后再试",
    },
    account: {
      navSecurity: "安全设置",
    },
  },
  hiddenCards: ["passkeys", "apiKeys", "deleteAccount"],
  capabilities: {
    passkey: false,
  },
};

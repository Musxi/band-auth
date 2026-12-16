import { Input, Label } from "@idp/ui";
import type {
  TenantThemeColorTokens,
  TenantThemeDensity,
  TenantThemeFont,
  TenantThemeLayoutTokens,
  TenantThemeShadow,
  TenantThemeTokens,
} from "@band-auth/js/theme";
import { BRANDING_THEME_PRESETS, type BrandingThemePreset } from "./branding-presets";

const SELECT_CLS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

const COLOR_FIELDS: ReadonlyArray<{ key: keyof TenantThemeColorTokens; label: string; placeholder: string }> = [
  { key: "background", label: "背景色", placeholder: "#F8FAFC" },
  { key: "surface", label: "卡片表面色", placeholder: "#FFFFFF" },
  { key: "foreground", label: "前景文字色", placeholder: "#0F172A" },
  { key: "muted", label: "次要文字色", placeholder: "#64748B" },
  { key: "border", label: "边框色", placeholder: "#E2E8F0" },
  { key: "danger", label: "危险色", placeholder: "#BE123C" },
  { key: "success", label: "成功色", placeholder: "#047857" },
];

const DARK_COLOR_FIELDS: ReadonlyArray<{ key: keyof TenantThemeColorTokens; label: string; placeholder: string }> = [
  { key: "primary", label: "深色主色", placeholder: "#38BDF8" },
  ...COLOR_FIELDS.map((field) => ({ ...field, label: `深色${field.label}` })),
];

const LAYOUT_FIELDS: ReadonlyArray<{ key: keyof TenantThemeLayoutTokens; label: string; placeholder: string }> = [
  { key: "controlHeight", label: "控件高度", placeholder: "40px" },
  { key: "fontSize", label: "基础字号", placeholder: "14px" },
  { key: "spacing", label: "基础间距", placeholder: "8px" },
  { key: "maxWidth", label: "卡片最大宽度", placeholder: "420px" },
];

export interface BrandingThemeSectionProps {
  theme: TenantThemeTokens;
  activePresetId: BrandingThemePreset["id"] | null;
  disabled: boolean;
  onApplyPreset: (preset: BrandingThemePreset) => void;
  onChange: (theme: TenantThemeTokens) => void;
}

function withColor(theme: TenantThemeTokens, key: keyof TenantThemeColorTokens, value: string): TenantThemeTokens {
  const color = { ...(theme.color ?? {}), [key]: value.trim() || null };
  return { ...theme, color };
}

/** 共享主题令牌编辑区：预设一键应用 + 细粒度颜色/圆角/字体/密度/阴影覆盖 + v2 深色色板/自定义字体栈/布局令牌。 */
export function BrandingThemeSection({ theme, activePresetId, disabled, onApplyPreset, onChange }: BrandingThemeSectionProps) {
  const setColor = (key: keyof TenantThemeColorTokens, value: string) => onChange(withColor(theme, key, value));
  const setDarkColor = (key: keyof TenantThemeColorTokens, value: string) =>
    onChange({ ...theme, colorDark: { ...(theme.colorDark ?? {}), [key]: value.trim() || null } });
  const setLayout = (key: keyof TenantThemeLayoutTokens, value: string) =>
    onChange({ ...theme, layout: { ...(theme.layout ?? {}), [key]: value.trim() || null } });
  const setFontStack = (key: "fontFamily" | "fontFamilyMono", value: string) =>
    onChange({ ...theme, [key]: value.trim() || null });
  return (
    <div className="space-y-3 rounded-lg border border-border/70 bg-[var(--surface-header)] p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-xs font-medium text-foreground">统一主题令牌</div>
          <p className="text-xs text-muted-foreground">
            预设与颜色、圆角、字体、密度、阴影由门户、React 与 Web 弹窗共享解析；不覆盖品牌名称、Logo 与文案。
          </p>
        </div>
      </div>
      <div role="radiogroup" aria-label="视觉主题预设" className="grid gap-2 sm:grid-cols-2">
        {BRANDING_THEME_PRESETS.map((preset) => {
          const selected = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={disabled}
              onClick={() => onApplyPreset(preset)}
              className={`rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
                selected
                  ? "border-primary bg-background text-foreground"
                  : "border-border/70 bg-background/70 text-foreground hover:border-border hover:bg-background"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium">
                  <span className="inline-flex items-center gap-0.5" aria-hidden="true">
                    {preset.swatches.map((hex, idx) => (
                      <span
                        key={`${preset.id}-${idx}`}
                        className="h-3 w-3 rounded-sm border border-border/80"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </span>
                  <span>{preset.name}</span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {preset.borderRadius} · {preset.darkMode}
                </span>
              </div>
              <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{preset.description}</p>
            </button>
          );
        })}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {COLOR_FIELDS.map((field) => (
          <div key={field.key} className="space-y-1.5">
            <Label htmlFor={`branding-theme-color-${field.key}`}>{field.label}</Label>
            <Input
              id={`branding-theme-color-${field.key}`}
              value={theme.color?.[field.key] ?? ""}
              onChange={(e) => setColor(field.key, e.target.value)}
              placeholder={field.placeholder}
              disabled={disabled}
            />
          </div>
        ))}
        <div className="space-y-1.5">
          <Label htmlFor="branding-theme-font">字体</Label>
          <select
            id="branding-theme-font"
            className={SELECT_CLS}
            value={theme.font ?? "system"}
            onChange={(e) => onChange({ ...theme, font: e.target.value as TenantThemeFont })}
            disabled={disabled}
          >
            <option value="system">system（系统默认）</option>
            <option value="serif">serif（衬线）</option>
            <option value="rounded">rounded（圆润）</option>
            <option value="mono">mono（等宽）</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="branding-theme-density">控件密度</Label>
          <select
            id="branding-theme-density"
            className={SELECT_CLS}
            value={theme.density ?? "comfortable"}
            onChange={(e) => onChange({ ...theme, density: e.target.value as TenantThemeDensity })}
            disabled={disabled}
          >
            <option value="comfortable">comfortable（44px）</option>
            <option value="compact">compact（38px）</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="branding-theme-shadow">阴影</Label>
          <select
            id="branding-theme-shadow"
            className={SELECT_CLS}
            value={theme.shadow ?? "soft"}
            onChange={(e) => onChange({ ...theme, shadow: e.target.value as TenantThemeShadow })}
            disabled={disabled}
          >
            <option value="soft">soft（柔和）</option>
            <option value="elevated">elevated（立体）</option>
            <option value="none">none（无阴影）</option>
          </select>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="branding-theme-font-family">自定义正文字体栈（可选）</Label>
          <Input
            id="branding-theme-font-family"
            value={theme.fontFamily ?? ""}
            onChange={(e) => setFontStack("fontFamily", e.target.value)}
            placeholder='Inter, "PingFang SC", sans-serif'
            maxLength={200}
            disabled={disabled}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="branding-theme-font-mono">自定义等宽字体栈（可选）</Label>
          <Input
            id="branding-theme-font-mono"
            value={theme.fontFamilyMono ?? ""}
            onChange={(e) => setFontStack("fontFamilyMono", e.target.value)}
            placeholder='"JetBrains Mono", Menlo, monospace'
            maxLength={200}
            disabled={disabled}
          />
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">
        字体栈优先于上方字体枚举，用于与本站字体保持一致；上限 200 字符，禁止括号/分号/url 等注入语法。
      </p>

      <div className="grid gap-3 sm:grid-cols-2">
        {LAYOUT_FIELDS.map((field) => (
          <div key={field.key} className="space-y-1.5">
            <Label htmlFor={`branding-theme-layout-${field.key}`}>{field.label}</Label>
            <Input
              id={`branding-theme-layout-${field.key}`}
              value={theme.layout?.[field.key] ?? ""}
              onChange={(e) => setLayout(field.key, e.target.value)}
              placeholder={field.placeholder}
              disabled={disabled}
            />
          </div>
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        布局令牌覆盖控件高度/字号/间距/卡片宽度，仅支持 0 或 px/rem/em/% 长度值，让内嵌界面与本站尺寸一致。
      </p>

      <details className="rounded-md border border-border/70 bg-background/60 p-2.5">
        <summary className="cursor-pointer text-xs font-medium text-foreground">
          深色模式独立色板（可选，缺省由亮色/预设推导）
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {DARK_COLOR_FIELDS.map((field) => (
            <div key={field.key} className="space-y-1.5">
              <Label htmlFor={`branding-theme-dark-${field.key}`}>{field.label}</Label>
              <Input
                id={`branding-theme-dark-${field.key}`}
                value={theme.colorDark?.[field.key] ?? ""}
                onChange={(e) => setDarkColor(field.key, e.target.value)}
                placeholder={field.placeholder}
                disabled={disabled}
              />
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}
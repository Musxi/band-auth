import { useCallback, useEffect, useMemo, useState } from "react";
import { Palette, RotateCcw, Save } from "lucide-react";
import { Badge, Button, Input, Label, PanelHeader, Switch } from "@idp/ui";
import {
  DEFAULT_TENANT_LOADING_CONFIG,
  LOADING_GUARDRAILS,
  normalizeTenantLoadingConfig,
  sanitizeTenantLoadingMessage,
  type TenantBrandingDarkMode,
  type TenantLoadingConfig,
} from "@idp/contracts";
import {
  adminApi,
  type SiteItem,
  type TenantBrandingPatch,
  type TenantListItem,
  type UserPoolItem,
} from "@/lib/admin-auth";
import {
  LOADING_PRESET_OPTIONS,
  RECOMMENDED_LOADING_MESSAGES,
  matchBrandingThemePresetId,
  type BrandingThemePreset,
} from "./branding-presets";
import { BrandingThemeSection } from "./branding-theme-section";
import { resolveThemeCssVariables, type TenantThemeTokens } from "@band-auth/js/theme";
import {
  BrandingPreviewCard,
  buildBrandingPreviewConfig,
  type BrandingPreviewFormInput,
} from "./branding-preview-card";

export interface BrandingEditorPanelProps {
  tenant: TenantListItem;
  pools: UserPoolItem[];
  sites: SiteItem[];
  canManageTenant: boolean;
  onNotice?: (message: string) => void;
  onBrandingSaved?: () => void;
}

interface BrandingFormState extends BrandingPreviewFormInput {
  signUpTitle: string; signUpSubtitle: string;
  forgotPasswordTitle: string; forgotPasswordSubtitle: string;
  resetPasswordTitle: string; resetPasswordSubtitle: string;
  verifyEmailTitle: string; verifyEmailSubtitle: string;
  faviconUrl: string;
  darkMode: TenantBrandingDarkMode;
  customCss: string;
  theme: TenantThemeTokens;
}

const EMPTY_FORM: BrandingFormState = {
  brandName: "", logoUrl: "", darkLogoUrl: "", faviconUrl: "", primaryColor: "",
  borderRadius: "", darkMode: "auto", loginTitle: "", loginSubtitle: "", footerText: "",
  signUpTitle: "", signUpSubtitle: "",
  forgotPasswordTitle: "", forgotPasswordSubtitle: "", resetPasswordTitle: "", resetPasswordSubtitle: "",
  verifyEmailTitle: "", verifyEmailSubtitle: "",
  termsUrl: "", privacyUrl: "", hidePlatformBrand: false, customCss: "", theme: {},
  loadingPreset: DEFAULT_TENANT_LOADING_CONFIG.preset, loadingMessage: "",
  loadingShowTopProgress: DEFAULT_TENANT_LOADING_CONFIG.showTopProgress,
};

type TextFieldKey = Exclude<
  keyof BrandingFormState,
  "primaryColor" | "darkMode" | "hidePlatformBrand" | "customCss" | "theme" | "loadingPreset" | "loadingMessage" | "loadingShowTopProgress"
>;

const EXTRA_TEXT_FIELDS: Array<{ key: TextFieldKey; label: string; placeholder: string }> = [
  { key: "brandName", label: "品牌名称", placeholder: "例如：星辰开发者中心" },
  { key: "borderRadius", label: "卡片/按钮圆角", placeholder: "8px 或 0.75rem" },
  { key: "logoUrl", label: "浅色 Logo URL", placeholder: "https://cdn.example.com/logo.svg" },
  { key: "darkLogoUrl", label: "深色 Logo URL（可选）", placeholder: "https://cdn.example.com/logo-dark.svg" },
  { key: "faviconUrl", label: "Favicon 图标 URL", placeholder: "https://cdn.example.com/favicon.ico" },
  { key: "loginTitle", label: "登录卡主标题", placeholder: "欢迎登录" },
  { key: "loginSubtitle", label: "登录卡副标题", placeholder: "使用您的账号继续访问" },
  ...([
    ["signUpTitle", "注册页主标题"], ["signUpSubtitle", "注册页副标题"],
    ["forgotPasswordTitle", "找回密码主标题"], ["forgotPasswordSubtitle", "找回密码副标题"],
    ["resetPasswordTitle", "重置密码主标题"], ["resetPasswordSubtitle", "重置密码副标题"],
    ["verifyEmailTitle", "邮箱验证主标题"], ["verifyEmailSubtitle", "邮箱验证副标题"],
  ] as const).map(([key, label]) => ({ key, label, placeholder: "留空使用多语言默认文案" })),
  { key: "footerText", label: "页脚辅助文案", placeholder: "© 2026 示例团队" },
  { key: "termsUrl", label: "服务条款 URL", placeholder: "https://example.com/terms" },
  { key: "privacyUrl", label: "隐私政策 URL", placeholder: "https://example.com/privacy" },
];

const SELECT_CLS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function patchToForm(
  patch: TenantBrandingPatch | null | undefined,
  inheritedLoading?: TenantLoadingConfig | Partial<TenantLoadingConfig> | null,
): BrandingFormState {
  const lc = normalizeTenantLoadingConfig(patch?.loading ?? inheritedLoading);
  const base = { ...EMPTY_FORM, loadingPreset: lc.preset, loadingMessage: lc.message ?? "", loadingShowTopProgress: lc.showTopProgress };
  if (!patch) return base;
  return {
    ...base,
    brandName: patch.brandName ?? "", logoUrl: patch.logoUrl ?? "", darkLogoUrl: patch.darkLogoUrl ?? "",
    faviconUrl: patch.faviconUrl ?? "", primaryColor: patch.primaryColor ?? "", borderRadius: patch.borderRadius ?? "",
    darkMode: patch.darkMode ?? "auto", loginTitle: patch.copy?.loginTitle ?? "",
    loginSubtitle: patch.copy?.loginSubtitle ?? "", footerText: patch.copy?.footerText ?? "",
    signUpTitle: patch.copy?.signUpTitle ?? "", signUpSubtitle: patch.copy?.signUpSubtitle ?? "",
    forgotPasswordTitle: patch.copy?.forgotPasswordTitle ?? "", forgotPasswordSubtitle: patch.copy?.forgotPasswordSubtitle ?? "",
    resetPasswordTitle: patch.copy?.resetPasswordTitle ?? "", resetPasswordSubtitle: patch.copy?.resetPasswordSubtitle ?? "",
    verifyEmailTitle: patch.copy?.verifyEmailTitle ?? "", verifyEmailSubtitle: patch.copy?.verifyEmailSubtitle ?? "",
    termsUrl: patch.legalLinks?.termsUrl ?? "", privacyUrl: patch.legalLinks?.privacyUrl ?? "",
    hidePlatformBrand: Boolean(patch.hidePlatformBrand), customCss: patch.customCss ?? "",
    theme: patch.theme ?? {},
  };
}

const nullableTrim = (v: string) => v.trim() || null;
const undefinedTrim = (v: string) => v.trim() || undefined;

function formToPatch(form: BrandingFormState): TenantBrandingPatch {
  const hasTheme = Boolean(
    form.theme.preset || form.theme.radius || form.theme.font || form.theme.density || form.theme.shadow ||
    Object.values(form.theme.color ?? {}).some((value) => typeof value === "string" && value.trim()),
  );
  return {
    brandName: nullableTrim(form.brandName), logoUrl: nullableTrim(form.logoUrl),
    darkLogoUrl: nullableTrim(form.darkLogoUrl), faviconUrl: nullableTrim(form.faviconUrl),
    primaryColor: nullableTrim(form.primaryColor), borderRadius: nullableTrim(form.borderRadius),
    darkMode: form.darkMode, hidePlatformBrand: form.hidePlatformBrand, customCss: nullableTrim(form.customCss),
    copy: {
      loginTitle: undefinedTrim(form.loginTitle),
      loginSubtitle: undefinedTrim(form.loginSubtitle),
      signUpTitle: undefinedTrim(form.signUpTitle), signUpSubtitle: undefinedTrim(form.signUpSubtitle),
      forgotPasswordTitle: undefinedTrim(form.forgotPasswordTitle), forgotPasswordSubtitle: undefinedTrim(form.forgotPasswordSubtitle),
      resetPasswordTitle: undefinedTrim(form.resetPasswordTitle), resetPasswordSubtitle: undefinedTrim(form.resetPasswordSubtitle),
      verifyEmailTitle: undefinedTrim(form.verifyEmailTitle), verifyEmailSubtitle: undefinedTrim(form.verifyEmailSubtitle),
      footerText: undefinedTrim(form.footerText),
    },
    legalLinks: { termsUrl: nullableTrim(form.termsUrl), privacyUrl: nullableTrim(form.privacyUrl) },
    loading: { preset: form.loadingPreset, message: sanitizeTenantLoadingMessage(form.loadingMessage), showTopProgress: form.loadingShowTopProgress },
    theme: hasTheme ? form.theme : null,
  };
}

function resolveColorPickerHex(color: string): string {
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "#1E293B";
}

/** 租户用户池 / 应用站点品牌白标可视化编辑器（左侧表单含鉴权等待态配置 + 右侧多态预览卡）。 */
export function BrandingEditorPanel({
  tenant,
  pools,
  sites,
  canManageTenant,
  onNotice,
  onBrandingSaved,
}: BrandingEditorPanelProps) {
  const canWrite = canManageTenant && tenant.status !== "deleted";
  const [targetType, setTargetType] = useState<"pool" | "site">("pool");
  const [selectedPoolId, setSelectedPoolId] = useState("");
  const [selectedSiteId, setSelectedSiteId] = useState("");
  const [form, setForm] = useState<BrandingFormState>(EMPTY_FORM);
  const [poolBaseBranding, setPoolBaseBranding] = useState<TenantBrandingPatch | null>(null);
  const [hasStoredOverride, setHasStoredOverride] = useState(false);
  const [previewDark, setPreviewDark] = useState(false);
  const [logoLoadError, setLogoLoadError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setSelectedPoolId((prev) =>
      pools.length === 0
        ? ""
        : prev && pools.some((p) => p.id === prev)
          ? prev
          : (pools.find((p) => p.isDefault)?.id ?? pools[0].id),
    );
  }, [pools]);

  useEffect(() => {
    setSelectedSiteId((prev) =>
      sites.length === 0 ? "" : prev && sites.some((s) => s.id === prev) ? prev : sites[0].id,
    );
  }, [sites]);

  const loadTargetBranding = useCallback(async () => {
    setError("");
    const targetId = targetType === "pool" ? selectedPoolId : selectedSiteId;
    if (!targetId) {
      setForm({ ...EMPTY_FORM });
      setPoolBaseBranding(null);
      setHasStoredOverride(false);
      return;
    }
    setLoading(true);
    try {
      if (targetType === "pool") {
        const res = await adminApi.getPoolBranding(targetId);
        setForm(patchToForm(res.branding));
        setPoolBaseBranding(null);
        setHasStoredOverride(Boolean(res.branding));
      } else {
        const detail = await adminApi.getSiteDetail(targetId);
        const sitePatch = detail.sitePolicy?.branding ?? null;
        const poolBase = pools.find((p) => p.id === detail.site.poolId)?.branding ?? null;
        setPoolBaseBranding(poolBase);
        setForm(patchToForm(sitePatch, poolBase?.loading));
        setHasStoredOverride(Boolean(sitePatch));
      }
    } catch (err) {
      if (targetType === "pool") {
        const fallback = pools.find((p) => p.id === targetId)?.branding ?? null;
        setForm(patchToForm(fallback));
        setHasStoredOverride(Boolean(fallback));
      }
      setError(err instanceof Error ? err.message : "加载品牌配置失败");
    } finally {
      setLoading(false);
    }
  }, [pools, selectedPoolId, selectedSiteId, targetType]);

  useEffect(() => {
    void loadTargetBranding();
  }, [loadTargetBranding]);

  useEffect(() => {
    setLogoLoadError(false);
  }, [form.logoUrl, form.darkLogoUrl, previewDark, form.darkMode]);

  const activeTargetId = targetType === "pool" ? selectedPoolId : selectedSiteId;
  const effectiveDarkPreview = form.darkMode === "dark" ? true : form.darkMode === "light" ? false : previewDark;
  const previewConfig = useMemo(
    () => buildBrandingPreviewConfig(form, targetType === "site" ? poolBaseBranding : null, effectiveDarkPreview),
    [effectiveDarkPreview, form, poolBaseBranding, targetType],
  );
  const previewThemeVars = useMemo(
    () =>
      resolveThemeCssVariables({
        branding: {
          primaryColor: previewConfig.primaryColor,
          borderRadius: previewConfig.borderRadius,
          darkMode: form.darkMode,
          theme: form.theme,
        },
        isDark: effectiveDarkPreview,
      }),
    [effectiveDarkPreview, form.darkMode, form.theme, previewConfig.borderRadius, previewConfig.primaryColor],
  );

  const updateField = <K extends keyof BrandingFormState>(key: K, value: BrandingFormState[K]) => {
    setForm((prev) => {
      if (prev.theme.preset && key === "primaryColor" && typeof value === "string") {
        return { ...prev, primaryColor: value, theme: { ...prev.theme, color: { ...(prev.theme.color ?? {}), primary: value } } };
      }
      if (prev.theme.preset && key === "borderRadius" && typeof value === "string") {
        return { ...prev, borderRadius: value, theme: { ...prev.theme, radius: value } };
      }
      return { ...prev, [key]: value };
    });
  };

  const applyThemePreset = (preset: BrandingThemePreset) => {
    setForm((prev) => ({
      ...prev,
      primaryColor: preset.primaryColor,
      borderRadius: preset.borderRadius,
      darkMode: preset.darkMode,
      customCss: "",
      theme: { preset: preset.id },
    }));
    setNotice(`已套用「${preset.name}」视觉预设（保留品牌名、Logo、文案与加载配置，请点击保存生效）。`);
  };

  const activeThemePresetId = useMemo(
    () => matchBrandingThemePresetId(form),
    [form.primaryColor, form.borderRadius, form.darkMode, form.theme],
  );

  async function submitBranding(branding: TenantBrandingPatch | null, successMsg: string, resetForm: boolean) {
    if (!activeTargetId || !canWrite) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      if (targetType === "pool") {
        await adminApi.updatePoolBranding(activeTargetId, { branding });
      } else {
        await adminApi.updateSiteBranding(activeTargetId, { branding });
      }
      if (resetForm) setForm(patchToForm(null, targetType === "site" ? poolBaseBranding?.loading : null));
      setHasStoredOverride(!resetForm);
      setNotice(successMsg);
      onNotice?.(successMsg);
      onBrandingSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作品牌配置失败");
    } finally {
      setSaving(false);
    }
  }

  const formDisabled = !canWrite || loading || !activeTargetId;
  const loadingMsgLength = Array.from(form.loadingMessage).length;
  const activePresetLabel = LOADING_PRESET_OPTIONS.find((item) => item.value === form.loadingPreset)?.label;

  return (
    <section className="overflow-hidden rounded-[8px] border border-border bg-card">
      <PanelHeader
        title={
          <span className="inline-flex items-center gap-2">
            <Palette className="h-4 w-4 text-primary" />
            <span>品牌白标与登录外观编辑器</span>
          </span>
        }
        description="支持按用户池设置默认品牌，或为单个站点配置独立品牌覆盖（站点未填项自动继承所属用户池）。"
        status={
          hasStoredOverride ? (
            <Badge variant="secondary">已配置独立品牌</Badge>
          ) : (
            <Badge variant="outline">{targetType === "site" ? "继承用户池默认" : "使用平台默认"}</Badge>
          )
        }
      />
      <div className="space-y-4 p-4">
        <div className="grid gap-3 rounded-lg border border-border/70 bg-[var(--surface-header)] p-3 md:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="branding-target-type">配置层级</Label>
            <select
              id="branding-target-type"
              className={SELECT_CLS}
              value={targetType}
              onChange={(e) => setTargetType(e.target.value as "pool" | "site")}
            >
              <option value="pool">用户池默认品牌</option>
              <option value="site">站点级品牌覆盖</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="branding-target-select">{targetType === "pool" ? "目标用户池" : "目标应用站点"}</Label>
            <select
              id="branding-target-select"
              className={SELECT_CLS}
              value={activeTargetId}
              onChange={(e) => (targetType === "pool" ? setSelectedPoolId(e.target.value) : setSelectedSiteId(e.target.value))}
              disabled={targetType === "pool" ? pools.length === 0 : sites.length === 0}
            >
              {(targetType === "pool" ? pools : sites).length === 0 ? (
                <option value="">{targetType === "pool" ? "暂无可用用户池" : "当前租户暂无站点"}</option>
              ) : targetType === "pool" ? (
                pools.map((p) => (
                  <option key={p.id} value={p.id}>{p.name} ({p.slug}){p.isDefault ? " [默认]" : ""}</option>
                ))
              ) : (
                sites.map((s) => (
                  <option key={s.id} value={s.id}>{s.displayName} ({s.clientId})</option>
                ))
              )}
            </select>
          </div>
        </div>

        {error && <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</div>}
        {notice && (
          <div className="rounded-md border border-[var(--status-success)]/40 bg-[var(--status-success-soft)] px-3 py-2 text-xs text-[var(--status-success)]">
            {notice}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
            <BrandingThemeSection
              theme={form.theme}
              activePresetId={activeThemePresetId}
              disabled={formDisabled}
              onApplyPreset={applyThemePreset}
              onChange={(theme) => updateField("theme", theme)}
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="branding-dark-mode">主题模式</Label>
                <select
                  id="branding-dark-mode"
                  className={SELECT_CLS}
                  value={form.darkMode}
                  onChange={(e) => updateField("darkMode", e.target.value as TenantBrandingDarkMode)}
                  disabled={formDisabled}
                >
                  <option value="auto">auto（跟随访客系统）</option>
                  <option value="light">light（强制浅色）</option>
                  <option value="dark">dark（强制深色）</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="branding-primary-color">主色调</Label>
                <div className="flex items-center gap-2">
                  <input
                    aria-label="主色调颜色选择器"
                    type="color"
                    className="h-9 w-10 cursor-pointer rounded border border-input bg-background p-0.5"
                    value={resolveColorPickerHex(form.primaryColor)}
                    onChange={(e) => updateField("primaryColor", e.target.value)}
                    disabled={formDisabled}
                  />
                  <Input
                    id="branding-primary-color"
                    value={form.primaryColor}
                    onChange={(e) => updateField("primaryColor", e.target.value)}
                    placeholder="#1E293B 或 oklch(...)"
                    disabled={formDisabled}
                  />
                </div>
              </div>
              {EXTRA_TEXT_FIELDS.map((field) => (
                <div key={field.key} className="space-y-1.5">
                  <Label htmlFor={`branding-${field.key}`}>{field.label}</Label>
                  <Input
                    id={`branding-${field.key}`}
                    value={form[field.key]}
                    onChange={(e) => updateField(field.key, e.target.value)}
                    placeholder={field.placeholder}
                    disabled={formDisabled}
                  />
                </div>
              ))}
            </div>

            <div className="space-y-3 rounded-lg border border-border/70 bg-[var(--surface-header)] p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium text-foreground">鉴权等待态配置</div>
                  <p className="text-xs text-muted-foreground">超过 150ms 时展示选定预设，超过 5 秒自动展示慢网兜底恢复按钮。</p>
                </div>
                <Badge variant="outline">{activePresetLabel}</Badge>
              </div>
              <div className="space-y-1.5">
                <Label>加载样式预设</Label>
                <div role="radiogroup" aria-label="鉴权加载样式预设" className="grid gap-2 sm:grid-cols-3">
                  {LOADING_PRESET_OPTIONS.map((opt) => {
                    const selected = form.loadingPreset === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={formDisabled}
                        onClick={() => updateField("loadingPreset", opt.value)}
                        className={`rounded-md border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 ${
                          selected
                            ? "border-primary bg-background text-foreground"
                            : "border-border/70 bg-background/60 text-muted-foreground hover:border-border hover:text-foreground"
                        }`}
                      >
                        <div className="text-xs font-medium">{opt.label}</div>
                        <div className="mt-0.5 text-xs opacity-75">{opt.hint}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="branding-loading-message">自定义过渡文案（可选）</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {loadingMsgLength}/{LOADING_GUARDRAILS.maxMessageLength}
                  </span>
                </div>
                <Input
                  id="branding-loading-message"
                  value={form.loadingMessage}
                  maxLength={LOADING_GUARDRAILS.maxMessageLength}
                  onChange={(e) => updateField("loadingMessage", e.target.value)}
                  placeholder="留空则使用多语言自然文案：正在确认登录状态…"
                  disabled={formDisabled}
                />
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                  <span className="text-xs text-muted-foreground">推荐自然文案：</span>
                  {RECOMMENDED_LOADING_MESSAGES.map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      disabled={formDisabled}
                      onClick={() => updateField("loadingMessage", sample)}
                      className="rounded border border-border bg-background px-2 py-0.5 text-[11px] text-foreground transition-colors hover:border-primary disabled:opacity-50"
                    >
                      {sample}
                    </button>
                  ))}
                  {form.loadingMessage && (
                    <button
                      type="button"
                      disabled={formDisabled}
                      onClick={() => updateField("loadingMessage", "")}
                      className="rounded border border-border/70 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
                    >
                      清空恢复默认
                    </button>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-between rounded-md border border-border/70 bg-background px-3 py-2">
                <div className="space-y-0.5">
                  <Label htmlFor="branding-loading-top-progress" className="text-xs font-medium">显示顶部 2.5px 品牌进度条</Label>
                  <p className="text-xs text-muted-foreground">开启后在加载期间顶部展示细微主色进度线。</p>
                </div>
                <Switch
                  id="branding-loading-top-progress"
                  checked={form.loadingShowTopProgress}
                  onCheckedChange={(checked) => updateField("loadingShowTopProgress", checked)}
                  disabled={formDisabled}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="branding-hide-platform" className="text-sm font-medium">完全白标（隐藏平台默认底部标识）</Label>
                <p className="text-xs text-muted-foreground">开启后门户登录页底部不再渲染默认平台认证说明。</p>
              </div>
              <Switch
                id="branding-hide-platform"
                checked={form.hidePlatformBrand}
                onCheckedChange={(checked) => updateField("hidePlatformBrand", checked)}
                disabled={formDisabled}
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="branding-custom-css">高级自定义 CSS（可选）</Label>
                <span className="text-xs text-muted-foreground">{form.customCss.length} / 16384</span>
              </div>
              <textarea
                id="branding-custom-css"
                rows={3}
                className="min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                value={form.customCss}
                onChange={(e) => updateField("customCss", e.target.value)}
                placeholder="[data-idp-signin] { box-shadow: 0 20px 50px rgba(15, 23, 42, 0.08); }"
                disabled={formDisabled}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button
                type="button"
                onClick={() =>
                  void submitBranding(
                    formToPatch(form),
                    targetType === "pool" ? "用户池品牌配置已保存" : "站点品牌覆盖已保存",
                    false,
                  )
                }
                disabled={formDisabled || saving}
              >
                <Save className="mr-1.5 h-3.5 w-3.5" />
                {saving ? "保存中..." : "保存品牌配置"}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  void submitBranding(
                    null,
                    targetType === "pool" ? "已恢复为平台默认品牌" : "已清空站点级覆盖，继承用户池品牌",
                    true,
                  )
                }
                disabled={formDisabled || saving}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                恢复默认（清空覆盖）
              </Button>
            </div>
          </div>

          <BrandingPreviewCard
            config={previewConfig}
        themeVars={previewThemeVars}
            effectiveDarkPreview={effectiveDarkPreview}
            darkModeSetting={form.darkMode}
            previewDark={previewDark}
            onPreviewDarkChange={setPreviewDark}
            logoLoadError={logoLoadError}
            onLogoLoadError={() => setLogoLoadError(true)}
          />
        </div>
      </div>
    </section>
  );
}

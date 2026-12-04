import { useCallback, useEffect, useMemo, useState } from "react";
import { Palette, RotateCcw, Save, ShieldCheck, Sparkles } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@idp/ui";
import type { TenantBrandingDarkMode } from "@idp/contracts";
import { Switch } from "@/components/ui/switch";
import {
  adminApi,
  type SiteItem,
  type TenantBrandingPatch,
  type TenantListItem,
  type UserPoolItem,
} from "@/lib/admin-auth";

export interface BrandingEditorPanelProps {
  tenant: TenantListItem;
  pools: UserPoolItem[];
  sites: SiteItem[];
  canManageTenant: boolean;
  onNotice?: (message: string) => void;
  onBrandingSaved?: () => void;
}

interface BrandingFormState {
  brandName: string;
  logoUrl: string;
  darkLogoUrl: string;
  faviconUrl: string;
  primaryColor: string;
  borderRadius: string;
  darkMode: TenantBrandingDarkMode;
  loginTitle: string;
  loginSubtitle: string;
  footerText: string;
  termsUrl: string;
  privacyUrl: string;
  hidePlatformBrand: boolean;
  customCss: string;
}

const EMPTY_FORM: BrandingFormState = {
  brandName: "",
  logoUrl: "",
  darkLogoUrl: "",
  faviconUrl: "",
  primaryColor: "",
  borderRadius: "",
  darkMode: "auto",
  loginTitle: "",
  loginSubtitle: "",
  footerText: "",
  termsUrl: "",
  privacyUrl: "",
  hidePlatformBrand: false,
  customCss: "",
};

type TextFieldKey = Exclude<
  keyof BrandingFormState,
  "primaryColor" | "darkMode" | "hidePlatformBrand" | "customCss"
>;

const EXTRA_TEXT_FIELDS: Array<{ key: TextFieldKey; label: string; placeholder: string }> = [
  { key: "brandName", label: "品牌名称", placeholder: "例如：星辰开发者中心" },
  { key: "borderRadius", label: "卡片/按钮圆角", placeholder: "8px 或 0.75rem" },
  { key: "logoUrl", label: "浅色 Logo URL", placeholder: "https://cdn.example.com/logo.svg" },
  { key: "darkLogoUrl", label: "深色 Logo URL（可选）", placeholder: "https://cdn.example.com/logo-dark.svg" },
  { key: "faviconUrl", label: "Favicon 图标 URL", placeholder: "https://cdn.example.com/favicon.ico" },
  { key: "loginTitle", label: "登录卡主标题", placeholder: "欢迎登录" },
  { key: "loginSubtitle", label: "登录卡副标题", placeholder: "使用您的账号继续访问" },
  { key: "footerText", label: "页脚辅助文案", placeholder: "© 2026 示例团队" },
  { key: "termsUrl", label: "服务条款 URL", placeholder: "https://example.com/terms" },
  { key: "privacyUrl", label: "隐私政策 URL", placeholder: "https://example.com/privacy" },
];

const SELECT_CLS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function patchToForm(patch: TenantBrandingPatch | null | undefined): BrandingFormState {
  if (!patch) return { ...EMPTY_FORM };
  return {
    brandName: patch.brandName ?? "",
    logoUrl: patch.logoUrl ?? "",
    darkLogoUrl: patch.darkLogoUrl ?? "",
    faviconUrl: patch.faviconUrl ?? "",
    primaryColor: patch.primaryColor ?? "",
    borderRadius: patch.borderRadius ?? "",
    darkMode: patch.darkMode ?? "auto",
    loginTitle: patch.copy?.loginTitle ?? "",
    loginSubtitle: patch.copy?.loginSubtitle ?? "",
    footerText: patch.copy?.footerText ?? "",
    termsUrl: patch.legalLinks?.termsUrl ?? "",
    privacyUrl: patch.legalLinks?.privacyUrl ?? "",
    hidePlatformBrand: Boolean(patch.hidePlatformBrand),
    customCss: patch.customCss ?? "",
  };
}

function nullableTrim(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function undefinedTrim(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed ? trimmed : undefined;
}

function formToPatch(form: BrandingFormState): TenantBrandingPatch {
  return {
    brandName: nullableTrim(form.brandName),
    logoUrl: nullableTrim(form.logoUrl),
    darkLogoUrl: nullableTrim(form.darkLogoUrl),
    faviconUrl: nullableTrim(form.faviconUrl),
    primaryColor: nullableTrim(form.primaryColor),
    borderRadius: nullableTrim(form.borderRadius),
    darkMode: form.darkMode,
    copy: {
      loginTitle: undefinedTrim(form.loginTitle),
      loginSubtitle: undefinedTrim(form.loginSubtitle),
      footerText: undefinedTrim(form.footerText),
    },
    legalLinks: {
      termsUrl: nullableTrim(form.termsUrl),
      privacyUrl: nullableTrim(form.privacyUrl),
    },
    hidePlatformBrand: form.hidePlatformBrand,
    customCss: nullableTrim(form.customCss),
  };
}

function resolveColorPickerHex(color: string): string {
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return "#18181b";
}

function resolveSafePreviewRadius(radius: string): string {
  const trimmed = radius.trim();
  return /^(0|[0-9]+(\.[0-9]+)?(px|rem|em|%))$/.test(trimmed) ? trimmed : "8px";
}

/**
 * 租户用户池 / 应用站点品牌白标可视化编辑器（左侧表单 + 右侧模拟登录卡实时预览）。
 */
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
  const [selectedPoolId, setSelectedPoolId] = useState<string>("");
  const [selectedSiteId, setSelectedSiteId] = useState<string>("");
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
        setPoolBaseBranding(pools.find((p) => p.id === detail.site.poolId)?.branding ?? null);
        setForm(patchToForm(sitePatch));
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
  const effectiveDarkPreview =
    form.darkMode === "dark" ? true : form.darkMode === "light" ? false : previewDark;

  const previewConfig = useMemo(() => {
    const base = targetType === "site" ? poolBaseBranding : null;
    const pick = (cur: string, inherited?: string | null) =>
      cur.trim() || inherited?.trim() || "";
    const logo = effectiveDarkPreview
      ? pick(form.darkLogoUrl, base?.darkLogoUrl) || pick(form.logoUrl, base?.logoUrl)
      : pick(form.logoUrl, base?.logoUrl);
    return {
      brandName: pick(form.brandName, base?.brandName) || "应用登录",
      logoUrl: logo,
      primaryColor: pick(form.primaryColor, base?.primaryColor) || "#18181b",
      borderRadius: resolveSafePreviewRadius(pick(form.borderRadius, base?.borderRadius) || "8px"),
      loginTitle: pick(form.loginTitle, base?.copy?.loginTitle) || "欢迎登录",
      loginSubtitle:
        pick(form.loginSubtitle, base?.copy?.loginSubtitle) || "使用您的账号安全访问当前应用",
      footerText: pick(form.footerText, base?.copy?.footerText),
      termsUrl: pick(form.termsUrl, base?.legalLinks?.termsUrl),
      privacyUrl: pick(form.privacyUrl, base?.legalLinks?.privacyUrl),
      hidePlatformBrand: form.hidePlatformBrand || Boolean(base?.hidePlatformBrand),
    };
  }, [effectiveDarkPreview, form, poolBaseBranding, targetType]);

  const updateField = <K extends keyof BrandingFormState>(key: K, value: BrandingFormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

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
      if (resetForm) setForm({ ...EMPTY_FORM });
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

  return (
    <Card className="border-border/80">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Palette className="h-4 w-4 text-primary" />
              品牌白标与登录外观编辑器
            </CardTitle>
            <CardDescription>
              支持按用户池设置默认品牌，或为单个站点配置独立品牌覆盖（站点未填项自动继承所属用户池）。
            </CardDescription>
          </div>
          {hasStoredOverride ? (
            <Badge variant="secondary">已配置独立品牌</Badge>
          ) : (
            <Badge variant="outline">{targetType === "site" ? "继承用户池默认" : "使用平台默认"}</Badge>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-3 rounded-lg border border-border/70 bg-muted/20 p-3 md:grid-cols-2">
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
            <Label htmlFor="branding-target-select">
              {targetType === "pool" ? "目标用户池" : "目标应用站点"}
            </Label>
            <select
              id="branding-target-select"
              className={SELECT_CLS}
              value={activeTargetId}
              onChange={(e) =>
                targetType === "pool"
                  ? setSelectedPoolId(e.target.value)
                  : setSelectedSiteId(e.target.value)
              }
              disabled={targetType === "pool" ? pools.length === 0 : sites.length === 0}
            >
              {(targetType === "pool" ? pools : sites).length === 0 ? (
                <option value="">{targetType === "pool" ? "暂无可用用户池" : "当前租户暂无站点"}</option>
              ) : targetType === "pool" ? (
                pools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.slug}){p.isDefault ? " [默认]" : ""}
                  </option>
                ))
              ) : (
                sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.displayName} ({s.clientId})
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-4 lg:col-span-7">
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
                    placeholder="#18181b 或 oklch(...)"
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

            <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="branding-hide-platform" className="text-sm font-medium">
                  完全白标（隐藏平台默认底部标识）
                </Label>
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
                <span className="text-[11px] text-muted-foreground">{form.customCss.length} / 16384</span>
              </div>
              <textarea
                id="branding-custom-css"
                rows={3}
                className="min-h-[80px] w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                value={form.customCss}
                onChange={(e) => updateField("customCss", e.target.value)}
                placeholder=".idp-login-card { box-shadow: 0 20px 50px rgba(0,0,0,.08); }"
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

          <div className="space-y-3 lg:col-span-5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Sparkles className="h-3.5 w-3.5" />
                实时登录卡片预览
              </span>
              {form.darkMode === "auto" && (
                <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span>预览深色</span>
                  <Switch checked={previewDark} onCheckedChange={setPreviewDark} aria-label="切换实时预览深浅色" />
                </div>
              )}
            </div>
            <div
              className={`flex min-h-[400px] flex-col items-center justify-center rounded-xl border p-6 transition-colors ${
                effectiveDarkPreview
                  ? "border-zinc-800 bg-zinc-950 text-zinc-100"
                  : "border-zinc-200 bg-zinc-50 text-zinc-900"
              }`}
            >
              <div
                className={`w-full max-w-xs border p-5 shadow-sm transition-all ${
                  effectiveDarkPreview ? "border-zinc-800 bg-zinc-900" : "border-zinc-200 bg-white"
                }`}
                style={{ borderRadius: previewConfig.borderRadius }}
              >
                <div className="mb-4 flex flex-col items-center text-center">
                  {previewConfig.logoUrl && !logoLoadError ? (
                    <img
                      src={previewConfig.logoUrl}
                      alt={previewConfig.brandName}
                      className="mb-2.5 h-9 max-w-[160px] object-contain"
                      onError={() => setLogoLoadError(true)}
                    />
                  ) : (
                    <div
                      className="mb-2.5 flex h-9 w-9 items-center justify-center text-white"
                      style={{
                        backgroundColor: previewConfig.primaryColor,
                        borderRadius: previewConfig.borderRadius,
                      }}
                    >
                      <ShieldCheck className="h-4 w-4" />
                    </div>
                  )}
                  <div className="text-xs font-medium opacity-70">{previewConfig.brandName}</div>
                  <h4 className="mt-1 text-base font-semibold">{previewConfig.loginTitle}</h4>
                  <p className="mt-1 text-xs opacity-65">{previewConfig.loginSubtitle}</p>
                </div>
                <div className="space-y-2.5">
                  <div
                    className={`border px-3 py-2 text-xs opacity-70 ${
                      effectiveDarkPreview ? "border-zinc-700 bg-zinc-950" : "border-zinc-200 bg-zinc-50"
                    }`}
                    style={{ borderRadius: previewConfig.borderRadius }}
                  >
                    user@example.com
                  </div>
                  <div
                    className="flex h-9 w-full items-center justify-center text-xs font-medium text-white shadow-xs"
                    style={{
                      backgroundColor: previewConfig.primaryColor,
                      borderRadius: previewConfig.borderRadius,
                    }}
                  >
                    继续登录
                  </div>
                </div>
                {(previewConfig.termsUrl || previewConfig.privacyUrl) && (
                  <div className="mt-3 flex justify-center gap-3 text-[11px] underline-offset-2 opacity-70">
                    {previewConfig.termsUrl && <span className="underline">服务条款</span>}
                    {previewConfig.privacyUrl && <span className="underline">隐私政策</span>}
                  </div>
                )}
                {(previewConfig.footerText || !previewConfig.hidePlatformBrand) && (
                  <div className="mt-4 border-t border-current/10 pt-2.5 text-center text-[11px] opacity-60">
                    {previewConfig.footerText && <div>{previewConfig.footerText}</div>}
                    {!previewConfig.hidePlatformBrand && <div className="mt-0.5">由统一身份服务提供支持</div>}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

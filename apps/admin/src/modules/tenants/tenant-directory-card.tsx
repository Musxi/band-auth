import { useEffect, useState } from "react";
import { Building2, Check, Pencil, Trash2, X } from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  MetadataRow,
  StatusText,
} from "@idp/ui";
import { Switch } from "@/components/ui/switch";
import type { TenantListItem } from "@/lib/admin-auth";

export interface TenantDirectoryCardProps {
  tenants: TenantListItem[];
  loading: boolean;
  selectedTenantId: string;
  selectedTenant: TenantListItem | null;
  canCreateTenant: boolean;
  canManageSelectedTenant: boolean;
  tenantPolicySubScope: "tenant" | "site";
  tenantPolicySilentSso: "off" | "on" | "ask";
  tenantPolicyRequireRealEmail: boolean;
  savingTenantPolicy: boolean;
  onSelectTenant: (id: string) => void;
  onSubScopeChange: (v: "tenant" | "site") => void;
  onSilentSsoChange: (v: "off" | "on" | "ask") => void;
  onRequireRealEmailChange: (v: boolean) => void;
  onSaveTenantPolicy: () => void;
  onRenameTenant: (tenant: TenantListItem, nextName: string) => Promise<void>;
  onToggleTenantStatus: (
    tenant: TenantListItem,
    nextStatus: "active" | "suspended" | "deleted",
  ) => void;
}

export function TenantDirectoryCard({
  tenants,
  loading,
  selectedTenantId,
  selectedTenant,
  canCreateTenant,
  canManageSelectedTenant,
  tenantPolicySubScope,
  tenantPolicySilentSso,
  tenantPolicyRequireRealEmail,
  savingTenantPolicy,
  onSelectTenant,
  onSubScopeChange,
  onSilentSsoChange,
  onRequireRealEmailChange,
  onSaveTenantPolicy,
  onRenameTenant,
  onToggleTenantStatus,
}: TenantDirectoryCardProps) {
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);

  useEffect(() => {
    setEditingName(false);
    setNameDraft(selectedTenant?.name ?? "");
  }, [selectedTenant?.id, selectedTenant?.name]);

  async function handleConfirmRename() {
    if (!selectedTenant) return;
    const trimmed = nameDraft.trim();
    if (trimmed.length < 2 || trimmed.length > 80) return;
    setSavingName(true);
    try {
      await onRenameTenant(selectedTenant, trimmed);
      setEditingName(false);
    } finally {
      setSavingName(false);
    }
  }

  const isSelectedDeleted = selectedTenant?.status === "deleted";

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-sm font-medium">租户目录（点击筛选下属站点与租户级策略）</CardTitle>
            <CardDescription className="tabular-nums">共 {tenants.length} 个可见租户</CardDescription>
          </div>
          {selectedTenantId && (
            <Button size="sm" variant="ghost" onClick={() => onSelectTenant("")}>
              查看全部租户站点
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        {tenants.length === 0 ? (
          <div className="py-6 text-center text-xs text-muted-foreground">
            {loading
              ? "正在加载租户…"
              : "暂无租户记录，请点击「新建租户」或使用「6 步接入向导」创建。"}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {tenants.map((t) => {
              const isSelected = selectedTenantId === t.id;
              return (
                <div
                  key={t.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectTenant(isSelected ? "" : t.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectTenant(isSelected ? "" : t.id);
                    }
                  }}
                  className={`cursor-pointer rounded-md border p-3.5 text-left transition-colors ${
                    isSelected
                      ? "border-primary bg-primary/5"
                      : "border-border hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-medium">
                        <Building2 className="size-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate">{t.name}</span>
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">{t.slug}</div>
                    </div>
                    <StatusText
                      tone={t.status === "active" ? "nominal" : "danger"}
                      label={t.status}
                    />
                  </div>
                  <div className="mt-3">
                    <MetadataRow
                      items={[
                        { label: "站点", value: `${t.activeSiteCount}/${t.siteCount}`, mono: true },
                        { label: "subScope", value: t.effectivePolicy.subScope, mono: true },
                        { label: "silentSso", value: t.effectivePolicy.silentSso, mono: true },
                      ]}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {selectedTenant && (
          <div className="mt-4 space-y-3 rounded-md border border-border bg-muted/20 p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-1">
                {editingName ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Input
                      aria-label="编辑租户名称"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      placeholder="租户名称（2~80 字符）"
                      className="h-8 w-56 text-xs"
                    />
                    <Button
                      size="sm"
                      disabled={savingName || nameDraft.trim().length < 2 || nameDraft.trim().length > 80}
                      onClick={() => void handleConfirmRename()}
                    >
                      <Check className="mr-1 size-3.5" aria-hidden="true" />
                      {savingName ? "保存中…" : "保存名称"}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={savingName}
                      onClick={() => {
                        setEditingName(false);
                        setNameDraft(selectedTenant.name);
                      }}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    <span>租户级策略：{selectedTenant.name}</span>
                    <span className="font-mono text-xs text-muted-foreground">
                      {selectedTenant.id}
                    </span>
                    {canCreateTenant && !isSelectedDeleted && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-1.5 text-xs text-muted-foreground"
                        onClick={() => {
                          setNameDraft(selectedTenant.name);
                          setEditingName(true);
                        }}
                      >
                        <Pencil className="mr-1 size-3" aria-hidden="true" />
                        编辑名称
                      </Button>
                    )}
                  </div>
                )}
                <div className="text-xs text-muted-foreground">
                  {isSelectedDeleted
                    ? "该租户已软删除归档，其下所有站点与令牌均已禁用且不可恢复。"
                    : "租户级配置会覆盖平台默认，并自动向下继承至所有未单独覆盖的站点"}
                </div>
              </div>
              {canCreateTenant && !isSelectedDeleted && (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant={selectedTenant.status === "active" ? "destructive" : "outline"}
                    onClick={() =>
                      onToggleTenantStatus(
                        selectedTenant,
                        selectedTenant.status === "active" ? "suspended" : "active",
                      )
                    }
                  >
                    {selectedTenant.status === "active" ? "停用该租户" : "恢复该租户"}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-destructive/40 text-destructive hover:bg-destructive/10"
                    onClick={() => onToggleTenantStatus(selectedTenant, "deleted")}
                  >
                    <Trash2 className="mr-1 size-3.5" aria-hidden="true" />
                    归档删除
                  </Button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label htmlFor="tp-sub-scope" className="text-xs">
                  租户默认 subScope
                </Label>
                <select
                  id="tp-sub-scope"
                  disabled={!canManageSelectedTenant || isSelectedDeleted}
                  value={tenantPolicySubScope}
                  onChange={(e) => onSubScopeChange(e.target.value as "tenant" | "site")}
                  className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="tenant">tenant（同租户多站一致）</option>
                  <option value="site">site（每站点独立）</option>
                </select>
              </div>

              <div className="space-y-1">
                <Label htmlFor="tp-silent-sso" className="text-xs">
                  租户默认 silentSso
                </Label>
                <select
                  id="tp-silent-sso"
                  disabled={!canManageSelectedTenant || isSelectedDeleted}
                  value={tenantPolicySilentSso}
                  onChange={(e) => onSilentSsoChange(e.target.value as "off" | "on" | "ask")}
                  className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="off">off</option>
                  <option value="on">on</option>
                  <option value="ask">ask</option>
                </select>
              </div>

              <div className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-1.5">
                <span className="text-xs">要求真实邮箱</span>
                <Switch
                  checked={tenantPolicyRequireRealEmail}
                  disabled={!canManageSelectedTenant || isSelectedDeleted}
                  aria-label="租户要求真实邮箱"
                  onCheckedChange={onRequireRealEmailChange}
                />
              </div>
            </div>

            {canManageSelectedTenant && !isSelectedDeleted && (
              <div className="flex justify-end">
                <Button size="sm" disabled={savingTenantPolicy} onClick={onSaveTenantPolicy}>
                  {savingTenantPolicy ? "正在保存…" : "保存租户策略"}
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

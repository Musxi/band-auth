import { useEffect, useRef, useState } from "react";
import { Check, Copy, Globe, Plus, RefreshCw, Sparkles, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Input,
  Label,
  MetadataRow,
  PanelHeader,
} from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminTenantApi,
  type TenantDomainItem,
  type TenantDomainKind,
  type TenantListItem,
  type UserPoolItem,
} from "@/lib/admin-auth";

export interface TenantDomainsPanelProps {
  tenant: TenantListItem;
  pools?: UserPoolItem[];
  canManageTenant: boolean;
  stepUpActive?: boolean;
  onDomainsChanged?: (domains: TenantDomainItem[]) => void;
  onSecurityRefresh?: () => void;
}

const STATUS_BADGE_MAP: Record<
  string,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  active: { label: "已激活", variant: "default" },
  pending: { label: "待验证", variant: "outline" },
  failed: { label: "验证失败", variant: "destructive" },
};

/**
 * 租户自定义认证域名治理面板：
 * 绑定域名至指定用户池、展示 Cloudflare CNAME/TXT 验证指引、刷新验证状态（支持本地模拟激活）及 Step-Up 删除。
 */
export function TenantDomainsPanel({
  tenant,
  pools: externalPools,
  canManageTenant,
  stepUpActive = false,
  onDomainsChanged,
  onSecurityRefresh,
}: TenantDomainsPanelProps) {
  const canWrite = canManageTenant && tenant.status !== "deleted";
  const [domains, setDomains] = useState<TenantDomainItem[]>([]);
  const [localPools, setLocalPools] = useState<UserPoolItem[]>([]);
  const [fallbackOrigin, setFallbackOrigin] = useState<string | null>(null);
  const [cfSaasConfigured, setCfSaasConfigured] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [hostnameInput, setHostnameInput] = useState("");
  const [selectedPoolId, setSelectedPoolId] = useState("");
  const [domainKind, setDomainKind] = useState<TenantDomainKind>("custom");
  const [createConfirmOpen, setCreateConfirmOpen] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<TenantDomainItem | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const pools = externalPools && externalPools.length > 0 ? externalPools : localPools;
  const reqSeqRef = useRef(0);
  const onDomainsChangedRef = useRef(onDomainsChanged);
  onDomainsChangedRef.current = onDomainsChanged;

  async function loadDomains(targetTenantId: string, needPools: boolean) {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError("");
    try {
      const [domRes, poolsRes] = await Promise.all([
        adminTenantApi.listTenantDomains(targetTenantId),
        needPools
          ? adminTenantApi.listTenantPools(targetTenantId)
          : Promise.resolve(null),
      ]);
      if (seq !== reqSeqRef.current) return;
      setDomains(domRes.domains);
      setFallbackOrigin(domRes.fallbackOrigin);
      setCfSaasConfigured(domRes.cfSaasConfigured);
      onDomainsChangedRef.current?.(domRes.domains);
      if (poolsRes) {
        setLocalPools(poolsRes.pools);
      }
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载租户域名列表失败");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    setError("");
    setNotice("");
    setHostnameInput("");
    setCreateConfirmOpen(false);
    setDeleteTarget(null);
    void loadDomains(tenant.id, !externalPools || externalPools.length === 0);
  }, [tenant.id, externalPools?.length]);

  useEffect(() => {
    if (pools.length > 0 && !pools.some((p) => p.id === selectedPoolId)) {
      const def = pools.find((p) => p.isDefault) ?? pools[0];
      if (def) setSelectedPoolId(def.id);
    }
  }, [pools, selectedPoolId]);

  async function handleCopy(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
    } catch {
      // ignore clipboard errors
    }
  }

  async function handleRefreshDomain(domain: TenantDomainItem, simulateActive = false) {
    setRefreshingId(domain.id);
    setError("");
    setNotice("");
    try {
      const res = await adminTenantApi.refreshTenantDomain(domain.id, { simulateActive });
      setNotice(
        `域名 ${res.domain.hostname} 当前状态：${STATUS_BADGE_MAP[res.domain.status]?.label ?? res.domain.status}`,
      );
      await loadDomains(tenant.id, false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "刷新域名验证状态失败");
    } finally {
      setRefreshingId(null);
    }
  }

  function handleOpenCreate() {
    const cleanHost = hostnameInput.trim().toLowerCase();
    if (!cleanHost || !cleanHost.includes(".")) {
      setError("请输入合法的完整域名（例如 auth.your-company.com）");
      return;
    }
    setError("");
    setCreateConfirmOpen(true);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>自定义域名与唯一用户池绑定；每个池仅能认领属于本租户的授权应用。</span>
          <Badge variant={cfSaasConfigured ? "default" : "outline"}>
            {cfSaasConfigured ? "Cloudflare for SaaS 已连接" : "本地 / Dev 验证指引模式"}
          </Badge>
          {fallbackOrigin && (
            <span className="font-mono text-xs">CNAME 目标: {fallbackOrigin}</span>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => void loadDomains(tenant.id, pools.length === 0)}
        >
          <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
          刷新列表
        </Button>
      </div>

      {notice && (
        <div role="status" className="rounded-md border border-border bg-[var(--surface-header)] px-3 py-2 text-xs">
          {notice}
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {canWrite && (
        <section className="overflow-hidden rounded-[8px] border border-border bg-card">
          <PanelHeader
            title={
              <span className="inline-flex items-center gap-1.5">
                <Plus className="size-4 text-primary" aria-hidden="true" />
                <span>绑定认证域名</span>
              </span>
            }
            description="将租户品牌登录域名（如 auth.example.com）绑定至指定用户池，并生成 DNS CNAME / TXT 验证记录"
          />
          <div className="grid grid-cols-1 gap-3 p-4 text-xs sm:grid-cols-4">
            <div className="space-y-1 sm:col-span-2">
              <Label htmlFor="new-domain-hostname" className="text-xs">
                域名（FQDN）
              </Label>
              <Input
                id="new-domain-hostname"
                placeholder="例如：login.acme.example.com"
                value={hostnameInput}
                onChange={(e) => setHostnameInput(e.target.value)}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="new-domain-pool" className="text-xs">
                绑定用户池
              </Label>
              <select
                id="new-domain-pool"
                value={selectedPoolId}
                onChange={(e) => setSelectedPoolId(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
              >
                {pools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.slug})
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end gap-2">
              <select
                aria-label="域名类型"
                value={domainKind}
                onChange={(e) =>
                  setDomainKind(e.target.value === "platform_subdomain" ? "platform_subdomain" : "custom")
                }
                className="h-9 flex-1 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="custom">自定义域名</option>
                <option value="platform_subdomain">平台子域名</option>
              </select>
              <Button size="sm" onClick={handleOpenCreate}>
                绑定
              </Button>
            </div>
          </div>
        </section>
      )}

      <div className="space-y-3">
        {domains.length === 0 ? (
          <section className="overflow-hidden rounded-[8px] border border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
            {loading ? "正在加载认证域名…" : "尚未绑定自定义域名；当前可通过平台兜底路径访问各用户池。"}
          </section>
        ) : (
          domains.map((domain) => {
            const statusMeta = STATUS_BADGE_MAP[domain.status] ?? {
              label: domain.status,
              variant: "outline" as const,
            };
            const busy = refreshingId === domain.id;
            const records = domain.verificationRecords ?? [];
            return (
              <section key={domain.id} className="overflow-hidden rounded-[8px] border border-border bg-card">
                <div className="space-y-3 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Globe className="size-4 text-primary" aria-hidden="true" />
                        <span className="font-mono text-sm font-medium">{domain.hostname}</span>
                        <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
                        {domain.sslStatus && (
                          <Badge variant="secondary">SSL: {domain.sslStatus}</Badge>
                        )}
                        <Badge variant="outline">
                          池: {domain.poolName ?? domain.poolSlug ?? domain.poolId}
                        </Badge>
                      </div>
                      <MetadataRow
                        items={[
                          { label: "类型", value: domain.kind === "platform_subdomain" ? "平台子域" : "自定义域" },
                          ...(domain.cfHostnameId
                            ? [{ label: "CF ID", value: domain.cfHostnameId, mono: true }]
                            : []),
                          ...(domain.cnameTarget
                            ? [{ label: "CNAME 指向", value: domain.cnameTarget, mono: true }]
                            : []),
                        ]}
                      />
                    </div>

                    {canWrite && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleRefreshDomain(domain, false)}
                        >
                          <RefreshCw className="mr-1 size-3.5" aria-hidden="true" />
                          {busy ? "刷新中…" : "刷新状态"}
                        </Button>
                        {!cfSaasConfigured && domain.status !== "active" && (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={busy}
                            onClick={() => void handleRefreshDomain(domain, true)}
                          >
                            <Sparkles className="mr-1 size-3.5" aria-hidden="true" />
                            开发模拟激活
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          className="text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(domain)}
                        >
                          <Trash2 className="mr-1 size-3.5" aria-hidden="true" />
                          删除
                        </Button>
                      </div>
                    )}
                  </div>

                  {records.length > 0 && (
                    <div className="space-y-1.5 rounded-md border border-border bg-[var(--surface-header)] p-3 text-xs">
                      <div className="font-medium text-foreground">DNS 解析与所有权验证指引</div>
                      {records.map((rec, idx) => {
                        const copyId = `${domain.id}-${idx}`;
                        return (
                          <div
                            key={copyId}
                            className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1.5 first:border-0 first:pt-0"
                          >
                            <div className="min-w-0 space-y-0.5 font-mono text-xs">
                              <div>
                                <Badge variant="outline" className="mr-1.5 uppercase">
                                  {rec.type}
                                </Badge>
                                <span className="text-foreground">{rec.name}</span>
                                <span className="mx-1 text-muted-foreground">→</span>
                                <span className="break-all text-primary">{rec.value}</span>
                              </div>
                              {rec.reason && (
                                <div className="font-sans text-xs text-muted-foreground">
                                  用途：{rec.reason}
                                </div>
                              )}
                            </div>
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              onClick={() => void handleCopy(copyId, rec.value)}
                            >
                              {copiedKey === copyId ? (
                                <Check className="mr-1 size-3 text-primary" aria-hidden="true" />
                              ) : (
                                <Copy className="mr-1 size-3" aria-hidden="true" />
                              )}
                              {copiedKey === copyId ? "已复制" : "复制值"}
                            </Button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            );
          })
        )}
      </div>

      <HighRiskDialog
        open={createConfirmOpen}
        onOpenChange={setCreateConfirmOpen}
        title={`确认绑定认证域名 ${hostnameInput.trim().toLowerCase()}？`}
        desc="绑定后该域名将专属于所选用户池，并签发或生成 DNS 验证记录；操作需通过 TOTP Step-Up 核验。"
        confirmText="确认绑定域名"
        destructive={false}
        stepUpActive={stepUpActive}
        onConfirm={async ({ totpCode }) => {
          const res = await adminTenantApi.createTenantDomain(tenant.id, {
            hostname: hostnameInput.trim().toLowerCase(),
            poolId: selectedPoolId || undefined,
            kind: domainKind,
            totpCode,
          });
          setHostnameInput("");
          setNotice(`域名 ${res.domain.hostname} 已创建，请按下方 DNS 指引完成解析。`);
          await loadDomains(tenant.id, false);
          onSecurityRefresh?.();
        }}
      />

      <HighRiskDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={`确认删除认证域名 ${deleteTarget?.hostname ?? ""}？`}
        desc="删除将清理 Cloudflare Custom Hostname 并解除关联应用对该域名的引用；操作需 Step-Up 核验。"
        confirmText="确认删除域名"
        destructive
        stepUpActive={stepUpActive}
        onConfirm={async ({ totpCode }) => {
          if (!deleteTarget) return;
          const res = await adminTenantApi.deleteTenantDomain(deleteTarget.id, { totpCode });
          setNotice(
            `域名 ${res.hostname} 已删除${res.clearedSiteCount > 0 ? `，已同步清理 ${res.clearedSiteCount} 个关联站点绑定` : ""}。`,
          );
          setDeleteTarget(null);
          await loadDomains(tenant.id, false);
          onSecurityRefresh?.();
        }}
      />
    </div>
  );
}

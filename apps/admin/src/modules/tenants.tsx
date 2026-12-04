import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, RefreshCw, Sparkles } from "lucide-react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, StatusText } from "@idp/ui";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { OnboardingWizard } from "@/components/onboarding-wizard";
import { type SubScope } from "@idp/contracts";
import {
  adminApi,
  type AdminMeResponse,
  type PlatformPolicyData,
  type SiteDetailResponse,
  type SiteItem,
  type TenantListItem,
} from "@/lib/admin-auth";

function toLegacySelectSubScope(raw: SubScope | string | null | undefined): "tenant" | "site" {
  return raw === "app" || raw === "site" ? "site" : "tenant";
}
import { CreateTenantDialog } from "@/modules/tenants/create-tenant-dialog";
import { SiteDetailSheet } from "@/modules/tenants/site-detail-sheet";
import { SourceBadge } from "@/modules/tenants/site-policy-tab";
import { TenantActionDialogs, type TenantStatusTarget } from "@/modules/tenants/tenant-action-dialogs";
import { TenantDirectoryCard } from "@/modules/tenants/tenant-directory-card";
import { TenantExtensionTabs } from "@/modules/tenants/tenant-extension-tabs";

export function TenantsModule({
  me,
  onSecurityRefresh,
}: {
  me: AdminMeResponse;
  onSecurityRefresh: () => void;
}) {
  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [sites, setSites] = useState<SiteItem[]>([]);
  const [platformPolicy, setPlatformPolicy] = useState<PlatformPolicyData>({
    loginMethods: ["email_password"],
    requireRealEmail: false,
    sessionTtl: 900,
    silentSso: "off",
    subScope: "tenant",
  });
  const [capabilities, setCapabilities] = useState<Record<string, boolean>>({});
  const [selectedTenantId, setSelectedTenantId] = useState<string>("");
  const [siteQuery, setSiteQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [createTenantOpen, setCreateTenantOpen] = useState(false);
  const [newTenantName, setNewTenantName] = useState("");
  const [newTenantSlug, setNewTenantSlug] = useState("");
  const [creatingTenant, setCreatingTenant] = useState(false);

  const [tenantPolicySubScope, setTenantPolicySubScope] = useState<"tenant" | "site">("tenant");
  const [tenantPolicySilentSso, setTenantPolicySilentSso] = useState<"off" | "on" | "ask">("off");
  const [tenantPolicyRequireRealEmail, setTenantPolicyRequireRealEmail] = useState(false);
  const [savingTenantPolicy, setSavingTenantPolicy] = useState(false);

  const [wizardOpen, setWizardOpen] = useState(false);

  const [activeSiteId, setActiveSiteId] = useState<string | null>(null);
  const [siteDetail, setSiteDetail] = useState<SiteDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sitePolicySilentSso, setSitePolicySilentSso] = useState<"" | "off" | "on" | "ask">("");
  const [sitePolicySubScope, setSitePolicySubScope] = useState<"" | "tenant" | "site">("");
  const [sitePolicyMethods, setSitePolicyMethods] = useState<string[]>([]);
  const [savingSitePolicy, setSavingSitePolicy] = useState(false);

  const [rotateOpen, setRotateOpen] = useState(false);
  const [overlapHours, setOverlapHours] = useState(24);
  const [rotatedSecret, setRotatedSecret] = useState<{
    clientId: string;
    clientSecret: string;
    overlapExpiresAt: string | null;
  } | null>(null);
  const [copiedRotated, setCopiedRotated] = useState(false);

  const [tenantStatusTarget, setTenantStatusTarget] = useState<TenantStatusTarget | null>(null);

  const [blindType, setBlindType] = useState<"email" | "phone">("email");
  const [blindValue, setBlindValue] = useState("");
  const [blindResult, setBlindResult] = useState<{
    matched: boolean;
    sub?: string;
    authorizedAt?: string;
    quota: { used: number; limit: number };
  } | null>(null);
  const [blindRunning, setBlindRunning] = useState(false);
  const [siteUsers, setSiteUsers] = useState<{
    masked: boolean;
    users: Array<{ sub: string; authorizedAt: string; email?: string; claims: Record<string, unknown> }>;
  } | null>(null);

  const [drawerPreviewChecks, setDrawerPreviewChecks] = useState<
    Array<{ name: string; passed: boolean; value: string }> | null
  >(null);
  const [drawerPreviewRunning, setDrawerPreviewRunning] = useState(false);

  const isSuperAdmin = me.access.platformRole === "super_admin";
  const canCreateTenant = me.access.canWriteTenants;
  const canCreateSites =
    (me.access.canCreateSites ?? (isSuperAdmin || me.access.effectiveRole === "tenant_admin")) &&
    !me.access.isReadOnly;
  const canWriteSites = me.access.canWriteSites && !me.access.isReadOnly;
  const canRotateSecret = me.access.canRotateSecret;

  async function loadAll(preserveTenantId?: string) {
    setLoading(true);
    setError("");
    try {
      const [tRes, sRes, pRes] = await Promise.all([
        adminApi.listTenants(),
        adminApi.listSites(),
        adminApi.getPlatformPolicy(),
      ]);
      setTenants(tRes.tenants);
      setSites(sRes.sites);
      setPlatformPolicy(pRes.policy);
      setCapabilities(pRes.capabilities ?? {});

      const targetTenant = preserveTenantId ?? selectedTenantId ?? "";
      if (targetTenant && tRes.tenants.some((t) => t.id === targetTenant)) {
        setSelectedTenantId(targetTenant);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载租户与站点列表失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const selectedTenant = useMemo(
    () => tenants.find((t) => t.id === selectedTenantId) ?? null,
    [tenants, selectedTenantId],
  );

  const canManageSelectedTenant = useMemo(() => {
    if (!selectedTenant || me.access.isReadOnly) return false;
    if (isSuperAdmin) return true;
    return me.access.tenantGrants.some(
      (g) => g.tenantId === selectedTenant.id && g.role === "tenant_admin" && g.siteId === null,
    );
  }, [selectedTenant, isSuperAdmin, me.access]);

  const canManageActiveSiteTenant = useMemo(() => {
    if (!siteDetail || me.access.isReadOnly) return false;
    if (isSuperAdmin) return true;
    return me.access.tenantGrants.some(
      (g) => g.tenantId === siteDetail.site.tenantId && g.role === "tenant_admin" && g.siteId === null,
    );
  }, [siteDetail, isSuperAdmin, me.access]);

  useEffect(() => {
    if (!selectedTenant) return;
    setTenantPolicySubScope(toLegacySelectSubScope(selectedTenant.effectivePolicy.subScope));
    setTenantPolicySilentSso(selectedTenant.effectivePolicy.silentSso);
    setTenantPolicyRequireRealEmail(selectedTenant.effectivePolicy.requireRealEmail);
  }, [selectedTenant]);

  const drawerReqSeqRef = useRef(0);
  function clearDrawerState() {
    setSiteDetail(null);
    setSiteUsers(null);
    setRotatedSecret(null);
    setCopiedRotated(false);
    setBlindValue("");
    setBlindResult(null);
    setDrawerPreviewChecks(null);
  }

  function closeSiteDrawer() {
    drawerReqSeqRef.current += 1;
    setActiveSiteId(null);
    clearDrawerState();
  }

  async function openSiteDrawer(siteId: string) {
    const seq = ++drawerReqSeqRef.current;
    setActiveSiteId(siteId);
    setLoadingDetail(true);
    clearDrawerState();
    setError("");
    try {
      const [detail, usersRes] = await Promise.all([
        adminApi.getSiteDetail(siteId),
        adminApi.listSiteUsers(siteId),
      ]);
      if (seq !== drawerReqSeqRef.current) return;
      setSiteDetail(detail);
      setSitePolicySilentSso((detail.sitePolicy?.silentSso as "" | "off" | "on" | "ask") ?? "");
      setSitePolicySubScope(detail.sitePolicy?.subScope ? toLegacySelectSubScope(detail.sitePolicy.subScope) : "");
      setSitePolicyMethods([...detail.site.effectivePolicy.loginMethods]);
      setSiteUsers({ masked: usersRes.masked, users: usersRes.users });
    } catch (err) {
      if (seq !== drawerReqSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载站点详情失败");
    } finally {
      if (seq === drawerReqSeqRef.current) setLoadingDetail(false);
    }
  }

  async function handleCreateTenant() {
    setCreatingTenant(true);
    setError("");
    try {
      const res = await adminApi.createTenant({
        name: newTenantName.trim(),
        slug: newTenantSlug.trim().toLowerCase(),
      });
      setCreateTenantOpen(false);
      setNewTenantName("");
      setNewTenantSlug("");
      setNotice(`已创建租户「${res.tenant.name}」（slug: ${res.tenant.slug}）并初始化默认租户策略。`);
      await loadAll(res.tenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建租户失败");
    } finally {
      setCreatingTenant(false);
    }
  }

  async function handleRenameTenant(tenant: TenantListItem, nextName: string) {
    setError("");
    try {
      await adminApi.updateTenant(tenant.id, { name: nextName });
      setNotice(`租户名称已更新为「${nextName}」。`);
      await loadAll(tenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新租户名称失败");
    }
  }

  async function handleSaveTenantPolicy() {
    if (!selectedTenant) return;
    setSavingTenantPolicy(true);
    setError("");
    try {
      await adminApi.updateTenantPolicy(selectedTenant.id, {
        subScope: tenantPolicySubScope,
        silentSso: tenantPolicySilentSso,
        requireRealEmail: tenantPolicyRequireRealEmail,
      });
      setNotice(`已保存租户「${selectedTenant.name}」的租户级策略，未覆盖的站点将自动继承。`);
      await loadAll(selectedTenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存租户策略失败");
    } finally {
      setSavingTenantPolicy(false);
    }
  }

  async function handleSaveSitePolicy(clearOverrides = false) {
    if (!siteDetail) return;
    setSavingSitePolicy(true);
    setError("");
    try {
      const payload = clearOverrides
        ? { loginMethods: null, silentSso: null, subScope: null, requireRealEmail: null }
        : {
            loginMethods: sitePolicyMethods,
            silentSso: sitePolicySilentSso || null,
            subScope: sitePolicySubScope || null,
          };
      await adminApi.updateSitePolicy(siteDetail.site.id, payload);
      setNotice(
        clearOverrides
          ? `已清除站点「${siteDetail.site.displayName}」的覆盖策略，恢复继承租户与平台默认。`
          : `已保存站点「${siteDetail.site.displayName}」的策略配置。`,
      );
      await Promise.all([openSiteDrawer(siteDetail.site.id), loadAll(selectedTenantId)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存站点策略失败");
    } finally {
      setSavingSitePolicy(false);
    }
  }

  async function handleSiteDetailUpdated(message: string) {
    setNotice(message);
    if (activeSiteId) {
      await Promise.all([openSiteDrawer(activeSiteId), loadAll(selectedTenantId)]);
    } else {
      await loadAll(selectedTenantId);
    }
  }

  async function handleBlindMatch() {
    if (!siteDetail || !blindValue.trim()) return;
    setBlindRunning(true);
    setError("");
    try {
      setBlindResult(
        await adminApi.blindMatch(siteDetail.site.id, {
          identifierType: blindType,
          value: blindValue.trim(),
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "盲匹配查询失败");
    } finally {
      setBlindRunning(false);
    }
  }

  async function handleDrawerPreview() {
    if (!siteDetail) return;
    setDrawerPreviewRunning(true);
    setError("");
    try {
      const { ticket } = await adminApi.createPreviewTicket(
        siteDetail.site.id,
        siteDetail.site.redirectUris[0],
      );
      const res = await adminApi.verifyPreviewTicket(siteDetail.site.id, ticket.id, {
        issuer: ticket.issuer,
        clientId: ticket.clientId,
        redirectUri: ticket.redirectUri,
      });
      setDrawerPreviewChecks(res.checks);
    } catch (err) {
      setError(err instanceof Error ? err.message : "预演连接验证失败");
    } finally {
      setDrawerPreviewRunning(false);
    }
  }

  const filteredSites = useMemo(() => {
    const q = siteQuery.trim().toLowerCase();
    return sites.filter((s) => {
      if (selectedTenantId && s.tenantId !== selectedTenantId) return false;
      if (!q) return true;
      return (
        s.displayName.toLowerCase().includes(q) ||
        s.clientId.toLowerCase().includes(q) ||
        s.tenantName.toLowerCase().includes(q)
      );
    });
  }, [sites, selectedTenantId, siteQuery]);

  const columns: DataTableColumn<SiteItem>[] = [
    {
      key: "site",
      header: "站点 / Client",
      cell: (row) => (
        <div>
          <div className="font-medium">{row.displayName}</div>
          <div className="font-mono text-xs text-muted-foreground">{row.clientId}</div>
        </div>
      ),
    },
    {
      key: "tenant",
      header: "所属租户",
      cell: (row) => <span className="text-muted-foreground">{row.tenantName}</span>,
    },
    {
      key: "policy",
      header: "sub 策略与继承",
      cell: (row) => (
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="outline">
            {row.subStrategy}/{row.effectivePolicy.subScope}
          </Badge>
          <SourceBadge source={row.effectivePolicy.sources.subScope} />
        </div>
      ),
    },
    {
      key: "status",
      header: "状态",
      cell: (row) => (
        <StatusText
          tone={row.status === "active" ? "nominal" : "danger"}
          label={row.status === "active" ? "运行中" : "已停用"}
        />
      ),
    },
    {
      key: "action",
      header: "操作",
      align: "right",
      cell: (row) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={(e) => {
            e.stopPropagation();
            void openSiteDrawer(row.id);
          }}
        >
          查看详情
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">租户与站点</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            租户 → 站点全生命周期治理、三层策略继承、自定义 Claims、企业 SSO/SCIM、密钥轮换与盲匹配
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void loadAll()} disabled={loading}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            刷新
          </Button>
          {canCreateTenant && (
            <Button size="sm" variant="outline" onClick={() => setCreateTenantOpen(true)}>
              <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
              新建租户
            </Button>
          )}
          {canCreateSites && (
            <Button size="sm" onClick={() => setWizardOpen(true)}>
              <Sparkles className="mr-1.5 size-3.5" aria-hidden="true" />
              6 步接入向导
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-md border border-emerald-500/40 bg-emerald-500/5 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-400"
        >
          {notice}
        </div>
      )}

      <TenantDirectoryCard
        tenants={tenants}
        loading={loading}
        selectedTenantId={selectedTenantId}
        selectedTenant={selectedTenant}
        canCreateTenant={canCreateTenant}
        canManageSelectedTenant={canManageSelectedTenant}
        tenantPolicySubScope={tenantPolicySubScope}
        tenantPolicySilentSso={tenantPolicySilentSso}
        tenantPolicyRequireRealEmail={tenantPolicyRequireRealEmail}
        savingTenantPolicy={savingTenantPolicy}
        onSelectTenant={setSelectedTenantId}
        onSubScopeChange={setTenantPolicySubScope}
        onSilentSsoChange={setTenantPolicySilentSso}
        onRequireRealEmailChange={setTenantPolicyRequireRealEmail}
        onSaveTenantPolicy={() => void handleSaveTenantPolicy()}
        onRenameTenant={handleRenameTenant}
        onToggleTenantStatus={(tenant, nextStatus) => setTenantStatusTarget({ tenant, nextStatus })}
      />

      {selectedTenant && (
        <TenantExtensionTabs
          tenant={selectedTenant}
          sites={sites.filter((s) => s.tenantId === selectedTenant.id)}
          capabilities={capabilities} canManageTenant={canManageSelectedTenant}
          stepUpActive={me.security.stepUpActive} onSecurityRefresh={onSecurityRefresh}
          onNotice={setNotice} onReloadSites={() => void loadAll(selectedTenant.id)}
        />
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">
            站点列表（OIDC Clients）
            {selectedTenant ? ` · ${selectedTenant.name}` : ""}
          </CardTitle>
          <CardDescription>
            点击任意站点行打开右侧详情抽屉，在线编辑站点配置、自定义 Claims、轮换密钥与盲匹配
          </CardDescription>
        </CardHeader>
        <CardContent>
          <DataTable
            columns={columns}
            data={filteredSites}
            rowKey={(r) => r.id}
            searchValue={siteQuery}
            onSearchChange={setSiteQuery}
            searchPlaceholder="搜索站点名称、Client ID 或租户..."
            totalLabel={`${filteredSites.length} 个站点`}
            emptyTitle={loading ? "正在加载站点…" : "暂无匹配的站点"}
            emptyDescription="请点击右上角「6 步接入向导」登记新的 OIDC 站点。"
            selectedKey={activeSiteId ?? undefined}
            onRowClick={(row) => void openSiteDrawer(row.id)}
            footerHint="所有站点强制 confidential client + PKCE S256 + pairwise 默认"
            hidePagination
          />
        </CardContent>
      </Card>

      <SiteDetailSheet
        activeSiteId={activeSiteId}
        siteDetail={siteDetail}
        loadingDetail={loadingDetail}
        canWriteSites={canWriteSites}
        canDefineClaim={canManageActiveSiteTenant}
        canToggleSiteStatus={canManageActiveSiteTenant}
        isSuperAdmin={isSuperAdmin}
        stepUpActive={me.security.stepUpActive}
        canRotateSecret={canRotateSecret}
        sitePolicySubScope={sitePolicySubScope}
        sitePolicySilentSso={sitePolicySilentSso}
        sitePolicyMethods={sitePolicyMethods}
        savingSitePolicy={savingSitePolicy}
        rotatedSecret={rotatedSecret}
        copiedRotated={copiedRotated}
        blindType={blindType}
        blindValue={blindValue}
        blindResult={blindResult}
        blindRunning={blindRunning}
        siteUsers={siteUsers}
        drawerPreviewChecks={drawerPreviewChecks}
        drawerPreviewRunning={drawerPreviewRunning}
        onClose={closeSiteDrawer}
        onSubScopeChange={setSitePolicySubScope}
        onSilentSsoChange={setSitePolicySilentSso}
        onToggleMethod={(method, checked) => {
          if (!checked && sitePolicyMethods.length <= 1) {
            setError("至少必须保留一种可用登录方式");
            return;
          }
          setSitePolicyMethods((prev) =>
            checked ? [...new Set([...prev, method])] : prev.filter((m) => m !== method),
          );
        }}
        onSaveSitePolicy={(clear) => void handleSaveSitePolicy(clear)}
        onSiteSaved={(msg) => void handleSiteDetailUpdated(msg)}
        onSecurityRefresh={onSecurityRefresh}
        onCopyRotated={async () => {
          if (!rotatedSecret) return;
          await navigator.clipboard.writeText(rotatedSecret.clientSecret).catch(() => {});
          setCopiedRotated(true);
          setTimeout(() => setCopiedRotated(false), 2000);
        }}
        onOpenRotate={() => setRotateOpen(true)}
        onBlindTypeChange={setBlindType}
        onBlindValueChange={setBlindValue}
        onRunBlindMatch={() => void handleBlindMatch()}
        onRunPreview={() => void handleDrawerPreview()}
      />

      <CreateTenantDialog
        open={createTenantOpen}
        onOpenChange={setCreateTenantOpen}
        name={newTenantName}
        slug={newTenantSlug}
        creating={creatingTenant}
        onNameChange={setNewTenantName}
        onSlugChange={setNewTenantSlug}
        onSubmit={() => void handleCreateTenant()}
      />

      <OnboardingWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        tenants={tenants}
        canCreateTenant={canCreateTenant}
        platformPolicy={platformPolicy}
        onCompleted={() => void loadAll(selectedTenantId)}
      />

      <TenantActionDialogs
        stepUpActive={me.security.stepUpActive}
        rotateOpen={rotateOpen}
        overlapHours={overlapHours}
        siteDetail={siteDetail}
        tenantStatusTarget={tenantStatusTarget}
        onRotateOpenChange={setRotateOpen}
        onOverlapHoursChange={setOverlapHours}
        onRotated={(res) => {
          setRotatedSecret(res);
          setNotice("已完成 client_secret 非破坏性轮换，请立即保存一次性明文新密钥。");
        }}
        onCloseTenantStatus={() => setTenantStatusTarget(null)}
        onTenantStatusChanged={async (tenant, nextStatus) => {
          setNotice(`租户「${tenant.name}」状态已变更为 ${nextStatus}。`);
          await loadAll(tenant.id);
        }}
        onSecurityRefresh={onSecurityRefresh}
      />
    </div>
  );
}

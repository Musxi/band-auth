import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  Play,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import { OnboardingWizard } from "@/components/onboarding-wizard";
import {
  adminApi,
  LOGIN_METHOD_LABELS,
  POLICY_SOURCE_LABELS,
  type AdminMeResponse,
  type PlatformPolicyData,
  type PolicySource,
  type SiteDetailResponse,
  type SiteItem,
  type TenantListItem,
} from "@/lib/admin-auth";

function SourceBadge({ source }: { source: PolicySource }) {
  const variant =
    source === "site" ? "default" : source === "tenant" ? "secondary" : "outline";
  return (
    <Badge variant={variant} className="text-[10px]">
      {POLICY_SOURCE_LABELS[source]}
    </Badge>
  );
}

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
  const [selectedTenantId, setSelectedTenantId] = useState<string>("");
  const [siteQuery, setSiteQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // 新建租户弹窗
  const [createTenantOpen, setCreateTenantOpen] = useState(false);
  const [newTenantName, setNewTenantName] = useState("");
  const [newTenantSlug, setNewTenantSlug] = useState("");
  const [creatingTenant, setCreatingTenant] = useState(false);

  // 租户策略编辑
  const [tenantPolicySubScope, setTenantPolicySubScope] = useState<"tenant" | "site">("tenant");
  const [tenantPolicySilentSso, setTenantPolicySilentSso] = useState<"off" | "on" | "ask">("off");
  const [tenantPolicyRequireRealEmail, setTenantPolicyRequireRealEmail] = useState(false);
  const [savingTenantPolicy, setSavingTenantPolicy] = useState(false);

  // 6 步接入向导
  const [wizardOpen, setWizardOpen] = useState(false);

  // 站点详情抽屉
  const [activeSiteId, setActiveSiteId] = useState<string | null>(null);
  const [siteDetail, setSiteDetail] = useState<SiteDetailResponse | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [sitePolicySilentSso, setSitePolicySilentSso] = useState<"" | "off" | "on" | "ask">("");
  const [sitePolicySubScope, setSitePolicySubScope] = useState<"" | "tenant" | "site">("");
  const [sitePolicyMethods, setSitePolicyMethods] = useState<string[]>([]);
  const [savingSitePolicy, setSavingSitePolicy] = useState(false);

  // 轮换密钥高危弹窗 & 一次性展示
  const [rotateOpen, setRotateOpen] = useState(false);
  const [overlapHours, setOverlapHours] = useState(24);
  const [rotatedSecret, setRotatedSecret] = useState<{
    clientId: string;
    clientSecret: string;
    overlapExpiresAt: string | null;
  } | null>(null);
  const [copiedRotated, setCopiedRotated] = useState(false);

  // 停用/恢复租户高危弹窗
  const [tenantStatusTarget, setTenantStatusTarget] = useState<{
    tenant: TenantListItem;
    nextStatus: "active" | "suspended";
  } | null>(null);

  // 盲匹配与脱敏用户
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

  // 抽屉内预演测试
  const [drawerPreviewChecks, setDrawerPreviewChecks] = useState<
    Array<{ name: string; passed: boolean; value: string }> | null
  >(null);
  const [drawerPreviewRunning, setDrawerPreviewRunning] = useState(false);

  const canCreateTenant = me.access.canWriteTenants;
  const canCreateSites =
    (me.access.canCreateSites ??
      (me.access.platformRole === "super_admin" || me.access.effectiveRole === "tenant_admin")) &&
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

      const targetTenant =
        preserveTenantId ??
        selectedTenantId ??
        "";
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
    if (me.access.platformRole === "super_admin") return true;
    return me.access.tenantGrants.some(
      (g) => g.tenantId === selectedTenant.id && g.role === "tenant_admin" && g.siteId === null,
    );
  }, [selectedTenant, me.access]);

  useEffect(() => {
    if (!selectedTenant) return;
    setTenantPolicySubScope(selectedTenant.effectivePolicy.subScope);
    setTenantPolicySilentSso(selectedTenant.effectivePolicy.silentSso);
    setTenantPolicyRequireRealEmail(selectedTenant.effectivePolicy.requireRealEmail);
  }, [selectedTenant]);

  async function openSiteDrawer(siteId: string) {
    setActiveSiteId(siteId);
    setLoadingDetail(true);
    setRotatedSecret(null);
    setBlindResult(null);
    setDrawerPreviewChecks(null);
    setError("");
    try {
      const [detail, usersRes] = await Promise.all([
        adminApi.getSiteDetail(siteId),
        adminApi.listSiteUsers(siteId),
      ]);
      setSiteDetail(detail);
      setSitePolicySilentSso((detail.sitePolicy?.silentSso as "" | "off" | "on" | "ask") ?? "");
      setSitePolicySubScope((detail.sitePolicy?.subScope as "" | "tenant" | "site") ?? "");
      setSitePolicyMethods([...detail.site.effectivePolicy.loginMethods]);
      setSiteUsers({ masked: usersRes.masked, users: usersRes.users });
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载站点详情失败");
    } finally {
      setLoadingDetail(false);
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

  async function handleBlindMatch() {
    if (!siteDetail || !blindValue.trim()) return;
    setBlindRunning(true);
    setError("");
    try {
      const res = await adminApi.blindMatch(siteDetail.site.id, {
        identifierType: blindType,
        value: blindValue.trim(),
      });
      setBlindResult(res);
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
        <Badge variant={row.status === "active" ? "default" : "destructive"}>
          {row.status === "active" ? "运行中" : "已停用"}
        </Badge>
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
            租户 → 站点两级治理、三层策略继承标注、6 步接入向导、非破坏性密钥轮换与盲匹配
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

      {/* 第一级：租户目录卡片 */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-medium">租户目录（点击筛选下属站点与租户级策略）</CardTitle>
              <CardDescription>共 {tenants.length} 个可见租户</CardDescription>
            </div>
            {selectedTenantId && (
              <Button size="sm" variant="ghost" onClick={() => setSelectedTenantId("")}>
                查看全部租户站点
              </Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {tenants.length === 0 ? (
            <div className="py-6 text-center text-xs text-muted-foreground">
              {loading ? "正在加载租户…" : "暂无租户记录，请点击「新建租户」或使用「6 步接入向导」创建。"}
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
                    onClick={() => setSelectedTenantId(isSelected ? "" : t.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelectedTenantId(isSelected ? "" : t.id);
                      }
                    }}
                    className={`rounded-md border p-3.5 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? "border-primary bg-primary/5"
                        : "border-border hover:bg-muted/40"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-sm">
                          <Building2 className="size-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate">{t.name}</span>
                        </div>
                        <div className="mt-0.5 font-mono text-xs text-muted-foreground">{t.slug}</div>
                      </div>
                      <Badge variant={t.status === "active" ? "default" : "destructive"}>
                        {t.status}
                      </Badge>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                      <span>
                        站点：{t.activeSiteCount}/{t.siteCount}
                      </span>
                      <span>
                        subScope={t.effectivePolicy.subScope} · silentSso={t.effectivePolicy.silentSso}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* 选中租户的二级策略管理面板 */}
          {selectedTenant && (
            <div className="mt-4 rounded-md border border-border bg-muted/20 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-medium">
                    租户级策略：{selectedTenant.name}
                    <span className="ml-2 font-mono text-xs text-muted-foreground">
                      {selectedTenant.id}
                    </span>
                  </div>
                  <div className="text-xs text-muted-foreground">
                    租户级配置会覆盖平台默认，并自动向下继承至所有未单独覆盖的站点
                  </div>
                </div>
                {canCreateTenant && (
                  <Button
                    size="sm"
                    variant={selectedTenant.status === "active" ? "destructive" : "outline"}
                    onClick={() =>
                      setTenantStatusTarget({
                        tenant: selectedTenant,
                        nextStatus: selectedTenant.status === "active" ? "suspended" : "active",
                      })
                    }
                  >
                    {selectedTenant.status === "active" ? "停用该租户" : "恢复该租户"}
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <Label htmlFor="tp-sub-scope" className="text-xs">
                    租户默认 subScope
                  </Label>
                  <select
                    id="tp-sub-scope"
                    disabled={!canManageSelectedTenant}
                    value={tenantPolicySubScope}
                    onChange={(e) => setTenantPolicySubScope(e.target.value as "tenant" | "site")}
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
                    disabled={!canManageSelectedTenant}
                    value={tenantPolicySilentSso}
                    onChange={(e) =>
                      setTenantPolicySilentSso(e.target.value as "off" | "on" | "ask")
                    }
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
                    disabled={!canManageSelectedTenant}
                    aria-label="租户要求真实邮箱"
                    onCheckedChange={setTenantPolicyRequireRealEmail}
                  />
                </div>
              </div>

              {canManageSelectedTenant && (
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={savingTenantPolicy}
                    onClick={() => void handleSaveTenantPolicy()}
                  >
                    {savingTenantPolicy ? "正在保存…" : "保存租户策略"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 第二级：站点列表 */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium">
            站点列表（OIDC Clients）
            {selectedTenant ? ` · ${selectedTenant.name}` : ""}
          </CardTitle>
          <CardDescription>点击任意站点行打开右侧详情抽屉，查看三层策略继承标注、轮换密钥与盲匹配</CardDescription>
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

      {/* 站点详情右侧抽屉 */}
      <Sheet open={Boolean(activeSiteId)} onOpenChange={(open) => !open && setActiveSiteId(null)}>
        <SheetContent side="right" className="w-full sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>{siteDetail?.site.displayName ?? "站点详情"}</SheetTitle>
            <SheetDescription>
              Client ID:{" "}
              <span className="font-mono">{siteDetail?.site.clientId ?? activeSiteId}</span>
            </SheetDescription>
          </SheetHeader>

          {loadingDetail || !siteDetail ? (
            <div className="px-4 py-8 text-center text-xs text-muted-foreground">正在加载站点详情…</div>
          ) : (
            <div className="flex-1 overflow-y-auto px-4">
              <Tabs defaultValue="policy" className="space-y-4">
                <TabsList className="grid w-full grid-cols-4">
                  <TabsTrigger value="policy">三层策略</TabsTrigger>
                  <TabsTrigger value="config">基础与密钥</TabsTrigger>
                  <TabsTrigger value="blind">盲匹配/用户</TabsTrigger>
                  <TabsTrigger value="preview">预演连接</TabsTrigger>
                </TabsList>

                {/* Tab 1: 三层策略继承标注 */}
                <TabsContent value="policy" className="space-y-4">
                  <div className="rounded-md border border-border p-3 space-y-2 text-xs">
                    <div className="font-medium text-foreground">当前生效策略与继承来源（平台 → 租户 → 站点）</div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">sub 作用域（subScope）</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-medium">{siteDetail.site.effectivePolicy.subScope}</span>
                        <SourceBadge source={siteDetail.site.effectivePolicy.sources.subScope} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">静默登录（silentSso）</span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-medium">{siteDetail.site.effectivePolicy.silentSso}</span>
                        <SourceBadge source={siteDetail.site.effectivePolicy.sources.silentSso} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">要求真实邮箱</span>
                      <div className="flex items-center gap-1.5">
                        <span>{siteDetail.site.effectivePolicy.requireRealEmail ? "是" : "否"}</span>
                        <SourceBadge source={siteDetail.site.effectivePolicy.sources.requireRealEmail} />
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground">登录方式来源</span>
                      <SourceBadge source={siteDetail.site.effectivePolicy.sources.loginMethods} />
                    </div>
                  </div>

                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label htmlFor="sp-sub-scope" className="text-xs">
                          站点 subScope 覆盖
                        </Label>
                        <select
                          id="sp-sub-scope"
                          disabled={!canWriteSites}
                          value={sitePolicySubScope}
                          onChange={(e) =>
                            setSitePolicySubScope(e.target.value as "" | "tenant" | "site")
                          }
                          className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                        >
                          <option value="">继承租户</option>
                          <option value="tenant">tenant</option>
                          <option value="site">site</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="sp-silent-sso" className="text-xs">
                          站点 silentSso 覆盖
                        </Label>
                        <select
                          id="sp-silent-sso"
                          disabled={!canWriteSites}
                          value={sitePolicySilentSso}
                          onChange={(e) =>
                            setSitePolicySilentSso(e.target.value as "" | "off" | "on" | "ask")
                          }
                          className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                        >
                          <option value="">继承租户</option>
                          <option value="off">off</option>
                          <option value="on">on</option>
                          <option value="ask">ask</option>
                        </select>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="text-xs font-medium text-muted-foreground">站点登录方式</div>
                      <div className="rounded-md border border-border">
                        {["email_password", "username_password", "passkey", "social_google", "social_github", "wechat_qr"].map(
                          (method) => {
                            const allowed = siteDetail.platformPolicy.loginMethods.includes(method);
                            return (
                              <div
                                key={method}
                                className="flex items-center justify-between border-b border-border px-3 py-2 text-xs last:border-0"
                              >
                                <div className="flex items-center gap-2">
                                  <span>{LOGIN_METHOD_LABELS[method] ?? method}</span>
                                  {!allowed && <Badge variant="secondary">平台未开放</Badge>}
                                </div>
                                <Switch
                                  checked={sitePolicyMethods.includes(method)}
                                  disabled={!allowed || !canWriteSites}
                                  aria-label={`站点登录方式 ${method}`}
                                  onCheckedChange={(checked) => {
                                    if (!checked && sitePolicyMethods.length <= 1) {
                                      setError("至少必须保留一种可用登录方式");
                                      return;
                                    }
                                    setSitePolicyMethods((prev) =>
                                      checked
                                        ? [...new Set([...prev, method])]
                                        : prev.filter((m) => m !== method),
                                    );
                                  }}
                                />
                              </div>
                            );
                          },
                        )}
                      </div>
                    </div>

                    {canWriteSites && (
                      <div className="flex flex-wrap justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={savingSitePolicy}
                          onClick={() => void handleSaveSitePolicy(true)}
                        >
                          清除站点覆盖（继承租户）
                        </Button>
                        <Button
                          size="sm"
                          disabled={savingSitePolicy}
                          onClick={() => void handleSaveSitePolicy(false)}
                        >
                          {savingSitePolicy ? "正在保存…" : "保存站点策略"}
                        </Button>
                      </div>
                    )}
                  </div>
                </TabsContent>

                {/* Tab 2: 基础配置与密钥轮换 */}
                <TabsContent value="config" className="space-y-4 text-xs">
                  <div className="rounded-md border border-border p-3 space-y-1.5">
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">所属租户</span>
                      <span className="font-medium">{siteDetail.site.tenantName}</span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">安全四字段基线</span>
                      <span className="font-mono text-right">
                        {siteDetail.site.securityBaseline.subjectType} · PKCE=
                        {siteDetail.site.securityBaseline.requirePKCE ? "S256" : "off"} · EndSession=
                        {siteDetail.site.securityBaseline.enableEndSession ? "on" : "off"} · SkipConsent=
                        {siteDetail.site.securityBaseline.skipConsent ? "on" : "off"}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">回调地址（redirectUris）</span>
                      <span className="font-mono break-all text-right">
                        {siteDetail.site.redirectUris.join(", ")}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-muted-foreground">已审核元数据（verified）</span>
                      <Badge variant={siteDetail.site.verified ? "default" : "secondary"}>
                        {siteDetail.site.verified ? "已认证" : "未认证"}
                      </Badge>
                    </div>
                  </div>

                  {rotatedSecret && (
                    <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-800 dark:text-amber-300">
                        <KeyRound className="size-4" />
                        新 client_secret（仅显示一次）
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <code
                          data-testid="rotated-client-secret"
                          className="break-all rounded bg-background px-1.5 py-0.5 font-mono select-all"
                        >
                          {rotatedSecret.clientSecret}
                        </code>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await navigator.clipboard.writeText(rotatedSecret.clientSecret).catch(() => {});
                            setCopiedRotated(true);
                            setTimeout(() => setCopiedRotated(false), 2000);
                          }}
                        >
                          {copiedRotated ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                        </Button>
                      </div>
                      {rotatedSecret.overlapExpiresAt && (
                        <div className="text-[11px] text-muted-foreground">
                          旧密钥将在 {new Date(rotatedSecret.overlapExpiresAt).toLocaleString("zh-CN")} 前并存有效
                        </div>
                      )}
                    </div>
                  )}

                  {canRotateSecret && (
                    <div className="rounded-md border border-border p-3 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-medium text-foreground">非破坏性轮换 client_secret</div>
                        <div className="text-muted-foreground">
                          新旧密钥在重叠窗口内并存有效，需通过高危 TOTP step-up 二次确认
                        </div>
                      </div>
                      <Button size="sm" variant="destructive" onClick={() => setRotateOpen(true)}>
                        轮换密钥
                      </Button>
                    </div>
                  )}
                </TabsContent>

                {/* Tab 3: 盲匹配与脱敏用户视图 */}
                <TabsContent value="blind" className="space-y-4 text-xs">
                  <div className="rounded-md border border-border p-3 space-y-2.5">
                    <div className="font-medium text-foreground">盲匹配（FR-B24，不回传 PII）</div>
                    <div className="flex flex-wrap gap-2">
                      <select
                        aria-label="盲匹配标识符类型"
                        value={blindType}
                        onChange={(e) => setBlindType(e.target.value as "email" | "phone")}
                        className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                      >
                        <option value="email">邮箱</option>
                        <option value="phone">手机号</option>
                      </select>
                      <Input
                        className="h-8 flex-1 min-w-[160px] text-xs"
                        placeholder="输入完整邮箱或手机号…"
                        value={blindValue}
                        onChange={(e) => setBlindValue(e.target.value)}
                      />
                      <Button
                        size="sm"
                        disabled={blindRunning || !blindValue.trim() || !canWriteSites}
                        onClick={() => void handleBlindMatch()}
                      >
                        <Search className="mr-1 size-3.5" />
                        查询
                      </Button>
                    </div>
                    {blindResult && (
                      <div className="rounded bg-muted/50 p-2.5 font-mono space-y-1">
                        <div>matched: {String(blindResult.matched)}</div>
                        {blindResult.sub && <div className="break-all">sub: {blindResult.sub}</div>}
                        {blindResult.authorizedAt && <div>authorizedAt: {blindResult.authorizedAt}</div>}
                        <div className="text-muted-foreground">
                          今日配额：{blindResult.quota.used} / {blindResult.quota.limit}
                        </div>
                      </div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">本站已授权用户</span>
                      {siteUsers?.masked && <Badge variant="secondary">pairwise 已脱敏</Badge>}
                    </div>
                    <div className="rounded-md border border-border divide-y divide-border">
                      {!siteUsers || siteUsers.users.length === 0 ? (
                        <div className="p-3 text-muted-foreground">暂无授权用户记录</div>
                      ) : (
                        siteUsers.users.map((u) => (
                          <div key={u.sub} className="p-2.5 space-y-0.5">
                            <div className="font-mono break-all text-foreground">{u.sub}</div>
                            <div className="text-[11px] text-muted-foreground">
                              授权时间：{new Date(u.authorizedAt).toLocaleString("zh-CN")}
                              {u.email ? ` · ${u.email}` : ""}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </TabsContent>

                {/* Tab 4: 预演连接 */}
                <TabsContent value="preview" className="space-y-3 text-xs">
                  <div className="rounded-md border border-border p-3 space-y-2">
                    <div className="font-medium">配置一致性预演 ticket 校验</div>
                    <p className="text-muted-foreground">
                      签发绑定 issuer / clientId / redirectUri 的 D1 预演票据并立即执行一致性守卫校验。
                    </p>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={drawerPreviewRunning || !canWriteSites}
                      onClick={() => void handleDrawerPreview()}
                    >
                      <Play className="mr-1.5 size-3.5" />
                      {drawerPreviewRunning ? "正在校验…" : "发起并验证预演票据"}
                    </Button>
                  </div>

                  {drawerPreviewChecks && (
                    <div className="rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3 space-y-1.5">
                      <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="size-4" />
                        预演校验全部通过
                      </div>
                      {drawerPreviewChecks.map((c) => (
                        <div key={c.name} className="flex justify-between gap-2">
                          <span className="text-muted-foreground">{c.name}</span>
                          <span className="font-mono">{c.value}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </TabsContent>
              </Tabs>
            </div>
          )}

          <SheetFooter>
            <Button variant="outline" onClick={() => setActiveSiteId(null)}>
              关闭
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {/* 新建租户弹窗 */}
      <Dialog open={createTenantOpen} onOpenChange={setCreateTenantOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>新建租户</DialogTitle>
            <DialogDescription>创建新机构租户并自动初始化默认租户策略</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-1.5">
              <Label htmlFor="new-tenant-name">租户名称</Label>
              <Input
                id="new-tenant-name"
                placeholder="例如：北极星大学"
                value={newTenantName}
                onChange={(e) => setNewTenantName(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="new-tenant-slug">唯一标识（slug）</Label>
              <Input
                id="new-tenant-slug"
                placeholder="例如：polaris-edu"
                value={newTenantSlug}
                onChange={(e) => setNewTenantSlug(e.target.value)}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateTenantOpen(false)}>
              取消
            </Button>
            <Button disabled={creatingTenant} onClick={() => void handleCreateTenant()}>
              {creatingTenant ? "创建中…" : "确认创建"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 6 步接入向导 */}
      <OnboardingWizard
        open={wizardOpen}
        onOpenChange={setWizardOpen}
        tenants={tenants}
        canCreateTenant={canCreateTenant}
        platformPolicy={platformPolicy}
        onCompleted={() => void loadAll(selectedTenantId)}
      />

      {/* 高危弹窗：轮换 client_secret */}
      <HighRiskDialog
        open={rotateOpen}
        onOpenChange={setRotateOpen}
        title="确认轮换站点 client_secret？"
        desc="将生成全新的高熵 client_secret 并仅显示一次；旧密钥在重叠窗口到期后自动失效。"
        confirmText="确认轮换密钥"
        stepUpActive={me.security.stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          if (!siteDetail) return;
          const res = await adminApi.rotateSiteSecret(siteDetail.site.id, {
            overlapHours,
            reason,
            totpCode,
          });
          setRotatedSecret(res);
          setNotice("已完成 client_secret 非破坏性轮换，请立即保存一次性明文新密钥。");
          onSecurityRefresh();
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="rotate-overlap-hours" className="text-xs">
            新旧密钥重叠窗口（小时，默认 24，0 表示旧密钥立即失效）
          </Label>
          <Input
            id="rotate-overlap-hours"
            type="number"
            min={0}
            max={168}
            value={overlapHours}
            onChange={(e) => setOverlapHours(Math.max(0, Math.min(168, Number(e.target.value) || 0)))}
          />
        </div>
      </HighRiskDialog>

      {/* 高危弹窗：停用/恢复租户 */}
      <HighRiskDialog
        open={Boolean(tenantStatusTarget)}
        onOpenChange={(open) => !open && setTenantStatusTarget(null)}
        title={
          tenantStatusTarget?.nextStatus === "suspended"
            ? `确认停用租户「${tenantStatusTarget.tenant.name}」？`
            : `确认恢复租户「${tenantStatusTarget?.tenant.name ?? ""}」？`
        }
        desc={
          tenantStatusTarget?.nextStatus === "suspended"
            ? "停用后将同步禁用该租户下全部 OIDC Client、撤销活跃访问令牌并写入安全事件 Outbox。"
            : "恢复后未删除站点将立即重新启用，无需重新注册 Client。"
        }
        confirmText={tenantStatusTarget?.nextStatus === "suspended" ? "确认停用租户" : "确认恢复租户"}
        destructive={tenantStatusTarget?.nextStatus === "suspended"}
        stepUpActive={me.security.stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          if (!tenantStatusTarget) return;
          await adminApi.updateTenant(tenantStatusTarget.tenant.id, {
            status: tenantStatusTarget.nextStatus,
            reason,
            totpCode,
          });
          setNotice(
            `租户「${tenantStatusTarget.tenant.name}」状态已变更为 ${tenantStatusTarget.nextStatus}。`,
          );
          onSecurityRefresh();
          await loadAll(tenantStatusTarget.tenant.id);
        }}
      />
    </div>
  );
}

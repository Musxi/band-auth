import { useEffect, useRef, useState } from "react";
import { Layers, Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Input,
  Label,
  MetadataRow,
  PanelHeader,
  Switch,
} from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminTenantApi,
  type TenantListItem,
  type UserPoolItem,
} from "@/lib/admin-auth";

export interface TenantPoolsPanelProps {
  tenant: TenantListItem;
  canManageTenant: boolean;
  stepUpActive?: boolean;
  onPoolsChanged?: (pools: UserPoolItem[]) => void;
  onSecurityRefresh?: () => void;
}

/**
 * 租户用户池治理面板：查看默认主池与自定义池、新建池、开关终端用户自主注册及切换 subScope。
 */
export function TenantPoolsPanel({
  tenant,
  canManageTenant,
  stepUpActive = false,
  onPoolsChanged,
  onSecurityRefresh,
}: TenantPoolsPanelProps) {
  const canWrite = canManageTenant && tenant.status !== "deleted";
  const [pools, setPools] = useState<UserPoolItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [newName, setNewName] = useState("");
  const [newSlug, setNewSlug] = useState("");
  const [newSignupEnabled, setNewSignupEnabled] = useState(false);
  const [newSubScope, setNewSubScope] = useState<"pool" | "app">("pool");
  const [creating, setCreating] = useState(false);
  const [updatingPoolId, setUpdatingPoolId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserPoolItem | null>(null);

  const reqSeqRef = useRef(0);
  const onPoolsChangedRef = useRef(onPoolsChanged);
  onPoolsChangedRef.current = onPoolsChanged;

  async function loadPools(targetTenantId: string) {
    const seq = ++reqSeqRef.current;
    setLoading(true);
    setError("");
    try {
      const res = await adminTenantApi.listTenantPools(targetTenantId);
      if (seq !== reqSeqRef.current) return;
      setPools(res.pools);
      onPoolsChangedRef.current?.(res.pools);
    } catch (err) {
      if (seq !== reqSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载用户池列表失败");
    } finally {
      if (seq === reqSeqRef.current) setLoading(false);
    }
  }

  useEffect(() => {
    setError("");
    setNotice("");
    setNewName("");
    setNewSlug("");
    setNewSignupEnabled(false);
    setNewSubScope("pool");
    setDeleteTarget(null);
    void loadPools(tenant.id);
  }, [tenant.id]);

  async function handleCreatePool() {
    const name = newName.trim();
    const slug = newSlug.trim().toLowerCase();
    if (name.length < 2 || !/^[a-z0-9][a-z0-9-]{0,48}[a-z0-9]$/.test(slug)) {
      setError("请填写至少 2 字符的池名称与合法 slug（小写字母/数字/连字符）");
      return;
    }
    setCreating(true);
    setError("");
    setNotice("");
    try {
      const res = await adminTenantApi.createTenantPool(tenant.id, {
        name,
        slug,
        signupEnabled: newSignupEnabled,
        subScope: newSubScope,
      });
      setNewName("");
      setNewSlug("");
      setNewSignupEnabled(false);
      setNewSubScope("pool");
      setNotice(`已创建用户池「${res.pool.name}」(${res.pool.slug})。`);
      await loadPools(tenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建用户池失败");
    } finally {
      setCreating(false);
    }
  }

  async function handleToggleSignup(pool: UserPoolItem, nextEnabled: boolean) {
    setUpdatingPoolId(pool.id);
    setError("");
    setNotice("");
    try {
      await adminTenantApi.updatePool(pool.id, { signupEnabled: nextEnabled });
      setNotice(
        `用户池「${pool.name}」已${nextEnabled ? "开启" : "关闭"}终端用户自主注册。`,
      );
      await loadPools(tenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "更新用户池注册开关失败");
    } finally {
      setUpdatingPoolId(null);
    }
  }

  async function handleChangeSubScope(pool: UserPoolItem, nextScope: "pool" | "app") {
    if (pool.subScope === nextScope) return;
    setUpdatingPoolId(pool.id);
    setError("");
    setNotice("");
    try {
      await adminTenantApi.updatePool(pool.id, { subScope: nextScope });
      setNotice(
        `用户池「${pool.name}」subScope 已切换为 ${nextScope === "pool" ? "同池共享 (pool)" : "每应用独立 (app)"}。`,
      );
      await loadPools(tenant.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "切换 subScope 失败");
    } finally {
      setUpdatingPoolId(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs text-muted-foreground">
          每个用户池拥有独立的用户目录、会话 Cookie 与 JWKS 密钥；不同池之间的相同邮箱账号完全隔离。
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => void loadPools(tenant.id)}
        >
          <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
          刷新池列表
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
                <span>新建用户池</span>
              </span>
            }
            description="为合作伙伴、B2B 客户或子产品线划分独立用户池（默认关闭自助注册）"
          />
          <div className="space-y-3 p-4 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="new-pool-name" className="text-xs">
                  用户池名称
                </Label>
                <Input
                  id="new-pool-name"
                  placeholder="例如：合作伙伴门户"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="new-pool-slug" className="text-xs">
                  Slug 标识
                </Label>
                <Input
                  id="new-pool-slug"
                  placeholder="例如：partner"
                  value={newSlug}
                  onChange={(e) => setNewSlug(e.target.value.toLowerCase())}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="new-pool-sub-scope" className="text-xs">
                  Pairwise Sub 作用域
                </Label>
                <select
                  id="new-pool-sub-scope"
                  value={newSubScope}
                  onChange={(e) => setNewSubScope(e.target.value === "app" ? "app" : "pool")}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
                >
                  <option value="pool">pool（同池多应用共享 sub）</option>
                  <option value="app">app（每应用独立 sub）</option>
                </select>
              </div>
              <div className="flex items-end justify-between rounded-md border border-border px-3 py-2">
                <div>
                  <div className="font-medium">开放自助注册</div>
                  <div className="text-xs text-muted-foreground">默认关闭</div>
                </div>
                <Switch
                  checked={newSignupEnabled}
                  aria-label="新建池开放自主注册"
                  onCheckedChange={setNewSignupEnabled}
                />
              </div>
            </div>
            <div className="flex justify-end">
              <Button size="sm" disabled={creating} onClick={() => void handleCreatePool()}>
                <Plus className="mr-1.5 size-3.5" aria-hidden="true" />
                {creating ? "创建中…" : "创建用户池"}
              </Button>
            </div>
          </div>
        </section>
      )}

      <div className="space-y-3">
        {pools.length === 0 ? (
          <section className="overflow-hidden rounded-[8px] border border-border bg-card px-4 py-6 text-center text-xs text-muted-foreground">
            {loading ? "正在加载用户池…" : "暂无用户池数据"}
          </section>
        ) : (
          pools.map((pool) => {
            const busy = updatingPoolId === pool.id;
            return (
              <section key={pool.id} className="overflow-hidden rounded-[8px] border border-border bg-card">
                <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <Layers className="size-4 text-primary" aria-hidden="true" />
                      <span className="text-sm font-medium">{pool.name}</span>
                      <Badge variant="outline" className="font-mono text-xs">
                        {pool.slug}
                      </Badge>
                      {pool.isDefault && <Badge variant="default">默认主池</Badge>}
                      <Badge variant={pool.signupEnabled ? "default" : "secondary"}>
                        {pool.signupEnabled ? "允许自助注册" : "仅受邀/预配注册"}
                      </Badge>
                    </div>
                    <MetadataRow
                      items={[
                        { label: "池 ID", value: pool.id, mono: true },
                        { label: "应用数", value: String(pool.siteCount ?? 0) },
                        { label: "域名数", value: String(pool.domainCount ?? 0) },
                      ]}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2 rounded-md border border-border px-2.5 py-1.5 text-xs">
                      <span className="text-muted-foreground">自助注册</span>
                      <Switch
                        checked={pool.signupEnabled}
                        disabled={!canWrite || busy}
                        aria-label={`切换 ${pool.name} 自助注册`}
                        onCheckedChange={(checked) => void handleToggleSignup(pool, checked)}
                      />
                    </div>

                    <select
                      aria-label={`选择 ${pool.name} subScope`}
                      disabled={!canWrite || busy}
                      value={pool.subScope}
                      onChange={(e) =>
                        void handleChangeSubScope(pool, e.target.value === "app" ? "app" : "pool")
                      }
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      <option value="pool">sub: 同池共享 (pool)</option>
                      <option value="app">sub: 每应用独立 (app)</option>
                    </select>

                    {canWrite && !pool.isDefault && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        className="text-destructive hover:text-destructive"
                        onClick={() => setDeleteTarget(pool)}
                      >
                        <Trash2 className="mr-1 size-3.5" aria-hidden="true" />
                        删除
                      </Button>
                    )}
                  </div>
                </div>
              </section>
            );
          })
        )}
      </div>

      <HighRiskDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={`确认删除用户池「${deleteTarget?.name ?? ""}」？`}
        desc="删除前必须确保该池下无活跃应用、无绑定自定义域名且无存量用户数据；操作需 Step-Up 核验。"
        confirmText="确认删除用户池"
        destructive
        stepUpActive={stepUpActive}
        onConfirm={async ({ totpCode }) => {
          if (!deleteTarget) return;
          await adminTenantApi.deletePool(deleteTarget.id, { totpCode });
          setNotice(`已删除用户池「${deleteTarget.name}」。`);
          setDeleteTarget(null);
          await loadPools(tenant.id);
          onSecurityRefresh?.();
        }}
      >
        <div className="flex items-start gap-2 rounded-md border border-[var(--status-warning)]/40 bg-[var(--status-warning-soft)] p-2.5 text-xs text-[var(--status-warning)]">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>默认主池禁止删除；非默认池仅在零应用/零域名/零用户时允许移除。</span>
        </div>
      </HighRiskDialog>
    </div>
  );
}

import { useCallback, useEffect, useState } from "react";
import { UsersManagement } from "@band-auth/react/admin";
import { CheckCircle2, ShieldOff, Unlock } from "lucide-react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle, Input, Label } from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  adminApi,
  adminTenantApi,
  resolvePortalAccountUrl,
  type AdminMeResponse,
  type TenantListItem,
  type TombstoneItem,
  type UserPoolItem,
} from "@/lib/admin-auth";
import { TombstonesPanel } from "@/modules/users/tombstones-panel";

/**
 * 全局与租户用户治理模块：
 * - 用户池 Tab：复用 @band-auth/react/admin <UsersManagement />，联动租户与用户池筛选器，
 *   保持“受控冒充 / 全局封禁 / 解除封禁”关键文案与 Step-Up 核验；
 * - 租户成员阻断 Tab：支持对指定租户下的用户执行租户级阻断/解除阻断（Step-Up）；
 * - 多标识符墓碑 Tab：保留 365 天墓碑记录检索与核验探测。
 */
export function UsersModule({
  me,
  scopedTenantId,
  onSecurityRefresh,
}: {
  me: AdminMeResponse;
  scopedTenantId?: string;
  onSecurityRefresh: () => void;
}) {
  const canOperate =
    !me.access.isReadOnly &&
    (me.access.platformRole === "super_admin" || me.access.platformRole === "operator");

  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [pools, setPools] = useState<Array<UserPoolItem & { tenantName?: string }>>([]);
  const [tenantFilter, setTenantFilter] = useState(
    scopedTenantId || (me.access.isPlatformAdmin ? "" : (me.access.tenantGrants[0]?.tenantId ?? "")),
  );
  const [poolFilter, setPoolFilter] = useState("");
  const [impersonationCapable, setImpersonationCapable] = useState(false);

  const [tombstones, setTombstones] = useState<TombstoneItem[]>([]);
  const [tombTypeFilter, setTombTypeFilter] = useState("");
  const [probeType, setProbeType] = useState<"email" | "phone" | "unionid">("email");
  const [probeValue, setProbeValue] = useState("");
  const [probeResult, setProbeResult] = useState<{
    matched: boolean;
    identifierType: string;
    expiresAt?: string;
  } | null>(null);
  const [tombLoading, setTombLoading] = useState(false);

  const [blockUserId, setBlockUserId] = useState("");
  const [blockTenantId, setBlockTenantId] = useState(scopedTenantId ?? "");
  const [blockAction, setBlockAction] = useState<"block" | "unblock" | null>(null);

  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void Promise.all([
      adminApi.listTenants().catch(() => ({ tenants: [] as TenantListItem[] })),
      adminApi.overview().catch(() => null),
    ]).then(([tRes, ov]) => {
      if (!active) return;
      setTenants(tRes.tenants);
      setImpersonationCapable(Boolean(ov?.capabilities?.adminImpersonation));
      if (scopedTenantId) {
        setBlockTenantId(scopedTenantId);
      } else if (tRes.tenants[0]) {
        setBlockTenantId((prev) => prev || tRes.tenants[0].id);
      }
    });
    return () => {
      active = false;
    };
  }, [scopedTenantId]);

  useEffect(() => {
    if (scopedTenantId) {
      setTenantFilter(scopedTenantId);
      setBlockTenantId(scopedTenantId);
      setPoolFilter("");
    } else if (me.access.isPlatformAdmin) {
      setTenantFilter("");
      setPoolFilter("");
    }
  }, [scopedTenantId, me.access.isPlatformAdmin]);

  useEffect(() => {
    const targetTenants = tenantFilter ? tenants.filter((t) => t.id === tenantFilter) : tenants.slice(0, 15);
    if (targetTenants.length === 0) {
      setPools([]);
      return;
    }
    let cancelled = false;
    void Promise.all(
      targetTenants.map((t) =>
        adminTenantApi
          .listTenantPools(t.id)
          .then((res) => res.pools.map((p) => ({ ...p, tenantName: t.name })))
          .catch(() => []),
      ),
    ).then((batches) => {
      if (cancelled) return;
      const flat = batches.flat();
      setPools(flat);
      if (poolFilter && !flat.some((p) => p.id === poolFilter)) setPoolFilter("");
    });
    return () => {
      cancelled = true;
    };
  }, [tenants, tenantFilter, poolFilter]);

  const loadTombstones = useCallback(async (params?: { identifierType?: string; value?: string }) => {
    setTombLoading(true);
    try {
      const res = await adminApi.listTombstones(params);
      setTombstones(res.tombstones);
      setProbeResult(res.probe);
    } catch (err) {
      setError(err instanceof Error ? err.message : "查询墓碑记录失败");
    } finally {
      setTombLoading(false);
    }
  }, []);

  async function handleConfirmTenantBlock(payload: { reason: string; totpCode?: string }) {
    if (!blockAction || !blockUserId.trim() || !blockTenantId) return;
    setError("");
    setNotice("");
    if (blockAction === "block") {
      await adminApi.tenantBlockUser(blockUserId.trim(), {
        tenantId: blockTenantId,
        reason: payload.reason,
        totpCode: payload.totpCode,
      });
      setNotice(`已阻断用户 ${blockUserId.trim()} 对所选租户的访问。`);
    } else {
      await adminApi.tenantUnblockUser(blockUserId.trim(), {
        tenantId: blockTenantId,
        reason: payload.reason,
        totpCode: payload.totpCode,
      });
      setNotice(`已解除用户 ${blockUserId.trim()} 的租户访问阻断。`);
    }
    setBlockAction(null);
    onSecurityRefresh();
  }

  return (
    <div className="min-w-0 max-w-full space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">用户管理</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          管理账号状态与用户池成员：支持按租户/池筛选、创建与重置密码、强退登录会话、受控视角排查、租户访问阻断及 365 天注销保护核验
        </p>
      </div>

      {notice && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-foreground"
        >
          <CheckCircle2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
          <span>{notice}</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      <Tabs defaultValue="pool" className="min-w-0 max-w-full">
        <TabsList className="flex h-auto w-full max-w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="pool">全局与池用户管理</TabsTrigger>
          <TabsTrigger value="tenant-block">租户访问阻断</TabsTrigger>
          <TabsTrigger value="tombstones" onClick={() => void loadTombstones()}>
            365 天多标识符墓碑（{tombstones.length}）
          </TabsTrigger>
        </TabsList>

        <TabsContent value="pool" className="mt-4 min-w-0 max-w-full space-y-3">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3">
            {scopedTenantId ? (
              <Badge variant="secondary" className="h-9 px-3 text-xs font-medium">
                当前工作区租户：{tenants.find((t) => t.id === scopedTenantId)?.name ?? scopedTenantId}
              </Badge>
            ) : (
              tenants.length > 0 && (
                <select
                  aria-label="按租户筛选"
                  className="h-9 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2.5 text-xs sm:w-auto sm:max-w-[260px]"
                  value={tenantFilter}
                  onChange={(e) => {
                    setTenantFilter(e.target.value);
                    setPoolFilter("");
                  }}
                >
                  {me.access.isPlatformAdmin && <option value="">全部租户</option>}
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      租户：{t.name}
                    </option>
                  ))}
                </select>
              )
            )}
            <select
              aria-label="按用户池筛选"
              className="h-9 w-full min-w-0 max-w-full rounded-md border border-input bg-background px-2.5 text-xs sm:w-auto sm:max-w-[260px]"
              value={poolFilter}
              onChange={(e) => setPoolFilter(e.target.value)}
            >
              <option value="">全部用户池</option>
              {pools.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.tenantName ? `${p.tenantName} / ` : ""}
                  {p.name} ({p.slug})
                </option>
              ))}
            </select>
          </div>

          <UsersManagement
            tenantId={tenantFilter || undefined}
            poolId={poolFilter || undefined}
            readOnly={!canOperate}
            allowCreate={canOperate}
            allowInvite={canOperate}
            allowImpersonate={impersonationCapable && canOperate}
            localization={{
              users: {
                impersonate: "受控冒充",
                banUser: "全局封禁",
                unbanUser: "解除封禁",
              },
            }}
            onImpersonated={(res) => {
              setNotice(
                `已切换为受控冒充会话（目标：${res.impersonating.targetUser.email}），可前往门户 ${resolvePortalAccountUrl()} 排查问题。`,
              );
              onSecurityRefresh();
            }}
            onStopImpersonating={() => {
              setNotice("已退出受控冒充并恢复管理员会话。");
              onSecurityRefresh();
            }}
          />
        </TabsContent>

        <TabsContent value="tenant-block" className="mt-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">租户级成员访问阻断</CardTitle>
              <CardDescription>
                仅阻断指定用户对特定租户及其旗下应用的登录与授权，不影响其在其他租户或用户池的账号状态（高危操作需二次安全确认）。
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="tenant-block-uid">目标用户 ID</Label>
                  <Input
                    id="tenant-block-uid"
                    value={blockUserId}
                    onChange={(e) => setBlockUserId(e.target.value)}
                    placeholder="输入 userId"
                    disabled={!canOperate}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="tenant-block-tid">目标租户</Label>
                  <select
                    id="tenant-block-tid"
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-75"
                    value={blockTenantId}
                    onChange={(e) => setBlockTenantId(e.target.value)}
                    disabled={!canOperate || Boolean(scopedTenantId) || tenants.length === 0}
                  >
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.slug})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={!canOperate || !blockUserId.trim() || !blockTenantId}
                  onClick={() => setBlockAction("block")}
                >
                  <ShieldOff className="mr-1.5 size-3.5" aria-hidden="true" />
                  租户阻断
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={!canOperate || !blockUserId.trim() || !blockTenantId}
                  onClick={() => setBlockAction("unblock")}
                >
                  <Unlock className="mr-1.5 size-3.5" aria-hidden="true" />
                  解除阻断
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="tombstones" className="mt-4">
          <TombstonesPanel
            tombstones={tombstones}
            tombTypeFilter={tombTypeFilter}
            probeType={probeType}
            probeValue={probeValue}
            probeResult={probeResult}
            tombLoading={tombLoading}
            onTombTypeFilterChange={setTombTypeFilter}
            onProbeTypeChange={setProbeType}
            onProbeValueChange={setProbeValue}
            onRunProbe={() =>
              void loadTombstones({
                identifierType: probeType,
                value: probeValue.trim() || undefined,
              })
            }
            onClearProbe={() => {
              setProbeValue("");
              setProbeResult(null);
              void loadTombstones({ identifierType: tombTypeFilter || undefined });
            }}
          />
        </TabsContent>
      </Tabs>

      <HighRiskDialog
        open={blockAction !== null}
        onOpenChange={(open) => {
          if (!open) setBlockAction(null);
        }}
        title={blockAction === "block" ? "确认租户阻断" : "确认解除阻断"}
        desc={`将对用户 ${blockUserId} 在选定租户下执行${blockAction === "block" ? "访问阻断" : "解除阻断"}并记入安全审计日志。`}
        confirmText={blockAction === "block" ? "确认租户阻断" : "确认解除阻断"}
        destructive={blockAction === "block"}
        stepUpActive={me.security.stepUpActive}
        onConfirm={handleConfirmTenantBlock}
      />
    </div>
  );
}

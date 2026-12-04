import { useCallback, useEffect, useRef, useState } from "react";
import { Ban, CheckCircle2, LogOut, RefreshCw, Search, ShieldOff, Unlock, UserCheck } from "lucide-react";
import { Button, Card, CardContent, MetadataRow, StatusText } from "@idp/ui";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  adminApi, adminTenantApi, resolvePortalAccountUrl,
  type AdminMeResponse, type PlatformUserItem, type TenantListItem, type TombstoneItem, type UserPoolItem,
} from "@/lib/admin-auth";
import { TombstonesPanel } from "@/modules/users/tombstones-panel";
import { UserActionsDialog, type UserActionDialogState } from "@/modules/users/user-actions-dialog";

const SEARCH_DEBOUNCE_MS = 300;

export function UsersModule({
  me,
  onSecurityRefresh,
}: {
  me: AdminMeResponse;
  onSecurityRefresh: () => void;
}) {
  const canOperate =
    !me.access.isReadOnly &&
    (me.access.platformRole === "super_admin" || me.access.platformRole === "operator");

  const [users, setUsers] = useState<PlatformUserItem[]>([]);
  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [pools, setPools] = useState<Array<UserPoolItem & { tenantName?: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [serverQuery, setServerQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [tenantFilter, setTenantFilter] = useState(
    me.access.isPlatformAdmin ? "" : (me.access.tenantGrants[0]?.tenantId ?? ""),
  );
  const [poolFilter, setPoolFilter] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [dialogState, setDialogState] = useState<UserActionDialogState>(null);
  const [selectedTenantId, setSelectedTenantId] = useState("");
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

  // 请求序号用于防止慢响应覆盖最新的服务端检索结果
  const usersRequestSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);
  const selectedTenantIdRef = useRef(selectedTenantId);
  selectedTenantIdRef.current = selectedTenantId;

  const loadUsers = useCallback(
    async (
      qOverride?: string,
      statusOverride?: string,
      poolOverride?: string,
      tenantOverride?: string,
    ) => {
      const reqSeq = ++usersRequestSeqRef.current;
      const effectiveQ = (qOverride ?? serverQuery).trim();
      const effectiveStatus = statusOverride ?? statusFilter;
      const effectivePool = poolOverride ?? poolFilter;
      const effectiveTenant = tenantOverride ?? tenantFilter;
      setLoading(true);
      setError("");
      try {
        const [usersRes, tenantsRes, overviewRes] = await Promise.all([
          adminApi.listUsers({
            q: effectiveQ || undefined,
            status: effectiveStatus || undefined,
            poolId: effectivePool || undefined,
            tenantId: effectiveTenant || undefined,
          }),
          adminApi.listTenants(),
          adminApi.overview().catch(() => null),
        ]);
        if (reqSeq !== usersRequestSeqRef.current) return;
        setUsers(usersRes.users);
        setTenants(tenantsRes.tenants);
        setImpersonationCapable(Boolean(overviewRes?.capabilities?.adminImpersonation));
        if (!selectedTenantIdRef.current && tenantsRes.tenants[0]) {
          setSelectedTenantId(tenantsRes.tenants[0].id);
        }
      } catch (err) {
        if (reqSeq !== usersRequestSeqRef.current) return;
        setError(err instanceof Error ? err.message : "加载全局用户列表失败");
      } finally {
        if (reqSeq === usersRequestSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [serverQuery, statusFilter, poolFilter, tenantFilter],
  );

  async function loadTombstones(params?: { identifierType?: string; value?: string }) {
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
  }

  // 搜索框防抖同步到服务端检索条件
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === serverQuery) return;
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      setServerQuery(trimmed);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [query, serverQuery]);

  useEffect(() => {
    void loadUsers(serverQuery, statusFilter, poolFilter, tenantFilter);
  }, [loadUsers, serverQuery, statusFilter, poolFilter, tenantFilter]);

  useEffect(() => {
    const targetTenants = tenantFilter
      ? tenants.filter((t) => t.id === tenantFilter)
      : tenants.slice(0, 15);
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
      setPoolFilter((prev) => (prev && !flat.some((p) => p.id === prev) ? "" : prev));
    });
    return () => {
      cancelled = true;
    };
  }, [tenants, tenantFilter]);

  useEffect(() => {
    void loadTombstones({ identifierType: tombTypeFilter || undefined });
  }, [tombTypeFilter]);

  // 回车或点击「查询」按钮时跳过防抖立即请求服务端
  function handleImmediateSearch() {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const trimmed = query.trim();
    if (trimmed !== serverQuery) {
      setServerQuery(trimmed);
    } else {
      void loadUsers(trimmed, statusFilter);
    }
  }

  async function handleConfirmHighRisk(payload: { reason: string; totpCode?: string }) {
    if (!dialogState) return;
    const reason = payload.reason.trim();
    if (!reason) throw new Error("必须填写操作原因以记入审计日志");

    if (dialogState.mode === "impersonate") {
      const res = await adminApi.impersonateUser({
        targetUserId: dialogState.user.id,
        reason,
        totpCode: payload.totpCode,
      });
      setNotice(
        `已进入受控冒充模式（目标用户：${res.impersonating.targetUser.email}），正在前往用户端自助中心…`,
      );
      setDialogState(null);
      window.location.assign(resolvePortalAccountUrl());
      return;
    }

    if (dialogState.mode === "ban") {
      const res = await adminApi.banUser(dialogState.user.id, {
        reason,
        totpCode: payload.totpCode,
      });
      setNotice(
        `已全局封禁 ${dialogState.user.email}，立即失效 ${res.revokedSessions} 个会话并入队 ${res.outboxEventsEnqueued} 条安全登出事件。`,
      );
    } else if (dialogState.mode === "unban") {
      await adminApi.unbanUser(dialogState.user.id, { reason, totpCode: payload.totpCode });
      setNotice(`已解除 ${dialogState.user.email} 的全局封禁状态。`);
    } else if (dialogState.mode === "revoke_all_sessions") {
      const res = await adminApi.revokeAllUserSessions(dialogState.user.id, {
        reason,
        totpCode: payload.totpCode,
      });
      setNotice(
        `已踢出 ${dialogState.user.email} 的全部设备会话，共撤销 ${res.revokedCount} 个活跃会话并入队 ${res.outboxEventsEnqueued} 条全站登出事件。`,
      );
    } else if (dialogState.mode === "tenant_block") {
      if (!selectedTenantId) throw new Error("请选择要执行阻断的目标租户");
      const res = await adminApi.tenantBlockUser(dialogState.user.id, {
        tenantId: selectedTenantId,
        reason,
        totpCode: payload.totpCode,
      });
      setNotice(
        `已对 ${dialogState.user.email} 执行租户级阻断（影响 ${res.affectedSites} 个站点，入队 ${res.outboxEventsEnqueued} 条事件），其他租户不受影响。`,
      );
    } else {
      if (!selectedTenantId) throw new Error("请选择要解除阻断的目标租户");
      await adminApi.tenantUnblockUser(dialogState.user.id, {
        tenantId: selectedTenantId,
        reason,
        totpCode: payload.totpCode,
      });
      setNotice(`已解除 ${dialogState.user.email} 在所选租户的阻断状态。`);
    }

    onSecurityRefresh();
    await loadUsers();
  }

  const userColumns: readonly DataTableColumn<PlatformUserItem>[] = [
    {
      key: "user",
      header: "用户",
      cell: (row) => (
        <div className="min-w-0">
          <div className="truncate font-medium text-foreground">{row.name}</div>
          <div className="truncate font-mono text-[11px] text-muted-foreground">{row.id}</div>
        </div>
      ),
    },
    {
      key: "email",
      header: "邮箱状态",
      cell: (row) => (
        <div className="space-y-1">
          <div className="truncate text-xs">
            {row.isSyntheticEmail ? "合成占位邮箱（零发信）" : row.email}
          </div>
          <MetadataRow
            items={[
              {
                label: "校验",
                value: row.isSyntheticEmail
                  ? "合成隔离"
                  : row.emailVerified
                    ? "已验证"
                    : "未验证",
              },
              ...(row.twoFactorEnabled ? [{ label: "保护", value: "2FA" }] : []),
            ]}
          />
        </div>
      ),
    },
    {
      key: "tenants",
      header: "租户成员关系",
      cell: (row) =>
        row.memberships.length === 0 ? (
          <span className="text-xs text-muted-foreground">—</span>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {row.memberships.map((m) =>
              m.status === "suspended" ? (
                <span
                  key={m.tenantId}
                  className="inline-flex items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-xs text-destructive"
                >
                  <span className="font-medium">{m.tenantName}</span>
                  <StatusText tone="danger" label="已阻断" className="text-[11px]" />
                </span>
              ) : (
                <span
                  key={m.tenantId}
                  className="inline-flex items-center gap-1 rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs text-muted-foreground"
                >
                  <span className="font-medium text-foreground/90">{m.tenantName}</span>
                  <span aria-hidden="true">·</span>
                  <span>{m.status === "active" ? "正常" : m.status}</span>
                </span>
              ),
            )}
          </div>
        ),
    },
    {
      key: "status",
      header: "账号状态",
      cell: (row) => {
        const tone = row.banned ? "danger" : row.lifecycleStatus === "deleting" ? "warning" : "nominal";
        const label = row.banned ? "全局封禁" : row.lifecycleStatus === "deleting" ? "注销冷静期" : "正常";
        return (
          <div className="space-y-0.5">
            <StatusText tone={tone} label={label} />
            {row.banReason && (
              <div className="max-w-[160px] truncate text-[11px] text-destructive">原因：{row.banReason}</div>
            )}
            <div className="text-[11px] text-muted-foreground tabular-nums">活跃会话：{row.activeSessions}</div>
          </div>
        );
      },
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      cell: (row) => {
        if (!canOperate) {
          return <span className="text-xs text-muted-foreground">只读</span>;
        }
        const isSelf = row.id === me.user.id;
        return (
          <div className="flex flex-wrap justify-end gap-1.5">
            {impersonationCapable &&
              me.access.platformRole === "super_admin" &&
              !isSelf &&
              !row.banned &&
              !String(row.role || "")
                .split(",")
                .map((x) => x.trim().toLowerCase())
                .some((r) => ["super_admin", "admin", "operator", "auditor"].includes(r)) && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDialogState({ mode: "impersonate", user: row })}
                >
                  <UserCheck className="mr-1 size-3.5" aria-hidden="true" />
                  受控冒充
                </Button>
              )}
            <Button
              size="sm"
              variant="outline"
              disabled={isSelf}
              title={isSelf ? "不能在此处踢出当前管理员本人会话" : "立即失效全部会话并派发全站登出"}
              onClick={() => setDialogState({ mode: "revoke_all_sessions", user: row })}
            >
              <LogOut className="mr-1 size-3.5" aria-hidden="true" />
              踢出全部设备
            </Button>
            {!row.banned ? (
              <Button
                size="sm"
                variant="destructive"
                disabled={isSelf}
                onClick={() => setDialogState({ mode: "ban", user: row })}
              >
                <Ban className="mr-1 size-3.5" aria-hidden="true" />
                全局封禁
              </Button>
            ) : (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialogState({ mode: "unban", user: row })}
              >
                <Unlock className="mr-1 size-3.5" aria-hidden="true" />
                解除封禁
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (row.memberships[0]) setSelectedTenantId(row.memberships[0].tenantId);
                setDialogState({ mode: "tenant_block", user: row });
              }}
            >
              <ShieldOff className="mr-1 size-3.5" aria-hidden="true" />
              租户阻断
            </Button>
            {row.memberships.some((m) => m.status === "suspended") && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const suspended = row.memberships.find((m) => m.status === "suspended");
                  if (suspended) setSelectedTenantId(suspended.tenantId);
                  setDialogState({ mode: "tenant_unblock", user: row });
                }}
              >
                <Unlock className="mr-1 size-3.5" aria-hidden="true" />
                解除阻断
              </Button>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">用户管理</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            全局用户池治理：区分全局封禁、一键全设备踢出与租户级阻断（强制二次确认、原因与 TOTP Step-Up），并提供 365 天多标识符墓碑查询
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void loadUsers()} disabled={loading}>
          <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
          刷新
        </Button>
      </div>

      {notice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-foreground"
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

      <Tabs defaultValue="pool">
        <TabsList>
          <TabsTrigger value="pool">全局用户池（{users.length}）</TabsTrigger>
          <TabsTrigger value="tombstones">365 天多标识符墓碑（{tombstones.length}）</TabsTrigger>
        </TabsList>

        <TabsContent value="pool" className="mt-4">
          <Card>
            <CardContent
              className="pt-6"
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.target as HTMLElement)?.tagName === "INPUT") {
                  e.preventDefault();
                  handleImmediateSearch();
                }
              }}
            >
              <DataTable
                columns={userColumns}
                data={users}
                rowKey={(r) => r.id}
                searchValue={query}
                onSearchChange={setQuery}
                searchPlaceholder="按邮箱、显示名或用户 ID 服务端检索（回车立即查询）..."
                toolbarExtra={
                  <>
                    <Button type="button" size="sm" variant="outline" disabled={loading} onClick={handleImmediateSearch}>
                      <Search className="mr-1 size-3.5" aria-hidden="true" />查询
                    </Button>
                    {tenants.length > 0 && (
                      <select
                        aria-label="按租户筛选"
                        className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                        value={tenantFilter}
                        onChange={(e) => { setTenantFilter(e.target.value); setPoolFilter(""); }}
                      >
                        {me.access.isPlatformAdmin && <option value="">全部租户</option>}
                        {tenants.map((t) => <option key={t.id} value={t.id}>租户：{t.name}</option>)}
                      </select>
                    )}
                    <select
                      aria-label="按用户池筛选"
                      className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                      value={poolFilter}
                      onChange={(e) => setPoolFilter(e.target.value)}
                    >
                      <option value="">全部用户池</option>
                      {pools.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.tenantName ? `${p.tenantName} / ` : ""}{p.name} ({p.slug})
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label="按账号状态筛选"
                      className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                    >
                      <option value="">全部状态</option>
                      <option value="active">正常</option>
                      <option value="banned">全局封禁</option>
                      <option value="deleting">注销冷静期</option>
                    </select>
                  </>
                }
                totalLabel={loading ? "正在检索…" : `${users.length} 名用户`}
                emptyTitle={loading ? "正在加载全局用户池…" : "暂无匹配用户"}
                emptyDescription="用户注册或授权后将自动归入全局用户池，跨租户复用同一身份主键。"
                footerHint="全局封禁影响全部租户并踢全部会话；踢出全部设备仅失效会话不封禁账号；租户阻断仅影响所选租户站点。"
              />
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

      <UserActionsDialog
        dialogState={dialogState}
        tenants={tenants}
        selectedTenantId={selectedTenantId}
        stepUpActive={me.security.stepUpActive}
        onClose={() => setDialogState(null)}
        onSelectTenantId={setSelectedTenantId}
        onConfirm={handleConfirmHighRisk}
      />
    </div>
  );
}

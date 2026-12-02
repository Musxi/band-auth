import { useEffect, useMemo, useState } from "react";
import { Ban, CheckCircle2, RefreshCw, ShieldOff, Unlock, UserCheck } from "lucide-react";
import { Button, Card, CardContent, MetadataRow, StatusText } from "@idp/ui";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  adminApi,
  resolvePortalAccountUrl,
  type AdminMeResponse,
  type PlatformUserItem,
  type TenantListItem,
  type TombstoneItem,
} from "@/lib/admin-auth";
import { TombstonesPanel } from "@/modules/users/tombstones-panel";
import { UserActionsDialog, type UserActionDialogState } from "@/modules/users/user-actions-dialog";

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
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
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

  async function loadUsers() {
    setLoading(true);
    setError("");
    try {
      const [usersRes, tenantsRes, overviewRes] = await Promise.all([
        adminApi.listUsers({ status: statusFilter || undefined }),
        adminApi.listTenants(),
        adminApi.overview().catch(() => null),
      ]);
      setUsers(usersRes.users);
      setTenants(tenantsRes.tenants);
      setImpersonationCapable(Boolean(overviewRes?.capabilities?.adminImpersonation));
      if (!selectedTenantId && tenantsRes.tenants[0]) {
        setSelectedTenantId(tenantsRes.tenants[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载全局用户列表失败");
    } finally {
      setLoading(false);
    }
  }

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

  useEffect(() => {
    void loadUsers();
  }, [statusFilter]);

  useEffect(() => {
    void loadTombstones({ identifierType: tombTypeFilter || undefined });
  }, [tombTypeFilter]);

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        u.name.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q),
    );
  }, [users, query]);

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
          <MetadataRow
            items={row.memberships.map((m) => ({
              label: m.tenantName,
              value: m.status,
            }))}
          />
        ),
    },
    {
      key: "status",
      header: "账号状态",
      cell: (row) => (
        <div className="space-y-0.5">
          <StatusText
            tone={
              row.banned ? "danger" : row.lifecycleStatus === "deleting" ? "warning" : "nominal"
            }
            label={
              row.banned
                ? "全局封禁"
                : row.lifecycleStatus === "deleting"
                  ? "注销冷静期"
                  : "正常"
            }
          />
          {row.banReason && (
            <div className="max-w-[160px] truncate text-[11px] text-destructive">
              原因：{row.banReason}
            </div>
          )}
          <div className="text-[11px] text-muted-foreground tabular-nums">
            活跃会话：{row.activeSessions}
          </div>
        </div>
      ),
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
            全局用户池治理：区分全局封禁与租户级阻断（强制二次确认、原因与 TOTP Step-Up），并提供 365 天多标识符墓碑查询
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
            <CardContent className="pt-6">
              <DataTable
                columns={userColumns}
                data={filteredUsers}
                rowKey={(r) => r.id}
                searchValue={query}
                onSearchChange={setQuery}
                searchPlaceholder="按邮箱、显示名或用户 ID 检索..."
                toolbarExtra={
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
                }
                totalLabel={`${filteredUsers.length} 名用户`}
                emptyTitle={loading ? "正在加载全局用户池…" : "暂无匹配用户"}
                emptyDescription="用户注册或授权后将自动归入全局用户池，跨租户复用同一身份主键。"
                footerHint="全局封禁影响全部租户并踢全部会话；租户阻断仅影响所选租户站点。"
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

import { useEffect, useMemo, useState } from "react";
import { Ban, CheckCircle2, RefreshCw, Search, ShieldOff, Unlock, UserCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminApi,
  type AdminMeResponse,
  type PlatformUserItem,
  type TenantListItem,
  type TombstoneItem,
} from "@/lib/admin-auth";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return iso;
  }
}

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

  // 高危弹窗：全局封禁 / 解封 / 租户阻断 / 解阻断 / 受控冒充
  const [dialogState, setDialogState] = useState<
    | null
    | { mode: "ban" | "unban" | "impersonate"; user: PlatformUserItem }
    | { mode: "tenant_block" | "tenant_unblock"; user: PlatformUserItem }
  >(null);
  const [selectedTenantId, setSelectedTenantId] = useState("");
  const [impersonationCapable, setImpersonationCapable] = useState(false);

  // 墓碑查询 Tab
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
    if (!reason) {
      throw new Error("必须填写操作原因以记入审计日志");
    }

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
      window.location.assign("/account");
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
      await adminApi.unbanUser(dialogState.user.id, {
        reason,
        totpCode: payload.totpCode,
      });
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
          <div className="flex flex-wrap gap-1">
            {row.isSyntheticEmail ? (
              <Badge variant="secondary" className="text-[10px]">
                合成隔离
              </Badge>
            ) : (
              <Badge variant={row.emailVerified ? "outline" : "secondary"} className="text-[10px]">
                {row.emailVerified ? "已验证" : "未验证"}
              </Badge>
            )}
            {row.twoFactorEnabled && (
              <Badge variant="outline" className="text-[10px]">
                2FA
              </Badge>
            )}
          </div>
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
          <div className="flex flex-wrap gap-1">
            {row.memberships.map((m) => (
              <Badge
                key={m.tenantId}
                variant={m.status === "suspended" ? "destructive" : "outline"}
                className="text-[10px]"
              >
                {m.tenantName}: {m.status}
              </Badge>
            ))}
          </div>
        ),
    },
    {
      key: "status",
      header: "账号状态",
      cell: (row) => (
        <div className="space-y-0.5">
          <Badge
            variant={
              row.banned
                ? "destructive"
                : row.lifecycleStatus === "deleting"
                  ? "secondary"
                  : "default"
            }
          >
            {row.banned
              ? "全局封禁"
              : row.lifecycleStatus === "deleting"
                ? "注销冷静期"
                : "正常"}
          </Badge>
          {row.banReason && (
            <div className="max-w-[160px] truncate text-[11px] text-destructive">
              原因：{row.banReason}
            </div>
          )}
          <div className="text-[11px] text-muted-foreground">活跃会话：{row.activeSessions}</div>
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

  const tombstoneColumns: readonly DataTableColumn<TombstoneItem>[] = [
    {
      key: "type",
      header: "标识符类型",
      cell: (r) => <Badge variant="outline">{r.identifierType}</Badge>,
    },
    {
      key: "hmac",
      header: "单向 HMAC 摘要（脱敏）",
      cell: (r) => <span className="font-mono text-xs">{r.identifierHmacPrefix}</span>,
    },
    {
      key: "createdAt",
      header: "写入时间",
      cell: (r) => <span className="text-xs">{formatDateTime(r.createdAt)}</span>,
    },
    {
      key: "expiresAt",
      header: "保护期到期时间（365 天）",
      cell: (r) => <span className="text-xs">{formatDateTime(r.expiresAt)}</span>,
    },
    {
      key: "expired",
      header: "状态",
      align: "right",
      cell: (r) => (
        <Badge variant={r.expired ? "secondary" : "destructive"}>
          {r.expired ? "已过期（待 Cron 清理）" : "生效中（禁注册复活）"}
        </Badge>
      ),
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

        <TabsContent value="tombstones" className="mt-4 space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-medium">单向 HMAC 墓碑核验</CardTitle>
              <CardDescription>
                数据库仅存储单向 HMAC 摘要（不存明文 PII），可输入完整邮箱/手机号/微信 unionid 检查是否处于 365 天防复活保护期
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label htmlFor="tomb-probe-type" className="text-xs">
                    标识符类型
                  </Label>
                  <select
                    id="tomb-probe-type"
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                    value={probeType}
                    onChange={(e) =>
                      setProbeType(e.target.value as "email" | "phone" | "unionid")
                    }
                  >
                    <option value="email">email</option>
                    <option value="phone">phone</option>
                    <option value="unionid">unionid</option>
                  </select>
                </div>
                <div className="min-w-[220px] flex-1 space-y-1">
                  <Label htmlFor="tomb-probe-value" className="text-xs">
                    待核验标识符
                  </Label>
                  <Input
                    id="tomb-probe-value"
                    placeholder="输入邮箱、手机号或 unionid…"
                    value={probeValue}
                    onChange={(e) => setProbeValue(e.target.value)}
                  />
                </div>
                <Button
                  size="sm"
                  disabled={tombLoading}
                  onClick={() =>
                    void loadTombstones({
                      identifierType: probeType,
                      value: probeValue.trim() || undefined,
                    })
                  }
                >
                  <Search className="mr-1.5 size-3.5" aria-hidden="true" />
                  核验墓碑
                </Button>
                {probeValue && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setProbeValue("");
                      setProbeResult(null);
                      void loadTombstones({ identifierType: tombTypeFilter || undefined });
                    }}
                  >
                    清空
                  </Button>
                )}
              </div>

              {probeResult && (
                <div
                  data-testid="tombstone-probe-result"
                  className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs"
                >
                  核验结果（{probeResult.identifierType}）：
                  <strong className="ml-1">
                    {probeResult.matched
                      ? `命中有效墓碑（保护至 ${formatDateTime(probeResult.expiresAt)}）`
                      : "未命中有效墓碑"}
                  </strong>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <DataTable
                columns={tombstoneColumns}
                data={tombstones}
                rowKey={(r) => r.id}
                toolbarExtra={
                  <select
                    aria-label="按墓碑类型筛选"
                    className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                    value={tombTypeFilter}
                    onChange={(e) => setTombTypeFilter(e.target.value)}
                  >
                    <option value="">全部标识符类型</option>
                    <option value="email">email</option>
                    <option value="phone">phone</option>
                    <option value="unionid">unionid</option>
                  </select>
                }
                totalLabel={`${tombstones.length} 条墓碑`}
                emptyTitle={tombLoading ? "正在查询墓碑记录…" : "暂无墓碑记录"}
                emptyDescription="用户冷静期届满永久删除后，其 email/phone/unionid 单向 HMAC 将自动写入此处保留 365 天。"
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <HighRiskDialog
        open={Boolean(dialogState)}
        onOpenChange={(open) => {
          if (!open) setDialogState(null);
        }}
        title={
          dialogState?.mode === "ban"
            ? `确认全局封禁用户「${dialogState.user.email}」？`
            : dialogState?.mode === "unban"
              ? `确认解除用户「${dialogState.user.email}」的全局封禁？`
              : dialogState?.mode === "impersonate"
                ? `确认启动受控冒充「${dialogState.user.email}」？`
                : dialogState?.mode === "tenant_block"
                  ? `确认对用户「${dialogState.user.email}」执行租户级阻断？`
                  : `确认解除用户「${dialogState?.user.email ?? ""}」的租户阻断？`
        }
        desc={
          dialogState?.mode === "ban"
            ? "全局封禁将立即清除该用户的全部 D1 会话、撤销访问令牌，并向所有已授权站点发送 account_banned（省略 sid）安全登出事件。"
            : dialogState?.mode === "impersonate"
              ? "受控冒充会话有效期 1 小时，全程顶部显示警示横幅并将所有动作记入审计日志；禁止冒充其他平台管理员，随时可一键退出恢复管理员会话。"
              : dialogState?.mode === "tenant_block"
                ? "租户级阻断仅将该用户在所选租户下标记为 suspended 并向该租户站点广播 tenant_blocked，绝不影响该用户在其他租户的正常访问。"
                : "操作将记入不可篡改的平台审计日志。"
        }
        confirmText={
          dialogState?.mode === "ban"
            ? "确认全局封禁"
            : dialogState?.mode === "unban"
              ? "确认解除封禁"
              : dialogState?.mode === "impersonate"
                ? "确认启动受控冒充"
                : dialogState?.mode === "tenant_block"
                  ? "确认租户阻断"
                  : "确认解除阻断"
        }
        destructive={dialogState?.mode === "ban" || dialogState?.mode === "tenant_block"}
        stepUpActive={me.security.stepUpActive}
        onConfirm={handleConfirmHighRisk}
      >
        {(dialogState?.mode === "tenant_block" || dialogState?.mode === "tenant_unblock") && (
          <div className="space-y-1.5">
            <Label htmlFor="block-tenant-select" className="text-xs">
              选择目标租户
            </Label>
            <select
              id="block-tenant-select"
              className="h-9 w-full rounded-md border border-input bg-background px-2.5 text-xs"
              value={selectedTenantId}
              onChange={(e) => setSelectedTenantId(e.target.value)}
            >
              {tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.slug})
                </option>
              ))}
            </select>
          </div>
        )}
      </HighRiskDialog>
    </div>
  );
}

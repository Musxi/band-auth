import { useEffect, useState } from "react";
import { CheckCircle2, LogOut, RefreshCw, RotateCcw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  adminApi,
  type ActiveSessionItem,
  type AdminMeResponse,
  type OutboxQueueItem,
  type OutboxQueueResponse,
} from "@/lib/admin-auth";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return iso;
  }
}

const STATUS_BADGE_MAP: Record<string, { label: string; variant: "default" | "secondary" | "destructive" | "outline" }> = {
  delivered: { label: "已送达", variant: "default" },
  pending: { label: "待投递", variant: "secondary" },
  failed: { label: "失败", variant: "destructive" },
  dead_letter: { label: "死信队列", variant: "destructive" },
};

export function SessionsModule({ me }: { me: AdminMeResponse }) {
  const canOperate =
    !me.access.isReadOnly &&
    (me.access.platformRole === "super_admin" || me.access.platformRole === "operator");

  const [outboxData, setOutboxData] = useState<OutboxQueueResponse | null>(null);
  const [sessions, setSessions] = useState<ActiveSessionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // Outbox 筛选器
  const [outboxQuery, setOutboxQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [minLatencyMs, setMinLatencyMs] = useState("");
  const [redeliveringId, setRedeliveringId] = useState("");

  // 会话筛选与强制下线
  const [sessionQuery, setSessionQuery] = useState("");
  const [revokeTarget, setRevokeTarget] = useState<ActiveSessionItem | null>(null);
  const [revoking, setRevoking] = useState(false);

  async function loadAll() {
    setLoading(true);
    setError("");
    try {
      const [outboxRes, sessionsRes] = await Promise.all([
        adminApi.listEventOutbox({
          status: statusFilter || undefined,
          q: outboxQuery.trim() || undefined,
          minLatencyMs: minLatencyMs.trim() || undefined,
        }),
        adminApi.listSessions({ q: sessionQuery.trim() || undefined }),
      ]);
      setOutboxData(outboxRes);
      setSessions(sessionsRes.sessions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载会话与事件回执数据失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, [statusFilter]);

  async function handleRedeliver(item: OutboxQueueItem) {
    setNotice("");
    setError("");
    setRedeliveringId(item.id);
    try {
      const res = await adminApi.redeliverOutboxEvent(item.id, { reason: "admin_manual_redeliver" });
      setNotice(
        `事件 ${item.id} 手动重投完成：当前状态 ${res.status}（回执：${res.receiptStatus ?? "已入队"}${typeof res.latencyMs === "number" ? `，时延 ${res.latencyMs}ms` : ""}）。`,
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "手动重投失败");
    } finally {
      setRedeliveringId("");
    }
  }

  async function handleConfirmRevokeSession() {
    if (!revokeTarget) return;
    setRevoking(true);
    setError("");
    setNotice("");
    try {
      const res = await adminApi.forceRevokeSession(revokeTarget.id, {
        reason: "admin_sessions_console_revoke",
      });
      setNotice(
        `已强制下线会话 ${revokeTarget.id.slice(0, 12)}…（用户 ${revokeTarget.userEmail}），并入队 ${res.outboxEventsEnqueued} 条带 sid 的单会话撤销事件。`,
      );
      setRevokeTarget(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "强制下线失败");
    } finally {
      setRevoking(false);
    }
  }

  const outboxColumns: readonly DataTableColumn<OutboxQueueItem>[] = [
    {
      key: "event",
      header: "事件类型",
      cell: (row) => (
        <div className="space-y-0.5">
          <div className="font-mono text-xs font-medium">{row.eventType}</div>
          <div className="font-mono text-[11px] text-muted-foreground">{row.id}</div>
        </div>
      ),
    },
    {
      key: "client",
      header: "目标站点",
      cell: (row) => (
        <div className="space-y-0.5">
          <div className="text-xs font-medium">{row.siteName || row.clientId}</div>
          <div className="font-mono text-[11px] text-muted-foreground">{row.clientId}</div>
        </div>
      ),
    },
    {
      key: "attempts",
      header: "重试 / 计划",
      cell: (row) => (
        <div className="text-xs">
          <div>第 {row.attempts} / 4 次</div>
          <div className="text-[11px] text-muted-foreground">
            下次：{formatDateTime(row.nextAttemptAt)}
          </div>
        </div>
      ),
    },
    {
      key: "status",
      header: "投递状态",
      cell: (row) => {
        const meta = STATUS_BADGE_MAP[row.status] ?? { label: row.status, variant: "outline" as const };
        return (
          <div className="space-y-0.5">
            <Badge variant={meta.variant}>{meta.label}</Badge>
            {row.latestReceipt && (
              <div className="text-[11px] text-muted-foreground">
                最近回执：{row.latestReceipt.status}
              </div>
            )}
          </div>
        );
      },
    },
    {
      key: "latency",
      header: "回执时延",
      align: "right",
      cell: (row) => (
        <span className="font-mono text-xs tabular-nums">
          {row.latestReceipt && typeof row.latestReceipt.latencyMs === "number"
            ? `${row.latestReceipt.latencyMs} ms`
            : "—"}
        </span>
      ),
    },
    {
      key: "actions",
      header: "操作",
      align: "right",
      cell: (row) =>
        canOperate ? (
          <Button
            size="sm"
            variant="outline"
            disabled={redeliveringId === row.id}
            onClick={() => void handleRedeliver(row)}
          >
            <RotateCcw className="mr-1 size-3.5" aria-hidden="true" />
            {redeliveringId === row.id ? "重投中…" : "手动重投"}
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">只读</span>
        ),
    },
  ];

  const sessionColumns: readonly DataTableColumn<ActiveSessionItem>[] = [
    {
      key: "sid",
      header: "会话 ID",
      cell: (row) => (
        <div className="flex items-center gap-1.5">
          <span className="font-mono text-xs">{row.id.slice(0, 14)}…</span>
          {row.isCurrent && <Badge variant="secondary">当前</Badge>}
        </div>
      ),
    },
    {
      key: "user",
      header: "所属用户",
      cell: (row) => (
        <div className="space-y-0.5 text-xs">
          <div className="font-medium">{row.userName || "—"}</div>
          <div className="text-muted-foreground">{row.userEmail}</div>
        </div>
      ),
    },
    {
      key: "ip",
      header: "来源 IP",
      cell: (row) => <span className="font-mono text-xs">{row.ipAddress || "—"}</span>,
    },
    {
      key: "expires",
      header: "过期时间",
      cell: (row) => <span className="text-xs">{formatDateTime(row.expiresAt)}</span>,
    },
    {
      key: "op",
      header: "操作",
      align: "right",
      cell: (row) =>
        canOperate && !row.isCurrent ? (
          <Button size="sm" variant="destructive" onClick={() => setRevokeTarget(row)}>
            <LogOut className="mr-1 size-3.5" aria-hidden="true" />
            强制下线
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">
            {row.isCurrent ? "当前会话" : "只读"}
          </span>
        ),
    },
  ];

  const summary = outboxData?.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">会话与事件回执</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            监控 D1 权威活跃会话、强制单会话下线（带 sid）与 Cloudflare Cron Back-Channel Logout Outbox 投递回执
          </p>
        </div>
        <Button size="sm" variant="outline" onClick={() => void loadAll()} disabled={loading}>
          <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
          刷新
        </Button>
      </div>

      {summary && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Card>
            <CardHeader className="pb-1.5">
              <CardDescription className="text-xs">M2 投递成功率</CardDescription>
            </CardHeader>
            <CardContent className="text-2xl font-semibold tabular-nums">
              {summary.successRate === null ? "—" : `${(summary.successRate * 100).toFixed(1)}%`}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1.5">
              <CardDescription className="text-xs">M1 P95 投递时延</CardDescription>
            </CardHeader>
            <CardContent className="text-2xl font-semibold tabular-nums">
              {summary.p95LatencyMs === null ? "—" : `${summary.p95LatencyMs} ms`}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1.5">
              <CardDescription className="text-xs">待投递 / 已送达</CardDescription>
            </CardHeader>
            <CardContent className="text-2xl font-semibold tabular-nums">
              {summary.pending} / {summary.delivered}
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-1.5">
              <CardDescription className="text-xs">死信队列（需人工重投）</CardDescription>
            </CardHeader>
            <CardContent className="text-2xl font-semibold tabular-nums">
              {summary.deadLetter}
            </CardContent>
          </Card>
        </div>
      )}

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

      <Tabs defaultValue="outbox">
        <TabsList>
          <TabsTrigger value="outbox">
            安全事件 Outbox 与回执（{outboxData?.items.length ?? 0}）
          </TabsTrigger>
          <TabsTrigger value="sessions">活跃会话（{sessions.length}）</TabsTrigger>
        </TabsList>

        <TabsContent value="outbox" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <DataTable
                columns={outboxColumns}
                data={outboxData?.items ?? []}
                rowKey={(r) => r.id}
                searchValue={outboxQuery}
                onSearchChange={setOutboxQuery}
                searchPlaceholder="按站点、clientId 或事件 ID 过滤..."
                toolbarExtra={
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="按投递状态筛选"
                      className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value)}
                    >
                      <option value="">全部状态</option>
                      <option value="pending">待投递 (pending)</option>
                      <option value="delivered">已送达 (delivered)</option>
                      <option value="dead_letter">死信 (dead_letter)</option>
                      <option value="failed">失败 (failed)</option>
                    </select>
                    <Input
                      aria-label="最小回执延迟（ms）"
                      type="number"
                      min={0}
                      placeholder="最小延迟 ms"
                      className="h-9 w-32 text-xs"
                      value={minLatencyMs}
                      onChange={(e) => setMinLatencyMs(e.target.value)}
                    />
                    <Button size="sm" variant="outline" onClick={() => void loadAll()}>
                      筛选
                    </Button>
                  </div>
                }
                totalLabel={`${outboxData?.items.length ?? 0} 条事件`}
                emptyTitle={loading ? "正在加载 Outbox 事件队列…" : "暂无安全事件记录"}
                emptyDescription="全局封禁、租户阻断、改密、删号或单会话撤销后，事件将自动进入 Outbox 由 Cron 退避投递。"
                footerHint="重试节奏 0 → 1m → 5m → 25m → dead_letter；出站强制走 url-guard + redirect: manual"
              />
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="sessions" className="mt-4">
          <Card>
            <CardContent className="pt-6">
              <DataTable
                columns={sessionColumns}
                data={sessions}
                rowKey={(r) => r.id}
                searchValue={sessionQuery}
                onSearchChange={setSessionQuery}
                searchPlaceholder="按用户邮箱、姓名或会话 ID 搜索..."
                toolbarExtra={
                  <Button size="sm" variant="outline" onClick={() => void loadAll()}>
                    搜索
                  </Button>
                }
                totalLabel={`${sessions.length} 条活跃会话`}
                emptyTitle={loading ? "正在加载活跃会话…" : "暂无活跃会话"}
                emptyDescription="强制撤销单会话将立即从 D1 删除并向关联站点推送带 sid 的 logout_token。"
              />
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => {
          if (!open) setRevokeTarget(null);
        }}
        title="确认强制下线该会话？"
        desc={`将立即从 D1 删除用户 ${revokeTarget?.userEmail ?? ""} 的指定会话，并向该用户已授权站点推送携带 sid 的单会话撤销事件。`}
        confirmText={revoking ? "正在下线…" : "确认强制下线"}
        destructive
        isLoading={revoking}
        handleConfirm={() => void handleConfirmRevokeSession()}
      />
    </div>
  );
}

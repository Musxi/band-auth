import { useEffect, useState } from "react";
import { SessionsManagement } from "@band-auth/react/admin";
import { CheckCircle2, RefreshCw, RotateCcw } from "lucide-react";
import {
  Badge,
  Button,
  HairlineGrid,
  Input,
  PanelHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@idp/ui";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import {
  adminApi,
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

const STATUS_BADGE_MAP: Record<
  string,
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  delivered: { label: "已送达", variant: "default" },
  pending: { label: "待投递", variant: "secondary" },
  failed: { label: "失败", variant: "destructive" },
  dead_letter: { label: "死信队列", variant: "destructive" },
};

/**
 * 会话与事件回执模块：
 * - Outbox Tab：保留 Back-Channel Logout / Webhook 队列筛选与人工重投；
 * - 活跃会话 Tab：复用 @band-auth/react/admin <SessionsManagement />。
 */
export function SessionsModule({ me }: { me: AdminMeResponse }) {
  const canOperate =
    !me.access.isReadOnly &&
    (me.access.platformRole === "super_admin" || me.access.platformRole === "operator");

  const [outboxData, setOutboxData] = useState<OutboxQueueResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [outboxQuery, setOutboxQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [minLatencyMs, setMinLatencyMs] = useState("");
  const [redeliveringId, setRedeliveringId] = useState("");

  async function loadOutbox() {
    setLoading(true);
    setError("");
    try {
      const outboxRes = await adminApi.listEventOutbox({
        status: statusFilter || undefined,
        q: outboxQuery.trim() || undefined,
        minLatencyMs: minLatencyMs.trim() || undefined,
      });
      setOutboxData(outboxRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载 Outbox 事件回执数据失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOutbox();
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
      await loadOutbox();
    } catch (err) {
      setError(err instanceof Error ? err.message : "手动重投失败");
    } finally {
      setRedeliveringId("");
    }
  }

  const outboxColumns: readonly DataTableColumn<OutboxQueueItem>[] = [
    {
      key: "event",
      header: "事件类型",
      cell: (row) => (
        <div className="space-y-0.5">
          <div className="font-mono text-xs font-medium">{row.eventType}</div>
          <div className="font-mono text-xs text-muted-foreground">{row.id}</div>
        </div>
      ),
    },
    {
      key: "client",
      header: "目标站点",
      cell: (row) => (
        <div className="space-y-0.5">
          <div className="text-xs font-medium">{row.siteName || row.clientId}</div>
          <div className="font-mono text-xs text-muted-foreground">{row.clientId}</div>
        </div>
      ),
    },
    {
      key: "attempts",
      header: "重试 / 计划",
      cell: (row) => (
        <div className="text-xs">
          <div>第 {row.attempts} / 4 次</div>
          <div className="text-xs text-muted-foreground">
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
              <div className="text-xs text-muted-foreground">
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
        <Button size="sm" variant="outline" onClick={() => void loadOutbox()} disabled={loading}>
          <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
          刷新
        </Button>
      </div>

      {summary && (
        <HairlineGrid columns="grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
          <div className="flex flex-col justify-between gap-2 p-4">
            <div className="text-xs font-medium text-muted-foreground">M2 投递成功率</div>
            <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
              {summary.successRate === null ? "—" : `${(summary.successRate * 100).toFixed(1)}%`}
            </div>
          </div>
          <div className="flex flex-col justify-between gap-2 p-4">
            <div className="text-xs font-medium text-muted-foreground">M1 P95 投递时延</div>
            <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
              {summary.p95LatencyMs === null ? "—" : `${summary.p95LatencyMs} ms`}
            </div>
          </div>
          <div className="flex flex-col justify-between gap-2 p-4">
            <div className="text-xs font-medium text-muted-foreground">待投递 / 已送达</div>
            <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
              {summary.pending} / {summary.delivered}
            </div>
          </div>
          <div className="flex flex-col justify-between gap-2 p-4">
            <div className="text-xs font-medium text-muted-foreground">死信队列（需人工重投）</div>
            <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
              {summary.deadLetter}
            </div>
          </div>
        </HairlineGrid>
      )}

      {notice && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-md border border-border bg-[var(--surface-header)] px-4 py-2.5 text-xs text-foreground"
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
          <TabsTrigger value="sessions">活跃会话</TabsTrigger>
        </TabsList>

        <TabsContent value="outbox" className="mt-4">
          <section className="overflow-hidden rounded-[8px] border border-border bg-card">
            <PanelHeader
              title="安全事件 Outbox 与回执队列"
              description="全局封禁、租户阻断、改密、删号或单会话撤销后的 Back-Channel Logout 与 Webhook 投递明细"
            />
            <div className="p-4">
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
                    <Button size="sm" variant="outline" onClick={() => void loadOutbox()}>
                      筛选
                    </Button>
                  </div>
                }
                totalLabel={`${outboxData?.items.length ?? 0} 条事件`}
                emptyTitle={loading ? "正在加载 Outbox 事件队列…" : "暂无安全事件记录"}
                emptyDescription="全局封禁、租户阻断、改密、删号或单会话撤销后，事件将自动进入 Outbox 由 Cron 退避投递。"
                footerHint="重试节奏 0 → 1m → 5m → 25m → dead_letter；出站强制走 url-guard + redirect: manual"
              />
            </div>
          </section>
        </TabsContent>

        <TabsContent value="sessions" className="mt-4">
          <SessionsManagement readOnly={!canOperate} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

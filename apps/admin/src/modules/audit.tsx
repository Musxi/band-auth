import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import { adminApi, type AuditLogItem } from "@/lib/admin-auth";

const PAGE_LIMIT = 15;

export function AuditModule() {
  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [query, setQuery] = useState("");
  const [resultFilter, setResultFilter] = useState<"" | "success" | "denied">("");
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<AuditLogItem | null>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? null;

  async function loadPage(cursor: string | null, qVal: string, resVal: string) {
    setLoading(true);
    setError("");
    try {
      const res = await adminApi.listAuditLogs({
        cursor,
        limit: PAGE_LIMIT,
        q: qVal.trim() || undefined,
        result: resVal || undefined,
      });
      setItems(res.items);
      setNextCursor(res.nextCursor);
      setHasMore(res.hasMore);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载审计日志失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPage(currentCursor, query, resultFilter);
  }, [currentCursor, query, resultFilter]);

  function resetToFirstPage(nextQ: string, nextResult: "" | "success" | "denied") {
    setQuery(nextQ);
    setResultFilter(nextResult);
    setCursorStack([null]);
  }

  const columns: DataTableColumn<AuditLogItem>[] = [
    {
      key: "time",
      header: "时间",
      cell: (row) => (
        <span className="font-mono text-xs text-muted-foreground">
          {new Date(row.createdAt).toLocaleString("zh-CN", { hour12: false })}
        </span>
      ),
    },
    {
      key: "actor",
      header: "操作人 / 角色",
      cell: (row) => (
        <div className="min-w-0">
          <div className="truncate font-mono text-xs">{row.actorId ?? "anonymous"}</div>
          <div className="text-[11px] text-muted-foreground">{row.actorRole ?? "—"}</div>
        </div>
      ),
    },
    {
      key: "action",
      header: "动作",
      cell: (row) => <span className="font-mono text-xs font-medium">{row.action}</span>,
    },
    {
      key: "target",
      header: "对象",
      cell: (row) => (
        <div className="text-xs">
          <span>{row.targetType}</span>
          {row.targetId && (
            <span className="ml-1.5 font-mono text-muted-foreground">{row.targetId}</span>
          )}
        </div>
      ),
    },
    {
      key: "result",
      header: "结果",
      align: "right",
      cell: (row) => (
        <Badge variant={row.result === "success" ? "default" : "destructive"}>
          {row.result}
        </Badge>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">审计日志</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            只读不可篡改审计流（游标分页）；任何角色无删除入口，密钥与明文 PII 自动脱敏
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label="按结果筛选审计日志"
            value={resultFilter}
            onChange={(e) => resetToFirstPage(query, e.target.value as "" | "success" | "denied")}
            className="h-8 rounded-md border border-input bg-background px-2.5 text-xs"
          >
            <option value="">全部结果</option>
            <option value="success">仅成功 (success)</option>
            <option value="denied">仅拒绝 (denied)</option>
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void loadPage(currentCursor, query, resultFilter)}
          >
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            刷新
          </Button>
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

      <Card>
        <CardContent className="pt-6 space-y-4">
          <DataTable
            columns={columns}
            data={items}
            rowKey={(r) => r.id}
            searchValue={query}
            onSearchChange={(val) => resetToFirstPage(val, resultFilter)}
            searchPlaceholder="按动作、操作人、目标 ID 或拒绝原因过滤..."
            totalLabel={`第 ${cursorStack.length} 页 · 本页 ${items.length} 条`}
            emptyTitle={loading ? "正在加载审计日志…" : "暂无匹配的审计记录"}
            emptyDescription="所有创建租户、站点、密钥轮换、策略变更与越权拦截操作均会自动落库。"
            selectedKey={selected?.id}
            onRowClick={(row) => setSelected(row)}
            footerHint="脱敏保障：任何审计快照均不含明文 client_secret 或完整邮箱/手机号"
            hidePagination
          />

          <div className="flex items-center justify-between gap-2 pt-1">
            <span className="text-xs text-muted-foreground">
              只读模式 · 每页上限 {PAGE_LIMIT} 条（游标分页）
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={cursorStack.length <= 1 || loading}
                onClick={() => setCursorStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
              >
                <ChevronLeft className="mr-1 size-3.5" />
                上一页
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!hasMore || !nextCursor || loading}
                onClick={() => {
                  if (nextCursor) setCursorStack((s) => [...s, nextCursor]);
                }}
              >
                下一页
                <ChevronRight className="ml-1 size-3.5" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Sheet open={Boolean(selected)} onOpenChange={(open) => !open && setSelected(null)}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>审计详情</SheetTitle>
            <SheetDescription className="font-mono text-xs">{selected?.id}</SheetDescription>
          </SheetHeader>
          {selected && (
            <div className="flex-1 space-y-3 overflow-y-auto px-4 text-xs">
              <div className="rounded-md border border-border p-3 space-y-1.5">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">动作</span>
                  <span className="font-mono font-medium">{selected.action}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">结果</span>
                  <Badge variant={selected.result === "success" ? "default" : "destructive"}>
                    {selected.result}
                  </Badge>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">操作人</span>
                  <span className="font-mono">{selected.actorId ?? "anonymous"}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">角色</span>
                  <span>{selected.actorRole ?? "—"}</span>
                </div>
                {selected.reason && (
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">原因</span>
                    <span className="text-right">{selected.reason}</span>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="font-medium text-muted-foreground">脱敏目标快照（targetSnapshot）</div>
                <pre className="max-h-96 overflow-auto rounded-md border border-border bg-muted/40 p-3 font-mono text-[11px] leading-relaxed">
                  {selected.targetSnapshot
                    ? JSON.stringify(selected.targetSnapshot, null, 2)
                    : "（无附加快照）"}
                </pre>
              </div>
            </div>
          )}
          <SheetFooter>
            <Button variant="outline" onClick={() => setSelected(null)}>
              关闭
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>
    </div>
  );
}

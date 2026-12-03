import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileJson,
  FileSpreadsheet,
  RefreshCw,
  RotateCcw,
  Search,
} from "lucide-react";
import { Badge, Button, Card, CardContent, Input } from "@idp/ui";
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
const FILTER_DEBOUNCE_MS = 300;

interface AuditFilters {
  q: string;
  result: "" | "success" | "denied";
  action: string;
  actorId: string;
  tenantId: string;
}

const EMPTY_FILTERS: AuditFilters = {
  q: "",
  result: "",
  action: "",
  actorId: "",
  tenantId: "",
};

/**
 * CSV 单元格安全转义：
 * 1. 防公式注入（CSV Injection）：对以 =、+、-、@、制表符或换行开头的值（含前导空格/空白后紧跟危险符）添加单引号前缀；
 * 2. 遵循 RFC 4180：双引号双写转义，并统一使用双引号包裹字段。
 */
function escapeCsvCell(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  const safe = /^[ \t\r\n]*[=+\-@]|^[\t\r\n]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function buildAuditCsv(rows: readonly AuditLogItem[]): string {
  const headers = [
    "id",
    "createdAt",
    "actorId",
    "actorRole",
    "action",
    "result",
    "tenantId",
    "siteId",
    "targetType",
    "targetId",
    "reason",
    "targetSnapshot",
  ];
  const lines = [headers.map((h) => escapeCsvCell(h)).join(",")];
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.createdAt,
        row.actorId ?? "",
        row.actorRole ?? "",
        row.action,
        row.result,
        row.tenantId ?? "",
        row.siteId ?? "",
        row.targetType,
        row.targetId ?? "",
        row.reason ?? "",
        row.targetSnapshot ?? "",
      ]
        .map((cell) => escapeCsvCell(cell))
        .join(","),
    );
  }
  // 附带 UTF-8 BOM 避免电子表格软件中文乱码
  return `\uFEFF${lines.join("\r\n")}`;
}

function buildExportFilename(ext: "json" | "csv"): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `audit-logs-${stamp}.${ext}`;
}

function triggerBrowserDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.rel = "noopener";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AuditModule() {
  const [items, setItems] = useState<AuditLogItem[]>([]);
  const [draftFilters, setDraftFilters] = useState<AuditFilters>(EMPTY_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<AuditFilters>(EMPTY_FILTERS);
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<AuditLogItem | null>(null);

  const requestSeqRef = useRef(0);
  const debounceTimerRef = useRef<number | null>(null);

  const currentCursor = cursorStack[cursorStack.length - 1] ?? null;

  const loadPage = useCallback(async (cursor: string | null, filters: AuditFilters) => {
    const reqSeq = ++requestSeqRef.current;
    setLoading(true);
    setError("");
    try {
      const res = await adminApi.listAuditLogs({
        cursor,
        limit: PAGE_LIMIT,
        q: filters.q.trim() || undefined,
        result: filters.result || undefined,
        action: filters.action.trim() || undefined,
        actorId: filters.actorId.trim() || undefined,
        tenantId: filters.tenantId.trim() || undefined,
      });
      if (reqSeq !== requestSeqRef.current) return;
      setItems(res.items);
      setNextCursor(res.nextCursor);
      setHasMore(res.hasMore);
    } catch (err) {
      if (reqSeq !== requestSeqRef.current) return;
      setError(err instanceof Error ? err.message : "加载审计日志失败");
    } finally {
      if (reqSeq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, []);

  // 文本筛选条件防抖生效并重置游标到第一页
  useEffect(() => {
    const isSame =
      draftFilters.q.trim() === appliedFilters.q.trim() &&
      draftFilters.result === appliedFilters.result &&
      draftFilters.action.trim() === appliedFilters.action.trim() &&
      draftFilters.actorId.trim() === appliedFilters.actorId.trim() &&
      draftFilters.tenantId.trim() === appliedFilters.tenantId.trim();
    if (isSame) return;

    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      setCursorStack([null]);
      setAppliedFilters({ ...draftFilters });
    }, FILTER_DEBOUNCE_MS);

    return () => {
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [draftFilters, appliedFilters]);

  useEffect(() => {
    void loadPage(currentCursor, appliedFilters);
  }, [loadPage, currentCursor, appliedFilters]);

  function applyFiltersImmediately(nextFilters: AuditFilters = draftFilters) {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setCursorStack([null]);
    const isSame =
      nextFilters.q.trim() === appliedFilters.q.trim() &&
      nextFilters.result === appliedFilters.result &&
      nextFilters.action.trim() === appliedFilters.action.trim() &&
      nextFilters.actorId.trim() === appliedFilters.actorId.trim() &&
      nextFilters.tenantId.trim() === appliedFilters.tenantId.trim();
    if (isSame && currentCursor === null) {
      void loadPage(null, nextFilters);
    } else {
      setAppliedFilters({ ...nextFilters });
    }
  }

  function handleResetFilters() {
    setDraftFilters(EMPTY_FILTERS);
    applyFiltersImmediately(EMPTY_FILTERS);
  }

  // 客户端对 actorId 做轻量兜底过滤，兼容后端精确下推与当前页筛选
  const visibleItems = useMemo(() => {
    const actorNeedle = appliedFilters.actorId.trim().toLowerCase();
    if (!actorNeedle) return items;
    return items.filter((row) => (row.actorId ?? "").toLowerCase().includes(actorNeedle));
  }, [items, appliedFilters.actorId]);

  const hasActiveFilter = Boolean(
    draftFilters.q.trim() ||
      draftFilters.result ||
      draftFilters.action.trim() ||
      draftFilters.actorId.trim() ||
      draftFilters.tenantId.trim(),
  );

  function handleExportJson() {
    if (visibleItems.length === 0) return;
    const filename = buildExportFilename("json");
    const payload = {
      exportedAt: new Date().toISOString(),
      page: cursorStack.length,
      filters: {
        q: appliedFilters.q.trim() || null,
        result: appliedFilters.result || null,
        action: appliedFilters.action.trim() || null,
        actorId: appliedFilters.actorId.trim() || null,
        tenantId: appliedFilters.tenantId.trim() || null,
      },
      count: visibleItems.length,
      items: visibleItems,
    };
    triggerBrowserDownload(
      JSON.stringify(payload, null, 2),
      filename,
      "application/json;charset=utf-8",
    );
    setNotice(`已导出 ${visibleItems.length} 条审计日志至 ${filename}`);
  }

  function handleExportCsv() {
    if (visibleItems.length === 0) return;
    const filename = buildExportFilename("csv");
    const csv = buildAuditCsv(visibleItems);
    triggerBrowserDownload(csv, filename, "text/csv;charset=utf-8");
    setNotice(`已安全转义并导出 ${visibleItems.length} 条审计日志至 ${filename}`);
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
            只读不可篡改审计流（游标分页）；任何角色无删除入口，密钥与明文 PII 自动脱敏，支持多维筛选与本地留档导出
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading || visibleItems.length === 0}
            onClick={handleExportJson}
          >
            <FileJson className="mr-1.5 size-3.5" aria-hidden="true" />
            导出 JSON
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading || visibleItems.length === 0}
            onClick={handleExportCsv}
          >
            <FileSpreadsheet className="mr-1.5 size-3.5" aria-hidden="true" />
            导出 CSV
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={loading}
            onClick={() => void loadPage(currentCursor, appliedFilters)}
          >
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            刷新
          </Button>
        </div>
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

      <Card>
        <CardContent
          className="pt-6 space-y-4"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.target as HTMLElement)?.tagName === "INPUT") {
              e.preventDefault();
              applyFiltersImmediately();
            }
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <Input
              aria-label="按操作动作筛选"
              placeholder="操作动作（如 user.global.ban）"
              value={draftFilters.action}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, action: e.target.value }))
              }
            />
            <Input
              aria-label="按操作者 ID 筛选"
              placeholder="操作者 ID（actorId）"
              value={draftFilters.actorId}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, actorId: e.target.value }))
              }
            />
            <Input
              aria-label="按租户 ID 筛选"
              placeholder="租户 ID（tenantId）"
              value={draftFilters.tenantId}
              onChange={(e) =>
                setDraftFilters((prev) => ({ ...prev, tenantId: e.target.value }))
              }
            />
            <div className="flex items-center gap-2">
              <select
                aria-label="按结果筛选审计日志"
                value={draftFilters.result}
                onChange={(e) => {
                  const next = {
                    ...draftFilters,
                    result: e.target.value as "" | "success" | "denied",
                  };
                  setDraftFilters(next);
                  applyFiltersImmediately(next);
                }}
                className="h-9 flex-1 rounded-md border border-input bg-background px-2.5 text-xs"
              >
                <option value="">全部结果</option>
                <option value="success">仅成功 (success)</option>
                <option value="denied">仅拒绝 (denied)</option>
              </select>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={loading}
                onClick={() => applyFiltersImmediately()}
              >
                <Search className="mr-1 size-3.5" aria-hidden="true" />
                筛选
              </Button>
              {hasActiveFilter && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={loading}
                  title="清空全部筛选条件"
                  onClick={handleResetFilters}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>
          </div>

          <DataTable
            columns={columns}
            data={visibleItems}
            rowKey={(r) => r.id}
            searchValue={draftFilters.q}
            onSearchChange={(val) => setDraftFilters((prev) => ({ ...prev, q: val }))}
            searchPlaceholder="按关键词检索动作、操作人、目标 ID、原因或脱敏快照..."
            totalLabel={`第 ${cursorStack.length} 页 · 本页 ${visibleItems.length} 条`}
            emptyTitle={loading ? "正在加载审计日志…" : "暂无匹配的审计记录"}
            emptyDescription="所有创建租户、站点、密钥轮换、策略变更与越权拦截操作均会自动落库。"
            selectedKey={selected?.id}
            onRowClick={(row) => setSelected(row)}
            footerHint="脱敏保障：任何审计快照均不含明文 client_secret 或完整邮箱/手机号；CSV 导出已启用公式注入防护"
            hidePagination
          />

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
              <Download className="size-3.5" aria-hidden="true" />
              只读模式 · 每页上限 {PAGE_LIMIT} 条（游标分页），导出作用于当前已加载记录
            </span>
            <div className="flex items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={cursorStack.length <= 1 || loading}
                onClick={() => setCursorStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
              >
                <ChevronLeft className="mr-1 size-3.5" />
                上一页
              </Button>
              <Button
                type="button"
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
                {selected.tenantId && (
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">租户 ID</span>
                    <span className="font-mono">{selected.tenantId}</span>
                  </div>
                )}
                {selected.siteId && (
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">站点 ID</span>
                    <span className="font-mono">{selected.siteId}</span>
                  </div>
                )}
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

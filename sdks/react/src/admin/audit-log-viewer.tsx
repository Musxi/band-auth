// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  Input,
  MetadataRow,
  Modal,
  SectionHeader,
  StatePanel,
  StatusText,
  formatIsoDateTime,
} from "@idp/ui";
import { Eye, FileJson, FileSpreadsheet, RefreshCw, Search } from "lucide-react";
import { formatMessage } from "../i18n.js";
import { AdminNoticeBanner, useAdminEnv, useDebouncedValue } from "./admin-shared.js";
import type { AdminAuditLogRecord, AdminComponentBaseProps } from "./admin-types.js";
import type { BandAuthAdminClient } from "./widget-client.js";

const FORMULA_INJECTION_RE =
  /^[\u0000-\u0020\u007f\u00a0\ufeff]*[=+\-@\t\r\n]|^[\u0000-\u001f\u007f\ufeff]/;

/**
 * CSV 单元格安全转义：
 * - 对以 `=`、`+`、`-`、`@`、`\t`、`\r`（含前导空白及 `\n`）开头的单元格前置单引号 `'` 防止公式注入；
 * - 严格按 RFC 4180 对内部双引号执行双写转义并使用双引号包裹。
 */
export function escapeCsvCell(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ""
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  const safe = FORMULA_INJECTION_RE.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

/** 生成含 UTF-8 BOM 与公式注入防护的审计日志 CSV 文本。 */
export function buildAuditLogsCsv(rows: readonly AdminAuditLogRecord[]): string {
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
        .map((c) => escapeCsvCell(c))
        .join(","),
    );
  }
  return `\uFEFF${lines.join("\r\n")}`;
}

/** 生成格式化审计日志 JSON 导出文本。 */
export function buildAuditLogsJson(rows: readonly AdminAuditLogRecord[]): string {
  return JSON.stringify(rows, null, 2);
}

function downloadFile(content: string, filename: string, mimeType: string): void {
  if (typeof document === "undefined") return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface AuditLogViewerProps extends AdminComponentBaseProps {
  adminClient?: BandAuthAdminClient;
  tenantId?: string;
  siteId?: string;
  limit?: number;
  initialLogs?: AdminAuditLogRecord[];
  onExport?: (payload: { format: "csv" | "json"; content: string; count: number }) => void;
}

/**
 * 安全审计日志查看器组件：
 * 支持关键词、结果、动作、操作者筛选，游标分页，快照详情查看及防公式注入的 CSV / JSON 导出。
 */
export function AuditLogViewer({
  tenantId,
  siteId,
  limit = 20,
  initialLogs,
  onExport,
  ...baseProps
}: AuditLogViewerProps) {
  const { adminClient, isConsole, t, slot, formatErr } = useAdminEnv(baseProps);

  const [items, setItems] = useState<AdminAuditLogRecord[]>(initialLogs ?? []);
  const [cursorStack, setCursorStack] = useState<Array<string | null>>([null]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);

  const [q, setQ] = useState("");
  const [result, setResult] = useState("");
  const [action, setAction] = useState("");
  const [actorId, setActorId] = useState("");
  const debouncedQ = useDebouncedValue(q, 300);
  const debouncedAction = useDebouncedValue(action, 300);
  const debouncedActorId = useDebouncedValue(actorId, 300);

  const [selected, setSelected] = useState<AdminAuditLogRecord | null>(null);
  const [loading, setLoading] = useState(initialLogs === undefined);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const currentCursor = cursorStack[cursorStack.length - 1] ?? null;

  const loadPage = useCallback(
    async (cursor: string | null) => {
      setLoading(true);
      setError("");
      try {
        const trimmedQ = debouncedQ.trim();
        const trimmedActor = debouncedActorId.trim();
        const effectiveQ = trimmedQ || trimmedActor;
        const res = await adminClient.listAuditLogs({
          cursor,
          limit,
          ...(effectiveQ ? { q: effectiveQ } : {}),
          ...(result ? { result } : {}),
          ...(debouncedAction.trim() ? { action: debouncedAction.trim() } : {}),
          ...(trimmedActor ? { actorId: trimmedActor } : {}),
          ...(tenantId ? { tenantId } : {}),
          ...(siteId ? { siteId } : {}),
        });
        setItems(res.items ?? []);
        setNextCursor(res.nextCursor ?? null);
        setHasMore(Boolean(res.hasMore));
      } catch (err) {
        setError(formatErr(err));
        baseProps.onError?.(err instanceof Error ? err : new Error(formatErr(err)));
      } finally {
        setLoading(false);
      }
    },
    [
      adminClient,
      baseProps.onError,
      debouncedAction,
      debouncedActorId,
      debouncedQ,
      formatErr,
      limit,
      result,
      siteId,
      tenantId,
    ],
  );

  useEffect(() => {
    if (initialLogs === undefined && typeof window !== "undefined") {
      void loadPage(currentCursor);
    }
  }, [currentCursor, initialLogs, loadPage]);

  function handleExport(format: "csv" | "json") {
    const content = format === "csv" ? buildAuditLogsCsv(items) : buildAuditLogsJson(items);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
    if (onExport) {
      onExport({ format, content, count: items.length });
    } else {
      downloadFile(
        content,
        `audit-logs-${stamp}.${format}`,
        format === "csv" ? "text/csv;charset=utf-8" : "application/json;charset=utf-8",
      );
    }
    setNotice(formatMessage(t.audit.exportedNotice, { count: items.length, format: format.toUpperCase() }));
  }

  return (
    <Card
      data-band-auth-audit-log-viewer=""
      className={slot("card", `ba:w-full ${baseProps.className ?? ""}`)}
    >
      <CardHeader className={slot("header")}>
        <SectionHeader
          title={t.audit.title}
          description={t.audit.description}
          actions={
            <div className="ba:flex ba:flex-wrap ba:gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void loadPage(currentCursor)}>
                <RefreshCw className="ba:size-3.5" />
                {t.common.refresh}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={items.length === 0}
                onClick={() => handleExport("csv")}
              >
                <FileSpreadsheet className="ba:size-3.5" />
                {t.audit.exportCsv}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={items.length === 0}
                onClick={() => handleExport("json")}
              >
                <FileJson className="ba:size-3.5" />
                {t.audit.exportJson}
              </Button>
            </div>
          }
        />
      </CardHeader>

      <CardContent className={slot("content", "ba:space-y-4")}>
        <AdminNoticeBanner error={error} notice={notice} />

        {isConsole && (
          <div className="ba:grid ba:grid-cols-1 ba:gap-2 ba:sm:grid-cols-4">
            <div className="ba:relative">
              <Search className="ba:pointer-events-none ba:absolute ba:left-2.5 ba:top-2.5 ba:size-4 ba:text-muted-foreground" />
              <Input
                value={q}
                onChange={(e) => {
                  setQ(e.target.value);
                  setCursorStack([null]);
                }}
                placeholder={t.audit.searchPlaceholder}
                className={slot("input", "ba:pl-8")}
              />
            </div>
            <select
              value={result}
              onChange={(e) => {
                setResult(e.target.value);
                setCursorStack([null]);
              }}
              className="ba:h-9 ba:rounded-md ba:border ba:border-input ba:bg-background ba:px-2 ba:text-xs"
            >
              <option value="">{t.audit.resultAll}</option>
              <option value="success">{t.audit.resultSuccess}</option>
              <option value="denied">{t.audit.resultDenied}</option>
              <option value="error">{t.audit.resultError}</option>
            </select>
            <Input
              value={action}
              onChange={(e) => {
                setAction(e.target.value);
                setCursorStack([null]);
              }}
              placeholder={t.audit.actionPlaceholder}
            />
            <Input
              value={actorId}
              onChange={(e) => {
                setActorId(e.target.value);
                setCursorStack([null]);
              }}
              placeholder={t.audit.actorPlaceholder}
            />
          </div>
        )}

        {loading ? (
          <StatePanel mode="loading" />
        ) : items.length === 0 ? (
          <StatePanel mode="empty" title={t.audit.noLogs} />
        ) : (
          <div className="ba:divide-y ba:divide-border ba:rounded-lg ba:border ba:border-border">
            {items.map((item) => (
              <div
                key={item.id}
                className="ba:flex ba:min-w-0 ba:max-w-full ba:flex-col ba:gap-2 ba:p-3.5 ba:sm:flex-row ba:sm:items-center ba:sm:justify-between"
              >
                <div className="ba:min-w-0 ba:max-w-full ba:space-y-1">
                  <div className="ba:flex ba:flex-wrap ba:items-center ba:gap-2">
                    <span className="ba:break-all ba:font-mono ba:text-xs ba:font-semibold">{item.action}</span>
                    <StatusText
                      tone={
                        item.result === "success"
                          ? "nominal"
                          : item.result === "denied"
                            ? "warning"
                            : "danger"
                      }
                      label={item.result}
                    />
                    <Badge variant="outline">{item.targetType}</Badge>
                  </div>
                  <MetadataRow
                    className="ba:min-w-0 ba:max-w-full ba:[&>span]:min-w-0 ba:[&>span]:max-w-full ba:[&>span]:flex-wrap ba:[&_span]:break-all"
                    items={[
                      ...(item.actorId ? [{ label: "Actor", value: item.actorId, mono: true }] : []),
                      ...(item.targetId ? [{ label: "Target", value: item.targetId, mono: true }] : []),
                      ...(item.reason ? [{ label: "Reason", value: item.reason }] : []),
                      { label: t.common.createdAt, value: formatIsoDateTime(item.createdAt) },
                    ]}
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setSelected(item)}
                >
                  <Eye className="ba:size-3.5" />
                  {t.audit.viewSnapshot}
                </Button>
              </div>
            ))}
          </div>
        )}

        {(cursorStack.length > 1 || hasMore) && (
          <div className="ba:flex ba:justify-end ba:gap-2 ba:border-t ba:border-border ba:pt-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={cursorStack.length <= 1}
              onClick={() => setCursorStack((s) => (s.length > 1 ? s.slice(0, -1) : s))}
            >
              {t.common.prevPage}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!hasMore || !nextCursor}
              onClick={() => {
                if (nextCursor) setCursorStack((s) => [...s, nextCursor]);
              }}
            >
              {t.common.nextPage}
            </Button>
          </div>
        )}
      </CardContent>

      <Modal
        open={Boolean(selected)}
        title={selected?.action ?? ""}
        description={selected?.id}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <pre className="ba:max-h-72 ba:overflow-auto ba:rounded ba:bg-muted ba:p-3 ba:font-mono ba:text-xs">
            {JSON.stringify(selected, null, 2)}
          </pre>
        )}
      </Modal>
    </Card>
  );
}

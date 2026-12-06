import { Search } from "lucide-react";
import {
  Button,
  Input,
  Label,
  PanelHeader,
  StatusText,
} from "@idp/ui";
import { DataTable, type DataTableColumn } from "@/components/data-table";
import type { TombstoneItem } from "@/lib/admin-auth";

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return iso;
  }
}

export interface TombstonesPanelProps {
  tombstones: TombstoneItem[];
  tombTypeFilter: string;
  probeType: "email" | "phone" | "unionid";
  probeValue: string;
  probeResult: {
    matched: boolean;
    identifierType: string;
    expiresAt?: string;
  } | null;
  tombLoading: boolean;
  onTombTypeFilterChange: (v: string) => void;
  onProbeTypeChange: (v: "email" | "phone" | "unionid") => void;
  onProbeValueChange: (v: string) => void;
  onRunProbe: () => void;
  onClearProbe: () => void;
}

export function TombstonesPanel({
  tombstones,
  tombTypeFilter,
  probeType,
  probeValue,
  probeResult,
  tombLoading,
  onTombTypeFilterChange,
  onProbeTypeChange,
  onProbeValueChange,
  onRunProbe,
  onClearProbe,
}: TombstonesPanelProps) {
  const tombstoneColumns: readonly DataTableColumn<TombstoneItem>[] = [
    {
      key: "type",
      header: "标识符类型",
      cell: (r) => <span className="font-mono text-xs">{r.identifierType}</span>,
    },
    {
      key: "hmac",
      header: "单向 HMAC 摘要（脱敏）",
      cell: (r) => <span className="font-mono text-xs">{r.identifierHmacPrefix}</span>,
    },
    {
      key: "createdAt",
      header: "写入时间",
      cell: (r) => <span className="text-xs tabular-nums">{formatDateTime(r.createdAt)}</span>,
    },
    {
      key: "expiresAt",
      header: "保护期到期时间（365 天）",
      cell: (r) => <span className="text-xs tabular-nums">{formatDateTime(r.expiresAt)}</span>,
    },
    {
      key: "expired",
      header: "状态",
      align: "right",
      cell: (r) => (
        <StatusText
          tone={r.expired ? "neutral" : "danger"}
          label={r.expired ? "已过期（待 Cron 清理）" : "生效中（禁注册复活）"}
        />
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <section className="overflow-hidden rounded-[8px] border border-border bg-card">
        <PanelHeader
          title="单向 HMAC 墓碑核验"
          description="数据库仅存储单向 HMAC 摘要（不存明文 PII），可输入完整邮箱/手机号/微信 unionid 检查是否处于 365 天防复活保护期"
        />
        <div className="space-y-3 p-4">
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
                  onProbeTypeChange(e.target.value as "email" | "phone" | "unionid")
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
                onChange={(e) => onProbeValueChange(e.target.value)}
              />
            </div>
            <Button size="sm" disabled={tombLoading} onClick={onRunProbe}>
              <Search className="mr-1.5 size-3.5" aria-hidden="true" />
              核验墓碑
            </Button>
            {probeValue && (
              <Button size="sm" variant="outline" onClick={onClearProbe}>
                清空
              </Button>
            )}
          </div>

          {probeResult && (
            <div
              data-testid="tombstone-probe-result"
              className="rounded-md border border-border bg-[var(--surface-header)] px-3 py-2 text-xs tabular-nums"
            >
              核验结果（{probeResult.identifierType}）：
              <strong className="ml-1">
                {probeResult.matched
                  ? `命中有效墓碑（保护至 ${formatDateTime(probeResult.expiresAt)}）`
                  : "未命中有效墓碑"}
              </strong>
            </div>
          )}
        </div>
      </section>

      <section className="overflow-hidden rounded-[8px] border border-border bg-card">
        <PanelHeader
          title="多标识符墓碑记录"
          description="用户冷静期届满永久删除后的 365 天防复活保护摘要清单"
        />
        <div className="p-4">
          <DataTable
            columns={tombstoneColumns}
            data={tombstones}
            rowKey={(r) => r.id}
            toolbarExtra={
              <select
                aria-label="按墓碑类型筛选"
                className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                value={tombTypeFilter}
                onChange={(e) => onTombTypeFilterChange(e.target.value)}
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
        </div>
      </section>
    </div>
  );
}

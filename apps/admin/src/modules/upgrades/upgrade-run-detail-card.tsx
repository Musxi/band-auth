import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  StatusText,
  type StatusTone,
} from "@idp/ui";
import type { UpgradeCheckItem, UpgradeRunItem } from "@/lib/admin-auth";
import { safeExternalHref } from "./upgrade-candidate-card";

export const RUN_STATUS_META: Record<
  UpgradeRunItem["status"],
  { label: string; tone: StatusTone }
> = {
  queued: { label: "排队中", tone: "neutral" },
  running: { label: "自动校验中", tone: "warning" },
  awaiting_approval: { label: "待双人审批发布", tone: "warning" },
  failed: { label: "校验或发布失败", tone: "danger" },
  releasing: { label: "灰度发布中", tone: "warning" },
  released: { label: "已安全发布", tone: "nominal" },
  cancelled: { label: "已取消", tone: "neutral" },
  timed_out: { label: "超时已释放锁", tone: "danger" },
};

function renderCheckIcon(status: UpgradeCheckItem["status"]) {
  if (status === "passed") return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />;
  if (status === "failed") return <XCircle className="h-4 w-4 shrink-0 text-destructive" />;
  if (status === "running") return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />;
  return <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />;
}

export function UpgradeRunDetailCard({
  activeRun,
  isSuperAdmin,
  isSameCreatorAsApprover,
  canAttemptApprove,
  ackSchemaDiff,
  onAckSchemaDiffChange,
  onCancel,
  onApprove,
}: {
  activeRun: UpgradeRunItem;
  isSuperAdmin: boolean;
  isSameCreatorAsApprover: boolean;
  canAttemptApprove: boolean;
  ackSchemaDiff: boolean;
  onAckSchemaDiffChange: (v: boolean) => void;
  onCancel: () => void;
  onApprove: () => void;
}) {
  const statusMeta = RUN_STATUS_META[activeRun.status];

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <span className="font-mono tabular-nums">
                任务详情：{activeRun.fromVersion} → {activeRun.toVersion}
              </span>
              <StatusText tone={statusMeta.tone} label={statusMeta.label} />
              {activeRun.reusedRenovatePr && (
                <span className="text-xs font-normal text-muted-foreground">· 复用 Renovate PR</span>
              )}
            </CardTitle>
            <CardDescription>
              分支：{activeRun.branchName} · 发起人：{activeRun.triggeredBy} · 原因：
              {activeRun.triggeredReason}
            </CardDescription>
          </div>
          {activeRun.prUrl && safeExternalHref(activeRun.prUrl) && (
            <a
              href={safeExternalHref(activeRun.prUrl)!}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              查看 PR #{activeRun.prNumber}
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {activeRun.checks.map((item) => (
            <div
              key={item.key}
              className="flex flex-col justify-between rounded-md border bg-card p-3 text-xs"
            >
              <div className="flex items-start gap-2">
                {renderCheckIcon(item.status)}
                <div className="min-w-0 flex-1 font-medium leading-snug">{item.label}</div>
              </div>
              <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                <span>状态：{item.status}</span>
                {typeof item.durationMs === "number" && (
                  <span>{(item.durationMs / 1000).toFixed(1)}s</span>
                )}
              </div>
              {item.summary && (
                <div className="mt-1 truncate text-[11px] text-destructive" title={item.summary}>
                  {item.summary}
                </div>
              )}
            </div>
          ))}
        </div>

        {activeRun.hasDestructiveDdl && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-md border border-destructive/50 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive"
          >
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">Fail-Closed 已阻断：检测到破坏性 DDL</div>
              <div>
                升级生成的迁移草稿包含破坏性语句（DROP TABLE / DROP COLUMN / RENAME / ALTER COLUMN），服务端与界面已强制锁定批准按钮，仅允许取消并修正上游适配。
              </div>
            </div>
          </div>
        )}

        {activeRun.hasSchemaDiff && (
          <div className="space-y-2 rounded-md border p-3">
            <div className="text-xs font-semibold">增量数据库迁移预览（Schema Diff SQL）</div>
            <pre className="max-h-56 overflow-auto rounded bg-muted p-3 font-mono text-[11px] leading-relaxed">
              {activeRun.schemaDiffSql}
            </pre>
            {activeRun.status === "awaiting_approval" && !activeRun.hasDestructiveDdl && (
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={ackSchemaDiff}
                  onChange={(e) => onAckSchemaDiffChange(e.target.checked)}
                  className="h-4 w-4 rounded border"
                />
                <span>我已完整审阅上述增量迁移 SQL 与 Schema Diff，确认无数据丢失风险</span>
              </label>
            )}
          </div>
        )}

        {activeRun.status === "awaiting_approval" && isSameCreatorAsApprover && (
          <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
            双人审批隔离规则生效：您是本次升级的发起人（{activeRun.triggeredBy}），必须由另一名超级管理员（super_admin）审阅并批准发布。
          </div>
        )}

        {activeRun.errorMessage && (
          <div className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
            错误详情：{activeRun.errorMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          {!["released", "cancelled", "timed_out", "releasing"].includes(activeRun.status) &&
            isSuperAdmin && (
              <Button type="button" variant="outline" size="sm" onClick={onCancel}>
                取消任务并关闭 PR
              </Button>
            )}
          {activeRun.status === "awaiting_approval" && isSuperAdmin && (
            <Button type="button" size="sm" onClick={onApprove} disabled={!canAttemptApprove}>
              <ShieldCheck className="mr-1.5 h-4 w-4" />
              批准并触发灰度发布
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

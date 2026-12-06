import {
  AlertTriangle,
  ArrowUpCircle,
  Clock,
  ExternalLink,
  GitPullRequest,
  ShieldCheck,
} from "lucide-react";
import {
  Button,
  Input,
  Label,
  PanelHeader,
  StatusText,
} from "@idp/ui";
import type { UpgradeCandidateInfo, UpgradesStatusResponse } from "@/lib/admin-auth";

export function safeExternalHref(raw: string | null | undefined): string | null {
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === "https:") return parsed.href;
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export function UpgradeCandidateCard({
  data,
  candidate,
  targetVersionInput,
  bypassCooldown,
  isSuperAdmin,
  canAttemptTrigger,
  loading,
  onTargetVersionChange,
  onBypassCooldownChange,
  onEvaluate,
  onOpenTrigger,
}: {
  data: UpgradesStatusResponse | null;
  candidate: UpgradeCandidateInfo | null;
  targetVersionInput: string;
  bypassCooldown: boolean;
  isSuperAdmin: boolean;
  canAttemptTrigger: boolean;
  loading: boolean;
  onTargetVersionChange: (v: string) => void;
  onBypassCooldownChange: (v: boolean) => void;
  onEvaluate: () => void;
  onOpenTrigger: () => void;
}) {
  return (
    <section className="overflow-hidden rounded-[8px] border border-border bg-card">
      <PanelHeader
        title={
          <span className="inline-flex items-center gap-2">
            <ArrowUpCircle className="h-4 w-4 text-primary" />
            <span>版本锁定与上游候选评估</span>
          </span>
        }
        description={
          <span className="tabular-nums">
            当前锁定核心版本：{data?.currentVersion ?? "1.7.29"}（共锁定{" "}
            {data?.packages.length ?? 9} 个官方包，严禁跨大版本与混用不同版本号）
          </span>
        }
        actions={
          candidate?.renovatePr &&
          safeExternalHref(candidate.renovatePr.prUrl) && (
            <a
              href={safeExternalHref(candidate.renovatePr.prUrl)!}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-primary hover:bg-accent/60"
            >
              <GitPullRequest className="h-3.5 w-3.5" />
              关联 Renovate PR #{candidate.renovatePr.prNumber}
              <ExternalLink className="h-3 w-3" />
            </a>
          )
        }
      />
      <div className="space-y-4 p-4">
        <div className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <Label htmlFor="upgrade-target-version" className="text-xs">
              目标版本号（严格 SemVer）
            </Label>
            <div className="flex gap-2">
              <Input
                id="upgrade-target-version"
                placeholder="例如 1.7.30"
                className="font-mono tabular-nums"
                value={targetVersionInput}
                onChange={(e) => onTargetVersionChange(e.target.value)}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onEvaluate}
                disabled={loading}
              >
                评估
              </Button>
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-xs font-medium text-muted-foreground">供应链与包齐平状态</div>
            <div className="flex flex-wrap gap-3 pt-1.5">
              <StatusText
                tone={candidate?.packagesAligned ? "nominal" : "danger"}
                label={candidate?.packagesAligned ? "全子包已对齐" : "存在子包缺失或未对齐"}
              />
              <StatusText
                tone={candidate?.hasProvenance ? "nominal" : "danger"}
                label={candidate?.hasProvenance ? "Provenance 已签名" : "无 Provenance"}
              />
              {candidate?.deprecated && <StatusText tone="danger" label="已废弃 Deprecated" />}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-xs font-medium text-muted-foreground">
              观察期冷却策略（{data?.cooldownDays ?? 5} 天）
            </div>
            <div className="pt-1 text-sm">
              {candidate?.inCooldown ? (
                <span className="inline-flex items-center gap-1 text-[var(--status-warning)] tabular-nums">
                  <Clock className="h-3.5 w-3.5" />
                  冷却期中（剩余约 {candidate.cooldownRemainingHours} 小时）
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[var(--status-success)]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  {candidate?.publishedAt ? "已过观察期，满足常规升级窗口" : "等待评估"}
                </span>
              )}
            </div>
          </div>
        </div>

        {candidate && candidate.blockers.length > 0 && (
          <div className="rounded-md border border-[var(--status-warning)]/40 bg-[var(--status-warning-soft)] px-3.5 py-2.5 text-xs text-[var(--status-warning)]">
            <div className="mb-1 flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-3.5 w-3.5" />
              升级前置阻断提示
            </div>
            <ul className="list-disc space-y-0.5 pl-4">
              {candidate.blockers.map((b, idx) => (
                <li key={idx}>{b}</li>
              ))}
            </ul>
          </div>
        )}

        {candidate?.inCooldown && candidate.canTriggerWithBypass && isSuperAdmin && (
          <label className="flex cursor-pointer items-center gap-2 rounded-md border border-border bg-[var(--surface-header)] px-3 py-2 text-xs">
            <input
              type="checkbox"
              checked={bypassCooldown}
              onChange={(e) => onBypassCooldownChange(e.target.checked)}
              className="h-4 w-4 rounded border"
            />
            <span>
              紧急安全公告豁免：确认上游存在安全修复，绕过 {candidate.cooldownDays} 天冷却期并记入不可篡改审计日志
            </span>
          </label>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
          <div className="text-xs text-muted-foreground">
            {isSuperAdmin
              ? "触发将经 Actions 独立分支拉起 PR 与 8 项自动校验，绝不直接合并 main。"
              : "只读视图：仅超级管理员 (super_admin) 且完成 2FA step-up 可触发与批准升级。"}
          </div>
          <Button type="button" onClick={onOpenTrigger} disabled={!canAttemptTrigger}>
            <ArrowUpCircle className="mr-1.5 h-4 w-4" />
            一键触发校验升级
          </Button>
        </div>
      </div>
    </section>
  );
}

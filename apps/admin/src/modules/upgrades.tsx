import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitPullRequest,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminApi,
  type AdminMeResponse,
  type UpgradeCheckItem,
  type UpgradeRunItem,
  type UpgradesStatusResponse,
} from "@/lib/admin-auth";

const RUN_STATUS_META: Record<
  UpgradeRunItem["status"],
  { label: string; variant: "default" | "secondary" | "destructive" | "outline" }
> = {
  queued: { label: "排队中", variant: "secondary" },
  running: { label: "自动校验中", variant: "secondary" },
  awaiting_approval: { label: "待双人审批发布", variant: "default" },
  failed: { label: "校验或发布失败", variant: "destructive" },
  releasing: { label: "灰度发布中", variant: "default" },
  released: { label: "已安全发布", variant: "default" },
  cancelled: { label: "已取消", variant: "outline" },
  timed_out: { label: "超时已释放锁", variant: "destructive" },
};

function renderCheckIcon(status: UpgradeCheckItem["status"]) {
  if (status === "passed") return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />;
  if (status === "failed") return <XCircle className="h-4 w-4 shrink-0 text-destructive" />;
  if (status === "running") return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />;
  return <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />;
}

export function UpgradesModule({
  me,
  onSecurityRefresh,
}: {
  me: AdminMeResponse;
  onSecurityRefresh: () => void;
}) {
  const [data, setData] = useState<UpgradesStatusResponse | null>(null);
  const [targetVersionInput, setTargetVersionInput] = useState("");
  const [bypassCooldown, setBypassCooldown] = useState(false);
  const [ackSchemaDiff, setAckSchemaDiff] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // 高危 2FA 弹窗状态
  const [triggerDialogOpen, setTriggerDialogOpen] = useState(false);
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [cancelTarget, setCancelTarget] = useState<UpgradeRunItem | null>(null);

  async function load(customTarget?: string) {
    setLoading(true);
    setError("");
    try {
      const res = await adminApi.getUpgradeStatus(
        customTarget !== undefined ? customTarget : targetVersionInput.trim() || undefined,
      );
      setData(res);
      if (customTarget === undefined && !targetVersionInput && res.candidate.targetVersion) {
        setTargetVersionInput(res.candidate.targetVersion);
      }
      setAckSchemaDiff(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载系统升级控制台失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const candidate = data?.candidate ?? null;
  const activeRun = data?.activeRun ?? null;
  const isSuperAdmin = Boolean(data?.permissions.canTrigger);

  const canAttemptTrigger = Boolean(
    isSuperAdmin &&
      candidate &&
      !data?.runs.some((r) => ["queued", "running", "releasing"].includes(r.status)) &&
      (candidate.canTriggerWithoutBypass || (bypassCooldown && candidate.canTriggerWithBypass)),
  );

  const isSameCreatorAsApprover = Boolean(
    activeRun && activeRun.triggeredBy === me.user.id,
  );
  const canAttemptApprove = Boolean(
    isSuperAdmin &&
      activeRun &&
      activeRun.status === "awaiting_approval" &&
      activeRun.allChecksPassed &&
      !activeRun.hasDestructiveDdl &&
      !isSameCreatorAsApprover &&
      (!activeRun.hasSchemaDiff || ackSchemaDiff),
  );

  async function handleConfirmTrigger(payload: { reason: string; totpCode?: string }) {
    const version = (targetVersionInput || candidate?.targetVersion || "").trim();
    if (!version) throw new Error("请填写待升级的目标 Better Auth 版本号");
    if (!payload.reason || payload.reason.trim().length < 2) {
      throw new Error("请填写升级原因");
    }
    await adminApi.triggerUpgrade({
      targetVersion: version,
      reason: payload.reason.trim(),
      bypassCooldown,
      totpCode: payload.totpCode,
    });
    setNotice(`已触发 Better Auth ${version} 自动校验流水线`);
    onSecurityRefresh();
    await load();
  }

  async function handleConfirmApprove(payload: { reason: string; totpCode?: string }) {
    if (!activeRun) return;
    await adminApi.approveUpgrade(activeRun.id, {
      acknowledgedSchemaDiff: activeRun.hasSchemaDiff ? ackSchemaDiff : true,
      totpCode: payload.totpCode,
    });
    setNotice(`已批准 ${activeRun.toVersion} 发布，upgrade-release.yml 灰度流水线已启动`);
    onSecurityRefresh();
    await load();
  }

  async function handleConfirmCancel(payload: { reason: string; totpCode?: string }) {
    if (!cancelTarget) return;
    await adminApi.cancelUpgrade(cancelTarget.id, {
      reason: payload.reason || "管理后台手动取消",
      totpCode: payload.totpCode,
    });
    setNotice(`已取消升级任务 ${cancelTarget.toVersion} 并同步关闭对应 PR`);
    setCancelTarget(null);
    onSecurityRefresh();
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">系统升级与自动校验控制台</h2>
          <p className="text-sm text-muted-foreground">
            管理 Better Auth 核心与全量官方扩展包版本齐平升级、供应链观察期护栏、8 项自动化校验与双人审批发布。
          </p>
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => void load()}
          disabled={loading}
        >
          <RefreshCw className={`mr-1.5 h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          刷新版本检测
        </Button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      {notice && (
        <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">
          {notice}
        </div>
      )}

      {/* 1. 版本检测与供应链护栏 */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <ArrowUpCircle className="h-4 w-4 text-primary" />
                版本锁定与上游候选评估
              </CardTitle>
              <CardDescription>
                当前锁定核心版本：{data?.currentVersion ?? "1.7.29"}（共锁定{" "}
                {data?.packages.length ?? 9} 个官方包，严禁跨大版本与混用不同版本号）
              </CardDescription>
            </div>
            {candidate?.renovatePr && (
              <a
                href={candidate.renovatePr.prUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium text-primary hover:bg-muted"
              >
                <GitPullRequest className="h-3.5 w-3.5" />
                关联 Renovate PR #{candidate.renovatePr.prNumber}
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="upgrade-target-version" className="text-xs">
                目标版本号（严格 SemVer）
              </Label>
              <div className="flex gap-2">
                <Input
                  id="upgrade-target-version"
                  placeholder="例如 1.7.30"
                  value={targetVersionInput}
                  onChange={(e) => setTargetVersionInput(e.target.value)}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => void load(targetVersionInput.trim())}
                  disabled={loading}
                >
                  评估
                </Button>
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">供应链与包齐平状态</div>
              <div className="flex flex-wrap gap-1.5 pt-1">
                <Badge variant={candidate?.packagesAligned ? "default" : "destructive"}>
                  {candidate?.packagesAligned ? "全子包已对齐" : "存在子包缺失或未对齐"}
                </Badge>
                <Badge variant={candidate?.hasProvenance ? "default" : "destructive"}>
                  {candidate?.hasProvenance ? "Provenance 已签名" : "无 Provenance"}
                </Badge>
                {candidate?.deprecated && <Badge variant="destructive">已废弃 Deprecated</Badge>}
              </div>
            </div>

            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground">
                观察期冷却策略（{data?.cooldownDays ?? 5} 天）
              </div>
              <div className="pt-1 text-sm">
                {candidate?.inCooldown ? (
                  <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                    <Clock className="h-3.5 w-3.5" />
                    冷却期中（剩余约 {candidate.cooldownRemainingHours} 小时）
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-emerald-600">
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {candidate?.publishedAt ? "已过观察期，满足常规升级窗口" : "等待评估"}
                  </span>
                )}
              </div>
            </div>
          </div>

          {candidate && candidate.blockers.length > 0 && (
            <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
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
            <label className="flex cursor-pointer items-center gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs">
              <input
                type="checkbox"
                checked={bypassCooldown}
                onChange={(e) => setBypassCooldown(e.target.checked)}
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
            <Button
              type="button"
              onClick={() => setTriggerDialogOpen(true)}
              disabled={!canAttemptTrigger}
            >
              <ArrowUpCircle className="mr-1.5 h-4 w-4" />
              一键触发校验升级
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 2. 当前活跃/待审批任务与 8 项门禁 */}
      {activeRun && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-base">
                  任务详情：{activeRun.fromVersion} → {activeRun.toVersion}
                  <Badge variant={RUN_STATUS_META[activeRun.status].variant}>
                    {RUN_STATUS_META[activeRun.status].label}
                  </Badge>
                  {activeRun.reusedRenovatePr && (
                    <Badge variant="outline">复用 Renovate PR</Badge>
                  )}
                </CardTitle>
                <CardDescription>
                  分支：{activeRun.branchName} · 发起人：{activeRun.triggeredBy} · 原因：
                  {activeRun.triggeredReason}
                </CardDescription>
              </div>
              {activeRun.prUrl && (
                <a
                  href={activeRun.prUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  查看 PR #{activeRun.prNumber}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* 8 项检查卡片 */}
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
                  <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground">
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

            {/* 破坏性 DDL 阻断横幅 */}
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

            {/* Schema Diff 内联 SQL 预览与强制审阅勾选 */}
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
                      onChange={(e) => setAckSchemaDiff(e.target.checked)}
                      className="h-4 w-4 rounded border"
                    />
                    <span>我已完整审阅上述增量迁移 SQL 与 Schema Diff，确认无数据丢失风险</span>
                  </label>
                )}
              </div>
            )}

            {/* 双人审批隔离提示 */}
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
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setCancelTarget(activeRun)}
                  >
                    取消任务并关闭 PR
                  </Button>
                )}
              {activeRun.status === "awaiting_approval" && isSuperAdmin && (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setApproveDialogOpen(true)}
                  disabled={!canAttemptApprove}
                >
                  <ShieldCheck className="mr-1.5 h-4 w-4" />
                  批准并触发灰度发布
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* 3. 带外应急回滚手册（<5 分钟恢复） */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <RotateCcw className="h-4 w-4 text-primary" />
            带外应急回滚标准操作（&lt;{data?.rollbackRunbook.maxRecoveryMinutes ?? 5} 分钟恢复）
          </CardTitle>
          <CardDescription>
            若升级发布后出现异常导致 Worker 或管理后台无法打开，严禁依赖本页面，请直接从终端/Cloudflare 控制台执行带外回滚：
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-xs">
          {(data?.rollbackRunbook.steps ?? []).map((step, i) => (
            <div key={i} className="flex items-start gap-2 rounded-md border bg-muted/30 px-3 py-2">
              <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="leading-relaxed">{step}</span>
            </div>
          ))}
        </CardContent>
      </Card>

      {/* 4. 历史升级台账 */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">近期升级任务记录</CardTitle>
        </CardHeader>
        <CardContent>
          {!data || data.runs.length === 0 ? (
            <div className="py-6 text-center text-sm text-muted-foreground">暂无升级任务记录</div>
          ) : (
            <div className="space-y-2">
              {data.runs.map((run) => (
                <div
                  key={run.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-medium">
                      {run.fromVersion} → {run.toVersion}
                    </span>
                    <Badge variant={RUN_STATUS_META[run.status].variant}>
                      {RUN_STATUS_META[run.status].label}
                    </Badge>
                    {run.bypassCooldown && <Badge variant="outline">安全公告豁免</Badge>}
                    <span className="text-muted-foreground">{run.triggeredReason}</span>
                  </div>
                  <div className="text-muted-foreground">
                    {new Date(run.createdAt).toLocaleString()}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 弹窗：触发升级 */}
      <HighRiskDialog
        open={triggerDialogOpen}
        onOpenChange={setTriggerDialogOpen}
        title={`触发 Better Auth ${targetVersionInput || candidate?.targetVersion || ""} 校验`}
        desc="将向 GitHub Actions 触发 upgrade-verify.yml 独立校验 PR 与 8 项门禁，不会直接合并 main 分支。"
        confirmText="确认触发校验"
        destructive={false}
        stepUpActive={me.security.stepUpActive}
        onConfirm={handleConfirmTrigger}
      />

      {/* 弹窗：双人审批发布 */}
      <HighRiskDialog
        open={approveDialogOpen}
        onOpenChange={setApproveDialogOpen}
        title={`批准发布 Better Auth ${activeRun?.toVersion ?? ""}`}
        desc="批准后将触发 upgrade-release.yml，严格按 D1 书签 → 增量迁移 → staging 冒烟 → 生产 10%/100% 灰度发布。"
        confirmText="批准发布"
        destructive
        stepUpActive={me.security.stepUpActive}
        onConfirm={handleConfirmApprove}
      />

      {/* 弹窗：取消任务 */}
      <HighRiskDialog
        open={Boolean(cancelTarget)}
        onOpenChange={(open) => {
          if (!open) setCancelTarget(null);
        }}
        title={`取消升级任务 ${cancelTarget?.toVersion ?? ""}`}
        desc="将终止本次升级任务、释放 D1 并发锁，并尝试关闭对应的远端 PR。"
        confirmText="确认取消并关 PR"
        destructive
        stepUpActive={me.security.stepUpActive}
        onConfirm={handleConfirmCancel}
      />
    </div>
  );
}

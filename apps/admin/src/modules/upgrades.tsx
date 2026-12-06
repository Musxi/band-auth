import { useEffect, useState } from "react";
import { RefreshCw, RotateCcw, Terminal } from "lucide-react";
import {
  Button,
  PanelHeader,
  StatusText,
} from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminApi,
  type AdminMeResponse,
  type UpgradeRunItem,
  type UpgradesStatusResponse,
} from "@/lib/admin-auth";
import { UpgradeCandidateCard } from "@/modules/upgrades/upgrade-candidate-card";
import { RUN_STATUS_META, UpgradeRunDetailCard } from "@/modules/upgrades/upgrade-run-detail-card";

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

  const isSameCreatorAsApprover = Boolean(activeRun && activeRun.triggeredBy === me.user.id);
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
        <div className="rounded-lg border border-[var(--status-success)]/40 bg-[var(--status-success-soft)] px-4 py-3 text-sm text-[var(--status-success)]">
          {notice}
        </div>
      )}

      <UpgradeCandidateCard
        data={data}
        candidate={candidate}
        targetVersionInput={targetVersionInput}
        bypassCooldown={bypassCooldown}
        isSuperAdmin={isSuperAdmin}
        canAttemptTrigger={canAttemptTrigger}
        loading={loading}
        onTargetVersionChange={setTargetVersionInput}
        onBypassCooldownChange={setBypassCooldown}
        onEvaluate={() => void load(targetVersionInput.trim())}
        onOpenTrigger={() => setTriggerDialogOpen(true)}
      />

      {activeRun && (
        <UpgradeRunDetailCard
          activeRun={activeRun}
          isSuperAdmin={isSuperAdmin}
          isSameCreatorAsApprover={isSameCreatorAsApprover}
          canAttemptApprove={canAttemptApprove}
          ackSchemaDiff={ackSchemaDiff}
          onAckSchemaDiffChange={setAckSchemaDiff}
          onCancel={() => setCancelTarget(activeRun)}
          onApprove={() => setApproveDialogOpen(true)}
        />
      )}

      <section className="overflow-hidden rounded-[8px] border border-border bg-card">
        <PanelHeader
          title={
            <span className="inline-flex items-center gap-2">
              <RotateCcw className="h-4 w-4 text-primary" />
              <span>
                带外应急回滚标准操作（&lt;{data?.rollbackRunbook.maxRecoveryMinutes ?? 5} 分钟恢复）
              </span>
            </span>
          }
          description="若升级发布后出现异常导致 Worker 或管理后台无法打开，严禁依赖本页面，请直接从终端/Cloudflare 控制台执行带外回滚："
        />
        <div className="space-y-2 p-4 text-xs">
          {(data?.rollbackRunbook.steps ?? []).map((step, i) => (
            <div key={i} className="flex items-start gap-2 rounded-md border border-border bg-[var(--surface-header)] px-3 py-2">
              <Terminal className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="leading-relaxed">{step}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="overflow-hidden rounded-[8px] border border-border bg-card">
        <PanelHeader title="近期升级任务记录" />
        <div className="p-4">
          {!data || data.runs.length === 0 ? (
            <div className="py-6 text-center text-sm text-muted-foreground">暂无升级任务记录</div>
          ) : (
            <div className="space-y-2">
              {data.runs.map((run) => {
                const statusMeta = RUN_STATUS_META[run.status];
                return (
                  <div
                    key={run.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono font-medium tabular-nums">
                        {run.fromVersion} → {run.toVersion}
                      </span>
                      <StatusText tone={statusMeta.tone} label={statusMeta.label} />
                      {run.bypassCooldown && (
                        <span className="text-muted-foreground">· 安全公告豁免</span>
                      )}
                      <span className="text-muted-foreground">{run.triggeredReason}</span>
                    </div>
                    <div className="text-muted-foreground tabular-nums">
                      {new Date(run.createdAt).toLocaleString()}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>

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

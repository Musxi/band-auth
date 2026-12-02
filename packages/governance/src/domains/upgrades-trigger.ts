/**
 * 升级控制面端点（状态查询与演练触发）。
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError,isAppError } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
assertAdminWriteSecurity,
getClientIp,
resolveActorAccess,validateWriteOrigin,
type GenericAdapter,
type GovernancePluginOptions
} from "../security.ts";
import {
ACTIVE_LOCK_STATUSES,getRequestHeaders,readJsonBody,readQueryParam,
requireAuthSession,STRICT_SEMVER_RE,UPGRADE_LOCK_TIMEOUT_MS,
upgradeErrorResponse,
upgradeJsonResponse,type UpgradeRunRow
} from "./upgrades-security.ts";
import {
createDefaultChecks,
dispatchGithubWorkflow,
expireTimedOutRuns,
inspectUpgradeCandidate,resolveCooldownDays,
resolveCurrentVersion,
resolvePackages,
serializeUpgradeRun
} from "./upgrades-service.ts";

export const UPGRADE_ROLLBACK_RUNBOOK = {
  maxRecoveryMinutes: 5,
  steps: [
    "1. 使用带外 Cloudflare CLI 执行 `wrangler rollback` 或在 Cloudflare Dashboard → Workers → Deployments 中直接回退至上一个健康版本（秒级生效，不依赖管理后台页面）。",
    "2. 如本次发布包含 D1 增量迁移且需回退库结构，读取升级发布前由 `upgrade-release.yml` 录制的 D1 Time Travel 书签时间戳，执行 `wrangler d1 time-travel restore <db> --timestamp=<bookmark>`。",
    "3. 执行 `pnpm verify` 或 `node scripts/smoke.mjs` 确认 OIDC 发现、登录与 Token 签发已恢复正常，并将异常版本记入审计。",
  ],
};

export function buildUpgradeTriggerEndpoints(options: GovernancePluginOptions) {
  const rollbackRunbook = UPGRADE_ROLLBACK_RUNBOOK;
  return {
    /**
     * 1. GET /platform/upgrades/status
     */
    platformUpgradesStatus: createAuthEndpoint(
      "/platform/upgrades/status",
      { method: "GET" },
      async (ctx) => {
        try {
          const adapter = ctx.context.adapter as GenericAdapter;
          const authCtx = await requireAuthSession(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台管理员可查看系统升级控制台");
          }

          const allRows = await expireTimedOutRuns(adapter);
          const requestedTarget = readQueryParam(ctx, "targetVersion")?.trim() || null;
          const candidate = await inspectUpgradeCandidate(requestedTarget, options);

          const serializedRuns = allRows.slice(0, 15).map(serializeUpgradeRun);
          const activeRun =
            serializedRuns.find((r) => ACTIVE_LOCK_STATUSES.has(r.status)) ||
            serializedRuns.find((r) => r.status === "awaiting_approval") ||
            null;

          return upgradeJsonResponse({
            currentVersion: resolveCurrentVersion(options),
            packages: resolvePackages(options),
            cooldownDays: resolveCooldownDays(options),
            githubRepo: options.upgradeGithubRepo?.trim() || null,
            githubConfigured: Boolean(
              options.upgradeGithubRepo?.trim() && options.upgradeGithubToken?.trim(),
            ),
            candidate,
            activeRun,
            runs: serializedRuns,
            permissions: {
              canTrigger: actor.platformRole === "super_admin",
              canApprove: actor.platformRole === "super_admin",
              requiresFourEyes: true,
            },
            rollbackRunbook,
          });
        } catch (err) {
          return upgradeErrorResponse(err);
        }
      },
    ),

    /**
     * 2. POST /platform/upgrades/trigger
     */
    platformUpgradesTrigger: createAuthEndpoint(
      "/platform/upgrades/trigger",
      { method: "POST" },
      async (ctx) => {
        const adapter = ctx.context.adapter as GenericAdapter;
        const headers = getRequestHeaders(ctx);
        let actorId: string | null = null;
        let actorRole: string | null = null;

        try {
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", `禁止跨源写请求: ${originCheck.reason}`);
          }

          const authCtx = await requireAuthSession(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          actorId = authCtx.user.id;
          actorRole = actor.effectiveRole;

          if (actor.platformRole !== "super_admin") {
            throw new AppError("forbidden", "仅超级管理员 (super_admin) 可触发 Better Auth 升级校验");
          }

          const body = await readJsonBody(ctx);
          const totpCode = typeof body.totpCode === "string" ? body.totpCode : undefined;
          await assertAdminWriteSecurity({
            adapter,
            authCtx,
            options,
            requireStepUp: true,
            totpCode,
            appSecret: options.appSecret || String(ctx.context.secret || ""),
          });

          const targetVersion =
            typeof body.targetVersion === "string" ? body.targetVersion.trim() : "";
          const reason = typeof body.reason === "string" ? body.reason.trim() : "";
          const bypassCooldown = body.bypassCooldown === true;

          if (!STRICT_SEMVER_RE.test(targetVersion)) {
            throw new AppError("invalid_request", "目标版本号必须为严格三段 SemVer（例如 1.7.30）");
          }
          if (reason.length < 2 || reason.length > 500) {
            throw new AppError("invalid_request", "请填写 2-500 字升级原因（如安全公告或例行升级说明）");
          }

          // 先清理超时任务再检查 D1 并发锁
          const existingRows = await expireTimedOutRuns(adapter);
          const concurrent = existingRows.find((r) => ACTIVE_LOCK_STATUSES.has(r.status));
          if (concurrent) {
            throw new AppError(
              "conflict",
              `已有进行中的升级任务 (${concurrent.toVersion}，状态 ${concurrent.status})，请等待完成或取消后重试`,
            );
          }

          // 供应链、版本齐平、观察期冷却二次严格校验
          const candidate = await inspectUpgradeCandidate(targetVersion, options);
          if (!candidate.registryReachable) {
            throw new AppError("invalid_request", "无法访问 npm registry 校验目标版本供应链元数据");
          }
          if (!candidate.sameMajor || !candidate.strictlyNewer) {
            throw new AppError(
              "invalid_request",
              `目标版本 ${targetVersion} 不符合同大版本递增升级规则（当前 ${candidate.currentVersion}）`,
            );
          }
          if (!candidate.packagesAligned || candidate.deprecated || !candidate.hasProvenance) {
            throw new AppError(
              "invalid_request",
              candidate.blockers[0] || "目标版本未通过官方子包齐平或 npm provenance 供应链校验",
            );
          }
          if (candidate.inCooldown && !bypassCooldown) {
            throw new AppError(
              "invalid_request",
              `目标版本处于 ${candidate.cooldownDays} 天观察期冷却中（约剩余 ${candidate.cooldownRemainingHours} 小时），如需针对安全公告紧急升级，请显式勾选冷却期豁免`,
            );
          }

          const now = new Date();
          const expiresAt = new Date(now.getTime() + UPGRADE_LOCK_TIMEOUT_MS);
          const branchName = candidate.renovatePr?.branchName || `upgrade/better-auth-${targetVersion}`;
          const checks = createDefaultChecks();

          const created = (await adapter.create({
            model: "cidUpgradeRun",
            data: {
              fromVersion: candidate.currentVersion,
              toVersion: targetVersion,
              status: "queued",
              branchName,
              prNumber: candidate.renovatePr?.prNumber ?? null,
              prUrl: candidate.renovatePr?.prUrl ?? null,
              reusedRenovatePr: Boolean(candidate.renovatePr),
              workflowRunId: null,
              headSha: candidate.renovatePr?.headSha ?? null,
              triggeredBy: authCtx.user.id,
              triggeredReason: reason,
              bypassCooldown,
              approvedBy: null,
              approvedAt: null,
              acknowledgedSchemaDiff: false,
              checksJson: JSON.stringify(checks),
              schemaDiffSql: "",
              hasDestructiveDdl: false,
              oidcJtiUsed: "[]",
              errorMessage: null,
              createdAt: now,
              updatedAt: now,
              expiresAt,
            },
          })) as UpgradeRunRow;

          // 二次并发竞态检测：确保不存在两条同时活跃的队列任务
          const afterRows = await adapter.findMany<UpgradeRunRow>({
            model: "cidUpgradeRun",
            where: [{ field: "status", value: "queued" }],
            limit: 10,
            sortBy: { field: "createdAt", direction: "asc" },
          });
          if (afterRows.length > 1 && afterRows[0]?.id !== created.id) {
            await adapter.update({
              model: "cidUpgradeRun",
              where: [{ field: "id", value: created.id }],
              update: {
                status: "cancelled",
                errorMessage: "检测到并发触发冲突，已自动退避取消",
                updatedAt: new Date(),
              },
            });
            throw new AppError("conflict", "检测到并发触发升级任务冲突，请稍后重试");
          }

          // 调度 GitHub Actions upgrade-verify.yml
          const dispatchRes = await dispatchGithubWorkflow(
            "upgrade-verify.yml",
            {
              run_id: created.id,
              target_version: targetVersion,
              packages: resolvePackages(options).join(","),
              reuse_pr_number: candidate.renovatePr ? String(candidate.renovatePr.prNumber) : "",
            },
            options,
          );

          let finalRow = created;
          if (!dispatchRes.dispatched) {
            const failMsg = dispatchRes.reason || "触发 GitHub Actions 校验流水线失败";
            await adapter.update({
              model: "cidUpgradeRun",
              where: [{ field: "id", value: created.id }],
              update: {
                status: "failed",
                errorMessage: failMsg,
                updatedAt: new Date(),
              },
            });
            await writeAuditLog(adapter, {
              actorId,
              actorRole,
              action: "upgrade.trigger",
              targetType: "upgrade_run",
              targetId: created.id,
              result: "error",
              reason: failMsg,
              snapshot: { fromVersion: candidate.currentVersion, toVersion: targetVersion, bypassCooldown },
              ipAddress: getClientIp(headers),
            });
            throw new AppError("internal_error", failMsg);
          }

          if (dispatchRes.workflowRunId) {
            await adapter.update({
              model: "cidUpgradeRun",
              where: [{ field: "id", value: created.id }],
              update: {
                workflowRunId: dispatchRes.workflowRunId,
                updatedAt: new Date(),
              },
            });
            finalRow = { ...created, workflowRunId: dispatchRes.workflowRunId };
          }

          await writeAuditLog(adapter, {
            actorId,
            actorRole,
            action: "upgrade.trigger",
            targetType: "upgrade_run",
            targetId: created.id,
            result: "success",
            reason,
            snapshot: {
              fromVersion: candidate.currentVersion,
              toVersion: targetVersion,
              bypassCooldown,
              reusedRenovatePr: Boolean(candidate.renovatePr),
              prNumber: candidate.renovatePr?.prNumber ?? null,
            },
            ipAddress: getClientIp(headers),
          });

          return upgradeJsonResponse({ run: serializeUpgradeRun(finalRow) }, 201);
        } catch (err) {
          if (actorId) {
            await writeAuditLog(adapter, {
              actorId,
              actorRole,
              action: "upgrade.trigger",
              targetType: "upgrade_run",
              result: isAppError(err) ? "denied" : "error",
              reason: isAppError(err) ? err.message : "upgrade_trigger_failed",
              ipAddress: getClientIp(headers),
            }).catch(() => {});
          }
          return upgradeErrorResponse(err);
        }
      },
    ),

    /**
     * 3. POST /platform/upgrades/:id/sync
     * 专供 GitHub Actions upgrade-verify.yml / upgrade-release.yml 经 OIDC JWT 回传校验状态，
     * Worker 同步校验 JWT 声明、jti 防重放并主动调用 GitHub API 核验 Check Runs 与 PR 状态。
     */
  };
}

/**
 * 升级控制面端点（OIDC 状态回写、批准发布与取消/关闭 PR）。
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
detectDestructiveDdlInSql,
getRequestHeaders,readJsonBody,
readParam,requireAuthSession,
sanitizeExternalUpgradeUrl,
TERMINAL_RUN_STATUSES,
UPGRADE_CHECK_DEFINITIONS,
UPGRADE_LOCK_TIMEOUT_MS,
upgradeErrorResponse,
upgradeJsonResponse,
verifyActionsOidcJwt,
type UpgradeCheckStatus,
type UpgradeRunRow
} from "./upgrades-security.ts";
import {
activelyVerifyWithGithubApi,
closeGithubPullRequest,dispatchGithubWorkflow,parseChecksJson,
parseJtiList,serializeUpgradeRun
} from "./upgrades-service.ts";

export function buildUpgradeLifecycleEndpoints(options: GovernancePluginOptions) {
  return {
    platformUpgradesSync: createAuthEndpoint(
      "/platform/upgrades/:id/sync",
      { method: "POST" },
      async (ctx) => {
        const adapter = ctx.context.adapter as GenericAdapter;
        const headers = getRequestHeaders(ctx);
        const runId = readParam(ctx, "id");

        try {
          const authHeader = headers.get("authorization")?.trim() || "";
          if (!authHeader.toLowerCase().startsWith("bearer ")) {
            throw new AppError("unauthorized", "缺少 GitHub Actions OIDC Bearer 令牌");
          }
          const jwt = authHeader.slice(7).trim();
          if (!jwt) {
            throw new AppError("unauthorized", "OIDC Bearer 令牌为空");
          }

          const claims = await verifyActionsOidcJwt(jwt, options);

          const expectedRepo = options.upgradeGithubRepo?.trim();
          if (!expectedRepo) {
            throw new AppError("forbidden", "未配置 UPGRADE_GITHUB_REPO，拒绝接收外部 OIDC 状态同步");
          }
          if (claims.repository !== expectedRepo) {
            throw new AppError(
              "forbidden",
              `OIDC repository 声明 (${claims.repository || "missing"}) 与期望仓库 (${expectedRepo}) 不一致`,
            );
          }

          const workflowRef = claims.job_workflow_ref || claims.workflow_ref || "";
          const verifyPrefix = `${expectedRepo}/.github/workflows/upgrade-verify.yml@`;
          const releasePrefix = `${expectedRepo}/.github/workflows/upgrade-release.yml@`;
          const matchesAllowedWorkflow =
            workflowRef.startsWith(verifyPrefix) || workflowRef.startsWith(releasePrefix);
          if (!matchesAllowedWorkflow) {
            throw new AppError(
              "forbidden",
              `OIDC workflow_ref 不被允许: ${workflowRef || "missing"}`,
            );
          }

          if (claims.ref !== "refs/heads/main") {
            throw new AppError(
              "forbidden",
              `OIDC ref (${claims.ref || "missing"}) 必须为 refs/heads/main`,
            );
          }
          if (
            claims.event_name !== undefined &&
            claims.event_name !== null &&
            claims.event_name !== "workflow_dispatch"
          ) {
            throw new AppError(
              "forbidden",
              `OIDC event_name (${String(claims.event_name)}) 不被允许，仅允许 workflow_dispatch`,
            );
          }

          const jti = typeof claims.jti === "string" ? claims.jti.trim() : "";
          if (!jti) {
            throw new AppError("unauthorized", "OIDC 令牌缺少防重放 jti 声明");
          }

          const run = await adapter.findOne<UpgradeRunRow>({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: runId }],
          });
          if (!run) {
            throw new AppError("not_found", "升级任务不存在");
          }
          if (TERMINAL_RUN_STATUSES.has(run.status)) {
            throw new AppError("conflict", `升级任务已处于终态 (${run.status})，拒绝状态回写`);
          }

          // jti 全局防重放检查
          const recentRuns = await adapter.findMany<UpgradeRunRow>({
            model: "cidUpgradeRun",
            limit: 100,
            sortBy: { field: "createdAt", direction: "desc" },
          });
          for (const existing of recentRuns) {
            const usedList = parseJtiList(existing.oidcJtiUsed);
            if (usedList.includes(jti)) {
              throw new AppError("conflict", "OIDC jti 已被使用，拒绝重放请求");
            }
          }

          const body = await readJsonBody(ctx);
          const prNumber =
            typeof body.prNumber === "number" && Number.isInteger(body.prNumber) && body.prNumber > 0
              ? body.prNumber
              : run.prNumber ?? null;
          const allowDevLocalUrl = options.environment === "dev";
          const prUrl =
            sanitizeExternalUpgradeUrl(body.prUrl, allowDevLocalUrl) ??
            sanitizeExternalUpgradeUrl(run.prUrl, allowDevLocalUrl);
          const branchName =
            typeof body.branchName === "string" && body.branchName.trim()
              ? body.branchName.trim()
              : run.branchName;
          const triggerSha =
            (typeof claims.sha === "string" && claims.sha.trim()) ||
            (typeof body.headSha === "string" && body.headSha.trim()) ||
            null;
          const prHeadSha =
            typeof body.prHeadSha === "string" && body.prHeadSha.trim()
              ? body.prHeadSha.trim()
              : null;
          const workflowRunId =
            (claims.run_id !== undefined && String(claims.run_id).trim()) ||
            (body.workflowRunId !== undefined && String(body.workflowRunId).trim()) ||
            run.workflowRunId ||
            null;

          // releasing 阶段不再拿 main 触发 commit (claims.sha) 与 PR headSha 强行比等，
          // 改为通过 expectedHeadSha 核验远端 PR 最新提交与审批锁定对象一致
          const expectedHeadSha = run.status === "releasing" ? run.headSha || null : null;

          // Worker 主动向 GitHub API 核验远端 Action Run、PR 双 SHA 与 Check Runs
          const activeVerify = await activelyVerifyWithGithubApi(
            {
              workflowRunId,
              triggerSha,
              prHeadSha,
              expectedHeadSha,
              prNumber,
            },
            options,
          );
          if (!activeVerify.verified) {
            if (run.status === "releasing" && activeVerify.reason?.includes("审批锁定 headSha")) {
              throw new AppError("conflict", activeVerify.reason);
            }
            throw new AppError("forbidden", activeVerify.reason || "GitHub API 主动核验失败");
          }

          // 合并检查项，并使用远端 Check Run 失败覆盖与破坏性 DDL 二次扫描
          let checks = parseChecksJson(run.checksJson);
          if (Array.isArray(body.checks)) {
            const incomingByKey = new Map<string, Record<string, unknown>>();
            for (const rawItem of body.checks) {
              if (rawItem && typeof rawItem === "object" && typeof (rawItem as { key?: unknown }).key === "string") {
                incomingByKey.set(String((rawItem as { key: string }).key), rawItem as Record<string, unknown>);
              }
            }
            checks = checks.map((existing) => {
              const inc = incomingByKey.get(existing.key);
              if (!inc) return existing;
              const st = inc.status;
              const validSt: UpgradeCheckStatus =
                st === "pending" ||
                st === "running" ||
                st === "passed" ||
                st === "failed" ||
                st === "skipped"
                  ? st
                  : existing.status;
              const safeItemUrl = sanitizeExternalUpgradeUrl(inc.url, allowDevLocalUrl);
              return {
                ...existing,
                status: validSt,
                ...(typeof inc.summary === "string" ? { summary: inc.summary } : {}),
                ...(safeItemUrl ? { url: safeItemUrl } : {}),
                ...(typeof inc.durationMs === "number" ? { durationMs: inc.durationMs } : {}),
              };
            });
          }

          for (const [failedKey, failureReason] of activeVerify.remoteFailures.entries()) {
            checks = checks.map((item) =>
              item.key === failedKey
                ? { ...item, status: "failed", summary: failureReason }
                : item,
            );
          }

          const schemaDiffSql =
            typeof body.schemaDiffSql === "string" ? body.schemaDiffSql : run.schemaDiffSql || "";
          const ddlViolations = schemaDiffSql.trim() ? detectDestructiveDdlInSql(schemaDiffSql) : [];
          const hasDestructiveDdl =
            Boolean(body.hasDestructiveDdl) || ddlViolations.length > 0;

          if (hasDestructiveDdl) {
            checks = checks.map((item) =>
              item.key === "migration"
                ? {
                    ...item,
                    status: "failed",
                    summary: ddlViolations[0] || "检测到破坏性 DDL，Fail-Closed 拦截",
                  }
                : item,
            );
          }

          const anyFailed = checks.some((c) => c.status === "failed");
          const allPassed =
            UPGRADE_CHECK_DEFINITIONS.every((def) => {
              const item = checks.find((c) => c.key === def.key);
              return item?.status === "passed";
            }) && !hasDestructiveDdl;

          let nextStatus = run.status;
          const requestedStatus = typeof body.status === "string" ? body.status.trim() : "";
          const allowedSyncStatuses = new Set([
            "running",
            "awaiting_approval",
            "failed",
            "released",
          ]);
          if (requestedStatus && !allowedSyncStatuses.has(requestedStatus)) {
            throw new AppError("invalid_request", `不允许通过同步接口直接设置状态: ${requestedStatus}`);
          }
          if (anyFailed || hasDestructiveDdl) {
            nextStatus = "failed";
          } else if (requestedStatus === "released") {
            if (run.status !== "releasing") {
              throw new AppError("conflict", "未经管理员双人审批进入 releasing 的任务不可直接标为 released");
            }
            if (!workflowRef.startsWith(releasePrefix)) {
              throw new AppError("forbidden", "仅 upgrade-release 工作流可将任务标记为 released");
            }
            if (prNumber && activeVerify.prState !== undefined) {
              if (activeVerify.prState === "open" || !activeVerify.prMerged) {
                throw new AppError(
                  "conflict",
                  `PR #${prNumber} 尚未合并 (state=${activeVerify.prState}, merged=${Boolean(activeVerify.prMerged)})，拒绝标记为 released`,
                );
              }
            }
            nextStatus = "released";
          } else if (requestedStatus === "awaiting_approval") {
            nextStatus = allPassed ? "awaiting_approval" : "failed";
          } else if (requestedStatus) {
            nextStatus = requestedStatus;
          } else if (allPassed && (run.status === "queued" || run.status === "running")) {
            nextStatus = "awaiting_approval";
          }

          const errorMessage =
            typeof body.errorMessage === "string" && body.errorMessage.trim()
              ? body.errorMessage.trim()
              : hasDestructiveDdl
                ? `检测到破坏性 DDL (${ddlViolations.join("; ")})`
                : run.errorMessage ?? null;

          const usedJtis = [...parseJtiList(run.oidcJtiUsed), jti].slice(-50);
          const now = new Date();
          const finalSha = activeVerify.headSha || prHeadSha || run.headSha || triggerSha;
          const finalPrUrl = activeVerify.prUrl || prUrl;

          await adapter.update({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: run.id }],
            update: {
              status: nextStatus,
              branchName,
              prNumber,
              prUrl: finalPrUrl,
              workflowRunId,
              headSha: finalSha,
              checksJson: JSON.stringify(checks),
              schemaDiffSql,
              hasDestructiveDdl,
              oidcJtiUsed: JSON.stringify(usedJtis),
              errorMessage,
              updatedAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId: `oidc:${claims.repository || "github-actions"}`,
            actorRole: "system",
            action: "upgrade.sync",
            targetType: "upgrade_run",
            targetId: run.id,
            result: nextStatus === "failed" ? "error" : "success",
            reason: `状态同步为 ${nextStatus}`,
            snapshot: {
              toVersion: run.toVersion,
              status: nextStatus,
              prNumber,
              headSha: finalSha,
              hasDestructiveDdl,
            },
            ipAddress: getClientIp(headers),
          });

          const refreshed = await adapter.findOne<UpgradeRunRow>({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: run.id }],
          });
          return upgradeJsonResponse({
            run: serializeUpgradeRun(refreshed ?? { ...run, status: nextStatus, checksJson: JSON.stringify(checks) }),
          });
        } catch (err) {
          return upgradeErrorResponse(err);
        }
      },
    ),

    /**
     * 4. POST /platform/upgrades/:id/approve
     * 双人审批隔离 + 8 项 Fail-Closed 门禁 + 非空 Schema Diff 强制勾选确认 -> 仅触发 upgrade-release.yml。
     */
    platformUpgradesApprove: createAuthEndpoint(
      "/platform/upgrades/:id/approve",
      { method: "POST" },
      async (ctx) => {
        const adapter = ctx.context.adapter as GenericAdapter;
        const headers = getRequestHeaders(ctx);
        const runId = readParam(ctx, "id");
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
            throw new AppError("forbidden", "仅超级管理员 (super_admin) 可批准发布 Better Auth 升级");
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

          const run = await adapter.findOne<UpgradeRunRow>({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: runId }],
          });
          if (!run) {
            throw new AppError("not_found", "升级任务不存在");
          }

          // 双人审批隔离（Four-Eyes Principle）
          if (run.triggeredBy === authCtx.user.id) {
            throw new AppError(
              "forbidden",
              "生产发布启用双人审批隔离：批准人不可与触发本次升级的超级管理员相同",
            );
          }

          if (run.status !== "awaiting_approval") {
            throw new AppError(
              "conflict",
              `当前任务状态为 ${run.status}，仅 awaiting_approval 状态允许批准发布`,
            );
          }

          // Fail-Closed：校验 8 项全通过且无破坏性 DDL
          const checks = parseChecksJson(run.checksJson);
          const failedOrPending = UPGRADE_CHECK_DEFINITIONS.filter((def) => {
            const item = checks.find((c) => c.key === def.key);
            return item?.status !== "passed";
          });
          if (failedOrPending.length > 0 || Boolean(run.hasDestructiveDdl)) {
            throw new AppError(
              "conflict",
              `Fail-Closed 拦截：存在未通过校验项或破坏性 DDL (${failedOrPending
                .map((d) => d.key)
                .join(", ") || "destructive_ddl"})`,
            );
          }

          // 非空增量 SQL 必须显式确认已审阅 Schema Diff
          const hasSchemaDiff = Boolean(run.schemaDiffSql && run.schemaDiffSql.trim().length > 0);
          if (hasSchemaDiff && body.acknowledgedSchemaDiff !== true) {
            throw new AppError(
              "invalid_request",
              "本次升级包含增量迁移 Schema Diff，必须勾选「已审阅增量迁移 SQL 与 Schema Diff」后方可批准",
            );
          }

          const now = new Date();
          const newExpires = new Date(now.getTime() + UPGRADE_LOCK_TIMEOUT_MS);

          const dispatchRes = await dispatchGithubWorkflow(
            "upgrade-release.yml",
            {
              run_id: run.id,
              target_version: run.toVersion,
              pr_number: run.prNumber ? String(run.prNumber) : "",
              head_sha: run.headSha || "",
            },
            options,
          );

          if (!dispatchRes.dispatched) {
            const failMsg = dispatchRes.reason || "触发 upgrade-release.yml 发布流水线失败";
            await writeAuditLog(adapter, {
              actorId,
              actorRole,
              action: "upgrade.approve",
              targetType: "upgrade_run",
              targetId: run.id,
              result: "error",
              reason: failMsg,
              ipAddress: getClientIp(headers),
            });
            throw new AppError("internal_error", failMsg);
          }

          await adapter.update({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: run.id }],
            update: {
              status: "releasing",
              approvedBy: authCtx.user.id,
              approvedAt: now,
              acknowledgedSchemaDiff: hasSchemaDiff ? true : Boolean(body.acknowledgedSchemaDiff),
              workflowRunId: dispatchRes.workflowRunId || run.workflowRunId || null,
              updatedAt: now,
              expiresAt: newExpires,
            },
          });

          await writeAuditLog(adapter, {
            actorId,
            actorRole,
            action: "upgrade.approve",
            targetType: "upgrade_run",
            targetId: run.id,
            result: "success",
            reason: `批准发布 ${run.fromVersion} -> ${run.toVersion}`,
            snapshot: {
              fromVersion: run.fromVersion,
              toVersion: run.toVersion,
              triggeredBy: run.triggeredBy,
              approvedBy: authCtx.user.id,
              acknowledgedSchemaDiff: hasSchemaDiff ? true : Boolean(body.acknowledgedSchemaDiff),
              prNumber: run.prNumber ?? null,
            },
            ipAddress: getClientIp(headers),
          });

          const refreshed = await adapter.findOne<UpgradeRunRow>({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: run.id }],
          });
          return upgradeJsonResponse({
            run: serializeUpgradeRun(
              refreshed ?? {
                ...run,
                status: "releasing",
                approvedBy: authCtx.user.id,
                approvedAt: now.toISOString(),
              },
            ),
          });
        } catch (err) {
          if (actorId) {
            await writeAuditLog(adapter, {
              actorId,
              actorRole,
              action: "upgrade.approve",
              targetType: "upgrade_run",
              targetId: runId,
              result: isAppError(err) ? "denied" : "error",
              reason: isAppError(err) ? err.message : "upgrade_approve_failed",
              ipAddress: getClientIp(headers),
            }).catch(() => {});
          }
          return upgradeErrorResponse(err);
        }
      },
    ),

    /**
     * 5. POST /platform/upgrades/:id/cancel
     */
    platformUpgradesCancel: createAuthEndpoint(
      "/platform/upgrades/:id/cancel",
      { method: "POST" },
      async (ctx) => {
        const adapter = ctx.context.adapter as GenericAdapter;
        const headers = getRequestHeaders(ctx);
        const runId = readParam(ctx, "id");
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
            throw new AppError("forbidden", "仅超级管理员 (super_admin) 可取消升级任务");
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

          const run = await adapter.findOne<UpgradeRunRow>({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: runId }],
          });
          if (!run) {
            throw new AppError("not_found", "升级任务不存在");
          }
          if (TERMINAL_RUN_STATUSES.has(run.status) || run.status === "releasing") {
            throw new AppError("conflict", `状态为 ${run.status} 的任务不可取消`);
          }

          const reason =
            typeof body.reason === "string" && body.reason.trim()
              ? body.reason.trim().slice(0, 300)
              : "由超级管理员手动取消";

          if (run.prNumber) {
            await closeGithubPullRequest(run.prNumber, options);
          }

          const now = new Date();
          await adapter.update({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: run.id }],
            update: {
              status: "cancelled",
              errorMessage: reason,
              updatedAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId,
            actorRole,
            action: "upgrade.cancel",
            targetType: "upgrade_run",
            targetId: run.id,
            result: "success",
            reason,
            snapshot: { toVersion: run.toVersion, prNumber: run.prNumber ?? null },
            ipAddress: getClientIp(headers),
          });

          const refreshed = await adapter.findOne<UpgradeRunRow>({
            model: "cidUpgradeRun",
            where: [{ field: "id", value: run.id }],
          });
          return upgradeJsonResponse({
            run: serializeUpgradeRun(refreshed ?? { ...run, status: "cancelled", errorMessage: reason }),
          });
        } catch (err) {
          if (actorId) {
            await writeAuditLog(adapter, {
              actorId,
              actorRole,
              action: "upgrade.cancel",
              targetType: "upgrade_run",
              targetId: runId,
              result: isAppError(err) ? "denied" : "error",
              reason: isAppError(err) ? err.message : "upgrade_cancel_failed",
              ipAddress: getClientIp(headers),
            }).catch(() => {});
          }
          return upgradeErrorResponse(err);
        }
      },
    ),
  };
}

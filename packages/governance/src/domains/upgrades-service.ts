/**
 * 升级控制面领域服务：npm 候选版本巡检、冷却期校验、Renovate PR 检查与 GitHub Actions 闭环校验。
 */
import {
toEpochMs,
toIsoString,
type GenericAdapter,
type GovernancePluginOptions
} from "../security.ts";
import {
ACTIVE_LOCK_STATUSES,
compareSemver,
DEFAULT_COOLDOWN_DAYS,
DEFAULT_UPGRADE_PACKAGES,
MAX_COOLDOWN_DAYS,
MIN_COOLDOWN_DAYS,
parseStrictSemver,
safeUpgradeFetch,
sanitizeExternalUpgradeUrl,UPGRADE_CHECK_DEFINITIONS,
UPGRADE_LOCK_TIMEOUT_MS,
type ParsedSemver,
type UpgradeCandidateInfo,
type UpgradeCheckItem,
type UpgradeCheckStatus,
type UpgradeRunRow
} from "./upgrades-security.ts";

// ---------------------------------------------------------------------------

export function resolveCooldownDays(options: GovernancePluginOptions): number {
  const raw = options.upgradeCooldownDays ?? DEFAULT_COOLDOWN_DAYS;
  if (!Number.isFinite(raw)) return DEFAULT_COOLDOWN_DAYS;
  return Math.min(MAX_COOLDOWN_DAYS, Math.max(MIN_COOLDOWN_DAYS, Math.floor(raw)));
}

export function resolvePackages(options: GovernancePluginOptions): string[] {
  if (options.upgradePackages && options.upgradePackages.length > 0) {
    return [...options.upgradePackages];
  }
  return [...DEFAULT_UPGRADE_PACKAGES];
}

export function resolveCurrentVersion(options: GovernancePluginOptions): string {
  return options.upgradeCurrentVersion?.trim() || "1.7.29";
}

export function resolveNpmBaseUrl(options: GovernancePluginOptions): string {
  return (options.upgradeNpmRegistryUrl || "https://registry.npmjs.org").replace(/\/$/, "");
}

export function resolveGithubApiBaseUrl(options: GovernancePluginOptions): string {
  return (options.upgradeGithubApiUrl || "https://api.github.com").replace(/\/$/, "");
}

interface NpmPackageManifest {
  "dist-tags"?: Record<string, string>;
  versions?: Record<
    string,
    {
      version?: string;
      deprecated?: string;
      dist?: {
        attestations?: {
          provenance?: unknown;
        };
      };
    }
  >;
  time?: Record<string, string>;
}

function encodeNpmPackageName(pkg: string): string {
  if (pkg.startsWith("@")) {
    return `@${encodeURIComponent(pkg.slice(1))}`;
  }
  return encodeURIComponent(pkg);
}

async function fetchNpmPackageManifest(
  pkg: string,
  options: GovernancePluginOptions,
): Promise<NpmPackageManifest | null> {
  const url = `${resolveNpmBaseUrl(options)}/${encodeNpmPackageName(pkg)}`;
  const res = await safeUpgradeFetch(
    url,
    { method: "GET", headers: { Accept: "application/json" } },
    options,
  );
  if (!res.ok) return null;
  return (await res.json().catch(() => null)) as NpmPackageManifest | null;
}

export async function findOpenRenovatePr(
  targetVersion: string,
  options: GovernancePluginOptions,
): Promise<UpgradeCandidateInfo["renovatePr"]> {
  const repo = options.upgradeGithubRepo?.trim();
  if (!repo) return null;

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "idp-upgrade-control",
  };
  if (options.upgradeGithubToken?.trim()) {
    headers.Authorization = `Bearer ${options.upgradeGithubToken.trim()}`;
  }

  try {
    const url = `${resolveGithubApiBaseUrl(options)}/repos/${repo}/pulls?state=open&per_page=30`;
    const res = await safeUpgradeFetch(url, { method: "GET", headers }, options);
    if (!res.ok) return null;
    const pulls = (await res.json().catch(() => [])) as Array<{
      number?: number;
      html_url?: string;
      title?: string;
      head?: { ref?: string; sha?: string };
      user?: { login?: string };
    }>;
    if (!Array.isArray(pulls)) return null;

    for (const pr of pulls) {
      if (typeof pr.number !== "number" || !pr.html_url || !pr.head?.ref) continue;
      const titleLower = (pr.title || "").toLowerCase();
      const refLower = pr.head.ref.toLowerCase();
      const isBetterAuthPr =
        refLower.includes("better-auth") ||
        titleLower.includes("better-auth") ||
        (pr.user?.login || "").toLowerCase().includes("renovate");
      const matchesTarget =
        pr.head.ref.includes(targetVersion) || (pr.title || "").includes(targetVersion);
      if (isBetterAuthPr && matchesTarget) {
        return {
          prNumber: pr.number,
          prUrl: pr.html_url,
          branchName: pr.head.ref,
          headSha: pr.head.sha ?? null,
          title: pr.title || `PR #${pr.number}`,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

export async function inspectUpgradeCandidate(
  requestedTarget: string | null,
  options: GovernancePluginOptions,
): Promise<UpgradeCandidateInfo> {
  const currentVersion = resolveCurrentVersion(options);
  const currentParsed = parseStrictSemver(currentVersion);
  const cooldownDays = resolveCooldownDays(options);
  const packages = resolvePackages(options);

  const blockers: string[] = [];
  const missingOrMismatchedPackages: Array<{ pkg: string; reason: string }> = [];

  let coreManifest: NpmPackageManifest | null = null;
  let registryReachable = true;
  try {
    coreManifest = await fetchNpmPackageManifest("better-auth", options);
    if (!coreManifest) registryReachable = false;
  } catch {
    registryReachable = false;
  }

  if (!registryReachable || !coreManifest) {
    blockers.push("无法连接到 npm registry 或读取 better-auth 元数据");
    return {
      available: false,
      registryReachable: false,
      currentVersion,
      targetVersion: requestedTarget,
      sameMajor: false,
      strictlyNewer: false,
      packagesAligned: false,
      missingOrMismatchedPackages: [],
      deprecated: false,
      deprecatedReason: null,
      hasProvenance: false,
      publishedAt: null,
      cooldownDays,
      cooldownEndsAt: null,
      inCooldown: false,
      cooldownRemainingHours: 0,
      canTriggerWithoutBypass: false,
      canTriggerWithBypass: false,
      blockers,
      renovatePr: null,
    };
  }

  // 决定待评估的目标版本
  let targetVersion = requestedTarget?.trim() || "";
  if (!targetVersion) {
    const latestTag = coreManifest["dist-tags"]?.latest?.trim() || "";
    const latestParsed = parseStrictSemver(latestTag);
    if (
      latestParsed &&
      currentParsed &&
      latestParsed.major === currentParsed.major &&
      compareSemver(latestParsed, currentParsed) > 0
    ) {
      targetVersion = latestParsed.raw;
    } else if (currentParsed && coreManifest.versions) {
      // 若 latest 已跨大版本（如 2.x），在同大版本里找最大稳定版
      let bestSameMajor: ParsedSemver | null = null;
      for (const verKey of Object.keys(coreManifest.versions)) {
        const parsed = parseStrictSemver(verKey);
        if (
          parsed &&
          parsed.major === currentParsed.major &&
          compareSemver(parsed, currentParsed) > 0 &&
          (!bestSameMajor || compareSemver(parsed, bestSameMajor) > 0)
        ) {
          bestSameMajor = parsed;
        }
      }
      targetVersion = bestSameMajor?.raw || latestTag || currentVersion;
    }
  }

  const targetParsed = parseStrictSemver(targetVersion);
  const sameMajor = Boolean(currentParsed && targetParsed && currentParsed.major === targetParsed.major);
  const strictlyNewer = Boolean(
    currentParsed && targetParsed && compareSemver(targetParsed, currentParsed) > 0,
  );

  if (!targetParsed) {
    blockers.push(`目标版本号 "${targetVersion}" 不是严格的三段 SemVer (x.y.z)`);
  } else {
    if (!sameMajor) {
      blockers.push(`仅允许同大版本 minor/patch 一键升级，禁止跨大版本 (${currentVersion} -> ${targetVersion})`);
    }
    if (!strictlyNewer) {
      blockers.push(`目标版本 (${targetVersion}) 必须严格高于当前锁定版本 (${currentVersion})`);
    }
  }

  const coreVersionMeta = targetParsed ? coreManifest.versions?.[targetParsed.raw] : undefined;
  let deprecated = Boolean(coreVersionMeta?.deprecated);
  let deprecatedReason: string | null = coreVersionMeta?.deprecated || null;
  let hasProvenance = Boolean(coreVersionMeta?.dist?.attestations?.provenance);

  // 并行核对所有已接入官方子包的版本齐平、provenance 与 deprecated 状态
  if (targetParsed) {
    const subResults = await Promise.all(
      packages.map(async (pkg) => {
        if (pkg === "better-auth") {
          return { pkg, manifest: coreManifest };
        }
        try {
          return { pkg, manifest: await fetchNpmPackageManifest(pkg, options) };
        } catch {
          return { pkg, manifest: null };
        }
      }),
    );

    for (const { pkg, manifest } of subResults) {
      if (!manifest) {
        missingOrMismatchedPackages.push({ pkg, reason: "无法拉取包元数据" });
        continue;
      }
      const meta = manifest.versions?.[targetParsed.raw];
      if (!meta) {
        missingOrMismatchedPackages.push({ pkg, reason: `未发布 ${targetParsed.raw} 版本` });
        continue;
      }
      if (meta.deprecated) {
        deprecated = true;
        if (!deprecatedReason) deprecatedReason = `${pkg}: ${meta.deprecated}`;
        missingOrMismatchedPackages.push({ pkg, reason: `已废弃: ${meta.deprecated}` });
      }
      if (!meta.dist?.attestations?.provenance) {
        hasProvenance = false;
        missingOrMismatchedPackages.push({ pkg, reason: "缺少 npm provenance 签名证明" });
      }
    }
  }

  const packagesAligned = Boolean(targetParsed && missingOrMismatchedPackages.length === 0);
  if (targetParsed && !packagesAligned) {
    blockers.push(
      `以下官方包未对齐或未通过供应链检查: ${missingOrMismatchedPackages
        .map((m) => `${m.pkg}(${m.reason})`)
        .join(", ")}`,
    );
  }
  if (deprecated) {
    blockers.push(`目标版本已标记为 deprecated${deprecatedReason ? `: ${deprecatedReason}` : ""}`);
  }
  if (targetParsed && coreVersionMeta && !hasProvenance) {
    blockers.push("目标版本或其官方子包缺少 npm provenance 供应链签名");
  }

  const rawPublishedAt = targetParsed ? coreManifest.time?.[targetParsed.raw] || null : null;
  const publishedMs = rawPublishedAt ? Date.parse(rawPublishedAt) : Number.NaN;
  const publishedAt = Number.isFinite(publishedMs) ? new Date(publishedMs).toISOString() : null;

  let cooldownEndsAt: string | null = null;
  let inCooldown = false;
  let cooldownRemainingHours = 0;

  if (Number.isFinite(publishedMs)) {
    const endsMs = publishedMs + cooldownDays * 24 * 60 * 60 * 1000;
    cooldownEndsAt = new Date(endsMs).toISOString();
    const remainingMs = endsMs - Date.now();
    if (remainingMs > 0) {
      inCooldown = true;
      cooldownRemainingHours = Math.ceil(remainingMs / (60 * 60 * 1000));
    }
  } else if (targetParsed && coreVersionMeta) {
    // 无发布时间时按保守策略视为冷却中，需安全豁免
    inCooldown = true;
    cooldownRemainingHours = cooldownDays * 24;
  }

  const structuralValid = Boolean(
    targetParsed &&
      sameMajor &&
      strictlyNewer &&
      packagesAligned &&
      !deprecated &&
      hasProvenance,
  );
  const canTriggerWithBypass = structuralValid;
  const canTriggerWithoutBypass = structuralValid && !inCooldown;

  if (inCooldown && structuralValid) {
    blockers.push(
      `新版本处于 ${cooldownDays} 天观察期冷却中（约剩余 ${cooldownRemainingHours} 小时）；若为上游安全公告修复，可由超级管理员显式勾选豁免`,
    );
  }

  const renovatePr =
    targetParsed && sameMajor && strictlyNewer
      ? await findOpenRenovatePr(targetParsed.raw, options)
      : null;

  return {
    available: Boolean(targetParsed && sameMajor && strictlyNewer),
    registryReachable: true,
    currentVersion,
    targetVersion: targetParsed ? targetParsed.raw : targetVersion || null,
    sameMajor,
    strictlyNewer,
    packagesAligned,
    missingOrMismatchedPackages,
    deprecated,
    deprecatedReason,
    hasProvenance,
    publishedAt,
    cooldownDays,
    cooldownEndsAt,
    inCooldown,
    cooldownRemainingHours,
    canTriggerWithoutBypass,
    canTriggerWithBypass,
    blockers,
    renovatePr,
  };
}

// ---------------------------------------------------------------------------
// Checks 序列化与超时自解锁
// ---------------------------------------------------------------------------

export function createDefaultChecks(): UpgradeCheckItem[] {
  return UPGRADE_CHECK_DEFINITIONS.map((def) => ({
    key: def.key,
    label: def.label,
    status: "pending",
  }));
}

export function parseChecksJson(raw: string | null | undefined): UpgradeCheckItem[] {
  if (!raw || !raw.trim()) return createDefaultChecks();
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return createDefaultChecks();
    const byKey = new Map<string, UpgradeCheckItem>();
    for (const item of parsed) {
      if (item && typeof item === "object" && typeof (item as { key?: unknown }).key === "string") {
        const obj = item as Record<string, unknown>;
        const status = obj.status;
        const validStatus: UpgradeCheckStatus =
          status === "pending" ||
          status === "running" ||
          status === "passed" ||
          status === "failed" ||
          status === "skipped"
            ? status
            : "pending";
        const safeUrl = sanitizeExternalUpgradeUrl(obj.url, true);
        byKey.set(String(obj.key), {
          key: String(obj.key),
          label: typeof obj.label === "string" && obj.label ? obj.label : String(obj.key),
          status: validStatus,
          ...(typeof obj.summary === "string" ? { summary: obj.summary } : {}),
          ...(safeUrl ? { url: safeUrl } : {}),
          ...(typeof obj.durationMs === "number" ? { durationMs: obj.durationMs } : {}),
        });
      }
    }
    return UPGRADE_CHECK_DEFINITIONS.map((def) => {
      const found = byKey.get(def.key);
      return (
        found ?? {
          key: def.key,
          label: def.label,
          status: "pending",
        }
      );
    });
  } catch {
    return createDefaultChecks();
  }
}

export function parseJtiList(raw: string | null | undefined): string[] {
  if (!raw || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === "string" && v.length > 0);
    }
  } catch {
    // 兼容单字符串存储
  }
  return [raw.trim()];
}

export function serializeUpgradeRun(row: UpgradeRunRow) {
  const checks = parseChecksJson(row.checksJson);
  const allChecksPassed =
    UPGRADE_CHECK_DEFINITIONS.every((def) => {
      const item = checks.find((c) => c.key === def.key);
      return item?.status === "passed";
    }) && !Boolean(row.hasDestructiveDdl);

  return {
    id: row.id,
    fromVersion: row.fromVersion,
    toVersion: row.toVersion,
    status: row.status,
    branchName: row.branchName,
    prNumber: row.prNumber ?? null,
    prUrl: row.prUrl ?? null,
    reusedRenovatePr: Boolean(row.reusedRenovatePr),
    workflowRunId: row.workflowRunId ?? null,
    headSha: row.headSha ?? null,
    triggeredBy: row.triggeredBy,
    triggeredReason: row.triggeredReason,
    bypassCooldown: Boolean(row.bypassCooldown),
    approvedBy: row.approvedBy ?? null,
    approvedAt: row.approvedAt ? toIsoString(row.approvedAt) : null,
    acknowledgedSchemaDiff: Boolean(row.acknowledgedSchemaDiff),
    checks,
    allChecksPassed,
    schemaDiffSql: row.schemaDiffSql ?? "",
    hasSchemaDiff: Boolean(row.schemaDiffSql && row.schemaDiffSql.trim().length > 0),
    hasDestructiveDdl: Boolean(row.hasDestructiveDdl),
    errorMessage: row.errorMessage ?? null,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
    expiresAt: toIsoString(row.expiresAt),
  };
}

/**
 * 自动将超过 2 小时仍停留在 queued / running / releasing 状态的升级任务置为 timed_out，释放并发锁。
 */
export async function expireTimedOutRuns(adapter: GenericAdapter): Promise<UpgradeRunRow[]> {
  const rows = await adapter.findMany<UpgradeRunRow>({
    model: "cidUpgradeRun",
    limit: 50,
    sortBy: { field: "createdAt", direction: "desc" },
  });

  const now = Date.now();
  const updatedRows: UpgradeRunRow[] = [];

  for (const row of rows) {
    if (ACTIVE_LOCK_STATUSES.has(row.status)) {
      const expiresAtMs = toEpochMs(row.expiresAt) || toEpochMs(row.createdAt) + UPGRADE_LOCK_TIMEOUT_MS;
      if (expiresAtMs <= now) {
        const nowDate = new Date(now);
        const msg = "升级任务超过 2 小时未收到完成回执，系统已自动超时并释放 D1 并发锁";
        await adapter.update({
          model: "cidUpgradeRun",
          where: [{ field: "id", value: row.id }],
          update: {
            status: "timed_out",
            errorMessage: msg,
            updatedAt: nowDate,
          },
        });
        updatedRows.push({
          ...row,
          status: "timed_out",
          errorMessage: msg,
          updatedAt: nowDate.toISOString(),
        });
        continue;
      }
    }
    updatedRows.push(row);
  }

  return updatedRows;
}

// ---------------------------------------------------------------------------
// GitHub Actions 调度与主动拉取核验辅助
// ---------------------------------------------------------------------------

export async function dispatchGithubWorkflow(
  workflowFile: "upgrade-verify.yml" | "upgrade-release.yml",
  inputs: Record<string, string>,
  options: GovernancePluginOptions,
): Promise<{ dispatched: boolean; workflowRunId?: string | null; reason?: string }> {
  const repo = options.upgradeGithubRepo?.trim();
  const token = options.upgradeGithubToken?.trim();
  if (!repo || !token) {
    return {
      dispatched: false,
      reason: "未配置 UPGRADE_GITHUB_REPO 或最小权限 UPGRADE_GITHUB_TOKEN",
    };
  }

  const url = `${resolveGithubApiBaseUrl(options)}/repos/${repo}/actions/workflows/${workflowFile}/dispatches`;
  const res = await safeUpgradeFetch(
    url,
    {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "idp-upgrade-control",
      },
      body: JSON.stringify({ ref: "main", inputs }),
    },
    options,
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return {
      dispatched: false,
      reason: `GitHub Actions workflow_dispatch 返回 ${res.status}: ${errText.slice(0, 160)}`,
    };
  }

  // 部分 Mock API 会在 201/202 JSON 返回 run_id，官方 204 返回空体
  let workflowRunId: string | null = null;
  if (res.status !== 204) {
    const body = (await res.json().catch(() => null)) as { workflow_run_id?: string | number } | null;
    if (body?.workflow_run_id !== undefined) {
      workflowRunId = String(body.workflow_run_id);
    }
  }
  return { dispatched: true, workflowRunId };
}

export async function closeGithubPullRequest(
  prNumber: number,
  options: GovernancePluginOptions,
): Promise<void> {
  const repo = options.upgradeGithubRepo?.trim();
  const token = options.upgradeGithubToken?.trim();
  if (!repo || !token || !prNumber) return;

  const url = `${resolveGithubApiBaseUrl(options)}/repos/${repo}/pulls/${prNumber}`;
  await safeUpgradeFetch(
    url,
    {
      method: "PATCH",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "User-Agent": "idp-upgrade-control",
      },
      body: JSON.stringify({ state: "closed" }),
    },
    options,
  ).catch(() => null);
}

interface GithubActiveVerificationResult {
  verified: boolean;
  headSha?: string;
  triggerSha?: string;
  prUrl?: string;
  prState?: string;
  prMerged?: boolean;
  remoteFailures: Map<string, string>;
  reason?: string;
}

/**
 * Worker 主动向 GitHub API 拉取 Actions Run、PR（校验双 SHA 与合并状态）及 Check Runs 核验。
 */
export async function activelyVerifyWithGithubApi(
  params: {
    workflowRunId?: string | null;
    triggerSha?: string | null;
    prHeadSha?: string | null;
    expectedHeadSha?: string | null;
    headSha?: string | null;
    prNumber?: number | null;
  },
  options: GovernancePluginOptions,
): Promise<GithubActiveVerificationResult> {
  const repo = options.upgradeGithubRepo?.trim();
  const token = options.upgradeGithubToken?.trim();
  const remoteFailures = new Map<string, string>();

  const cleanTriggerSha = (params.triggerSha ?? params.headSha)?.trim() || undefined;
  const cleanPrHeadSha = params.prHeadSha?.trim() || undefined;
  const cleanExpectedHeadSha = params.expectedHeadSha?.trim() || undefined;

  if (!repo || !token) {
    return {
      verified: true,
      headSha: cleanPrHeadSha || cleanExpectedHeadSha || cleanTriggerSha,
      triggerSha: cleanTriggerSha,
      remoteFailures,
    };
  }

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "idp-upgrade-control",
  };
  const apiBase = resolveGithubApiBaseUrl(options);

  let verifiedTriggerSha = cleanTriggerSha;
  let verifiedPrHeadSha: string | undefined;
  let prUrl: string | undefined;
  let prState: string | undefined;
  let prMerged = false;

  if (params.workflowRunId) {
    const runRes = await safeUpgradeFetch(
      `${apiBase}/repos/${repo}/actions/runs/${encodeURIComponent(params.workflowRunId)}`,
      { method: "GET", headers },
      options,
    );
    if (!runRes.ok) {
      return {
        verified: false,
        remoteFailures,
        reason: `GitHub Actions run 查询失败 (${runRes.status})`,
      };
    }
    const runData = (await runRes.json().catch(() => null)) as {
      head_sha?: string;
      status?: string;
      conclusion?: string | null;
    } | null;
    if (runData?.head_sha) {
      // 核验 OIDC 声明的 triggerSha 与远端 Actions Run 的 head_sha 一致
      if (verifiedTriggerSha && runData.head_sha !== verifiedTriggerSha) {
        return {
          verified: false,
          remoteFailures,
          reason: `OIDC trigger sha (${verifiedTriggerSha}) 与 GitHub API run.head_sha (${runData.head_sha}) 不一致`,
        };
      }
      verifiedTriggerSha = runData.head_sha;
    }
  }

  if (params.prNumber) {
    const prRes = await safeUpgradeFetch(
      `${apiBase}/repos/${repo}/pulls/${params.prNumber}`,
      { method: "GET", headers },
      options,
    );
    if (!prRes.ok) {
      if (cleanPrHeadSha || cleanExpectedHeadSha) {
        return {
          verified: false,
          remoteFailures,
          reason: `GitHub PR #${params.prNumber} 查询失败 (${prRes.status})`,
        };
      }
    } else {
      const prData = (await prRes.json().catch(() => null)) as {
        state?: string;
        merged?: boolean;
        merged_at?: string | null;
        html_url?: string;
        head?: { sha?: string };
      } | null;
      prUrl = prData?.html_url;
      prState = prData?.state;
      prMerged = Boolean(prData?.merged || prData?.merged_at);
      const remotePrHeadSha = prData?.head?.sha?.trim() || undefined;

      // 核验 verify 阶段上报的 prHeadSha 与 GitHub PR 实际最新提交一致
      if (cleanPrHeadSha && remotePrHeadSha !== cleanPrHeadSha) {
        return {
          verified: false,
          remoteFailures,
          reason: `PR #${params.prNumber} head SHA (${remotePrHeadSha || "missing"}) 与上报 prHeadSha (${cleanPrHeadSha}) 不一致`,
        };
      }
      // 核验 releasing 阶段 PR 最新提交与管理员双人审批锁定的 headSha 一致
      if (cleanExpectedHeadSha && remotePrHeadSha && remotePrHeadSha !== cleanExpectedHeadSha) {
        return {
          verified: false,
          remoteFailures,
          reason: `PR #${params.prNumber} head SHA (${remotePrHeadSha}) 与审批锁定 headSha (${cleanExpectedHeadSha}) 不一致`,
        };
      }
      verifiedPrHeadSha = remotePrHeadSha;
    }
  }

  const checkTargetSha =
    verifiedPrHeadSha || cleanPrHeadSha || cleanExpectedHeadSha || verifiedTriggerSha;

  if (checkTargetSha) {
    const checksRes = await safeUpgradeFetch(
      `${apiBase}/repos/${repo}/commits/${encodeURIComponent(checkTargetSha)}/check-runs`,
      { method: "GET", headers },
      options,
    );
    if (checksRes.ok) {
      const checksData = (await checksRes.json().catch(() => null)) as {
        check_runs?: Array<{ name?: string; status?: string; conclusion?: string | null }>;
      } | null;
      const list = Array.isArray(checksData?.check_runs) ? checksData.check_runs : [];
      for (const cr of list) {
        const nameLower = (cr.name || "").toLowerCase();
        if (
          cr.status === "completed" &&
          cr.conclusion &&
          cr.conclusion !== "success" &&
          cr.conclusion !== "neutral" &&
          cr.conclusion !== "skipped"
        ) {
          for (const def of UPGRADE_CHECK_DEFINITIONS) {
            if (nameLower.includes(def.key) || nameLower.includes(def.key.replace("_", "-"))) {
              remoteFailures.set(def.key, `GitHub Check Run (${cr.name}) 结论为 ${cr.conclusion}`);
            }
          }
        }
      }
    }
  }

  return {
    verified: true,
    headSha: verifiedPrHeadSha || cleanPrHeadSha || cleanExpectedHeadSha || verifiedTriggerSha,
    triggerSha: verifiedTriggerSha,
    prUrl,
    prState,
    prMerged,
    remoteFailures,
  };
}


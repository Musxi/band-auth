/**
 * P6 管理后台一键升级与自动校验控制面（PLAN v1.6 §五，TC-P6-15 ~ TC-P6-28）：
 *
 * 纵深防御架构：
 * 1. GET  /platform/upgrades/status        — 读取当前锁定版本、npm 候选版本与供应链护栏（provenance/deprecated/3-7天观察期/子包齐平）、开放 Renovate PR 及 D1 任务流水；
 * 2. POST /platform/upgrades/trigger       — 仅 super_admin + 2FA step-up + 同源校验 + SemVer/同大版本递增 + D1 并发锁（2 小时自动超时自解锁）触发 upgrade-verify.yml；
 * 3. POST /platform/upgrades/:id/sync      — Actions OIDC JWT RS256/ES256 验签 + jti 防重放 + Worker 主动拉取 Check Runs/PR 核验 + 破坏性 DDL 二次拦截；
 * 4. POST /platform/upgrades/:id/approve   — Fail-Closed（8 项全通过 + 无破坏性 DDL）+ 存在 Schema Diff 时强制 acknowledgedSchemaDiff + 双人审批隔离（approvedBy !== triggeredBy）仅触发 upgrade-release.yml；
 * 5. POST /platform/upgrades/:id/cancel    — super_admin + 2FA step-up 取消未释放任务并关闭远端关联 PR。
 */
import { createAuthEndpoint, NO_STORE_HEADERS } from "@better-auth/core/api";
import { AppError, isAppError, type AppErrorCode } from "@idp/contracts";
import { isSafePublicUrl } from "../../../lib/url-guard.mjs";
import { writeAuditLog } from "./audit.ts";
import {
  assertAdminWriteSecurity,
  getClientIp,
  resolveActorAccess,
  resolveAuthenticatedSession,
  toEpochMs,
  toIsoString,
  validateWriteOrigin,
  type AuthenticatedContext,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "./security.ts";

async function requireAuthSession(ctx: AnyCtx): Promise<AuthenticatedContext> {
  const session = await resolveAuthenticatedSession(ctx);
  if (!session) {
    throw new AppError("unauthorized", "请先登录管理员账号");
  }
  return session;
}

// ---------------------------------------------------------------------------
// 常量与错误状态映射
// ---------------------------------------------------------------------------

export const UPGRADE_LOCK_TIMEOUT_MS = 2 * 60 * 60 * 1000; // 2 小时并发锁超时自解锁
const DEFAULT_COOLDOWN_DAYS = 5;
const MIN_COOLDOWN_DAYS = 3;
const MAX_COOLDOWN_DAYS = 7;
const STRICT_SEMVER_RE = /^\d+\.\d+\.\d+$/;
const UPGRADE_FETCH_TIMEOUT_MS = 10_000;

export const DEFAULT_UPGRADE_PACKAGES = [
  "better-auth",
  "@better-auth/core",
  "@better-auth/api-key",
  "@better-auth/electron",
  "@better-auth/oauth-provider",
  "@better-auth/passkey",
  "@better-auth/scim",
  "@better-auth/sso",
  "@better-auth/stripe",
] as const;

export const UPGRADE_CHECK_DEFINITIONS = [
  { key: "guardrails", label: "零 fork 与 @better-auth/* 版本齐平门禁" },
  { key: "typecheck", label: "全 workspace 类型检查 (typecheck)" },
  { key: "migration", label: "增量迁移生成与非破坏性 DDL 门禁" },
  { key: "bundle", label: "前端构建与 Worker 打包体量门禁" },
  { key: "vitest", label: "workerd + D1 集成回归测试 (vitest)" },
  { key: "coupling_regression", label: "5 大上游核心耦合点专项回归" },
  { key: "oidc_conformance", label: "OIDC Conformance 合规校验套件" },
  { key: "e2e", label: "Playwright 真实浏览器端到端验收" },
] as const;

export type UpgradeCheckKey = (typeof UPGRADE_CHECK_DEFINITIONS)[number]["key"];
export type UpgradeCheckStatus = "pending" | "running" | "passed" | "failed" | "skipped";

export interface UpgradeCheckItem {
  key: UpgradeCheckKey | string;
  label: string;
  status: UpgradeCheckStatus;
  summary?: string;
  url?: string;
  durationMs?: number;
}

export type UpgradeRunStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "failed"
  | "releasing"
  | "released"
  | "cancelled"
  | "timed_out";

const ACTIVE_LOCK_STATUSES = new Set<string>(["queued", "running", "releasing"]);
const TERMINAL_RUN_STATUSES = new Set<string>(["released", "cancelled", "timed_out"]);

const UPGRADE_ERROR_STATUS: Record<AppErrorCode, number> = {
  invalid_request: 400,
  invalid_redirect_uri: 400,
  preview_config_mismatch: 400,
  preview_not_verified: 400,
  sub_scope_not_allowed: 400,
  reserved_email_domain: 400,
  captcha_failed: 400,
  password_compromised: 400,
  unauthorized: 401,
  forbidden: 403,
  invalid_origin: 403,
  client_management_forbidden: 403,
  tenant_mismatch: 403,
  site_mismatch: 403,
  email_domain_not_allowed: 403,
  identity_tombstoned: 403,
  tenant_blocked: 403,
  login_method_disabled: 403,
  wechat_unionid_missing: 403,
  anonymous_platform_only: 403,
  two_factor_required: 403,
  step_up_required: 403,
  not_found: 404,
  conflict: 409,
  account_deleting: 409,
  account_claim_required: 409,
  email_conflict_requires_confirmation: 409,
  last_login_method_cannot_unlink: 409,
  sms_cooldown: 429,
  sms_daily_limit: 429,
  rate_limited: 429,
  internal_error: 500,
};

// ---------------------------------------------------------------------------
// 内部数据模型与响应工具
// ---------------------------------------------------------------------------

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCtx = any;

interface UpgradeRunRow {
  id: string;
  fromVersion: string;
  toVersion: string;
  status: string;
  branchName: string;
  prNumber?: number | null;
  prUrl?: string | null;
  reusedRenovatePr?: boolean | number | null;
  workflowRunId?: string | null;
  headSha?: string | null;
  triggeredBy: string;
  triggeredReason: string;
  bypassCooldown?: boolean | number | null;
  approvedBy?: string | null;
  approvedAt?: Date | string | null;
  acknowledgedSchemaDiff?: boolean | number | null;
  checksJson: string;
  schemaDiffSql?: string | null;
  hasDestructiveDdl?: boolean | number | null;
  oidcJtiUsed?: string | null;
  errorMessage?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  expiresAt: Date | string;
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  raw: string;
}

export interface UpgradeCandidateInfo {
  available: boolean;
  registryReachable: boolean;
  currentVersion: string;
  targetVersion: string | null;
  sameMajor: boolean;
  strictlyNewer: boolean;
  packagesAligned: boolean;
  missingOrMismatchedPackages: Array<{ pkg: string; reason: string }>;
  deprecated: boolean;
  deprecatedReason: string | null;
  hasProvenance: boolean;
  publishedAt: string | null;
  cooldownDays: number;
  cooldownEndsAt: string | null;
  inCooldown: boolean;
  cooldownRemainingHours: number;
  canTriggerWithoutBypass: boolean;
  canTriggerWithBypass: boolean;
  blockers: string[];
  renovatePr: {
    prNumber: number;
    prUrl: string;
    branchName: string;
    headSha: string | null;
    title: string;
  } | null;
}

function upgradeJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

function upgradeErrorResponse(err: unknown): Response {
  if (isAppError(err)) {
    return upgradeJsonResponse(err.toBody(), UPGRADE_ERROR_STATUS[err.code] ?? 500);
  }
  return upgradeJsonResponse(
    new AppError("internal_error", "升级控制面处理失败").toBody(),
    500,
  );
}

function getRequestHeaders(ctx: AnyCtx): Headers {
  if (ctx.headers instanceof Headers) return ctx.headers;
  if (ctx.request instanceof Request) return ctx.request.headers;
  return new Headers();
}

async function readJsonBody(ctx: AnyCtx): Promise<Record<string, unknown>> {
  if (ctx.body && typeof ctx.body === "object" && !Array.isArray(ctx.body)) {
    return ctx.body as Record<string, unknown>;
  }
  const req = ctx.request as Request | undefined;
  if (!req) return {};
  try {
    const parsed: unknown = await req.clone().json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function readQueryParam(ctx: AnyCtx, key: string): string | null {
  if (ctx.query && typeof ctx.query === "object" && key in ctx.query) {
    const val = (ctx.query as Record<string, unknown>)[key];
    if (typeof val === "string") return val;
  }
  const req = ctx.request as Request | undefined;
  if (req) {
    try {
      return new URL(req.url).searchParams.get(key);
    } catch {
      return null;
    }
  }
  return null;
}

function readParam(ctx: AnyCtx, key: string): string {
  const val = ctx.params?.[key];
  if (typeof val !== "string" || !val.trim()) {
    throw new AppError("invalid_request", `缺少路径参数 ${key}`);
  }
  return decodeURIComponent(val.trim());
}

// ---------------------------------------------------------------------------
// SemVer 校验与比较工具
// ---------------------------------------------------------------------------

export function parseStrictSemver(version: string): ParsedSemver | null {
  const trimmed = version.trim();
  if (!STRICT_SEMVER_RE.test(trimmed)) return null;
  const parts = trimmed.split(".").map((n) => Number.parseInt(n, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    return null;
  }
  return {
    major: parts[0]!,
    minor: parts[1]!,
    patch: parts[2]!,
    raw: trimmed,
  };
}

export function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;
  return 0;
}

// ---------------------------------------------------------------------------
// 破坏性 DDL 语义扫描（纯 Web 兼容版，与 lib/migration-lint.mjs 规则对齐）
// ---------------------------------------------------------------------------

function stripSqlCommentsAndLiterals(sql: string): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i]!;
    const next = sql[i + 1] ?? "";

    if (inLineComment) {
      if (ch === "\n") {
        inLineComment = false;
        out += "\n";
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
        out += " ";
      }
      continue;
    }
    if (inSingle) {
      if (ch === "'" && next === "'") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
        out += " ";
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && next === '"') {
        i++;
        out += '""';
      } else if (ch === '"') {
        inDouble = false;
        out += ch;
      } else {
        out += ch;
      }
      continue;
    }

    if (ch === "-" && next === "-") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      out += " ";
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      out += ch;
      continue;
    }

    out += ch;
  }
  return out;
}

export function detectDestructiveDdlInSql(sql: string): string[] {
  const cleaned = stripSqlCommentsAndLiterals(sql);
  const statements = cleaned
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  const violations: string[] = [];
  const patterns: Array<{ re: RegExp; rule: string }> = [
    { re: /\bDROP\s+TABLE\b/i, rule: "DROP TABLE" },
    { re: /\bALTER\s+TABLE\b[\s\S]*\bDROP\s+(?:COLUMN\s+)?/i, rule: "ALTER TABLE ... DROP COLUMN" },
    { re: /\bDROP\s+COLUMN\b/i, rule: "DROP COLUMN" },
    { re: /\bALTER\s+TABLE\b[\s\S]*\bRENAME\s+(?:COLUMN|TO)\b/i, rule: "ALTER TABLE ... RENAME" },
    { re: /\bALTER\s+TABLE\b[\s\S]*\b(?:ALTER|MODIFY)\s+COLUMN\b/i, rule: "ALTER/MODIFY COLUMN" },
    { re: /\bTRUNCATE\b/i, rule: "TRUNCATE" },
  ];

  for (const stmt of statements) {
    for (const { re, rule } of patterns) {
      if (re.test(stmt)) {
        violations.push(`${rule}: ${stmt.slice(0, 100)}`);
      }
    }
  }
  return violations;
}

// ---------------------------------------------------------------------------
// 出站安全 Fetch（强约束 url-guard + redirect: manual）
// ---------------------------------------------------------------------------

function isDevLocalhostUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost";
  } catch {
    return false;
  }
}

async function safeUpgradeFetch(
  targetUrl: string,
  init: RequestInit,
  options: GovernancePluginOptions,
): Promise<Response> {
  const trimmed = targetUrl.trim();
  const allowDev = Boolean(options.upgradeAllowDevLocalhost) && isDevLocalhostUrl(trimmed);
  if (!allowDev && !isSafePublicUrl(trimmed)) {
    throw new AppError("invalid_request", "升级控制面出站 URL 未通过安全守卫");
  }

  const fetchImpl = options.upgradeFetch ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), UPGRADE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetchImpl(trimmed, {
      ...init,
      redirect: "manual",
      signal: controller.signal,
    });
    if (res.status >= 300 && res.status < 400) {
      throw new AppError("invalid_request", "升级控制面拒绝跟随出站 HTTP 重定向");
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// GitHub OIDC JWT WebCrypto 验签（支持 RS256 与 ES256）
// ---------------------------------------------------------------------------

export interface VerifiedOidcClaims {
  iss?: string;
  aud?: string | string[];
  sub?: string;
  repository?: string;
  workflow_ref?: string;
  job_workflow_ref?: string;
  run_id?: string | number;
  sha?: string;
  jti?: string;
  ref?: string;
  exp?: number;
  nbf?: number;
}

function decodeBase64UrlToBytes(input: string): Uint8Array {
  const norm = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = norm + "=".repeat((4 - (norm.length % 4)) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const bytes = decodeBase64UrlToBytes(segment);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

async function verifyActionsOidcJwt(
  token: string,
  options: GovernancePluginOptions,
): Promise<VerifiedOidcClaims> {
  if (options.verifyOidcJwt) {
    return (await options.verifyOidcJwt(token)) as VerifiedOidcClaims;
  }

  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new AppError("unauthorized", "OIDC 令牌格式非法");
  }
  const [headerSeg, payloadSeg, sigSeg] = parts as [string, string, string];

  let header: { alg?: string; kid?: string };
  let payload: VerifiedOidcClaims;
  try {
    header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerSeg);
    payload = decodeBase64UrlJson<VerifiedOidcClaims>(payloadSeg);
  } catch {
    throw new AppError("unauthorized", "OIDC 令牌解码失败");
  }

  const alg = header.alg || "RS256";
  if (alg !== "RS256" && alg !== "ES256") {
    throw new AppError("unauthorized", `不支持的 OIDC 签名算法: ${alg}`);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp + 30 < nowSec) {
    throw new AppError("unauthorized", "OIDC 令牌已过期");
  }
  if (typeof payload.nbf === "number" && payload.nbf - 30 > nowSec) {
    throw new AppError("unauthorized", "OIDC 令牌尚未生效");
  }

  const expectedIssuer = (
    options.upgradeOidcIssuer || "https://token.actions.githubusercontent.com"
  ).replace(/\/$/, "");
  const tokenIssuer = typeof payload.iss === "string" ? payload.iss.replace(/\/$/, "") : "";
  if (!tokenIssuer || tokenIssuer !== expectedIssuer) {
    throw new AppError("unauthorized", "OIDC issuer 不匹配");
  }

  const jwksUrl =
    options.upgradeOidcJwksUrl || "https://token.actions.githubusercontent.com/.well-known/jwks";
  const jwksRes = await safeUpgradeFetch(
    jwksUrl,
    { method: "GET", headers: { Accept: "application/json" } },
    options,
  );
  if (!jwksRes.ok) {
    throw new AppError("unauthorized", `获取 OIDC JWKS 失败 (${jwksRes.status})`);
  }
  const jwksBody = (await jwksRes.json().catch(() => null)) as {
    keys?: Array<JsonWebKey & { kid?: string; alg?: string }>;
  } | null;
  const keys = Array.isArray(jwksBody?.keys) ? jwksBody.keys : [];
  const matchedKey = keys.find(
    (k) => (!header.kid || k.kid === header.kid) && (!k.alg || k.alg === alg),
  );
  if (!matchedKey) {
    throw new AppError("unauthorized", "未找到匹配的 OIDC JWKS 公钥");
  }

  const importAlg =
    alg === "RS256"
      ? { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }
      : { name: "ECDSA", namedCurve: "P-256" };
  const verifyAlg =
    alg === "RS256" ? { name: "RSASSA-PKCS1-v1_5" } : { name: "ECDSA", hash: "SHA-256" };

  let cryptoKey: CryptoKey;
  try {
    cryptoKey = await crypto.subtle.importKey("jwk", matchedKey, importAlg, false, ["verify"]);
  } catch {
    throw new AppError("unauthorized", "OIDC JWKS 公钥导入失败");
  }

  const signingInput = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
  const signatureBytes = decodeBase64UrlToBytes(sigSeg);
  const valid = await crypto.subtle.verify(
    verifyAlg,
    cryptoKey,
    signatureBytes as unknown as BufferSource,
    signingInput as unknown as BufferSource,
  );
  if (!valid) {
    throw new AppError("unauthorized", "OIDC 令牌签名验证失败");
  }
  return payload;
}

// ---------------------------------------------------------------------------
// npm Registry 检查与 Renovate PR 匹配
// ---------------------------------------------------------------------------

function resolveCooldownDays(options: GovernancePluginOptions): number {
  const raw = options.upgradeCooldownDays ?? DEFAULT_COOLDOWN_DAYS;
  if (!Number.isFinite(raw)) return DEFAULT_COOLDOWN_DAYS;
  return Math.min(MAX_COOLDOWN_DAYS, Math.max(MIN_COOLDOWN_DAYS, Math.floor(raw)));
}

function resolvePackages(options: GovernancePluginOptions): string[] {
  if (options.upgradePackages && options.upgradePackages.length > 0) {
    return [...options.upgradePackages];
  }
  return [...DEFAULT_UPGRADE_PACKAGES];
}

function resolveCurrentVersion(options: GovernancePluginOptions): string {
  return options.upgradeCurrentVersion?.trim() || "1.7.29";
}

function resolveNpmBaseUrl(options: GovernancePluginOptions): string {
  return (options.upgradeNpmRegistryUrl || "https://registry.npmjs.org").replace(/\/$/, "");
}

function resolveGithubApiBaseUrl(options: GovernancePluginOptions): string {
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
    "User-Agent": "band-auth-upgrade-control",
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

async function inspectUpgradeCandidate(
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

function createDefaultChecks(): UpgradeCheckItem[] {
  return UPGRADE_CHECK_DEFINITIONS.map((def) => ({
    key: def.key,
    label: def.label,
    status: "pending",
  }));
}

function parseChecksJson(raw: string | null | undefined): UpgradeCheckItem[] {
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
        byKey.set(String(obj.key), {
          key: String(obj.key),
          label: typeof obj.label === "string" && obj.label ? obj.label : String(obj.key),
          status: validStatus,
          ...(typeof obj.summary === "string" ? { summary: obj.summary } : {}),
          ...(typeof obj.url === "string" ? { url: obj.url } : {}),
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

function parseJtiList(raw: string | null | undefined): string[] {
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

function serializeUpgradeRun(row: UpgradeRunRow) {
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
async function expireTimedOutRuns(adapter: GenericAdapter): Promise<UpgradeRunRow[]> {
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

async function dispatchGithubWorkflow(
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
        "User-Agent": "band-auth-upgrade-control",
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

async function closeGithubPullRequest(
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
        "User-Agent": "band-auth-upgrade-control",
      },
      body: JSON.stringify({ state: "closed" }),
    },
    options,
  ).catch(() => null);
}

interface GithubActiveVerificationResult {
  verified: boolean;
  headSha?: string;
  prUrl?: string;
  prState?: string;
  remoteFailures: Map<string, string>;
  reason?: string;
}

/**
 * Worker 主动向 GitHub API 拉取 Actions Run、Check Runs 与 PR 状态核验，避免盲信单边回调字段。
 */
async function activelyVerifyWithGithubApi(
  params: {
    workflowRunId?: string | null;
    headSha?: string | null;
    prNumber?: number | null;
  },
  options: GovernancePluginOptions,
): Promise<GithubActiveVerificationResult> {
  const repo = options.upgradeGithubRepo?.trim();
  const token = options.upgradeGithubToken?.trim();
  const remoteFailures = new Map<string, string>();
  if (!repo || !token) {
    return { verified: true, remoteFailures };
  }

  const headers: Record<string, string> = {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${token}`,
    "User-Agent": "band-auth-upgrade-control",
  };
  const apiBase = resolveGithubApiBaseUrl(options);

  let resolvedSha = params.headSha || undefined;
  let prUrl: string | undefined;
  let prState: string | undefined;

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
      if (resolvedSha && runData.head_sha !== resolvedSha) {
        return {
          verified: false,
          remoteFailures,
          reason: `OIDC head_sha (${resolvedSha}) 与 GitHub API (${runData.head_sha}) 不一致`,
        };
      }
      resolvedSha = runData.head_sha;
    }
  }

  if (params.prNumber) {
    const prRes = await safeUpgradeFetch(
      `${apiBase}/repos/${repo}/pulls/${params.prNumber}`,
      { method: "GET", headers },
      options,
    );
    if (prRes.ok) {
      const prData = (await prRes.json().catch(() => null)) as {
        state?: string;
        html_url?: string;
        head?: { sha?: string };
      } | null;
      prUrl = prData?.html_url;
      prState = prData?.state;
      if (resolvedSha && prData?.head?.sha && prData.head.sha !== resolvedSha) {
        return {
          verified: false,
          remoteFailures,
          reason: `PR #${params.prNumber} head SHA 与上报不一致`,
        };
      }
      if (!resolvedSha && prData?.head?.sha) {
        resolvedSha = prData.head.sha;
      }
    }
  }

  if (resolvedSha) {
    const checksRes = await safeUpgradeFetch(
      `${apiBase}/repos/${repo}/commits/${encodeURIComponent(resolvedSha)}/check-runs`,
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
    headSha: resolvedSha,
    prUrl,
    prState,
    remoteFailures,
  };
}

// ---------------------------------------------------------------------------
// 5 个后台升级控制面端点工厂
// ---------------------------------------------------------------------------

export function buildUpgradeEndpoints(options: GovernancePluginOptions) {
  const rollbackRunbook = {
    maxRecoveryMinutes: 5,
    steps: [
      "1. 使用带外 Cloudflare CLI 执行 `wrangler rollback` 或在 Cloudflare Dashboard → Workers → Deployments 中直接回退至上一个健康版本（秒级生效，不依赖管理后台页面）。",
      "2. 如本次发布包含 D1 增量迁移且需回退库结构，读取升级发布前由 `upgrade-release.yml` 录制的 D1 Time Travel 书签时间戳，执行 `wrangler d1 time-travel restore <db> --timestamp=<bookmark>`。",
      "3. 执行 `pnpm verify` 或 `node scripts/smoke.mjs` 确认 OIDC 发现、登录与 Token 签发已恢复正常，并将异常版本记入审计。",
    ],
  };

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
          if (expectedRepo && claims.repository !== expectedRepo) {
            throw new AppError(
              "forbidden",
              `OIDC repository 声明 (${claims.repository || "missing"}) 与期望仓库 (${expectedRepo}) 不一致`,
            );
          }

          const workflowRef = claims.job_workflow_ref || claims.workflow_ref || "";
          const verifyPrefix = expectedRepo
            ? `${expectedRepo}/.github/workflows/upgrade-verify.yml@`
            : ".github/workflows/upgrade-verify.yml@";
          const releasePrefix = expectedRepo
            ? `${expectedRepo}/.github/workflows/upgrade-release.yml@`
            : ".github/workflows/upgrade-release.yml@";
          const matchesAllowedWorkflow = expectedRepo
            ? workflowRef.startsWith(verifyPrefix) || workflowRef.startsWith(releasePrefix)
            : workflowRef.includes(verifyPrefix) || workflowRef.includes(releasePrefix);
          if (!matchesAllowedWorkflow) {
            throw new AppError(
              "forbidden",
              `OIDC workflow_ref 不被允许: ${workflowRef || "missing"}`,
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
          const prUrl = typeof body.prUrl === "string" && body.prUrl.trim() ? body.prUrl.trim() : run.prUrl ?? null;
          const branchName =
            typeof body.branchName === "string" && body.branchName.trim()
              ? body.branchName.trim()
              : run.branchName;
          const headSha =
            (typeof claims.sha === "string" && claims.sha.trim()) ||
            (typeof body.headSha === "string" && body.headSha.trim()) ||
            run.headSha ||
            null;
          const workflowRunId =
            (claims.run_id !== undefined && String(claims.run_id).trim()) ||
            (body.workflowRunId !== undefined && String(body.workflowRunId).trim()) ||
            run.workflowRunId ||
            null;

          if (run.headSha && claims.sha && run.headSha !== claims.sha && run.status === "releasing") {
            throw new AppError("conflict", "发布阶段的 head_sha 与审批版本不一致，拒绝同步");
          }

          // Worker 主动向 GitHub API 核验远端 PR 与 Check Runs
          const activeVerify = await activelyVerifyWithGithubApi(
            { workflowRunId, headSha, prNumber },
            options,
          );
          if (!activeVerify.verified) {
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
              return {
                ...existing,
                status: validSt,
                ...(typeof inc.summary === "string" ? { summary: inc.summary } : {}),
                ...(typeof inc.url === "string" ? { url: inc.url } : {}),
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
            "releasing",
            "released",
          ]);
          if (requestedStatus && allowedSyncStatuses.has(requestedStatus)) {
            if (requestedStatus === "awaiting_approval") {
              nextStatus = anyFailed || !allPassed ? "failed" : "awaiting_approval";
            } else if (requestedStatus === "released") {
              if (run.status !== "releasing") {
                throw new AppError("conflict", "未经管理员双人审批进入 releasing 的任务不可直接标为 released");
              }
              nextStatus = "released";
            } else {
              nextStatus = requestedStatus;
            }
          } else if (anyFailed || hasDestructiveDdl) {
            nextStatus = "failed";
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
          const finalSha = activeVerify.headSha || headSha;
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

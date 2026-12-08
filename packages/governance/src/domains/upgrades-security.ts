/**
 * 升级控制面安全底座：Semver 比较、破坏性 DDL 检测、安全外呼与 GitHub Actions OIDC JWT 验签。
 */
import { AppError,isSafePublicUrl } from "@idp/contracts";
import {
resolveAuthenticatedSession,type AuthenticatedContext,type GovernancePluginOptions
} from "../security.ts";
import {
errorResponse,
getRequestHeaders,
jsonResponse,
readJsonBody,
readParam,
readQueryParam,
type AnyEndpointCtx as AnyCtx,
} from "./shared.ts";

export const upgradeJsonResponse = (body: unknown, status = 200) => jsonResponse(body, status, true);
export const upgradeErrorResponse = (err: unknown) => errorResponse(err, "升级控制面内部错误");
export { getRequestHeaders, readJsonBody, readParam, readQueryParam };

export async function requireAuthSession(ctx: AnyCtx): Promise<AuthenticatedContext> {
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
export const DEFAULT_COOLDOWN_DAYS = 5;
export const MIN_COOLDOWN_DAYS = 3;
export const MAX_COOLDOWN_DAYS = 7;
export const STRICT_SEMVER_RE = /^\d+\.\d+\.\d+$/;
export const UPGRADE_FETCH_TIMEOUT_MS = 10_000;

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

export const ACTIVE_LOCK_STATUSES = new Set<string>(["queued", "running", "releasing"]);
export const TERMINAL_RUN_STATUSES = new Set<string>(["released", "cancelled", "timed_out"]);


// ---------------------------------------------------------------------------
// 内部数据模型与响应工具
// ---------------------------------------------------------------------------

// AnyCtx 统一复用 ./shared.ts 导出的 AnyEndpointCtx

export interface UpgradeRunRow {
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

export function isDevLocalhostUrl(raw: string): boolean {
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

export async function safeUpgradeFetch(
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
  event_name?: string;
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

export function sanitizeExternalUpgradeUrl(
  raw: unknown,
  allowHttpLocalhost = false,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\x00-\x1f\x7f\s]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) return null;
    if (parsed.protocol === "https:") return parsed.href;
    if (
      parsed.protocol === "http:" &&
      allowHttpLocalhost &&
      (parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1")
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

export async function verifyActionsOidcJwt(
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

  const alg = typeof header.alg === "string" ? header.alg.trim() : "";
  if (alg !== "RS256" && alg !== "ES256") {
    throw new AppError("unauthorized", `不支持的 OIDC 签名算法: ${alg || "missing"}`);
  }
  const kid = typeof header.kid === "string" ? header.kid.trim() : "";
  if (!kid) {
    throw new AppError("unauthorized", "OIDC 令牌缺少 kid 头部声明");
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

  const expectedAudienceRaw = (options.upgradeOidcAudience || options.baseUrl || "").trim();
  if (expectedAudienceRaw) {
    const normalizeAud = (val: string): string => {
      const trimmed = val.trim().replace(/\/$/, "");
      try {
        const parsed = new URL(trimmed);
        return parsed.pathname === "/" ? parsed.origin : `${parsed.origin}${parsed.pathname.replace(/\/$/, "")}`;
      } catch {
        return trimmed;
      }
    };
    const expectedAud = normalizeAud(expectedAudienceRaw);
    const tokenAudList = Array.isArray(payload.aud)
      ? payload.aud.filter((item): item is string => typeof item === "string").map(normalizeAud)
      : typeof payload.aud === "string"
        ? [normalizeAud(payload.aud)]
        : [];
    if (!tokenAudList.includes(expectedAud)) {
      throw new AppError("unauthorized", "OIDC audience 不匹配");
    }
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
    keys?: Array<JsonWebKey & { kid?: string; alg?: string; use?: string }>;
  } | null;
  const keys = Array.isArray(jwksBody?.keys) ? jwksBody.keys : [];
  const matchedKey = keys.find(
    (k) =>
      k.kid === kid &&
      (!k.use || k.use === "sig") &&
      (!k.alg || k.alg === alg) &&
      (alg === "RS256" ? k.kty === "RSA" : k.kty === "EC" && k.crv === "P-256"),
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
  if (alg === "ES256" && signatureBytes.byteLength !== 64) {
    throw new AppError("unauthorized", "OIDC ES256 签名长度非法");
  }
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

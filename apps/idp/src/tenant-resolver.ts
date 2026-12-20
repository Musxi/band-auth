/**
 * 多租户 / 多用户池路由解析器（ADR-004）。
 *
 * 严格遵循「唯一入口 -> 唯一用户池」原则，彻底不信任客户端请求头（如 x-idp-tenant）或查询参数：
 * 1. 命中 cidTenantDomain 中已激活自定义域名 -> mode: "custom_domain"（支持 Passkey）；
 * 2. 命中平台 Host 且路径匹配 /t/:tenantSlug/:poolSlug?/... -> mode: "path_fallback"（禁用 Passkey，剥离前缀）；
 * 3. 命中平台 Host 且为其余路径（/admin、/platform/* 等） -> mode: "platform"；
 * 4. 既非平台 Host 又未在 cidTenantDomain 激活 -> 返回 not_found（入口返回 404）。
 */
import {
  buildDefaultPlatformPoolContext,
  isLocalhostHostname,
  normalizeSubScope,
  PLATFORM_POOL_ID,
  type PoolContext,
} from "@idp/contracts";
import {
  parsePoolCapabilitiesJson,
  resolveCapabilities,
  resolveEffectiveCapabilities,
  type AuthEnv,
} from "@idp/auth";

export interface TenantResolverEnv extends AuthEnv {
  PLATFORM_HOST?: string;
  PLATFORM_SIGNUP_ENABLED?: string;
}

export type ResolvePoolRouteResult =
  | { kind: "not_found" }
  | {
      kind: "resolved";
      poolContext: PoolContext;
      effectivePathname: string;
      strippedPrefix: string;
      allowedCorsOrigins: string[];
    };

interface DomainRow {
  tenantId: string;
  tenantSlug: string;
  poolId: string;
  poolSlug: string;
  poolName: string;
  signupEnabled: number | boolean;
  subScope: string;
  brandingJson: string | null;
  capabilitiesJson?: string | null;
  siteDisplayName?: string | null;
  uniqueBrandSiteId?: string | null;
  tenantName?: string;
}

interface TenantRow {
  id: string;
  slug: string;
  status: string;
}

interface PoolRow {
  id: string;
  slug: string;
  name: string;
  isDefault: number | boolean;
  signupEnabled: number | boolean;
  subScope: string;
  brandingJson: string | null;
  capabilitiesJson?: string | null;
}

interface CachedPoolEntry {
  expiresAt: number;
  poolContext: PoolContext;
  rawPoolCapabilities?: Record<string, boolean>;
  strippedPrefix: string;
  allowedCorsOrigins: string[];
}

const RESOLVER_CACHE_TTL_MS = 30_000;
const RESOLVER_CACHE_MAX_SIZE = 200;
const resolverCache = new Map<string, CachedPoolEntry>();

export function clearTenantResolverCache(): void {
  resolverCache.clear();
}

function shouldUseCache(env: TenantResolverEnv): boolean {
  return env.ENVIRONMENT === "prod" || env.ENVIRONMENT === "staging";
}

function getCachedEntry(key: string, env: TenantResolverEnv): CachedPoolEntry | null {
  if (!shouldUseCache(env)) return null;
  const hit = resolverCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    resolverCache.delete(key);
    return null;
  }
  return hit;
}

function setCachedEntry(key: string, entry: Omit<CachedPoolEntry, "expiresAt">, env: TenantResolverEnv): void {
  if (!shouldUseCache(env)) return;
  if (resolverCache.size >= RESOLVER_CACHE_MAX_SIZE) {
    const firstKey = resolverCache.keys().next().value;
    if (firstKey !== undefined) resolverCache.delete(firstKey);
  }
  resolverCache.set(key, {
    ...entry,
    expiresAt: Date.now() + RESOLVER_CACHE_TTL_MS,
  });
}

function hasPreparedDb(db: unknown): db is D1Database {
  return Boolean(db && typeof (db as D1Database).prepare === "function");
}

function toCapabilitiesRecord(caps: ReturnType<typeof resolveCapabilities>): Record<string, boolean> {
  return { ...caps } as Record<string, boolean>;
}

function toBoolean(value: unknown): boolean {
  return value === true || value === 1 || value === "1";
}

function parseBrandingJson(
  raw: string | null | undefined,
  fallbackName?: string,
): { brandName?: string; logoUrl?: string | null } {
  let brandName = fallbackName?.trim() || undefined;
  let logoUrl: string | null | undefined = undefined;
  if (!raw?.trim()) return { brandName, logoUrl };
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed && typeof parsed === "object") {
      if (typeof parsed.brandName === "string" && parsed.brandName.trim()) {
        brandName = parsed.brandName.trim();
      } else if (typeof parsed.name === "string" && parsed.name.trim()) {
        brandName = parsed.name.trim();
      }
      if (typeof parsed.logoUrl === "string" && parsed.logoUrl.trim()) {
        logoUrl = parsed.logoUrl.trim();
      } else if (parsed.logoUrl === null) {
        logoUrl = null;
      }
    }
  } catch {
    // 忽略损坏的 branding JSON，回退默认名称
  }
  return { brandName, logoUrl };
}

function parseAllowedCorsOriginsJson(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim());
  } catch {
    return [];
  }
}

function sanitizeCookieSegment(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, "_").replace(/^_+|_+$/g, "") || "pool";
}

function buildPoolCookiePrefix(tenantSlug: string, poolSlug: string, poolId: string): string {
  const tSeg = sanitizeCookieSegment(tenantSlug).slice(0, 16);
  const pSeg = sanitizeCookieSegment(poolSlug).slice(0, 16);
  const idSuffix = sanitizeCookieSegment(poolId.slice(-6));
  return `idp_${tSeg}_${pSeg}_${idSuffix}`;
}

function parseRequestHost(
  request: Request,
  url: URL,
): { rawHost: string; hostname: string } | null {
  const headerHost = request.headers.get("host")?.trim().toLowerCase();
  const rawHost = (headerHost || url.host || "").toLowerCase();
  if (!rawHost || /[\s\\/@\x00-\x1f\x7f]/.test(rawHost)) {
    return null;
  }

  let hostname = rawHost;
  if (hostname.startsWith("[")) {
    const endBracket = hostname.indexOf("]");
    if (endBracket <= 1) return null;
    hostname = hostname.slice(1, endBracket);
  } else {
    const colonIdx = hostname.indexOf(":");
    if (colonIdx !== -1) {
      const port = hostname.slice(colonIdx + 1);
      if (!/^\d{1,5}$/.test(port)) return null;
      hostname = hostname.slice(0, colonIdx);
    }
  }

  if (!hostname) return null;
  return { rawHost, hostname };
}

function isPlatformRequestHost(
  rawHost: string,
  hostname: string,
  env: TenantResolverEnv,
): boolean {
  if (isLocalhostHostname(hostname)) {
    return true;
  }
  const hostCandidates: string[] = [];
  if (env.PLATFORM_HOST?.trim()) {
    for (const part of env.PLATFORM_HOST.split(",")) {
      const trimmed = part.trim();
      if (trimmed) hostCandidates.push(trimmed);
    }
  }
  if (env.BETTER_AUTH_URL?.trim()) {
    hostCandidates.push(env.BETTER_AUTH_URL.trim());
  }

  for (const candidate of hostCandidates) {
    try {
      const parsed = new URL(candidate.includes("://") ? candidate : `https://${candidate}`);
      const targetRaw = parsed.host.toLowerCase();
      const targetHostname = parsed.hostname.toLowerCase();
      if (rawHost === targetRaw || hostname === targetHostname) {
        return true;
      }
    } catch {
      // 忽略无效 Host 配置
    }
  }
  return false;
}

function decodePathSegmentSafe(rawSegment: string): string | null {
  if (!rawSegment) return null;
  try {
    const decoded = decodeURIComponent(rawSegment);
    if (!decoded || decoded === "." || decoded === ".." || decoded.includes("/") || decoded.includes("\\")) {
      return null;
    }
    if (/[\x00-\x1f\x7f]/.test(decoded)) return null;
    return decoded;
  } catch {
    return null;
  }
}

async function queryPoolAllowedCorsOrigins(db: D1Database, poolId: string): Promise<string[]> {
  try {
    const { results } = await db
      .prepare(
        `SELECT "allowedCorsOriginsJson" AS originsJson
         FROM "cidTenantSite"
         WHERE "poolId" = ? AND "status" = 'active' AND "deletedAt" IS NULL`,
      )
      .bind(poolId)
      .all<{ originsJson: string | null }>();

    const origins = new Set<string>();
    for (const row of results ?? []) {
      for (const origin of parseAllowedCorsOriginsJson(row.originsJson)) {
        origins.add(origin);
      }
    }
    return [...origins];
  } catch {
    return [];
  }
}

async function resolveCustomDomainRoute(
  rawHost: string,
  hostname: string,
  url: URL,
  env: TenantResolverEnv,
): Promise<ResolvePoolRouteResult> {
  const cacheKey = `domain:${url.protocol}//${rawHost}`;
  const cached = getCachedEntry(cacheKey, env);
  if (cached) {
    const effectiveCapabilities = resolveEffectiveCapabilities(
      resolveCapabilities(env),
      cached.rawPoolCapabilities,
    );
    return {
      kind: "resolved",
      poolContext: {
        ...cached.poolContext,
        capabilities: toCapabilitiesRecord(effectiveCapabilities),
      },
      effectivePathname: url.pathname,
      strippedPrefix: "",
      allowedCorsOrigins: cached.allowedCorsOrigins,
    };
  }

  if (!hasPreparedDb(env.DB)) {
    return { kind: "not_found" };
  }

  let row: DomainRow | null = null;
  try {
    row = await env.DB.prepare(
      rawHost === hostname
        ? `SELECT
             d."tenantId" AS tenantId,
             t."slug" AS tenantSlug,
             t."name" AS tenantName,
             d."poolId" AS poolId,
             p."slug" AS poolSlug,
             p."name" AS poolName,
             p."signupEnabled" AS signupEnabled,
             p."subScope" AS subScope,
             p."brandingJson" AS brandingJson,
             p."capabilitiesJson" AS capabilitiesJson,
             (SELECT CASE WHEN COUNT(*) = 1 THEN MIN(s."id") END FROM "cidTenantSite" s
                WHERE s."authDomainId" = d."id" AND s."tenantId" = d."tenantId"
                  AND s."poolId" = d."poolId" AND s."status" = 'active' AND s."deletedAt" IS NULL) AS uniqueBrandSiteId,
             (SELECT CASE WHEN COUNT(*) = 1 THEN MIN(s."displayName") END FROM "cidTenantSite" s
                WHERE s."authDomainId" = d."id" AND s."tenantId" = d."tenantId"
                  AND s."poolId" = d."poolId" AND s."status" = 'active' AND s."deletedAt" IS NULL) AS siteDisplayName
           FROM "cidTenantDomain" d
           INNER JOIN "cidTenant" t ON t."id" = d."tenantId"
           INNER JOIN "cidUserPool" p ON p."id" = d."poolId"
           WHERE d."status" = 'active' AND t."status" != 'deleted' AND d."hostname" = ?
           LIMIT 1`
        : `SELECT
             d."tenantId" AS tenantId,
             t."slug" AS tenantSlug,
             t."name" AS tenantName,
             d."poolId" AS poolId,
             p."slug" AS poolSlug,
             p."name" AS poolName,
             p."signupEnabled" AS signupEnabled,
             p."subScope" AS subScope,
             p."brandingJson" AS brandingJson,
             p."capabilitiesJson" AS capabilitiesJson,
             (SELECT CASE WHEN COUNT(*) = 1 THEN MIN(s."id") END FROM "cidTenantSite" s
                WHERE s."authDomainId" = d."id" AND s."tenantId" = d."tenantId"
                  AND s."poolId" = d."poolId" AND s."status" = 'active' AND s."deletedAt" IS NULL) AS uniqueBrandSiteId,
             (SELECT CASE WHEN COUNT(*) = 1 THEN MIN(s."displayName") END FROM "cidTenantSite" s
                WHERE s."authDomainId" = d."id" AND s."tenantId" = d."tenantId"
                  AND s."poolId" = d."poolId" AND s."status" = 'active' AND s."deletedAt" IS NULL) AS siteDisplayName
           FROM "cidTenantDomain" d
           INNER JOIN "cidTenant" t ON t."id" = d."tenantId"
           INNER JOIN "cidUserPool" p ON p."id" = d."poolId"
           WHERE d."status" = 'active' AND t."status" != 'deleted' AND d."hostname" IN (?, ?)
           LIMIT 1`,
    )
      .bind(...(rawHost === hostname ? [rawHost] : [rawHost, hostname]))
      .first<DomainRow>();
  } catch {
    return { kind: "not_found" };
  }

  if (!row) {
    return { kind: "not_found" };
  }

  const origin = `${url.protocol}//${rawHost}`;
  const branding = parseBrandingJson(row.brandingJson, row.siteDisplayName || row.tenantName || "账号");
  const rawPoolCapabilities = parsePoolCapabilitiesJson(row.capabilitiesJson);
  const effectiveCapabilities = resolveEffectiveCapabilities(
    resolveCapabilities(env),
    rawPoolCapabilities,
  );
  const poolContext: PoolContext = {
    mode: "custom_domain",
    uniqueBrandSiteId: row.uniqueBrandSiteId ?? undefined,
    tenantId: row.tenantId,
    tenantSlug: row.tenantSlug,
    poolId: row.poolId,
    poolSlug: row.poolSlug,
    hostname,
    baseURL: origin,
    basePath: "/",
    issuer: origin,
    cookiePrefix: buildPoolCookiePrefix(row.tenantSlug, row.poolSlug, row.poolId),
    passkeyEnabled: true,
    signupEnabled: toBoolean(row.signupEnabled),
    subScope: normalizeSubScope(row.subScope, "pool"),
    capabilities: toCapabilitiesRecord(effectiveCapabilities),
    ...(branding.brandName ? { brandName: branding.brandName } : {}),
    ...(branding.logoUrl !== undefined ? { logoUrl: branding.logoUrl } : {}),
  };

  const allowedCorsOrigins = await queryPoolAllowedCorsOrigins(env.DB, row.poolId);
  setCachedEntry(
    cacheKey,
    { poolContext, rawPoolCapabilities, strippedPrefix: "", allowedCorsOrigins },
    env,
  );

  return {
    kind: "resolved",
    poolContext,
    effectivePathname: url.pathname,
    strippedPrefix: "",
    allowedCorsOrigins,
  };
}

async function resolvePathFallbackByFallbackPath(
  fallbackPath: string,
  overrideEffectivePathname: string | null,
  rawHost: string,
  hostname: string,
  url: URL,
  env: TenantResolverEnv,
): Promise<ResolvePoolRouteResult> {
  if (fallbackPath === "/t" || fallbackPath === "/t/") {
    return { kind: "not_found" };
  }
  const match = /^\/t\/([^/]+)(?:\/(.*))?$/.exec(fallbackPath);
  if (!match) {
    return { kind: "not_found" };
  }

  const rawTenantSeg = match[1]!;
  const tenantSlug = decodePathSegmentSafe(rawTenantSeg);
  if (!tenantSlug) {
    return { kind: "not_found" };
  }

  const rest = match[2] ?? "";
  const slashIdx = rest.indexOf("/");
  const rawFirstSeg = slashIdx === -1 ? rest : rest.slice(0, slashIdx);
  const decodedFirstSeg = rawFirstSeg ? decodePathSegmentSafe(rawFirstSeg) : null;

  const cacheKey = `fallback:${url.protocol}//${rawHost}:${tenantSlug}:${decodedFirstSeg ?? ""}`;
  const cached = getCachedEntry(cacheKey, env);
  if (cached) {
    const isPoolMatched = cached.strippedPrefix.split("/").length >= 4;
    let effectivePathname: string;
    if (overrideEffectivePathname) {
      if ((isPoolMatched && slashIdx !== -1 && rest.slice(slashIdx) !== "/") || (!isPoolMatched && rest)) {
        return { kind: "not_found" };
      }
      effectivePathname = overrideEffectivePathname;
    } else if (isPoolMatched) {
      const suffix = slashIdx === -1 ? "" : rest.slice(slashIdx);
      effectivePathname = suffix ? (suffix.startsWith("/") ? suffix : `/${suffix}`) : "/";
    } else {
      effectivePathname = rest ? `/${rest}` : "/";
    }

    const effectiveCapabilities = resolveEffectiveCapabilities(
      resolveCapabilities(env),
      cached.rawPoolCapabilities,
    );
    return {
      kind: "resolved",
      poolContext: {
        ...cached.poolContext,
        capabilities: toCapabilitiesRecord(effectiveCapabilities),
      },
      effectivePathname,
      strippedPrefix: cached.strippedPrefix,
      allowedCorsOrigins: cached.allowedCorsOrigins,
    };
  }

  if (!hasPreparedDb(env.DB)) {
    return { kind: "not_found" };
  }

  let tenant: TenantRow | null = null;
  let pools: PoolRow[] = [];
  try {
    tenant = await env.DB.prepare(
      `SELECT "id", "slug", "status" FROM "cidTenant" WHERE "slug" = ? AND "status" != 'deleted' LIMIT 1`,
    )
      .bind(tenantSlug)
      .first<TenantRow>();

    if (!tenant) {
      return { kind: "not_found" };
    }

    const poolResult = await env.DB.prepare(
      `SELECT "id", "slug", "name", "isDefault", "signupEnabled", "subScope", "brandingJson", "capabilitiesJson"
       FROM "cidUserPool"
       WHERE "tenantId" = ?`,
    )
      .bind(tenant.id)
      .all<PoolRow>();
    pools = poolResult.results ?? [];
  } catch {
    return { kind: "not_found" };
  }

  if (pools.length === 0) {
    return { kind: "not_found" };
  }

  const matchedNamedPool = decodedFirstSeg
    ? pools.find((p) => p.slug === decodedFirstSeg)
    : undefined;

  const targetPool =
    matchedNamedPool ??
    pools.find((p) => toBoolean(p.isDefault)) ??
    pools.find((p) => p.slug === "main") ??
    pools[0]!;

  const strippedPrefix = matchedNamedPool
    ? `/t/${rawTenantSeg}/${rawFirstSeg}`
    : `/t/${rawTenantSeg}`;

  let effectivePathname: string;
  if (overrideEffectivePathname) {
    const trailing = matchedNamedPool ? (slashIdx === -1 ? "" : rest.slice(slashIdx)) : rest;
    if (trailing && trailing !== "/") {
      return { kind: "not_found" };
    }
    effectivePathname = overrideEffectivePathname;
  } else if (matchedNamedPool) {
    const suffix = slashIdx === -1 ? "" : rest.slice(slashIdx);
    effectivePathname = suffix ? (suffix.startsWith("/") ? suffix : `/${suffix}`) : "/";
  } else {
    effectivePathname = rest ? `/${rest}` : "/";
  }

  const origin = `${url.protocol}//${rawHost}`;
  const branding = parseBrandingJson(targetPool.brandingJson, targetPool.name);
  const rawPoolCapabilities = parsePoolCapabilitiesJson(targetPool.capabilitiesJson);
  const effectiveCapabilities = resolveEffectiveCapabilities(
    resolveCapabilities(env),
    rawPoolCapabilities,
  );
  const poolContext: PoolContext = {
    mode: "path_fallback",
    tenantId: tenant.id,
    tenantSlug: tenant.slug,
    poolId: targetPool.id,
    poolSlug: targetPool.slug,
    hostname,
    baseURL: origin,
    basePath: strippedPrefix,
    issuer: `${origin}${strippedPrefix}`,
    cookiePrefix: buildPoolCookiePrefix(tenant.slug, targetPool.slug, targetPool.id),
    passkeyEnabled: false,
    signupEnabled: toBoolean(targetPool.signupEnabled),
    subScope: normalizeSubScope(targetPool.subScope, "pool"),
    capabilities: toCapabilitiesRecord(effectiveCapabilities),
    ...(branding.brandName ? { brandName: branding.brandName } : {}),
    ...(branding.logoUrl !== undefined ? { logoUrl: branding.logoUrl } : {}),
  };

  const allowedCorsOrigins = await queryPoolAllowedCorsOrigins(env.DB, targetPool.id);
  setCachedEntry(
    cacheKey,
    { poolContext, rawPoolCapabilities, strippedPrefix, allowedCorsOrigins },
    env,
  );

  return {
    kind: "resolved",
    poolContext,
    effectivePathname,
    strippedPrefix,
    allowedCorsOrigins,
  };
}

async function resolvePlatformSignupEnabled(env: TenantResolverEnv): Promise<boolean> {
  if (hasPreparedDb(env.DB)) {
    try {
      const row = await env.DB.prepare(
        `SELECT "signupEnabled" AS signupEnabled FROM "cidUserPool" WHERE "id" = ? LIMIT 1`,
      )
        .bind(PLATFORM_POOL_ID)
        .first<{ signupEnabled: number | boolean | null }>();
      if (row && row.signupEnabled !== undefined && row.signupEnabled !== null) {
        return toBoolean(row.signupEnabled);
      }
    } catch {
      // 表未初始化或仅含轻量测试桩时回退环境变量判定
    }
  }
  return env.PLATFORM_SIGNUP_ENABLED?.trim().toLowerCase() === "true";
}

/**
 * 基于请求的 Host 与 pathname 解析唯一用户池上下文与有效子路径。
 */
export async function resolvePoolRoute(
  request: Request,
  url: URL,
  env: TenantResolverEnv,
): Promise<ResolvePoolRouteResult> {
  const hostInfo = parseRequestHost(request, url);
  if (!hostInfo) {
    return { kind: "not_found" };
  }
  const { rawHost, hostname } = hostInfo;

  // 1. 非平台 Host：必须命中 cidTenantDomain 中已激活域名，否则返回 not_found（404）
  if (!isPlatformRequestHost(rawHost, hostname, env)) {
    return resolveCustomDomainRoute(rawHost, hostname, url, env);
  }

  // 2. 平台 Host + 兜底路径前缀 /t/:tenantSlug/:poolSlug?/...
  const pathname = url.pathname;
  if (pathname === "/t" || pathname.startsWith("/t/")) {
    return resolvePathFallbackByFallbackPath(pathname, null, rawHost, hostname, url, env);
  }

  // RFC 8414 带路径 issuer 的 Authorization Server Metadata 路由：/.well-known/oauth-authorization-server/t/:tenantSlug/:poolSlug?
  const RFC8414_PREFIX = "/.well-known/oauth-authorization-server";
  if (pathname.startsWith(`${RFC8414_PREFIX}/t/`)) {
    const suffixFallbackPath = pathname.slice(RFC8414_PREFIX.length);
    return resolvePathFallbackByFallbackPath(
      suffixFallbackPath,
      RFC8414_PREFIX,
      rawHost,
      hostname,
      url,
      env,
    );
  }

  // 3. 平台 Host 其余路径：归属内置平台池
  const platformBaseUrl = env.BETTER_AUTH_URL?.trim() || `${url.protocol}//${rawHost}`;
  const poolContext = buildDefaultPlatformPoolContext(platformBaseUrl);
  poolContext.signupEnabled = await resolvePlatformSignupEnabled(env);
  poolContext.capabilities = { ...resolveCapabilities(env) };
  const allowedCorsOrigins =
    request.headers.has("origin") && hasPreparedDb(env.DB)
      ? await queryPoolAllowedCorsOrigins(env.DB, PLATFORM_POOL_ID)
      : [];

  return {
    kind: "resolved",
    poolContext,
    effectivePathname: pathname,
    strippedPrefix: "",
    allowedCorsOrigins,
  };
}

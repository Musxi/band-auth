/**
 * 公开只读元数据端点边缘缓存与浏览器缓存头工具（Cloudflare Workers Free 优化）：
 * - 仅缓存公开只读、无用户态、无 Authorization 的 200 JSON 响应；
 * - 写入 caches.default 前剥离 Access-Control-* 与 Vary，命中后再按白名单 CORS 动态附加，严防 CORS 串缓存；
 * - 仅将受控查询参数纳入缓存键，防止随机参数造成缓存击穿或投毒。
 */
import { isMailerConfigured, type AuthEnv, type PlatformCapabilities } from "@idp/auth";

export interface PublicCachePolicy {
  canonicalPath: string;
  maxAge: number;
  sMaxAge: number;
  swr: number;
  varyByClientId: boolean;
}

const PUBLIC_CACHE_RULES: Record<string, Omit<PublicCachePolicy, "canonicalPath">> = {
  "/.well-known/openid-configuration": { maxAge: 300, sMaxAge: 300, swr: 600, varyByClientId: false },
  "/.well-known/oauth-authorization-server": {
    maxAge: 300,
    sMaxAge: 300,
    swr: 600,
    varyByClientId: false,
  },
  "/jwks": { maxAge: 60, sMaxAge: 300, swr: 600, varyByClientId: false },
  "/platform/branding": { maxAge: 30, sMaxAge: 60, swr: 300, varyByClientId: true },
  "/platform/login-methods": { maxAge: 0, sMaxAge: 20, swr: 0, varyByClientId: true },
  "/platform/openapi/tenant.json": { maxAge: 300, sMaxAge: 300, swr: 600, varyByClientId: false },
};

const PUBLIC_ALIAS_CANONICAL_PATHS: Record<string, string> = {
  "/api/platform/branding": "/platform/branding",
  "/api/platform/login-methods": "/platform/login-methods",
};

/**
 * 解析当前请求是否命中公开只读缓存策略；携带 Authorization 的请求一律绕过。
 */
export function resolvePublicCachePolicy(
  method: string,
  canonicalPathname: string | null,
  request: Request,
): PublicCachePolicy | null {
  if (method !== "GET" || !canonicalPathname) return null;
  if (request.headers.get("authorization")) return null;
  const normalizedPath = PUBLIC_ALIAS_CANONICAL_PATHS[canonicalPathname] ?? canonicalPathname;
  const rule = PUBLIC_CACHE_RULES[normalizedPath];
  if (!rule) return null;
  return { canonicalPath: normalizedPath, ...rule };
}

/**
 * 仅在 staging / prod 且运行时提供 caches.default 时启用边缘缓存，避免 dev 与测试态产生陈旧脏数据。
 */
export function shouldUseEdgeCache(env: { ENVIRONMENT?: string }): boolean {
  if (env.ENVIRONMENT !== "prod" && env.ENVIRONMENT !== "staging") return false;
  const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches;
  return Boolean(cacheStorage?.default);
}

/**
 * 依据有效能力与公开运行时特性生成确定性指纹，隔离不同运行配置下的元数据缓存。
 */
export function computePublicEnvFingerprint(
  env: AuthEnv,
  capabilities: PlatformCapabilities | Record<string, boolean>,
): string {
  const capRecord = capabilities as unknown as Record<string, boolean>;
  const capFlags = Object.keys(capRecord)
    .sort()
    .map((k) => `${k}:${capRecord[k] ? 1 : 0}`)
    .join(",");
  const publicSiteKey = env.TURNSTILE_SITE_KEY?.trim() ?? "";
  const hasMailer = isMailerConfigured(env);
  const hasSms = Boolean(env.SMS_SENDER || env.SMS_API_URL?.trim());
  const hasGoogle = Boolean(env.OAUTH_GOOGLE_CLIENT_ID?.trim() || env.GOOGLE_CLIENT_ID?.trim());
  const flags = `v2:t${publicSiteKey}:${env.TURNSTILE_SECRET_KEY?.trim() ? 1 : 0}m${hasMailer ? 1 : 0}s${hasSms ? 1 : 0}g${hasGoogle ? 1 : 0}`;
  return `${flags}|${capFlags}`;
}

/**
 * 构造受控公开缓存键：剥离未登记查询参数，仅保留租户池上下文与可选 client_id。
 */
export function buildPublicCacheKeyRequest(params: {
  url: URL;
  strippedPrefix: string;
  policy: PublicCachePolicy;
  poolId: string;
  poolMode: string;
  envFingerprint: string;
}): Request {
  const cacheUrl = new URL(`${params.url.origin}${params.strippedPrefix}${params.policy.canonicalPath}`);
  cacheUrl.searchParams.set("_ba_pool", params.poolId);
  cacheUrl.searchParams.set("_ba_mode", params.poolMode);
  cacheUrl.searchParams.set("_ba_fp", params.envFingerprint);
  if (params.policy.varyByClientId) {
    const clientId = params.url.searchParams.get("client_id")?.trim();
    if (clientId) cacheUrl.searchParams.set("client_id", clientId);
  }
  return new Request(cacheUrl.toString(), { method: "GET" });
}

function isCacheableJsonResponse(response: Response): boolean {
  if (response.status !== 200) return false;
  if (response.headers.has("set-cookie")) return false;
  if (response.headers.get("x-idp-cacheable") === "0") return false;
  const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
  return contentType.includes("application/json");
}

function isCacheableAssetResponse(response: Response): boolean {
  if (response.status !== 200 && response.status !== 302) return false;
  if (response.headers.has("set-cookie")) return false;
  if (response.headers.get("x-idp-cacheable") === "0") return false;
  const cacheControl = (response.headers.get("cache-control") ?? "").toLowerCase();
  return (
    cacheControl.includes("public") &&
    !cacheControl.includes("no-store") &&
    !cacheControl.includes("private")
  );
}

/**
 * 为可缓存的 200 JSON 公开响应设置 Cache-Control 与 CDN-Cache-Control 头。
 */
export function applyPublicCacheHeaders(
  response: Response,
  policy: PublicCachePolicy,
): Response {
  if (!isCacheableJsonResponse(response)) return response;
  const headers = new Headers(response.headers);
  headers.set(
    "Cache-Control",
    `public, max-age=${policy.maxAge}, s-maxage=${policy.sMaxAge}, stale-while-revalidate=${policy.swr}`,
  );
  headers.set(
    "CDN-Cache-Control",
    `public, s-maxage=${policy.sMaxAge}, stale-while-revalidate=${policy.swr}`,
  );
  headers.delete("pragma");
  headers.delete("expires");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export const EDGE_CACHE_OPERATION_TIMEOUT_MS = 1000;

/**
 * 边缘缓存仅作尽力加速：为 caches.default 操作加有界等待，避免挂起 Promise 拖死请求或 waitUntil。
 */
export function withEdgeCacheTimeout<T>(
  task: Promise<T>,
  fallback: T,
  timeoutMs = EDGE_CACHE_OPERATION_TIMEOUT_MS,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      resolve(fallback);
    }, timeoutMs);
    task.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * 从 Cloudflare caches.default 安全读取公开缓存（失败或超时静默回退回源）。
 */
export async function matchEdgeCache(cacheKeyReq: Request): Promise<Response | null> {
  try {
    const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches;
    const defaultCache = cacheStorage?.default;
    if (!defaultCache) return null;
    const hit = await withEdgeCacheTimeout(defaultCache.match(cacheKeyReq), undefined);
    return hit ? new Response(hit.body, hit) : null;
  } catch {
    return null;
  }
}

function writeEdgeCacheEntry(
  cacheKeyReq: Request,
  response: Response,
  ctx?: ExecutionContext,
): void {
  const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches;
  const defaultCache = cacheStorage?.default;
  if (!defaultCache) return;
  // 无 waitUntil 托管时跳过写入，避免后台 put 跨调用或测试隔离存储生命周期泄漏。
  if (!ctx || typeof ctx.waitUntil !== "function") return;

  const cloned = response.clone();
  const headers = new Headers(cloned.headers);
  for (const key of Array.from(headers.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("access-control-") || lower === "vary" || lower === "pragma" || lower === "expires") {
      headers.delete(key);
    }
  }
  const pureResponse = new Response(cloned.body, {
    status: cloned.status,
    statusText: cloned.statusText,
    headers,
  });

  const writePromise = defaultCache.put(cacheKeyReq, pureResponse).catch(() => undefined);
  ctx.waitUntil(withEdgeCacheTimeout(writePromise, undefined));
}

/**
 * 将纯净公开 JSON 响应写入 caches.default：写入前移除所有 Access-Control-* 与 Vary，严防跨域头串缓存。
 */
export function storeInEdgeCache(
  cacheKeyReq: Request,
  response: Response,
  ctx?: ExecutionContext,
): void {
  if (!isCacheableJsonResponse(response)) return;
  writeEdgeCacheEntry(cacheKeyReq, response, ctx);
}

/**
 * 将租户静态图标或 Manifest（200/302）写入 caches.default，要求已显式携带 public Cache-Control。
 */
export function storePublicAssetInEdgeCache(
  cacheKeyReq: Request,
  response: Response,
  ctx?: ExecutionContext,
): void {
  if (!isCacheableAssetResponse(response)) return;
  writeEdgeCacheEntry(cacheKeyReq, response, ctx);
}

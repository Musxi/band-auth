/**
 * Central Identity Provider Worker — 核心协议与治理入口。
 * 支持两种交互层部署形态：
 *   - embedded（默认）：Workers Static Assets 同源托管 portal 与 admin
 *   - external：无头模式运行，配合白名单 CORS 与跨子域签名会话 Cookie 服务独立子域前端
 */
import {
  APP_VERSION,
  BUILD_VERSION,
  DISPLAY_VERSION,
  normalizeTrustedOrigin,
  resolvePortalOriginInput,
  resolveUiHostingMode,
} from "@idp/contracts";
import {
  canonicalizeSecurityPathname,
  createAuth,
  evaluateEndpointGuard,
  isForbiddenClientManagementPath,
  resolveCapabilities,
  resolveEffectiveCapabilities,
  runScheduledMaintenance,
  type AuthEnv,
} from "@idp/auth";
import { applyCorsHeaders, handleCorsPreflight, matchAllowedCorsOrigin } from "./cors.ts";
import {
  handleTenantAssetRequest,
  isTenantAssetPath,
  resolveEdgePortalBootstrap,
} from "./edge-tenant-assets.ts";
import {
  extractClientIdFromRequestUrl,
  injectBrandingIntoPortalHtml,
} from "./html-branding-injector.ts";
import { filterTenantOpenApiDocument } from "./openapi-tenant.ts";
import {
  applyPublicCacheHeaders,
  buildPublicCacheKeyRequest,
  computePublicEnvFingerprint,
  matchEdgeCache,
  resolvePublicCachePolicy,
  shouldUseEdgeCache,
  storeInEdgeCache,
} from "./public-cache.ts";
import { clearTenantResolverCache, resolvePoolRoute } from "./tenant-resolver.ts";
import { handleUiHostingRequest, isAdminPath } from "./ui-hosting.ts";

export interface Env extends AuthEnv {
  ENVIRONMENT: "dev" | "staging" | "prod";
  ASSETS?: Fetcher;
}

export { isAdminPath, resolvePoolRoute };

export function validateEnv(env: Env): boolean {
  if (typeof env.BETTER_AUTH_SECRET !== "string" || env.BETTER_AUTH_SECRET.length < 32) {
    return false;
  }
  if (typeof env.PAIRWISE_SECRET !== "string" || env.PAIRWISE_SECRET.length < 32) {
    return false;
  }
  if (typeof env.BETTER_AUTH_URL !== "string" || !env.BETTER_AUTH_URL) {
    return false;
  }
  const environment = env.ENVIRONMENT ?? "prod";
  let baseOrigin: string;
  try {
    const base = new URL(env.BETTER_AUTH_URL);
    if (environment !== "dev" && base.protocol !== "https:") {
      return false;
    }
    if (base.protocol !== "https:" && base.protocol !== "http:") {
      return false;
    }
    baseOrigin = base.origin;
  } catch {
    return false;
  }

  if (resolveUiHostingMode(env) === "external") {
    const portalOrigin = normalizeTrustedOrigin(resolvePortalOriginInput(env), environment);
    if (!portalOrigin || portalOrigin === baseOrigin) {
      return false;
    }
  }
  return true;
}

function withSecurityHeaders(
  response: Response,
  isHtml: boolean,
  corsOrigin: string | null = null,
): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");

  const contentType = headers.get("Content-Type") ?? "";
  if (isHtml || contentType.includes("text/html")) {
    headers.set("X-Frame-Options", "DENY");
    headers.set("Content-Security-Policy", "frame-ancestors 'none'");
  }

  const secured = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  return applyCorsHeaders(secured, corsOrigin);
}

function isPlatformGovernanceOrDocPath(pathname: string): boolean {
  const canonical = canonicalizeSecurityPathname(pathname);
  if (canonical === null) return true;
  if (
    canonical === "/admin" ||
    canonical.startsWith("/admin/") ||
    canonical === "/reference" ||
    canonical === "/open-api" ||
    canonical.startsWith("/open-api/") ||
    canonical === "/platform"
  ) {
    return true;
  }
  if (!canonical.startsWith("/platform/")) {
    return false;
  }
  return !(
    canonical.startsWith("/platform/widgets/api/") ||
    canonical.startsWith("/platform/account/") ||
    canonical === "/platform/branding" ||
    canonical === "/platform/login-methods" ||
    canonical === "/platform/sso/discover" ||
    canonical === "/platform/openapi/tenant.json"
  );
}

const PUBLIC_GET_ALIAS_TARGETS: Record<
  string,
  "/platform/branding" | "/platform/login-methods"
> = {
  "/api/platform/branding": "/platform/branding",
  "/api/platform/login-methods": "/platform/login-methods",
};

let publicCacheEpoch = 0;
const TRACKED_EDGE_CACHE_MAX_KEYS = 500;
const trackedEdgeCacheKeys = new Set<string>();

function trackEdgeCacheKey(cacheKeyReq: Request): void {
  if (trackedEdgeCacheKeys.size >= TRACKED_EDGE_CACHE_MAX_KEYS) {
    const oldest = trackedEdgeCacheKeys.values().next().value;
    if (oldest !== undefined) trackedEdgeCacheKeys.delete(oldest);
  }
  trackedEdgeCacheKeys.add(cacheKeyReq.url);
}

async function invalidateEdgePublicCaches(ctx?: ExecutionContext): Promise<void> {
  clearTenantResolverCache();
  publicCacheEpoch += 1;

  const cacheStorage = (globalThis as { caches?: { default?: Cache } }).caches;
  const defaultCache = cacheStorage?.default;
  if (!defaultCache || trackedEdgeCacheKeys.size === 0) {
    trackedEdgeCacheKeys.clear();
    return;
  }

  const urls = Array.from(trackedEdgeCacheKeys);
  trackedEdgeCacheKeys.clear();
  const deleteAll = Promise.allSettled(
    urls.map((keyUrl) => defaultCache.delete(new Request(keyUrl, { method: "GET" }))),
  );
  if (ctx && typeof ctx.waitUntil === "function") {
    ctx.waitUntil(deleteAll);
  }
  await deleteAll;
}

export default {
  async fetch(request: Request, env: Env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      const corsOrigin = matchAllowedCorsOrigin(request, env, url.origin);
      return withSecurityHeaders(
        Response.json({
          ok: true,
          service: "idp",
          version: APP_VERSION,
          buildVersion: BUILD_VERSION,
          displayVersion: DISPLAY_VERSION,
        }),
        false,
        corsOrigin,
      );
    }

    // 0. 基于 Host 与路径解析唯一用户池上下文（ADR-004）
    const resolved = await resolvePoolRoute(request, url, env);
    if (resolved.kind === "not_found") {
      if (request.method === "OPTIONS") {
        return withSecurityHeaders(new Response(null, { status: 403 }), false, null);
      }
      return withSecurityHeaders(
        Response.json(
          { error: "not_found", errorDescription: "域名或租户入口不存在" },
          { status: 404 },
        ),
        false,
        null,
      );
    }

    const { poolContext, effectivePathname, allowedCorsOrigins } = resolved;
    const canonicalPathname = canonicalizeSecurityPathname(effectivePathname);
    const isWidgetApiPath =
      canonicalPathname !== null && canonicalPathname.startsWith("/platform/widgets/api/");
    const corsExtraOrigins = isPlatformGovernanceOrDocPath(effectivePathname)
      ? undefined
      : allowedCorsOrigins;
    const corsOrigin = matchAllowedCorsOrigin(
      request,
      env,
      url.origin,
      corsExtraOrigins,
      { poolOnly: isWidgetApiPath },
    );

    if (request.method === "OPTIONS") {
      const preflight = handleCorsPreflight(
        request,
        env,
        url.origin,
        corsExtraOrigins,
        { poolOnly: isWidgetApiPath },
      );
      if (preflight) return withSecurityHeaders(preflight, false, null);
    }

    // 1. 最高优先级拦截全部用户端 / 内置 OAuth Client 管理端点及其编码/大小写/重复斜杠变体（FR-B55 / A-2）
    if (isForbiddenClientManagementPath(effectivePathname)) {
      return withSecurityHeaders(
        Response.json(
          { error: "forbidden", errorDescription: "客户端管理端点已禁用" },
          { status: 403 },
        ),
        false,
        corsOrigin,
      );
    }

    const effectiveUrl =
      effectivePathname === url.pathname
        ? url
        : (() => {
            const next = new URL(url.toString());
            next.pathname = effectivePathname;
            return next;
          })();
    const assetRequest =
      effectivePathname === url.pathname
        ? request
        : new Request(effectiveUrl.toString(), request);

    const rawCapabilities = resolveCapabilities(env);
    const effectivePoolCapabilities = resolveEffectiveCapabilities(
      rawCapabilities,
      poolContext.capabilities,
    );
    const capabilities = poolContext.passkeyEnabled
      ? effectivePoolCapabilities
      : { ...effectivePoolCapabilities, passkey: false };
    const envFingerprint = `${publicCacheEpoch}:${computePublicEnvFingerprint(env, capabilities)}`;

    // 1.5 租户域全套浏览器/iOS/PWA 静态图标与动态 /site.webmanifest 拦截（阻断静态回落平台绿锁与品牌泄漏）
    const tenantAssetPath = canonicalPathname ?? effectivePathname;
    if (
      poolContext.mode !== "platform" &&
      isTenantAssetPath(tenantAssetPath) &&
      (request.method === "GET" || request.method === "HEAD") &&
      validateEnv(env)
    ) {
      const assetRes = await handleTenantAssetRequest({
        method: request.method,
        pathname: tenantAssetPath,
        assetRequest,
        assets: env.ASSETS,
        allowHttpLocalhost: env.ENVIRONMENT === "dev",
        bootstrapContext: {
          env,
          poolContext,
          capabilities,
          allowedCorsOrigins: corsExtraOrigins,
          origin: url.origin,
          strippedPrefix: resolved.strippedPrefix,
          clientId: extractClientIdFromRequestUrl(url),
          envFingerprint,
          ctx,
          onCacheWrite: trackEdgeCacheKey,
        },
      });
      return withSecurityHeaders(assetRes, false, null);
    }

    // 2. 可插拔交互层静态托管 / 外部独立子域重定向（已剥离 /t/{tenant}[/{pool}] 前缀）
    const uiHandled = await handleUiHostingRequest(request, effectiveUrl, env, {
      allowAdmin: poolContext.mode === "platform",
      assetRequest,
    });
    if (uiHandled) {
      let response = uiHandled.response;
      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      if (
        uiHandled.kind === "portal_html" &&
        request.method === "GET" &&
        response.status === 200 &&
        contentType.includes("text/html") &&
        validateEnv(env)
      ) {
        const bootstrap = await resolveEdgePortalBootstrap({
          env,
          poolContext,
          capabilities,
          allowedCorsOrigins: corsExtraOrigins,
          origin: url.origin,
          strippedPrefix: resolved.strippedPrefix,
          clientId: extractClientIdFromRequestUrl(url),
          envFingerprint,
          ctx,
          onCacheWrite: trackEdgeCacheKey,
        });
        response = await injectBrandingIntoPortalHtml(response, {
          pathname: effectiveUrl.pathname,
          branding: bootstrap.branding,
          loginMethods: bootstrap.loginMethods,
          allowHttpLocalhost: env.ENVIRONMENT === "dev",
        });
      }
      return withSecurityHeaders(response, uiHandled.isHtml, null);
    }

    // 3. 危险端点 allowlist（FR-B46）与能力开关约束（兜底路径模式自动关闭 Passkey）
    //    同时将公开 GET /api/platform/branding 与 GET /api/platform/login-methods（含 /t/{tenant}[/{pool}]/api/platform/*）内部路由到 /platform/*
    const aliasTarget =
      request.method === "GET" ? (PUBLIC_GET_ALIAS_TARGETS[effectivePathname] ?? null) : null;
    const guardPathname = aliasTarget ?? effectivePathname;

    const guard = evaluateEndpointGuard(request.method, guardPathname, capabilities);
    if (!guard.allowed) {
      const description =
        guard.reason === "client_management_disabled"
          ? "客户端管理端点已禁用"
          : "接口不存在";
      return withSecurityHeaders(
        Response.json(
          { error: guard.error, errorDescription: description },
          { status: guard.status },
        ),
        false,
        corsOrigin,
      );
    }

    if (!validateEnv(env)) {
      return withSecurityHeaders(
        Response.json(
          { error: "internal_error", errorDescription: "服务配置异常" },
          { status: 500 },
        ),
        false,
        corsOrigin,
      );
    }

    const authRequest = aliasTarget
      ? (() => {
          const rewritten = new URL(url.toString());
          rewritten.pathname = `${resolved.strippedPrefix}${aliasTarget}`;
          return new Request(rewritten.toString(), request);
        })()
      : request;

    // 4. 公开只读元数据边缘缓存查询（跳过 D1 与 createAuth 初始化；命中后再按当前 Origin 附加 CORS）
    const publicCachePolicy = resolvePublicCachePolicy(
      request.method,
      aliasTarget ?? canonicalPathname,
      request,
    );
    const useEdgeCache = Boolean(publicCachePolicy && shouldUseEdgeCache(env));
    const publicCacheKey = publicCachePolicy
      ? buildPublicCacheKeyRequest({
          url,
          strippedPrefix: resolved.strippedPrefix,
          policy: publicCachePolicy,
          poolId: poolContext.poolId,
          poolMode: poolContext.mode,
          envFingerprint,
        })
      : null;

    if (useEdgeCache && publicCacheKey) {
      const cached = await matchEdgeCache(publicCacheKey);
      if (cached) {
        return withSecurityHeaders(cached, false, corsOrigin);
      }
    }

    // 5. OpenAPI 文档与 Schema（管理员全量 /reference & /open-api/generate-schema；租户裁剪 /platform/openapi/tenant.json）
    const auth = createAuth(env, {
      capabilities,
      poolContext,
      allowedCorsOrigins: corsExtraOrigins,
    });
    if (request.method === "GET" && effectivePathname === "/platform/openapi/tenant.json") {
      if (!capabilities.openAPI || !capabilities.governance) {
        return withSecurityHeaders(
          Response.json(
            { error: "not_found", errorDescription: "接口不存在" },
            { status: 404 },
          ),
          false,
          corsOrigin,
        );
      }
      const schemaUrl = new URL(url.toString());
      schemaUrl.pathname = `${resolved.strippedPrefix}/open-api/generate-schema`;
      const schemaResp = await auth.handler(new Request(schemaUrl.toString(), { method: "GET" }));
      if (schemaResp.status !== 200) {
        return withSecurityHeaders(schemaResp, false, corsOrigin);
      }
      try {
        const rawDoc = (await schemaResp.json()) as Record<string, unknown>;
        const tenantDoc = filterTenantOpenApiDocument(rawDoc, capabilities, poolContext);
        let tenantResp = Response.json(tenantDoc, { status: 200 });
        if (publicCachePolicy) {
          tenantResp = applyPublicCacheHeaders(tenantResp, publicCachePolicy);
          if (useEdgeCache && publicCacheKey) {
            trackEdgeCacheKey(publicCacheKey);
            storeInEdgeCache(publicCacheKey, tenantResp, ctx);
          }
        }
        return withSecurityHeaders(tenantResp, false, corsOrigin);
      } catch {
        return withSecurityHeaders(
          Response.json(
            { error: "internal_error", errorDescription: "生成租户 OpenAPI 文档失败" },
            { status: 500 },
          ),
          false,
          corsOrigin,
        );
      }
    }

    if (effectivePathname === "/reference" || effectivePathname === "/open-api/generate-schema") {
      if (poolContext.mode !== "platform") {
        return withSecurityHeaders(
          Response.json(
            { error: "forbidden", errorDescription: "仅平台管理员可访问 OpenAPI 接口文档" },
            { status: 403 },
          ),
          false,
          corsOrigin,
        );
      }
      const sess = await auth.api.getSession({ headers: request.headers }).catch(() => null);
      const roleTokens = String((sess?.user as { role?: string } | undefined)?.role ?? "")
        .split(",")
        .map((r) => r.trim().toLowerCase());
      const isAdminActor = roleTokens.some((r) =>
        ["super_admin", "admin", "operator", "auditor"].includes(r),
      );
      if (!sess || !isAdminActor) {
        return withSecurityHeaders(
          Response.json(
            { error: "forbidden", errorDescription: "仅平台管理员可访问 OpenAPI 接口文档" },
            { status: 403 },
          ),
          false,
          corsOrigin,
        );
      }

      const rawResponse = await auth.handler(request);
      if (
        effectivePathname === "/open-api/generate-schema" &&
        rawResponse.status === 200 &&
        (rawResponse.headers.get("content-type") ?? "").toLowerCase().includes("application/json")
      ) {
        try {
          const doc = (await rawResponse.clone().json()) as { paths?: Record<string, unknown> };
          if (doc && doc.paths && typeof doc.paths === "object") {
            const filteredPaths: Record<string, unknown> = {};
            for (const [pathKey, spec] of Object.entries(doc.paths)) {
              if (pathKey.startsWith("/platform") || pathKey.startsWith("/admin")) {
                continue;
              }
              filteredPaths[pathKey] = spec;
            }
            doc.paths = filteredPaths;
            const headers = new Headers(rawResponse.headers);
            headers.delete("content-length");
            return withSecurityHeaders(
              new Response(JSON.stringify(doc), {
                status: rawResponse.status,
                statusText: rawResponse.statusText,
                headers,
              }),
              false,
              corsOrigin,
            );
          }
        } catch {
          // fall through to rawResponse
        }
      }
      return withSecurityHeaders(rawResponse, false, corsOrigin);
    }

    // 6. Better Auth 统一分发已通过 allowlist 校验的认证端点、/oauth2/* 与 discovery
    try {
      let response = await auth.handler(authRequest);
      if (
        request.method !== "GET" &&
        request.method !== "HEAD" &&
        response.status < 400 &&
        isPlatformGovernanceOrDocPath(effectivePathname)
      ) {
        await invalidateEdgePublicCaches(ctx);
      }
      if (publicCachePolicy) {
        response = applyPublicCacheHeaders(response, publicCachePolicy);
        if (useEdgeCache && publicCacheKey) {
          trackEdgeCacheKey(publicCacheKey);
          storeInEdgeCache(publicCacheKey, response, ctx);
        }
      }
      return withSecurityHeaders(response, false, corsOrigin);
    } catch (err) {
      if (err && typeof err === "object") {
        const apiErr = err as { statusCode?: unknown; status?: unknown; body?: unknown; message?: unknown };
        const status =
          typeof apiErr.statusCode === "number"
            ? apiErr.statusCode
            : typeof apiErr.status === "number"
              ? apiErr.status
              : 500;
        if (status >= 400 && status < 600) {
          const payload =
            apiErr.body && typeof apiErr.body === "object"
              ? apiErr.body
              : status >= 500
                ? { error: "internal_error", errorDescription: "服务内部错误" }
                : {
                    error: "request_failed",
                    errorDescription:
                      typeof apiErr.message === "string" ? apiErr.message : "请求处理失败",
                  };
          return withSecurityHeaders(Response.json(payload, { status }), false, corsOrigin);
        }
      }
      throw err;
    }
  },

  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    if (!validateEnv(env)) return;
    const isProdLike = env.ENVIRONMENT === "prod" || env.ENVIRONMENT === "staging";
    const job = runScheduledMaintenance(env, {
      nowMs: controller?.scheduledTime ?? Date.now(),
      respectScheduleCadence: isProdLike,
    });
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(job);
    }
    await job;
  },
};

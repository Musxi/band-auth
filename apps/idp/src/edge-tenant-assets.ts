/**
 * 边缘租户全套静态资产拦截、动态 Manifest 与 Bootstrap 公开缓存加载器。
 *
 * 职责：
 * 1. P1-3：在租户域拦截全部浏览器/iOS/PWA 静态图标探测路径及 /site.webmanifest，彻底消除平台品牌与绿锁泄漏
 * 2. P1-4：将提取到的 clientId 构造为规范 GET 键查询/写入 Cloudflare caches.default；双命中时零 createAuth 零查 D1
 * 3. HEAD 请求图标复用 GET 键查/写缓存，最终剥离响应体返回 HEAD 响应
 */
import {
  DEFAULT_APP_NAME,
  TENANT_FALLBACK_PRIMARY_FG_LIGHT,
  TENANT_FALLBACK_PRIMARY_LIGHT,
  buildBrandMonogramSvg,
  resolveEffectiveBrandIdentity,
  type BrandingResponseDto,
  type PoolContext,
  type PublicLoginMethodsResponse,
} from "@idp/contracts";
import { createAuth, type AuthEnv, type PlatformCapabilities } from "@idp/auth";
import {
  resolveEdgeFavicon,
  type EdgePortalBootstrapPayload,
} from "./html-branding-injector.ts";
import {
  applyPublicCacheHeaders,
  buildPublicCacheKeyRequest,
  matchEdgeCache,
  resolvePublicCachePolicy,
  shouldUseEdgeCache,
  storeInEdgeCache,
  storePublicAssetInEdgeCache,
  type PublicCachePolicy,
} from "./public-cache.ts";

export const TENANT_MANIFEST_PATH = "/site.webmanifest";

const TENANT_ICON_ASSET_PATHS = new Set<string>([
  "/favicon.ico",
  "/favicon.svg",
  "/favicon-16.png",
  "/favicon-32.png",
  "/favicon-48.png",
  "/favicon-16x16.png",
  "/favicon-32x32.png",
  "/apple-touch-icon.png",
  "/icon-192.png",
  "/icon-512.png",
  "/maskable-512.png",
]);

export interface EdgeAssetWorkerEnv extends AuthEnv {
  ENVIRONMENT: "dev" | "staging" | "prod";
  ASSETS?: Fetcher;
}

export interface EdgeBootstrapContext {
  env: EdgeAssetWorkerEnv;
  poolContext: PoolContext;
  capabilities: PlatformCapabilities;
  allowedCorsOrigins?: readonly string[];
  origin: string;
  strippedPrefix: string;
  clientId: string | null;
  envFingerprint: string;
  ctx?: ExecutionContext;
  onCacheWrite?: (cacheKeyReq: Request) => void;
}

export function isTenantAssetPath(pathname: string | null): boolean {
  if (!pathname) return false;
  return pathname === TENANT_MANIFEST_PATH || TENANT_ICON_ASSET_PATHS.has(pathname);
}

function createLazyAuthFactory(context: EdgeBootstrapContext): () => { handler: (req: Request) => Promise<Response> } {
  let instance: { handler: (req: Request) => Promise<Response> } | null = null;
  return () => {
    if (!instance) {
      instance = createAuth(context.env, {
        capabilities: context.capabilities,
        poolContext: context.poolContext,
        allowedCorsOrigins: context.allowedCorsOrigins,
      });
    }
    return instance;
  };
}

/**
 * 复用 public-cache.ts 查询并写入公开 JSON 端点的 caches.default 缓存：
 * - 命中缓存时完全跳过 createAuth 实例化与 D1 查询；
 * - 未命中时先调用 applyPublicCacheHeaders 覆写内部 Cache-Control: no-store 为 public，再写入缓存。
 */
async function fetchCachedPublicJson<T>(params: {
  canonicalPath: "/platform/branding" | "/platform/login-methods";
  clientId: string | null;
  context: EdgeBootstrapContext;
  getAuth: () => { handler: (req: Request) => Promise<Response> };
}): Promise<T | null> {
  const { canonicalPath, clientId, context, getAuth } = params;
  const canonicalUrl = new URL(`${context.origin}${context.strippedPrefix}${canonicalPath}`);
  if (clientId) {
    canonicalUrl.searchParams.set("client_id", clientId);
  }
  const canonicalReq = new Request(canonicalUrl.toString(), {
    method: "GET",
    headers: { Accept: "application/json" },
  });

  const policy = resolvePublicCachePolicy("GET", canonicalPath, canonicalReq);
  const useEdgeCache = Boolean(policy && shouldUseEdgeCache(context.env));
  const cacheKeyReq =
    policy && useEdgeCache
      ? buildPublicCacheKeyRequest({
          url: canonicalUrl,
          strippedPrefix: context.strippedPrefix,
          policy,
          poolId: context.poolContext.poolId,
          poolMode: context.poolContext.mode,
          envFingerprint: context.envFingerprint,
        })
      : null;

  if (useEdgeCache && cacheKeyReq) {
    const cached = await matchEdgeCache(cacheKeyReq);
    if (cached && cached.status === 200) {
      const cachedCt = (cached.headers.get("content-type") ?? "").toLowerCase();
      if (cachedCt.includes("application/json")) {
        try {
          return (await cached.json()) as T;
        } catch {
          // 缓存 JSON 解析失败时忽略脏缓存并回退回源
        }
      }
    }
  }

  try {
    const auth = getAuth();
    const rawRes = await auth.handler(canonicalReq);
    if (rawRes.status !== 200) {
      await rawRes.body?.cancel().catch(() => undefined);
      return null;
    }
    const ct = (rawRes.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.includes("application/json")) {
      await rawRes.body?.cancel().catch(() => undefined);
      return null;
    }

    const bodyText = await rawRes.text();
    const parsed = JSON.parse(bodyText) as T;

    if (useEdgeCache && cacheKeyReq && policy) {
      const writableBase = new Response(bodyText, {
        status: rawRes.status,
        statusText: rawRes.statusText,
        headers: new Headers(rawRes.headers),
      });
      writableBase.headers.delete("content-length");
      // 务必先覆写内部 Cache-Control: no-store 为 public，否则 caches.default.put 会拒存
      const cachedRes = applyPublicCacheHeaders(writableBase, policy);
      const isSafeToStore =
        !cachedRes.headers.has("set-cookie") &&
        cachedRes.headers.get("x-idp-cacheable") !== "0" &&
        (cachedRes.headers.get("cache-control") ?? "").toLowerCase().includes("public");
      if (isSafeToStore) {
        context.onCacheWrite?.(cacheKeyReq);
        storeInEdgeCache(cacheKeyReq, cachedRes, context.ctx);
      }
    }

    return parsed;
  } catch {
    // 内部读取或 JSON 解析失败时静默降级为 null，避免阻断首包渲染
    return null;
  }
}

async function resolveCachedBranding(
  context: EdgeBootstrapContext,
  getAuth: () => { handler: (req: Request) => Promise<Response> },
): Promise<BrandingResponseDto | null> {
  let branding = await fetchCachedPublicJson<BrandingResponseDto>({
    canonicalPath: "/platform/branding",
    clientId: context.clientId,
    context,
    getAuth,
  });
  if (context.clientId && !branding) {
    branding = await fetchCachedPublicJson<BrandingResponseDto>({
      canonicalPath: "/platform/branding",
      clientId: null,
      context,
      getAuth,
    });
  }
  return branding;
}

/** 复用缓存读取当前入口的有效品牌与公开登录方式；双命中时零 createAuth / D1 开销 */
export async function resolveEdgePortalBootstrap(
  context: EdgeBootstrapContext,
): Promise<EdgePortalBootstrapPayload> {
  const getAuth = createLazyAuthFactory(context);

  let [branding, loginMethods] = await Promise.all([
    fetchCachedPublicJson<BrandingResponseDto>({
      canonicalPath: "/platform/branding",
      clientId: context.clientId,
      context,
      getAuth,
    }),
    fetchCachedPublicJson<PublicLoginMethodsResponse>({
      canonicalPath: "/platform/login-methods",
      clientId: context.clientId,
      context,
      getAuth,
    }),
  ]);

  // client_id 不存在或跨池时并行回退至当前池级配置，防止页面丢失白标或崩溃
  if (context.clientId && (!branding || !loginMethods)) {
    const [fallbackBranding, fallbackLoginMethods] = await Promise.all([
      branding
        ? Promise.resolve(branding)
        : fetchCachedPublicJson<BrandingResponseDto>({
            canonicalPath: "/platform/branding",
            clientId: null,
            context,
            getAuth,
          }),
      loginMethods
        ? Promise.resolve(loginMethods)
        : fetchCachedPublicJson<PublicLoginMethodsResponse>({
            canonicalPath: "/platform/login-methods",
            clientId: null,
            context,
            getAuth,
          }),
    ]);
    branding = fallbackBranding;
    loginMethods = fallbackLoginMethods;
  }

  return { branding, loginMethods };
}

function buildTenantManifestResponse(params: {
  branding: BrandingResponseDto | null;
  poolContext: PoolContext;
  strippedPrefix: string;
  allowHttpLocalhost: boolean;
}): Response {
  const { branding, poolContext, strippedPrefix, allowHttpLocalhost } = params;
  const isDark = branding?.branding.darkMode === "dark";
  const identity = branding
    ? resolveEffectiveBrandIdentity({
        branding: branding.branding,
        siteDisplayName: branding.client?.displayName,
        tenantSlug: branding.tenantSlug,
        fallbackAppName: DEFAULT_APP_NAME,
        isDark,
      })
    : null;

  const brandName = branding
    ? branding.branding.hidePlatformBrand === false && !branding.branding.brandName?.trim()
      ? branding.client?.displayName?.trim() || branding.tenantSlug || "认证中心"
      : identity!.brandName
    : poolContext.brandName?.trim() || poolContext.tenantSlug || "认证中心";

  const themeColor = identity?.primaryColor || TENANT_FALLBACK_PRIMARY_LIGHT;
  const backgroundColor = isDark ? "#070C17" : "#F3F5F9";
  const favicon = resolveEdgeFavicon(branding, allowHttpLocalhost);
  const icons =
    favicon.kind === "url"
      ? [
          {
            src: favicon.href,
            sizes: "any",
            ...(favicon.type ? { type: favicon.type } : {}),
          },
        ]
      : [
          {
            src: `${strippedPrefix}/favicon.svg`,
            sizes: "any",
            type: "image/svg+xml",
          },
        ];

  const manifest = {
    name: brandName,
    short_name: brandName,
    icons,
    theme_color: themeColor,
    background_color: backgroundColor,
    display: "standalone",
  };

  return new Response(JSON.stringify(manifest, null, 2), {
    status: 200,
    headers: {
      "Content-Type": "application/manifest+json; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}

async function fetchPlatformStaticIcon(
  assets: Fetcher | undefined,
  assetRequest: Request,
): Promise<Response> {
  if (!assets) {
    return Response.json({ error: "not_found", errorDescription: "图标资源不存在" }, { status: 404 });
  }
  const cleanHeaders = new Headers(assetRequest.headers);
  cleanHeaders.delete("if-none-match");
  cleanHeaders.delete("if-modified-since");

  const assetRes = await assets.fetch(
    new Request(assetRequest.url, {
      method: "GET",
      headers: cleanHeaders,
    }),
  );
  const ct = (assetRes.headers.get("content-type") ?? "").toLowerCase();
  if (assetRes.status !== 200 || ct.includes("text/html")) {
    await assetRes.body?.cancel().catch(() => undefined);
    return Response.json({ error: "not_found", errorDescription: "图标资源不存在" }, { status: 404 });
  }

  const headers = new Headers(assetRes.headers);
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(assetRes.body, {
    status: 200,
    headers,
  });
}

async function toHeadResponseIfNeeded(response: Response, method: string): Promise<Response> {
  if (method !== "HEAD") return response;
  await response.body?.cancel().catch(() => undefined);
  return new Response(null, {
    status: response.status,
    statusText: response.statusText,
    headers: new Headers(response.headers),
  });
}

/**
 * 租户域拦截 GET/HEAD 全套浏览器/iOS/PWA 静态图标与 /site.webmanifest：
 * - HEAD 请求复用 GET 缓存键查/写缓存，最终剥离响应体返回；
 * - 命中自定义图标返回 302；hidePlatformBrand=false 回退静态 ASSETS 平台图标；否则返回租户首字母主色 SVG。
 */
export async function handleTenantAssetRequest(params: {
  method: string;
  pathname: string;
  assetRequest: Request;
  assets?: Fetcher;
  allowHttpLocalhost: boolean;
  bootstrapContext: EdgeBootstrapContext;
}): Promise<Response> {
  const { method, pathname, assetRequest, assets, allowHttpLocalhost, bootstrapContext } = params;
  const useEdgeCache = shouldUseEdgeCache(bootstrapContext.env);
  let assetCacheKeyReq: Request | null = null;

  if (useEdgeCache) {
    const assetUrl = new URL(`${bootstrapContext.origin}${bootstrapContext.strippedPrefix}${pathname}`);
    if (bootstrapContext.clientId) {
      assetUrl.searchParams.set("client_id", bootstrapContext.clientId);
    }
    const assetPolicy: PublicCachePolicy = {
      canonicalPath: pathname,
      maxAge: 300,
      sMaxAge: 300,
      swr: 300,
      varyByClientId: true,
    };
    assetCacheKeyReq = buildPublicCacheKeyRequest({
      url: assetUrl,
      strippedPrefix: bootstrapContext.strippedPrefix,
      policy: assetPolicy,
      poolId: bootstrapContext.poolContext.poolId,
      poolMode: bootstrapContext.poolContext.mode,
      envFingerprint: bootstrapContext.envFingerprint,
    });
    const hit = await matchEdgeCache(assetCacheKeyReq);
    if (hit) {
      return toHeadResponseIfNeeded(hit, method);
    }
  }

  const getAuth = createLazyAuthFactory(bootstrapContext);
  const branding = await resolveCachedBranding(bootstrapContext, getAuth);

  let response: Response;
  if (pathname === TENANT_MANIFEST_PATH) {
    response = buildTenantManifestResponse({
      branding,
      poolContext: bootstrapContext.poolContext,
      strippedPrefix: bootstrapContext.strippedPrefix,
      allowHttpLocalhost,
    });
  } else {
    const favicon = resolveEdgeFavicon(branding, allowHttpLocalhost);
    if (favicon.kind === "url") {
      response = new Response(null, {
        status: 302,
        headers: {
          Location: favicon.href,
          "Cache-Control": "public, max-age=300",
        },
      });
    } else if (favicon.kind === "platform") {
      response = await fetchPlatformStaticIcon(assets, assetRequest);
    } else {
      const svg =
        favicon.svg ??
        buildBrandMonogramSvg({
          initial: "A",
          bgColor: TENANT_FALLBACK_PRIMARY_LIGHT,
          fgColor: TENANT_FALLBACK_PRIMARY_FG_LIGHT,
        });
      response = new Response(svg, {
        status: 200,
        headers: {
          "Content-Type": "image/svg+xml; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        },
      });
    }
  }

  if (useEdgeCache && assetCacheKeyReq && (response.status === 200 || response.status === 302)) {
    bootstrapContext.onCacheWrite?.(assetCacheKeyReq);
    storePublicAssetInEdgeCache(assetCacheKeyReq, response, bootstrapContext.ctx);
  }

  return toHeadResponseIfNeeded(response, method);
}

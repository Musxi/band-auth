/**
 * 应用级自建 UI（loginUiMode = "custom"）安全重定向与动态信任源解析（ADR-004 Phase 3）。
 *
 * 核心职责：
 * 1. 当 OIDC /oauth2/authorize（或 /oauth2/continue、登录续跳）需要跳往默认托管登录页（/login）
 *    或账户页（/account）时，按 client_id + 当前 poolContext.poolId 查询 cidTenantSite：
 *    - 仅当站点属于当前池且处于 active 状态，且经 @idp/contracts / @idp/governance 安全校验合法时，
 *      改写重定向目标为 customLoginUrl（loginUiMode === "custom"）或 customAccountUrl；
 *    - 保留全部原始签名 OAuth query 参数（client_id、redirect_uri、ba_param、sig 等），
 *      确保后续 POST /oauth2/continue 或回跳 /oauth2/authorize 可通过完整验签闭环；
 *    - 校验失败或未配置时安全回退平台托管页面，杜绝开放重定向与跨池泄露。
 * 2. 为 Better Auth 提供按当前用户池动态聚合的安全 trustedOrigins（站点 allowedCorsOrigins +
 *    customLoginUrl/customAccountUrl 源），确保同根子域跨站携 Cookie 调用 /oauth2/continue
 *    与 Experience/Account API 正常通过 Origin 校验。
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { createAuthMiddleware } from "@better-auth/core/api";
import { APIError } from "@better-auth/core/error";
import {
  isLocalhostHostname,
  isPrivateOrReservedHost,
  normalizeTrustedOrigin,
  type PoolContext,
  type SiteUiConfigInfo,
} from "@idp/contracts";
import { resolveSafeSiteUiInfo } from "@idp/governance";

export interface CustomUiRedirectAdapter {
  findOne<T = Record<string, unknown>>(query: {
    model: string;
    where: Array<{ field: string; value: unknown }>;
  }): Promise<T | null>;
}

interface SiteUiRow {
  id: string;
  poolId?: string | null;
  status?: string | null;
  deletedAt?: Date | string | null;
  loginUiMode?: string | null;
  customLoginUrl?: string | null;
  customAccountUrl?: string | null;
  accountUiMode?: string | null;
  siteUrl?: string | null;
  allowedCorsOriginsJson?: string | null;
}

const REDIRECT_AFTER_EXACT_PATHS = new Set([
  "/oauth2/authorize",
  "/oauth2/continue",
  "/oauth2/consent",
]);

const REDIRECT_AFTER_PREFIXES = [
  "/sign-in/",
  "/sign-up/",
  "/email-otp/",
  "/phone-number/",
  "/passkey/",
  "/two-factor/",
  "/magic-link/",
  "/callback/",
] as const;

function stripTrailingSlash(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  return pathname.replace(/\/+$/, "") || "/";
}

function parseSafeJsonArray(raw: unknown): string[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

/**
 * 校验并提取合法的前端页面 Origin（双重兜底 @idp/contracts 私有地址/保留后缀与 HTTPS 策略）。
 */
export function extractSafeUiOrigin(
  rawUrl: string | null | undefined,
  allowHttpLocalhost: boolean,
): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.startsWith("//") || /[\x00-\x1f\x7f\s]/.test(trimmed)) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password || parsed.hash) return null;
  const isLocal = isLocalhostHostname(parsed.hostname);
  const isPrivate = isPrivateOrReservedHost(parsed.hostname);
  if (parsed.protocol === "https:") {
    if (isPrivate && !(allowHttpLocalhost && isLocal)) return null;
    return parsed.origin;
  }
  if (parsed.protocol === "http:" && allowHttpLocalhost && isLocal) {
    return parsed.origin;
  }
  return null;
}

/**
 * 动态聚合当前用户池下活跃站点登记的安全可信 Origin（供 Better Auth originCheckMiddleware 与
 * /platform/account/* 同根子域写来源复核使用）。
 */
export async function resolvePoolDynamicOrigins(params: {
  db?: D1Database;
  poolContext: PoolContext;
  environment: "dev" | "staging" | "prod";
  baseOrigins: readonly string[];
  extraCorsOrigins?: readonly string[];
}): Promise<string[]> {
  const allowHttpLocalhost = params.environment === "dev";
  const origins = new Set<string>(params.baseOrigins);

  for (const extra of params.extraCorsOrigins ?? []) {
    const valid = normalizeTrustedOrigin(extra, params.environment);
    if (valid) origins.add(valid);
  }

  if (params.db && typeof params.db.prepare === "function") {
    try {
      const { results } = await params.db
        .prepare(
          `SELECT "customLoginUrl", "customAccountUrl", "allowedCorsOriginsJson"
           FROM "cidTenantSite"
           WHERE "poolId" = ? AND "status" = 'active' AND "deletedAt" IS NULL
           LIMIT 100`,
        )
        .bind(params.poolContext.poolId)
        .all<{
          customLoginUrl: string | null;
          customAccountUrl: string | null;
          allowedCorsOriginsJson: string | null;
        }>();

      for (const row of results ?? []) {
        for (const rawCors of parseSafeJsonArray(row.allowedCorsOriginsJson)) {
          const validCors = normalizeTrustedOrigin(rawCors, params.environment);
          if (validCors) origins.add(validCors);
        }
        const loginOrigin = extractSafeUiOrigin(row.customLoginUrl, allowHttpLocalhost);
        if (loginOrigin) origins.add(loginOrigin);
        const accountOrigin = extractSafeUiOrigin(row.customAccountUrl, allowHttpLocalhost);
        if (accountOrigin) origins.add(accountOrigin);
      }
    } catch {
      // 表尚未迁移或测试使用内存 Mock DB 时保持基础 origins
    }
  }

  return Array.from(origins);
}

/**
 * 从认证适配器查询并安全校验站点自定义 UI 配置（强制限制同用户池 + active 状态 + URL 安全守卫）。
 */
export async function resolveSafeSiteCustomUi(
  adapter: CustomUiRedirectAdapter,
  clientId: string,
  poolContext: PoolContext,
  allowHttpLocalhost: boolean,
): Promise<SiteUiConfigInfo | null> {
  const cleanClientId = clientId.trim();
  if (!cleanClientId) return null;

  const site = await adapter.findOne<SiteUiRow>({
    model: "cidTenantSite",
    where: [{ field: "clientId", value: cleanClientId }],
  });
  if (!site || site.deletedAt || (site.status && site.status !== "active")) {
    return null;
  }
  // 严格池隔离：绝不读取其他用户池或未绑定池归属的站点配置
  if (!site.poolId || site.poolId !== poolContext.poolId) {
    return null;
  }

  const safeUi = resolveSafeSiteUiInfo(site, allowHttpLocalhost);
  return {
    mode: safeUi.mode,
    customLoginUrl:
      safeUi.customLoginUrl && extractSafeUiOrigin(safeUi.customLoginUrl, allowHttpLocalhost)
        ? safeUi.customLoginUrl
        : null,
    customAccountUrl:
      safeUi.customAccountUrl && extractSafeUiOrigin(safeUi.customAccountUrl, allowHttpLocalhost)
        ? safeUi.customAccountUrl
        : null,
    accountMode: safeUi.accountMode,
    siteUrl:
      safeUi.siteUrl && extractSafeUiOrigin(safeUi.siteUrl, allowHttpLocalhost)
        ? safeUi.siteUrl
        : null,
  };
}

/**
 * 将原有签名 OAuth query 参数无损透传到租户自建目标 URL（保留多值参数如 ba_param 与签名 sig）。
 */
export function buildCustomUiRedirectUrl(
  targetBaseUrl: string,
  originalRedirectUrl: URL,
  allowHttpLocalhost: boolean,
): string | null {
  if (!extractSafeUiOrigin(targetBaseUrl, allowHttpLocalhost)) {
    return null;
  }
  let nextUrl: URL;
  try {
    nextUrl = new URL(targetBaseUrl);
  } catch {
    return null;
  }
  nextUrl.hash = "";

  const oauthKeys = new Set<string>();
  for (const [key] of originalRedirectUrl.searchParams.entries()) {
    oauthKeys.add(key);
  }
  for (const key of oauthKeys) {
    nextUrl.searchParams.delete(key);
  }
  for (const [key, value] of originalRedirectUrl.searchParams.entries()) {
    nextUrl.searchParams.append(key, value);
  }
  const rawSignedQuery = originalRedirectUrl.searchParams.toString();
  if (rawSignedQuery && originalRedirectUrl.searchParams.has("sig")) {
    nextUrl.searchParams.set("oauth_query", rawSignedQuery);
  }
  return nextUrl.toString();
}

/**
 * 规范化前端传回的 oauth_query：
 * - 若调用方把 ?oauth_query=<encoded> 整体原样回传，解包内层签名串（仍交由 oauthProvider 严格验签）；
 * - 若 customLoginUrl 本身带有额外静态 query 参数（未列入 ba_param），按官方 buildSignedOAuthQuery 规则
 *   只保留 sig、ba_param 及被签名列表声明的参数，避免额外参数干扰 HMAC 校验。
 */
export function normalizeIncomingOAuthQuery(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  let cleaned = raw.trim().replace(/^\?/, "");
  if (!cleaned) return undefined;

  let params = new URLSearchParams(cleaned);
  const nested = params.get("oauth_query");
  if (!params.has("sig") && nested) {
    cleaned = nested.trim().replace(/^\?/, "");
    params = new URLSearchParams(cleaned);
  }

  if (!params.has("sig")) {
    return cleaned;
  }
  const signedNames = params.getAll("ba_param");
  if (signedNames.length === 0) {
    return cleaned;
  }

  const allowedSet = new Set(signedNames);
  let hasExtraUnsignedParam = false;
  for (const [key] of params.entries()) {
    if (key !== "sig" && key !== "ba_param" && !allowedSet.has(key)) {
      hasExtraUnsignedParam = true;
      break;
    }
  }
  if (!hasExtraUnsignedParam) {
    return cleaned;
  }

  const filtered = new URLSearchParams();
  for (const [key, value] of params.entries()) {
    if (key === "sig" || key === "ba_param" || allowedSet.has(key)) {
      filtered.append(key, value);
    }
  }
  return filtered.toString();
}

function isSameUrlTarget(a: URL, b: URL): boolean {
  return (
    a.origin === b.origin &&
    stripTrailingSlash(a.pathname) === stripTrailingSlash(b.pathname)
  );
}

function resolveClientIdFromContext(
  parsedLocation: URL,
  request: Request | undefined,
  body: unknown,
): string {
  const fromTarget = parsedLocation.searchParams.get("client_id")?.trim();
  if (fromTarget) return fromTarget;

  if (body && typeof body === "object" && !Array.isArray(body)) {
    const rec = body as Record<string, unknown>;
    if (typeof rec.clientId === "string" && rec.clientId.trim()) return rec.clientId.trim();
    if (typeof rec.client_id === "string" && rec.client_id.trim()) return rec.client_id.trim();
    if (typeof rec.oauth_query === "string" && rec.oauth_query.trim()) {
      const oauthParams = new URLSearchParams(rec.oauth_query.trim().replace(/^\?/, ""));
      const fromOAuthQuery = oauthParams.get("client_id")?.trim();
      if (fromOAuthQuery) return fromOAuthQuery;
    }
  }

  if (request) {
    try {
      const reqUrl = new URL(request.url);
      const fromReqQuery =
        reqUrl.searchParams.get("client_id")?.trim() ||
        reqUrl.searchParams.get("clientId")?.trim();
      if (fromReqQuery) return fromReqQuery;
    } catch {
      // ignore invalid request url
    }
    const fromHeader = request.headers.get("x-idp-client-id")?.trim();
    if (fromHeader) return fromHeader;
  }

  return "";
}

/**
 * 排在 oauthProvider 之前：规范化 oauth_query 并在 /oauth2/continue 缺省动作标志时补全 selected=true。
 */
export function buildOAuthQueryPreprocessPlugin(): BetterAuthPlugin {
  return {
    id: "custom-ui-oauth-preprocess",
    hooks: {
      before: [
        {
          matcher: (ctx) =>
            Boolean(
              ctx.body &&
                typeof ctx.body === "object" &&
                !Array.isArray(ctx.body) &&
                ("oauth_query" in ctx.body || ctx.path === "/oauth2/continue"),
            ),
          handler: createAuthMiddleware(async (ctx) => {
            const body = ctx.body as Record<string, unknown> | undefined;
            if (!body || typeof body !== "object" || Array.isArray(body)) return;

            if (typeof body.oauth_query === "string") {
              const normalized = normalizeIncomingOAuthQuery(body.oauth_query);
              if (normalized) {
                body.oauth_query = normalized;
              }
            }

            if (
              ctx.path === "/oauth2/continue" &&
              typeof body.oauth_query === "string" &&
              body.oauth_query.length > 0 &&
              body.selected === undefined &&
              body.created === undefined &&
              body.postLogin === undefined
            ) {
              body.selected = true;
            }
          }),
        },
      ],
    },
  };
}

/**
 * 排在 oauthProvider 与 governancePlugin 之后：
 * 当 /oauth2/authorize、/oauth2/continue 或携带 oauth_query 的认证请求产生重定向向平台默认
 * /login 或 /account 时，按所属用户池与站点配置安全切换为 customLoginUrl / customAccountUrl。
 */
export type CustomUiRedirectSiteConfig = Pick<
  SiteUiConfigInfo,
  "mode" | "customLoginUrl" | "customAccountUrl" | "accountMode"
>;

/**
 * 计算默认托管 /login 或 /account 是否应改写为站点自定义页面：
 * 登录改写要求 loginUiMode=custom，账号改写要求 accountUiMode=custom（embedded/hosted 保持托管页）。
 */
export function resolveCustomUiRedirectTarget(params: {
  siteUi: CustomUiRedirectSiteConfig;
  isDefaultLoginTarget: boolean;
  isDefaultAccountTarget: boolean;
}): string | null {
  const { siteUi, isDefaultLoginTarget, isDefaultAccountTarget } = params;
  if (isDefaultLoginTarget && siteUi.mode === "custom" && siteUi.customLoginUrl) {
    return siteUi.customLoginUrl;
  }
  if (isDefaultAccountTarget && siteUi.accountMode === "custom" && siteUi.customAccountUrl) {
    return siteUi.customAccountUrl;
  }
  return null;
}

export function buildCustomUiRedirectPlugin(params: {
  poolContext: PoolContext;
  defaultLoginPage: string;
  defaultAccountPage: string;
  poolBaseUrlWithPath: string;
  allowHttpLocalhost: boolean;
}): BetterAuthPlugin {
  const defaultLoginUrl = new URL(params.defaultLoginPage, params.poolBaseUrlWithPath);
  const defaultAccountUrl = new URL(params.defaultAccountPage, params.poolBaseUrlWithPath);

  return {
    id: "custom-ui-redirect",
    hooks: {
      after: [
        {
          matcher: (ctx) => {
            if (!ctx.path) return false;
            if (REDIRECT_AFTER_EXACT_PATHS.has(ctx.path)) return true;
            return REDIRECT_AFTER_PREFIXES.some((prefix) => ctx.path!.startsWith(prefix));
          },
          handler: createAuthMiddleware(async (ctx) => {
            const returned = ctx.context.returned;
            let redirectMode: "json" | "response" | "header" | null = null;
            let rawLocation = "";

            if (
              returned &&
              !(returned instanceof Response) &&
              typeof returned === "object" &&
              !Array.isArray(returned) &&
              "redirect" in returned &&
              (returned as { redirect?: unknown }).redirect === true &&
              typeof (returned as { url?: unknown }).url === "string"
            ) {
              redirectMode = "json";
              rawLocation = String((returned as { url?: unknown }).url);
            } else if (
              returned instanceof Response &&
              returned.status >= 300 &&
              returned.status < 400
            ) {
              rawLocation = returned.headers.get("location") ?? "";
              if (rawLocation) redirectMode = "response";
            } else {
              const headerLoc = ctx.context.responseHeaders?.get("location") ?? "";
              if (headerLoc) {
                rawLocation = headerLoc;
                redirectMode = "header";
              }
            }

            if (!redirectMode || !rawLocation) return;

            let parsedLocation: URL;
            try {
              parsedLocation = new URL(rawLocation, params.poolBaseUrlWithPath);
            } catch {
              return;
            }

            const isDefaultLoginTarget = isSameUrlTarget(parsedLocation, defaultLoginUrl);
            const isDefaultAccountTarget = isSameUrlTarget(parsedLocation, defaultAccountUrl);
            if (!isDefaultLoginTarget && !isDefaultAccountTarget) {
              return;
            }

            const clientId = resolveClientIdFromContext(parsedLocation, ctx.request, ctx.body);
            if (!clientId) return;

            const adapter = ctx.context.adapter as unknown as CustomUiRedirectAdapter | undefined;
            if (!adapter || typeof adapter.findOne !== "function") return;

            const siteUi = await resolveSafeSiteCustomUi(
              adapter,
              clientId,
              params.poolContext,
              params.allowHttpLocalhost,
            );
            if (!siteUi) return;

            const targetBaseUrl = resolveCustomUiRedirectTarget({
              siteUi,
              isDefaultLoginTarget,
              isDefaultAccountTarget,
            });
            if (!targetBaseUrl) return;

            // 防止自定义页面错误地配回自身托管页导致 302 死循环
            try {
              const parsedTarget = new URL(targetBaseUrl);
              if (
                isDefaultLoginTarget &&
                isSameUrlTarget(parsedTarget, defaultLoginUrl)
              ) {
                return;
              }
              if (
                isDefaultAccountTarget &&
                isSameUrlTarget(parsedTarget, defaultAccountUrl)
              ) {
                return;
              }
            } catch {
              return;
            }

            const rewrittenUrl = buildCustomUiRedirectUrl(
              targetBaseUrl,
              parsedLocation,
              params.allowHttpLocalhost,
            );
            if (!rewrittenUrl) return;

            if (redirectMode === "json") {
              return {
                ...(returned as Record<string, unknown>),
                redirect: true,
                url: rewrittenUrl,
              };
            }

            if (redirectMode === "response" && returned instanceof Response) {
              const nextHeaders = new Headers(returned.headers);
              nextHeaders.set("location", rewrittenUrl);
              return new Response(returned.body, {
                status: returned.status,
                statusText: returned.statusText,
                headers: nextHeaders,
              });
            }

            ctx.context.responseHeaders?.set("location", rewrittenUrl);
            const returnedHeaders =
              returned && typeof returned === "object" && "headers" in returned
                ? (returned as { headers?: unknown }).headers
                : undefined;
            if (returnedHeaders instanceof Headers) {
              returnedHeaders.set("location", rewrittenUrl);
            } else if (returned instanceof APIError && returned.headers) {
              const nextHeaders = new Headers(returned.headers);
              nextHeaders.set("location", rewrittenUrl);
              returned.headers = nextHeaders;
            }
          }),
        },
      ],
    },
  };
}

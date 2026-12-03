/**
 * Central Identity Provider Worker — 核心协议与治理入口。
 * 支持两种交互层部署形态：
 *   - embedded（默认）：Workers Static Assets 同源托管 portal 与 admin
 *   - external：无头模式运行，配合白名单 CORS 与跨子域签名会话 Cookie 服务独立子域前端
 */
import {
  normalizeTrustedOrigin,
  resolvePortalOriginInput,
  resolveUiHostingMode,
} from "@idp/contracts";
import {
  createAuth,
  evaluateEndpointGuard,
  isForbiddenClientManagementPath,
  resolveCapabilities,
  runScheduledMaintenance,
  type AuthEnv,
} from "@idp/auth";
import { applyCorsHeaders, handleCorsPreflight, matchAllowedCorsOrigin } from "./cors.ts";
import { handleUiHostingRequest, isAdminPath } from "./ui-hosting.ts";

export interface Env extends AuthEnv {
  ENVIRONMENT: "dev" | "staging" | "prod";
  ASSETS?: Fetcher;
}

export { isAdminPath };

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

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const corsOrigin = matchAllowedCorsOrigin(request, env, url.origin);

    if (request.method === "OPTIONS") {
      const preflight = handleCorsPreflight(request, env, url.origin);
      if (preflight) return withSecurityHeaders(preflight, false, null);
    }

    if (url.pathname === "/health") {
      return withSecurityHeaders(
        Response.json({ ok: true, service: "idp" }),
        false,
        corsOrigin,
      );
    }

    // 0. 最高优先级拦截全部用户端 / 内置 OAuth Client 管理端点及其编码/大小写/重复斜杠变体（FR-B55 / A-2）
    if (isForbiddenClientManagementPath(url.pathname)) {
      return withSecurityHeaders(
        Response.json(
          { error: "forbidden", errorDescription: "客户端管理端点已禁用" },
          { status: 403 },
        ),
        false,
        corsOrigin,
      );
    }

    // 1. 可插拔交互层静态托管 / 外部独立子域重定向
    const uiHandled = await handleUiHostingRequest(request, url, env);
    if (uiHandled) {
      return withSecurityHeaders(uiHandled.response, uiHandled.isHtml, null);
    }

    // 2. 危险端点 allowlist（FR-B46）与能力开关约束
    const capabilities = resolveCapabilities(env);
    const guard = evaluateEndpointGuard(request.method, url.pathname, capabilities);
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

    // 3. OpenAPI 文档与 Schema 严格限平台管理员访问，且过滤内部 /platform/* 与 /admin/* 治理路由
    const auth = createAuth(env, { capabilities });
    if (url.pathname === "/reference" || url.pathname === "/open-api/generate-schema") {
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
        url.pathname === "/open-api/generate-schema" &&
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

    // 4. Better Auth 统一分发已通过 allowlist 校验的认证端点、/oauth2/* 与 discovery
    try {
      const response = await auth.handler(request);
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
    _controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ): Promise<void> {
    if (!validateEnv(env)) return;
    const job = runScheduledMaintenance(env);
    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(job);
    }
    await job;
  },
};

/**
 * 危险端点 Allowlist（FR-B46 / FR-B63）与用户端 Client 管理端点禁用（FR-B55 / 威胁 A-2）。
 *
 * 设计原则：
 * 1. 默认拒绝（Default Deny）：只有显式登记在 allowlist 且对应能力开关已开启的路由，
 *    才允许进入 Better Auth 的 auth.handler(request)。
 * 2. 显式禁止（Explicit Deny 403）：用户端与内置的 OAuth Client 管理端点
 *    （/oauth2/create-client、/oauth2/register、/admin/oauth2/* 等）无论登录与否均返回 403，
 *    避免与外部未注册路径混淆，同时满足 A-2 / FR-B55 审计要求。
 * 3. 其他不在 allowlist 中的路径（含 Better Auth 内置未开放端点如 /ok、/error、/token、
 *    /delete-user 等，或能力开关关闭的插件端点）一律返回 404。
 */
import type { CapabilityKey, PlatformCapabilities } from "./capabilities.ts";

export interface AllowlistRule {
  readonly methods: readonly string[];
  /** 精确路径或正则匹配（针对规范化后的 pathname，已去除尾部斜杠） */
  readonly pattern: string | RegExp;
  /** 依赖的平台能力开关；为 undefined 时始终生效 */
  readonly capability?: CapabilityKey;
}

export type EndpointGuardDecision =
  | { allowed: true }
  | {
      allowed: false;
      status: 403 | 404;
      error: "forbidden" | "not_found";
      reason: "client_management_disabled" | "not_in_allowlist" | "capability_disabled";
    };

/**
 * 显式禁用的用户端 / 内置 OAuth Client 管理端点（FR-B55 / 威胁 A-2）。
 * 客户端注册与密钥轮换只能走平台后台治理接口，严禁终端用户或匿名方直接操作。
 */
export const FORBIDDEN_CLIENT_MANAGEMENT_PATHS: readonly (string | RegExp)[] = [
  "/oauth2/create-client",
  "/oauth2/update-client",
  "/oauth2/delete-client",
  "/oauth2/get-client",
  "/oauth2/get-clients",
  "/oauth2/register",
  "/oauth2/client/rotate-secret",
  "/oauth2/client/rotate-keys",
  /^\/admin\/oauth2(\/|$)/,
] as const;

/**
 * 允许进入 Better Auth auth.handler(request) 的严格路由白名单（FR-B46）。
 * 所有路径均已核对 Better Auth 1.7.29 + @better-auth/oauth-provider 1.7.29 实测路由表。
 */
export const AUTH_ENDPOINT_ALLOWLIST: readonly AllowlistRule[] = [
  // ---------- OIDC Discovery & OAuth 2.1 ----------
  { methods: ["GET"], pattern: "/.well-known/openid-configuration", capability: "oauthProvider" },
  { methods: ["GET"], pattern: "/.well-known/oauth-authorization-server", capability: "oauthProvider" },
  { methods: ["GET", "POST"], pattern: "/oauth2/authorize", capability: "oauthProvider" },
  { methods: ["POST"], pattern: "/oauth2/token", capability: "oauthProvider" },
  { methods: ["GET", "POST"], pattern: "/oauth2/userinfo", capability: "oauthProvider" },
  { methods: ["POST"], pattern: "/oauth2/introspect", capability: "oauthProvider" },
  { methods: ["POST"], pattern: "/oauth2/revoke", capability: "oauthProvider" },
  { methods: ["GET", "POST"], pattern: "/oauth2/end-session", capability: "oauthProvider" },
  { methods: ["POST"], pattern: "/oauth2/end-session/confirm", capability: "oauthProvider" },
  { methods: ["POST"], pattern: "/oauth2/consent", capability: "oauthProvider" },
  { methods: ["POST"], pattern: "/oauth2/continue", capability: "oauthProvider" },
  { methods: ["GET"], pattern: "/oauth2/public-client", capability: "oauthProvider" },
  { methods: ["POST"], pattern: "/oauth2/public-client-prelogin", capability: "oauthProvider" },

  // ---------- JWKS（不放行内置 /token 端点） ----------
  { methods: ["GET"], pattern: "/jwks", capability: "jwt" },

  // ---------- 邮箱 + 密码与基础会话 ----------
  { methods: ["POST"], pattern: "/sign-in/email", capability: "emailPassword" },
  { methods: ["POST"], pattern: "/sign-up/email", capability: "emailPassword" },
  { methods: ["POST"], pattern: "/sign-out", capability: "emailPassword" },
  { methods: ["GET", "POST"], pattern: "/get-session", capability: "emailPassword" },
  { methods: ["GET"], pattern: "/list-sessions", capability: "emailPassword" },
  { methods: ["POST"], pattern: "/revoke-session", capability: "emailPassword" },
  { methods: ["POST"], pattern: "/revoke-sessions", capability: "emailPassword" },
  { methods: ["POST"], pattern: "/revoke-other-sessions", capability: "emailPassword" },
  { methods: ["GET"], pattern: "/verify-email", capability: "emailVerification" },
  { methods: ["POST"], pattern: "/send-verification-email", capability: "emailVerification" },
  { methods: ["POST"], pattern: "/request-password-reset", capability: "emailPassword" },
  { methods: ["GET"], pattern: /^\/reset-password\/[^/]+$/, capability: "emailPassword" },
  { methods: ["POST"], pattern: "/reset-password", capability: "emailPassword" },
  { methods: ["POST"], pattern: "/change-password", capability: "emailPassword" },

  // ---------- Multi-session（prompt=select_account 选号切换） ----------
  { methods: ["GET"], pattern: "/multi-session/list-device-sessions", capability: "multiSession" },
  { methods: ["POST"], pattern: "/multi-session/set-active", capability: "multiSession" },
  { methods: ["POST"], pattern: "/multi-session/revoke", capability: "multiSession" },

  // ---------- Zeph 治理端点（P2+ 逐步接入） ----------
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], pattern: /^\/zeph\/.+$/, capability: "zephGovernance" },
] as const;

export function normalizePathname(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  // 去掉尾部斜杠但保留前导斜杠，防止通过 /oauth2/create-client/ 绕过匹配
  const trimmed = pathname.replace(/\/+$/, "");
  return trimmed || "/";
}

function matchesPattern(pathname: string, pattern: string | RegExp): boolean {
  return typeof pattern === "string" ? pathname === pattern : pattern.test(pathname);
}

/**
 * 在请求进入 Better Auth 之前判定是否放行。
 */
export function evaluateEndpointGuard(
  method: string,
  pathname: string,
  capabilities: PlatformCapabilities,
): EndpointGuardDecision {
  const upperMethod = method.toUpperCase();
  const normalizedPath = normalizePathname(pathname);

  // 1. 优先拦截用户端与内置 OAuth Client 管理端点（FR-B55 / A-2）
  for (const forbidden of FORBIDDEN_CLIENT_MANAGEMENT_PATHS) {
    if (matchesPattern(normalizedPath, forbidden)) {
      return {
        allowed: false,
        status: 403,
        error: "forbidden",
        reason: "client_management_disabled",
      };
    }
  }

  // 2. 匹配 allowlist 并检查对应能力开关
  let matchedRuleWithDisabledCapability = false;
  for (const rule of AUTH_ENDPOINT_ALLOWLIST) {
    if (!matchesPattern(normalizedPath, rule.pattern)) continue;
    if (!rule.methods.includes(upperMethod)) continue;
    if (rule.capability && !capabilities[rule.capability]) {
      matchedRuleWithDisabledCapability = true;
      continue;
    }
    return { allowed: true };
  }

  return {
    allowed: false,
    status: 404,
    error: "not_found",
    reason: matchedRuleWithDisabledCapability ? "capability_disabled" : "not_in_allowlist",
  };
}

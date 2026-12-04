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

  // ---------- Two-Factor（FR-B31 / FR-B33） ----------
  { methods: ["POST"], pattern: "/two-factor/enable", capability: "twoFactor" },
  { methods: ["POST"], pattern: "/two-factor/disable", capability: "twoFactor" },
  { methods: ["POST"], pattern: "/two-factor/get-totp-uri", capability: "twoFactor" },
  { methods: ["POST"], pattern: "/two-factor/verify-totp", capability: "twoFactor" },
  { methods: ["POST"], pattern: "/two-factor/verify-backup-code", capability: "twoFactor" },
  { methods: ["POST"], pattern: "/two-factor/generate-backup-codes", capability: "twoFactor" },

  // ---------- P4：社交登录、微信（genericOAuth 复用核心回调）、One Tap 与 OAuth Proxy ----------
  { methods: ["POST"], pattern: "/sign-in/social", capability: "socialProviders" },
  { methods: ["GET", "POST"], pattern: "/callback/wechat", capability: "wechatQr" },
  { methods: ["GET", "POST"], pattern: /^\/callback\/[a-z0-9_-]+$/i, capability: "socialProviders" },
  { methods: ["POST"], pattern: "/link-social", capability: "socialProviders" },
  { methods: ["POST"], pattern: "/one-tap/callback", capability: "oneTap" },
  { methods: ["GET"], pattern: "/oauth-proxy-callback", capability: "oAuthProxy" },
  { methods: ["GET"], pattern: /^\/callback\/[a-z0-9_-]+\/oauth-proxy$/i, capability: "oAuthProxy" },
  { methods: ["GET"], pattern: "/oauth-popup/start", capability: "socialProviders" },

  // ---------- P4：用户名、手机 OTP、Email OTP、Magic Link、Passkey、匿名 ----------
  { methods: ["POST"], pattern: "/sign-in/username", capability: "username" },
  { methods: ["POST"], pattern: "/is-username-available", capability: "username" },
  { methods: ["POST"], pattern: "/sign-in/phone-number", capability: "phoneNumber" },
  { methods: ["POST"], pattern: "/phone-number/send-otp", capability: "phoneNumber" },
  { methods: ["POST"], pattern: "/phone-number/verify", capability: "phoneNumber" },
  { methods: ["POST"], pattern: "/phone-number/request-password-reset", capability: "phoneNumber" },
  { methods: ["POST"], pattern: "/phone-number/reset-password", capability: "phoneNumber" },
  { methods: ["POST"], pattern: "/email-otp/send-verification-otp", capability: "emailOtp" },
  { methods: ["POST"], pattern: "/email-otp/check-verification-otp", capability: "emailOtp" },
  { methods: ["POST"], pattern: "/email-otp/verify-email", capability: "emailOtp" },
  { methods: ["POST"], pattern: "/sign-in/email-otp", capability: "emailOtp" },
  { methods: ["POST"], pattern: "/email-otp/request-password-reset", capability: "emailOtp" },
  { methods: ["POST"], pattern: "/email-otp/reset-password", capability: "emailOtp" },
  { methods: ["POST"], pattern: "/email-otp/request-email-change", capability: "emailOtp" },
  { methods: ["POST"], pattern: "/email-otp/change-email", capability: "emailOtp" },
  { methods: ["POST"], pattern: "/sign-in/magic-link", capability: "magicLink" },
  { methods: ["GET"], pattern: "/magic-link/verify", capability: "magicLink" },
  { methods: ["GET"], pattern: "/passkey/generate-register-options", capability: "passkey" },
  { methods: ["GET"], pattern: "/passkey/generate-authenticate-options", capability: "passkey" },
  { methods: ["POST"], pattern: "/passkey/verify-registration", capability: "passkey" },
  { methods: ["POST"], pattern: "/passkey/verify-authentication", capability: "passkey" },
  { methods: ["GET"], pattern: "/passkey/list-user-passkeys", capability: "passkey" },
  { methods: ["POST"], pattern: "/passkey/delete-passkey", capability: "passkey" },
  { methods: ["POST"], pattern: "/passkey/update-passkey", capability: "passkey" },
  { methods: ["POST"], pattern: "/sign-in/anonymous", capability: "anonymous" },

  // ---------- P5：受控冒充（默认关闭，保持 /admin/impersonate-user 404） ----------
  { methods: ["POST"], pattern: "/admin/impersonate-user", capability: "adminImpersonation" },
  { methods: ["POST"], pattern: "/admin/stop-impersonating", capability: "adminImpersonation" },

  // ---------- P5：Organization（业务组织、团队与动态权限，与平台 cidTenant 隔离） ----------
  { methods: ["POST"], pattern: "/organization/create", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/update", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/delete", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/set-active", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/get-organization", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/get-full-organization", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/list", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/invite-member", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/cancel-invitation", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/accept-invitation", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/get-invitation", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/reject-invitation", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/list-invitations", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/get-active-member", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/check-slug", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/remove-member", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/update-member-role", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/leave", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/list-user-invitations", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/list-members", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/get-active-member-role", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/has-permission", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/create-team", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/remove-team", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/update-team", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/set-active-team", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/list-teams", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/list-user-teams", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/list-team-members", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/add-team-member", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/remove-team-member", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/create-role", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/delete-role", capability: "organization" },
  { methods: ["POST"], pattern: "/organization/update-role", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/list-roles", capability: "organization" },
  { methods: ["GET"], pattern: "/organization/get-role", capability: "organization" },

  // ---------- P5：企业级 SSO（OIDC / SAML 2.0）与 SCIM 2.0 ----------
  { methods: ["GET"], pattern: "/sso/saml2/sp/metadata", capability: "sso" },
  { methods: ["POST"], pattern: "/sso/register", capability: "sso" },
  { methods: ["POST"], pattern: "/sign-in/sso", capability: "sso" },
  { methods: ["GET"], pattern: "/sso/callback", capability: "sso" },
  { methods: ["GET"], pattern: /^\/sso\/callback\/[^/]+$/, capability: "sso" },
  { methods: ["GET", "POST"], pattern: /^\/sso\/saml2\/sp\/acs\/[^/]+$/, capability: "sso" },
  { methods: ["GET", "POST"], pattern: /^\/sso\/saml2\/sp\/slo\/[^/]+$/, capability: "sso" },
  { methods: ["POST"], pattern: /^\/sso\/saml2\/logout\/[^/]+$/, capability: "sso" },
  { methods: ["GET"], pattern: "/sso/providers", capability: "sso" },
  { methods: ["GET"], pattern: "/sso/get-provider", capability: "sso" },
  { methods: ["POST"], pattern: "/sso/update-provider", capability: "sso" },
  { methods: ["POST"], pattern: "/sso/delete-provider", capability: "sso" },
  { methods: ["GET", "POST"], pattern: "/scim/v2/Users", capability: "scim" },
  { methods: ["GET", "PUT", "PATCH", "DELETE"], pattern: /^\/scim\/v2\/Users\/[^/]+$/, capability: "scim" },
  { methods: ["GET", "POST"], pattern: "/scim/v2/Groups", capability: "scim" },
  { methods: ["GET", "PUT", "PATCH", "DELETE"], pattern: /^\/scim\/v2\/Groups\/[^/]+$/, capability: "scim" },
  { methods: ["GET"], pattern: "/scim/v2/ServiceProviderConfig", capability: "scim" },
  { methods: ["GET"], pattern: "/scim/v2/Schemas", capability: "scim" },
  { methods: ["GET"], pattern: /^\/scim\/v2\/Schemas\/[^/]+$/, capability: "scim" },
  { methods: ["GET"], pattern: "/scim/v2/ResourceTypes", capability: "scim" },
  { methods: ["GET"], pattern: /^\/scim\/v2\/ResourceTypes\/[^/]+$/, capability: "scim" },

  // ---------- P5：API Key、设备授权、OpenAPI、一次性令牌、Stripe、Electron ----------
  { methods: ["POST"], pattern: "/api-key/create", capability: "apiKey" },
  { methods: ["GET"], pattern: "/api-key/get", capability: "apiKey" },
  { methods: ["POST"], pattern: "/api-key/update", capability: "apiKey" },
  { methods: ["POST"], pattern: "/api-key/delete", capability: "apiKey" },
  { methods: ["GET"], pattern: "/api-key/list", capability: "apiKey" },
  { methods: ["POST"], pattern: "/device/code", capability: "deviceAuthorization" },
  { methods: ["POST"], pattern: "/device/token", capability: "deviceAuthorization" },
  { methods: ["GET"], pattern: "/device", capability: "deviceAuthorization" },
  { methods: ["POST"], pattern: "/device/approve", capability: "deviceAuthorization" },
  { methods: ["POST"], pattern: "/device/deny", capability: "deviceAuthorization" },
  { methods: ["GET"], pattern: "/open-api/generate-schema", capability: "openAPI" },
  { methods: ["GET"], pattern: "/reference", capability: "openAPI" },
  { methods: ["GET"], pattern: "/one-time-token/generate", capability: "oneTimeToken" },
  { methods: ["POST"], pattern: "/one-time-token/verify", capability: "oneTimeToken" },
  { methods: ["POST"], pattern: "/stripe/webhook", capability: "stripe" },
  { methods: ["POST"], pattern: "/electron/token", capability: "electron" },
  { methods: ["GET"], pattern: "/electron/init-oauth-proxy", capability: "electron" },
  { methods: ["POST"], pattern: "/electron/transfer-user", capability: "electron" },

  // ---------- 平台治理、M2M、Widget、OpenAPI 与扩展端点（P2+ / M2） ----------
  { methods: ["GET"], pattern: "/platform/branding", capability: "governance" },
  { methods: ["GET"], pattern: "/platform/openapi/tenant.json", capability: "openAPI" },
  { methods: ["POST"], pattern: "/platform/sso/discover", capability: "governance" },
  { methods: ["POST"], pattern: "/platform/widgets/token", capability: "governance" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], pattern: /^\/platform\/widgets\/api\/.+$/, capability: "governance" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], pattern: /^\/platform\/m2m\/.+$/, capability: "governance" },
  { methods: ["GET", "POST"], pattern: "/platform/users", capability: "governance" },
  { methods: ["PATCH", "DELETE"], pattern: /^\/platform\/users\/[^/]+$/, capability: "governance" },
  { methods: ["POST"], pattern: /^\/platform\/users\/[^/]+\/set-password$/, capability: "governance" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], pattern: /^\/platform\/tenants\/[^/]+(?:\/.+)?$/, capability: "governance" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], pattern: /^\/platform\/pools\/[^/]+\/sms-gateway(?:\/.+)?$/, capability: "governance" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], pattern: /^\/platform\/pools\/[^/]+\/webhooks(?:\/.+)?$/, capability: "governance" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], pattern: /^\/platform\/webhooks\/[^/]+(?:\/.+)?$/, capability: "governance" },
  { methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], pattern: /^\/platform\/.+$/, capability: "governance" },
] as const;

const CONTROL_CHARS_RE = /[\x00-\x1f\x7f]/;
const ENCODED_SLASH_OR_BACKSLASH_RE = /%(?:2f|5c)/i;

/**
 * 基础路径规范化：保留前导斜杠，折叠连续斜杠并去掉尾部斜杠。
 */
export function normalizePathname(pathname: string): string {
  if (!pathname || pathname === "/") return "/";
  const collapsed = pathname.replace(/\\/g, "/").replace(/\/{2,}/g, "/");
  const trimmed = collapsed.replace(/\/+$/, "");
  return trimmed || "/";
}

/**
 * 安全判定用规范化：最多解码两轮百分号编码、统一斜杠、折叠重复斜杠并转小写。
 * 遇到非法百分号编码或控制字符时返回 null（调用方必须拒绝该请求）。
 */
export function canonicalizeSecurityPathname(pathname: string): string | null {
  if (!pathname) return "/";
  let current = pathname;
  for (let round = 0; round < 2; round++) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (CONTROL_CHARS_RE.test(decoded)) {
      return null;
    }
    if (decoded === current) break;
    current = decoded;
  }
  if (CONTROL_CHARS_RE.test(current)) return null;
  return normalizePathname(current).toLowerCase();
}

function matchesPattern(pathname: string, pattern: string | RegExp): boolean {
  return typeof pattern === "string" ? pathname === pattern : pattern.test(pathname);
}

/**
 * 判断路径（含双斜杠、大小写与百分号编码变体）是否命中被禁用的用户端 / 内置 OAuth Client 管理端点。
 */
export function isForbiddenClientManagementPath(pathname: string): boolean {
  const canonical = canonicalizeSecurityPathname(pathname);
  if (canonical === null) return false;
  for (const forbidden of FORBIDDEN_CLIENT_MANAGEMENT_PATHS) {
    if (matchesPattern(canonical, forbidden)) {
      return true;
    }
  }
  return false;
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
  const canonical = canonicalizeSecurityPathname(pathname);

  // 0. 拒绝非法百分号编码或控制字符路径，防止解析器差异
  if (canonical === null) {
    return {
      allowed: false,
      status: 404,
      error: "not_found",
      reason: "not_in_allowlist",
    };
  }

  // 1. 优先拦截用户端与内置 OAuth Client 管理端点（FR-B55 / A-2），
  //    基于解码 + 折叠 + 小写化后的规范路径匹配，防止 //、大小写、%2f/%6f 绕过。
  for (const forbidden of FORBIDDEN_CLIENT_MANAGEMENT_PATHS) {
    if (matchesPattern(canonical, forbidden)) {
      return {
        allowed: false,
        status: 403,
        error: "forbidden",
        reason: "client_management_disabled",
      };
    }
  }

  // 2. 拒绝含重复斜杠、反斜杠或编码斜杠的混淆路径进入 allowlist
  if (
    pathname.includes("//") ||
    pathname.includes("\\") ||
    ENCODED_SLASH_OR_BACKSLASH_RE.test(pathname)
  ) {
    return {
      allowed: false,
      status: 404,
      error: "not_found",
      reason: "not_in_allowlist",
    };
  }

  const trimmedRawPath = pathname === "/" ? "/" : pathname.replace(/\/+$/, "") || "/";

  // 3. 匹配 allowlist 并检查对应能力开关（严格区分大小写）
  let matchedRuleWithDisabledCapability = false;
  for (const rule of AUTH_ENDPOINT_ALLOWLIST) {
    if (!matchesPattern(trimmedRawPath, rule.pattern)) continue;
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

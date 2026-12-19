/**
 * Governance before/after 钩子共享站点解析、准入校验与 Token 请求解析辅助函数。
 */
import { APIError } from "@better-auth/core/error";
import {
  isEmailAllowedByDomains,
  isUserBlockedForSite,
  parseSiteAllowedEmailDomains,
  resolveSiteRequireRealEmail,
} from "./lifecycle.ts";
import { isSyntheticEmailAddress } from "./crypto.ts";
import type { GenericAdapter, GovernancePluginOptions } from "./security.ts";

export const M2M_BASIC_PATHS_RE =
  /^\/platform\/(?:sites\/[^/]+\/(?:claims|blind-match)|m2m\/.+|widgets\/token)\/?$/;
export const WIDGET_BEARER_PATH_RE = /^\/platform\/widgets\/api\/.+$/;
export const PUBLIC_SSO_DISCOVER_PATH_RE = /^\/platform\/sso\/discover\/?$/;
export const UPGRADE_OIDC_SYNC_PATH_RE = /^\/platform\/upgrades\/[^/]+\/sync\/?$/;

export interface ResolvedSiteInfo {
  status: string;
  deletedAt?: Date | string | null;
  id: string;
  tenantId: string;
  poolId?: string | null;
  authDomainId?: string | null;
  loginUiMode?: string | null;
  clientId: string;
  allowedEmailDomainsJson?: string | null;
  requireRealEmail?: boolean | number | null;
}

export function parseOAuthQueryParams(raw: unknown): URLSearchParams | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const cleaned = raw.trim().replace(/^\?/, "");
    return new URLSearchParams(cleaned);
  } catch {
    return null;
  }
}

/**
 * 解析当前请求对应的 OIDC 应用站点，并强制校验用户池边界：
 * - 彻底移除对请求头 x-idp-tenant、body tenant/tenantSlug、query tenant 的信任；
 * - 仅从请求参数或 oauth_query 读取 client_id 并查 cidTenantSite；
 * - 若 poolContext.mode !== "platform" 或站点已绑定 poolId，强制校验 site.poolId === poolContext.poolId。
 */
export async function resolveSiteForRequest(
  adapter: GenericAdapter,
  req: Request | undefined,
  body?: Record<string, unknown> | null,
  options?: GovernancePluginOptions,
  requireSite = false,
): Promise<ResolvedSiteInfo | null> {
  const url = req ? new URL(req.url) : null;
  const oauthParams = parseOAuthQueryParams(body?.oauth_query);
  const clientId =
    (typeof body?.clientId === "string" ? body.clientId.trim() : "") ||
    (typeof body?.client_id === "string" ? body.client_id.trim() : "") ||
    oauthParams?.get("client_id")?.trim() ||
    url?.searchParams.get("client_id")?.trim() ||
    url?.searchParams.get("clientId")?.trim() ||
    req?.headers.get("x-idp-client-id")?.trim() ||
    "";

  if (!clientId) {
    return null;
  }

  const site = await adapter.findOne<ResolvedSiteInfo>({
    model: "cidTenantSite",
    where: [{ field: "clientId", value: clientId }],
  });
  // Non-login OAuth clients may be registered without a managed site.
  if (!site && !requireSite) return null;
  if (!site || site.status !== "active" || site.deletedAt) {
    throw APIError.fromStatus("FORBIDDEN", { code: "CLIENT_UNAVAILABLE", message: "登录应用不可用" });
  }

  const poolContext = options?.poolContext;
  if (poolContext && (poolContext.mode !== "platform" || Boolean(site.poolId))) {
    if (!site.poolId || site.poolId !== poolContext.poolId) {
      throw APIError.fromStatus("FORBIDDEN", {
        code: "POOL_MISMATCH",
        message: "该应用不属于当前认证域名或用户池，禁止跨池访问",
      });
    }
  }

  return site;
}

export async function upsertActiveSiteGrant(
  adapter: GenericAdapter,
  siteId: string,
  userId: string,
  poolId?: string | null,
): Promise<void> {
  const existing = await adapter.findOne<{ id: string; status: string; poolId?: string | null }>({
    model: "cidSiteGrant",
    where: [
      { field: "siteId", value: siteId },
      { field: "userId", value: userId },
    ],
  });
  const nowDate = new Date();
  if (existing) {
    if (existing.status !== "active" || (poolId && !existing.poolId)) {
      await adapter.update({
        model: "cidSiteGrant",
        where: [{ field: "id", value: existing.id }],
        update: {
          status: "active",
          grantedAt: nowDate,
          revokedAt: null,
          ...(poolId ? { poolId } : {}),
        },
      });
    }
  } else {
    await adapter.create({
      model: "cidSiteGrant",
      data: {
        siteId,
        poolId: poolId ?? null,
        userId,
        status: "active",
        grantedAt: nowDate,
        revokedAt: null,
      },
    });
  }
}

/**
 * 统一站点 OIDC 访问控制守卫（覆写 /oauth2/authorize、/oauth2/continue、/oauth2/consent、
 * 带 oauth_query 的 /sign-in/email 及 /oauth2/token 换票全链路，彻底防绕过）。
 * ADR-004：已移除自动跨租户补建 cidTenantMembership 逻辑，池隔离由适配器与 poolId 校验保证。
 */
export async function enforceSiteAccessForUser(
  adapter: GenericAdapter,
  user: { id: string; email: string; emailVerified?: boolean | number | null; banned?: boolean | number | null },
  site: ResolvedSiteInfo,
  _opts: { ensureMembership?: boolean } = {},
): Promise<void> {
  if (Boolean(user.banned)) {
    throw APIError.fromStatus("FORBIDDEN", {
      code: "ACCOUNT_BANNED",
      message: "当前账号已被全局封禁，禁止访问",
    });
  }

  const synthetic = isSyntheticEmailAddress(user.email);
  const verified = Boolean(user.emailVerified);

  // 1. 租户级 / 站点级阻断拦截（FR-B47）
  const block = await isUserBlockedForSite(adapter, {
    userId: user.id,
    tenantId: site.tenantId,
    clientId: site.clientId,
  });
  if (block.blocked) {
    throw APIError.fromStatus("FORBIDDEN", {
      code: "TENANT_BLOCKED",
      message: "当前账号在该租户或站点已被阻断访问",
    });
  }

  // 2. 真实邮箱未验证不得授权（FR-B02）
  if (!synthetic && !verified) {
    throw APIError.fromStatus("FORBIDDEN", {
      code: "EMAIL_NOT_VERIFIED",
      message: "邮箱尚未验证，请先完成邮箱验证后再授权访问",
    });
  }

  // 3. 合成邮箱在要求真实邮箱的站点被拦截（FR-B37a）
  if (synthetic) {
    const requireReal = await resolveSiteRequireRealEmail(
      adapter,
      site.id,
      site.tenantId,
      site.requireRealEmail,
    );
    if (requireReal) {
      throw APIError.fromStatus("FORBIDDEN", {
        code: "REAL_EMAIL_REQUIRED",
        message: "该站点要求绑定已验证的真实邮箱后方可访问",
      });
    }
  } else {
    // 4. 站点邮箱域白名单（FR-B05）
    const allowedDomains = parseSiteAllowedEmailDomains(site.allowedEmailDomainsJson);
    if (!isEmailAllowedByDomains(user.email, allowedDomains)) {
      throw APIError.fromStatus("FORBIDDEN", {
        code: "EMAIL_DOMAIN_NOT_ALLOWED",
        message: "当前账号邮箱域名不在该站点允许的白名单范围内",
      });
    }
  }
}

export async function readTokenRequestFields(
  ctxBody: unknown,
  req: Request | undefined,
): Promise<{ grantType: string; code: string }> {
  if (ctxBody && typeof ctxBody === "object" && !Array.isArray(ctxBody)) {
    const rec = ctxBody as Record<string, unknown>;
    const grantType = typeof rec.grant_type === "string" ? rec.grant_type.trim() : "";
    const code = typeof rec.code === "string" ? rec.code.trim() : "";
    if (grantType || code) return { grantType, code };
  }
  if (!req) return { grantType: "", code: "" };
  try {
    const ct = (req.headers.get("content-type") ?? "").toLowerCase();
    if (ct.includes("application/json")) {
      const parsed = (await req.clone().json()) as Record<string, unknown>;
      return {
        grantType: typeof parsed.grant_type === "string" ? parsed.grant_type.trim() : "",
        code: typeof parsed.code === "string" ? parsed.code.trim() : "",
      };
    }
    const text = await req.clone().text();
    const params = new URLSearchParams(text);
    return {
      grantType: params.get("grant_type")?.trim() ?? "",
      code: params.get("code")?.trim() ?? "",
    };
  } catch {
    return { grantType: "", code: "" };
  }
}


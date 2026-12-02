/**
 * Governance before/after 钩子共享站点解析、准入校验与 Token 请求解析辅助函数。
 */
import { APIError } from "@better-auth/core/error";
import {
  ensureTenantMembership,
  isEmailAllowedByDomains,
  isUserBlockedForSite,
  parseSiteAllowedEmailDomains,
  resolveSiteRequireRealEmail,
} from "./lifecycle.ts";
import { isSyntheticEmailAddress } from "./crypto.ts";
import type { GenericAdapter } from "./security.ts";

export const M2M_BASIC_PATHS_RE = /^\/platform\/sites\/[^/]+\/(?:claims|blind-match)\/?$/;
export const UPGRADE_OIDC_SYNC_PATH_RE = /^\/platform\/upgrades\/[^/]+\/sync\/?$/;

export interface ResolvedSiteInfo {
  id: string;
  tenantId: string;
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

export async function resolveSiteForRequest(
  adapter: GenericAdapter,
  req: Request | undefined,
  body?: Record<string, unknown> | null,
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

  if (clientId) {
    return adapter.findOne<ResolvedSiteInfo>({
      model: "cidTenantSite",
      where: [{ field: "clientId", value: clientId }],
    });
  }

  const tenantSlug =
    (typeof body?.tenantSlug === "string" ? body.tenantSlug.trim() : "") ||
    (typeof body?.tenant === "string" ? body.tenant.trim() : "") ||
    oauthParams?.get("tenant")?.trim() ||
    oauthParams?.get("tenantSlug")?.trim() ||
    url?.searchParams.get("tenant")?.trim() ||
    url?.searchParams.get("tenantSlug")?.trim() ||
    req?.headers.get("x-idp-tenant")?.trim() ||
    "";

  if (tenantSlug) {
    const tenant = await adapter.findOne<{ id: string }>({
      model: "cidTenant",
      where: [{ field: "slug", value: tenantSlug }],
    });
    if (tenant) {
      return adapter.findOne<ResolvedSiteInfo>({
        model: "cidTenantSite",
        where: [{ field: "tenantId", value: tenant.id }],
      });
    }
  }

  return null;
}

export async function upsertActiveSiteGrant(
  adapter: GenericAdapter,
  siteId: string,
  userId: string,
): Promise<void> {
  const existing = await adapter.findOne<{ id: string; status: string }>({
    model: "cidSiteGrant",
    where: [
      { field: "siteId", value: siteId },
      { field: "userId", value: userId },
    ],
  });
  const nowDate = new Date();
  if (existing) {
    if (existing.status !== "active") {
      await adapter.update({
        model: "cidSiteGrant",
        where: [{ field: "id", value: existing.id }],
        update: { status: "active", grantedAt: nowDate, revokedAt: null },
      });
    }
  } else {
    await adapter.create({
      model: "cidSiteGrant",
      data: {
        siteId,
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
 */
export async function enforceSiteAccessForUser(
  adapter: GenericAdapter,
  user: { id: string; email: string; emailVerified?: boolean | number | null; banned?: boolean | number | null },
  site: ResolvedSiteInfo,
  opts: { ensureMembership?: boolean } = {},
): Promise<void> {
  if (Boolean(user.banned)) {
    throw APIError.fromStatus("FORBIDDEN", {
      code: "ACCOUNT_BANNED",
      message: "当前账号已被全局封禁，禁止访问",
    });
  }

  const synthetic = isSyntheticEmailAddress(user.email);
  const verified = Boolean(user.emailVerified);

  if (opts.ensureMembership !== false) {
    await ensureTenantMembership(adapter, {
      tenantId: site.tenantId,
      userId: user.id,
      emailVerified: verified,
      isSynthetic: synthetic,
    });
  }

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


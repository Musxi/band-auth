/** @band-auth/server — M2M 管理客户端与 Widget Token 签发 */

import {
  BandAuthServerError,
  encodeBasicAuthHeader,
  normalizeBaseUrl,
} from "./crypto.js";

export interface ManagementClientConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  /**
   * 可选外部网关的 OAuth2 `client_credentials` 换票地址。
   * 注意：平台原生 `/platform/m2m/*` 仅使用 HTTP Basic Auth，不提供 `client_credentials` 端点；
   * 该字段仅用于接入方自建了外部代理/令牌中继网关的场景。
   */
  tokenEndpoint?: string;
  scope?: string;
  fetch?: typeof fetch;
}

export interface M2mUserItem {
  sub: string;
  name: string;
  email: string | null;
  emailVerified: boolean;
  banned: boolean;
  banReason?: string | null;
  createdAt: string;
}

export interface M2mOrganizationItem {
  id: string;
  name: string;
  slug: string;
  metadata?: Record<string, unknown> | null;
  createdAt: string;
}

export interface M2mAuditLogItem {
  id: string;
  actorId: string | null;
  actorRole: string | null;
  action: string;
  tenantId: string | null;
  poolId: string | null;
  siteId: string | null;
  targetType: string;
  targetId: string | null;
  result: string;
  reason: string | null;
  createdAt: string;
}

export interface ManagementClient {
  listUsers(query?: { q?: string; limit?: number }): Promise<{ users: M2mUserItem[]; total: number }>;
  getUser(sub: string): Promise<{ user: M2mUserItem }>;
  createUser(input: {
    email: string;
    name: string;
    password?: string;
    emailVerified?: boolean;
  }): Promise<{ user: Pick<M2mUserItem, "sub" | "email" | "name" | "emailVerified"> }>;
  banUser(input: {
    sub: string;
    reason?: string;
  }): Promise<{ sub: string; banned: boolean; revokedSessions: number }>;
  unbanUser(input: {
    sub: string;
    reason?: string;
  }): Promise<{ sub: string; banned: boolean; revokedSessions: number }>;
  revokeUserSessions(sub: string | { sub: string }): Promise<{ sub: string; revokedCount: number }>;
  writeClaim(input: {
    sub: string;
    claimName: string;
    value: unknown;
  }): Promise<{ clientId: string; sub: string; claimName: string; value: unknown; updatedAt: string }>;
  listOrganizations(): Promise<{ organizations: M2mOrganizationItem[] }>;
  createOrganization(input: {
    name: string;
    slug: string;
    metadata?: Record<string, unknown> | string;
  }): Promise<{ organization: M2mOrganizationItem }>;
  addOrganizationMember(input: {
    organizationId: string;
    sub: string;
    role?: string;
  }): Promise<{ organizationId: string; sub: string; role: string; created?: boolean; updated?: boolean }>;
  setOrganizationMemberRole(input: {
    organizationId: string;
    sub: string;
    role: string;
  }): Promise<{ organizationId: string; sub: string; role: string; created?: boolean; updated?: boolean }>;
  listAuditLogs(query?: { limit?: number }): Promise<{ items: M2mAuditLogItem[] }>;
}

function normalizeOrgMetadata(org: M2mOrganizationItem): M2mOrganizationItem {
  if (!org || typeof org.metadata !== "string") return org;
  try {
    const parsed = JSON.parse(org.metadata) as unknown;
    return {
      ...org,
      metadata: parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : null,
    };
  } catch {
    return { ...org, metadata: null };
  }
}

export type WidgetScope =
  | "widgets:users:read"
  | "widgets:users:manage"
  | "widgets:claims:write"
  | "widgets:orgs:manage"
  | "widgets:sso:manage"
  | "widgets:audit:read";

export interface IssueWidgetTokenConfig {
  baseUrl: string;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
}

export interface IssueWidgetTokenInput {
  actorSub: string;
  scopes?: WidgetScope[];
}

export interface WidgetTokenResponse {
  token: string;
  tokenType: "Bearer";
  expiresIn: number;
  expiresAt: string;
  scopes: WidgetScope[];
  poolId: string;
  siteId: string;
}

function throwIfRedirect(status: number, label: string): void {
  if (status >= 300 && status < 400) {
    throw new BandAuthServerError(
      "unexpected_redirect",
      `${label}遭遇异常重定向 (${status})`,
      502,
    );
  }
}

function throwApiError(payload: Record<string, unknown> | null, status: number, fallback: string): never {
  const code =
    typeof payload?.error === "string"
      ? payload.error
      : typeof payload?.code === "string"
        ? payload.code
        : `http_${status}`;
  const message =
    typeof payload?.errorDescription === "string"
      ? payload.errorDescription
      : typeof payload?.message === "string"
        ? payload.message
        : `${fallback} (${status})`;
  throw new BandAuthServerError(code, message, status);
}

/** 创建 M2M 管理客户端 */
export function createManagementClient(config: ManagementClientConfig): ManagementClient {
  const baseUrl = normalizeBaseUrl(config.baseUrl);
  const fetchImpl = config.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("@band-auth/server requires a fetch implementation");
  }

  let cachedToken: { value: string; expiresAtMs: number } | null = null;

  const getAuthHeader = async (): Promise<string> => {
    if (!config.tokenEndpoint) {
      return encodeBasicAuthHeader(config.clientId, config.clientSecret);
    }
    const now = Date.now();
    if (cachedToken && cachedToken.expiresAtMs - 10_000 > now) {
      return `Bearer ${cachedToken.value}`;
    }
    const body = new URLSearchParams({
      grant_type: "client_credentials",
      ...(config.scope ? { scope: config.scope } : {}),
    });
    const res = await fetchImpl(config.tokenEndpoint, {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        authorization: encodeBasicAuthHeader(config.clientId, config.clientSecret),
      },
      body: body.toString(),
    });
    throwIfRedirect(res.status, "tokenEndpoint ");
    const payload = (await res.json().catch(() => ({}))) as {
      access_token?: string;
      expires_in?: number;
      error?: string;
      error_description?: string;
    };
    if (!res.ok || !payload.access_token) {
      throw new BandAuthServerError(
        payload.error ?? "token_exchange_failed",
        payload.error_description ?? `M2M 换票失败 (${res.status})`,
        res.status,
      );
    }
    const ttlSec = typeof payload.expires_in === "number" ? payload.expires_in : 300;
    cachedToken = {
      value: payload.access_token,
      expiresAtMs: now + ttlSec * 1000,
    };
    return `Bearer ${cachedToken.value}`;
  };

  const request = async <T>(
    method: string,
    path: string,
    opts?: { query?: Record<string, string | number | undefined>; body?: unknown },
  ): Promise<T> => {
    const url = new URL(`${baseUrl}${path}`);
    if (opts?.query) {
      for (const [key, value] of Object.entries(opts.query)) {
        if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
      }
    }
    const authHeader = await getAuthHeader();
    const res = await fetchImpl(url.toString(), {
      method,
      redirect: "manual",
      headers: {
        accept: "application/json",
        authorization: authHeader,
        ...(opts?.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(opts?.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
    });
    throwIfRedirect(res.status, "M2M 请求");
    const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    if (!res.ok) {
      throwApiError(payload, res.status, "M2M 请求失败");
    }
    return payload as T;
  };

  return {
    listUsers(query) {
      return request("GET", "/platform/m2m/users", { query });
    },
    getUser(sub) {
      return request("GET", "/platform/m2m/users", { query: { sub } });
    },
    createUser(input) {
      return request("POST", "/platform/m2m/users", { body: input });
    },
    banUser(input) {
      return request("POST", "/platform/m2m/users/ban", { body: input });
    },
    unbanUser(input) {
      return request("POST", "/platform/m2m/users/unban", { body: input });
    },
    revokeUserSessions(sub) {
      const targetSub = typeof sub === "string" ? sub : sub.sub;
      return request("POST", "/platform/m2m/users/sessions/revoke", {
        body: { sub: targetSub },
      });
    },
    writeClaim(input) {
      return request("PUT", "/platform/m2m/claims", { body: input });
    },
    async listOrganizations() {
      const res = await request<{ organizations: M2mOrganizationItem[] }>(
        "GET",
        "/platform/m2m/organizations",
      );
      return {
        organizations: Array.isArray(res.organizations)
          ? res.organizations.map(normalizeOrgMetadata)
          : [],
      };
    },
    async createOrganization(input) {
      let metadata = input.metadata;
      if (typeof metadata === "string") {
        try {
          metadata = JSON.parse(metadata) as Record<string, unknown>;
        } catch {
          throw new BandAuthServerError("invalid_request", "metadata 字符串必须是合法 JSON 对象", 400);
        }
      }
      const res = await request<{ organization: M2mOrganizationItem }>(
        "POST",
        "/platform/m2m/organizations",
        {
          body: {
            action: "create",
            name: input.name,
            slug: input.slug,
            ...(metadata !== undefined ? { metadata } : {}),
          },
        },
      );
      return { organization: normalizeOrgMetadata(res.organization) };
    },
    addOrganizationMember(input) {
      return request("POST", "/platform/m2m/organizations", {
        body: { action: "add_member", ...input },
      });
    },
    setOrganizationMemberRole(input) {
      return request("POST", "/platform/m2m/organizations", {
        body: { action: "set_role", ...input },
      });
    },
    listAuditLogs(query) {
      return request("GET", "/platform/m2m/audit-logs", { query });
    },
  };
}

/** 签发 15 分钟短期 Widget Token */
export async function issueWidgetToken(
  config: IssueWidgetTokenConfig,
  input: IssueWidgetTokenInput,
): Promise<WidgetTokenResponse> {
  if (!input.actorSub?.trim()) {
    throw new BandAuthServerError("invalid_request", "签发 Widget 令牌必须提供 actorSub", 400);
  }
  const fetchImpl = config.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("@band-auth/server requires a fetch implementation");
  }
  const res = await fetchImpl(`${normalizeBaseUrl(config.baseUrl)}/platform/widgets/token`, {
    method: "POST",
    redirect: "manual",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: encodeBasicAuthHeader(config.clientId, config.clientSecret),
    },
    body: JSON.stringify({
      actorSub: input.actorSub.trim(),
      ...(input.scopes ? { scopes: input.scopes } : {}),
    }),
  });
  throwIfRedirect(res.status, "Widget Token 请求");
  const payload = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    throwApiError(payload, res.status, "签发 Widget Token 失败");
  }
  return payload as unknown as WidgetTokenResponse;
}

// Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md

import { useMemo } from "react";
import {
  BandAuthError,
  BandAuthErrorCode,
  createHttpTransport,
  type BandAuthTransport,
  type HttpRequestOptions,
  type HttpTransport,
  type OrganizationRecord,
} from "@band-auth/js";
import { useBandAuth } from "../auth-context.js";
import type {
  AdminAuditLogsResponse,
  AdminClaimDefinition,
  AdminImpersonationResult,
  AdminScimConnectionRecord,
  AdminSessionRecord,
  AdminSiteUserSummary,
  AdminSsoProviderRecord,
  AdminTenantSsoBinding,
  AdminTransportKind,
  AdminUserRecord,
  AdminWebhookDeliveryRecord,
  AdminWebhookRecord,
  AdminWidgetMeInfo,
} from "./admin-types.js";

const DEFAULT_WIDGET_BASE_PATH = "/platform/widgets/api";

export { isStepUpRequiredError, mapAdminErrorMessage } from "./admin-errors.js";

export interface CreateAdminClientOptions {
  transport: BandAuthTransport;
  /** 可选自定义 Widget API 路径前缀，默认 `/platform/widgets/api` */
  widgetBasePath?: string;
  /** 可选自定义 fetch 实现（测试或服务端注入） */
  fetch?: typeof fetch;
  /** 可选自定义默认请求头 */
  headers?: Record<string, string>;
}

export interface BandAuthAdminClient {
  readonly transportKind: AdminTransportKind;
  readonly baseUrl: string;
  readonly canImpersonate: boolean;
  request<T>(method: string, path: string, options?: HttpRequestOptions): Promise<T>;
  getWidgetMe(): Promise<AdminWidgetMeInfo>;
  getAdminMe(): Promise<{ user: Record<string, unknown>; access: Record<string, unknown>; security: Record<string, unknown> }>;
  stepUp(code: string): Promise<{ stepUpActive: boolean; verifiedAt: string; expiresAt: string }>;
  listUsers(params?: { q?: string; status?: string; poolId?: string; tenantId?: string; limit?: number }): Promise<{ users: AdminUserRecord[]; total: number }>;
  getUserBySub(sub: string): Promise<{ user: AdminUserRecord }>;
  createUser(input: { email: string; name: string; password?: string; emailVerified?: boolean; poolId?: string; tenantId?: string; reason?: string; totpCode?: string }): Promise<{ user: AdminUserRecord }>;
  updateUser(input: { userId: string; data?: { name?: string; email?: string; emailVerified?: boolean; role?: string }; name?: string; email?: string; emailVerified?: boolean; role?: string; reason?: string; totpCode?: string }): Promise<{ user: AdminUserRecord | Record<string, unknown> }>;
  setUserPassword(input: { userId: string; newPassword?: string; password?: string; reason?: string; totpCode?: string }): Promise<{ status?: boolean; updated?: boolean }>;
  setUserRole(input: { userId?: string; email?: string; role: string; poolId?: string; totpCode?: string }): Promise<{ granted?: boolean }>;
  banUser(input: { userIdOrSub: string; reason: string; banExpiresIn?: number; totpCode?: string }): Promise<{ banned: boolean; revokedSessions?: number }>;
  unbanUser(input: { userIdOrSub: string; reason: string; totpCode?: string }): Promise<{ banned: boolean }>;
  revokeUserSessions(input: { userIdOrSub: string; reason?: string; totpCode?: string }): Promise<{ revokedCount?: number }>;
  deleteUser(input: { userId: string; reason?: string; totpCode?: string }): Promise<{ success?: boolean; deleted?: boolean }>;
  impersonateUser(input: { targetUserId: string; reason: string; totpCode?: string }): Promise<AdminImpersonationResult>;
  stopImpersonating(): Promise<{ ok: boolean; restoredAdminSession?: boolean }>;
  readSiteClaims(siteId: string, sub?: string): Promise<{ clientId?: string; definitions?: AdminClaimDefinition[]; sub?: string; claims?: Record<string, unknown> }>;
  defineSiteClaim(siteId: string, input: { claimName: string; valueType: string; maxLength?: number; tenantWritable?: boolean }): Promise<{ definition: AdminClaimDefinition }>;
  writeSiteClaim(input: { siteId?: string; sub: string; claimName: string; value: unknown }): Promise<{ clientId?: string; sub: string; claimName: string; value: unknown; updatedAt: string }>;
  listSiteUsers(siteId: string): Promise<{ users: AdminSiteUserSummary[]; masked: boolean }>;
  listWidgetOrganizations(): Promise<{ organizations: OrganizationRecord[] }>;
  mutateWidgetOrganization(body: { action: "create" | "set_role" | "add_member"; name?: string; slug?: string; metadata?: Record<string, unknown>; organizationId?: string; sub?: string; role?: string }): Promise<Record<string, unknown>>;
  listSessions(params?: { q?: string; userId?: string; poolId?: string; tenantId?: string }): Promise<{ sessions: AdminSessionRecord[]; total: number }>;
  forceRevokeSession(sessionId: string, reason?: string): Promise<{ revoked: boolean; outboxEventsEnqueued?: number }>;
  listAuditLogs(params?: { cursor?: string | null; limit?: number; q?: string; result?: string; action?: string; actorId?: string; tenantId?: string; siteId?: string }): Promise<AdminAuditLogsResponse>;
  listSsoProviders(): Promise<{ providers: AdminSsoProviderRecord[] }>;
  registerSsoProvider(input: Record<string, unknown>): Promise<AdminSsoProviderRecord>;
  updateSsoProvider(input: Record<string, unknown>): Promise<AdminSsoProviderRecord>;
  deleteSsoProvider(providerId: string): Promise<{ success: boolean }>;
  /** @deprecated 本期未启用（服务端尚未接通），仅限 console 传输层预留 */
  requestSsoDomainVerification(providerId: string): Promise<{ domainVerificationToken: string }>;
  /** @deprecated 本期未启用（服务端尚未接通），仅限 console 传输层预留 */
  verifySsoDomain(providerId: string): Promise<void>;
  listTenantSso(tenantId: string): Promise<{ tenantId?: string; items: AdminTenantSsoBinding[] }>;
  bindTenantSso(tenantId: string, input: { providerId: string; organizationId?: string | null; enabled?: boolean }): Promise<{ ok: boolean; binding?: AdminTenantSsoBinding }>;
  listTenantScim(tenantId: string): Promise<{ tenantId: string; items: AdminScimConnectionRecord[] }>;
  createTenantScim(tenantId: string, input?: { connectionId?: string; scopes?: string[] }): Promise<{ ok: boolean; connection: AdminScimConnectionRecord; bearerToken: string }>;
  revokeTenantScim(tenantId: string, connectionId: string): Promise<{ ok: boolean; connectionId: string; revoked: number }>;
  listWebhooks(tenantId: string, poolId?: string): Promise<{ webhooks: AdminWebhookRecord[] }>;
  createWebhook(tenantId: string, input: { url: string; events: string[]; poolId?: string; siteId?: string; totpCode?: string }): Promise<{ webhook: AdminWebhookRecord; secret: string; shownOnce: boolean }>;
  updateWebhook(webhookId: string, input: { url?: string; events?: string[]; status?: "active" | "disabled" }): Promise<{ webhook: AdminWebhookRecord }>;
  deleteWebhook(webhookId: string, totpCode?: string): Promise<{ deleted: boolean }>;
  rotateWebhookSecret(webhookId: string, totpCode?: string): Promise<{ webhook: AdminWebhookRecord; secret: string; shownOnce: boolean }>;
  testWebhook(webhookId: string): Promise<{ ok: boolean; statusCode?: number; latencyMs?: number; errorReason?: string }>;
  listWebhookDeliveries(webhookId: string): Promise<{ deliveries: AdminWebhookDeliveryRecord[] }>;
}

function normalizeWidgetUser(raw: Record<string, unknown>): AdminUserRecord {
  const sub = String(raw.sub ?? raw.id ?? "");
  return {
    id: sub,
    sub,
    name: String(raw.name ?? ""),
    email: typeof raw.email === "string" ? raw.email : null,
    emailVerified: Boolean(raw.emailVerified),
    banned: Boolean(raw.banned),
    banReason: typeof raw.banReason === "string" ? raw.banReason : null,
    lifecycleStatus: raw.banned ? "banned" : "active",
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
  };
}

function assertConsoleOnly(kind: AdminTransportKind, feature: string): void {
  if (kind !== "console") {
    throw new BandAuthError({
      status: 403,
      code: BandAuthErrorCode.forbidden,
      error: BandAuthErrorCode.forbidden,
      message: `Widget 传输层禁止调用 ${feature}，仅 console 传输层可用`,
    });
  }
}

/**
 * 创建管理端双传输层客户端：
 * - `console`：访问 `/platform/*` + `/admin/*`（Cookie 会话，支持 Step-Up 与受控冒充）
 * - `widget`：访问 `/platform/widgets/api/*`（Bearer Token + 401 `widget_token_expired` 自动续期重试 1 次，彻底禁用 impersonate）
 */
export function createAdminClient(options: CreateAdminClientOptions): BandAuthAdminClient {
  const effectiveTransport: BandAuthTransport =
    options.transport.kind === "widget"
      ? options.transport
      : { kind: "console", baseUrl: options.transport.baseUrl };

  const transportKind: AdminTransportKind =
    effectiveTransport.kind === "widget" ? "widget" : "console";
  const widgetPrefix = (options.widgetBasePath || DEFAULT_WIDGET_BASE_PATH).replace(/\/+$/, "");

  const http: HttpTransport = createHttpTransport({
    transport: effectiveTransport,
    fetch: options.fetch,
    headers: options.headers,
  });

  const isWidget = transportKind === "widget";
  const canImpersonate = transportKind === "console";

  return {
    transportKind,
    baseUrl: http.baseUrl,
    canImpersonate,

    request<T>(method: string, path: string, reqOpts?: HttpRequestOptions) {
      return http.request<T>(method, path, reqOpts);
    },

    getWidgetMe() {
      return http.request<AdminWidgetMeInfo>("GET", `${widgetPrefix}/me`);
    },

    async getAdminMe() {
      assertConsoleOnly(transportKind, "/platform/me");
      return http.request("GET", "/platform/me");
    },

    async stepUp(code) {
      assertConsoleOnly(transportKind, "/platform/admin/step-up");
      return http.request("POST", "/platform/admin/step-up", { body: { code } });
    },

    async listUsers(params) {
      if (isWidget) {
        const res = await http.request<{ users: Array<Record<string, unknown>>; total: number }>(
          "GET",
          `${widgetPrefix}/users`,
          { query: { q: params?.q, limit: params?.limit } },
        );
        return {
          users: (res.users ?? []).map(normalizeWidgetUser),
          total: res.total ?? res.users?.length ?? 0,
        };
      }
      return http.request<{ users: AdminUserRecord[]; total: number }>("GET", "/platform/users", {
        query: {
          q: params?.q,
          status: params?.status,
          poolId: params?.poolId,
          tenantId: params?.tenantId,
        },
      });
    },

    async getUserBySub(sub) {
      if (isWidget) {
        const res = await http.request<{ user: Record<string, unknown> }>(
          "GET",
          `${widgetPrefix}/users`,
          { query: { sub } },
        );
        return { user: normalizeWidgetUser(res.user) };
      }
      const list = await http.request<{ users: AdminUserRecord[] }>("GET", "/platform/users", {
        query: { q: sub },
      });
      const match = list.users.find((u) => u.id === sub || u.sub === sub) ?? list.users[0];
      if (!match) {
        throw new BandAuthError({
          status: 404,
          code: BandAuthErrorCode.not_found,
          error: BandAuthErrorCode.not_found,
          message: "未找到目标用户",
        });
      }
      return { user: match };
    },

    async createUser(input) {
      if (isWidget) {
        const res = await http.request<{ user: Record<string, unknown> }>(
          "POST",
          `${widgetPrefix}/users`,
          {
            body: {
              email: input.email,
              name: input.name,
              ...(input.password ? { password: input.password } : {}),
              emailVerified: Boolean(input.emailVerified),
            },
          },
        );
        return { user: normalizeWidgetUser(res.user) };
      }
      return http.request<{ user: AdminUserRecord }>("POST", "/platform/users", { body: input });
    },

    async updateUser(input) {
      assertConsoleOnly(transportKind, "/platform/users/:userId");
      const fields = input.data ?? {};
      const body = {
        ...((fields.name ?? input.name) !== undefined ? { name: fields.name ?? input.name } : {}),
        ...((fields.email ?? input.email) !== undefined ? { email: fields.email ?? input.email } : {}),
        ...((fields.emailVerified ?? input.emailVerified) !== undefined
          ? { emailVerified: fields.emailVerified ?? input.emailVerified }
          : {}),
        ...((fields.role ?? input.role) !== undefined ? { role: fields.role ?? input.role } : {}),
        ...(input.reason ? { reason: input.reason } : {}),
        ...(input.totpCode ? { totpCode: input.totpCode } : {}),
      };
      return http.request("PATCH", `/platform/users/${encodeURIComponent(input.userId)}`, { body });
    },

    async setUserPassword(input) {
      assertConsoleOnly(transportKind, "/platform/users/:userId/set-password");
      const password = input.password ?? input.newPassword ?? "";
      return http.request("POST", `/platform/users/${encodeURIComponent(input.userId)}/set-password`, {
        body: {
          password,
          ...(input.reason ? { reason: input.reason } : {}),
          ...(input.totpCode ? { totpCode: input.totpCode } : {}),
        },
      });
    },

    async setUserRole(input) {
      assertConsoleOnly(transportKind, "/platform/admins");
      return http.request("POST", "/platform/admins", { body: input });
    },

    banUser(input) {
      if (isWidget) {
        return http.request("POST", `${widgetPrefix}/users/ban`, {
          body: { sub: input.userIdOrSub, reason: input.reason },
        });
      }
      return http.request(
        "POST",
        `/platform/users/${encodeURIComponent(input.userIdOrSub)}/ban`,
        {
          body: {
            reason: input.reason,
            ...(input.banExpiresIn ? { banExpiresIn: input.banExpiresIn } : {}),
            ...(input.totpCode ? { totpCode: input.totpCode } : {}),
          },
        },
      );
    },

    unbanUser(input) {
      if (isWidget) {
        return http.request("POST", `${widgetPrefix}/users/unban`, {
          body: { sub: input.userIdOrSub, reason: input.reason },
        });
      }
      return http.request(
        "POST",
        `/platform/users/${encodeURIComponent(input.userIdOrSub)}/unban`,
        {
          body: {
            reason: input.reason,
            ...(input.totpCode ? { totpCode: input.totpCode } : {}),
          },
        },
      );
    },

    revokeUserSessions(input) {
      if (isWidget) {
        return http.request("POST", `${widgetPrefix}/users/sessions/revoke`, {
          body: { sub: input.userIdOrSub },
        });
      }
      return http.request(
        "POST",
        `/platform/users/${encodeURIComponent(input.userIdOrSub)}/sessions/revoke-all`,
        {
          body: {
            ...(input.reason ? { reason: input.reason } : {}),
            ...(input.totpCode ? { totpCode: input.totpCode } : {}),
          },
        },
      );
    },

    async deleteUser(input) {
      assertConsoleOnly(transportKind, "/platform/users/:userId");
      return http.request("DELETE", `/platform/users/${encodeURIComponent(input.userId)}`, {
        body: {
          ...(input.reason ? { reason: input.reason } : {}),
          ...(input.totpCode ? { totpCode: input.totpCode } : {}),
        },
      });
    },

    async impersonateUser(input) {
      assertConsoleOnly(transportKind, "impersonate");
      return http.request<AdminImpersonationResult>("POST", "/platform/admin/impersonate", {
        body: input,
      });
    },

    async stopImpersonating() {
      assertConsoleOnly(transportKind, "stop-impersonating");
      return http.request("POST", "/platform/admin/stop-impersonating", { body: {} });
    },

    async readSiteClaims(siteId, sub) {
      assertConsoleOnly(transportKind, "/platform/sites/:siteId/claims");
      return http.request("GET", `/platform/sites/${encodeURIComponent(siteId)}/claims`, {
        query: sub ? { sub } : undefined,
      });
    },

    async defineSiteClaim(siteId, input) {
      assertConsoleOnly(transportKind, "/platform/sites/:siteId/claims");
      return http.request("POST", `/platform/sites/${encodeURIComponent(siteId)}/claims`, {
        body: input,
      });
    },

    async writeSiteClaim(input) {
      if (isWidget) {
        return http.request("PUT", `${widgetPrefix}/claims`, {
          body: { sub: input.sub, claimName: input.claimName, value: input.value },
        });
      }
      if (!input.siteId) {
        throw new BandAuthError({
          status: 400,
          code: BandAuthErrorCode.invalid_request,
          error: BandAuthErrorCode.invalid_request,
          message: "控制台模式写入 Claim 必须提供 siteId",
        });
      }
      return http.request("PUT", `/platform/sites/${encodeURIComponent(input.siteId)}/claims`, {
        body: { sub: input.sub, claimName: input.claimName, value: input.value },
      });
    },

    async listSiteUsers(siteId) {
      assertConsoleOnly(transportKind, "/platform/sites/:siteId/users");
      return http.request("GET", `/platform/sites/${encodeURIComponent(siteId)}/users`);
    },

    listWidgetOrganizations() {
      return http.request("GET", `${widgetPrefix}/organizations`);
    },

    mutateWidgetOrganization(body) {
      return http.request("POST", `${widgetPrefix}/organizations`, { body });
    },

    async listSessions(params) {
      assertConsoleOnly(transportKind, "/platform/sessions");
      return http.request("GET", "/platform/sessions", { query: params });
    },

    async forceRevokeSession(sessionId, reason) {
      assertConsoleOnly(transportKind, "/platform/sessions/:sessionId/revoke");
      return http.request(
        "POST",
        `/platform/sessions/${encodeURIComponent(sessionId)}/revoke`,
        { body: reason ? { reason } : {} },
      );
    },

    async listAuditLogs(params) {
      if (isWidget) {
        const res = await http.request<{ items: AdminAuditLogsResponse["items"] }>(
          "GET",
          `${widgetPrefix}/audit-logs`,
          { query: { limit: params?.limit } },
        );
        return {
          items: res.items ?? [],
          nextCursor: null,
          hasMore: false,
          limit: params?.limit ?? 50,
        };
      }
      return http.request<AdminAuditLogsResponse>("GET", "/platform/audit-logs", {
        query: params,
      });
    },

    async listSsoProviders() {
      assertConsoleOnly(transportKind, "/sso/providers");
      return http.request("GET", "/sso/providers");
    },

    async registerSsoProvider(input) {
      assertConsoleOnly(transportKind, "/sso/register");
      return http.request("POST", "/sso/register", { body: input });
    },

    async updateSsoProvider(input) {
      assertConsoleOnly(transportKind, "/sso/update-provider");
      return http.request("POST", "/sso/update-provider", { body: input });
    },

    async deleteSsoProvider(providerId) {
      assertConsoleOnly(transportKind, "/sso/delete-provider");
      return http.request("POST", "/sso/delete-provider", { body: { providerId } });
    },

    async requestSsoDomainVerification(_providerId) {
      assertConsoleOnly(transportKind, "/sso/request-domain-verification");
      throw new BandAuthError({
        status: 400,
        code: BandAuthErrorCode.CAPABILITY_DISABLED,
        error: BandAuthErrorCode.CAPABILITY_DISABLED,
        message: "SSO 域名 TXT 自动校验本期暂未启用，仅保留 console 契约占位",
      });
    },

    async verifySsoDomain(_providerId) {
      assertConsoleOnly(transportKind, "/sso/verify-domain");
      throw new BandAuthError({
        status: 400,
        code: BandAuthErrorCode.CAPABILITY_DISABLED,
        error: BandAuthErrorCode.CAPABILITY_DISABLED,
        message: "SSO 域名 TXT 自动校验本期暂未启用，仅保留 console 契约占位",
      });
    },

    listTenantSso(tenantId) {
      if (isWidget) {
        return http.request("GET", `${widgetPrefix}/sso`);
      }
      return http.request("GET", `/platform/tenants/${encodeURIComponent(tenantId)}/sso`);
    },

    bindTenantSso(tenantId, input) {
      if (isWidget) {
        return http.request("POST", `${widgetPrefix}/sso`, { body: input });
      }
      return http.request("POST", `/platform/tenants/${encodeURIComponent(tenantId)}/sso`, {
        body: input,
      });
    },

    async listTenantScim(tenantId) {
      assertConsoleOnly(transportKind, "/platform/tenants/:tenantId/scim/connections");
      return http.request(
        "GET",
        `/platform/tenants/${encodeURIComponent(tenantId)}/scim/connections`,
      );
    },

    async createTenantScim(tenantId, input = {}) {
      assertConsoleOnly(transportKind, "/platform/tenants/:tenantId/scim/connections");
      return http.request(
        "POST",
        `/platform/tenants/${encodeURIComponent(tenantId)}/scim/connections`,
        { body: input },
      );
    },

    async revokeTenantScim(tenantId, connectionId) {
      assertConsoleOnly(transportKind, "/platform/tenants/:tenantId/scim/connections/:connectionId");
      return http.request(
        "DELETE",
        `/platform/tenants/${encodeURIComponent(tenantId)}/scim/connections/${encodeURIComponent(connectionId)}`,
      );
    },

    async listWebhooks(tenantId, poolId) {
      assertConsoleOnly(transportKind, "/platform/tenants/:tenantId/webhooks");
      return http.request(
        "GET",
        `/platform/tenants/${encodeURIComponent(tenantId)}/webhooks`,
        { query: poolId ? { poolId } : undefined },
      );
    },

    async createWebhook(tenantId, input) {
      assertConsoleOnly(transportKind, "/platform/tenants/:tenantId/webhooks");
      return http.request(
        "POST",
        `/platform/tenants/${encodeURIComponent(tenantId)}/webhooks`,
        { body: input },
      );
    },

    async updateWebhook(webhookId, input) {
      assertConsoleOnly(transportKind, "/platform/webhooks/:webhookId");
      return http.request("PATCH", `/platform/webhooks/${encodeURIComponent(webhookId)}`, {
        body: input,
      });
    },

    async deleteWebhook(webhookId, totpCode) {
      assertConsoleOnly(transportKind, "/platform/webhooks/:webhookId");
      return http.request("DELETE", `/platform/webhooks/${encodeURIComponent(webhookId)}`, {
        body: totpCode ? { totpCode } : {},
      });
    },

    async rotateWebhookSecret(webhookId, totpCode) {
      assertConsoleOnly(transportKind, "/platform/webhooks/:webhookId/rotate-secret");
      return http.request(
        "POST",
        `/platform/webhooks/${encodeURIComponent(webhookId)}/rotate-secret`,
        { body: totpCode ? { totpCode } : {} },
      );
    },

    async testWebhook(webhookId) {
      assertConsoleOnly(transportKind, "/platform/webhooks/:webhookId/test");
      return http.request("POST", `/platform/webhooks/${encodeURIComponent(webhookId)}/test`, {
        body: {},
      });
    },

    async listWebhookDeliveries(webhookId) {
      assertConsoleOnly(transportKind, "/platform/webhooks/:webhookId/deliveries");
      return http.request(
        "GET",
        `/platform/webhooks/${encodeURIComponent(webhookId)}/deliveries`,
      );
    },
  };
}

/**
 * 解析并缓存当前上下文的管理端双传输层客户端：
 * 优先使用组件 props 传入的 `transportOverride` / `clientOverride`，否则继承 `<BandAuthProvider>` 的 transport 与 baseUrl。
 */
export function useAdminClient(
  transportOverride?: BandAuthTransport,
  clientOverride?: BandAuthAdminClient,
): BandAuthAdminClient {
  const { client, transport: providerTransport } = useBandAuth();

  return useMemo(() => {
    if (clientOverride) return clientOverride;
    const activeTransport = transportOverride ?? providerTransport;
    if (activeTransport?.kind === "widget") {
      return createAdminClient({ transport: activeTransport });
    }
    return createAdminClient({
      transport: {
        kind: "console",
        baseUrl: activeTransport?.baseUrl ?? client.baseUrl,
      },
    });
  }, [client.baseUrl, clientOverride, providerTransport, transportOverride]);
}

/**
 * @band-auth/js — API Key 管理数据层（支持用户级与 `organizationId` 组织级）。
 * 对应 `@better-auth/api-key` 插件端点。
 */

import type { HttpTransport } from "./transport.js";

export interface ApiKeyRecord {
  id: string;
  name: string | null;
  start: string | null;
  prefix: string | null;
  userId?: string;
  referenceId?: string;
  configId?: string;
  enabled: boolean;
  rateLimitEnabled: boolean;
  rateLimitTimeWindow?: number | null;
  rateLimitMax?: number | null;
  requestCount: number;
  remaining?: number | null;
  lastRequest?: string | null;
  refillAmount?: number | null;
  refillInterval?: number | null;
  lastRefillAt?: string | null;
  expiresAt?: string | null;
  metadata?: Record<string, unknown> | null;
  permissions?: Record<string, string[]> | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiKeyCreatedRecord extends ApiKeyRecord {
  /** 完整明文密钥，仅在创建时返回一次 */
  key: string;
}

export interface CreateApiKeyInput {
  configId?: string;
  name?: string;
  expiresIn?: number | null;
  prefix?: string;
  remaining?: number | null;
  metadata?: Record<string, unknown>;
  permissions?: Record<string, string[]>;
  organizationId?: string;
}

export interface GetApiKeyInput {
  id: string;
  configId?: string;
  organizationId?: string;
}

export interface ListApiKeysQuery {
  configId?: string;
  organizationId?: string;
  limit?: number;
  offset?: number;
  sortBy?: string;
  sortDirection?: "asc" | "desc";
}

export interface ListApiKeysResponse {
  apiKeys: ApiKeyRecord[];
  total: number;
  limit?: number | null;
  offset?: number | null;
}

export interface UpdateApiKeyInput {
  keyId: string;
  configId?: string;
  organizationId?: string;
  name?: string;
  enabled?: boolean;
  remaining?: number;
  refillAmount?: number;
  refillInterval?: number;
  metadata?: Record<string, unknown>;
  expiresIn?: number | null;
  rateLimitEnabled?: boolean;
  permissions?: Record<string, string[]> | null;
}

export interface DeleteApiKeyInput {
  keyId: string;
  configId?: string;
  organizationId?: string;
}

export interface ApiKeyApi {
  create(input: CreateApiKeyInput): Promise<ApiKeyCreatedRecord>;
  get(input: string | GetApiKeyInput): Promise<ApiKeyRecord>;
  list(query?: ListApiKeysQuery): Promise<ListApiKeysResponse>;
  update(input: UpdateApiKeyInput): Promise<ApiKeyRecord>;
  delete(input: string | DeleteApiKeyInput): Promise<{ success: boolean }>;
}

/** 依据显式 configId 或 organizationId 自动推导 Better Auth apiKey 双 config 标识。 */
function resolveApiKeyConfigId(configId?: string, organizationId?: string): string | undefined {
  const explicit = configId?.trim();
  if (explicit) return explicit;
  return organizationId?.trim() ? "organization" : undefined;
}

/** 创建 API Key 管理 API 集合。 */
export function createApiKeyApi(transport: HttpTransport): ApiKeyApi {
  return {
    create(input) {
      const resolvedConfigId = resolveApiKeyConfigId(input.configId, input.organizationId);
      const body: CreateApiKeyInput = resolvedConfigId
        ? { ...input, configId: resolvedConfigId }
        : input;
      return transport.request<ApiKeyCreatedRecord>("POST", "/api-key/create", {
        body,
      });
    },

    get(input) {
      const params = typeof input === "string" ? { id: input } : input;
      const resolvedConfigId = resolveApiKeyConfigId(params.configId, params.organizationId);
      return transport.request<ApiKeyRecord>("GET", "/api-key/get", {
        query: {
          id: params.id,
          configId: resolvedConfigId,
        },
      });
    },

    list(query) {
      const resolvedConfigId = query
        ? resolveApiKeyConfigId(query.configId, query.organizationId)
        : undefined;
      return transport.request<ListApiKeysResponse>("GET", "/api-key/list", {
        query: query
          ? {
              configId: resolvedConfigId,
              organizationId: query.organizationId,
              limit: query.limit,
              offset: query.offset,
              sortBy: query.sortBy,
              sortDirection: query.sortDirection,
            }
          : undefined,
      });
    },

    update(input) {
      const { organizationId, ...rest } = input;
      const resolvedConfigId = resolveApiKeyConfigId(input.configId, organizationId);
      return transport.request<ApiKeyRecord>("POST", "/api-key/update", {
        body: resolvedConfigId ? { ...rest, configId: resolvedConfigId } : rest,
      });
    },

    delete(input) {
      const raw = typeof input === "string" ? { keyId: input } : input;
      const { organizationId, ...rest } = raw;
      const resolvedConfigId = resolveApiKeyConfigId(raw.configId, organizationId);
      return transport.request<{ success: boolean }>("POST", "/api-key/delete", {
        body: resolvedConfigId ? { ...rest, configId: resolvedConfigId } : rest,
      });
    },
  };
}

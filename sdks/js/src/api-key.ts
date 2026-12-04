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
}

export interface ApiKeyApi {
  create(input: CreateApiKeyInput): Promise<ApiKeyCreatedRecord>;
  get(input: string | GetApiKeyInput): Promise<ApiKeyRecord>;
  list(query?: ListApiKeysQuery): Promise<ListApiKeysResponse>;
  update(input: UpdateApiKeyInput): Promise<ApiKeyRecord>;
  delete(input: string | DeleteApiKeyInput): Promise<{ success: boolean }>;
}

/** 创建 API Key 管理 API 集合。 */
export function createApiKeyApi(transport: HttpTransport): ApiKeyApi {
  return {
    create(input) {
      return transport.request<ApiKeyCreatedRecord>("POST", "/api-key/create", {
        body: input,
      });
    },

    get(input) {
      const params = typeof input === "string" ? { id: input } : input;
      return transport.request<ApiKeyRecord>("GET", "/api-key/get", {
        query: {
          id: params.id,
          configId: params.configId,
        },
      });
    },

    list(query) {
      return transport.request<ListApiKeysResponse>("GET", "/api-key/list", {
        query: query
          ? {
              configId: query.configId,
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
      return transport.request<ApiKeyRecord>("POST", "/api-key/update", {
        body: input,
      });
    },

    delete(input) {
      const body = typeof input === "string" ? { keyId: input } : input;
      return transport.request<{ success: boolean }>("POST", "/api-key/delete", {
        body,
      });
    },
  };
}

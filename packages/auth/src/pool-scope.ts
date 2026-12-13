/**
 * 用户池数据隔离模型登记、Schema 注入与 D1 Adapter 包装器（ADR-004）。
 *
 * 设计要点：
 * 1. MODEL_SCOPE 显式登记全部 Better Auth 核心表、官方插件表与平台治理表（cid*）的隔离归属；
 * 2. poolScopePlugin 为当前启用的 "pool" 作用域模型注入 poolId 字段与复合索引；
 * 3. createScopedDatabaseFactory 采用同步工厂 + getAdapter + lazy 包装 DBAdapter，
 *    覆盖 8 个基础 CRUD 及 consumeOne / incrementOne / transaction，同时对 rateLimit 走 key 前缀隔离；
 * 4. buildPoolSubjectScopePlugin 在 subScope === "pool" 时统一改写 OIDC 协议出口（id_token / userinfo / introspect）的 sub，
 *    确保同池多应用下与 @idp/governance 计算出的 pairwise sub 100% 一致。
 */
import type { BetterAuthPlugin } from "@better-auth/core";
import { createAuthMiddleware } from "@better-auth/core/api";
import type { BetterAuthOptions } from "better-auth";
import { getAdapter } from "better-auth/db/adapter";
import { signJWT, type JWSAlgorithms, type JwtOptions } from "better-auth/plugins";
import { OIDC_RESERVED_CLAIMS, type PoolContext } from "@idp/contracts";
import {
  computeSubjectForClient,
  sha256Base64Url,
  type GovernancePluginOptions,
} from "@idp/governance";
import { resolveOidcExtraClaimsBundle } from "./oidc-claims.ts";

export type ScopedGovernanceAdapter = NonNullable<
  GovernancePluginOptions["getPoolAdapter"]
> extends (poolId: string) => infer R
  ? R
  : never;

export type ModelScopeType = "pool" | "global" | "key_prefixed";

/**
 * 全仓数据表用户池隔离登记表（由 check-architecture.mjs 第 12 项门禁校验 100% 覆盖率）。
 * - "pool"：表含 poolId 列，由适配器层自动写入并强制 AND poolId = ? 过滤；
 * - "key_prefixed"：表结构不变（如 rateLimit），由适配器层自动附加/剥离 `${poolId}:` 前缀；
 * - "global"：平台/租户/应用治理表，由治理层显式按 tenantId / poolId 做权限与归属过滤。
 */
export const MODEL_SCOPE: Record<string, ModelScopeType> = {
  // Better Auth 核心表与官方插件表（池隔离）
  user: "pool",
  session: "pool",
  account: "pool",
  verification: "pool",
  jwks: "pool",
  oauthClient: "pool",
  oauthResource: "pool",
  oauthClientResource: "pool",
  oauthRefreshToken: "pool",
  oauthAccessToken: "pool",
  oauthConsent: "pool",
  oauthClientAssertion: "pool",
  twoFactor: "pool",
  passkey: "pool",
  organization: "pool",
  member: "pool",
  invitation: "pool",
  team: "pool",
  teamMember: "pool",
  organizationRole: "pool",
  ssoProvider: "pool",
  apikey: "pool",
  deviceCode: "pool",
  scimProvider: "pool",
  scimManagedConnection: "pool",
  scimManagedCredential: "pool",
  scimManagedConnectionEvent: "pool",
  scimConnectionBinding: "pool",
  scimIdentityTombstone: "pool",
  scimSubject: "pool",
  scimUser: "pool",
  scimProjectionGrant: "pool",
  scimGroup: "pool",
  scimGroupMember: "pool",

  // 限流表（Better Auth 覆盖插件 schema，通过 key 前缀 `${poolId}:` 隔离）
  rateLimit: "key_prefixed",

  // 平台级与租户/应用治理表（全局共享或由治理端点显式按 tenantId/poolId 过滤）
  cidTenant: "global",
  cidUserPool: "global",
  cidTenantDomain: "global",
  cidPlatformSettings: "global",
  cidTenantSite: "global",
  cidTenantMembership: "global",
  cidSiteGrant: "global",
  cidPlatformPolicy: "global",
  cidTenantPolicy: "global",
  cidSitePolicy: "global",
  cidTenantAdmin: "global",
  cidTenantAdminInvitation: "global",
  cidClientAdminGrant: "global",
  cidClientUserBlock: "global",
  cidLoginMethod: "global",
  cidPreviewTicket: "global",
  cidClaimDefinition: "global",
  cidUserSiteClaim: "global",
  cidAdminStepUp: "global",
  cidBlindMatchQuota: "global",
  cidAuditLog: "global",
  cidEventOutbox: "global",
  cidEventReceipt: "global",
  cidDeletedIdentityTombstone: "global",
  cidAccountDeletionRequest: "global",
  cidEmailChangeRequest: "global",
  cidSmsQuota: "global",
  cidAccountClaim: "global",
  cidSsoTenantBinding: "global",
  cidScimTenantToken: "global",
  cidTenantWebhook: "global",
  cidUpgradeRun: "global",
};

const DEFAULT_ACTIVE_POOL_MODELS = Object.entries(MODEL_SCOPE)
  .filter(([model, scope]) => scope === "pool" && model !== "scimProvider")
  .map(([model]) => model);

function buildPoolIndexesForModel(
  model: string,
  modelFields?: ReadonlySet<string>,
): Array<{ fields: [string, ...string[]]; unique?: boolean }> {
  const indexes: Array<{ fields: [string, ...string[]]; unique?: boolean }> = [
    { fields: ["poolId"] },
  ];
  const hasAll = (fields: string[]) =>
    !modelFields || fields.every((field) => field === "poolId" || modelFields.has(field));

  // 注意：poolId 为 required: false，Better Auth 禁止在 schema.indexes 直接设 unique: true；
  // 以下复合普通索引由 generate-d1-sql.ts 后处理升级为 CREATE UNIQUE INDEX。
  if (model === "user") {
    for (const col of ["email", "username", "phoneNumber"]) {
      if (hasAll([col])) {
        indexes.push({ fields: ["poolId", col] });
      }
    }
  } else if (model === "account") {
    if (hasAll(["providerId", "accountId"])) {
      indexes.push({ fields: ["poolId", "providerId", "accountId"] });
    }
  } else if (model === "organization") {
    if (hasAll(["slug"])) {
      indexes.push({ fields: ["poolId", "slug"] });
    }
  } else if (model === "ssoProvider") {
    if (hasAll(["providerId"])) {
      indexes.push({ fields: ["poolId", "providerId"] });
    }
  }
  return indexes;
}

/**
 * 为已启用的池作用域模型注入 `poolId` 字段及复合索引元数据。
 * 仅对本次装配中实际存在的模型注入，避免为未启用插件生成空表。
 */
export function poolScopePlugin(
  activeModels?: Iterable<string>,
  activeModelFields?: ReadonlyMap<string, ReadonlySet<string>>,
): BetterAuthPlugin {
  const schema: NonNullable<BetterAuthPlugin["schema"]> = {};
  const candidates = activeModels ? Array.from(activeModels) : DEFAULT_ACTIVE_POOL_MODELS;

  for (const model of candidates) {
    if (MODEL_SCOPE[model] !== "pool") continue;
    schema[model] = {
      fields: {
        poolId: {
          type: "string",
          required: false,
          defaultValue: "platform",
          input: false,
        },
      },
      indexes: buildPoolIndexesForModel(model, activeModelFields?.get(model)),
    };
  }

  return {
    id: "pool-scope",
    schema,
  };
}

export interface AdapterWhere {
  field: string;
  value: unknown;
  operator?: string;
  connector?: "AND" | "OR";
  mode?: "sensitive" | "insensitive";
}

export type RawAdapterMethods = Record<string, (...args: unknown[]) => Promise<unknown>>;

/**
 * 将底层 D1 `DBAdapter` 解析器包装为锁定到指定 `poolId` 的隔离适配器：
 * - 拦截 8 个 CRUD + `consumeOne`、`incrementOne`、`transaction`；
 * - 对 "pool" 模型强制写入 `poolId` 并追加 `AND poolId = ?` 过滤；
 * - 对 "key_prefixed"（`rateLimit`）自动附加并剥离 `${poolId}:` 前缀。
 */
export function scopeAdapterToPool(
  resolveBase: () => Promise<RawAdapterMethods>,
  poolId: string,
): Record<string, unknown> {
  const normalizedPoolId = poolId.trim() || "platform";
  const keyPrefix = `${normalizedPoolId}:`;

  const isPoolModel = (model: string): boolean => MODEL_SCOPE[model] === "pool";
  const isKeyPrefixedModel = (model: string): boolean => MODEL_SCOPE[model] === "key_prefixed";

  const prefixRateLimitValue = (value: unknown): unknown => {
    if (typeof value === "string") {
      return value.startsWith(keyPrefix) ? value : `${keyPrefix}${value}`;
    }
    if (Array.isArray(value)) {
      return value.map((item) =>
        typeof item === "string" ? (item.startsWith(keyPrefix) ? item : `${keyPrefix}${item}`) : item,
      );
    }
    return value;
  };

  const stripKeyPrefix = <T>(model: string, result: T): T => {
    if (!isKeyPrefixedModel(model) || !result) return result;
    if (Array.isArray(result)) {
      return result.map((row) => stripKeyPrefix(model, row)) as unknown as T;
    }
    if (typeof result === "object" && "key" in (result as Record<string, unknown>)) {
      const record = result as Record<string, unknown>;
      if (typeof record.key === "string" && record.key.startsWith(keyPrefix)) {
        return { ...record, key: record.key.slice(keyPrefix.length) } as unknown as T;
      }
    }
    return result;
  };

  const appendScopeWhere = (
    model: string,
    where?: AdapterWhere[],
  ): AdapterWhere[] | undefined => {
    if (isKeyPrefixedModel(model)) {
      if (!Array.isArray(where)) return where;
      return where.map((clause) =>
        clause.field === "key" ? { ...clause, value: prefixRateLimitValue(clause.value) } : clause,
      );
    }
    if (!isPoolModel(model)) return where;
    // 剥离外部误传或恶意构造的 poolId 条件，始终强制绑定当前池
    const sanitized = (Array.isArray(where) ? where : []).filter(
      (clause) => clause.field !== "poolId",
    );
    sanitized.push({
      field: "poolId",
      value: normalizedPoolId,
      operator: "eq",
      connector: "AND",
    });
    return sanitized;
  };

  const injectScopeData = (
    model: string,
    data: Record<string, unknown>,
  ): Record<string, unknown> => {
    if (isKeyPrefixedModel(model) && "key" in data) {
      return { ...data, key: prefixRateLimitValue(data.key) };
    }
    if (!isPoolModel(model)) return data;
    return { ...data, poolId: normalizedPoolId };
  };

  const sanitizeUpdateData = (
    model: string,
    data: Record<string, unknown>,
  ): Record<string, unknown> => {
    if (isKeyPrefixedModel(model) && "key" in data) {
      return { ...data, key: prefixRateLimitValue(data.key) };
    }
    if (!isPoolModel(model) || !("poolId" in data)) return data;
    const copy = { ...data };
    delete copy.poolId;
    return copy;
  };

  const wrapAdapter = (resolveInnerBase: () => Promise<RawAdapterMethods>) => {
    const wrapped: Record<string, unknown> = {
      id: "kysely",
      options: {
        adapterConfig: { adapterId: "kysely", adapterName: "Pool Scoped D1 Adapter" },
      },
      async create(args: {
        model: string;
        data: Record<string, unknown>;
        select?: string[];
        forceAllowId?: boolean;
      }) {
        const base = await resolveInnerBase();
        const res = await base.create!({
          ...args,
          data: injectScopeData(args.model, args.data),
        });
        return stripKeyPrefix(args.model, res);
      },
      async findOne(args: {
        model: string;
        where: AdapterWhere[];
        select?: string[];
        join?: unknown;
      }) {
        const base = await resolveInnerBase();
        const res = await base.findOne!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
        });
        return stripKeyPrefix(args.model, res);
      },
      async findMany(args: {
        model: string;
        where?: AdapterWhere[];
        limit?: number;
        select?: string[];
        sortBy?: unknown;
        offset?: number;
        join?: unknown;
      }) {
        const base = await resolveInnerBase();
        const res = await base.findMany!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
        });
        return stripKeyPrefix(args.model, res);
      },
      async count(args: { model: string; where?: AdapterWhere[] }) {
        const base = await resolveInnerBase();
        return base.count!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
        });
      },
      async update(args: {
        model: string;
        where: AdapterWhere[];
        update: Record<string, unknown>;
      }) {
        const base = await resolveInnerBase();
        const res = await base.update!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
          update: sanitizeUpdateData(args.model, args.update),
        });
        return stripKeyPrefix(args.model, res);
      },
      async updateMany(args: {
        model: string;
        where: AdapterWhere[];
        update: Record<string, unknown>;
      }) {
        const base = await resolveInnerBase();
        return base.updateMany!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
          update: sanitizeUpdateData(args.model, args.update),
        });
      },
      async delete(args: { model: string; where: AdapterWhere[] }) {
        const base = await resolveInnerBase();
        return base.delete!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
        });
      },
      async deleteMany(args: { model: string; where: AdapterWhere[] }) {
        const base = await resolveInnerBase();
        return base.deleteMany!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
        });
      },
      async consumeOne(args: { model: string; where: AdapterWhere[] }) {
        const base = await resolveInnerBase();
        const res = await base.consumeOne!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
        });
        return stripKeyPrefix(args.model, res);
      },
      async incrementOne(args: {
        model: string;
        where: AdapterWhere[];
        increment: Record<string, number>;
        set?: Record<string, unknown>;
      }) {
        const base = await resolveInnerBase();
        const res = await base.incrementOne!({
          ...args,
          where: appendScopeWhere(args.model, args.where),
          set: args.set ? sanitizeUpdateData(args.model, args.set) : args.set,
        });
        return stripKeyPrefix(args.model, res);
      },
      async transaction<R>(cb: (trxAdapter: unknown) => Promise<R>): Promise<R> {
        const base = await resolveInnerBase();
        return (base.transaction as (fn: (tx: unknown) => Promise<R>) => Promise<R>)(
          async (innerTx) => {
            const wrappedTx = wrapAdapter(async () => innerTx as RawAdapterMethods);
            return cb(wrappedTx);
          },
        );
      },
    };
    return wrapped;
  };

  return wrapAdapter(resolveBase);
}

/**
 * 构造池作用域同步 D1 适配器工厂。
 */
export function createScopedDatabaseFactory(
  db: D1Database | BetterAuthOptions["database"],
  poolId: string,
  opts?: { onBaseAdapter?: (baseAdapterPromise: Promise<RawAdapterMethods>) => void },
): NonNullable<BetterAuthOptions["database"]> {
  return ((options: BetterAuthOptions) => {
    const baseAdapterPromise = getAdapter({
      ...options,
      database: db as BetterAuthOptions["database"],
    }) as unknown as Promise<RawAdapterMethods>;
    opts?.onBaseAdapter?.(baseAdapterPromise);
    return scopeAdapterToPool(() => baseAdapterPromise, poolId);
  }) as unknown as NonNullable<BetterAuthOptions["database"]>;
}

/**
 * 为治理控制面生成按显式 `targetPoolId` 获取目标池隔离适配器的工厂函数。
 * 供 `@idp/governance` 在已校验 RBAC 后跨池管理指定池的 `oauthClient` / `user` / `session` 等表。
 */
export function createPoolAdapterGetter(
  baseAdapterPromiseOrResolver:
    | Promise<RawAdapterMethods>
    | (() => Promise<RawAdapterMethods>),
): (targetPoolId: string) => ScopedGovernanceAdapter {
  const resolveBase =
    typeof baseAdapterPromiseOrResolver === "function"
      ? baseAdapterPromiseOrResolver
      : () => baseAdapterPromiseOrResolver;
  const cache = new Map<string, ScopedGovernanceAdapter>();

  return (targetPoolId: string): ScopedGovernanceAdapter => {
    const normalized = targetPoolId.trim() || "platform";
    const cached = cache.get(normalized);
    if (cached) return cached;
    const scoped = scopeAdapterToPool(resolveBase, normalized) as unknown as ScopedGovernanceAdapter;
    cache.set(normalized, scoped);
    return scoped;
  };
}

const ALLOWED_ORG_CLAIM_KEYS = new Set<string>([
  "org_id",
  "org_slug",
  "org_name",
  "org_role",
  "org_ids",
]);
const FORBIDDEN_PROTO_KEYS = new Set<string>(["__proto__", "constructor", "prototype"]);

function buildSafeExtraClaims(
  bundle: { siteClaims: Record<string, unknown>; orgClaims: Record<string, unknown> } | null,
): Record<string, unknown> | null {
  if (!bundle) return null;
  const safe: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(bundle.siteClaims)) {
    if (OIDC_RESERVED_CLAIMS.has(key) || FORBIDDEN_PROTO_KEYS.has(key)) continue;
    safe[key] = value;
  }
  for (const [key, value] of Object.entries(bundle.orgClaims)) {
    if (!ALLOWED_ORG_CLAIM_KEYS.has(key)) continue;
    safe[key] = value;
  }
  return Object.keys(safe).length > 0 ? safe : null;
}

function decodeJwtSegmentJson(segment?: string): Record<string, unknown> | null {
  if (!segment) return null;
  try {
    const base64 = segment.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function decodeJwtUnsafe(token: string): {
  header: Record<string, unknown> | null;
  payload: Record<string, unknown> | null;
} {
  const parts = token.split(".");
  if (parts.length !== 3) return { header: null, payload: null };
  return {
    header: decodeJwtSegmentJson(parts[0]),
    payload: decodeJwtSegmentJson(parts[1]),
  };
}

async function readReturnedJson(
  returned: unknown,
): Promise<{ data: Record<string, unknown>; response?: Response } | null> {
  if (!returned) return null;
  if (returned instanceof Response) {
    const ct = (returned.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.includes("application/json")) return null;
    const data = (await returned.clone().json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!data || typeof data !== "object" || Array.isArray(data)) return null;
    return { data, response: returned };
  }
  if (typeof returned === "object" && !Array.isArray(returned)) {
    return { data: { ...(returned as Record<string, unknown>) } };
  }
  return null;
}

function buildJsonHookResult(
  ctx: { json: (data: Record<string, unknown>) => unknown },
  data: Record<string, unknown>,
  originalResponse?: Response,
) {
  if (originalResponse) {
    const headers = new Headers(originalResponse.headers);
    headers.delete("content-length");
    return new Response(JSON.stringify(data), {
      status: originalResponse.status,
      statusText: originalResponse.statusText,
      headers,
    });
  }
  return ctx.json(data);
}

interface ScopedAdapterLookup {
  findOne<T = Record<string, unknown>>(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
  }): Promise<T | null>;
  findMany<T = Record<string, unknown>>(args: {
    model: string;
    where?: Array<{ field: string; value: unknown; operator?: string }>;
    limit?: number;
  }): Promise<T[]>;
  create<T = Record<string, unknown>>(args: {
    model: string;
    data: Record<string, unknown>;
  }): Promise<T>;
  update<T = Record<string, unknown>>(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
    update: Record<string, unknown>;
  }): Promise<T | null>;
  updateMany(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
    update: Record<string, unknown>;
  }): Promise<number>;
  delete(args: {
    model: string;
    where: Array<{ field: string; value: unknown; operator?: string }>;
  }): Promise<void>;
  count(args: {
    model: string;
    where?: Array<{ field: string; value: unknown; operator?: string }>;
  }): Promise<number>;
}

async function resolvePoolPairwiseSubForClient(
  adapter: ScopedAdapterLookup,
  params: {
    userId: string;
    clientId: string;
    poolContext: PoolContext;
    pairwiseSecret: string;
  },
): Promise<string | null> {
  const client = await adapter.findOne<{
    clientId: string;
    subjectType?: string | null;
  }>({
    model: "oauthClient",
    where: [{ field: "clientId", value: params.clientId }],
  });
  if (!client || client.subjectType !== "pairwise") {
    return null;
  }

  return computeSubjectForClient(adapter, {
    userId: params.userId,
    clientId: params.clientId,
    pairwiseSecret: params.pairwiseSecret,
    poolContext: params.poolContext,
  });
}

/**
 * 当 `poolContext.subScope === "pool"` 时对齐 `@better-auth/oauth-provider` 的 pairwise `sub`：
 * Better Auth 1.7.29 原生仅支持基于首个 redirectUri host 计算 pairwise `sub`，
 * 故在 `/oauth2/token`、`/oauth2/userinfo`、`/oauth2/introspect` 出口按同池 sector
 * (`pool:${poolSlug || tenantSlug}`) 统一改写，保证多应用共享同一 `sub` 且与治理 API 一致。
 */
export function buildPoolSubjectScopePlugin(params: {
  poolContext: PoolContext;
  pairwiseSecret: string;
  jwtOptions?: JwtOptions;
}): BetterAuthPlugin {
  const { poolContext, pairwiseSecret, jwtOptions } = params;

  return {
    id: "pool-subject-scope",
    hooks: {
      after: [
        {
          matcher: (ctx) => ctx.path === "/oauth2/token",
          handler: createAuthMiddleware(async (ctx) => {
            const parsed = await readReturnedJson(ctx.context.returned);
            if (!parsed) return;
            const { data, response } = parsed;
            if (typeof data.id_token !== "string" || typeof data.access_token !== "string") {
              return;
            }
            const { header, payload } = decodeJwtUnsafe(data.id_token);
            if (!payload) return;

            const adapter = ctx.context.adapter as unknown as ScopedAdapterLookup;
            const tokenHash = await sha256Base64Url(data.access_token);
            const accessRow = await adapter.findOne<{
              userId?: string | null;
              clientId: string;
              sessionId?: string | null;
            }>({
              model: "oauthAccessToken",
              where: [{ field: "token", value: tokenHash }],
            });
            if (!accessRow?.userId || !accessRow.clientId) return;

            const [poolSub, extraBundle] = await Promise.all([
              pairwiseSecret
                ? resolvePoolPairwiseSubForClient(adapter, {
                    userId: accessRow.userId,
                    clientId: accessRow.clientId,
                    poolContext,
                    pairwiseSecret,
                  })
                : Promise.resolve(null),
              resolveOidcExtraClaimsBundle(adapter, {
                clientId: accessRow.clientId,
                userId: accessRow.userId,
                sessionId: accessRow.sessionId ?? null,
              }),
            ]);
            const safeExtraClaims = buildSafeExtraClaims(extraBundle);
            const shouldRewriteSub = Boolean(poolSub && payload.sub !== poolSub);
            if (!shouldRewriteSub && !safeExtraClaims) return;

            const signingKeyId =
              typeof header?.kid === "string" && header.kid.trim() ? header.kid.trim() : undefined;
            const signingAlgorithm =
              typeof header?.alg === "string" && header.alg.trim()
                ? (header.alg.trim() as JWSAlgorithms)
                : undefined;

            // 先展开 safeExtraClaims 再覆盖原生 payload 与派生 sub，防止自定义 Claim 篡改保留字段
            const nextPayload: Record<string, unknown> = {
              ...(safeExtraClaims ?? {}),
              ...payload,
              ...(shouldRewriteSub && poolSub ? { sub: poolSub } : {}),
            };
            const baseSignArgs = { options: jwtOptions, payload: nextPayload, ...(signingAlgorithm ? { signingAlgorithm } : {}) };
            let reSignedIdToken: string;
            try {
              reSignedIdToken = await signJWT(ctx as never, { ...baseSignArgs, ...(signingKeyId ? { signingKeyId } : {}) });
            } catch (err) {
              if (!signingKeyId) throw err;
              reSignedIdToken = await signJWT(ctx as never, baseSignArgs);
            }
            data.id_token = reSignedIdToken;
            return buildJsonHookResult(ctx, data, response);
          }),
        },
        {
          matcher: (ctx) => ctx.path === "/oauth2/userinfo",
          handler: createAuthMiddleware(async (ctx) => {
            const parsed = await readReturnedJson(ctx.context.returned);
            if (!parsed) return;
            const { data, response } = parsed;
            if (typeof data.sub !== "string") return;

            const headers = ctx.headers ?? ctx.request?.headers;
            const authHeader = headers?.get("authorization") ?? "";
            const [scheme, rawToken] = authHeader.trim().split(/\s+/);
            if (scheme?.toLowerCase() !== "bearer" || !rawToken) return;

            const adapter = ctx.context.adapter as unknown as ScopedAdapterLookup;
            const tokenHash = await sha256Base64Url(rawToken);
            const accessRow = await adapter.findOne<{
              userId?: string | null;
              clientId: string;
              sessionId?: string | null;
            }>({
              model: "oauthAccessToken",
              where: [{ field: "token", value: tokenHash }],
            });
            if (!accessRow?.userId || !accessRow.clientId) return;

            const [poolSub, extraBundle] = await Promise.all([
              pairwiseSecret
                ? resolvePoolPairwiseSubForClient(adapter, {
                    userId: accessRow.userId,
                    clientId: accessRow.clientId,
                    poolContext,
                    pairwiseSecret,
                  })
                : Promise.resolve(null),
              resolveOidcExtraClaimsBundle(adapter, {
                clientId: accessRow.clientId,
                userId: accessRow.userId,
                sessionId: accessRow.sessionId ?? null,
              }),
            ]);
            const safeExtraClaims = buildSafeExtraClaims(extraBundle);
            const shouldRewriteSub = Boolean(poolSub && data.sub !== poolSub);
            if (!shouldRewriteSub && !safeExtraClaims) return;

            // 先展开 safeExtraClaims 再覆盖原生 data 与派生 sub
            const nextData: Record<string, unknown> = {
              ...(safeExtraClaims ?? {}),
              ...data,
              ...(shouldRewriteSub && poolSub ? { sub: poolSub } : {}),
            };
            return buildJsonHookResult(ctx, nextData, response);
          }),
        },
        {
          matcher: (ctx) => ctx.path === "/oauth2/introspect",
          handler: createAuthMiddleware(async (ctx) => {
            if (!pairwiseSecret) return;
            const parsed = await readReturnedJson(ctx.context.returned);
            if (!parsed) return;
            const { data, response } = parsed;
            if (data.active !== true || typeof data.sub !== "string") return;

            const body = (ctx.body ?? {}) as Record<string, unknown>;
            const rawTokenInput = typeof body.token === "string" ? body.token.trim() : "";
            const rawToken = rawTokenInput.replace(/^Bearer\s+/i, "").trim();
            if (!rawToken) return;

            const adapter = ctx.context.adapter as unknown as ScopedAdapterLookup;
            const tokenHash = await sha256Base64Url(rawToken);
            const accessRow = await adapter.findOne<{ userId?: string | null; clientId: string }>({
              model: "oauthAccessToken",
              where: [{ field: "token", value: tokenHash }],
            });
            if (!accessRow?.userId || !accessRow.clientId) return;

            const poolSub = await resolvePoolPairwiseSubForClient(adapter, {
              userId: accessRow.userId,
              clientId: accessRow.clientId,
              poolContext,
              pairwiseSecret,
            });
            if (!poolSub || data.sub === poolSub) return;

            data.sub = poolSub;
            return buildJsonHookResult(ctx, data, response);
          }),
        },
      ],
    },
  };
}

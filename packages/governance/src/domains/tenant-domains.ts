/**
 * 租户自定义域名治理域（ADR-004 Phase 2）：
 * - GET    /platform/tenants/:tenantId/domains
 * - POST   /platform/tenants/:tenantId/domains
 * - POST   /platform/domains/:domainId/refresh
 * - DELETE /platform/domains/:domainId
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import {
  AppError,
  isLocalhostHostname,
  isPrivateOrReservedHost,
  isPublicSuffixDomain,
  type TenantDomainDto,
  type TenantDomainKind,
  type TenantDomainStatus,
  type TenantDomainVerificationRecord,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
  canAccessTenant,
  getClientIp,
  safeParseJsonObject,
  toIsoString,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import { ensureTenantDefaultPool } from "./pools.ts";
import {
  errorResponse,
  getAdapter,
  getRequestHeaders,
  guardWriteRequest,
  jsonResponse,
  readJsonBody,
  readParam,
  readQueryParam,
  requireSessionAndActor,
  type PoolRow,
  type SiteRow,
  type TenantRow,
} from "./shared.ts";

export interface TenantDomainRow {
  id: string;
  hostname: string;
  tenantId: string;
  poolId: string;
  kind: string;
  status: string;
  cfHostnameId?: string | null;
  sslStatus?: string | null;
  verificationJson?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
}

interface CfCustomHostnamePayload {
  id?: string;
  hostname?: string;
  status?: string;
  ssl?: {
    status?: string;
    validation_records?: Array<{
      txt_name?: string;
      txt_value?: string;
      cname?: string;
      cname_target?: string;
    }>;
  };
  ownership_verification?: {
    type?: string;
    name?: string;
    value?: string;
  };
}

const DEFAULT_CF_API_BASE = "https://api.cloudflare.com/client/v4";
const FQDN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const DOMAIN_FAILED_STATUSES = new Set(["moved", "deleted", "blocked"]);
const SSL_FAILED_STATUSES = new Set(["validation_timed_out", "expired", "deleted"]);

function hasCfCredentials(options: GovernancePluginOptions): boolean {
  return Boolean(options.cfSaas?.zoneId?.trim() && options.cfSaas?.apiToken?.trim());
}

function getCfApiBase(options: GovernancePluginOptions): string {
  return (options.cfSaas?.apiBaseUrl?.trim() || DEFAULT_CF_API_BASE).replace(/\/+$/, "");
}

function getCfFetch(options: GovernancePluginOptions): typeof fetch {
  return options.cfSaas?.fetch ?? fetch;
}

function resolveFallbackOriginHost(options: GovernancePluginOptions): string {
  const raw = options.cfSaas?.fallbackOrigin?.trim() || options.baseUrl?.trim() || "";
  if (raw) {
    try {
      const parsed = raw.includes("://") ? new URL(raw) : new URL(`https://${raw}`);
      if (parsed.hostname) return parsed.hostname.toLowerCase();
    } catch {
      // ignore invalid URL
    }
  }
  return "auth-fallback.invalid";
}

function extractUrlHostname(raw?: string | null): string | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = raw.includes("://") ? new URL(raw.trim()) : new URL(`https://${raw.trim()}`);
    return parsed.hostname ? parsed.hostname.toLowerCase() : null;
  } catch {
    return null;
  }
}

export function normalizeAndValidateHostname(
  raw: unknown,
  options: GovernancePluginOptions,
): string {
  const hostname = typeof raw === "string" ? raw.trim().toLowerCase().replace(/\.+$/, "") : "";
  if (!hostname || hostname.length > 253) {
    throw new AppError("invalid_request", "hostname 长度必须在 1~253 个字符之间");
  }
  if (
    hostname.includes("://") ||
    hostname.includes("/") ||
    hostname.includes(":") ||
    hostname.includes("?") ||
    hostname.includes("#") ||
    hostname.includes("@") ||
    hostname.includes("*") ||
    /\s/.test(hostname)
  ) {
    throw new AppError("invalid_request", "hostname 仅允许纯域名，不得包含协议、端口、路径或通配符");
  }
  const labels = hostname.split(".");
  if (labels.length < 2 || labels.some((label) => !FQDN_LABEL_RE.test(label))) {
    throw new AppError("invalid_request", "hostname 不是合法的 FQDN 域名格式");
  }
  if (/^\d+$/.test(labels[labels.length - 1]!)) {
    throw new AppError("invalid_request", "hostname 不能为纯数字顶级域或 IPv4 地址");
  }
  if (
    isLocalhostHostname(hostname) ||
    isPrivateOrReservedHost(hostname) ||
    isPublicSuffixDomain(hostname)
  ) {
    throw new AppError("invalid_request", "禁止绑定回环、私网、保留后缀或公共后缀域名");
  }

  const reservedHosts = new Set<string>();
  const platformHost = extractUrlHostname(options.baseUrl);
  if (platformHost) reservedHosts.add(platformHost);
  if (options.poolContext?.mode === "platform" && options.poolContext.hostname) {
    reservedHosts.add(options.poolContext.hostname.toLowerCase());
  }
  const fallbackHost = extractUrlHostname(options.cfSaas?.fallbackOrigin);
  if (fallbackHost) reservedHosts.add(fallbackHost);

  if (reservedHosts.has(hostname)) {
    throw new AppError("conflict", `域名 "${hostname}" 为平台保留域名，禁止租户绑定`);
  }
  return hostname;
}

function mapDomainStatus(cfStatus?: string, sslStatus?: string): TenantDomainStatus {
  const s = (cfStatus || "").toLowerCase();
  const ssl = (sslStatus || "").toLowerCase();
  if (s === "active" && ssl === "active") return "active";
  if (DOMAIN_FAILED_STATUSES.has(s) || SSL_FAILED_STATUSES.has(ssl)) return "failed";
  return "pending";
}

function buildCfVerificationData(
  hostname: string,
  fallbackHost: string,
  cfPayload: CfCustomHostnamePayload,
): {
  status: TenantDomainStatus;
  sslStatus: string | null;
  verification: Record<string, unknown>;
} {
  const sslStatus = cfPayload.ssl?.status ?? null;
  const status = mapDomainStatus(cfPayload.status, sslStatus ?? undefined);
  const records: TenantDomainVerificationRecord[] = [
    { type: "cname", name: hostname, value: fallbackHost, reason: "traffic_routing" },
  ];

  const ov = cfPayload.ownership_verification;
  if (ov?.name && ov?.value) {
    records.push({
      type: ov.type?.toLowerCase() === "cname" ? "cname" : "txt",
      name: ov.name,
      value: ov.value,
      reason: "ownership_verification",
    });
  }
  for (const rec of cfPayload.ssl?.validation_records ?? []) {
    if (rec.txt_name && rec.txt_value) {
      records.push({
        type: "txt",
        name: rec.txt_name,
        value: rec.txt_value,
        reason: "ssl_validation",
      });
    } else if (rec.cname && rec.cname_target) {
      records.push({
        type: "cname",
        name: rec.cname,
        value: rec.cname_target,
        reason: "ssl_validation",
      });
    }
  }

  return {
    status,
    sslStatus,
    verification: {
      mode: "cloudflare_saas",
      cfStatus: cfPayload.status ?? "pending",
      sslStatus,
      cnameTarget: fallbackHost,
      verificationRecords: records,
    },
  };
}

function formatTenantDomainDto(
  row: TenantDomainRow,
  poolMap: Map<string, PoolRow>,
  fallbackHost: string,
): TenantDomainDto {
  const pool = poolMap.get(row.poolId);
  const verification = safeParseJsonObject(row.verificationJson);
  const rawRecords = Array.isArray(verification?.verificationRecords)
    ? (verification.verificationRecords as TenantDomainVerificationRecord[])
    : [{ type: "cname" as const, name: row.hostname, value: fallbackHost, reason: "traffic_routing" }];
  const cnameTarget =
    typeof verification?.cnameTarget === "string" ? verification.cnameTarget : fallbackHost;

  return {
    id: row.id,
    hostname: row.hostname,
    tenantId: row.tenantId,
    poolId: row.poolId,
    ...(pool ? { poolSlug: pool.slug, poolName: pool.name } : {}),
    kind: (row.kind === "platform_subdomain" ? "platform_subdomain" : "custom") as TenantDomainKind,
    status: (row.status === "active" || row.status === "failed" ? row.status : "pending") as TenantDomainStatus,
    cfHostnameId: row.cfHostnameId ?? null,
    sslStatus: row.sslStatus ?? null,
    cnameTarget,
    verificationRecords: rawRecords,
    verification,
    createdAt: toIsoString(row.createdAt),
    updatedAt: toIsoString(row.updatedAt),
  };
}

async function callCloudflareApi<T>(
  options: GovernancePluginOptions,
  path: string,
  init: RequestInit,
  allowNotFound = false,
): Promise<{ notFound: true } | { notFound: false; result: T }> {
  const zoneId = options.cfSaas?.zoneId?.trim() || "";
  const apiToken = options.cfSaas?.apiToken?.trim() || "";
  const url = `${getCfApiBase(options)}/zones/${encodeURIComponent(zoneId)}${path}`;
  const fetcher = getCfFetch(options);

  let res: Response;
  try {
    res = await fetcher(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });
  } catch (err) {
    throw new AppError(
      "internal_error",
      `调用 Cloudflare for SaaS 接口网络失败: ${err instanceof Error ? err.message : "unknown"}`,
    );
  }

  if (allowNotFound && res.status === 404) {
    return { notFound: true };
  }

  type CfApiBody<R> = {
    success?: boolean;
    result?: R;
    errors?: Array<{ code?: number; message?: string }>;
  };
  let body: CfApiBody<T> | null = null;
  try {
    body = (await res.json()) as CfApiBody<T>;
  } catch {
    body = null;
  }

  if (!res.ok || body?.success === false || !body?.result) {
    const cfMsg = body?.errors?.map((e) => e.message).filter(Boolean).join("; ") || `HTTP ${res.status}`;
    if (res.status === 409) {
      throw new AppError("conflict", `Cloudflare Custom Hostname 冲突: ${cfMsg}`);
    }
    throw new AppError("internal_error", `Cloudflare for SaaS 请求失败: ${cfMsg}`);
  }
  return { notFound: false, result: body.result };
}

/** 校验站点关联的 authDomainId 存在且归属同一租户与用户池 */
export async function assertValidAuthDomainForSite(
  adapter: GenericAdapter,
  domainId: string,
  tenantId: string,
  poolId?: string | null,
): Promise<TenantDomainRow> {
  const domain = await adapter.findOne<TenantDomainRow>({
    model: "cidTenantDomain",
    where: [{ field: "id", value: domainId }],
  });
  if (!domain) {
    throw new AppError("not_found", "指定的认证域名不存在");
  }
  if (domain.tenantId !== tenantId) {
    throw new AppError("tenant_mismatch", "认证域名不属于当前租户");
  }
  if (poolId && domain.poolId !== poolId) {
    throw new AppError("pool_mismatch", "认证域名绑定的用户池与站点所属用户池不一致");
  }
  return domain;
}

export function buildTenantDomainEndpoints(options: GovernancePluginOptions = {}) {
  const fallbackHost = resolveFallbackOriginHost(options);

  return {
    listTenantDomains: createAuthEndpoint(
      "/platform/tenants/:tenantId/domains",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          const tenantId = readParam(ctx, "tenantId");
          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该租户的认证域名列表");
          }

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const filterPoolId = readQueryParam(ctx, "poolId");
          const [domains, pools] = await Promise.all([
            adapter.findMany<TenantDomainRow>({
              model: "cidTenantDomain",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 200,
              sortBy: { field: "createdAt", direction: "asc" },
            }),
            adapter.findMany<PoolRow>({
              model: "cidUserPool",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 200,
            }),
          ]);

          const poolMap = new Map(pools.map((p) => [p.id, p]));
          const filtered = filterPoolId ? domains.filter((d) => d.poolId === filterPoolId) : domains;

          return jsonResponse({
            domains: filtered.map((row) => formatTenantDomainDto(row, poolMap, fallbackHost)),
            fallbackOrigin: fallbackHost,
            cfSaasConfigured: hasCfCredentials(options),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    createTenantDomain: createAuthEndpoint(
      "/platform/tenants/:tenantId/domains",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.domain.create",
            targetType: "tenant_domain",
            tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const hostname = normalizeAndValidateHostname(body.hostname, options);
          const kind: TenantDomainKind =
            body.kind === "platform_subdomain"
              ? "platform_subdomain"
              : body.kind === undefined || body.kind === "custom"
                ? "custom"
                : (() => {
                    throw new AppError("invalid_request", "kind 仅允许 custom 或 platform_subdomain");
                  })();

          let targetPool: PoolRow | null = null;
          if (typeof body.poolId === "string" && body.poolId.trim()) {
            targetPool = await adapter.findOne<PoolRow>({
              model: "cidUserPool",
              where: [{ field: "id", value: body.poolId.trim() }],
            });
            if (!targetPool) throw new AppError("not_found", "指定的用户池不存在");
            if (targetPool.tenantId !== tenantId) {
              throw new AppError("pool_mismatch", "目标用户池不属于当前租户");
            }
          } else {
            targetPool = await ensureTenantDefaultPool(adapter, tenantId);
          }

          const existing = await adapter.findOne<TenantDomainRow>({
            model: "cidTenantDomain",
            where: [{ field: "hostname", value: hostname }],
          });
          if (existing) {
            throw new AppError("conflict", `域名 "${hostname}" 已被绑定，禁止重复绑定或跨租户抢注`);
          }

          let cfHostnameId: string | null = null;
          let status: TenantDomainStatus = "pending";
          let sslStatus: string | null = "pending_validation";
          let verificationObj: Record<string, unknown>;

          if (hasCfCredentials(options)) {
            const cfRes = await callCloudflareApi<CfCustomHostnamePayload>(
              options,
              "/custom_hostnames",
              {
                method: "POST",
                body: JSON.stringify({
                  hostname,
                  ssl: {
                    method: "txt",
                    type: "dv",
                    settings: { min_tls_version: "1.2" },
                  },
                  ...(options.cfSaas?.fallbackOrigin?.trim()
                    ? { custom_origin_server: fallbackHost }
                    : {}),
                }),
              },
            );
            if (cfRes.notFound) {
              throw new AppError("internal_error", "Cloudflare for SaaS 创建接口返回异常 404");
            }
            cfHostnameId = cfRes.result.id ?? null;
            const parsed = buildCfVerificationData(hostname, fallbackHost, cfRes.result);
            status = parsed.status;
            sslStatus = parsed.sslStatus;
            verificationObj = parsed.verification;
          } else {
            const envMode = options.environment ?? "prod";
            if (envMode === "prod") {
              throw new AppError(
                "cf_saas_not_configured",
                "生产环境未配置 Cloudflare for SaaS 凭据（CF_SAAS_ZONE_ID / CF_SAAS_API_TOKEN），无法签发自定义域名",
              );
            }
            verificationObj = {
              mode: "local_dev_guidance",
              cnameTarget: fallbackHost,
              verificationRecords: [
                { type: "cname", name: hostname, value: fallbackHost, reason: "traffic_routing" },
                {
                  type: "txt",
                  name: `_cf-custom-hostname.${hostname}`,
                  value: `local-verify-${tenant.slug}-${targetPool.slug}`,
                  reason: "ownership_verification",
                },
              ],
              message:
                "当前环境未配置 Cloudflare for SaaS 凭据，已生成本地验证指引；测试可通过 refresh(simulateActive: true) 激活",
            };
          }

          const now = new Date();
          const created = await adapter.create<TenantDomainRow>({
            model: "cidTenantDomain",
            data: {
              hostname,
              tenantId,
              poolId: targetPool.id,
              kind,
              status,
              cfHostnameId,
              sslStatus,
              verificationJson: JSON.stringify(verificationObj),
              createdAt: now,
              updatedAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.domain.create",
            tenantId,
            poolId: targetPool.id,
            targetType: "tenant_domain",
            targetId: created.id,
            result: "success",
            snapshot: { hostname, kind, status, cfHostnameId },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          const poolMap = new Map([[targetPool.id, targetPool]]);
          return jsonResponse(
            { domain: formatTenantDomainDto(created, poolMap, fallbackHost) },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    refreshTenantDomain: createAuthEndpoint(
      "/platform/domains/:domainId/refresh",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const domainId = readParam(ctx, "domainId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const domain = await adapter.findOne<TenantDomainRow>({
            model: "cidTenantDomain",
            where: [{ field: "id", value: domainId }],
          });
          if (!domain) throw new AppError("not_found", "认证域名记录不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.domain.refresh",
            targetType: "tenant_domain",
            targetId: domainId,
            tenantId: domain.tenantId,
            requireStepUp: false,
            checkRole: (a) => canAccessTenant(a, domain.tenantId, "manage"),
          });

          const envMode = options.environment ?? "prod";
          const simulateActive = body.simulateActive === true;
          if (simulateActive && envMode === "prod") {
            throw new AppError("forbidden", "生产环境禁止通过 simulateActive 模拟激活域名");
          }

          let nextStatus = domain.status as TenantDomainStatus;
          let nextSslStatus = domain.sslStatus ?? null;
          let nextVerificationObj = safeParseJsonObject(domain.verificationJson) ?? {};

          if (simulateActive) {
            nextStatus = "active";
            nextSslStatus = "active";
            nextVerificationObj = {
              ...nextVerificationObj,
              simulatedActive: true,
              simulatedAt: new Date().toISOString(),
            };
          } else if (domain.cfHostnameId) {
            if (!hasCfCredentials(options)) {
              throw new AppError(
                "cf_saas_not_configured",
                "缺少 Cloudflare for SaaS 凭据，无法刷新远程自定义域名状态",
              );
            }
            const cfRes = await callCloudflareApi<CfCustomHostnamePayload>(
              options,
              `/custom_hostnames/${encodeURIComponent(domain.cfHostnameId)}`,
              { method: "GET" },
            );
            if (cfRes.notFound) {
              nextStatus = "failed";
              nextSslStatus = "deleted";
              nextVerificationObj = {
                ...nextVerificationObj,
                error: "cloudflare_hostname_not_found",
              };
            } else {
              const parsed = buildCfVerificationData(domain.hostname, fallbackHost, cfRes.result);
              nextStatus = parsed.status;
              nextSslStatus = parsed.sslStatus;
              nextVerificationObj = parsed.verification;
            }
          } else if (envMode === "prod") {
            throw new AppError(
              "cf_saas_not_configured",
              "生产环境未配置 Cloudflare for SaaS 凭据，无法刷新验证状态",
            );
          }

          const now = new Date();
          const updated = await adapter.update<TenantDomainRow>({
            model: "cidTenantDomain",
            where: [{ field: "id", value: domainId }],
            update: {
              status: nextStatus,
              sslStatus: nextSslStatus,
              verificationJson: JSON.stringify(nextVerificationObj),
              updatedAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.domain.refresh",
            tenantId: domain.tenantId,
            poolId: domain.poolId,
            targetType: "tenant_domain",
            targetId: domainId,
            result: "success",
            snapshot: { hostname: domain.hostname, status: nextStatus, sslStatus: nextSslStatus, simulateActive },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: domain.poolId }],
          });
          const poolMap = new Map(pool ? [[pool.id, pool]] : []);
          const row = updated ?? {
            ...domain,
            status: nextStatus,
            sslStatus: nextSslStatus,
            verificationJson: JSON.stringify(nextVerificationObj),
            updatedAt: now,
          };

          return jsonResponse({ domain: formatTenantDomainDto(row, poolMap, fallbackHost) });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    deleteTenantDomain: createAuthEndpoint(
      "/platform/domains/:domainId",
      { method: "DELETE", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const domainId = readParam(ctx, "domainId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const domain = await adapter.findOne<TenantDomainRow>({
            model: "cidTenantDomain",
            where: [{ field: "id", value: domainId }],
          });
          if (!domain) throw new AppError("not_found", "认证域名记录不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.domain.delete",
            targetType: "tenant_domain",
            targetId: domainId,
            tenantId: domain.tenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, domain.tenantId, "manage"),
          });

          if (domain.cfHostnameId && hasCfCredentials(options)) {
            await callCloudflareApi<unknown>(
              options,
              `/custom_hostnames/${encodeURIComponent(domain.cfHostnameId)}`,
              { method: "DELETE" },
              true,
            );
          }

          const linkedSites = await adapter.findMany<SiteRow>({
            model: "cidTenantSite",
            where: [{ field: "authDomainId", value: domainId }],
            limit: 200,
          });
          const now = new Date();
          for (const site of linkedSites) {
            await adapter.update({
              model: "cidTenantSite",
              where: [{ field: "id", value: site.id }],
              update: { authDomainId: null, updatedAt: now },
            });
          }

          await adapter.delete({
            model: "cidTenantDomain",
            where: [{ field: "id", value: domainId }],
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.domain.delete",
            tenantId: domain.tenantId,
            poolId: domain.poolId,
            targetType: "tenant_domain",
            targetId: domainId,
            result: "success",
            snapshot: {
              hostname: domain.hostname,
              cfHostnameId: domain.cfHostnameId ?? null,
              clearedSiteCount: linkedSites.length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            deleted: true,
            domainId,
            hostname: domain.hostname,
            clearedSiteCount: linkedSites.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

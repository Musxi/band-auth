/**
 * Cloudflare for SaaS 自定义域名 Cron 状态轮询辅助模块。
 */
import { writeAuditLog } from "@idp/governance";
import type { AuthEnv } from "./env.ts";

export interface DomainPollingAdapter {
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
}

interface PendingDomainRow {
  id: string;
  tenantId: string;
  poolId: string;
  hostname: string;
  cfHostnameId?: string | null;
  sslStatus?: string | null;
  verificationJson?: string | null;
}

interface CloudflareHostnameResponse {
  success?: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  result?: {
    id?: string;
    hostname?: string;
    status?: string;
    ssl?: {
      status?: string;
      validation_errors?: Array<{ message?: string }>;
    };
    verification_errors?: string[];
    ownership_verification?: Record<string, unknown>;
    ownership_verification_http?: Record<string, unknown>;
  };
}

const TERMINAL_FAILED_CF_STATUSES = new Set([
  "deleted",
  "blocked",
  "moved",
  "pending_deletion",
]);

const TERMINAL_FAILED_SSL_STATUSES = new Set([
  "validation_timed_out",
  "expired",
  "deleted",
]);

function mergeVerificationJson(
  existingRaw: string | null | undefined,
  patch: Record<string, unknown>,
): string {
  let base: Record<string, unknown> = {};
  if (existingRaw) {
    try {
      const parsed: unknown = JSON.parse(existingRaw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        base = parsed as Record<string, unknown>;
      }
    } catch {
      // ignore invalid json
    }
  }
  return JSON.stringify({ ...base, ...patch });
}

export async function pollPendingCustomDomains(params: {
  env: AuthEnv;
  adapter: DomainPollingAdapter;
  useSql: boolean;
  nowMs: number;
  fetchImpl?: typeof fetch;
}): Promise<{ checkedDomains: number; activatedDomains: number; failedDomains: number }> {
  const { env, adapter, useSql, nowMs } = params;
  const zoneId = env.CF_SAAS_ZONE_ID?.trim() || "";
  const apiToken = env.CF_SAAS_API_TOKEN?.trim() || "";
  if (!zoneId || !apiToken) {
    return { checkedDomains: 0, activatedDomains: 0, failedDomains: 0 };
  }

  let pendingRows: PendingDomainRow[];
  if (useSql) {
    const q = await env.DB.prepare(
      `SELECT "id", "tenantId", "poolId", "hostname", "cfHostnameId", "sslStatus", "verificationJson"
       FROM "cidTenantDomain"
       WHERE "status" = 'pending'
         AND "cfHostnameId" IS NOT NULL
         AND TRIM("cfHostnameId") != ''
       ORDER BY "updatedAt" ASC
       LIMIT 20`,
    ).all<PendingDomainRow>();
    pendingRows = q.results ?? [];
  } else {
    const rows = await adapter.findMany<PendingDomainRow>({
      model: "cidTenantDomain",
      where: [{ field: "status", value: "pending" }],
      limit: 20,
    });
    pendingRows = rows.filter(
      (row) => typeof row.cfHostnameId === "string" && row.cfHostnameId.trim().length > 0,
    );
  }

  const cfFetch = params.fetchImpl ?? env.CF_SAAS_FETCH ?? fetch;
  const nowDate = new Date(nowMs);
  let checkedDomains = 0;
  let activatedDomains = 0;
  let failedDomains = 0;

  for (const row of pendingRows) {
    const cfHostnameId = row.cfHostnameId?.trim();
    if (!cfHostnameId) continue;
    checkedDomains++;

    const url = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/custom_hostnames/${encodeURIComponent(cfHostnameId)}`;
    try {
      const res = await cfFetch(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          Accept: "application/json",
        },
      });
      const payload = (await res.json().catch(() => null)) as CloudflareHostnameResponse | null;

      if (res.ok && payload?.success && payload.result) {
        const cfStatus = String(payload.result.status || "").toLowerCase();
        const sslStatus = String(payload.result.ssl?.status || "").toLowerCase();
        const nextVerificationJson = mergeVerificationJson(row.verificationJson, {
          cfStatus,
          sslStatus,
          ...(payload.result.ownership_verification
            ? { ownershipVerification: payload.result.ownership_verification }
            : {}),
          ...(payload.result.ownership_verification_http
            ? { ownershipVerificationHttp: payload.result.ownership_verification_http }
            : {}),
          ...(payload.result.verification_errors?.length
            ? { verificationErrors: payload.result.verification_errors }
            : {}),
          ...(payload.result.ssl?.validation_errors?.length
            ? { sslValidationErrors: payload.result.ssl.validation_errors }
            : {}),
          lastCheckedAt: nowDate.toISOString(),
        });

        if (cfStatus === "active" && sslStatus === "active") {
          await adapter.update({
            model: "cidTenantDomain",
            where: [{ field: "id", value: row.id }],
            update: {
              status: "active",
              sslStatus: "active",
              verificationJson: nextVerificationJson,
              updatedAt: nowDate,
            },
          });
          await writeAuditLog(adapter as never, {
            actorId: "system:cron",
            actorRole: "system",
            action: "tenant_domain.verify",
            tenantId: row.tenantId,
            poolId: row.poolId,
            targetType: "tenant_domain",
            targetId: row.id,
            result: "success",
            snapshot: { hostname: row.hostname, cfHostnameId, cfStatus, sslStatus },
          }).catch(() => {});
          activatedDomains++;
          continue;
        }

        if (
          TERMINAL_FAILED_CF_STATUSES.has(cfStatus) ||
          TERMINAL_FAILED_SSL_STATUSES.has(sslStatus)
        ) {
          const reason =
            payload.result.verification_errors?.[0] ||
            payload.result.ssl?.validation_errors?.[0]?.message ||
            `cf_status:${cfStatus || sslStatus || "failed"}`;
          await adapter.update({
            model: "cidTenantDomain",
            where: [{ field: "id", value: row.id }],
            update: {
              status: "failed",
              sslStatus: sslStatus || row.sslStatus || "failed",
              verificationJson: nextVerificationJson,
              updatedAt: nowDate,
            },
          });
          await writeAuditLog(adapter as never, {
            actorId: "system:cron",
            actorRole: "system",
            action: "tenant_domain.verify",
            tenantId: row.tenantId,
            poolId: row.poolId,
            targetType: "tenant_domain",
            targetId: row.id,
            result: "error",
            reason,
            snapshot: { hostname: row.hostname, cfHostnameId, cfStatus, sslStatus },
          }).catch(() => {});
          failedDomains++;
          continue;
        }

        await adapter.update({
          model: "cidTenantDomain",
          where: [{ field: "id", value: row.id }],
          update: {
            ...(sslStatus ? { sslStatus } : {}),
            verificationJson: nextVerificationJson,
            updatedAt: nowDate,
          },
        });
        continue;
      }

      const apiErrMsg = payload?.errors?.[0]?.message || `cf_http_${res.status}`;
      const isPermanentClientError =
        res.status >= 400 && res.status < 500 && res.status !== 429;
      if (isPermanentClientError) {
        await adapter.update({
          model: "cidTenantDomain",
          where: [{ field: "id", value: row.id }],
          update: {
            status: "failed",
            sslStatus: "failed",
            verificationJson: mergeVerificationJson(row.verificationJson, {
              error: apiErrMsg,
              httpStatus: res.status,
              lastCheckedAt: nowDate.toISOString(),
            }),
            updatedAt: nowDate,
          },
        });
        failedDomains++;
      }
      await writeAuditLog(adapter as never, {
        actorId: "system:cron",
        actorRole: "system",
        action: "tenant_domain.verify",
        tenantId: row.tenantId,
        poolId: row.poolId,
        targetType: "tenant_domain",
        targetId: row.id,
        result: "error",
        reason: apiErrMsg,
        snapshot: { hostname: row.hostname, cfHostnameId, httpStatus: res.status },
      }).catch(() => {});
    } catch (err) {
      const reason = err instanceof Error ? err.message.slice(0, 160) : "cf_poll_error";
      await writeAuditLog(adapter as never, {
        actorId: "system:cron",
        actorRole: "system",
        action: "tenant_domain.verify",
        tenantId: row.tenantId,
        poolId: row.poolId,
        targetType: "tenant_domain",
        targetId: row.id,
        result: "error",
        reason,
        snapshot: { hostname: row.hostname, cfHostnameId },
      }).catch(() => {});
    }
  }

  return { checkedDomains, activatedDomains, failedDomains };
}

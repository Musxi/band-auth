/**
 * 企业 SSO 邮箱域名自动发现（Home Realm Discovery）与当前池 SSO 域清单助手（ADR-005 / M2）：
 * - POST /platform/sso/discover：按 email 与可选 clientId 在当前 poolContext 下探测企业 SSO 提供方；
 * - 接入防枚举速率限制与跨池严格隔离（不泄露其他租户或池的数据）。
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError, PLATFORM_POOL_ID, type SsoDiscoveryResultDto } from "@idp/contracts";
import { generateRandomId, sha256Base64Url } from "../crypto.ts";
import { resolveEffectivePoolCapabilities } from "../policy.ts";
import {
  getClientIp,
  type GenericAdapter,
  type GovernancePluginOptions,
} from "../security.ts";
import {
  errorResponse,
  getAdapter,
  getAppSecret,
  getRequestHeaders,
  jsonResponse,
  readJsonBody,
  resolveTargetPoolAdapter,
  type PoolRow,
  type SiteRow,
} from "./shared.ts";

interface SsoBindingRow {
  id: string;
  tenantId: string;
  poolId?: string | null;
  providerId: string;
  organizationId?: string | null;
  enabled: boolean | number;
}

interface SsoProviderRow {
  id: string;
  providerId: string;
  domain?: string | null;
}

const DISCOVER_WINDOW_MS = 60_000;
const DISCOVER_MAX_PER_MIN = 30;

async function checkDiscoverRateLimit(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  poolId: string,
  digestKey: string,
): Promise<void> {
  const scopedKey = `${poolId}:${digestKey}`;
  const now = Date.now();
  const rateAdapter = resolveTargetPoolAdapter(options, adapter, poolId);
  const existing = await rateAdapter
    .findOne<{ id: string; key: string; count: number; lastRequest: number }>({
      model: "rateLimit",
      where: [{ field: "key", value: scopedKey }],
    })
    .catch(() => null);

  if (!existing || now - Number(existing.lastRequest) >= DISCOVER_WINDOW_MS) {
    if (existing) {
      await rateAdapter
        .update({
          model: "rateLimit",
          where: [{ field: "id", value: existing.id }],
          update: { count: 1, lastRequest: now },
        })
        .catch(() => {});
    } else {
      await rateAdapter
        .create({
          model: "rateLimit",
          data: {
            id: generateRandomId("rl", 12),
            key: scopedKey,
            count: 1,
            lastRequest: now,
          },
        })
        .catch(() => {});
    }
    return;
  }

  if (Number(existing.count) >= DISCOVER_MAX_PER_MIN) {
    throw new AppError("rate_limited", "探测请求过于频繁，请稍后再试");
  }

  await rateAdapter
    .update({
      model: "rateLimit",
      where: [{ field: "id", value: existing.id }],
      update: { count: Number(existing.count) + 1 },
    })
    .catch(() => {});
}

async function isPoolSsoEnabled(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  poolId: string,
): Promise<boolean> {
  const poolRow =
    poolId !== PLATFORM_POOL_ID
      ? await adapter.findOne<PoolRow>({
          model: "cidUserPool",
          where: [{ field: "id", value: poolId }],
        })
      : null;
  const effectiveCaps = resolveEffectivePoolCapabilities({
    platformCapabilities: options.capabilities,
    contextCapabilities: options.poolContext?.capabilities,
    poolCapabilitiesJson: poolRow?.capabilitiesJson,
  });
  return effectiveCaps.sso !== false;
}

function parseDomainsList(raw?: string | null): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(/[\s,;]+/)
    .map((d) => d.trim().toLowerCase().replace(/^@/, ""))
    .filter(Boolean);
}

/** 列出当前用户池与租户下已启用且配有域名的企业 SSO 提供方（供 /platform/login-methods 公开展示） */
export async function listPoolSsoDomains(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  tenantId: string | null | undefined,
  poolId: string | null | undefined,
): Promise<Array<{ providerId: string; displayName?: string; domains?: string[] }>> {
  if (!tenantId || tenantId === "platform") return [];
  const effectivePoolId = poolId || PLATFORM_POOL_ID;
  if (!(await isPoolSsoEnabled(adapter, options, effectivePoolId))) {
    return [];
  }

  const [bindings, providers] = await Promise.all([
    adapter.findMany<SsoBindingRow>({
      model: "cidSsoTenantBinding",
      where: [{ field: "tenantId", value: tenantId }],
      limit: 100,
    }),
    resolveTargetPoolAdapter(options, adapter, effectivePoolId)
      .findMany<SsoProviderRow>({
        model: "ssoProvider",
        limit: 100,
      })
      .catch(() => []),
  ]);

  const activeBindings = bindings.filter(
    (b) => Boolean(b.enabled) && (!b.poolId || b.poolId === effectivePoolId),
  );
  if (activeBindings.length === 0) return [];

  const providerMap = new Map(providers.map((p) => [p.providerId, p]));
  return activeBindings.map((b) => {
    const prov = providerMap.get(b.providerId);
    const domains = parseDomainsList(prov?.domain);
    return {
      providerId: b.providerId,
      displayName: b.providerId,
      ...(domains.length > 0 ? { domains } : {}),
    };
  });
}

export function buildSsoDiscoveryEndpoints(options: GovernancePluginOptions = {}) {
  return {
    discoverSsoProvider: createAuthEndpoint(
      "/platform/sso/discover",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const headers = getRequestHeaders(ctx);
          const ip = getClientIp(headers) ?? "unknown";
          const poolContext = options.poolContext;
          const poolId = poolContext?.poolId ?? PLATFORM_POOL_ID;

          const rateKey = await sha256Base64Url(
            `${getAppSecret(ctx, options)}:sso-discover:${poolId}:${ip}`,
          );
          await checkDiscoverRateLimit(adapter, options, poolId, rateKey);

          const rawEmail = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
          const atIdx = rawEmail.lastIndexOf("@");
          const emailDomain = atIdx > 0 ? rawEmail.slice(atIdx + 1) : "";

          let targetTenantId =
            poolContext && poolContext.tenantId !== "platform" ? poolContext.tenantId : null;
          let targetPoolId = poolId;

          const clientId = typeof body.clientId === "string" ? body.clientId.trim() : "";
          if (clientId) {
            const site = await adapter.findOne<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "clientId", value: clientId }],
            });
            if (!site || site.deletedAt || site.status !== "active") {
              return jsonResponse({ matched: false } satisfies SsoDiscoveryResultDto);
            }
            const sitePoolId = site.poolId || PLATFORM_POOL_ID;
            if (poolContext && (poolContext.mode !== "platform" || Boolean(site.poolId)) && sitePoolId !== poolContext.poolId) {
              // R1-12：跨池 clientId 静默返回 matched: false，不暴露 Oracle 枚举信息
              return jsonResponse({ matched: false } satisfies SsoDiscoveryResultDto);
            }
            targetTenantId = site.tenantId;
            targetPoolId = sitePoolId;
          }

          if (!(await isPoolSsoEnabled(adapter, options, targetPoolId))) {
            throw new AppError("capability_disabled", "当前用户池未启用企业 SSO 能力");
          }

          if (!emailDomain || !emailDomain.includes(".") || !targetTenantId) {
            return jsonResponse({ matched: false } satisfies SsoDiscoveryResultDto);
          }

          const [bindings, providers] = await Promise.all([
            adapter.findMany<SsoBindingRow>({
              model: "cidSsoTenantBinding",
              where: [{ field: "tenantId", value: targetTenantId }],
              limit: 100,
            }),
            resolveTargetPoolAdapter(options, adapter, targetPoolId)
              .findMany<SsoProviderRow>({
                model: "ssoProvider",
                limit: 100,
              })
              .catch(() => []),
          ]);

          const activeBindings = bindings.filter(
            (b) => Boolean(b.enabled) && (!b.poolId || b.poolId === targetPoolId),
          );
          const providerMap = new Map(providers.map((p) => [p.providerId, p]));

          for (const binding of activeBindings) {
            const provider = providerMap.get(binding.providerId);
            if (!provider) continue;
            const domains = parseDomainsList(provider.domain);
            if (domains.includes(emailDomain)) {
              const result: SsoDiscoveryResultDto = {
                matched: true,
                providerId: binding.providerId,
                displayName: binding.providerId,
                organizationId: binding.organizationId ?? null,
              };
              return jsonResponse(result);
            }
          }

          return jsonResponse({ matched: false } satisfies SsoDiscoveryResultDto);
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

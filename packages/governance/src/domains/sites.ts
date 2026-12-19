import { requireCommonMethod } from "./login-policy-guard.ts";
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError, normalizeSubScope, type LoginMethod, type SilentSso, type SubScope } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { generateHighEntropySecret, generateRandomId, sha256Base64Url } from "../crypto.ts";
import {
  assertValidLoginMethods, isSilentSso, isSubScope, normalizeLoginMethods,
  parseLoginMethodsJson, resolveEffectivePolicy, validateOptionalHttpsUrl, validateRedirectUris,
} from "../policy.ts";
import { canAccessSite, canAccessTenant, getClientIp, safeParseJsonArray, toIsoString, type GovernancePluginOptions } from "../security.ts";
import { assertSitePoolReassignable, resolvePoolForNewSite } from "./pools.ts";
import { hasStringSetChanged, normalizeM2mScopes, validateAndNormalizeSiteUiConfig } from "./site-ui-config.ts";
import { assertPhoneOtpChannelReady } from "./sms-gateway.ts";
import { assertValidAuthDomainForSite } from "./tenant-domains.ts";
import {
  errorResponse, formatSiteSummary, getAdapter, getRequestHeaders, guardWriteRequest,
  jsonResponse, loadPlatformPolicy, loadSiteBundle, mapSitePolicyRow, mapTenantPolicyRow,
  readJsonBody, readParam, readQueryParam, requireSessionAndActor, resolveTargetPoolAdapter,
  syncLoginMethodTable, type OAuthClientRow, type PoolRow, type SitePolicyRow, type SiteRow, type TenantPolicyRow, type TenantRow,
} from "./shared.ts";

export function buildSiteEndpoints(options: GovernancePluginOptions = {}) {
  const allowHttpLocalhost = (options.environment ?? "prod") === "dev";
  return {
    listSites: createAuthEndpoint(
      "/platform/sites",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看站点列表");
          }

          const adapter = getAdapter(ctx);
          const filterTenantId = readQueryParam(ctx, "tenantId")?.trim() || null;
          const q = (readQueryParam(ctx, "q") ?? "").trim().toLowerCase();

          const [tenants, sites, pools, tenantPolicies, sitePolicies, platformPolicy] =
            await Promise.all([
              adapter.findMany<TenantRow>({ model: "cidTenant", limit: 500 }),
              adapter.findMany<SiteRow>({
                model: "cidTenantSite",
                ...(filterTenantId ? { where: [{ field: "tenantId", value: filterTenantId }] } : {}),
                limit: 500,
                sortBy: { field: "createdAt", direction: "desc" },
              }),
              adapter.findMany<PoolRow>({ model: "cidUserPool", limit: 500 }),
              adapter.findMany<TenantPolicyRow>({ model: "cidTenantPolicy", limit: 500 }),
              adapter.findMany<SitePolicyRow>({ model: "cidSitePolicy", limit: 500 }),
              loadPlatformPolicy(adapter),
            ]);

          const distinctPoolIds = [...new Set(sites.map((s) => s.poolId ?? null))];
          const clientBatches = await Promise.all(
            distinctPoolIds.map((pid) =>
              resolveTargetPoolAdapter(options, adapter, pid).findMany<OAuthClientRow>({
                model: "oauthClient",
                limit: 500,
              }),
            ),
          );
          const clients = clientBatches.flat();

          const tenantMap = new Map(tenants.map((t) => [t.id, t]));
          const poolMap = new Map(pools.map((p) => [p.id, p]));
          const clientMap = new Map(clients.map((c) => [c.clientId, c]));
          const tPolicyMap = new Map(tenantPolicies.map((p) => [p.tenantId, p]));
          const sPolicyMap = new Map(sitePolicies.map((p) => [p.siteId, p]));

          const results = [];
          for (const site of sites) {
            if (site.deletedAt) continue;
            if (!canAccessSite(actor, { tenantId: site.tenantId, siteId: site.id, clientId: site.clientId }, "read")) continue;
            const tenant = tenantMap.get(site.tenantId);
            if (!tenant) continue;
            if (q && !site.displayName.toLowerCase().includes(q) && !site.clientId.toLowerCase().includes(q) && !tenant.name.toLowerCase().includes(q)) continue;
            const poolRow = site.poolId ? poolMap.get(site.poolId) : undefined;
            const eff = resolveEffectivePolicy({
              platform: platformPolicy,
              tenant: mapTenantPolicyRow(tPolicyMap.get(site.tenantId) ?? null),
              pool: poolRow ? { loginMethods: parseLoginMethodsJson(poolRow.loginMethodsJson) } : null,
              site: mapSitePolicyRow(sPolicyMap.get(site.id) ?? null),
            });
            results.push(formatSiteSummary(site, tenant, clientMap.get(site.clientId) ?? null, eff));
          }

          return jsonResponse({ sites: results });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    createSite: createAuthEndpoint(
      "/platform/sites",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const tenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";
          if (!tenantId) {
            throw new AppError("invalid_request", "缺少 tenantId");
          }

          const { authCtx, actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.create",
            targetType: "site",
            tenantId,
            checkRole: (a) => canAccessTenant(a, tenantId, "manage"),
          });

          // FR-B19：严格禁止注册 public client
          if (
            body.public === true ||
            body.clientType === "public" ||
            body.tokenEndpointAuthMethod === "none"
          ) {
            throw new AppError("invalid_request", "禁止注册 public client，所有站点必须为 confidential client");
          }

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "目标租户不存在");
          if (tenant.status !== "active") {
            throw new AppError("forbidden", "已停用或删除的租户不能创建新站点");
          }

          const displayName = typeof body.displayName === "string" ? body.displayName.trim() : "";
          if (displayName.length < 2 || displayName.length > 80) {
            throw new AppError("invalid_request", "站点名称长度需在 2~80 个字符之间");
          }

          // FR-B23：默认 pairwise；仅 Super Admin 可显式配置 global
          let subStrategy: "pairwise" | "global" = "pairwise";
          if (body.subStrategy !== undefined) {
            if (body.subStrategy !== "pairwise" && body.subStrategy !== "global") {
              throw new AppError("invalid_request", "subStrategy 仅允许 pairwise / global");
            }
            if (body.subStrategy === "global" && actor.platformRole !== "super_admin") {
              throw new AppError("forbidden", "仅 Super Admin 允许将站点设为 global sub 策略");
            }
            subStrategy = body.subStrategy;
          }

          // FR-B14 / FR-B20 / FR-B23：redirect URI 严格校验
          const { uris: redirectUris, hosts } = validateRedirectUris(body.redirectUris, {
            allowHttpLocalhost,
            requireSameHost: subStrategy === "pairwise",
            fieldLabel: "redirectUris",
          });
          const { uris: postLogoutRedirectUris } = validateRedirectUris(
            body.postLogoutRedirectUris ?? [],
            {
              allowHttpLocalhost,
              requireSameHost: false,
              allowEmpty: true,
              fieldLabel: "postLogoutRedirectUris",
            },
          );
          const backchannelLogoutUri = validateOptionalHttpsUrl(body.backchannelLogoutUri, {
            allowHttpLocalhost,
            fieldLabel: "backchannelLogoutUri",
          });
          const logoUrl = validateOptionalHttpsUrl(body.logoUrl, {
            allowHttpLocalhost,
            fieldLabel: "logoUrl",
          });

          const platformPolicy = await loadPlatformPolicy(adapter);
          const tenantPolicyRow = await adapter.findOne<TenantPolicyRow>({
            model: "cidTenantPolicy",
            where: [{ field: "tenantId", value: tenantId }],
          });

          let siteLoginMethods: LoginMethod[] | null = null;
          if (body.loginMethods !== undefined && body.loginMethods !== null) {
            const parsed = normalizeLoginMethods(body.loginMethods);
            assertValidLoginMethods(parsed, platformPolicy.loginMethods);
            siteLoginMethods = parsed;
          }

          let siteSilentSso: SilentSso | null = null;
          if (body.silentSso !== undefined && body.silentSso !== null && body.silentSso !== "") {
            if (!isSilentSso(body.silentSso)) {
              throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask");
            }
            siteSilentSso = body.silentSso;
          }

          let siteSubScope: SubScope | null = null;
          if (body.subScope !== undefined && body.subScope !== null && body.subScope !== "") {
            if (!isSubScope(body.subScope)) {
              throw new AppError("invalid_request", "subScope 仅允许 pool / app（兼容 tenant / site）");
            }
            siteSubScope = normalizeSubScope(body.subScope);
          }

          if (siteLoginMethods?.includes("phone_otp") && body.newPool) {
            await assertPhoneOtpChannelReady(adapter, options, null);
          }

          const targetPool = await resolvePoolForNewSite(adapter, {
            tenantId,
            poolId: body.poolId,
            newPool: body.newPool,
            defaultSubScope:
              (tenantPolicyRow?.subScope && isSubScope(tenantPolicyRow.subScope)
                ? tenantPolicyRow.subScope
                : undefined) ?? platformPolicy.subScope,
          });
          requireCommonMethod(
            platformPolicy.loginMethods,
            parseLoginMethodsJson(tenantPolicyRow?.loginMethodsJson),
            parseLoginMethodsJson(targetPool.loginMethodsJson),
            siteLoginMethods ?? undefined,
          );
          if (siteLoginMethods?.includes("phone_otp")) {
            await assertPhoneOtpChannelReady(adapter, options, targetPool);
          }
          const { loginUiMode, customLoginUrl, customAccountUrl, accountUiMode, siteUrl, allowedCorsOrigins } =
            validateAndNormalizeSiteUiConfig({
              loginUiMode: body.loginUiMode,
              customLoginUrl: body.customLoginUrl,
              customAccountUrl: body.customAccountUrl,
              accountUiMode: body.accountUiMode,
              siteUrl: body.siteUrl,
              allowedCorsOrigins: body.allowedCorsOrigins,
              allowHttpLocalhost,
            });
          const authDomainId =
            typeof body.authDomainId === "string" && body.authDomainId.trim() ? body.authDomainId.trim() : null;
          if (authDomainId) {
            await assertValidAuthDomainForSite(adapter, authDomainId, tenantId, targetPool.id);
          }

          const tokenEndpointAuthMethod =
            body.tokenEndpointAuthMethod === "client_secret_post"
              ? "client_secret_post"
              : "client_secret_basic";

          const allowedEmailDomains = Array.isArray(body.allowedEmailDomains)
            ? body.allowedEmailDomains
                .filter((d): d is string => typeof d === "string" && d.trim().length > 0)
                .map((d) => d.trim().toLowerCase())
            : [];

          const introspectionMode = body.introspectionMode === "enabled" ? "enabled" : "off";
          const verified =
            actor.platformRole === "super_admin" ? Boolean(body.verified ?? true) : false;
          const skipConsent = body.skipConsent === false ? false : true;
          const requireRealEmail =
            typeof body.requireRealEmail === "boolean" ? body.requireRealEmail : undefined;
          const sessionTtl =
            typeof body.sessionTtl === "number" &&
            Number.isFinite(body.sessionTtl) &&
            body.sessionTtl >= 60 &&
            body.sessionTtl <= 86400
              ? Math.floor(body.sessionTtl)
              : undefined;

          // 单一服务函数生成凭据并直写四字段（FR-B19 / FR-B20 / FR-B25）
          const clientId =
            typeof body.clientId === "string" && /^[a-zA-Z0-9._-]{4,64}$/.test(body.clientId.trim())
              ? body.clientId.trim()
              : generateRandomId("client", 12);
          const targetPoolAdapter = resolveTargetPoolAdapter(options, adapter, targetPool.id);
          const [dupSite, dupClient] = await Promise.all([
            adapter.findOne<{ id: string }>({
              model: "cidTenantSite",
              where: [{ field: "clientId", value: clientId }],
            }),
            targetPoolAdapter.findOne<{ id: string }>({
              model: "oauthClient",
              where: [{ field: "clientId", value: clientId }],
            }),
          ]);
          if (dupSite || dupClient) {
            throw new AppError("conflict", `clientId "${clientId}" 已存在`);
          }

          const plainClientSecret = generateHighEntropySecret("cs", 32);
          const hashedClientSecret = await sha256Base64Url(plainClientSecret);
          const now = new Date();

          // 1. 写入目标池 oauthClient（显式落库 poolId，确保跨池查找/授权 100% 命中目标池）
          await targetPoolAdapter.create({
            model: "oauthClient",
            data: {
              poolId: targetPool.id,
              clientId,
              clientSecret: hashedClientSecret,
              disabled: false,
              skipConsent,
              enableEndSession: true,
              subjectType: subStrategy,
              scopes: ["openid", "profile", "email"],
              userId: authCtx.user.id,
              name: displayName,
              uri: typeof body.domain === "string" && body.domain.trim() ? body.domain.trim() : null,
              icon: logoUrl,
              redirectUris,
              postLogoutRedirectUris,
              backchannelLogoutUri,
              backchannelLogoutSessionRequired: Boolean(body.backchannelLogoutSessionRequired),
              tokenEndpointAuthMethod,
              applicationType: redirectUris.some((u) => u.startsWith("http://")) ? "native" : "web",
              grantTypes: ["authorization_code"],
              responseTypes: ["code"],
              requirePKCE: true,
              createdAt: now,
              updatedAt: now,
            },
          });

          // 2. 同步写入 cidTenantSite
          const domain =
            typeof body.domain === "string" && body.domain.trim() ? body.domain.trim() : hosts[0] ?? null;
          const contactEmail =
            typeof body.contactEmail === "string" && body.contactEmail.trim() ? body.contactEmail.trim() : null;

          const createdSiteRow = await adapter.create<{ id: string }>({
            model: "cidTenantSite",
            data: {
              tenantId,
              poolId: targetPool.id,
              authDomainId,
              clientId,
              displayName,
              status: "active",
              subStrategy,
              allowlistedRedirectHosts: JSON.stringify(hosts),
              domain,
              logoUrl,
              contactEmail,
              loginUiMode,
              customLoginUrl,
              customAccountUrl,
              accountUiMode,
              siteUrl,
              allowedCorsOriginsJson:
                allowedCorsOrigins.length > 0 ? JSON.stringify(allowedCorsOrigins) : null,
              m2mScopesJson: body.m2mScopes !== undefined ? JSON.stringify(normalizeM2mScopes(body.m2mScopes)) : null,
              verified,
              requireRealEmail: Boolean(requireRealEmail ?? false),
              allowedEmailDomainsJson:
                allowedEmailDomains.length > 0 ? JSON.stringify(allowedEmailDomains) : null,
              introspectionMode,
              secretOverlapExpiresAt: null,
              deletedAt: null,
              createdAt: now,
              updatedAt: now,
            },
          });
          const siteId = createdSiteRow.id;

          // 3. 同步写入 cidSitePolicy
          await adapter.create({
            model: "cidSitePolicy",
            data: {
              siteId,
              loginMethodsJson: siteLoginMethods ? JSON.stringify(siteLoginMethods) : null,
              redirectUris: JSON.stringify(redirectUris),
              brandingJson: logoUrl ? JSON.stringify({ logoUrl }) : null,
              requireRealEmail: requireRealEmail ?? null,
              sessionTtl: sessionTtl ?? null,
              claimPolicyJson:
                body.claimPolicy && typeof body.claimPolicy === "object"
                  ? JSON.stringify(body.claimPolicy)
                  : null,
              silentSso: siteSilentSso,
              subScope: siteSubScope,
              updatedBy: actor.userId,
              updatedAt: now,
            },
          });

          const effectivePolicy = resolveEffectivePolicy({
            platform: platformPolicy,
            tenant: mapTenantPolicyRow(tenantPolicyRow),
            pool: { loginMethods: parseLoginMethodsJson(targetPool.loginMethodsJson) },
            site: {
              loginMethods: siteLoginMethods ?? undefined,
              requireRealEmail,
              sessionTtl,
              silentSso: siteSilentSso ?? undefined,
              subScope: siteSubScope ?? undefined,
            },
          });

          // 4. 同步写入 cidLoginMethod
          await syncLoginMethodTable(adapter, clientId, effectivePolicy.loginMethods, actor.userId);

          // 5. 全量审计（严禁含明文 clientSecret）
          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.create",
            tenantId,
            siteId,
            targetType: "site",
            targetId: siteId,
            result: "success",
            snapshot: {
              clientId,
              displayName,
              subStrategy,
              redirectUris,
              verified,
              contactEmail,
              effectivePolicy,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          const bundle = await loadSiteBundle(adapter, siteId, options);

          return jsonResponse(
            {
              site: formatSiteSummary(
                bundle.site,
                bundle.tenant,
                bundle.client,
                bundle.effectivePolicy,
              ),
              // FR-B19：明文 clientSecret 仅此一次返回，不落日志、不再返回
              credentials: {
                clientId,
                clientSecret: plainClientSecret,
                shownOnce: true,
              },
            },
            201,
            true,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getSiteDetail: createAuthEndpoint(
      "/platform/sites/:siteId",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const { actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);

          if (
            !canAccessSite(
              actor,
              {
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                clientId: bundle.site.clientId,
              },
              "read",
            )
          ) {
            throw new AppError("forbidden", "无权查看该站点详情");
          }

          const claimDefs = await adapter.findMany<{
            id: string;
            clientId: string;
            claimName: string;
            valueType: string;
            maxLength: number;
            tenantWritable: boolean | number;
            createdAt: Date | string;
          }>({
            model: "cidClaimDefinition",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            limit: 100,
          });

          return jsonResponse({
            site: formatSiteSummary(
              bundle.site,
              bundle.tenant,
              bundle.client,
              bundle.effectivePolicy,
            ),
            sitePolicy: mapSitePolicyRow(bundle.sitePolicyRow),
            tenantPolicy: mapTenantPolicyRow(bundle.tenantPolicyRow),
            platformPolicy: bundle.platformPolicy,
            claimDefinitions: claimDefs.map((d) => ({
              id: d.id,
              clientId: d.clientId,
              claimName: d.claimName,
              valueType: d.valueType,
              maxLength: d.maxLength,
              tenantWritable: Boolean(d.tenantWritable),
              createdAt: toIsoString(d.createdAt),
            })),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateSite: createAuthEndpoint(
      "/platform/sites/:siteId",
      { method: "PATCH", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);

          const isLifecycleChange =
            typeof body.status === "string" && body.status !== bundle.site.status;
          const isSensitiveSubStrategyChange =
            typeof body.subStrategy === "string" && body.subStrategy !== bundle.site.subStrategy;
          const requestedPoolId =
            typeof body.poolId === "string" && body.poolId.trim() ? body.poolId.trim() : null;
          const isPoolChange = Boolean(requestedPoolId && requestedPoolId !== bundle.site.poolId);
          const isM2mChange = hasStringSetChanged(body.m2mScopes, safeParseJsonArray(bundle.site.m2mScopesJson));
          const isCorsChange = hasStringSetChanged(
            body.allowedCorsOrigins,
            safeParseJsonArray(bundle.site.allowedCorsOriginsJson),
            true,
          );
          const isHighRiskChange = isLifecycleChange || isPoolChange || isM2mChange || isCorsChange;

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: isLifecycleChange ? "site.status.update" : "site.update",
            targetType: "site",
            targetId: bundle.site.id,
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            requireStepUp: isHighRiskChange || isSensitiveSubStrategyChange,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => {
              if (isSensitiveSubStrategyChange) return a.platformRole === "super_admin";
              if (isHighRiskChange) {
                return a.platformRole === "super_admin" || canAccessTenant(a, bundle.site.tenantId, "manage");
              }
              return canAccessSite(
                a,
                { tenantId: bundle.site.tenantId, siteId: bundle.site.id, clientId: bundle.site.clientId },
                "write",
              );
            },
          });

          let nextPoolId = bundle.site.poolId ?? null;
          if (requestedPoolId && isPoolChange) {
            const reassignedPool = await assertSitePoolReassignable(
              adapter,
              options,
              bundle.site,
              requestedPoolId,
            );
            nextPoolId = reassignedPool.id;
          }

          const nextSubStrategy =
            body.subStrategy === "pairwise" || body.subStrategy === "global"
              ? body.subStrategy
              : (bundle.site.subStrategy as "pairwise" | "global");

          const currentRedirectUris = safeParseJsonArray(bundle.client.redirectUris);
          const nextRedirectsResult =
            body.redirectUris !== undefined
              ? validateRedirectUris(body.redirectUris, {
                  allowHttpLocalhost,
                  requireSameHost: nextSubStrategy === "pairwise",
                  fieldLabel: "redirectUris",
                })
              : {
                  uris: currentRedirectUris,
                  hosts: safeParseJsonArray(bundle.site.allowlistedRedirectHosts),
                };

          const nextPostLogoutUris =
            body.postLogoutRedirectUris !== undefined
              ? validateRedirectUris(body.postLogoutRedirectUris, {
                  allowHttpLocalhost,
                  requireSameHost: false,
                  allowEmpty: true,
                  fieldLabel: "postLogoutRedirectUris",
                }).uris
              : safeParseJsonArray(bundle.client.postLogoutRedirectUris);

          const nextBackchannelUri =
            body.backchannelLogoutUri !== undefined
              ? validateOptionalHttpsUrl(body.backchannelLogoutUri, {
                  allowHttpLocalhost,
                  fieldLabel: "backchannelLogoutUri",
                })
              : (bundle.client.backchannelLogoutUri ?? null);

          const nextLogoUrl =
            body.logoUrl !== undefined
              ? validateOptionalHttpsUrl(body.logoUrl, {
                  allowHttpLocalhost,
                  fieldLabel: "logoUrl",
                })
              : (bundle.site.logoUrl ?? null);

          let nextDisplayName = bundle.site.displayName;
          if (body.displayName !== undefined) {
            if (typeof body.displayName !== "string") {
              throw new AppError("invalid_request", "站点名称必须为字符串");
            }
            const trimmedDisplayName = body.displayName.trim();
            if (trimmedDisplayName.length < 2 || trimmedDisplayName.length > 80) {
              throw new AppError("invalid_request", "站点名称长度需在 2~80 个字符之间");
            }
            nextDisplayName = trimmedDisplayName;
          }
          let nextStatus = bundle.site.status;
          if (body.status !== undefined) {
            if (body.status !== "active" && body.status !== "disabled") {
              throw new AppError("invalid_request", "站点状态仅允许 active / disabled");
            }
            if (body.status === "active" && bundle.tenant.status !== "active") {
              throw new AppError("conflict", "所属租户未处于 active 状态，不能恢复站点");
            }
            nextStatus = body.status;
          }
          const nextOptionalTrimmed = (val: unknown, prev?: string | null) =>
            val !== undefined ? (typeof val === "string" && val.trim() ? val.trim() : null) : (prev ?? null);
          const nextDomain = nextOptionalTrimmed(body.domain, bundle.site.domain);
          const nextContactEmail = nextOptionalTrimmed(body.contactEmail, bundle.site.contactEmail);
          const nextVerified = body.verified !== undefined && actor.platformRole === "super_admin" ? Boolean(body.verified) : Boolean(bundle.site.verified);
          const nextRequireRealEmail = typeof body.requireRealEmail === "boolean" ? body.requireRealEmail : Boolean(bundle.site.requireRealEmail);
          const nextAllowedEmailDomains =
            body.allowedEmailDomains !== undefined
              ? Array.isArray(body.allowedEmailDomains)
                ? body.allowedEmailDomains.filter((d): d is string => typeof d === "string" && d.trim().length > 0).map((d) => d.trim().toLowerCase())
                : []
              : safeParseJsonArray(bundle.site.allowedEmailDomainsJson);
          const nextIntrospectionMode = body.introspectionMode === "enabled" || body.introspectionMode === "off" ? body.introspectionMode : (bundle.site.introspectionMode ?? "off");
          const nextAuthDomainId = nextOptionalTrimmed(body.authDomainId, bundle.site.authDomainId);
          if (nextAuthDomainId && body.authDomainId !== undefined) {
            await assertValidAuthDomainForSite(adapter, nextAuthDomainId, bundle.site.tenantId, nextPoolId);
          }
          const {
            loginUiMode: nextLoginUiMode,
            customLoginUrl: nextCustomLoginUrl,
            customAccountUrl: nextCustomAccountUrl,
            accountUiMode: nextAccountUiMode,
            siteUrl: nextSiteUrl,
            allowedCorsOrigins: nextAllowedCorsOrigins,
          } = validateAndNormalizeSiteUiConfig({
            loginUiMode: body.loginUiMode,
            customLoginUrl: body.customLoginUrl,
            customAccountUrl: body.customAccountUrl,
            accountUiMode: body.accountUiMode,
            siteUrl: body.siteUrl,
            allowedCorsOrigins: body.allowedCorsOrigins,
            fallbackMode:
              bundle.site.loginUiMode === "embedded" || bundle.site.loginUiMode === "custom"
                ? bundle.site.loginUiMode
                : "hosted",
            fallbackCustomLoginUrl: bundle.site.customLoginUrl ?? null,
            fallbackCustomAccountUrl: bundle.site.customAccountUrl ?? null,
            fallbackAccountUiMode:
              bundle.site.accountUiMode === "embedded" || bundle.site.accountUiMode === "custom"
                ? bundle.site.accountUiMode
                : "hosted",
            fallbackSiteUrl: bundle.site.siteUrl ?? null,
            fallbackAllowedCorsOrigins: safeParseJsonArray(bundle.site.allowedCorsOriginsJson),
            allowHttpLocalhost,
          });

          const nextM2mScopes =
            body.m2mScopes !== undefined
              ? normalizeM2mScopes(body.m2mScopes)
              : safeParseJsonArray(bundle.site.m2mScopesJson);
          const now = new Date();
          await adapter.update({
            model: "cidTenantSite",
            where: [{ field: "id", value: bundle.site.id }],
            update: {
              poolId: nextPoolId,
              authDomainId: nextAuthDomainId,
              displayName: nextDisplayName,
              status: nextStatus,
              subStrategy: nextSubStrategy,
              allowlistedRedirectHosts: JSON.stringify(nextRedirectsResult.hosts),
              domain: nextDomain,
              logoUrl: nextLogoUrl,
              contactEmail: nextContactEmail,
              loginUiMode: nextLoginUiMode,
              customLoginUrl: nextCustomLoginUrl,
              customAccountUrl: nextCustomAccountUrl,
              accountUiMode: nextAccountUiMode,
              siteUrl: nextSiteUrl,
              allowedCorsOriginsJson:
                nextAllowedCorsOrigins.length > 0 ? JSON.stringify(nextAllowedCorsOrigins) : null,
              m2mScopesJson: body.m2mScopes !== undefined ? JSON.stringify(nextM2mScopes) : (bundle.site.m2mScopesJson ?? null),
              verified: nextVerified,
              requireRealEmail: nextRequireRealEmail,
              allowedEmailDomainsJson:
                nextAllowedEmailDomains.length > 0 ? JSON.stringify(nextAllowedEmailDomains) : null,
              introspectionMode: nextIntrospectionMode,
              updatedAt: now,
            },
          });

          const clientPoolAdapter = resolveTargetPoolAdapter(options, adapter, bundle.site.poolId);
          await clientPoolAdapter.update({
            model: "oauthClient",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            update: {
              ...(nextPoolId && nextPoolId !== bundle.site.poolId ? { poolId: nextPoolId } : {}),
              name: nextDisplayName,
              disabled: nextStatus !== "active",
              subjectType: nextSubStrategy,
              enableEndSession: true,
              requirePKCE: true,
              redirectUris: nextRedirectsResult.uris,
              postLogoutRedirectUris: nextPostLogoutUris,
              backchannelLogoutUri: nextBackchannelUri,
              backchannelLogoutSessionRequired:
                body.backchannelLogoutSessionRequired !== undefined
                  ? Boolean(body.backchannelLogoutSessionRequired)
                  : Boolean(bundle.client.backchannelLogoutSessionRequired),
              icon: nextLogoUrl,
              uri: nextDomain,
              updatedAt: now,
            },
          });

          if (nextStatus === "disabled" && bundle.site.status !== "disabled") {
            await clientPoolAdapter.updateMany({
              model: "oauthAccessToken",
              where: [{ field: "clientId", value: bundle.site.clientId }],
              update: { revoked: now },
            });
            await adapter.create({
              model: "cidEventOutbox",
              data: {
                eventType: "site_disabled",
                clientId: bundle.site.clientId,
                poolId: nextPoolId,
                payloadJson: JSON.stringify({
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  status: nextStatus,
                }),
                attempts: 0,
                nextAttemptAt: now,
                status: "pending",
                createdAt: now,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: isLifecycleChange ? "site.status.update" : "site.update",
            tenantId: bundle.site.tenantId,
            poolId: nextPoolId,
            siteId: bundle.site.id,
            targetType: "site",
            targetId: bundle.site.id,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              displayName: nextDisplayName,
              status: nextStatus,
              subStrategy: nextSubStrategy,
              redirectUris: nextRedirectsResult.uris,
              verified: nextVerified,
              contactEmail: nextContactEmail,
              m2mScopes: nextM2mScopes,
              allowedCorsOrigins: nextAllowedCorsOrigins,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          const refreshed = await loadSiteBundle(adapter, bundle.site.id, options);
          return jsonResponse({
            site: formatSiteSummary(
              refreshed.site,
              refreshed.tenant,
              refreshed.client,
              refreshed.effectivePolicy,
            ),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

  };
}

import { checkLoginDescendants, requireCommonMethod } from "./login-policy-guard.ts";
import { createAuthEndpoint } from "@better-auth/core/api";
import {
AppError,
normalizeSiteClaimPolicy,
normalizeSubScope,
resolveEffectiveSiteClaimPolicy,
type EffectiveSitePolicy,
type LoginMethod,
type PlatformPolicy,
type SilentSso,
type SubScope,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
  ALL_LOGIN_METHODS,
  assertValidLoginMethods,
  hasVerifiedPoolSmsGatewayJson,
  isSilentSso,
  isSubScope,
  normalizeLoginMethods,
  parseLoginMethodsJson,
  resolveEffectivePolicy,
} from "../policy.ts";
import {
  canAccessSite,
  canAccessTenant,
  getClientIp,
  type GovernancePluginOptions,
} from "../security.ts";
import {
SOCIAL_PROVIDERS,loadPlatformPolicyDetails
} from "../policy-enforcement.ts";
import { assertPhoneOtpChannelReady } from "./sms-gateway.ts";
import {
errorResponse,getAdapter,getRequestHeaders,
guardWriteRequest,
jsonResponse,
loadPlatformPolicy,
loadSiteBundle,
mapSitePolicyRow,
mapTenantPolicyRow,
readJsonBody,
readParam,requireSessionAndActor,
syncLoginMethodTable,type PoolRow,type TenantPolicyRow,
type TenantRow
} from "./shared.ts";

const LOGIN_METHOD_CAPABILITY_MAP: Partial<
  Record<LoginMethod, { capKey: string; label: string }>
> = {
  phone_otp: { capKey: "phoneNumber", label: "手机验证码登录（phone_otp）" },
  email_otp: { capKey: "emailOtp", label: "邮箱验证码登录（email_otp）" },
  magic_link: { capKey: "magicLink", label: "免密魔法链接（magic_link）" },
  passkey: { capKey: "passkey", label: "Passkey 通行密钥（passkey）" },
  username_password: { capKey: "username", label: "用户名密码登录（username_password）" },
  wechat_qr: { capKey: "wechatQr", label: "微信扫码登录（wechat_qr）" },
};

function parseClaimPolicyInputJson(raw: unknown): string | null {
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "claimPolicy 必须为对象");
  }
  const record = raw as Record<string, unknown>;
  if (record.includeOrgClaims !== undefined && typeof record.includeOrgClaims !== "boolean") {
    throw new AppError("invalid_request", "claimPolicy.includeOrgClaims 必须为布尔值");
  }
  if (record.includeSiteClaims !== undefined && typeof record.includeSiteClaims !== "boolean") {
    throw new AppError("invalid_request", "claimPolicy.includeSiteClaims 必须为布尔值");
  }
  const normalized = normalizeSiteClaimPolicy(record);
  return normalized ? JSON.stringify(normalized) : null;
}

function withResolvedClaimPolicy(
  effectivePolicy: EffectiveSitePolicy,
  tenantClaimPolicy?: unknown,
  siteClaimPolicy?: unknown,
): EffectiveSitePolicy {
  const resolved = resolveEffectiveSiteClaimPolicy({
    tenant: tenantClaimPolicy,
    site: siteClaimPolicy,
  });
  return {
    ...effectivePolicy,
    claimPolicy: {
      ...effectivePolicy.claimPolicy,
      ...resolved,
    },
  };
}

/**
 * 平台策略防呆校验：
 * - 仅当 options.capabilities 显式将某底层能力设为 false 时拒绝开启对应登录方式；
 * - 绝不误拦基础 email_password；
 * - 当请求开启 phone_otp 且 options.smsConfigured 显式为 false 时同步拒绝。
 */
async function assertPlatformLoginMethodsReady(
  methods: readonly LoginMethod[],
  options: GovernancePluginOptions,
  adapter: {
    findMany: <T = Record<string, unknown>>(args: {
      model: string;
      where?: Array<{ field: string; value: unknown }>;
      limit?: number;
    }) => Promise<T[]>;
  },
): Promise<void> {
  const capabilities = options.capabilities;
  for (const method of methods) {
    if (method === "email_password") continue;

    if (method.startsWith("social_")) {
      if (capabilities?.socialProviders === false) {
        throw new AppError(
          "invalid_request",
          `底层能力开关 socialProviders 未启用，无法在平台策略中开启社交登录 "${method}"`,
        );
      }
      continue;
    }

    const mapping = LOGIN_METHOD_CAPABILITY_MAP[method];
    if (mapping && capabilities?.[mapping.capKey] === false) {
      throw new AppError(
        "invalid_request",
        `底层能力开关 ${mapping.capKey} 未启用，无法在平台策略中开启${mapping.label}`,
      );
    }

    if (method === "phone_otp" && options.smsConfigured === false) {
      const pools = await adapter
        .findMany<{ smsGatewayJson?: string | null }>({ model: "cidUserPool", limit: 100 })
        .catch(() => []);
      if (!pools.some((p) => hasVerifiedPoolSmsGatewayJson(p.smsGatewayJson))) {
        throw new AppError(
          "invalid_request",
          "平台短信通道与用户池自定义短信网关均未就绪，无法在平台策略中开启手机验证码登录（phone_otp）",
        );
      }
    }
  }
}

export function buildPolicyEndpoints(options: GovernancePluginOptions = {}) {
  return {
    getPlatformPolicy: createAuthEndpoint(
      "/platform/policy",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权读取平台策略");
          }
          const details = await loadPlatformPolicyDetails(getAdapter(ctx));
          const configuredSet = new Set(options.configuredSocialProviders ?? []);
          const { wechatAllowOpenidFallback, anonymousEnabled, ...policy } = details;
          return jsonResponse({
            policy,
            securitySettings: {
              wechatAllowOpenidFallback,
              anonymousEnabled,
            },
            channels: {
              socialProviders: SOCIAL_PROVIDERS.map((p) => ({
                id: p.id,
                label: p.label,
                methodKey: p.methodKey,
                configured: configuredSet.has(p.id),
              })),
              wechatConfigured: Boolean(options.wechatConfigured),
              turnstileConfigured: Boolean(options.turnstileSiteKey),
              mailerConfigured: Boolean(options.mailerConfigured),
              smsConfigured: Boolean(options.smsConfigured),
            },
            allLoginMethods: ALL_LOGIN_METHODS,
            capabilities: options.capabilities ?? {},
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updatePlatformPolicy: createAuthEndpoint(
      "/platform/policy",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "platform.policy.update",
            targetType: "platform_policy",
            targetId: "default",
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          const adapter = getAdapter(ctx);
          const current = await loadPlatformPolicyDetails(adapter);

          const loginMethods =
            body.loginMethods !== undefined
              ? normalizeLoginMethods(body.loginMethods)
              : [...current.loginMethods];
          if (loginMethods.length === 0) {
            throw new AppError("invalid_request", "平台级至少必须开启一种登录方式");
          }
          if (body.loginMethods !== undefined) {
            await assertPlatformLoginMethodsReady(loginMethods, options, adapter);
            await checkLoginDescendants(adapter, loginMethods);
          }

          const requireRealEmail =
            typeof body.requireRealEmail === "boolean"
              ? body.requireRealEmail
              : current.requireRealEmail;
          const sessionTtl =
            typeof body.sessionTtl === "number" && Number.isFinite(body.sessionTtl) && body.sessionTtl >= 60 && body.sessionTtl <= 86400
              ? Math.floor(body.sessionTtl)
              : body.sessionTtl === undefined
                ? current.sessionTtl
                : (() => {
                    throw new AppError("invalid_request", "sessionTtl 必须在 60~86400 秒之间");
                  })();

          const silentSso: SilentSso =
            body.silentSso !== undefined
              ? isSilentSso(body.silentSso)
                ? body.silentSso
                : (() => {
                    throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask");
                  })()
              : current.silentSso;

          const subScope: SubScope =
            body.subScope !== undefined
              ? isSubScope(body.subScope)
                ? normalizeSubScope(body.subScope)
                : (() => {
                    throw new AppError("invalid_request", "subScope 仅允许 pool / app（兼容 tenant / site）");
                  })()
              : normalizeSubScope(current.subScope);

          const wechatAllowOpenidFallback =
            typeof body.wechatAllowOpenidFallback === "boolean"
              ? body.wechatAllowOpenidFallback
              : current.wechatAllowOpenidFallback;

          const anonymousEnabled =
            typeof body.anonymousEnabled === "boolean"
              ? body.anonymousEnabled
              : current.anonymousEnabled;

          const existing = await adapter.findOne<{ id: string }>({
            model: "cidPlatformPolicy",
            where: [{ field: "policyKey", value: "default" }],
          });
          const payload = {
            loginMethodsJson: JSON.stringify(loginMethods),
            requireRealEmail,
            sessionTtl,
            silentSso,
            subScope,
            wechatAllowOpenidFallback,
            anonymousEnabled,
            updatedBy: actor.userId,
            updatedAt: new Date(),
          };
          if (existing) {
            await adapter.update({
              model: "cidPlatformPolicy",
              where: [{ field: "policyKey", value: "default" }],
              update: payload,
            });
          } else {
            await adapter.create({
              model: "cidPlatformPolicy",
              data: { policyKey: "default", ...payload },
            });
          }

          const updated: PlatformPolicy = {
            loginMethods,
            requireRealEmail,
            sessionTtl,
            silentSso,
            subScope,
          };

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "platform.policy.update",
            targetType: "platform_policy",
            targetId: "default",
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              ...updated,
              wechatAllowOpenidFallback,
              anonymousEnabled,
            } as unknown as Record<string, unknown>,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          if (wechatAllowOpenidFallback !== current.wechatAllowOpenidFallback) {
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "platform.wechat_fallback.update",
              targetType: "platform_policy",
              targetId: "default",
              result: "success",
              reason: typeof body.reason === "string" ? body.reason : null,
              snapshot: { wechatAllowOpenidFallback },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
          }

          return jsonResponse({
            policy: updated,
            securitySettings: { wechatAllowOpenidFallback, anonymousEnabled },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getTenantPolicy: createAuthEndpoint(
      "/platform/tenants/:tenantId/policy",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const { actor } = await requireSessionAndActor(ctx);
          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该租户策略");
          }
          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const [platformPolicy, row] = await Promise.all([
            loadPlatformPolicy(adapter),
            adapter.findOne<TenantPolicyRow>({
              model: "cidTenantPolicy",
              where: [{ field: "tenantId", value: tenantId }],
            }),
          ]);
          const tenantPolicy = mapTenantPolicyRow(row);
          const effectivePolicy = withResolvedClaimPolicy(
            resolveEffectivePolicy({
              platform: platformPolicy,
              tenant: tenantPolicy,
            }),
            tenantPolicy?.claimPolicy,
          );
          return jsonResponse({
            tenantId,
            policy: tenantPolicy,
            effectivePolicy,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateTenantPolicy: createAuthEndpoint(
      "/platform/tenants/:tenantId/policy",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.policy.update",
            targetType: "tenant_policy",
            targetId: tenantId,
            tenantId,
            checkRole: (a) => canAccessTenant(a, tenantId, "manage"),
          });

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant) throw new AppError("not_found", "租户不存在");

          const platformPolicy = await loadPlatformPolicy(adapter);
          const existing = await adapter.findOne<TenantPolicyRow>({
            model: "cidTenantPolicy",
            where: [{ field: "tenantId", value: tenantId }],
          });

          let loginMethodsJson = existing?.loginMethodsJson ?? null;
          if (Array.isArray(body.loginMethods) && body.loginMethods.includes("anonymous")) {
            throw new AppError("anonymous_platform_only", "匿名登录（anonymous）仅允许平台级开启，禁止在租户策略中开启");
          }
          if (body.anonymousEnabled === true) {
            throw new AppError("anonymous_platform_only", "匿名登录（anonymous）仅允许平台级开启，禁止在租户策略中开启");
          }
          if (body.loginMethods === null) {
            loginMethodsJson = null;
          } else if (body.loginMethods !== undefined) {
            const methods = normalizeLoginMethods(body.loginMethods);
            assertValidLoginMethods(methods, platformPolicy.loginMethods);
            if (methods.includes("phone_otp") && options.smsConfigured === false) {
              const tPools = await adapter.findMany<PoolRow>({
                model: "cidUserPool",
                where: [{ field: "tenantId", value: tenantId }],
                limit: 200,
              });
              if (tPools.length === 0) {
                await assertPhoneOtpChannelReady(
                  adapter,
                  options,
                  null,
                  "平台短信通道与租户用户池自定义短信网关均未就绪，无法开启手机验证码登录（phone_otp）",
                );
              } else {
                const affectedPools = tPools.filter((p) => {
                  const poolMethods = parseLoginMethodsJson(p.loginMethodsJson);
                  return !poolMethods || poolMethods.includes("phone_otp");
                });
                const poolsToVerify = affectedPools.length > 0 ? affectedPools : tPools;
                for (const p of poolsToVerify) {
                  await assertPhoneOtpChannelReady(
                    adapter,
                    options,
                    p,
                    "租户下存在尚未测通自定义短信网关的受影响用户池，无法开启手机验证码登录（phone_otp）",
                  );
                }
              }
            }
            loginMethodsJson = JSON.stringify(methods);
          }
          if (body.loginMethods !== undefined) {
            await checkLoginDescendants(adapter, platformPolicy.loginMethods, {
              tenantId, methods: parseLoginMethodsJson(loginMethodsJson),
            });
          }

          const requireRealEmail =
            typeof body.requireRealEmail === "boolean"
              ? body.requireRealEmail
              : Boolean(existing?.requireRealEmail ?? platformPolicy.requireRealEmail);

          let sessionTtl = existing?.sessionTtl ?? null;
          if (body.sessionTtl === null) {
            sessionTtl = null;
          } else if (body.sessionTtl !== undefined) {
            if (
              typeof body.sessionTtl !== "number" ||
              !Number.isFinite(body.sessionTtl) ||
              body.sessionTtl < 60 ||
              body.sessionTtl > 86400
            ) {
              throw new AppError("invalid_request", "sessionTtl 必须在 60~86400 秒之间");
            }
            sessionTtl = Math.floor(body.sessionTtl);
          }

          let claimPolicyJson = existing?.claimPolicyJson ?? null;
          if (body.claimPolicy !== undefined) {
            claimPolicyJson = parseClaimPolicyInputJson(body.claimPolicy);
          }

          let silentSso = existing?.silentSso ?? platformPolicy.silentSso;
          if (body.silentSso !== undefined) {
            if (!isSilentSso(body.silentSso)) {
              throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask");
            }
            silentSso = body.silentSso;
          }

          let subScope = normalizeSubScope(existing?.subScope ?? platformPolicy.subScope);
          if (body.subScope !== undefined) {
            if (!isSubScope(body.subScope)) {
              throw new AppError("invalid_request", "subScope 仅允许 pool / app（兼容 tenant / site）");
            }
            subScope = normalizeSubScope(body.subScope);
          }

          const now = new Date();
          const updateData = {
            loginMethodsJson,
            requireRealEmail,
            sessionTtl,
            claimPolicyJson,
            silentSso,
            subScope,
            updatedBy: actor.userId,
            updatedAt: now,
          };
          if (existing) {
            await adapter.update({
              model: "cidTenantPolicy",
              where: [{ field: "tenantId", value: tenantId }],
              update: updateData,
            });
          } else {
            await adapter.create({
              model: "cidTenantPolicy",
              data: { tenantId, ...updateData },
            });
          }

          const saved = await adapter.findOne<TenantPolicyRow>({
            model: "cidTenantPolicy",
            where: [{ field: "tenantId", value: tenantId }],
          });
          if (body.subScope !== undefined) {
            const tenantPools = await adapter.findMany<{ id: string; isDefault?: boolean | number }>({
              model: "cidUserPool",
              where: [{ field: "tenantId", value: tenantId }],
              limit: 20,
            });
            const defaultPool = tenantPools.find((p) => Boolean(p.isDefault));
            if (defaultPool) {
              await adapter.update({
                model: "cidUserPool",
                where: [{ field: "id", value: defaultPool.id }],
                update: { subScope, updatedAt: now },
              });
            }
          }
          const mappedSavedTenant = mapTenantPolicyRow(saved);
          const effectivePolicy = withResolvedClaimPolicy(
            resolveEffectivePolicy({
              platform: platformPolicy,
              tenant: mappedSavedTenant,
            }),
            mappedSavedTenant?.claimPolicy,
          );

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "tenant.policy.update",
            tenantId,
            targetType: "tenant_policy",
            targetId: tenantId,
            result: "success",
            snapshot: {
              loginMethods: loginMethodsJson ? JSON.parse(loginMethodsJson) : null,
              requireRealEmail,
              sessionTtl,
              claimPolicy: claimPolicyJson ? JSON.parse(claimPolicyJson) : null,
              silentSso,
              subScope,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            tenantId,
            policy: mappedSavedTenant,
            effectivePolicy,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    getSitePolicy: createAuthEndpoint(
      "/platform/sites/:siteId/policy",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const { actor } = await requireSessionAndActor(ctx);
          const bundle = await loadSiteBundle(getAdapter(ctx), siteId, options);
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
            throw new AppError("forbidden", "无权查看该站点策略");
          }

          const tenantPolicy = mapTenantPolicyRow(bundle.tenantPolicyRow);
          const sitePolicy = mapSitePolicyRow(bundle.sitePolicyRow);
          return jsonResponse({
            siteId: bundle.site.id,
            platformPolicy: bundle.platformPolicy,
            tenantPolicy,
            sitePolicy,
            effectivePolicy: withResolvedClaimPolicy(
              bundle.effectivePolicy,
              tenantPolicy?.claimPolicy,
              sitePolicy?.claimPolicy,
            ),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateSitePolicy: createAuthEndpoint(
      "/platform/sites/:siteId/policy",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.policy.update",
            targetType: "site_policy",
            targetId: bundle.site.id,
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            checkRole: (a) =>
              canAccessSite(
                a,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "write",
              ),
          });

          const existing = bundle.sitePolicyRow;
          let loginMethodsJson = existing?.loginMethodsJson ?? null;
          if (Array.isArray(body.loginMethods) && body.loginMethods.includes("anonymous")) {
            throw new AppError("anonymous_platform_only", "匿名登录（anonymous）仅允许平台级开启，禁止在站点策略中开启");
          }
          if (body.anonymousEnabled === true) {
            throw new AppError("anonymous_platform_only", "匿名登录（anonymous）仅允许平台级开启，禁止在站点策略中开启");
          }
          if (body.loginMethods === null) {
            loginMethodsJson = null;
          } else if (body.loginMethods !== undefined) {
            const methods = normalizeLoginMethods(body.loginMethods);
            assertValidLoginMethods(methods, bundle.platformPolicy.loginMethods);
            if (methods.includes("phone_otp")) {
              await assertPhoneOtpChannelReady(
                adapter,
                options,
                bundle.pool,
                "平台短信通道与该站点所属用户池自定义短信网关均未就绪，无法开启手机验证码登录（phone_otp）",
              );
            }
            loginMethodsJson = JSON.stringify(methods);
          }
          if (body.loginMethods !== undefined) {
            requireCommonMethod(
              bundle.platformPolicy.loginMethods,
              parseLoginMethodsJson(bundle.tenantPolicyRow?.loginMethodsJson),
              parseLoginMethodsJson(bundle.pool?.loginMethodsJson),
              parseLoginMethodsJson(loginMethodsJson),
            );
          }

          let requireRealEmail: boolean | null =
            existing?.requireRealEmail === null || existing?.requireRealEmail === undefined
              ? null
              : Boolean(existing.requireRealEmail);
          if (body.requireRealEmail === null) {
            requireRealEmail = null;
          } else if (typeof body.requireRealEmail === "boolean") {
            requireRealEmail = body.requireRealEmail;
          }

          let sessionTtl: number | null =
            typeof existing?.sessionTtl === "number" ? existing.sessionTtl : null;
          if (body.sessionTtl === null) {
            sessionTtl = null;
          } else if (body.sessionTtl !== undefined) {
            if (
              typeof body.sessionTtl !== "number" ||
              !Number.isFinite(body.sessionTtl) ||
              body.sessionTtl < 60 ||
              body.sessionTtl > 86400
            ) {
              throw new AppError("invalid_request", "sessionTtl 必须在 60~86400 秒之间");
            }
            sessionTtl = Math.floor(body.sessionTtl);
          }

          let claimPolicyJson = existing?.claimPolicyJson ?? null;
          if (body.claimPolicy !== undefined) {
            claimPolicyJson = parseClaimPolicyInputJson(body.claimPolicy);
          }

          let silentSso: string | null = existing?.silentSso ?? null;
          if (body.silentSso === null || body.silentSso === "") {
            silentSso = null;
          } else if (body.silentSso !== undefined) {
            if (!isSilentSso(body.silentSso)) {
              throw new AppError("invalid_request", "silentSso 仅允许 off / on / ask 或 null（继承租户）");
            }
            silentSso = body.silentSso;
          }

          let subScope: string | null = existing?.subScope
            ? normalizeSubScope(existing.subScope)
            : null;
          if (body.subScope === null || body.subScope === "") {
            subScope = null;
          } else if (body.subScope !== undefined) {
            if (!isSubScope(body.subScope)) {
              throw new AppError("invalid_request", "subScope 仅允许 pool / app（兼容 tenant / site）或 null（继承）");
            }
            subScope = normalizeSubScope(body.subScope);
          }

          const now = new Date();
          const updatePayload = {
            loginMethodsJson,
            requireRealEmail,
            sessionTtl,
            claimPolicyJson,
            silentSso,
            subScope,
            updatedBy: actor.userId,
            updatedAt: now,
          };
          if (existing) {
            await adapter.update({
              model: "cidSitePolicy",
              where: [{ field: "siteId", value: bundle.site.id }],
              update: updatePayload,
            });
          } else {
            await adapter.create({
              model: "cidSitePolicy",
              data: { siteId: bundle.site.id, ...updatePayload },
            });
          }

          const refreshed = await loadSiteBundle(adapter, bundle.site.id, options);
          await syncLoginMethodTable(
            adapter,
            bundle.site.clientId,
            refreshed.effectivePolicy.loginMethods,
            actor.userId,
          );

          const refreshedTenantPolicy = mapTenantPolicyRow(refreshed.tenantPolicyRow);
          const refreshedSitePolicy = mapSitePolicyRow(refreshed.sitePolicyRow);
          const effectivePolicy = withResolvedClaimPolicy(
            refreshed.effectivePolicy,
            refreshedTenantPolicy?.claimPolicy,
            refreshedSitePolicy?.claimPolicy,
          );

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.policy.update",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "site_policy",
            targetId: bundle.site.id,
            result: "success",
            snapshot: {
              sitePolicy: refreshedSitePolicy,
              effectivePolicy,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            siteId: bundle.site.id,
            sitePolicy: refreshedSitePolicy,
            effectivePolicy,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

  };
}

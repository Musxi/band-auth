import { AppError, normalizeSubScope, type LoginMethod, type SilentSso, type SubScope } from "@idp/contracts";
import {
  assertValidLoginMethods, hasVerifiedPoolSmsGatewayJson, isSilentSso, isSubScope,
  normalizeLoginMethods, parseLoginMethodsJson,
} from "../policy.ts";
import type { GenericAdapter, GovernancePluginOptions } from "../security.ts";
import type { PoolRow, SitePolicyRow, SiteRow, TenantPolicyRow } from "./shared.ts";

type Layer = readonly LoginMethod[] | undefined;

export function requireCommonMethod(parent: readonly LoginMethod[], ...layers: Layer[]) {
  const methods = parent.filter((m) => layers.every((layer) => !layer || layer.includes(m)));
  if (!methods.length) {
    throw new AppError("invalid_request", "登录策略冲突，请为受影响的租户、用户池和站点保留共同登录方式");
  }
  return methods;
}

async function rows<T>(adapter: GenericAdapter, model: string, tenantId?: string) {
  const result: T[] = [];
  for (;;) {
    const page = await adapter.findMany<T>({
      model,
      where: tenantId ? [{ field: "tenantId", value: tenantId }] : undefined,
      limit: 100,
      offset: result.length,
      sortBy: { field: "id", direction: "asc" },
    });
    result.push(...page);
    if (page.length < 100) return result;
  }
}

// Check the proposed hierarchy before persisting a parent change.
export async function checkLoginDescendants(
  adapter: GenericAdapter,
  platform: readonly LoginMethod[],
  change?: { tenantId: string; poolId?: string; methods: Layer },
) {
  const tenantId = change?.tenantId;
  const [tenants, pools, sites] = await Promise.all([
    rows<TenantPolicyRow>(adapter, "cidTenantPolicy", tenantId),
    rows<PoolRow>(adapter, "cidUserPool", tenantId),
    rows<SiteRow>(adapter, "cidTenantSite", tenantId),
  ]);
  const overrides = new Map<string, Layer>(tenants.map((t) => [t.tenantId, parseLoginMethodsJson(t.loginMethodsJson)]));
  if (change && !change.poolId) overrides.set(change.tenantId, change.methods);
  const tenantMethods = (id: string) => requireCommonMethod(platform, overrides.get(id));
  for (const id of overrides.keys()) tenantMethods(id);
  const allowed = new Map<string, readonly LoginMethod[]>();
  for (const pool of pools) {
    if (change?.poolId && pool.id !== change.poolId) continue;
    const layer = change?.poolId === pool.id ? change.methods : parseLoginMethodsJson(pool.loginMethodsJson);
    allowed.set(pool.id, requireCommonMethod(tenantMethods(pool.tenantId), layer));
  }
  const targets = sites.filter((s) => !s.deletedAt && (!change?.poolId || s.poolId === change.poolId));
  for (let i = 0; i < targets.length; i += 50) {
    const batch = targets.slice(i, i + 50);
    const policies = await adapter.findMany<SitePolicyRow>({
      model: "cidSitePolicy",
      where: [{ field: "siteId", operator: "in", value: batch.map((site) => site.id) }],
      limit: batch.length,
    });
    const bySite = new Map(policies.map((p) => [p.siteId, p.loginMethodsJson]));
    for (const site of batch) {
      const parent = site.poolId ? allowed.get(site.poolId) : undefined;
      requireCommonMethod(parent ?? tenantMethods(site.tenantId), parseLoginMethodsJson(bySite.get(site.id)));
    }
  }
}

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

/**
 * 平台策略防呆校验：
 * - 仅当 options.capabilities 显式将某底层能力设为 false 时拒绝开启对应登录方式；
 * - 绝不误拦基础 email_password；
 * - 当请求开启 phone_otp 且 options.smsConfigured 显式为 false 时同步拒绝。
 */
export async function assertPlatformLoginMethodsReady(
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

export function parseSitePolicyOverrides(body: Record<string, unknown>, platformMethods: readonly LoginMethod[]) {
  let siteLoginMethods: LoginMethod[] | null = null;
  if (body.loginMethods !== undefined && body.loginMethods !== null) {
    const parsed = normalizeLoginMethods(body.loginMethods);
    assertValidLoginMethods(parsed, platformMethods);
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

  return { siteLoginMethods, siteSilentSso, siteSubScope };
}

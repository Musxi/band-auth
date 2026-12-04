/**
 * 三层登录与身份策略合并引擎（FR-B50 / FR-C13）与回调 URI 严格校验器（FR-B14 / FR-B20 / FR-B23 / FR-C11）。
 */
import {
  AppError,
  POOL_TOGGLEABLE_CAPABILITY_SET,
  isLocalhostHostname,
  isPrivateOrReservedHost,
  type EffectiveSitePolicy,
  type LoginMethod,
  type PlatformPolicy,
  type PolicySource,
  type SilentSso,
  type SitePolicy,
  type SubScope,
  type TenantPolicy,
} from "@idp/contracts";

export { isPrivateOrReservedHost };

export const ALL_LOGIN_METHODS: readonly LoginMethod[] = [
  "email_password",
  "username_password",
  "phone_otp",
  "wechat_qr",
  "email_otp",
  "magic_link",
  "passkey",
  "social_google",
  "social_github",
  "social_microsoft",
  "social_discord",
  "social_facebook",
  "social_twitch",
  "social_twitter",
  "social_paypal",
  "social_vercel",
] as const;

const LOGIN_METHOD_SET = new Set<string>(ALL_LOGIN_METHODS);
const SILENT_SSO_SET = new Set<string>(["off", "on", "ask"]);
const SUB_SCOPE_SET = new Set<string>(["pool", "app", "tenant", "site"]);

export const DEFAULT_PLATFORM_POLICY: PlatformPolicy = {
  loginMethods: ["email_password"],
  requireRealEmail: false,
  sessionTtl: 900,
  silentSso: "off",
  subScope: "pool",
};

export function isLoginMethod(value: unknown): value is LoginMethod {
  return typeof value === "string" && LOGIN_METHOD_SET.has(value);
}

export function isSilentSso(value: unknown): value is SilentSso {
  return typeof value === "string" && SILENT_SSO_SET.has(value);
}

export function isSubScope(value: unknown): value is SubScope {
  return typeof value === "string" && SUB_SCOPE_SET.has(value);
}

/** 检验用户池 smsGatewayJson 是否已配置并验证通过 */
export function hasVerifiedPoolSmsGatewayJson(raw?: string | null): boolean {
  if (!raw?.trim()) return false;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return Boolean(
      parsed &&
        typeof parsed === "object" &&
        parsed.enabled === true &&
        parsed.verified === true &&
        typeof parsed.endpointUrl === "string" &&
        parsed.endpointUrl.length > 0 &&
        typeof parsed.secretEnc === "string" &&
        parsed.secretEnc.length > 0,
    );
  } catch {
    return false;
  }
}

/** 校验用户池能力开关覆盖，严禁配置白名单外键或开启平台总开关未启用的能力 */
export function normalizePoolCapabilities(
  raw: unknown,
  platformCaps?: Record<string, boolean>,
): Record<string, boolean> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "capabilities 必须为键值对对象");
  }
  const normalized: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!POOL_TOGGLEABLE_CAPABILITY_SET.has(k)) {
      throw new AppError("invalid_request", `能力开关 "${k}" 不允许在用户池级配置`);
    }
    if (typeof v !== "boolean") {
      throw new AppError("invalid_request", `能力开关 "${k}" 必须为布尔值`);
    }
    if (v === true && platformCaps && platformCaps[k] !== true) {
      throw new AppError("capability_disabled", `平台未启用能力 "${k}"，用户池不得越权开启`);
    }
    normalized[k] = v;
  }
  return normalized;
}

/** 合并「平台能力上限 ∧ 用户池裁剪覆盖」后的有效能力开关（fail-closed） */
export function resolveEffectivePoolCapabilities(params: {
  platformCapabilities?: Record<string, boolean>;
  contextCapabilities?: Record<string, boolean>;
  poolCapabilitiesJson?: string | null;
}): Record<string, boolean> {
  const effective: Record<string, boolean> = {};
  const baseKeys = new Set([
    ...Object.keys(params.platformCapabilities ?? {}),
    ...Object.keys(params.contextCapabilities ?? {}),
  ]);
  for (const k of baseKeys) {
    effective[k] =
      Boolean(params.platformCapabilities?.[k]) &&
      Boolean(params.contextCapabilities?.[k] ?? true);
  }
  if (params.poolCapabilitiesJson?.trim()) {
    try {
      const parsed = JSON.parse(params.poolCapabilitiesJson) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed)) {
          if (!POOL_TOGGLEABLE_CAPABILITY_SET.has(k) || typeof v !== "boolean") continue;
          effective[k] =
            Boolean(params.platformCapabilities?.[k]) &&
            Boolean(params.contextCapabilities?.[k] ?? true) &&
            v;
        }
      }
    } catch {
      // ignore malformed capabilitiesJson
    }
  }
  return effective;
}

export function parseLoginMethodsJson(raw?: string | null): LoginMethod[] | undefined {
  if (!raw?.trim()) return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return undefined;
    const methods = parsed.filter((m): m is LoginMethod => isLoginMethod(m));
    return methods.length > 0 ? methods : undefined;
  } catch {
    return undefined;
  }
}

export function normalizeLoginMethods(input: unknown): LoginMethod[] {
  if (!Array.isArray(input)) {
    throw new AppError("invalid_request", "loginMethods 必须为字符串数组");
  }
  const unique = new Set<LoginMethod>();
  for (const item of input) {
    if (!isLoginMethod(item)) {
      throw new AppError("invalid_request", `不支持的登录方式: ${String(item)}`);
    }
    unique.add(item);
  }
  return [...unique];
}

/**
 * 护栏校验（FR-B50）：
 * 1. 至少保留 1 种登录方式；
 * 2. 下层策略不能开启平台层未允许的登录方式。
 */
export function assertValidLoginMethods(
  requested: readonly LoginMethod[],
  platformAllowed: readonly LoginMethod[],
): void {
  if (requested.length === 0) {
    throw new AppError("invalid_request", "至少必须保留一种可用登录方式");
  }
  const allowedSet = new Set(platformAllowed);
  for (const method of requested) {
    if (!allowedSet.has(method)) {
      throw new AppError(
        "forbidden",
        `平台级未开放登录方式 "${method}"，租户或站点不得绕过开启`,
      );
    }
  }
}

/**
 * 四层策略合并（平台 → 租户 → 用户池 → 站点，FR-C13 / R1-4）：
 * - 登录方式按 platform ∩ tenant ∩ pool ∩ site 逐层取交集收紧，绝不放宽；
 * - 其余字段按站点 > 租户 > 平台优先级覆盖继承。
 */
export function resolveEffectivePolicy(params: {
  platform: PlatformPolicy;
  tenant?: Partial<Omit<TenantPolicy, "tenantId">> | null;
  pool?: { loginMethods?: readonly LoginMethod[] | null; subScope?: SubScope | null } | null;
  site?: Partial<Omit<SitePolicy, "siteId">> | null;
}): EffectiveSitePolicy {
  const { platform, tenant, pool, site } = params;

  let loginMethodsSource: PolicySource = "platform";
  let loginMethods: LoginMethod[] = [...platform.loginMethods];
  let allowedSet = new Set<LoginMethod>(loginMethods);

  const tightenLoginMethods = (
    layerMethods: readonly LoginMethod[] | null | undefined,
    source?: PolicySource,
  ) => {
    if (!layerMethods || layerMethods.length === 0) return;
    const intersected = layerMethods.filter((m) => allowedSet.has(m));
    if (intersected.length > 0) {
      loginMethods = intersected;
      allowedSet = new Set(intersected);
      if (source) loginMethodsSource = source;
    }
  };

  tightenLoginMethods(tenant?.loginMethods, "tenant");
  tightenLoginMethods(pool?.loginMethods);
  tightenLoginMethods(site?.loginMethods, "site");

  let requireRealEmail = platform.requireRealEmail;
  let requireRealEmailSource: PolicySource = "platform";
  if (typeof site?.requireRealEmail === "boolean") {
    requireRealEmail = site.requireRealEmail;
    requireRealEmailSource = "site";
  } else if (typeof tenant?.requireRealEmail === "boolean") {
    requireRealEmail = tenant.requireRealEmail;
    requireRealEmailSource = "tenant";
  }

  let sessionTtl = platform.sessionTtl;
  let sessionTtlSource: PolicySource = "platform";
  if (typeof site?.sessionTtl === "number" && Number.isFinite(site.sessionTtl) && site.sessionTtl > 0) {
    sessionTtl = site.sessionTtl;
    sessionTtlSource = "site";
  } else if (
    typeof tenant?.sessionTtl === "number" &&
    Number.isFinite(tenant.sessionTtl) &&
    tenant.sessionTtl > 0
  ) {
    sessionTtl = tenant.sessionTtl;
    sessionTtlSource = "tenant";
  }

  let claimPolicy: Record<string, unknown> = {};
  let claimPolicySource: PolicySource = "platform";
  if (site?.claimPolicy && typeof site.claimPolicy === "object") {
    claimPolicy = { ...(tenant?.claimPolicy ?? {}), ...site.claimPolicy };
    claimPolicySource = "site";
  } else if (tenant?.claimPolicy && typeof tenant.claimPolicy === "object") {
    claimPolicy = { ...tenant.claimPolicy };
    claimPolicySource = "tenant";
  }

  let silentSso: SilentSso = platform.silentSso;
  let silentSsoSource: PolicySource = "platform";
  if (site?.silentSso && isSilentSso(site.silentSso)) {
    silentSso = site.silentSso;
    silentSsoSource = "site";
  } else if (tenant?.silentSso && isSilentSso(tenant.silentSso)) {
    silentSso = tenant.silentSso;
    silentSsoSource = "tenant";
  }

  let subScope: SubScope = platform.subScope;
  let subScopeSource: PolicySource = "platform";
  if (site?.subScope && isSubScope(site.subScope)) {
    subScope = site.subScope;
    subScopeSource = "site";
  } else if (tenant?.subScope && isSubScope(tenant.subScope)) {
    subScope = tenant.subScope;
    subScopeSource = "tenant";
  }

  return {
    loginMethods,
    requireRealEmail,
    sessionTtl,
    claimPolicy,
    silentSso,
    subScope,
    sources: {
      loginMethods: loginMethodsSource,
      requireRealEmail: requireRealEmailSource,
      sessionTtl: sessionTtlSource,
      claimPolicy: claimPolicySource,
      silentSso: silentSsoSource,
      subScope: subScopeSource,
    },
  };
}

// ---------------------------------------------------------------------------
// Redirect URI 与 Backchannel URI 严格校验（FR-B14 / FR-B20 / FR-B23）
// ---------------------------------------------------------------------------

export interface ValidateRedirectUrisOptions {
  allowHttpLocalhost: boolean;
  requireSameHost: boolean;
  allowEmpty?: boolean;
  fieldLabel?: string;
}

export function validateRedirectUris(
  rawUris: unknown,
  options: ValidateRedirectUrisOptions,
): { uris: string[]; hosts: string[] } {
  const label = options.fieldLabel ?? "redirectUris";
  if (!Array.isArray(rawUris)) {
    throw new AppError("invalid_redirect_uri", `${label} 必须为 URI 数组`);
  }
  if (rawUris.length === 0) {
    if (options.allowEmpty) return { uris: [], hosts: [] };
    throw new AppError("invalid_redirect_uri", `${label} 至少需要配置一个合法回调地址`);
  }
  if (rawUris.length > 20) {
    throw new AppError("invalid_redirect_uri", `${label} 数量不能超过 20 个`);
  }

  const normalized: string[] = [];
  const hosts = new Set<string>();

  for (const item of rawUris) {
    if (typeof item !== "string") {
      throw new AppError("invalid_redirect_uri", `${label} 中包含非字符串条目`);
    }
    const trimmed = item.trim();
    if (!trimmed) {
      throw new AppError("invalid_redirect_uri", `${label} 不允许空字符串`);
    }
    if (trimmed.includes("*")) {
      throw new AppError("invalid_redirect_uri", `${label} 禁止使用通配符 *`);
    }
    if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
      throw new AppError("invalid_redirect_uri", `${label} 包含非法空白或控制字符`);
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new AppError("invalid_redirect_uri", `${label} 不是合法的绝对 URL`);
    }

    if (parsed.hash) {
      throw new AppError("invalid_redirect_uri", `${label} 禁止包含 #fragment`);
    }
    if (parsed.username || parsed.password) {
      throw new AppError("invalid_redirect_uri", `${label} 禁止包含凭据信息`);
    }

    const isLocal = isLocalhostHostname(parsed.hostname);
    const isPrivate = isPrivateOrReservedHost(parsed.hostname);

    if (parsed.protocol === "https:") {
      if (isPrivate && !(options.allowHttpLocalhost && isLocal)) {
        throw new AppError(
          "invalid_redirect_uri",
          `${label} 禁止指向内网、回环或保留地址（仅开发环境允许 localhost/127.0.0.1）`,
        );
      }
    } else if (parsed.protocol === "http:" && options.allowHttpLocalhost && isLocal) {
      // dev localhost 例外
    } else {
      throw new AppError(
        "invalid_redirect_uri",
        `${label} 必须使用 https 协议（仅开发环境允许 localhost/127.0.0.1）`,
      );
    }

    hosts.add(parsed.host);
    if (!normalized.includes(parsed.href)) {
      normalized.push(parsed.href);
    }
  }

  if (options.requireSameHost && hosts.size > 1) {
    throw new AppError(
      "invalid_redirect_uri",
      "pairwise 站点的全部 redirectUris 必须共享相同的 host 与端口",
    );
  }

  return { uris: normalized, hosts: [...hosts] };
}

export function validateOptionalHttpsUrl(
  rawUrl: unknown,
  options: { allowHttpLocalhost: boolean; fieldLabel: string; forbidPrivateHosts?: boolean },
): string | null {
  if (rawUrl === undefined || rawUrl === null || rawUrl === "") return null;
  if (typeof rawUrl !== "string") {
    throw new AppError("invalid_request", `${options.fieldLabel} 必须为字符串`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.includes("*")) {
    throw new AppError("invalid_request", `${options.fieldLabel} 禁止使用通配符 *`);
  }
  if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw new AppError("invalid_request", `${options.fieldLabel} 包含非法空白或控制字符`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new AppError("invalid_request", `${options.fieldLabel} 不是合法 URL`);
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new AppError("invalid_request", `${options.fieldLabel} 不允许凭据或 fragment`);
  }

  const forbidPrivate = options.forbidPrivateHosts !== false;
  const isLocal = isLocalhostHostname(parsed.hostname);
  const isPrivate = isPrivateOrReservedHost(parsed.hostname);

  if (parsed.protocol === "https:") {
    if (forbidPrivate && isPrivate && !(options.allowHttpLocalhost && isLocal)) {
      throw new AppError(
        "invalid_request",
        `${options.fieldLabel} 禁止指向内网、回环或云元数据地址（SSRF 防护）`,
      );
    }
    return parsed.href;
  }
  if (parsed.protocol === "http:" && options.allowHttpLocalhost && isLocal) {
    return parsed.href;
  }
  throw new AppError("invalid_request", `${options.fieldLabel} 必须使用 https 协议`);
}

/** 清洗并规范化预演配置用于一致性比对（FR-C11） */
export function normalizePreviewConfig(input: {
  issuer: string;
  clientId: string;
  redirectUri: string;
}): { issuer: string; clientId: string; redirectUri: string } {
  const issuerRaw = input.issuer?.trim() ?? "";
  const clientId = input.clientId?.trim() ?? "";
  const redirectRaw = input.redirectUri?.trim() ?? "";

  let issuer: string;
  let redirectUri: string;
  try {
    issuer = new URL(issuerRaw).origin;
    redirectUri = new URL(redirectRaw).href;
  } catch {
    throw new AppError("invalid_request", "预演配置中的 issuer 或 redirectUri 格式非法");
  }
  if (!clientId) {
    throw new AppError("invalid_request", "预演配置缺少 clientId");
  }
  return { issuer, clientId, redirectUri };
}

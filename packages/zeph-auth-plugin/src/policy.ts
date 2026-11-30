/**
 * 三层登录与身份策略合并引擎（FR-B50 / FR-C13）与回调 URI 严格校验器（FR-B14 / FR-B20 / FR-B23 / FR-C11）。
 */
import {
  ZephError,
  type EffectiveSitePolicy,
  type LoginMethod,
  type PlatformPolicy,
  type PolicySource,
  type SilentSso,
  type SitePolicy,
  type SubScope,
  type TenantPolicy,
} from "@zeph/contracts";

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
const SUB_SCOPE_SET = new Set<string>(["tenant", "site"]);

export const DEFAULT_PLATFORM_POLICY: PlatformPolicy = {
  loginMethods: ["email_password"],
  requireRealEmail: false,
  sessionTtl: 900,
  silentSso: "off",
  subScope: "tenant",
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

export function normalizeLoginMethods(input: unknown): LoginMethod[] {
  if (!Array.isArray(input)) {
    throw new ZephError("invalid_request", "loginMethods 必须为字符串数组");
  }
  const unique = new Set<LoginMethod>();
  for (const item of input) {
    if (!isLoginMethod(item)) {
      throw new ZephError("invalid_request", `不支持的登录方式: ${String(item)}`);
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
    throw new ZephError("invalid_request", "至少必须保留一种可用登录方式");
  }
  const allowedSet = new Set(platformAllowed);
  for (const method of requested) {
    if (!allowedSet.has(method)) {
      throw new ZephError(
        "forbidden",
        `平台级未开放登录方式 "${method}"，租户或站点不得绕过开启`,
      );
    }
  }
}

/**
 * 三层策略合并（平台 → 租户 → 站点，FR-C13）：
 * - 站点非空字段覆盖租户；
 * - 租户非空字段覆盖平台；
 * - 登录方式始终受平台允许列表交集约束（即使平台后续关闭某方式，生效结果也自动收紧）。
 */
export function resolveEffectivePolicy(params: {
  platform: PlatformPolicy;
  tenant?: Partial<Omit<TenantPolicy, "tenantId">> | null;
  site?: Partial<Omit<SitePolicy, "siteId">> | null;
}): EffectiveSitePolicy {
  const { platform, tenant, site } = params;
  const platformAllowedSet = new Set(platform.loginMethods);

  let loginMethodsSource: PolicySource = "platform";
  let rawMethods: readonly LoginMethod[] = platform.loginMethods;
  if (site?.loginMethods && site.loginMethods.length > 0) {
    rawMethods = site.loginMethods;
    loginMethodsSource = "site";
  } else if (tenant?.loginMethods && tenant.loginMethods.length > 0) {
    rawMethods = tenant.loginMethods;
    loginMethodsSource = "tenant";
  }
  // 平台级总开关作为绝对上限
  const filteredMethods = rawMethods.filter((m) => platformAllowedSet.has(m));
  const loginMethods =
    filteredMethods.length > 0 ? filteredMethods : [...platform.loginMethods];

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

function isLocalhostHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return lower === "localhost" || lower === "127.0.0.1" || lower === "::1";
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    nums.push(n);
  }
  return [nums[0]!, nums[1]!, nums[2]!, nums[3]!];
}

function isPrivateIpv4Octets([a, b]: [number, number, number, number]): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8 (RFC1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC1918)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC1918)
  if (a >= 224) return true; // multicast / reserved
  return false;
}

/**
 * 判定主机名是否为回环、私有网段、云元数据或保留地址（SSRF 防护）。
 * 同时解析 URL 规范化后的 IPv4-mapped IPv6（如 ::ffff:7f00:1 / ::ffff:a9fe:a9fe / ::ffff:127.0.0.1）。
 */
export function isPrivateOrReservedHost(hostname: string): boolean {
  const raw = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.+$/, "");
  if (!raw) return true;

  if (
    raw === "localhost" ||
    raw.endsWith(".localhost") ||
    raw.endsWith(".local") ||
    raw.endsWith(".internal") ||
    raw === "metadata" ||
    raw === "metadata.google.internal"
  ) {
    return true;
  }

  // 纯 IPv4
  const ipv4 = parseIpv4Octets(raw);
  if (ipv4) {
    return isPrivateIpv4Octets(ipv4);
  }

  // IPv6（含 IPv4-mapped IPv6）
  if (raw.includes(":")) {
    if (raw === "::" || raw === "::1") return true;

    // 形式 A：::ffff:127.0.0.1
    const dottedMapped = raw.match(/^(?:0*:)*ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
    if (dottedMapped) {
      const octets = parseIpv4Octets(dottedMapped[1]!);
      return octets ? isPrivateIpv4Octets(octets) : true;
    }

    // 形式 B：URL 规范化后的十六进制 IPv4-mapped IPv6（::ffff:7f00:1、::ffff:a9fe:a9fe 等）
    const hexMapped = raw.match(/^(?:0*:)*ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const hi = parseInt(hexMapped[1]!, 16);
      const lo = parseInt(hexMapped[2]!, 16);
      return isPrivateIpv4Octets([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
    }

    // ULA fc00::/7、Link-Local fe80::/10、Multicast ff00::/8、IPv4-compatible ::/96
    const firstHextet = raw.split(":")[0] || "0";
    if (/^[0-9a-f]{1,4}$/.test(firstHextet)) {
      const firstVal = parseInt(firstHextet, 16);
      if ((firstVal & 0xfe00) === 0xfc00) return true; // fc00::/7
      if ((firstVal & 0xffc0) === 0xfe80) return true; // fe80::/10
      if ((firstVal & 0xff00) === 0xff00) return true; // ff00::/8
    }
    if (raw.startsWith("::") && raw !== "::1") {
      // 其余 :: 开头地址（如 ::7f00:1 / ::127.0.0.1）均保守拒绝
      return true;
    }
  }

  return false;
}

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
    throw new ZephError("invalid_redirect_uri", `${label} 必须为 URI 数组`);
  }
  if (rawUris.length === 0) {
    if (options.allowEmpty) return { uris: [], hosts: [] };
    throw new ZephError("invalid_redirect_uri", `${label} 至少需要配置一个合法回调地址`);
  }
  if (rawUris.length > 20) {
    throw new ZephError("invalid_redirect_uri", `${label} 数量不能超过 20 个`);
  }

  const normalized: string[] = [];
  const hosts = new Set<string>();

  for (const item of rawUris) {
    if (typeof item !== "string") {
      throw new ZephError("invalid_redirect_uri", `${label} 中包含非字符串条目`);
    }
    const trimmed = item.trim();
    if (!trimmed) {
      throw new ZephError("invalid_redirect_uri", `${label} 不允许空字符串`);
    }
    if (trimmed.includes("*")) {
      throw new ZephError("invalid_redirect_uri", `${label} 禁止使用通配符 *`);
    }
    if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
      throw new ZephError("invalid_redirect_uri", `${label} 包含非法空白或控制字符`);
    }

    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new ZephError("invalid_redirect_uri", `${label} 不是合法的绝对 URL`);
    }

    if (parsed.hash) {
      throw new ZephError("invalid_redirect_uri", `${label} 禁止包含 #fragment`);
    }
    if (parsed.username || parsed.password) {
      throw new ZephError("invalid_redirect_uri", `${label} 禁止包含凭据信息`);
    }

    const isLocal = isLocalhostHostname(parsed.hostname);
    const isPrivate = isPrivateOrReservedHost(parsed.hostname);

    if (parsed.protocol === "https:") {
      if (isPrivate && !(options.allowHttpLocalhost && isLocal)) {
        throw new ZephError(
          "invalid_redirect_uri",
          `${label} 禁止指向内网、回环或保留地址（仅开发环境允许 localhost/127.0.0.1）`,
        );
      }
    } else if (parsed.protocol === "http:" && options.allowHttpLocalhost && isLocal) {
      // dev localhost 例外
    } else {
      throw new ZephError(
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
    throw new ZephError(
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
    throw new ZephError("invalid_request", `${options.fieldLabel} 必须为字符串`);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (trimmed.includes("*")) {
    throw new ZephError("invalid_request", `${options.fieldLabel} 禁止使用通配符 *`);
  }
  if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
    throw new ZephError("invalid_request", `${options.fieldLabel} 包含非法空白或控制字符`);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ZephError("invalid_request", `${options.fieldLabel} 不是合法 URL`);
  }
  if (parsed.username || parsed.password || parsed.hash) {
    throw new ZephError("invalid_request", `${options.fieldLabel} 不允许凭据或 fragment`);
  }

  const forbidPrivate = options.forbidPrivateHosts !== false;
  const isLocal = isLocalhostHostname(parsed.hostname);
  const isPrivate = isPrivateOrReservedHost(parsed.hostname);

  if (parsed.protocol === "https:") {
    if (forbidPrivate && isPrivate && !(options.allowHttpLocalhost && isLocal)) {
      throw new ZephError(
        "invalid_request",
        `${options.fieldLabel} 禁止指向内网、回环或云元数据地址（SSRF 防护）`,
      );
    }
    return parsed.href;
  }
  if (parsed.protocol === "http:" && options.allowHttpLocalhost && isLocal) {
    return parsed.href;
  }
  throw new ZephError("invalid_request", `${options.fieldLabel} 必须使用 https 协议`);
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
    throw new ZephError("invalid_request", "预演配置中的 issuer 或 redirectUri 格式非法");
  }
  if (!clientId) {
    throw new ZephError("invalid_request", "预演配置缺少 clientId");
  }
  return { issuer, clientId, redirectUri };
}

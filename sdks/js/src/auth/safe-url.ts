/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

export interface SanitizeNavigationUrlOptions {
  /** 允许的同源或额外受信任 origin（支持传入完整 URL 或 origin） */
  allowedOrigins?: readonly string[];
  /** 是否允许站内相对路径（默认 true；始终拦截 `//` 与反斜杠绕过） */
  allowRelative?: boolean;
  /** 是否允许任意 `http:` / `https:` 外部 URL（适用于 OAuth/SSO 等服务端下发的跨域重定向，默认 false） */
  allowExternalHttp?: boolean;
  /** 是否允许以 `#` 开头的页内锚点（默认 true） */
  allowHash?: boolean;
}

/**
 * 规范化同源 BFF 前缀（如 `/api/auth`）：
 * - 拦截协议相对 `//evil.example`、反斜杠混淆、控制字符与完整 URL；
 * - 相对前缀自动补前导 `/`；非法输入返回空串，由调用方放弃 BFF 访问而不是请求外站。
 */
export function normalizeBffBasePath(raw?: string | null): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/u, "");
  if (!trimmed) return "";
  if (/[\u0000-\u001F\u007F\\]/.test(trimmed)) return "";
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return "";
  if (!trimmed.startsWith("/")) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) return "";
    return `/${trimmed}`;
  }
  return trimmed;
}

/** 从 URL 或 origin 字符串安全提取标准化 origin（仅接受 http:/https:）。 */
export function extractSafeOrigin(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.origin === "null" ? null : parsed.origin;
  } catch {
    return null;
  }
}

/**
 * 校验并净化前端导航 / `<a href>` URL：
 * - 严格拦截 `javascript:`、`data:`、`vbscript:`、`file:`、`blob:` 等危险协议及控制字符混淆；
 * - 拦截 `//evil.com`、`/\evil.com`、`\\evil.com` 协议相对或反斜杠开放重定向；
 * - 默认仅放行相对路径、页内锚点、当前窗口同源或 `allowedOrigins` 内的 `http:`/`https:` 地址；
 * - 对受信任的 OAuth/SSO 跳转可通过 `allowExternalHttp: true` 放行外链（仍严格拦截危险协议与 `//`）。
 */
export function sanitizeNavigationUrl(
  rawUrl: string | null | undefined,
  options: SanitizeNavigationUrlOptions = {},
): string | null {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // 拒绝任何 ASCII 控制字符（如 \t \r \n \0），防止协议前缀拆分绕过
  if (/[\u0000-\u001F\u007F]/.test(trimmed)) return null;

  // 拦截协议相对 URL（//evil.com）与反斜杠混淆（/\evil.com、\evil.com）
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\") || trimmed.startsWith("\\")) {
    return null;
  }

  if (trimmed.startsWith("#")) {
    return options.allowHash === false ? null : trimmed;
  }

  const allowRelative = options.allowRelative !== false;
  if (trimmed.startsWith("/") || trimmed.startsWith("?")) {
    if (!allowRelative) return null;
    try {
      const parsed = new URL(trimmed, "https://relative.invalid");
      if (parsed.origin !== "https://relative.invalid" || parsed.pathname.startsWith("//")) {
        return null;
      }
      return trimmed;
    } catch {
      return null;
    }
  }

  // 若包含协议分隔符 `:`，必须按完整 URL 解析并严格校验协议为 http:/https:
  if (trimmed.includes(":")) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (options.allowExternalHttp) {
      return trimmed;
    }
    const allowedSet = new Set<string>();
    if (typeof window !== "undefined" && window.location?.origin && window.location.origin !== "null") {
      allowedSet.add(window.location.origin);
    }
    for (const candidate of options.allowedOrigins ?? []) {
      const origin = extractSafeOrigin(candidate);
      if (origin) allowedSet.add(origin);
    }
    return allowedSet.has(parsed.origin) ? trimmed : null;
  }

  if (!allowRelative) return null;
  try {
    const parsed = new URL(trimmed, "https://relative.invalid");
    if (parsed.origin !== "https://relative.invalid" || parsed.pathname.startsWith("//")) {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

export function resolveSafeReturnTo(raw?: string | null, fallback = "/"): string {
  const safeFallback = sanitizeNavigationUrl(fallback, { allowHash: false, allowedOrigins: [] }) ?? "/";
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed || trimmed[0] !== "/") return safeFallback;
  return sanitizeNavigationUrl(trimmed, { allowHash: false, allowedOrigins: [] }) ?? safeFallback;
}

/**
 * 汇总站点配置中经过安全提取的受信任 origin（平台 baseUrl + 自定义登录/账户页 + 业务站首页）。
 * 供 SDK 导航校验放行租户自有域名；仅保留 http:/https: 合法 origin，去重。
 */
export function collectTrustedSiteOrigins(input: {
  baseUrl?: string | null;
  customLoginUrl?: string | null;
  customAccountUrl?: string | null;
  siteUrl?: string | null;
}): string[] {
  const origins = new Set<string>();
  for (const candidate of [input.baseUrl, input.customLoginUrl, input.customAccountUrl, input.siteUrl]) {
    const origin = extractSafeOrigin(candidate);
    if (origin) origins.add(origin);
  }
  return [...origins];
}

/**
 * 解析账户中心落地 URL（纯函数，统一路由优先级）：
 * 1. 显式 accountUrl 覆盖；
 * 2. accountUiMode === "custom" 且配置了 customAccountUrl；
 * 3. 平台托管账户页 hostedAccountUrl。
 * 所有候选均经 sanitizeNavigationUrl 校验（放行受信任站点 origin），非法返回 null。
 */
export function resolveAccountLandingUrl(input: {
  accountUrl?: string | null;
  accountUiMode?: "hosted" | "embedded" | "custom" | null;
  customAccountUrl?: string | null;
  hostedAccountUrl?: string | null;
  allowedOrigins?: readonly string[];
}): string | null {
  const options: SanitizeNavigationUrlOptions = { allowedOrigins: input.allowedOrigins ?? [] };
  const explicit = sanitizeNavigationUrl(input.accountUrl, options);
  if (explicit) return explicit;
  if (input.accountUiMode === "custom") {
    const custom = sanitizeNavigationUrl(input.customAccountUrl, options);
    if (custom) return custom;
  }
  return sanitizeNavigationUrl(input.hostedAccountUrl, options);
}

/**
 * 校验并解析公开品牌资源 URL（Logo / Favicon / 自定义资源）：
 * - 复用 `sanitizeNavigationUrl` 严格拦截危险协议、控制字符与 `//` 开放重定向；
 * - 浏览器下将 `/brand/logo.svg` 解析到当前页面 origin，避免嵌入站点相对路径误指向认证域；
 * - SSR/无 origin 环境保留原始安全相对路径，便于服务端渲染与静态输出。
 */
export function resolvePublicAssetUrl(rawUrl: string | null | undefined): string | null {
  const safe = sanitizeNavigationUrl(rawUrl, { allowExternalHttp: true, allowHash: false });
  if (!safe || /^https?:\/\//i.test(safe)) return safe;

  const origin = extractSafeOrigin(typeof window === "undefined" ? null : window.location?.origin);
  return origin ? new URL(safe, origin).href : safe;
}

/** 安全执行前端导航：校验通过后优先调用 SPA `navigate`，否则使用 `window.location.assign`。 */
export function navigateSafely(
  rawUrl: string | null | undefined,
  navigate?: (url: string) => void,
  options: SanitizeNavigationUrlOptions = {},
): boolean {
  const safe = sanitizeNavigationUrl(rawUrl, options);
  if (!safe) return false;
  if (navigate) {
    navigate(safe);
    return true;
  }
  if (typeof window !== "undefined") {
    window.location.assign(safe);
    return true;
  }
  return false;
}

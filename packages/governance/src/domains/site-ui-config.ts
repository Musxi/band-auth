/**
 * 站点 UI 承载模式与跨域 CORS 白名单集中校验器（ADR-004 Phase 3）：
 * - loginUiMode ("hosted" | "embedded" | "custom") 校验与 custom 模式必填守卫；
 * - customLoginUrl / customAccountUrl 安全校验（prod 强制 HTTPS、禁内网 IP 与保留域名）；
 * - allowedCorsOrigins 严格 Origin 白名单清洗（禁止通配符 * 与私网/HTTP）。
 */
import { AppError, M2M_SCOPES, type AccountUiMode, type LoginUiMode, type M2mScope, type SiteUiConfigInfo } from "@idp/contracts";
import { validateOptionalHttpsUrl } from "../policy.ts";

const M2M_SCOPE_SET = new Set<string>(M2M_SCOPES);

/** 校验并规范化站点允许的 M2M 授权作用域 */
export function normalizeM2mScopes(raw: unknown): M2mScope[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) {
    throw new AppError("invalid_request", "m2mScopes 必须为字符串数组");
  }
  const scopes = new Set<M2mScope>();
  for (const item of raw) {
    if (typeof item !== "string" || !M2M_SCOPE_SET.has(item.trim())) {
      throw new AppError("invalid_request", `不支持的 M2M scope: ${String(item)}`);
    }
    scopes.add(item.trim() as M2mScope);
  }
  return [...scopes];
}

/** 比较请求传入的字符串集合（如 m2mScopes / allowedCorsOrigins）是否与现有持久化配置发生实质变更 */
export function hasStringSetChanged(
  rawInput: unknown,
  currentValues: readonly string[],
  filterEmpty = false,
): boolean {
  if (rawInput === undefined) return false;
  let next: string[];
  if (rawInput === null) {
    next = [];
  } else if (Array.isArray(rawInput)) {
    const mapped = rawInput.map((item) => (typeof item === "string" ? item.trim() : String(item)));
    next = [...new Set(filterEmpty ? mapped.filter(Boolean) : mapped)];
  } else {
    return true;
  }
  return next.length !== currentValues.length || !next.every((v) => currentValues.includes(v));
}

export interface ValidatedSiteUiConfig {
  loginUiMode: LoginUiMode;
  customLoginUrl: string | null;
  customAccountUrl: string | null;
  accountUiMode: AccountUiMode;
  siteUrl: string | null;
  allowedCorsOrigins: string[];
}

export function parseLoginUiMode(raw: unknown, fallback: LoginUiMode = "hosted"): LoginUiMode {
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (raw === "hosted" || raw === "embedded" || raw === "custom") return raw;
  throw new AppError("invalid_request", "loginUiMode 仅允许 hosted / embedded / custom");
}

export function parseAccountUiMode(raw: unknown, fallback: AccountUiMode = "hosted"): AccountUiMode {
  if (raw === undefined || raw === null || raw === "") return fallback;
  if (raw === "hosted" || raw === "embedded" || raw === "custom") return raw;
  throw new AppError("invalid_request", "accountUiMode 仅允许 hosted / embedded / custom");
}

/** 校验站点自定义登录/账户页 URL（prod 强制 HTTPS，禁用内网 IP、保留后缀与 userinfo） */
export function validateSiteUiUrl(
  raw: unknown,
  fieldLabel: string,
  allowHttpLocalhost: boolean,
): string | null {
  if (raw !== undefined && raw !== null && typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed.startsWith("//") || /[\x00-\x1f\x7f\s]/.test(trimmed)) {
      throw new AppError("invalid_request", `${fieldLabel} 不能包含协议相对路径或空白控制字符`);
    }
  }
  return validateOptionalHttpsUrl(raw, {
    allowHttpLocalhost,
    fieldLabel,
  });
}

/** 清洗并校验 allowedCorsOrigins：仅允许显式合法 Origin，禁止通配符 * 与非 HTTPS 源 */
export function normalizeCorsOrigins(raw: unknown, allowHttpLocalhost: boolean): string[] {
  if (!Array.isArray(raw)) {
    throw new AppError("invalid_request", "allowedCorsOrigins 必须为字符串数组");
  }
  if (raw.length > 20) {
    throw new AppError("invalid_request", "allowedCorsOrigins 最多允许配置 20 个 Origin");
  }
  const origins = new Set<string>();
  for (const item of raw) {
    if (typeof item !== "string") {
      throw new AppError("invalid_request", "allowedCorsOrigins 数组元素必须为字符串");
    }
    const trimmed = item.trim();
    if (!trimmed) continue;
    if (trimmed.includes("*")) {
      throw new AppError("invalid_request", "allowedCorsOrigins 禁止使用通配符 *，请填写精确 Origin");
    }
    if (/[?#\s]/.test(trimmed)) {
      throw new AppError("invalid_request", "allowedCorsOrigins 只能填写纯 Origin（如 https://app.example.com）");
    }
    const validated = validateOptionalHttpsUrl(trimmed, {
      allowHttpLocalhost,
      fieldLabel: "allowedCorsOrigins",
    });
    if (validated) {
      const parsed = new URL(validated);
      if (parsed.pathname !== "/" && parsed.pathname !== "") {
        throw new AppError("invalid_request", `allowedCorsOrigins 不得包含路径: ${trimmed}`);
      }
      origins.add(parsed.origin);
    }
  }
  return [...origins];
}

/** 校验并规范化站点 UI 承载配置与 CORS 白名单（支持创建与局部更新合并校验） */
export function validateAndNormalizeSiteUiConfig(params: {
  loginUiMode?: unknown;
  customLoginUrl?: unknown;
  customAccountUrl?: unknown;
  accountUiMode?: unknown;
  siteUrl?: unknown;
  allowedCorsOrigins?: unknown;
  fallbackMode?: LoginUiMode;
  fallbackCustomLoginUrl?: string | null;
  fallbackCustomAccountUrl?: string | null;
  fallbackAccountUiMode?: AccountUiMode;
  fallbackSiteUrl?: string | null;
  fallbackAllowedCorsOrigins?: string[];
  allowHttpLocalhost: boolean;
}): ValidatedSiteUiConfig {
  const loginUiMode =
    params.loginUiMode !== undefined
      ? parseLoginUiMode(params.loginUiMode, params.fallbackMode ?? "hosted")
      : (params.fallbackMode ?? "hosted");

  const customLoginUrl =
    params.customLoginUrl !== undefined
      ? validateSiteUiUrl(params.customLoginUrl, "customLoginUrl", params.allowHttpLocalhost)
      : (params.fallbackCustomLoginUrl ?? null);

  const customAccountUrl =
    params.customAccountUrl !== undefined
      ? validateSiteUiUrl(params.customAccountUrl, "customAccountUrl", params.allowHttpLocalhost)
      : (params.fallbackCustomAccountUrl ?? null);

  const accountUiMode =
    params.accountUiMode !== undefined
      ? parseAccountUiMode(params.accountUiMode, params.fallbackAccountUiMode ?? "hosted")
      : (params.fallbackAccountUiMode ?? "hosted");

  const siteUrl =
    params.siteUrl !== undefined
      ? validateSiteUiUrl(params.siteUrl, "siteUrl", params.allowHttpLocalhost)
      : (params.fallbackSiteUrl ?? null);

  if (loginUiMode === "custom" && !customLoginUrl) {
    throw new AppError("invalid_request", "当 loginUiMode 为 custom 时，必须配置合法的 customLoginUrl");
  }

  if (accountUiMode === "custom" && !customAccountUrl) {
    throw new AppError("invalid_request", "当 accountUiMode 为 custom 时，必须配置合法的 customAccountUrl");
  }

  let allowedCorsOrigins = params.fallbackAllowedCorsOrigins ?? [];
  if (params.allowedCorsOrigins === null) {
    allowedCorsOrigins = [];
  } else if (params.allowedCorsOrigins !== undefined) {
    allowedCorsOrigins = normalizeCorsOrigins(params.allowedCorsOrigins, params.allowHttpLocalhost);
  }

  return {
    loginUiMode,
    customLoginUrl,
    customAccountUrl,
    accountUiMode,
    siteUrl,
    allowedCorsOrigins,
  };
}

/** 为公开端点生成经过安全复验的站点 UI 快照，异常历史配置自动安全降级为 hosted */
export function resolveSafeSiteUiInfo(
  site: {
    loginUiMode?: string | null;
    customLoginUrl?: string | null;
    customAccountUrl?: string | null;
    accountUiMode?: string | null;
    siteUrl?: string | null;
  } | null,
  allowHttpLocalhost: boolean,
): SiteUiConfigInfo {
  if (!site) {
    return { mode: "hosted", customLoginUrl: null, customAccountUrl: null, accountMode: "hosted", siteUrl: null };
  }
  let mode: LoginUiMode = "hosted";
  if (site.loginUiMode === "embedded" || site.loginUiMode === "custom") {
    mode = site.loginUiMode;
  }

  let accountMode: AccountUiMode = "hosted";
  if (site.accountUiMode === "embedded" || site.accountUiMode === "custom") {
    accountMode = site.accountUiMode;
  }

  let customLoginUrl: string | null = null;
  if (site.customLoginUrl) {
    try {
      customLoginUrl = validateSiteUiUrl(site.customLoginUrl, "customLoginUrl", allowHttpLocalhost);
    } catch {
      customLoginUrl = null;
    }
  }

  let customAccountUrl: string | null = null;
  if (site.customAccountUrl) {
    try {
      customAccountUrl = validateSiteUiUrl(
        site.customAccountUrl,
        "customAccountUrl",
        allowHttpLocalhost,
      );
    } catch {
      customAccountUrl = null;
    }
  }

  let siteUrl: string | null = null;
  if (site.siteUrl) {
    try {
      siteUrl = validateSiteUiUrl(site.siteUrl, "siteUrl", allowHttpLocalhost);
    } catch {
      siteUrl = null;
    }
  }

  if (mode === "custom" && !customLoginUrl) {
    mode = "hosted";
  }

  if (accountMode === "custom" && !customAccountUrl) {
    accountMode = "hosted";
  }

  return { mode, customLoginUrl, customAccountUrl, accountMode, siteUrl };
}

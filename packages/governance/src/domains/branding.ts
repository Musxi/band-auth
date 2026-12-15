/**
 * 租户 / 用户池 / 应用三层品牌白标治理域（ADR-004 Phase 2）：
 * - 严格 CSS 白名单清洗（禁止 @import / url(javascript:) / expression( / HTML 注入，长度 <= 16384）
 * - 三层品牌合并：租户默认池模板 → 用户池 → 应用（站点）覆盖
 * - GET /platform/branding（公开只读，支持可选 ?client_id=）
 * - PUT /platform/pools/:poolId/branding（池级品牌配置）
 * - PUT /platform/sites/:siteId/branding（应用级品牌覆盖）
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import {
  AppError, DEFAULT_APP_NAME, PLATFORM_POOL_ID, buildDefaultPlatformPoolContext,
  isSafePublicUrl, isTenantLoadingPreset, normalizeTenantLoadingConfig,
  sanitizeOptionalAppName, sanitizeTenantLoadingMessage,
  type BrandingResponseDto, type TenantBrandingConfig, type TenantBrandingCopy,
  type TenantBrandingDarkMode, type TenantBrandingLegalLinks, type TenantBrandingPatch,
  type TenantLoadingConfigPatch,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { validateOptionalHttpsUrl } from "../policy.ts";
import {
  canAccessSite, canAccessTenant, getClientIp, safeParseJsonObject,
  type GenericAdapter, type GovernancePluginOptions,
} from "../security.ts";
import { resolveSafeSiteUiInfo } from "./site-ui-config.ts";
import {
  EMAIL_FORMAT_RE, errorResponse, getAdapter, getBaseUrl, getRequestHeaders,
  guardWriteRequest, jsonResponse, readJsonBody, readParam, readQueryParam,
  type PoolRow, type SitePolicyRow, type SiteRow, type TenantRow,
} from "./shared.ts";

export const MAX_CUSTOM_CSS_LENGTH = 16384;

const CSS_COLOR_RE =
  /^(?:#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|rgba?\(\s*[0-9.%\s,/]+\)|hsla?\(\s*[0-9.a-zA-Z%\s,/]+\)|oklch\(\s*[0-9.%\s,/]+\))$/;
const CSS_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;
const SAFE_SELECTOR_RE = /^[a-zA-Z0-9\s.,#:_\-\[\]="'~+*()]+$/;
const SAFE_MEDIA_PRELUDE_RE = /^@media\s+[a-zA-Z0-9\s():\-.,]+$/;
const CSS_CUSTOM_PROP_RE = /^--[a-z0-9][a-z0-9-]{0,63}$/;
const COPY_KEY_RE = /^[a-zA-Z0-9_.-]{1,40}$/;

const ALLOWED_CSS_PROPERTIES = new Set([
  "color", "background", "background-color", "background-image", "background-size",
  "background-position", "background-repeat", "border", "border-color", "border-radius",
  "border-width", "border-style", "box-shadow", "font-family", "font-size", "font-weight",
  "line-height", "letter-spacing", "padding", "margin", "gap", "max-width", "min-height",
  "width", "height", "opacity", "outline", "accent-color", "text-align", "text-decoration",
]);

const DANGEROUS_CSS_VALUE_RE =
  /(?:expression\s*\(|javascript\s*:|vbscript\s*:|data\s*:|-moz-binding|behavior\s*:|@import|@charset|@namespace|<|>|\\)/i;

function isSafeCssUrl(rawTarget: string, allowHttpLocalhost: boolean): boolean {
  const cleaned = rawTarget.trim().replace(/^["']|["']$/g, "").trim();
  if (!cleaned || /[\s"'()\\<>]/.test(cleaned)) return false;
  if (cleaned.startsWith("/") && !cleaned.startsWith("//")) return true;
  if (allowHttpLocalhost && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(cleaned)) {
    return true;
  }
  return isSafePublicUrl(cleaned);
}

function sanitizeDeclarationsBlock(
  body: string,
  allowHttpLocalhost: boolean,
): string[] {
  const safeDecls: string[] = [];
  for (const part of body.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx <= 0) continue;
    const prop = trimmed.slice(0, colonIdx).trim().toLowerCase();
    const val = trimmed.slice(colonIdx + 1).trim();
    if (!prop || !val) continue;
    if (!CSS_CUSTOM_PROP_RE.test(prop) && !ALLOWED_CSS_PROPERTIES.has(prop)) {
      continue;
    }
    if (DANGEROUS_CSS_VALUE_RE.test(val) || /[{}]/.test(val)) {
      continue;
    }

    let urlRejected = false;
    const urlMatches = val.matchAll(/url\s*\(([^)]*)\)/gi);
    for (const match of urlMatches) {
      if (!isSafeCssUrl(match[1] ?? "", allowHttpLocalhost)) {
        urlRejected = true;
        break;
      }
    }
    if (urlRejected) continue;
    safeDecls.push(`${prop}: ${val}`);
  }
  return safeDecls;
}

/**
 * 严格 CSS 白名单清洗器：
 * - 拒绝超过 16384 字符的输入；
 * - 剔除注释、@import/@charset/@namespace/@font-face、HTML 标签与反斜杠转义；
 * - 仅放行自定义 CSS 变量（--*）及安全视觉属性白名单，过滤 expression(/javascript:/非 HTTPS url()。
 */
export function sanitizeCustomCss(
  raw: unknown,
  opts: { allowHttpLocalhost?: boolean } = {},
): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new AppError("invalid_request", "customCss 必须为字符串或 null");
  }
  if (raw.length > MAX_CUSTOM_CSS_LENGTH) {
    throw new AppError("invalid_request", `customCss 长度不能超过 ${MAX_CUSTOM_CSS_LENGTH} 个字符`);
  }

  // 先剥离注释（含未闭合注释），杜绝 /* */ 拆分关键字绕过
  const stripped = raw
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, " ")
    .replace(/<\/?style[^>]*>/gi, " ")
    .trim();
  if (!stripped) return null;

  const allowHttpLocalhost = Boolean(opts.allowHttpLocalhost);
  const blocks: string[] = [];
  let cursor = 0;

  while (cursor < stripped.length) {
    const openIdx = stripped.indexOf("{", cursor);
    if (openIdx < 0) break;
    const prelude = stripped.slice(cursor, openIdx).trim();

    // 查找匹配的右花括号
    let depth = 1;
    let i = openIdx + 1;
    while (i < stripped.length && depth > 0) {
      if (stripped[i] === "{") depth += 1;
      else if (stripped[i] === "}") depth -= 1;
      i += 1;
    }
    if (depth !== 0) break;

    const inner = stripped.slice(openIdx + 1, i - 1).trim();
    cursor = i;

    // 剥离前导可能遗留的分号（如 `@import ...; :root { ... }`）
    const cleanedPrelude = prelude
      .split(";")
      .pop()!
      .trim();
    if (!cleanedPrelude || /[<>"\\]/.test(cleanedPrelude)) continue;

    if (cleanedPrelude.startsWith("@")) {
      if (!SAFE_MEDIA_PRELUDE_RE.test(cleanedPrelude)) continue;
      const nested = sanitizeCustomCss(inner, opts);
      if (nested) blocks.push(`${cleanedPrelude} {\n${nested}\n}`);
      continue;
    }

    if (!SAFE_SELECTOR_RE.test(cleanedPrelude) || inner.includes("{") || inner.includes("}")) {
      continue;
    }

    const safeDecls = sanitizeDeclarationsBlock(inner, allowHttpLocalhost);
    if (safeDecls.length > 0) {
      blocks.push(`${cleanedPrelude} {\n  ${safeDecls.join(";\n  ")};\n}`);
    }
  }

  const output = blocks.join("\n\n").trim();
  if (!output) return null;
  if (output.length > MAX_CUSTOM_CSS_LENGTH) {
    throw new AppError("invalid_request", `清洗后的 customCss 仍超过 ${MAX_CUSTOM_CSS_LENGTH} 字符上限`);
  }
  return output;
}

function sanitizeOptionalTextField(
  raw: unknown,
  label: string,
  maxLength: number,
): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "string") {
    throw new AppError("invalid_request", `${label} 必须为字符串或 null`);
  }
  const cleaned = sanitizeOptionalAppName(raw) ?? null;
  if (cleaned && cleaned.length > maxLength) {
    throw new AppError("invalid_request", `${label} 长度不能超过 ${maxLength} 个字符`);
  }
  return cleaned;
}

function sanitizeBrandingCopy(raw: unknown): TenantBrandingCopy | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "copy 必须为对象或 null");
  }
  const result: TenantBrandingCopy = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>).slice(0, 20)) {
    if (!COPY_KEY_RE.test(k)) {
      throw new AppError("invalid_request", `copy 键名 "${k}" 格式不合法`);
    }
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") {
      throw new AppError("invalid_request", `copy.${k} 必须为字符串`);
    }
    const cleaned = sanitizeOptionalAppName(v);
    if (cleaned) {
      if (cleaned.length > 500) {
        throw new AppError("invalid_request", `copy.${k} 长度不能超过 500 个字符`);
      }
      result[k] = cleaned;
    }
  }
  return Object.keys(result).length > 0 ? result : null;
}

function sanitizeLegalLinks(
  raw: unknown,
  allowHttpLocalhost: boolean,
): TenantBrandingLegalLinks | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "legalLinks 必须为对象或 null");
  }
  const obj = raw as Record<string, unknown>;
  const termsUrl =
    obj.termsUrl !== undefined
      ? validateOptionalHttpsUrl(obj.termsUrl, { allowHttpLocalhost, fieldLabel: "legalLinks.termsUrl" })
      : undefined;
  const privacyUrl =
    obj.privacyUrl !== undefined
      ? validateOptionalHttpsUrl(obj.privacyUrl, { allowHttpLocalhost, fieldLabel: "legalLinks.privacyUrl" })
      : undefined;
  return {
    ...(termsUrl !== undefined ? { termsUrl } : {}),
    ...(privacyUrl !== undefined ? { privacyUrl } : {}),
  };
}

function sanitizeLoadingPatch(raw: unknown): TenantLoadingConfigPatch | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "loading 必须为对象或 null");
  }
  const obj = raw as Record<string, unknown>;
  const patch: TenantLoadingConfigPatch = {};
  if (obj.preset !== undefined) {
    if (!isTenantLoadingPreset(obj.preset)) {
      throw new AppError("invalid_request", "loading.preset 仅允许 bar / skeleton / ring");
    }
    patch.preset = obj.preset;
  }
  if (obj.message !== undefined) {
    if (obj.message === null || obj.message === "") {
      patch.message = null;
    } else if (typeof obj.message === "string") {
      patch.message = sanitizeTenantLoadingMessage(obj.message);
    } else {
      throw new AppError("invalid_request", "loading.message 必须为字符串或 null");
    }
  }
  if (obj.showTopProgress !== undefined) {
    if (typeof obj.showTopProgress !== "boolean") {
      throw new AppError("invalid_request", "loading.showTopProgress 必须为布尔值");
    }
    patch.showTopProgress = obj.showTopProgress;
  }
  return patch;
}

/** 校验并清洗来自 API 的品牌配置对象 */
export function sanitizeBrandingPatch(
  raw: unknown,
  allowHttpLocalhost: boolean,
): TenantBrandingPatch {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new AppError("invalid_request", "branding 配置必须为对象");
  }
  const obj = raw as Record<string, unknown>;
  const patch: TenantBrandingPatch = {};

  const brandName = sanitizeOptionalTextField(obj.brandName, "brandName", 80);
  if (brandName !== undefined) patch.brandName = brandName;

  if (obj.logoUrl !== undefined) {
    patch.logoUrl = validateOptionalHttpsUrl(obj.logoUrl, {
      allowHttpLocalhost,
      fieldLabel: "logoUrl",
    });
  }
  if (obj.darkLogoUrl !== undefined) {
    patch.darkLogoUrl = validateOptionalHttpsUrl(obj.darkLogoUrl, {
      allowHttpLocalhost,
      fieldLabel: "darkLogoUrl",
    });
  }
  if (obj.faviconUrl !== undefined) {
    patch.faviconUrl = validateOptionalHttpsUrl(obj.faviconUrl, {
      allowHttpLocalhost,
      fieldLabel: "faviconUrl",
    });
  }

  if (obj.primaryColor !== undefined) {
    if (obj.primaryColor === null || obj.primaryColor === "") {
      patch.primaryColor = null;
    } else if (typeof obj.primaryColor === "string" && CSS_COLOR_RE.test(obj.primaryColor.trim())) {
      patch.primaryColor = obj.primaryColor.trim();
    } else {
      throw new AppError("invalid_request", "primaryColor 仅支持合法 HEX/RGB/HSL/OKLCH 颜色值");
    }
  }

  if (obj.borderRadius !== undefined) {
    if (obj.borderRadius === null || obj.borderRadius === "") {
      patch.borderRadius = null;
    } else if (typeof obj.borderRadius === "string" && CSS_RADIUS_RE.test(obj.borderRadius.trim())) {
      patch.borderRadius = obj.borderRadius.trim();
    } else {
      throw new AppError("invalid_request", "borderRadius 仅支持 0 或 px/rem/em/% 长度值");
    }
  }

  if (obj.darkMode !== undefined) {
    if (obj.darkMode === "auto" || obj.darkMode === "light" || obj.darkMode === "dark") {
      patch.darkMode = obj.darkMode as TenantBrandingDarkMode;
    } else {
      throw new AppError("invalid_request", "darkMode 仅允许 auto / light / dark");
    }
  }

  if (obj.customCss !== undefined) {
    patch.customCss = sanitizeCustomCss(obj.customCss, { allowHttpLocalhost });
  }

  const copy = sanitizeBrandingCopy(obj.copy);
  if (copy !== undefined) patch.copy = copy;

  const legalLinks = sanitizeLegalLinks(obj.legalLinks, allowHttpLocalhost);
  if (legalLinks !== undefined) patch.legalLinks = legalLinks;

  const loading = sanitizeLoadingPatch(obj.loading);
  if (loading !== undefined) patch.loading = loading;

  const mailFromName = sanitizeOptionalTextField(obj.mailFromName, "mailFromName", 80);
  if (mailFromName !== undefined) patch.mailFromName = mailFromName;

  if (obj.mailFromEmail !== undefined) {
    if (obj.mailFromEmail === null || obj.mailFromEmail === "") {
      patch.mailFromEmail = null;
    } else if (typeof obj.mailFromEmail === "string") {
      const email = obj.mailFromEmail.trim().toLowerCase();
      if (!EMAIL_FORMAT_RE.test(email) || email.length > 120) {
        throw new AppError("invalid_request", "mailFromEmail 邮箱格式不合法");
      }
      patch.mailFromEmail = email;
    } else {
      throw new AppError("invalid_request", "mailFromEmail 必须为字符串或 null");
    }
  }

  if (obj.hidePlatformBrand !== undefined) {
    if (typeof obj.hidePlatformBrand !== "boolean") {
      throw new AppError("invalid_request", "hidePlatformBrand 必须为布尔值");
    }
    patch.hidePlatformBrand = obj.hidePlatformBrand;
  }

  return patch;
}

function parseStoredBrandingPatch(
  raw: string | null | undefined,
  allowHttpLocalhost: boolean,
): TenantBrandingPatch {
  const obj = safeParseJsonObject(raw);
  if (!obj) return {};
  try {
    return sanitizeBrandingPatch(obj, allowHttpLocalhost);
  } catch {
    return {
      ...(typeof obj.brandName === "string" ? { brandName: sanitizeOptionalAppName(obj.brandName) ?? null } : {}),
      ...(typeof obj.customCss === "string" ? { customCss: sanitizeCustomCss(obj.customCss, { allowHttpLocalhost }) } : {}),
    };
  }
}

function mergeTwoBrandingLayers(
  base: TenantBrandingPatch,
  over: TenantBrandingPatch,
): TenantBrandingPatch {
  const mergedCopy =
    base.copy || over.copy ? { ...(base.copy ?? {}), ...(over.copy ?? {}) } : undefined;
  const mergedLegal =
    base.legalLinks || over.legalLinks
      ? { ...(base.legalLinks ?? {}), ...(over.legalLinks ?? {}) }
      : undefined;
  const mergedLoading =
    over.loading === null
      ? null
      : base.loading || over.loading
        ? { ...(base.loading ?? {}), ...(over.loading ?? {}) }
        : undefined;

  return {
    ...base,
    ...over,
    ...(mergedCopy !== undefined ? { copy: mergedCopy } : {}),
    ...(mergedLegal !== undefined ? { legalLinks: mergedLegal } : {}),
    ...(mergedLoading !== undefined ? { loading: mergedLoading } : {}),
  };
}

/**
 * 合并三层品牌（租户默认池模板 → 用户池 → 应用覆盖），并执行读取端 CSS 二次清洗。
 */
export async function resolveEffectiveBranding(params: {
  adapter: GenericAdapter;
  options: GovernancePluginOptions;
  tenant?: TenantRow | null;
  pool?: PoolRow | null;
  site?: SiteRow | null;
  sitePolicy?: SitePolicyRow | null;
  fallbackAppName?: string;
}): Promise<TenantBrandingConfig> {
  const { adapter, options, tenant, pool, site, sitePolicy } = params;
  const allowHttpLocalhost = (options.environment ?? "prod") === "dev";
  const poolContext = options.poolContext;
  const isPlatformMode = (poolContext?.mode ?? "platform") === "platform";

  const resolvedTenantId = site?.tenantId ?? pool?.tenantId ?? tenant?.id ?? poolContext?.tenantId;
  let defaultPool: PoolRow | null = pool && Boolean(pool.isDefault) ? pool : null;
  if (!defaultPool && resolvedTenantId && resolvedTenantId !== "platform") {
    const pools = await adapter.findMany<PoolRow>({
      model: "cidUserPool",
      where: [{ field: "tenantId", value: resolvedTenantId }],
      limit: 50,
    });
    defaultPool = pools.find((p) => Boolean(p.isDefault)) ?? pools.find((p) => p.slug === "main") ?? null;
  }

  const tenantTemplatePatch = parseStoredBrandingPatch(defaultPool?.brandingJson, allowHttpLocalhost);
  const poolPatch =
    pool && pool.id !== defaultPool?.id
      ? parseStoredBrandingPatch(pool.brandingJson, allowHttpLocalhost)
      : {};
  const sitePatch = parseStoredBrandingPatch(sitePolicy?.brandingJson, allowHttpLocalhost);

  let merged = mergeTwoBrandingLayers(tenantTemplatePatch, poolPatch);
  merged = mergeTwoBrandingLayers(merged, sitePatch);

  const customDomainBrand =
    poolContext?.mode === "custom_domain" ? poolContext?.brandName?.trim() : undefined;
  const fallbackTenantBrand =
    (customDomainBrand && customDomainBrand !== "默认主池" ? customDomainBrand : undefined) ||
    (pool?.name && pool.name !== "默认主池" ? pool.name : undefined) ||
    tenant?.name ||
    poolContext?.brandName ||
    poolContext?.tenantSlug ||
    undefined;

  const defaultBrandName = site?.displayName
    ? site.displayName
    : isPlatformMode
      ? sanitizeOptionalAppName(params.fallbackAppName ?? options.appName) ?? DEFAULT_APP_NAME
      : fallbackTenantBrand ?? DEFAULT_APP_NAME;

  const effectiveBrandName = merged.brandName ?? defaultBrandName;
  const effectiveLogoUrl =
    merged.logoUrl !== undefined
      ? merged.logoUrl
      : (site?.logoUrl ?? poolContext?.logoUrl ?? null);

  return {
    brandName: effectiveBrandName,
    logoUrl: effectiveLogoUrl,
    darkLogoUrl: merged.darkLogoUrl ?? null,
    faviconUrl: merged.faviconUrl ?? null,
    primaryColor: merged.primaryColor ?? null,
    borderRadius: merged.borderRadius ?? null,
    darkMode: merged.darkMode ?? "auto",
    customCss: merged.customCss ? sanitizeCustomCss(merged.customCss, { allowHttpLocalhost }) : null,
    copy: merged.copy ?? null,
    legalLinks: merged.legalLinks ?? null,
    loading: normalizeTenantLoadingConfig(merged.loading),
    mailFromName: merged.mailFromName ?? effectiveBrandName ?? null,
    mailFromEmail: merged.mailFromEmail ?? null,
    hidePlatformBrand:
      typeof merged.hidePlatformBrand === "boolean"
        ? merged.hidePlatformBrand
        : !isPlatformMode || Boolean(site),
  };
}

export function buildBrandingEndpoints(options: GovernancePluginOptions = {}) {
  const allowHttpLocalhost = (options.environment ?? "prod") === "dev";

  return {
    getPublicBranding: createAuthEndpoint(
      "/platform/branding",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        let clientLookupFailed = false;
        try {
          const adapter = getAdapter(ctx);
          const poolContext =
            options.poolContext ?? buildDefaultPlatformPoolContext(getBaseUrl(ctx, options));
          const clientId = readQueryParam(ctx, "client_id");

          let site: SiteRow | null = null;
          let sitePolicy: SitePolicyRow | null = null;
          let tenant: TenantRow | null = null;
          let pool: PoolRow | null = null;

          if (clientId) {
            site = await adapter.findOne<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "clientId", value: clientId }],
            });
            if (!site || site.deletedAt) {
              clientLookupFailed = true;
              throw new AppError("not_found", "指定 client_id 对应的应用不存在");
            }
            const sitePoolId = site.poolId || PLATFORM_POOL_ID;
            if ((poolContext.mode !== "platform" || Boolean(site.poolId)) && sitePoolId !== poolContext.poolId) {
              clientLookupFailed = true;
              throw new AppError("pool_mismatch", "当前应用不属于当前用户池，禁止读取品牌配置");
            }

            const [tRow, pRow, spRow] = await Promise.all([
              adapter.findOne<TenantRow>({
                model: "cidTenant",
                where: [{ field: "id", value: site.tenantId }],
              }),
              site.poolId
                ? adapter.findOne<PoolRow>({
                    model: "cidUserPool",
                    where: [{ field: "id", value: site.poolId }],
                  })
                : Promise.resolve(null),
              adapter.findOne<SitePolicyRow>({
                model: "cidSitePolicy",
                where: [{ field: "siteId", value: site.id }],
              }),
            ]);
            tenant = tRow;
            pool = pRow;
            sitePolicy = spRow;
          } else if (poolContext.tenantId !== "platform") {
            const [tRow, pRow] = await Promise.all([
              adapter.findOne<TenantRow>({
                model: "cidTenant",
                where: [{ field: "id", value: poolContext.tenantId }],
              }),
              adapter.findOne<PoolRow>({
                model: "cidUserPool",
                where: [{ field: "id", value: poolContext.poolId }],
              }),
            ]);
            tenant = tRow;
            pool = pRow;
          }

          const branding = await resolveEffectiveBranding({
            adapter,
            options: { ...options, poolContext },
            tenant,
            pool,
            site,
            sitePolicy,
            fallbackAppName: options.appName,
          });

          const ui = resolveSafeSiteUiInfo(site, allowHttpLocalhost);
          const payload: BrandingResponseDto = {
            mode: poolContext.mode,
            tenantId: tenant?.id ?? poolContext.tenantId,
            tenantSlug: tenant?.slug ?? poolContext.tenantSlug,
            poolId: pool?.id ?? poolContext.poolId,
            poolSlug: pool?.slug ?? poolContext.poolSlug,
            signupEnabled: pool ? Boolean(pool.signupEnabled) : poolContext.signupEnabled,
            loginUiMode: ui.mode,
            customLoginUrl: ui.customLoginUrl,
            customAccountUrl: ui.customAccountUrl,
            ui,
            client: site
              ? {
                  clientId: site.clientId,
                  siteId: site.id,
                  displayName: site.displayName,
                }
              : null,
            branding,
          };

          const res = jsonResponse(payload);
          if (clientId && !site) {
            res.headers.set("X-Idp-Cacheable", "0");
          }
          return res;
        } catch (err) {
          const res = errorResponse(err);
          if (clientLookupFailed) {
            res.headers.set("X-Idp-Cacheable", "0");
          }
          return res;
        }
      },
    ),

    updatePoolBranding: createAuthEndpoint(
      "/platform/pools/:poolId/branding",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const poolId = readParam(ctx, "poolId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const pool = await adapter.findOne<PoolRow>({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
          });
          if (!pool) throw new AppError("not_found", "用户池不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "pool.branding.update",
            targetType: "user_pool",
            targetId: poolId,
            tenantId: pool.tenantId,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => canAccessTenant(a, pool.tenantId, "manage"),
          });

          const clearBranding = body.branding === null;
          let nextBrandingJson: string | null = null;
          let sanitized: TenantBrandingPatch | null = null;

          if (!clearBranding) {
            const rawBranding =
              body.branding && typeof body.branding === "object" && !Array.isArray(body.branding)
                ? body.branding
                : body;
            sanitized = sanitizeBrandingPatch(rawBranding, allowHttpLocalhost);
            nextBrandingJson = JSON.stringify(sanitized);
          }

          const now = new Date();
          await adapter.update({
            model: "cidUserPool",
            where: [{ field: "id", value: poolId }],
            update: {
              brandingJson: nextBrandingJson,
              updatedAt: now,
            },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "pool.branding.update",
            tenantId: pool.tenantId,
            poolId,
            targetType: "user_pool",
            targetId: poolId,
            result: "success",
            snapshot: { cleared: clearBranding, keys: sanitized ? Object.keys(sanitized) : [] },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            poolId,
            tenantId: pool.tenantId,
            branding: sanitized,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updateSiteBranding: createAuthEndpoint(
      "/platform/sites/:siteId/branding",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteIdParam = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);

          let site = await adapter.findOne<SiteRow>({
            model: "cidTenantSite",
            where: [{ field: "id", value: siteIdParam }],
          });
          if (!site) {
            site = await adapter.findOne<SiteRow>({
              model: "cidTenantSite",
              where: [{ field: "clientId", value: siteIdParam }],
            });
          }
          if (!site || site.deletedAt) throw new AppError("not_found", "站点不存在");

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.branding.update",
            targetType: "site",
            targetId: site.id,
            tenantId: site.tenantId,
            siteId: site.id,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) =>
              canAccessSite(
                a,
                { tenantId: site.tenantId, siteId: site.id, clientId: site.clientId },
                "write",
              ),
          });

          const clearBranding = body.branding === null;
          let nextBrandingJson: string | null = null;
          let sanitized: TenantBrandingPatch | null = null;

          if (!clearBranding) {
            const rawBranding =
              body.branding && typeof body.branding === "object" && !Array.isArray(body.branding)
                ? body.branding
                : body;
            sanitized = sanitizeBrandingPatch(rawBranding, allowHttpLocalhost);
            nextBrandingJson = JSON.stringify(sanitized);
          }

          const now = new Date();
          const existingPolicy = await adapter.findOne<SitePolicyRow>({
            model: "cidSitePolicy",
            where: [{ field: "siteId", value: site.id }],
          });
          if (existingPolicy) {
            await adapter.update({
              model: "cidSitePolicy",
              where: [{ field: "id", value: existingPolicy.id }],
              update: {
                brandingJson: nextBrandingJson,
                updatedBy: actor.userId,
                updatedAt: now,
              },
            });
          } else {
            await adapter.create({
              model: "cidSitePolicy",
              data: {
                siteId: site.id,
                brandingJson: nextBrandingJson,
                updatedBy: actor.userId,
                updatedAt: now,
              },
            });
          }

          if (sanitized && sanitized.logoUrl !== undefined) {
            await adapter.update({
              model: "cidTenantSite",
              where: [{ field: "id", value: site.id }],
              update: { logoUrl: sanitized.logoUrl, updatedAt: now },
            });
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.branding.update",
            tenantId: site.tenantId,
            poolId: site.poolId ?? null,
            siteId: site.id,
            targetType: "site",
            targetId: site.id,
            result: "success",
            snapshot: { cleared: clearBranding, keys: sanitized ? Object.keys(sanitized) : [] },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            siteId: site.id,
            tenantId: site.tenantId,
            poolId: site.poolId ?? null,
            branding: sanitized,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

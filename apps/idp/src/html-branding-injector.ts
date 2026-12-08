/**
 * 边缘 HTML 首包品牌注入、JSON Bootstrap 与租户裸 Favicon 拦截器。
 *
 * 职责：
 * 1. 双路径提取 client_id（顶层 ?client_id= 与嵌套 ?oauth_query=）
 * 2. 复用治理层 /platform/branding 与 /platform/login-methods 同源结果
 * 3. 通过 HTMLRewriter 注入 <title>、三级兜底 Favicon、根 CSS 变量与纯 JSON #__BAND_AUTH_BOOTSTRAP__（零内联 JS）
 * 4. 在租户域拦截 GET /favicon.ico 与 /favicon.svg，杜绝静态回落平台绿锁
 */
import {
  DEFAULT_APP_NAME,
  TENANT_FALLBACK_PRIMARY_FG_LIGHT,
  TENANT_FALLBACK_PRIMARY_LIGHT,
  buildBrandMonogramSvg,
  escapeHtml,
  isSafePublicUrl,
  resolveEffectiveBrandIdentity,
  type BrandingResponseDto,
  type PublicLoginMethodsResponse,
} from "@idp/contracts";

const SAFE_RADIUS_RE = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:px|rem|em|%))$/;
const CLIENT_ID_INVALID_RE = /[\s\x00-\x1f\x7f]/;

export interface EdgePortalBootstrapPayload {
  branding: BrandingResponseDto | null;
  loginMethods: PublicLoginMethodsResponse | null;
}

export interface EdgeFaviconResolution {
  kind: "url" | "platform" | "monogram";
  href: string;
  type?: string;
  svg?: string;
}

function sanitizeClientId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 160 || CLIENT_ID_INVALID_RE.test(trimmed)) return null;
  return trimmed;
}

function parseClientIdFromQueryBlob(rawQuery: string): string | null {
  let candidate = rawQuery.trim();
  if (!candidate) return null;

  const tryExtract = (text: string): string | null => {
    const qIdx = text.indexOf("?");
    const qs = qIdx >= 0 ? text.slice(qIdx + 1) : text;
    if (!qs) return null;
    const params = new URLSearchParams(qs);
    return sanitizeClientId(params.get("client_id") ?? params.get("clientId"));
  };

  const direct = tryExtract(candidate);
  if (direct) return direct;

  if (/%[0-9a-fA-F]{2}/.test(candidate)) {
    try {
      candidate = decodeURIComponent(candidate);
      return tryExtract(candidate);
    } catch {
      return null;
    }
  }
  return null;
}

/** 双路径提取 client_id：优先顶层 ?client_id= / ?clientId=，其次安全解析 ?oauth_query= 内嵌参数 */
export function extractClientIdFromRequestUrl(url: URL): string | null {
  const direct = sanitizeClientId(
    url.searchParams.get("client_id") ?? url.searchParams.get("clientId"),
  );
  if (direct) return direct;

  const oauthQuery = url.searchParams.get("oauth_query");
  if (!oauthQuery) return null;
  return parseClientIdFromQueryBlob(oauthQuery);
}

/** 将 Bootstrap 数据序列化为防 </script> 闭合攻击的安全 JSON 文本 */
export function serializeBootstrapJson(payload: unknown): string {
  return JSON.stringify(payload)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function isSafeEdgeAssetUrl(
  raw: string | null | undefined,
  allowHttpLocalhost: boolean,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || /[\s"'<>\\]/.test(trimmed)) return null;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return trimmed;
  if (allowHttpLocalhost && /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(trimmed)) {
    return trimmed;
  }
  return isSafePublicUrl(trimmed) ? trimmed : null;
}

function guessIconMimeType(href: string): string | undefined {
  const clean = href.split("?")[0]?.split("#")[0]?.toLowerCase() ?? "";
  if (clean.endsWith(".svg")) return "image/svg+xml";
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".ico")) return "image/x-icon";
  if (clean.endsWith(".webp")) return "image/webp";
  return undefined;
}

/** 三级兜底计算 Favicon：faviconUrl -> logoUrl -> 平台图标(!hidePlatformBrand) 或租户首字母 SVG Data URI */
export function resolveEdgeFavicon(
  branding: BrandingResponseDto | null,
  allowHttpLocalhost = false,
): EdgeFaviconResolution {
  if (!branding) {
    const svg = buildBrandMonogramSvg({
      initial: "A",
      bgColor: TENANT_FALLBACK_PRIMARY_LIGHT,
      fgColor: TENANT_FALLBACK_PRIMARY_FG_LIGHT,
    });
    return {
      kind: "monogram",
      href: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
      type: "image/svg+xml",
      svg,
    };
  }

  const safeFavicon = isSafeEdgeAssetUrl(branding.branding.faviconUrl, allowHttpLocalhost);
  if (safeFavicon) {
    return { kind: "url", href: safeFavicon, type: guessIconMimeType(safeFavicon) };
  }

  const safeLogo = isSafeEdgeAssetUrl(branding.branding.logoUrl, allowHttpLocalhost);
  if (safeLogo) {
    return { kind: "url", href: safeLogo, type: guessIconMimeType(safeLogo) };
  }

  if (!branding.branding.hidePlatformBrand) {
    return { kind: "platform", href: "/favicon.svg", type: "image/svg+xml" };
  }

  const identity = resolveEffectiveBrandIdentity({
    branding: branding.branding,
    siteDisplayName: branding.client?.displayName,
    tenantSlug: branding.tenantSlug,
    isDark: false,
  });
  return {
    kind: "monogram",
    href: identity.monogramDataUri,
    type: "image/svg+xml",
    svg: identity.monogramSvg,
  };
}

/** 依据路由与有效品牌计算首包页面标题 */
export function resolveEdgePageTitle(
  pathname: string,
  branding: BrandingResponseDto | null,
): string {
  if (!branding) return "统一认证中心";
  const identity = resolveEffectiveBrandIdentity({
    branding: branding.branding,
    siteDisplayName: branding.client?.displayName,
    tenantSlug: branding.tenantSlug,
    fallbackAppName: DEFAULT_APP_NAME,
  });
  const brandName = identity.brandName;
  const normalizedPath = pathname.replace(/\/+$/, "") || "/";
  if (normalizedPath === "/" || normalizedPath === "/login") return `登录 · ${brandName}`;
  if (normalizedPath === "/sign-up") return `注册 · ${brandName}`;
  if (normalizedPath === "/forgot-password") return `找回密码 · ${brandName}`;
  if (normalizedPath === "/reset-password") return `重置密码 · ${brandName}`;
  if (normalizedPath === "/consent") return `应用授权 · ${brandName}`;
  if (normalizedPath === "/select-account") return `选择账号 · ${brandName}`;
  if (normalizedPath === "/account") return `账号安全 · ${brandName}`;
  if (normalizedPath === "/verify-email") return `验证邮箱 · ${brandName}`;
  if (normalizedPath === "/device") return `设备授权 · ${brandName}`;
  return brandName;
}

async function fetchInternalJson<T>(
  handler: (req: Request) => Promise<Response>,
  url: string,
): Promise<T | null> {
  try {
    const res = await handler(
      new Request(url, {
        method: "GET",
        headers: { Accept: "application/json" },
      }),
    );
    if (res.status !== 200) return null;
    const ct = (res.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.includes("application/json")) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** 复用同源治理层读取当前入口的有效品牌与公开登录方式 */
export async function resolveEdgePortalBootstrap(params: {
  auth: { handler: (req: Request) => Promise<Response> };
  origin: string;
  strippedPrefix: string;
  clientId: string | null;
}): Promise<EdgePortalBootstrapPayload> {
  const qs = params.clientId ? `?client_id=${encodeURIComponent(params.clientId)}` : "";
  const brandingUrl = `${params.origin}${params.strippedPrefix}/platform/branding${qs}`;
  const methodsUrl = `${params.origin}${params.strippedPrefix}/platform/login-methods${qs}`;

  let [branding, loginMethods] = await Promise.all([
    fetchInternalJson<BrandingResponseDto>(params.auth.handler, brandingUrl),
    fetchInternalJson<PublicLoginMethodsResponse>(params.auth.handler, methodsUrl),
  ]);

  // client_id 不存在或跨池时回退至当前池级配置，防止页面丢失白标或崩溃
  if (params.clientId && !branding) {
    branding = await fetchInternalJson<BrandingResponseDto>(
      params.auth.handler,
      `${params.origin}${params.strippedPrefix}/platform/branding`,
    );
  }
  if (params.clientId && !loginMethods) {
    loginMethods = await fetchInternalJson<PublicLoginMethodsResponse>(
      params.auth.handler,
      `${params.origin}${params.strippedPrefix}/platform/login-methods`,
    );
  }

  return { branding, loginMethods };
}

function updateHtmlOpenTag(
  openTag: string,
  opts: {
    setPlatformBrand: boolean;
    isForcedDark: boolean;
    cssVars: readonly string[];
  },
): string {
  let tag = openTag;
  // 1. data-brand
  tag = tag.replace(/\s+data-brand=(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  if (opts.setPlatformBrand) {
    tag = tag.replace(/<html\b/i, '<html data-brand="auth"');
  }
  // 2. class="... dark"
  if (opts.isForcedDark) {
    if (/\sclass=(?:"([^"]*)"|'([^']*)')/i.test(tag)) {
      tag = tag.replace(/\sclass=(?:"([^"]*)"|'([^']*)')/i, (_m, dq: string, sq: string) => {
        const existing = (dq ?? sq ?? "").trim();
        const tokens = existing ? existing.split(/\s+/) : [];
        if (!tokens.includes("dark")) tokens.push("dark");
        return ` class="${escapeHtml(tokens.join(" "))}"`;
      });
    } else {
      tag = tag.replace(/<html\b/i, '<html class="dark"');
    }
  }
  // 3. style="--primary:...;"
  if (opts.cssVars.length > 0) {
    const varsText = `${opts.cssVars.join(";")};`;
    if (/\sstyle=(?:"([^"]*)"|'([^']*)')/i.test(tag)) {
      tag = tag.replace(/\sstyle=(?:"([^"]*)"|'([^']*)')/i, (_m, dq: string, sq: string) => {
        const existing = (dq ?? sq ?? "").trim();
        const prefix = existing
          ? existing.endsWith(";")
            ? `${existing} `
            : `${existing}; `
          : "";
        return ` style="${escapeHtml(`${prefix}${varsText}`)}"`;
      });
    } else {
      tag = tag.replace(/<html\b/i, `<html style="${escapeHtml(varsText)}"`);
    }
  }
  return tag;
}

/** 无 HTMLRewriter 运行时（如纯 Node 回归测试）下的等价纯 JS HTML 改写降级路径 */
export function rewritePortalHtmlString(
  rawHtml: string,
  opts: {
    setPlatformBrand: boolean;
    isForcedDark: boolean;
    cssVars: readonly string[];
    pageTitle: string | null;
    headInjectHtml: string;
  },
): string {
  let html = rawHtml.replace(/<html\b[^>]*>/i, (openTag) =>
    updateHtmlOpenTag(openTag, {
      setPlatformBrand: opts.setPlatformBrand,
      isForcedDark: opts.isForcedDark,
      cssVars: opts.cssVars,
    }),
  );

  if (opts.pageTitle !== null) {
    const escapedTitle = escapeHtml(opts.pageTitle);
    html = html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, () => `<title>${escapedTitle}</title>`);
  }

  html = html.replace(
    /<link\b[^>]*\brel=(?:"[^"]*(?:icon|apple-touch-icon)[^"]*"|'[^']*(?:icon|apple-touch-icon)[^']*')[^>]*\/?>/gi,
    "",
  );

  if (/<\/head>/i.test(html)) {
    html = html.replace(/<\/head>/i, () => `${opts.headInjectHtml}</head>`);
  }
  return html;
}

/** 使用 HTMLRewriter（无该全局对象时降级纯 JS 改写）将品牌元数据、CSS 变量、Favicon 与 JSON Bootstrap 注入门户首包 HTML */
export async function injectBrandingIntoPortalHtml(
  htmlResponse: Response,
  params: {
    pathname: string;
    branding: BrandingResponseDto | null;
    loginMethods: PublicLoginMethodsResponse | null;
    allowHttpLocalhost?: boolean;
  },
): Promise<Response> {
  const { branding, loginMethods, pathname } = params;
  const allowHttpLocalhost = Boolean(params.allowHttpLocalhost);
  const cfg = branding?.branding ?? null;
  const isForcedDark = cfg?.darkMode === "dark";
  const identity = branding
    ? resolveEffectiveBrandIdentity({
        branding: branding.branding,
        siteDisplayName: branding.client?.displayName,
        tenantSlug: branding.tenantSlug,
        fallbackAppName: DEFAULT_APP_NAME,
        isDark: isForcedDark,
      })
    : null;

  const pageTitle = resolveEdgePageTitle(pathname, branding);
  const favicon = resolveEdgeFavicon(branding, allowHttpLocalhost);

  const cssVars: string[] = [];
  if (identity?.primaryColor) {
    cssVars.push(`--primary:${identity.primaryColor}`);
    cssVars.push(`--ring:${identity.primaryColor}`);
    cssVars.push(`--idp-primary:${identity.primaryColor}`);
    cssVars.push(`--idp-ring:${identity.primaryColor}`);
  }
  if (identity?.primaryForeground) {
    cssVars.push(`--primary-foreground:${identity.primaryForeground}`);
    cssVars.push(`--idp-primary-foreground:${identity.primaryForeground}`);
  }
  if (cfg?.borderRadius && SAFE_RADIUS_RE.test(cfg.borderRadius.trim())) {
    const radius = cfg.borderRadius.trim();
    cssVars.push(`--radius:${radius}`);
    cssVars.push(`--idp-radius:${radius}`);
  }

  const headChunks: string[] = [];
  const typeAttr = favicon.type ? ` type="${escapeHtml(favicon.type)}"` : "";
  headChunks.push(
    `<link id="idp-edge-favicon" rel="icon" href="${escapeHtml(favicon.href)}"${typeAttr} />`,
  );

  const customCss = cfg?.customCss?.trim();
  if (customCss) {
    const safeCss = customCss.replace(/<\/style/gi, "<\\/style");
    headChunks.push(`<style id="idp-tenant-custom-css">${safeCss}</style>`);
  }

  const bootstrapJson = serializeBootstrapJson({ branding, loginMethods });
  headChunks.push(
    `<script id="__BAND_AUTH_BOOTSTRAP__" type="application/json">${bootstrapJson}</script>`,
  );

  const headInjectHtml = `\n    ${headChunks.join("\n    ")}\n  `;

  const headers = new Headers(htmlResponse.headers);
  headers.set("Cache-Control", "private, no-cache");
  headers.delete("etag");
  headers.delete("content-length");

  const setPlatformBrand = Boolean(branding && !branding.branding.hidePlatformBrand);

  if (typeof HTMLRewriter !== "function") {
    const rawHtml = await htmlResponse.text();
    const rewritten = rewritePortalHtmlString(rawHtml, {
      setPlatformBrand,
      isForcedDark,
      cssVars,
      pageTitle: branding ? pageTitle : null,
      headInjectHtml,
    });
    return new Response(rewritten, {
      status: htmlResponse.status,
      statusText: htmlResponse.statusText,
      headers,
    });
  }

  const baseResp = new Response(htmlResponse.body, {
    status: htmlResponse.status,
    statusText: htmlResponse.statusText,
    headers,
  });

  const rewriter = new HTMLRewriter()
    .on("html", {
      element(el) {
        if (setPlatformBrand) {
          el.setAttribute("data-brand", "auth");
        } else {
          el.removeAttribute("data-brand");
        }
        if (isForcedDark) {
          const existingClass = el.getAttribute("class")?.trim() ?? "";
          const tokens = existingClass ? existingClass.split(/\s+/) : [];
          if (!tokens.includes("dark")) {
            tokens.push("dark");
            el.setAttribute("class", tokens.join(" "));
          }
        }
        if (cssVars.length > 0) {
          const existingStyle = el.getAttribute("style")?.trim() ?? "";
          const prefix = existingStyle
            ? existingStyle.endsWith(";")
              ? `${existingStyle} `
              : `${existingStyle}; `
            : "";
          el.setAttribute("style", `${prefix}${cssVars.join(";")};`);
        }
      },
    })
    .on("title", {
      element(el) {
        if (branding) {
          el.setInnerContent(pageTitle);
        }
      },
    })
    .on('link[rel*="icon"], link[rel="apple-touch-icon"]', {
      element(el) {
        el.remove();
      },
    })
    .on("head", {
      element(el) {
        el.append(headInjectHtml, { html: true });
      },
    });

  return rewriter.transform(baseResp);
}

/** 租户域拦截 GET/HEAD /favicon.ico 与 /favicon.svg：命中租户图标则 302，否则返回首字母 SVG */
export async function handleTenantFaviconRequest(params: {
  method: string;
  auth: { handler: (req: Request) => Promise<Response> };
  origin: string;
  strippedPrefix: string;
  clientId: string | null;
  allowHttpLocalhost: boolean;
}): Promise<Response> {
  const qs = params.clientId ? `?client_id=${encodeURIComponent(params.clientId)}` : "";
  let branding = await fetchInternalJson<BrandingResponseDto>(
    params.auth.handler,
    `${params.origin}${params.strippedPrefix}/platform/branding${qs}`,
  );
  if (params.clientId && !branding) {
    branding = await fetchInternalJson<BrandingResponseDto>(
      params.auth.handler,
      `${params.origin}${params.strippedPrefix}/platform/branding`,
    );
  }

  const favicon = resolveEdgeFavicon(branding, params.allowHttpLocalhost);
  if (favicon.kind === "url") {
    return new Response(null, {
      status: 302,
      headers: {
        Location: favicon.href,
        "Cache-Control": "public, max-age=300",
      },
    });
  }

  const svg =
    favicon.svg ??
    buildBrandMonogramSvg({
      initial: "A",
      bgColor: TENANT_FALLBACK_PRIMARY_LIGHT,
      fgColor: TENANT_FALLBACK_PRIMARY_FG_LIGHT,
    });
  return new Response(params.method === "HEAD" ? null : svg, {
    status: 200,
    headers: {
      "Content-Type": "image/svg+xml; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });
}

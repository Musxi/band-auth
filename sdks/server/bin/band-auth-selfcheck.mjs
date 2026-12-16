#!/usr/bin/env node
/**
 * 租户接入一键自检 CLI（随 `@band-auth/server` 交付：`npx band-auth-selfcheck`）。
 * 在写业务代码或正式上线前，确认平台侧 OIDC、白标、HTML 首包注入、Favicon 与 CORS 配置就绪。
 *
 * 用法示例：
 *   npx band-auth-selfcheck --issuer https://auth.example.com
 *   npx band-auth-selfcheck \
 *     --issuer https://auth.example.com \
 *     --client-id cs_live_app_xxx \
 *     --redirect-uri https://app.example.com/api/auth/callback \
 *     --origin https://app.example.com
 *
 * 仓库源码内亦可运行：
 *   node scripts/tenant-selfcheck.mjs --issuer https://auth.example.com
 *
 * 只做只读探测，不发送任何凭据，不修改远端状态。
 */
async function loadOidcClient() {
  try {
    return await import("@band-auth/oidc-client");
  } catch {
    // 源码仓内尚未执行 workspace install 时自动回退到同仓相对源码
    const fallbackUrl = new URL("../../oidc-client/src/index.js", import.meta.url);
    return await import(fallbackUrl.href);
  }
}

const { createCodeChallenge, randomToken } = await loadOidcClient();

const TIMEOUT_MS = 10_000;
const VALID_LOADING_PRESETS = new Set(["bar", "skeleton", "ring"]);
const PLATFORM_GREEN_HEX_RE = /#0f766e\b/i;
const PLATFORM_FAVICON_MARKER_RE = /auth\.api\.band\s+favicon/i;
const PLATFORM_BRAND_TITLE_RE = /\bband\s+auth\b/i;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith("--")) continue;
    const eqIndex = arg.indexOf("=");
    if (eqIndex > 2) {
      const key = arg.slice(2, eqIndex);
      out[key] = arg.slice(eqIndex + 1);
      continue;
    }
    const key = arg.slice(2);
    if (key === "json" || key === "help") {
      out[key] = true;
      continue;
    }
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      out[key] = true;
      continue;
    }
    out[key] = value;
    i += 1;
  }
  return out;
}

function printUsage(toStdout = false) {
  const log = toStdout ? console.log : console.error;
  log(
    [
      "用法:",
      "  npx band-auth-selfcheck --issuer https://auth.example.com [选项]",
      "  (源码仓内亦可运行: node scripts/tenant-selfcheck.mjs --issuer https://auth.example.com [选项])",
      "",
      "选项:",
      "  --issuer <url>        认证服务地址（自定义域或兜底路径，如 https://auth.example.com）",
      "  --client-id <id>      应用 client_id（启用单应用品牌、策略与授权跳转探测）",
      "  --redirect-uri <url>  已登记的 OIDC 回调地址（配合 --client-id 探测授权跳转）",
      "  --origin <origin>     业务前端 Origin（如 https://app.example.com，用于 CORS OPTIONS 预检探测；仅形态 B/C/D 弹窗/内嵌/Headless 需要，形态 A 托管页直跳无需配置）",
      "  --astro-bff <url>     Astro BFF 基地址（如 https://app.example.com/api/auth，探测 session/start/logout 契约与 HttpOnly Cookie）",
      "  --json                以 JSON 格式输出结构化验收报告（含 remediation 修复指引）",
      "  --help                显示此帮助信息",
    ].join("\n"),
  );
}

const args = parseArgs(process.argv.slice(2));
if (args.help || !args.issuer || args.issuer === true) {
  printUsage(Boolean(args.help));
  process.exit(args.help ? 0 : 2);
}

let parsedIssuer;
try {
  parsedIssuer = new URL(String(args.issuer));
} catch {
  console.error(`无效的 --issuer 地址: ${args.issuer}`);
  process.exit(2);
}

const issuer = String(args.issuer).replace(/\/+$/u, "");
const isLoopbackIssuer =
  parsedIssuer.protocol === "http:" &&
  (parsedIssuer.hostname === "127.0.0.1" ||
    parsedIssuer.hostname === "localhost" ||
    parsedIssuer.hostname === "[::1]");

if (parsedIssuer.protocol !== "https:" && !isLoopbackIssuer) {
  console.error(
    `拒绝非 Loopback 的明文或非 HTTPS --issuer 地址: ${args.issuer}（仅 localhost / 127.0.0.1 / [::1] 允许 http://，其余环境必须使用 https://）`,
  );
  process.exit(2);
}

const clientId =
  typeof args["client-id"] === "string" && args["client-id"].trim()
    ? args["client-id"].trim()
    : null;
const redirectUri =
  typeof args["redirect-uri"] === "string" && args["redirect-uri"].trim()
    ? args["redirect-uri"].trim()
    : null;

let normalizedOrigin = null;
if (typeof args.origin === "string" && args.origin.trim()) {
  try {
    normalizedOrigin = new URL(args.origin.trim()).origin;
  } catch {
    console.error(`无效的 --origin 地址: ${args.origin}`);
    process.exit(2);
  }
}

let astroBff = null;
let astroBffOrigin = null;
if (typeof args["astro-bff"] === "string" && args["astro-bff"].trim()) {
  try {
    const parsedBff = new URL(args["astro-bff"].trim());
    if (parsedBff.protocol !== "https:" && parsedBff.protocol !== "http:") {
      console.error(`无效的 --astro-bff 地址协议: ${args["astro-bff"]}`);
      process.exit(2);
    }
    const loopback = parsedBff.hostname === "127.0.0.1" || parsedBff.hostname === "localhost" || parsedBff.hostname === "[::1]";
    if (parsedBff.protocol === "http:" && !loopback) {
      console.error(`拒绝非 Loopback 的 http:// --astro-bff 地址: ${args["astro-bff"]}（生产必须使用 https://）`);
      process.exit(2);
    }
    astroBff = parsedBff.toString().replace(/\/+$/u, "");
    astroBffOrigin = parsedBff.origin;
  } catch {
    console.error(`无效的 --astro-bff 地址: ${args["astro-bff"]}`);
    process.exit(2);
  }
}

const results = [];
const warnings = [];
let failed = 0;

function record(name, ok, detail, remediation = "") {
  results.push({ name, ok, detail, remediation });
  if (!ok) failed += 1;
  if (!args.json) {
    console.log(`${ok ? "✓" : "✗"} ${name}${detail ? ` — ${detail}` : ""}`);
    if (!ok && remediation) {
      console.log(`  ↳ 修复指引: ${remediation}`);
    }
  }
}

function warn(name, detail) {
  warnings.push({ name, detail });
  if (!args.json) console.log(`! ${name}${detail ? ` — ${detail}` : ""}`);
}

function isAllowedEndpointUrl(value) {
  return (
    typeof value === "string" &&
    (value.startsWith("https://") || (isLoopbackIssuer && value.startsWith("http://")))
  );
}

function withClientIdQuery(baseUrl) {
  const url = new URL(baseUrl);
  if (clientId) {
    url.searchParams.set("client_id", clientId);
  }
  return url.toString();
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await response.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return { status: response.status, body, text, headers: response.headers };
}

async function getJsonWithFallback(urls) {
  let last = null;
  for (const url of urls) {
    const res = await getJson(url);
    last = { ...res, url };
    if (res.status !== 404) {
      return last;
    }
  }
  return last;
}

function decodeDataUriSvg(href) {
  const raw = String(href || "");
  if (!/^data:image\/svg\+xml/i.test(raw)) return null;
  const commaIdx = raw.indexOf(",");
  if (commaIdx < 0) return null;
  const meta = raw.slice(0, commaIdx).toLowerCase();
  const payload = raw.slice(commaIdx + 1);
  try {
    if (meta.includes(";base64")) {
      return Buffer.from(payload, "base64").toString("utf8");
    }
    return decodeURIComponent(payload);
  } catch {
    return payload;
  }
}

function extractHtmlTitle(html) {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match ? match[1].replace(/\s+/g, " ").trim() : "";
}

function extractIconLinks(html) {
  const links = [];
  const tagRe = /<link\b[^>]*>/gi;
  for (const match of html.matchAll(tagRe)) {
    const tag = match[0];
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const rel = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? "").toLowerCase();
    if (!rel || !rel.includes("icon")) continue;
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const href = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "";
    links.push({ rel, href });
  }
  return links;
}

function extractBootstrapScript(html) {
  const scriptRe =
    /<script\b(?=[^>]*\bid\s*=\s*["']__BAND_AUTH_BOOTSTRAP__["'])(?=[^>]*\btype\s*=\s*["']application\/json["'])[^>]*>([\s\S]*?)<\/script>/i;
  const match = scriptRe.exec(html);
  if (!match) return { found: false, parsed: null, error: "未找到 #__BAND_AUTH_BOOTSTRAP__ JSON 数据块" };
  const raw = match[1].trim();
  try {
    const parsed = JSON.parse(raw);
    return { found: true, parsed, error: null };
  } catch (err) {
    return { found: true, parsed: null, error: err instanceof Error ? err.message : "JSON 解析失败" };
  }
}

function isPlatformGreenLockFaviconHref(href) {
  const trimmed = String(href || "").trim();
  if (!trimmed) return true;
  if (/^\/?favicon\.(?:ico|svg|png)(?:\?.*)?$/i.test(trimmed)) return true;
  if (/^\/?favicon-(?:16|32)\.png(?:\?.*)?$/i.test(trimmed)) return true;
  const decodedSvg = decodeDataUriSvg(trimmed);
  if (decodedSvg && (PLATFORM_GREEN_HEX_RE.test(decodedSvg) || PLATFORM_FAVICON_MARKER_RE.test(decodedSvg))) {
    return true;
  }
  return false;
}

const DISCOVERY_REMEDIATION =
  "请检查 --issuer（服务端 OIDC_ISSUER）是否拼写正确；若使用自定义域名，请前往管理控制台「租户管理 -> 自定义域名」确认主机与 SSL 证书状态为 active";
const ISSUER_MISMATCH_REMEDIATION =
  "请核对服务端 OIDC_ISSUER（不含尾部斜杠）是否与认证入口一致；若使用用户池兜底路径请确保包含完整 /t/{tenant} 或 /t/{tenant}/{pool}";
const ENDPOINT_REMEDIATION =
  "请确认 --issuer 指向有效的 Band Auth 认证端点且协议为 HTTPS，并在管理控制台「租户管理 -> 自定义域名」检查域名与反代配置";
const AUTHZ_REMEDIATION =
  "请前往管理控制台「租户管理 -> 应用列表 -> 应用详情 -> 基础与密钥」核对 Client ID 与回调地址（redirectUris 需精确匹配且同应用共享同一主机名），或核对 --issuer 所属用户池与该应用是否一致";
const BRANDING_REMEDIATION =
  "请前往管理控制台「租户管理 -> 品牌白标」补全 brandName、关闭平台品牌暴露并确认加载预设（bar / skeleton / ring，提示 <= 40 字符）；若使用主域名请传入 --client-id";
const LOGIN_METHODS_REMEDIATION =
  "请前往管理控制台「应用详情 -> 三层策略」与「策略配置」确认至少开启 1 种登录方式，并核对 --issuer / --client-id 归属同一用户池";
const BOOTSTRAP_REMEDIATION =
  "请前往管理控制台「租户管理 -> 品牌白标」配置品牌名与 Favicon，确认「租户管理 -> 自定义域名」未将 /login 缓冲为静态页，并检查部署配置 run_worker_first 未将 /login 排除在 Worker 处理之外（需由边缘 Worker 注入 #__BAND_AUTH_BOOTSTRAP__）";
const FAVICON_REMEDIATION =
  "请前往管理控制台「租户管理 -> 品牌白标」上传租户 Favicon 或设置 brandName（未传图标时平台会自动生成租户首字母 SVG 替代默认图标）";

async function checkDiscoveryAndOidc() {
  let discovery;
  try {
    const { status, body } = await getJson(`${issuer}/.well-known/openid-configuration`);
    if (status !== 200 || !body) {
      record("OIDC Discovery 可访问", false, `HTTP ${status}`, DISCOVERY_REMEDIATION);
      return null;
    }
    discovery = body;
    record("OIDC Discovery 可访问", true, undefined, DISCOVERY_REMEDIATION);
  } catch (error) {
    record("OIDC Discovery 可访问", false, error.message, DISCOVERY_REMEDIATION);
    return null;
  }

  record(
    "discovery.issuer 与配置一致",
    String(discovery.issuer || "").replace(/\/+$/u, "") === issuer,
    `issuer=${discovery.issuer}`,
    ISSUER_MISMATCH_REMEDIATION,
  );

  const endpoints = [
    ["authorization_endpoint", "授权端点"],
    ["token_endpoint", "换票端点"],
    ["userinfo_endpoint", "用户信息端点"],
    ["jwks_uri", "JWKS 地址"],
    ["end_session_endpoint", "结束会话端点"],
  ];
  for (const [key, label] of endpoints) {
    record(
      `${label}已声明`,
      isAllowedEndpointUrl(discovery[key]),
      discovery[key],
      `${ENDPOINT_REMEDIATION}（缺失或非 HTTPS 字段: ${key}）`,
    );
  }

  const methods = discovery.code_challenge_methods_supported || [];
  record(
    "PKCE 支持 S256",
    methods.includes("S256"),
    methods.join(",") || "未声明",
    "请检查认证服务 OIDC Discovery 配置，确认 code_challenge_methods_supported 包含 S256（禁止降级或关闭 PKCE）",
  );

  const grants = discovery.grant_types_supported || [];
  record(
    "未开放 refresh_token",
    !grants.includes("refresh_token"),
    grants.join(","),
    "请核对认证服务安全护栏配置：Band Auth 禁止开放 refresh_token，长会话请使用 @band-auth/server 的 slidingSession",
  );

  const authMethods = discovery.token_endpoint_auth_methods_supported || [];
  record(
    "换票端点支持 confidential 认证",
    authMethods.includes("client_secret_basic") || authMethods.includes("client_secret_post"),
    authMethods.join(",") || "未声明",
    "请检查认证服务换票端点配置，确认支持 client_secret_basic 或 client_secret_post（服务端 BFF 换票必需）",
  );
  record(
    "未开放 public client",
    !authMethods.includes("none"),
    authMethods.join(","),
    "请检查认证服务与应用配置，禁用 token_endpoint_auth_methods_supported 中的 none，确保密钥仅在服务端 BFF 保管",
  );

  const jwksRemediation =
    "请检查 Discovery 返回的 jwks_uri 连通性与签名密钥轮换状态，确认返回包含 kid 的 Ed25519 / P-256 / RSA 公钥";
  if (discovery.jwks_uri) {
    try {
      const { status, body } = await getJson(discovery.jwks_uri);
      const keys = body?.keys || [];
      const signingKeys = keys.filter(
        (key) =>
          Boolean(key.kid) &&
          (key.use === undefined || key.use === "sig") &&
          ((key.kty === "OKP" && key.crv === "Ed25519") ||
            (key.kty === "EC" && key.crv === "P-256") ||
            key.kty === "RSA"),
      );
      record(
        "JWKS 可访问且含签名公钥（EdDSA/ES256/RS256）",
        status === 200 && signingKeys.length > 0,
        `keys=${keys.length}, signing=${signingKeys.length}`,
        jwksRemediation,
      );
    } catch (error) {
      record("JWKS 可访问且含签名公钥（EdDSA/ES256/RS256）", false, error.message, jwksRemediation);
    }
  } else {
    record("JWKS 可访问且含签名公钥（EdDSA/ES256/RS256）", false, "Discovery 未提供 jwks_uri", jwksRemediation);
  }

  if (clientId && redirectUri && discovery.authorization_endpoint) {
    const verifier = randomToken(32);
    const url = new URL(discovery.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("scope", "openid profile email");
    url.searchParams.set("state", randomToken(16));
    url.searchParams.set("nonce", randomToken(16));
    url.searchParams.set("code_challenge", await createCodeChallenge(verifier));
    url.searchParams.set("code_challenge_method", "S256");

    try {
      const response = await fetch(url, {
        headers: { accept: "text/html,application/xhtml+xml" },
        redirect: "manual",
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const location = response.headers.get("location") || "";
      if (response.status >= 300 && response.status < 400) {
        const ok = Boolean(location) && !location.includes("error=");
        record(
          "授权请求被接受（跳转登录页）",
          ok,
          `HTTP ${response.status}${location ? ` → ${location.slice(0, 80)}` : ""}`,
          AUTHZ_REMEDIATION,
        );
      } else if (response.status === 200) {
        let redirectUrl = "";
        let isRedirectJson = false;
        try {
          const body = await response.json();
          if (body && body.redirect === true && typeof body.url === "string" && body.url.trim()) {
            isRedirectJson = true;
            redirectUrl = body.url.trim();
          }
        } catch {
          // 非 JSON 响应按失败处理
        }
        const ok =
          isRedirectJson &&
          !redirectUrl.includes("error=") &&
          (isAllowedEndpointUrl(redirectUrl) || redirectUrl.startsWith("/"));
        record(
          "授权请求被接受（跳转登录页）",
          ok,
          isRedirectJson
            ? `HTTP 200 (redirect JSON) → ${redirectUrl.slice(0, 80)}`
            : "HTTP 200（未返回重定向地址）",
          AUTHZ_REMEDIATION,
        );
      } else {
        record("授权请求被接受（跳转登录页）", false, `HTTP ${response.status}`, AUTHZ_REMEDIATION);
      }
    } catch (error) {
      record("授权请求被接受（跳转登录页）", false, error.message, AUTHZ_REMEDIATION);
    }
  } else if (!args.json) {
    console.log("· 跳过授权跳转探测（未提供 --client-id 与 --redirect-uri）");
  }

  return discovery;
}

async function checkBranding() {
  try {
    const res = await getJsonWithFallback([
      withClientIdQuery(`${issuer}/api/platform/branding`),
      withClientIdQuery(`${issuer}/platform/branding`),
    ]);
    if (!res || res.status !== 200 || !res.body || typeof res.body !== "object") {
      record(
        "白标品牌去平台化与加载预设校验（/api/platform/branding）",
        false,
        `HTTP ${res?.status ?? "N/A"}`,
        BRANDING_REMEDIATION,
      );
      return null;
    }

    const body = res.body;
    const branding = body.branding && typeof body.branding === "object" ? body.branding : null;
    if (!branding) {
      record(
        "白标品牌去平台化与加载预设校验（/api/platform/branding）",
        false,
        "缺少 branding 对象",
        BRANDING_REMEDIATION,
      );
      return null;
    }

    const isTenantScoped = body.mode !== "platform" || Boolean(clientId);
    const effectiveBrandName =
      String(branding.brandName || body.client?.displayName || body.tenantSlug || "").trim();
    const loading = branding.loading && typeof branding.loading === "object" ? branding.loading : null;
    const presetValid = !loading?.preset || VALID_LOADING_PRESETS.has(loading.preset);
    const messageValid =
      loading?.message === undefined ||
      loading?.message === null ||
      (typeof loading.message === "string" && loading.message.length <= 40);

    const hideOk = isTenantScoped ? branding.hidePlatformBrand === true : typeof branding.hidePlatformBrand === "boolean";
    const ok = hideOk && Boolean(effectiveBrandName) && presetValid && messageValid;

    record(
      "白标品牌去平台化与加载预设校验（/api/platform/branding）",
      ok,
      [
        `mode=${body.mode ?? "unknown"}`,
        `hidePlatformBrand=${String(branding.hidePlatformBrand)}`,
        `brandName=${effectiveBrandName || "缺失"}`,
        `loading.preset=${loading?.preset ?? "bar(default)"}`,
        !presetValid ? "非法 preset" : null,
        !messageValid ? "loading.message 超过 40 字符" : null,
      ]
        .filter(Boolean)
        .join(", "),
      BRANDING_REMEDIATION,
    );

    return { body, branding, isTenantScoped, effectiveBrandName };
  } catch (error) {
    record(
      "白标品牌去平台化与加载预设校验（/api/platform/branding）",
      false,
      error.message,
      BRANDING_REMEDIATION,
    );
    return null;
  }
}

async function checkLoginMethods() {
  try {
    const res = await getJsonWithFallback([
      withClientIdQuery(`${issuer}/api/platform/login-methods`),
      withClientIdQuery(`${issuer}/platform/login-methods`),
    ]);
    if (!res || res.status !== 200 || !res.body || typeof res.body !== "object") {
      record(
        "登录方式策略与 OTP 时效校验（/api/platform/login-methods）",
        false,
        `HTTP ${res?.status ?? "N/A"}`,
        LOGIN_METHODS_REMEDIATION,
      );
      return null;
    }

    const body = res.body;
    const methods = Array.isArray(body.effectiveMethods) ? body.effectiveMethods : [];
    const hasMethods = methods.length > 0;
    const hasOtpExpires = typeof body.otpExpiresInSec === "number" && body.otpExpiresInSec > 0;
    const hasValidCooldown =
      body.otpResendCooldownSec === undefined ||
      (typeof body.otpResendCooldownSec === "number" && body.otpResendCooldownSec > 0);
    const hasMagicLink = methods.includes("magic_link");

    record(
      "登录方式策略与 OTP 时效校验（/api/platform/login-methods）",
      hasMethods && hasOtpExpires && hasValidCooldown,
      [
        `methods=[${methods.join(",") || "empty"}]`,
        `otpExpiresInSec=${body.otpExpiresInSec ?? "缺失"}`,
        body.otpResendCooldownSec !== undefined ? `otpResendCooldownSec=${body.otpResendCooldownSec}` : null,
        hasMagicLink ? "提示: 已启用 magic_link，规范要求收敛至底部次要入口" : null,
      ]
        .filter(Boolean)
        .join(", "),
      LOGIN_METHODS_REMEDIATION,
    );

    if (hasMagicLink) {
      warn(
        "magic_link 已启用",
        "标准组件会自动将其放置于底部次要入口而非主 Tab；若业务无需求建议在管理控制台「应用详情 -> 三层策略」关闭以减少干扰",
      );
    }

    return body;
  } catch (error) {
    record(
      "登录方式策略与 OTP 时效校验（/api/platform/login-methods）",
      false,
      error.message,
      LOGIN_METHODS_REMEDIATION,
    );
    return null;
  }
}

async function checkLoginHtmlBootstrap(brandingCtx) {
  const loginUrl = withClientIdQuery(`${issuer}/login`);
  try {
    const response = await fetch(loginUrl, {
      headers: { accept: "text/html,application/xhtml+xml" },
      redirect: "follow",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    const html = await response.text();
    if (response.status !== 200 || !contentType.includes("text/html")) {
      record(
        "登录页首包 HTML 品牌注入与 Bootstrap 校验（/login）",
        false,
        `HTTP ${response.status}, content-type=${contentType || "unknown"}`,
        BOOTSTRAP_REMEDIATION,
      );
      return;
    }

    const isTenantScoped = brandingCtx?.isTenantScoped ?? Boolean(clientId || parsedIssuer.pathname.startsWith("/t/"));
    const title = extractHtmlTitle(html);
    const titleOk =
      Boolean(title) && (!isTenantScoped || !PLATFORM_BRAND_TITLE_RE.test(title));

    const iconLinks = extractIconLinks(html);
    const hasIcon = iconLinks.length > 0;
    const hasPlatformGreenFavicon = iconLinks.some((link) => isPlatformGreenLockFaviconHref(link.href));
    const faviconOk = hasIcon && (!isTenantScoped || !hasPlatformGreenFavicon);

    const bootstrap = extractBootstrapScript(html);
    const bootstrapOk =
      bootstrap.found &&
      Boolean(bootstrap.parsed && typeof bootstrap.parsed === "object") &&
      Boolean(bootstrap.parsed.branding);

    const issues = [];
    if (!titleOk) issues.push(`title="${title || "缺失"}"`);
    if (!hasIcon) issues.push("缺少 <link rel='icon'>");
    else if (isTenantScoped && hasPlatformGreenFavicon) {
      issues.push(`icon 疑似回落平台默认(${iconLinks.map((l) => l.href.slice(0, 48)).join(",")})`);
    }
    if (!bootstrapOk) issues.push(bootstrap.error || "Bootstrap 缺少 branding 字段");

    record(
      "登录页首包 HTML 品牌注入与 Bootstrap 校验（/login）",
      titleOk && faviconOk && bootstrapOk,
      issues.length
        ? issues.join("; ")
        : `title="${title}", icons=${iconLinks.length}, bootstrap=ok`,
      BOOTSTRAP_REMEDIATION,
    );
  } catch (error) {
    record(
      "登录页首包 HTML 品牌注入与 Bootstrap 校验（/login）",
      false,
      error.message,
      BOOTSTRAP_REMEDIATION,
    );
  }
}

async function checkFaviconFallback(brandingCtx) {
  const isTenantScoped = brandingCtx?.isTenantScoped ?? Boolean(parsedIssuer.pathname.startsWith("/t/"));
  const faviconUrl = `${issuer}/favicon.ico`;

  try {
    const response = await fetch(faviconUrl, {
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location") || "";
      const pointsToPlatformDefault =
        !location || /^\/?favicon\.(?:ico|svg)(?:\?.*)?$/i.test(location);
      record(
        "租户域 /favicon.ico 防回落平台绿锁校验",
        !isTenantScoped || !pointsToPlatformDefault,
        `HTTP ${response.status} → ${location || "缺失 Location"}`,
        FAVICON_REMEDIATION,
      );
      return;
    }

    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (response.status !== 200) {
      record(
        "租户域 /favicon.ico 防回落平台绿锁校验",
        false,
        `HTTP ${response.status}, content-type=${contentType || "unknown"}`,
        FAVICON_REMEDIATION,
      );
      return;
    }

    if (contentType.includes("text/html")) {
      record(
        "租户域 /favicon.ico 防回落平台绿锁校验",
        false,
        "返回了 text/html 而非图标资源",
        FAVICON_REMEDIATION,
      );
      return;
    }

    if (contentType.includes("svg")) {
      const svgText = await response.text();
      const isPlatformSvg =
        PLATFORM_GREEN_HEX_RE.test(svgText) || PLATFORM_FAVICON_MARKER_RE.test(svgText);
      record(
        "租户域 /favicon.ico 防回落平台绿锁校验",
        !isTenantScoped || !isPlatformSvg,
        isPlatformSvg ? "检测到平台默认绿锁 SVG（#0F766E）" : `HTTP 200, image/svg+xml (${svgText.length}B)`,
        FAVICON_REMEDIATION,
      );
      return;
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    record(
      "租户域 /favicon.ico 防回落平台绿锁校验",
      bytes.byteLength > 0,
      `HTTP 200, content-type=${contentType || "binary"}, ${bytes.byteLength}B`,
      FAVICON_REMEDIATION,
    );
  } catch (error) {
    record(
      "租户域 /favicon.ico 防回落平台绿锁校验",
      false,
      error.message,
      FAVICON_REMEDIATION,
    );
  }
}

async function checkCorsPreflight() {
  const effectiveOrigin = normalizedOrigin ?? astroBffOrigin;
  if (!effectiveOrigin) {
    if (!args.json) {
      console.log(
        "· 跳过 CORS OPTIONS 预检探测（未提供 --origin / --astro-bff；仅形态 B/C/D 弹窗/内嵌/Headless 需加 --origin https://app.example.com，形态 A 托管页直跳无需 --origin 与 CORS 配置）",
      );
    }
    return;
  }

  const corsRemediation = `仅形态 B/C/D（弹窗/内嵌/Headless 与 Astro BFF）需要配置 allowedCorsOrigins：请前往管理控制台「应用详情 -> 基础与密钥 -> 允许跨域 Origin」加入精确 Origin：${effectiveOrigin}（不含尾部斜杠与路径）；若为形态 A（托管页直跳），无需 --origin 与 CORS 配置`;

  if (effectiveOrigin === parsedIssuer.origin) {
    record(
      `CORS OPTIONS 预检放行校验（Origin: ${effectiveOrigin}）`,
      true,
      "与 issuer 同源，浏览器请求无需跨源 CORS 放行",
      corsRemediation,
    );
    record(
      `CORS OPTIONS 跨源写预检放行校验（POST /sign-in/email, Origin: ${effectiveOrigin}）`,
      true,
      "与 issuer 同源，浏览器写请求无需跨源 CORS 放行",
      corsRemediation,
    );
    return;
  }

  const brandingUrl = withClientIdQuery(`${issuer}/platform/branding`);
  try {
    const response = await fetch(brandingUrl, {
      method: "OPTIONS",
      headers: {
        origin: effectiveOrigin,
        "access-control-request-method": "GET",
        "access-control-request-headers": "Content-Type, X-Idp-Client-Id",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    const acao = response.headers.get("access-control-allow-origin");
    const acac = response.headers.get("access-control-allow-credentials");
    const statusOk = response.status === 200 || response.status === 204;
    const originMatched = acao === effectiveOrigin && acao !== "*";
    const credsOk = String(acac || "").toLowerCase() === "true";

    record(
      `CORS OPTIONS 预检放行校验（Origin: ${effectiveOrigin}）`,
      statusOk && originMatched && credsOk,
      statusOk && originMatched && credsOk
        ? `HTTP ${response.status}, ACAO=${acao}, ACAC=${acac}`
        : `HTTP ${response.status}, ACAO=${acao ?? "缺失"}, ACAC=${acac ?? "缺失"}`,
      corsRemediation,
    );
  } catch (error) {
    record(
      `CORS OPTIONS 预检放行校验（Origin: ${effectiveOrigin}）`,
      false,
      error.message,
      corsRemediation,
    );
  }

  // 对跨源写端点 /sign-in/email 发送 POST 预检，防止网关仅对只读 GET 放行 CORS 导致假阳性
  const signInUrl = withClientIdQuery(`${issuer}/sign-in/email`);
  try {
    const response = await fetch(signInUrl, {
      method: "OPTIONS",
      headers: {
        origin: effectiveOrigin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "Content-Type, X-Idp-Client-Id",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    const acao = response.headers.get("access-control-allow-origin");
    const acac = response.headers.get("access-control-allow-credentials");
    const acam = response.headers.get("access-control-allow-methods");
    const statusOk = response.status === 200 || response.status === 204;
    const originMatched = acao === effectiveOrigin && acao !== "*";
    const credsOk = String(acac || "").toLowerCase() === "true";
    const methodAllowed =
      !acam ||
      acam
        .toUpperCase()
        .split(",")
        .map((m) => m.trim())
        .includes("POST");

    record(
      `CORS OPTIONS 跨源写预检放行校验（POST /sign-in/email, Origin: ${effectiveOrigin}）`,
      statusOk && originMatched && credsOk && methodAllowed,
      statusOk && originMatched && credsOk && methodAllowed
        ? `HTTP ${response.status}, ACAO=${acao}, ACAC=${acac}, ACAM=${acam ?? "default"}`
        : `HTTP ${response.status}, ACAO=${acao ?? "缺失"}, ACAC=${acac ?? "缺失"}, ACAM=${acam ?? "缺失"}`,
      corsRemediation,
    );
  } catch (error) {
    record(
      `CORS OPTIONS 跨源写预检放行校验（POST /sign-in/email, Origin: ${effectiveOrigin}）`,
      false,
      error.message,
      corsRemediation,
    );
  }
}

async function checkAstroBff(brandingCtx, loginMethodsCtx) {
  if (!astroBff) {
    warn("Astro BFF 契约探测", "未提供 --astro-bff，跳过（Astro 站点建议传入 https://<app-origin>/api/auth）");
    return;
  }
  const bffRemediation =
    "请确认 Astro 路由 src/pages/api/auth/[...bandauth].ts 使用 @band-auth/astro 的 createAstroAuthRoutes(config)；BFF 需与业务站点同源，Cookie 设置 HttpOnly + SameSite=Lax，logout 仅允许 POST";
  const bffOrigin = astroBffOrigin;
  const bffPath = new URL(astroBff).pathname.replace(/\/+$/u, "");
  const expectedAppOrigin =
    normalizedOrigin ?? (redirectUri ? (() => { try { return new URL(redirectUri).origin; } catch { return null; } })() : null);
  record(
    "Astro BFF 与业务站点同源对齐校验",
    !expectedAppOrigin || expectedAppOrigin === bffOrigin,
    expectedAppOrigin
      ? `bffOrigin=${bffOrigin}, appOrigin=${expectedAppOrigin}`
      : `bffOrigin=${bffOrigin}（未提供 --origin / --redirect-uri）`,
    `请确保 --astro-bff 与业务站点同源（如 https://app.example.com/api/auth），并与 --origin / --redirect-uri 使用同一个精确 Origin；跨根域部署请改用同域反代或托管跳转，避免第三方 Cookie 与 CORS 失效`,
  );
  if (redirectUri) {
    let callbackOk = false;
    let callbackDetail = `redirectUri=${redirectUri}`;
    try {
      const parsedRedirect = new URL(redirectUri);
      const expectedCallbackPath = `${bffPath}/callback`.replace(/\/+/g, "/");
      callbackOk = parsedRedirect.origin === bffOrigin && parsedRedirect.pathname === expectedCallbackPath;
      callbackDetail = `expected=${bffOrigin}${expectedCallbackPath}, actual=${parsedRedirect.origin}${parsedRedirect.pathname}`;
    } catch {
      callbackOk = false;
    }
    record(
      "Astro BFF 回调地址与 OIDC redirect_uri 对齐校验",
      callbackOk,
      callbackDetail,
      `请将登记的回调地址与 --redirect-uri 改为 ${bffOrigin}${bffPath}/callback（同源 /api/auth/callback），并在管理控制台「应用详情 -> 基础与密钥」同步保存`,
    );
  }
  const astroBranding = brandingCtx?.branding;
  const whiteLabelOk = Boolean(
    astroBranding &&
      astroBranding.hidePlatformBrand === true &&
      String(brandingCtx?.effectiveBrandName || "").trim(),
  );
  record(
    "Astro 站点白标去平台品牌校验",
    whiteLabelOk,
    astroBranding
      ? `hidePlatformBrand=${String(astroBranding.hidePlatformBrand)}, brandName=${brandingCtx?.effectiveBrandName || "缺失"}`
      : "未获取到品牌配置",
    "请前往管理控制台「租户管理 -> 品牌白标」填写品牌名并开启隐藏平台品牌（hidePlatformBrand=true），然后刷新 /api/platform/branding 缓存",
  );
  const signupEnabled = brandingCtx?.body?.signupEnabled;
  record(
    "Astro 站点 signupEnabled 策略字段校验",
    typeof signupEnabled === "boolean",
    `signupEnabled=${String(signupEnabled)}`,
    "请确认认证服务已升级到返回 signupEnabled 的版本；并在管理控制台「租户管理 -> 用户池/站点」按需开启或关闭自助注册开关",
  );
  const mailMethods = Array.isArray(loginMethodsCtx?.effectiveMethods)
    ? loginMethodsCtx.effectiveMethods.filter((m) => m === "email_otp" || m === "magic_link")
    : [];
  const mailCapabilities = loginMethodsCtx?.capabilities || {};
  if (mailMethods.length > 0) {
    record(
      "Astro 邮件通道能力校验（只读）",
      true,
      `已启用邮件类登录方式: ${mailMethods.join(",")}（服务端仅在 mailer 就绪时下发）`,
      "如更换发信服务商，请在管理控制台发送测试邮件并完成一次收件闭环",
    );
  } else if (mailCapabilities.emailOtp === false && mailCapabilities.magicLink === false) {
    record(
      "Astro 邮件通道能力校验（只读）",
      true,
      "邮件类登录方式已在能力策略中关闭，无需发信通道",
      "",
    );
  } else {
    warn(
      "Astro 邮件通道能力校验（只读）",
      "未启用 email_otp / magic_link，只读探测不会触发发信；请在管理控制台确认邮件服务商已配置，并用真实邮箱完成一次找回密码或验证邮件收件闭环",
    );
  }
  try {
    const sessionRes = await fetch(`${astroBff}/session`, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "manual",
    });
    const sessionCt = sessionRes.headers.get("content-type") || "";
    const sessionCache = sessionRes.headers.get("cache-control") || "";
    let sessionShapeOk = false;
    try {
      const body = await sessionRes.json();
      sessionShapeOk =
        body !== null &&
        typeof body === "object" &&
        typeof body.authenticated === "boolean" &&
        "session" in body &&
        "user" in body;
    } catch {
      sessionShapeOk = false;
    }
    record(
      "Astro BFF GET /session 返回 JSON 会话契约且禁止缓存",
      sessionRes.status === 200 &&
        sessionCt.includes("application/json") &&
        /no-store/i.test(sessionCache) &&
        sessionShapeOk,
      `status=${sessionRes.status} content-type=${sessionCt || "missing"} cache-control=${sessionCache || "missing"}`,
      bffRemediation,
    );
  } catch (e) {
    record(
      "Astro BFF GET /session 返回 JSON 会话契约且禁止缓存",
      false,
      e instanceof Error ? e.message : String(e),
      bffRemediation,
    );
  }
  try {
    const startRes = await fetch(`${astroBff}/start?format=json&return_to=%2F`, {
      method: "GET",
      headers: { accept: "application/json" },
      redirect: "manual",
    });
    const ct = startRes.headers.get("content-type") || "";
    const cookie = startRes.headers.get("set-cookie") || "";
    let shapeOk = false;
    let authorizeOriginOk = false;
    try {
      const body = await startRes.json();
      shapeOk = body?.ok === true && typeof body.authorizeUrl === "string" && typeof body.state === "string";
      if (shapeOk) {
        const authUrl = new URL(body.authorizeUrl);
        const expected = new URL(issuer);
        authorizeOriginOk = authUrl.origin === expected.origin && authUrl.pathname.startsWith(expected.pathname.replace(/\/+$/u, ""));
      }
    } catch {
      shapeOk = false;
    }
    const cookieOk = /httponly/i.test(cookie) && /samesite=lax/i.test(cookie);
    record(
      "Astro BFF GET /start?format=json 返回授权地址与 HttpOnly 同源待验证 Cookie",
      startRes.status === 200 && ct.includes("application/json") && shapeOk && authorizeOriginOk && cookieOk,
      `status=${startRes.status} authorizeOrigin=${authorizeOriginOk ? "ok" : "mismatch"} cookieFlags=${cookieOk ? "ok" : "missing"}`,
      bffRemediation,
    );
  } catch (e) {
    record(
      "Astro BFF GET /start?format=json 返回授权地址与 HttpOnly 同源待验证 Cookie",
      false,
      e instanceof Error ? e.message : String(e),
      bffRemediation,
    );
  }
  try {
    const logoutRes = await fetch(`${astroBff}/logout`, { method: "GET", redirect: "manual" });
    record(
      "Astro BFF GET /logout 拒绝（必须 POST 防 CSRF）",
      logoutRes.status === 405,
      `status=${logoutRes.status}`,
      bffRemediation,
    );
  } catch (e) {
    record(
      "Astro BFF GET /logout 拒绝（必须 POST 防 CSRF）",
      false,
      e instanceof Error ? e.message : String(e),
      bffRemediation,
    );
  }
}

async function main() {
  await checkDiscoveryAndOidc();
  const brandingCtx = await checkBranding();
  const loginMethodsCtx = await checkLoginMethods();
  await checkLoginHtmlBootstrap(brandingCtx);
  await checkFaviconFallback(brandingCtx);
  await checkCorsPreflight();
  await checkAstroBff(brandingCtx, loginMethodsCtx);

  if (args.json) {
    console.log(
      JSON.stringify(
        {
          issuer,
          clientId,
          origin: normalizedOrigin,
          ...(astroBff ? { astroBff } : {}),
          passed: results.length - failed,
          failed,
          warnings,
          results,
        },
        null,
        2,
      ),
    );
  } else {
    console.log(`\n${results.length - failed}/${results.length} 项通过${warnings.length ? `，${warnings.length} 条提醒` : ""}`);
  }
  process.exit(failed === 0 ? 0 : 1);
}

await main();

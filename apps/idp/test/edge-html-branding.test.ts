/**
 * TC-AUTO-02: 边缘 HTML 首包品牌注入、JSON Bootstrap 安全转义、租户域裸 Favicon 拦截与写操作清缓存（workerd + D1）。
 */
import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode } from "@idp/auth";
import {
  TENANT_FALLBACK_PRIMARY_LIGHT,
  type BrandingResponseDto,
  type PublicLoginMethodsResponse,
} from "@idp/contracts";
import type { Env } from "../src/index";
import {
  extractClientIdFromRequestUrl,
  rewritePortalHtmlString,
} from "../src/html-branding-injector";
import {
  CookieJar,
  IDP_ORIGIN,
  registerVerifyAndSignIn,
  workerFetch,
  type RegisteredUser,
} from "./helpers";

const MOCK_PORTAL_HTML = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>统一认证中心</title>
  </head>
  <body>
    <div id="root"></div>
  </body>
</html>`;

const PLATFORM_STATIC_FAVICON_MARKER = "PLATFORM_STATIC_GREEN_LOCK_SVG";

function createMockAssetsFetcher(): Fetcher {
  return {
    async fetch(input: RequestInfo | URL): Promise<Response> {
      const reqUrl =
        typeof input === "string"
          ? new URL(input)
          : input instanceof URL
            ? input
            : new URL(input.url);
      if (reqUrl.pathname === "/favicon.ico" || reqUrl.pathname === "/favicon.svg") {
        return new Response(PLATFORM_STATIC_FAVICON_MARKER, {
          status: 200,
          headers: { "Content-Type": "image/svg+xml" },
        });
      }
      return new Response(MOCK_PORTAL_HTML, {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          ETag: '"static-portal-etag"',
        },
      });
    },
  } as unknown as Fetcher;
}

let seq = 0;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now()}`;
}

interface AdminActor extends RegisteredUser {
  totpSecret: string;
}

async function createSuperAdmin(targetEnv: Env): Promise<AdminActor> {
  const slug = nextId("edge-admin");
  const user = await registerVerifyAndSignIn(targetEnv, {
    email: `${slug}@example.com`,
    password: "StrongPassword#2026!",
    name: `Edge Admin ${slug}`,
  });

  await targetEnv.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
    .bind(user.userId)
    .run();

  const enableRes = await workerFetch(
    targetEnv,
    "/two-factor/enable",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: user.password }),
    },
    user.jar,
  );
  expect(enableRes.status).toBe(200);
  const { totpURI } = (await enableRes.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret") ?? "";

  const code = await generateTotpCode(secret);
  const verifyRes = await workerFetch(
    targetEnv,
    "/two-factor/verify-totp",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    },
    user.jar,
  );
  expect(verifyRes.status).toBe(200);
  return { ...user, totpSecret: secret };
}

function extractBootstrapJsonFromHtml(html: string): {
  raw: string;
  parsed: { branding: BrandingResponseDto | null; loginMethods: PublicLoginMethodsResponse | null };
} {
  const match = html.match(
    /<script\s+id="__BAND_AUTH_BOOTSTRAP__"\s+type="application\/json">([\s\S]*?)<\/script>/,
  );
  expect(match, "HTML 应包含 #__BAND_AUTH_BOOTSTRAP__ 纯 JSON 脚本块").not.toBeNull();
  const raw = match![1]!;
  return {
    raw,
    parsed: JSON.parse(raw) as {
      branding: BrandingResponseDto | null;
      loginMethods: PublicLoginMethodsResponse | null;
    },
  };
}

describe("TC-AUTO-02: 边缘 HTML 首包品牌注入、JSON Bootstrap、租户裸 Favicon 拦截与清缓存", () => {
  it("双路径 client_id 提取辅助：覆盖顶层 ?client_id 与编码/非编码 ?oauth_query", () => {
    expect(
      extractClientIdFromRequestUrl(new URL("https://auth.example.com/login?client_id=cid_direct")),
    ).toBe("cid_direct");
    expect(
      extractClientIdFromRequestUrl(
        new URL(
          "https://auth.example.com/login?oauth_query=%3Fclient_id%3Dcid_nested%26response_type%3Dcode",
        ),
      ),
    ).toBe("cid_nested");
    expect(
      extractClientIdFromRequestUrl(
        new URL(
          "https://auth.example.com/login?oauth_query=response_type%3Dcode%26client_id%3Dcid_no_q",
        ),
      ),
    ).toBe("cid_no_q");
  });

  it("无 HTMLRewriter 的纯 JS 降级路径等价注入 html/title/favicon/bootstrap 并清除旧图标", () => {
    const raw = `<!doctype html><html lang="zh-CN" data-brand="auth"><head><link rel="icon" href="/favicon.ico" /><link rel="apple-touch-icon" href="/apple.png" /><title>统一认证中心</title></head><body><div id="root"></div></body></html>`;
    const rewritten = rewritePortalHtmlString(raw, {
      setPlatformBrand: false,
      isForcedDark: true,
      cssVars: ["--primary:#1E293B", "--primary-foreground:#FFFFFF"],
      pageTitle: "登录 · Alpha & <Co>",
      headInjectHtml: `<link id="idp-edge-favicon" rel="icon" href="data:image/svg+xml;charset=utf-8,x" /><script id="__BAND_AUTH_BOOTSTRAP__" type="application/json">{}</script>`,
    });
    expect(rewritten).not.toContain('data-brand="auth"');
    expect(rewritten).not.toContain("/favicon.ico");
    expect(rewritten).not.toContain("/apple.png");
    expect(rewritten).toContain('class="dark"');
    expect(rewritten).toContain("--primary:#1E293B");
    expect(rewritten).toContain("<title>登录 · Alpha &amp; &lt;Co&gt;</title>");
    expect(rewritten).toContain('id="idp-edge-favicon"');
    expect(rewritten).toContain('id="__BAND_AUTH_BOOTSTRAP__"');
  });

  it("GET /login?client_id 与 ?oauth_query 均注入租户 title/Favicon/CSS 变量/安全转义 Bootstrap JSON，且支持零配置炭蓝兜底", async () => {
    const testEnv: Env = {
      ...(baseEnv as unknown as Env),
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
      ASSETS: createMockAssetsFetcher(),
    };
    const superAdmin = await createSuperAdmin(testEnv);

    // 1. 创建租户、自定义域名与两个站点（一个带完整品牌+含危险字符品牌名，一个零配置）
    const tenantSlug = nextId("edge-corp");
    const tenantRes = await workerFetch(
      testEnv,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Edge Corp", slug: tenantSlug }),
      },
      superAdmin.jar,
    );
    expect(tenantRes.status).toBe(201);
    const { tenant, defaultPool } = (await tenantRes.json()) as {
      tenant: { id: string; slug: string };
      defaultPool: { id: string };
    };

    const customHost = `auth-${nextId("edge")}.edgecorp.example`;
    const createDomRes = await workerFetch(
      testEnv,
      `/platform/tenants/${tenant.id}/domains`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: customHost,
          poolId: defaultPool.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(createDomRes.status).toBe(201);
    const { domain } = (await createDomRes.json()) as { domain: { id: string } };

    const activateRes = await workerFetch(
      testEnv,
      `/platform/domains/${domain.id}/refresh`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ simulateActive: true }),
      },
      superAdmin.jar,
    );
    expect(activateRes.status).toBe(200);

    // 站点 A：自定义品牌（含 </script> & 字符测试 JSON 闭合防注入）
    const siteARes = await workerFetch(
      testEnv,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          poolId: defaultPool.id,
          displayName: "Alpha App",
          redirectUris: ["https://alpha.edgecorp.example/cb"],
        }),
      },
      superAdmin.jar,
    );
    expect(siteARes.status).toBe(201);
    const { site: siteA } = (await siteARes.json()) as {
      site: { id: string; clientId: string };
    };

    const putBrandARes = await workerFetch(
      testEnv,
      `/platform/sites/${siteA.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            brandName: "Alpha & </script> Studio",
            faviconUrl: "https://cdn.edgecorp.example/alpha-icon.png",
            primaryColor: "#C2410C",
            borderRadius: "4px",
            darkMode: "dark",
            loading: { preset: "ring", message: "正在确认 Alpha 会话" },
          },
        }),
      },
      superAdmin.jar,
    );
    expect(putBrandARes.status).toBe(200);

    // 站点 B：零配置租户保底基线（未配 primaryColor / logoUrl / faviconUrl）
    const siteBRes = await workerFetch(
      testEnv,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          poolId: defaultPool.id,
          displayName: "ZeroCloud",
          redirectUris: ["https://zero.edgecorp.example/cb"],
        }),
      },
      superAdmin.jar,
    );
    expect(siteBRes.status).toBe(201);
    const { site: siteB } = (await siteBRes.json()) as {
      site: { id: string; clientId: string };
    };

    // 2. 通过顶层 ?client_id 访问自定义域名 /login
    const directRes = await workerFetch(
      testEnv,
      `https://${customHost}/login?client_id=${encodeURIComponent(siteA.clientId)}`,
    );
    expect(directRes.status).toBe(200);
    expect(directRes.headers.get("cache-control")).toBe("private, no-cache");
    const directHtml = await directRes.text();
    expect(directHtml).toContain("<title>登录 · Alpha &amp; &lt;/script&gt; Studio</title>");
    expect(directHtml).toContain('id="idp-edge-favicon"');
    expect(directHtml).toContain('href="https://cdn.edgecorp.example/alpha-icon.png"');
    expect(directHtml).toContain("--primary:#C2410C");
    expect(directHtml).toContain("--radius:4px");
    expect(directHtml).toMatch(/<html[^>]*class="[^"]*\bdark\b/);
    expect(directHtml).not.toContain('data-brand="auth"');

    const { raw: directRawJson, parsed: directBootstrap } =
      extractBootstrapJsonFromHtml(directHtml);
    // 防 </script> 闭合攻击：\u003c 与 \u0026 安全转义
    expect(directRawJson).toContain("\\u003c/script\\u003e");
    expect(directRawJson).toContain("\\u0026");
    expect(directBootstrap.branding?.branding.brandName).toBe("Alpha & </script> Studio");
    expect(directBootstrap.branding?.branding.loading?.preset).toBe("ring");
    expect(directBootstrap.loginMethods?.otpExpiresInSec).toBe(300);
    expect(directBootstrap.loginMethods?.otpResendCooldownSec).toBe(60);

    // 3. 通过嵌套 ?oauth_query=%3Fclient_id%3D... 访问 /login，结果完全一致
    const encodedOAuthQuery = encodeURIComponent(
      `?client_id=${siteA.clientId}&response_type=code&scope=openid`,
    );
    const nestedRes = await workerFetch(
      testEnv,
      `https://${customHost}/login?oauth_query=${encodedOAuthQuery}`,
    );
    expect(nestedRes.status).toBe(200);
    const nestedHtml = await nestedRes.text();
    expect(nestedHtml).toContain('href="https://cdn.edgecorp.example/alpha-icon.png"');
    expect(nestedHtml).toContain("--primary:#C2410C");
    const { parsed: nestedBootstrap } = extractBootstrapJsonFromHtml(nestedHtml);
    expect(nestedBootstrap.branding?.client?.clientId).toBe(siteA.clientId);
    expect(nestedBootstrap.branding?.branding.primaryColor).toBe("#C2410C");

    // 4. 零配置站点 B：首包自动生成炭蓝 #1E293B + 首字母 Z SVG Data URI，且不泄露平台绿锁
    const zeroRes = await workerFetch(
      testEnv,
      `https://${customHost}/login?client_id=${encodeURIComponent(siteB.clientId)}`,
    );
    expect(zeroRes.status).toBe(200);
    const zeroHtml = await zeroRes.text();
    expect(zeroHtml).toContain("<title>登录 · ZeroCloud</title>");
    expect(zeroHtml).toContain(`--primary:${TENANT_FALLBACK_PRIMARY_LIGHT}`);
    expect(zeroHtml).toContain('href="data:image/svg+xml;charset=utf-8,');
    expect(zeroHtml).not.toContain("/favicon.svg");
    expect(zeroHtml).not.toContain("/favicon.ico");

    // 5. 租户域裸 GET /favicon.ico 与 /favicon.svg 拦截：绝不返回静态绿锁
    const favZeroRes = await workerFetch(testEnv, `https://${customHost}/favicon.ico`);
    expect(favZeroRes.status).toBe(200);
    expect(favZeroRes.headers.get("content-type")).toContain("image/svg+xml");
    const favZeroBody = await favZeroRes.text();
    expect(favZeroBody).toContain("<svg");
    expect(favZeroBody).toContain(TENANT_FALLBACK_PRIMARY_LIGHT);
    expect(favZeroBody).not.toContain(PLATFORM_STATIC_FAVICON_MARKER);

    // 兜底路径 /t/:slug/favicon.svg 同样拦截返回租户首字母 SVG
    const favFallbackRes = await workerFetch(testEnv, `/t/${tenantSlug}/favicon.svg`);
    expect(favFallbackRes.status).toBe(200);
    expect(favFallbackRes.headers.get("content-type")).toContain("image/svg+xml");
    expect(await favFallbackRes.text()).not.toContain(PLATFORM_STATIC_FAVICON_MARKER);

    // 租户池配置了 faviconUrl 后，租户域 GET /favicon.ico 应 302 重定向到该租户图标
    const setPoolFaviconRes = await workerFetch(
      testEnv,
      `/platform/pools/${defaultPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            brandName: "Edge Corp Brand",
            faviconUrl: "https://cdn.edgecorp.example/pool-fav.ico",
          },
        }),
      },
      superAdmin.jar,
    );
    expect(setPoolFaviconRes.status).toBe(200);

    const favRedirectRes = await workerFetch(testEnv, `https://${customHost}/favicon.ico`);
    expect(favRedirectRes.status).toBe(302);
    expect(favRedirectRes.headers.get("location")).toBe("https://cdn.edgecorp.example/pool-fav.ico");

    // 6. PUT /platform/sites/:id/branding 更新品牌后，边缘 HTML 与公开 API 立即返回新品牌（旧缓存失效）
    const putBrandUpdatedRes = await workerFetch(
      testEnv,
      `/platform/sites/${siteA.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            brandName: "Alpha NextGen",
            faviconUrl: "https://cdn.edgecorp.example/nextgen.svg",
            primaryColor: "#2563EB",
          },
        }),
      },
      superAdmin.jar,
    );
    expect(putBrandUpdatedRes.status).toBe(200);

    const afterUpdateHtmlRes = await workerFetch(
      testEnv,
      `https://${customHost}/login?client_id=${encodeURIComponent(siteA.clientId)}`,
    );
    expect(afterUpdateHtmlRes.status).toBe(200);
    const afterUpdateHtml = await afterUpdateHtmlRes.text();
    expect(afterUpdateHtml).toContain("<title>登录 · Alpha NextGen</title>");
    expect(afterUpdateHtml).toContain('href="https://cdn.edgecorp.example/nextgen.svg"');
    expect(afterUpdateHtml).toContain("--primary:#2563EB");

    // 确认 prod 模式下 caches.default 边缘缓存写入后，PUT /platform/sites/:id/branding 立即令旧缓存失效
    const prodEnv: Env = {
      ...testEnv,
      ENVIRONMENT: "prod",
    };
    const beforeProdRes = await workerFetch(
      prodEnv,
      `https://${customHost}/api/platform/branding?client_id=${encodeURIComponent(siteA.clientId)}`,
    );
    expect(beforeProdRes.status).toBe(200);
    expect(((await beforeProdRes.json()) as BrandingResponseDto).branding.brandName).toBe(
      "Alpha NextGen",
    );

    const prodUpdateRes = await workerFetch(
      prodEnv,
      `/platform/sites/${siteA.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            brandName: "Alpha Instant Fresh",
            primaryColor: "#047857",
          },
        }),
      },
      superAdmin.jar,
    );
    expect(prodUpdateRes.status).toBe(200);

    const afterProdRes = await workerFetch(
      prodEnv,
      `https://${customHost}/api/platform/branding?client_id=${encodeURIComponent(siteA.clientId)}`,
    );
    expect(afterProdRes.status).toBe(200);
    const afterProdBody = (await afterProdRes.json()) as BrandingResponseDto;
    expect(afterProdBody.branding.brandName).toBe("Alpha Instant Fresh");
    expect(afterProdBody.branding.primaryColor).toBe("#047857");

    // 7. 裸平台入口 GET /login 仍保持平台品牌标记与平台 /favicon.svg（但原始 index.html 已无写死绿锁）
    const platformLoginRes = await workerFetch(testEnv, `${IDP_ORIGIN}/login`, {}, new CookieJar());
    expect(platformLoginRes.status).toBe(200);
    const platformHtml = await platformLoginRes.text();
    expect(platformHtml).toContain('data-brand="auth"');
    expect(platformHtml).toContain('href="/favicon.svg"');
  });
});

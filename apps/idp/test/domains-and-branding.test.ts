import { env } from "cloudflare:test";
import { describe, expect, it, vi } from "vitest";
import { generateTotpCode, resolveMailer, runScheduledMaintenance } from "@idp/auth";
import {
  DEFAULT_TENANT_LOADING_CONFIG,
  LOADING_GUARDRAILS,
  TENANT_FALLBACK_PRIMARY_LIGHT,
  buildBrandMonogramSvg,
  extractBrandInitial,
  normalizeTenantLoadingConfig,
  resolveEffectiveBrandIdentity,
  toSvgDataUri,
  type BrandingResponseDto,
  type TenantDomainDto,
} from "@idp/contracts";
import type { Env } from "../src/index";
import { clearTenantResolverCache } from "../src/tenant-resolver";
import {
  CookieJar,
  IDP_ORIGIN,
  createTestMailSink,
  registerVerifyAndSignIn,
  workerFetch,
  type RegisteredUser,
} from "./helpers";

let seq = 0;

interface AdminActor extends RegisteredUser {
  totpSecret: string;
}

function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now()}`;
}

function nextIp(): string {
  seq += 1;
  return `198.51.100.${(seq % 200) + 20}`;
}

async function createSuperAdmin(baseEnv: Env): Promise<AdminActor> {
  const slug = nextId("admin");
  const user = await registerVerifyAndSignIn(baseEnv, {
    email: `${slug}@example.com`,
    password: "StrongPassword#2026!",
    name: `Super Admin ${slug}`,
  });

  await baseEnv.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
    .bind(user.userId)
    .run();

  const enableRes = await workerFetch(
    baseEnv,
    "/two-factor/enable",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: user.password }),
    },
    user.jar,
  );
  expect(enableRes.status, `enable 2fa failed: ${enableRes.status}`).toBe(200);
  const { totpURI } = (await enableRes.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret") ?? "";
  expect(secret.length).toBeGreaterThan(8);

  const code = await generateTotpCode(secret);
  const verifyRes = await workerFetch(
    baseEnv,
    "/two-factor/verify-totp",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    },
    user.jar,
  );
  expect(verifyRes.status, `verify totp failed: ${verifyRes.status}`).toBe(200);

  return { ...user, totpSecret: secret };
}

async function createTenant(
  baseEnv: Env,
  admin: AdminActor,
  name: string,
  slug: string,
): Promise<{ tenant: { id: string; slug: string; name: string }; defaultPool: { id: string; slug: string } }> {
  const res = await workerFetch(
    baseEnv,
    "/platform/tenants",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, slug }),
    },
    admin.jar,
  );
  expect(res.status, `create tenant failed: ${res.status}`).toBe(201);
  return (await res.json()) as {
    tenant: { id: string; slug: string; name: string };
    defaultPool: { id: string; slug: string };
  };
}

async function createPool(
  baseEnv: Env,
  admin: AdminActor,
  tenantId: string,
  body: { slug: string; name: string; signupEnabled?: boolean },
): Promise<{ id: string; slug: string; name: string }> {
  const res = await workerFetch(
    baseEnv,
    `/platform/tenants/${tenantId}/pools`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    admin.jar,
  );
  expect(res.status, `create pool failed: ${res.status}`).toBe(201);
  const data = (await res.json()) as { pool: { id: string; slug: string; name: string } };
  return data.pool;
}

async function createSite(
  baseEnv: Env,
  admin: AdminActor,
  body: {
    tenantId: string;
    poolId?: string;
    authDomainId?: string;
    displayName: string;
    redirectUris: string[];
  },
): Promise<{ id: string; clientId: string; poolId?: string | null; authDomainId?: string | null }> {
  const res = await workerFetch(
    baseEnv,
    "/platform/sites",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    },
    admin.jar,
  );
  expect(res.status, `create site failed: ${res.status}`).toBe(201);
  const data = (await res.json()) as {
    site: { id: string; clientId: string; poolId?: string | null; authDomainId?: string | null };
  };
  return data.site;
}

async function domainFetch(
  targetEnv: Env,
  origin: string,
  path: string,
  init: RequestInit = {},
  jar?: CookieJar,
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has("cf-connecting-ip")) {
    headers.set("cf-connecting-ip", nextIp());
  }
  if (!headers.has("origin") && init.method && init.method !== "GET" && init.method !== "HEAD") {
    headers.set("origin", origin);
  }
  return workerFetch(targetEnv, `${origin}${path}`, { ...init, headers }, jar);
}

describe("Phase 2: 自定义域名（Cloudflare for SaaS）、三层白标品牌与品牌邮件 (workerd + D1)", () => {
  it("自定义域名全生命周期：dev 绑定/列表/simulateActive 激活与路由访问/DELETE 联动清理 + prod 无凭据 503 与禁用模拟激活", async () => {
    const devEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
      CF_SAAS_FALLBACK_ORIGIN: "fallback.api.band",
    };
    const superAdmin = await createSuperAdmin(devEnv);
    const tenantSlug = nextId("acme-dom");
    const { tenant, defaultPool } = await createTenant(devEnv, superAdmin, "Acme Domain Corp", tenantSlug);
    const hostname = `auth-${nextId("dev")}.acme.example`;

    // 1. 非法域名 / 平台保留域名均被拒绝
    const badHostRes = await workerFetch(
      devEnv,
      `/platform/tenants/${tenant.id}/domains`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: "*.acme.example",
          poolId: defaultPool.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(badHostRes.status).toBe(400);

    const reservedHostRes = await workerFetch(
      devEnv,
      `/platform/tenants/${tenant.id}/domains`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: "auth.api.band",
          poolId: defaultPool.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(reservedHostRes.status).toBe(409);

    // 2. dev 态无 CF 凭据创建自定义域名 -> 201 pending + 本地验证指引
    const createRes = await workerFetch(
      devEnv,
      `/platform/tenants/${tenant.id}/domains`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname,
          poolId: defaultPool.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(createRes.status).toBe(201);
    const { domain } = (await createRes.json()) as { domain: TenantDomainDto };
    expect(domain.hostname).toBe(hostname);
    expect(domain.poolId).toBe(defaultPool.id);
    expect(domain.status).toBe("pending");
    expect(domain.cnameTarget).toBe("fallback.api.band");
    expect((domain.verificationRecords ?? []).some((r) => r.type === "cname")).toBe(true);
    expect((domain.verificationRecords ?? []).some((r) => r.type === "txt")).toBe(true);

    // 未激活前按该域名访问返回 404
    const beforeActiveRes = await domainFetch(devEnv, `https://${hostname}`, "/api/platform/branding");
    expect(beforeActiveRes.status).toBe(404);

    // 列表查询能看到该域名
    const listRes = await workerFetch(devEnv, `/platform/tenants/${tenant.id}/domains`, {}, superAdmin.jar);
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as { domains: TenantDomainDto[]; cfSaasConfigured: boolean };
    expect(listData.cfSaasConfigured).toBe(false);
    expect(listData.domains.some((d) => d.id === domain.id && d.hostname === hostname)).toBe(true);

    // 3. prod 环境下无 CF 凭据禁止创建（503 cf_saas_not_configured）且禁止 simulateActive（403）
    const prodEnv: Env = {
      ...env,
      ENVIRONMENT: "prod",
      PLATFORM_SIGNUP_ENABLED: "true",
      CF_SAAS_ZONE_ID: undefined,
      CF_SAAS_API_TOKEN: undefined,
    };
    const prodCreateRes = await workerFetch(
      prodEnv,
      `/platform/tenants/${tenant.id}/domains`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: `prod-${nextId("no-cf")}.acme.example`,
          poolId: defaultPool.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(prodCreateRes.status).toBe(503);
    const prodCreateErr = (await prodCreateRes.json()) as { error: string };
    expect(prodCreateErr.error).toBe("cf_saas_not_configured");

    const prodSimRes = await workerFetch(
      prodEnv,
      `/platform/domains/${domain.id}/refresh`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ simulateActive: true }),
      },
      superAdmin.jar,
    );
    expect(prodSimRes.status).toBe(403);

    // 4. dev 态 simulateActive 激活域名并支持直接按该域名访问
    const refreshRes = await workerFetch(
      devEnv,
      `/platform/domains/${domain.id}/refresh`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ simulateActive: true }),
      },
      superAdmin.jar,
    );
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as { domain: TenantDomainDto };
    expect(refreshed.domain.status).toBe("active");
    expect(refreshed.domain.sslStatus).toBe("active");

    const activeBrandingRes = await domainFetch(devEnv, `https://${hostname}`, "/api/platform/branding");
    expect(activeBrandingRes.status).toBe(200);
    const activeBranding = (await activeBrandingRes.json()) as BrandingResponseDto;
    expect(activeBranding.mode).toBe("custom_domain");
    expect(activeBranding.tenantId).toBe(tenant.id);
    expect(activeBranding.poolId).toBe(defaultPool.id);
    expect(activeBranding.branding.hidePlatformBrand).toBe(true);

    // 5. 创建绑定该域名的站点，然后 DELETE 域名验证联动清空 authDomainId 与路由失效
    const site = await createSite(devEnv, superAdmin, {
      tenantId: tenant.id,
      poolId: defaultPool.id,
      authDomainId: domain.id,
      displayName: "Acme Portal App",
      redirectUris: ["https://app.acme.example/callback"],
    });
    expect(site.authDomainId).toBe(domain.id);

    clearTenantResolverCache();
    const siteBrandingRes = await domainFetch(devEnv, `https://${hostname}`, "/api/platform/branding");
    expect(siteBrandingRes.status).toBe(200);
    const siteBranding = (await siteBrandingRes.json()) as BrandingResponseDto;
    expect(siteBranding.mode).toBe("custom_domain");
    expect(siteBranding.branding.brandName).toBe("Acme Portal App");

    const delRes = await workerFetch(
      devEnv,
      `/platform/domains/${domain.id}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ totpCode: await generateTotpCode(superAdmin.totpSecret) }),
      },
      superAdmin.jar,
    );
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as { deleted: boolean; clearedSiteCount: number };
    expect(delBody.deleted).toBe(true);
    expect(delBody.clearedSiteCount).toBe(1);

    const siteRow = await devEnv.DB.prepare(`SELECT "authDomainId" FROM "cidTenantSite" WHERE "id" = ?`)
      .bind(site.id)
      .first<{ authDomainId: string | null }>();
    expect(siteRow?.authDomainId).toBeNull();

    clearTenantResolverCache();
    const afterDelRes = await domainFetch(devEnv, `https://${hostname}`, "/api/platform/branding");
    expect(afterDelRes.status).toBe(404);
  });

  it("Mock Cloudflare for SaaS API：创建落库 cfHostnameId、refresh 刷新与 runScheduledMaintenance Cron 轮询自动激活及删除联动", async () => {
    const cfState = new Map<string, { id: string; hostname: string; status: string; sslStatus: string }>();
    const cfCalls: Array<{ method: string; url: string }> = [];
    let cfCounter = 0;

    const mockCfFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const method = (init?.method ?? "GET").toUpperCase();
      cfCalls.push({ method, url });

      if (method === "POST" && url.endsWith("/custom_hostnames")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { hostname: string };
        cfCounter += 1;
        const id = `cf-hn-${cfCounter}-${Date.now()}`;
        const rec = { id, hostname: body.hostname, status: "pending", sslStatus: "pending_validation" };
        cfState.set(id, rec);
        return Response.json({
          success: true,
          result: {
            id,
            hostname: body.hostname,
            status: rec.status,
            ssl: {
              status: rec.sslStatus,
              validation_records: [
                { txt_name: `_acme-challenge.${body.hostname}`, txt_value: `val-${id}` },
              ],
            },
            ownership_verification: {
              type: "txt",
              name: `_cf-custom-hostname.${body.hostname}`,
              value: `own-${id}`,
            },
          },
        });
      }

      const match = url.match(/\/custom_hostnames\/([^/?]+)$/);
      if (match) {
        const id = decodeURIComponent(match[1]!);
        const rec = cfState.get(id);
        if (method === "GET") {
          if (!rec) {
            return Response.json({ success: false, errors: [{ code: 1436, message: "Not found" }] }, { status: 404 });
          }
          return Response.json({
            success: true,
            result: {
              id: rec.id,
              hostname: rec.hostname,
              status: rec.status,
              ssl: { status: rec.sslStatus },
            },
          });
        }
        if (method === "DELETE") {
          cfState.delete(id);
          return Response.json({ success: true, result: { id } });
        }
      }

      return Response.json({ success: false, errors: [{ message: "unexpected cf url" }] }, { status: 500 });
    };

    const cfEnv: Env = {
      ...env,
      ENVIRONMENT: "prod",
      PLATFORM_SIGNUP_ENABLED: "true",
      CF_SAAS_ZONE_ID: "zone-test-001",
      CF_SAAS_API_TOKEN: "token-test-secret",
      CF_SAAS_FALLBACK_ORIGIN: "fallback.api.band",
      CF_SAAS_FETCH: mockCfFetch,
    };

    const superAdmin = await createSuperAdmin(cfEnv);
    const { tenant, defaultPool } = await createTenant(cfEnv, superAdmin, "Beta SaaS", nextId("beta-saas"));

    // 创建两个域名：一个经 POST /refresh 激活，一个经 runScheduledMaintenance Cron 轮询激活
    const hostRefresh = `refresh-${nextId("cf")}.beta.example`;
    const hostCron = `cron-${nextId("cf")}.beta.example`;

    const res1 = await workerFetch(
      cfEnv,
      `/platform/tenants/${tenant.id}/domains`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: hostRefresh,
          poolId: defaultPool.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(res1.status).toBe(201);
    const domRefresh = ((await res1.json()) as { domain: TenantDomainDto }).domain;
    expect(domRefresh.status).toBe("pending");
    expect(domRefresh.cfHostnameId).toMatch(/^cf-hn-/);

    const res2 = await workerFetch(
      cfEnv,
      `/platform/tenants/${tenant.id}/domains`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: hostCron,
          poolId: defaultPool.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(res2.status).toBe(201);
    const domCron = ((await res2.json()) as { domain: TenantDomainDto }).domain;
    expect(domCron.status).toBe("pending");
    expect(domCron.cfHostnameId).toMatch(/^cf-hn-/);

    // 1. 模拟 Cloudflare 侧 domRefresh 验证通过 -> 调用 POST /refresh 激活
    cfState.get(domRefresh.cfHostnameId!)!.status = "active";
    cfState.get(domRefresh.cfHostnameId!)!.sslStatus = "active";

    const manualRefresh = await workerFetch(
      cfEnv,
      `/platform/domains/${domRefresh.id}/refresh`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
      superAdmin.jar,
    );
    expect(manualRefresh.status).toBe(200);
    expect(((await manualRefresh.json()) as { domain: TenantDomainDto }).domain.status).toBe("active");

    // 2. 模拟 Cloudflare 侧 domCron 验证通过 -> 运行 Cron runScheduledMaintenance 自动激活
    cfState.get(domCron.cfHostnameId!)!.status = "active";
    cfState.get(domCron.cfHostnameId!)!.sslStatus = "active";

    const cronSummary = await runScheduledMaintenance(cfEnv);
    expect(cronSummary.checkedDomains).toBeGreaterThanOrEqual(1);
    expect(cronSummary.activatedDomains).toBeGreaterThanOrEqual(1);

    const cronRow = await cfEnv.DB.prepare(`SELECT "status", "sslStatus" FROM "cidTenantDomain" WHERE "id" = ?`)
      .bind(domCron.id)
      .first<{ status: string; sslStatus: string | null }>();
    expect(cronRow?.status).toBe("active");
    expect(cronRow?.sslStatus).toBe("active");

    // 验证 Cron 激活后的自定义域名可直接服务 /api/platform/branding
    const cronBrandingRes = await domainFetch(cfEnv, `https://${hostCron}`, "/api/platform/branding");
    expect(cronBrandingRes.status).toBe(200);
    const cronBranding = (await cronBrandingRes.json()) as BrandingResponseDto;
    expect(cronBranding.mode).toBe("custom_domain");
    expect(cronBranding.poolId).toBe(defaultPool.id);

    // 3. 删除域名同步调用 CF DELETE
    const delRes = await workerFetch(
      cfEnv,
      `/platform/domains/${domRefresh.id}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ totpCode: await generateTotpCode(superAdmin.totpSecret) }),
      },
      superAdmin.jar,
    );
    expect(delRes.status).toBe(200);
    expect(
      cfCalls.some(
        (c) => c.method === "DELETE" && c.url.endsWith(`/custom_hostnames/${domRefresh.cfHostnameId}`),
      ),
    ).toBe(true);
  });

  it("三层白标品牌（租户默认池模板 → 用户池 → 应用）、CSS 安全清洗拦截与公开 /api/platform/branding 路由", async () => {
    const testEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
    };
    const superAdmin = await createSuperAdmin(testEnv);
    const tenantSlug = nextId("white-label");
    const { tenant, defaultPool } = await createTenant(testEnv, superAdmin, "WhiteLabel Inc", tenantSlug);
    const partnerPool = await createPool(testEnv, superAdmin, tenant.id, {
      slug: "partner",
      name: "Partner Pool",
      signupEnabled: true,
    });
    const partnerSite = await createSite(testEnv, superAdmin, {
      tenantId: tenant.id,
      poolId: partnerPool.id,
      displayName: "Partner Console",
      redirectUris: ["https://partner.whitelabel.example/cb"],
    });

    // 0. 平台入口默认 hidePlatformBrand === false
    const platformBrandRes = await workerFetch(testEnv, "/api/platform/branding");
    expect(platformBrandRes.status).toBe(200);
    expect(platformBrandRes.headers.get("x-content-type-options")).toBe("nosniff");
    const platformBrand = (await platformBrandRes.json()) as BrandingResponseDto;
    expect(platformBrand.mode).toBe("platform");
    expect(platformBrand.branding.hidePlatformBrand).toBe(false);

    // 1. 写入第一层（租户默认池模板）品牌
    const putDefaultRes = await workerFetch(
      testEnv,
      `/platform/pools/${defaultPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            brandName: "Acme Global",
            logoUrl: "https://cdn.acme.example/logo-light.png",
            darkLogoUrl: "https://cdn.acme.example/logo-dark.png",
            faviconUrl: "https://cdn.acme.example/favicon.ico",
            primaryColor: "#1d4ed8",
            borderRadius: "8px",
            darkMode: "dark",
            copy: {
              loginTitle: "登录 Acme Global",
              footerText: "Acme Global Copyright",
            },
            legalLinks: {
              termsUrl: "https://acme.example/terms",
              privacyUrl: "https://acme.example/privacy",
            },
          },
        }),
      },
      superAdmin.jar,
    );
    expect(putDefaultRes.status).toBe(200);

    // 2. 写入第二层（partner 用户池）品牌：ThemeSpec v1 令牌持久化，旧 customCss / 非 #RRGGBB 被拒绝
    const putPartnerRes = await workerFetch(
      testEnv,
      `/platform/pools/${partnerPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            brandName: "Acme Partner",
            borderRadius: "12px",
            theme: {
              schemaVersion: 1,
              preset: "soft-glass",
              color: { primary: "#10B981", warning: "#B45309" },
              colorDark: { primary: "#38BDF8" },
              radius: "10px",
              font: "rounded",
              density: "compact",
              shadow: "elevated",
              layout: { controlHeight: "40px", maxWidth: "460px" },
            },
          },
        }),
      },
      superAdmin.jar,
    );
    expect(putPartnerRes.status).toBe(200);
    const partnerSaved = (await putPartnerRes.json()) as {
      branding: { theme?: { color?: { primary?: string; warning?: string }; layout?: { controlHeight?: string } } };
    };
    expect(partnerSaved.branding.theme?.color?.primary).toBe("#10B981");
    expect(partnerSaved.branding.theme?.color?.warning).toBe("#B45309");
    expect(partnerSaved.branding.theme?.layout?.controlHeight).toBe("40px");

    // 已下线 customCss 与旧字体栈字段被严格拒绝
    const customCssRes = await workerFetch(
      testEnv,
      `/platform/pools/${partnerPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branding: { customCss: ".auth-card { color: red; }" } }),
      },
      superAdmin.jar,
    );
    expect(customCssRes.status).toBe(400);

    const legacyFontRes = await workerFetch(
      testEnv,
      `/platform/pools/${partnerPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branding: { theme: { fontFamily: "Inter" } } }),
      },
      superAdmin.jar,
    );
    expect(legacyFontRes.status).toBe(400);

    // 非 #RRGGBB 颜色与超 4 KiB 主题被拒绝 400
    const badColorRes = await workerFetch(
      testEnv,
      `/platform/pools/${partnerPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branding: { theme: { color: { primary: "rgb(1,2,3)" } } } }),
      },
      superAdmin.jar,
    );
    expect(badColorRes.status).toBe(400);

    const oversizedThemeRes = await workerFetch(
      testEnv,
      `/platform/pools/${partnerPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: { theme: { schemaVersion: 1, color: { primary: "#10B981" }, layout: { maxWidth: "x".repeat(4200) } } },
        }),
      },
      superAdmin.jar,
    );
    expect(oversizedThemeRes.status).toBe(400);

    // 3. 写入第三层（站点应用级）品牌覆盖
    const putSiteRes = await workerFetch(
      testEnv,
      `/platform/sites/${partnerSite.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            primaryColor: "#9333ea",
            copy: { loginSubtitle: "Partner Console 专属登录" },
          },
        }),
      },
      superAdmin.jar,
    );
    expect(putSiteRes.status).toBe(200);

    // 4. 验证兜底路径三层合并结果与 hidePlatformBrand === true
    const defaultPoolRes = await workerFetch(testEnv, `/t/${tenantSlug}/api/platform/branding`);
    expect(defaultPoolRes.status).toBe(200);
    const defaultPoolData = (await defaultPoolRes.json()) as BrandingResponseDto;
    expect(defaultPoolData.mode).toBe("path_fallback");
    expect(defaultPoolData.branding.hidePlatformBrand).toBe(true);
    expect(defaultPoolData.branding.brandName).toBe("Acme Global");
    expect(defaultPoolData.branding.primaryColor).toBe("#1d4ed8");
    expect(defaultPoolData.branding.darkMode).toBe("dark");

    // 二级池（无 client_id）：继承默认池 darkMode/legalLinks，覆盖 brandName/borderRadius/theme
    const partnerPoolRes = await workerFetch(testEnv, `/t/${tenantSlug}/partner/api/platform/branding`);
    expect(partnerPoolRes.status).toBe(200);
    const partnerPoolData = (await partnerPoolRes.json()) as BrandingResponseDto;
    expect(partnerPoolData.poolId).toBe(partnerPool.id);
    expect(partnerPoolData.signupEnabled).toBe(true);
    expect(partnerPoolData.branding.hidePlatformBrand).toBe(true);
    expect(partnerPoolData.branding.brandName).toBe("Acme Partner");
    expect(partnerPoolData.branding.borderRadius).toBe("12px");
    expect(partnerPoolData.branding.primaryColor).toBe("#1d4ed8");
    expect(partnerPoolData.branding.darkMode).toBe("dark");
    expect(partnerPoolData.branding.legalLinks?.termsUrl).toBe("https://acme.example/terms");
    expect((partnerPoolData.branding.theme as { color?: { primary?: string; warning?: string } } | null)?.color?.primary).toBe("#10B981");
    expect((partnerPoolData.branding.theme as { color?: { primary?: string; warning?: string } } | null)?.color?.warning).toBe("#B45309");

    // 二级池 + client_id：叠加应用级 primaryColor 与 copy.loginSubtitle，保留上层字段
    const siteBrandRes = await workerFetch(
      testEnv,
      `/t/${tenantSlug}/partner/api/platform/branding?client_id=${encodeURIComponent(partnerSite.clientId)}`,
    );
    expect(siteBrandRes.status).toBe(200);
    const siteBrandData = (await siteBrandRes.json()) as BrandingResponseDto;
    expect(siteBrandData.client?.clientId).toBe(partnerSite.clientId);
    expect(siteBrandData.branding.hidePlatformBrand).toBe(true);
    expect(siteBrandData.branding.brandName).toBe("Acme Partner");
    expect(siteBrandData.branding.primaryColor).toBe("#9333ea");
    expect(siteBrandData.branding.copy?.loginTitle).toBe("登录 Acme Global");
    expect(siteBrandData.branding.copy?.loginSubtitle).toBe("Partner Console 专属登录");

    // 跨池 client_id 访问被拒绝（默认池入口传 partner 池的 client_id）
    const crossPoolBrandRes = await workerFetch(
      testEnv,
      `/t/${tenantSlug}/api/platform/branding?client_id=${encodeURIComponent(partnerSite.clientId)}`,
    );
    expect(crossPoolBrandRes.status).toBe(403);
  });

  it("租户品牌邮件发信：池注册触发品牌验证邮件，HTML 与发件人携带租户品牌且不泄露平台名 Band Auth", async () => {
    const mailSink = createTestMailSink();
    const testEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
      APP_NAME: "Band Auth",
      MAIL_FROM: "Band Auth <no-reply@auth.api.band>",
      MAIL_ALLOWED_FROM_DOMAINS: "nimbus.example",
      MAILER: mailSink.mailer,
    };
    const superAdmin = await createSuperAdmin(testEnv);
    const tenantSlug = nextId("nimbus-mail");
    const { defaultPool } = await createTenant(testEnv, superAdmin, "Nimbus Cloud", tenantSlug);

    // 开启池注册并设置租户池品牌
    const enableRes = await workerFetch(
      testEnv,
      `/platform/pools/${defaultPool.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signupEnabled: true }),
      },
      superAdmin.jar,
    );
    expect(enableRes.status).toBe(200);

    const brandRes = await workerFetch(
      testEnv,
      `/platform/pools/${defaultPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            brandName: "Nimbus Identity",
            logoUrl: "https://cdn.nimbus.example/logo.png",
            mailFromName: "Nimbus Security",
            mailFromEmail: "security@nimbus.example",
          },
        }),
      },
      superAdmin.jar,
    );
    expect(brandRes.status).toBe(200);

    // 1. 在租户池入口注册，触发真实池 mailer 发出验证邮件
    mailSink.clear();
    const endEmail = `alice-${nextId("mail")}@example.com`;
    const signUpRes = await workerFetch(testEnv, `/t/${tenantSlug}/sign-up/email`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": nextIp(),
      },
      body: JSON.stringify({
        email: endEmail,
        password: "StrongUserPassword#2026!",
        name: "Alice Nimbus",
      }),
    });
    expect(signUpRes.status).toBe(200);

    const sentMail = mailSink.lastFor(endEmail);
    expect(sentMail).toBeDefined();
    expect(sentMail?.template).toBe("verify_email");
    expect(sentMail?.data.brandName).toBe("Nimbus Identity");
    expect(sentMail?.data.logoUrl).toBe("https://cdn.nimbus.example/logo.png");
    expect(sentMail?.data.hidePlatformBrand).toBe(true);

    // 2. 通过 RESEND_API_KEY + mock fetch 端到端实测 resolveMailer -> createResendMailer 渲染输出，
    //    确认最终发件人、主题、HTML 与纯文本均携带租户品牌/Logo 且完全不含平台默认名 Band Auth
    const capturedPayloads: Array<{ from: string; to: string[]; subject: string; html: string; text: string }> = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("resend.com/emails")) {
        capturedPayloads.push(
          JSON.parse(String(init?.body ?? "{}")) as {
            from: string;
            to: string[];
            subject: string;
            html: string;
            text: string;
          },
        );
        return Response.json({ id: `resend-mock-${capturedPayloads.length}` }, { status: 200 });
      }
      throw new Error(`unexpected fetch in mail test: ${url}`);
    });
    try {
      const resendBaseEnv: Env = {
        ...testEnv,
        MAILER: undefined,
        RESEND_API_KEY: "re_test_key_mock",
      };
      const allowedMailer = resolveMailer(resendBaseEnv, {
        tenantId: defaultPool.id,
        brandName: "Nimbus Identity",
        logoUrl: "https://cdn.nimbus.example/logo.png",
        hidePlatformBrand: true,
        mailFromName: "Nimbus Security",
        mailFromEmail: "security@nimbus.example",
      });
      const sendOk = await allowedMailer.send(sentMail!);
      expect(sendOk.ok).toBe(true);
      const rendered = capturedPayloads[0]!;
      expect(rendered.from).toBe("Nimbus Security <security@nimbus.example>");
      expect(rendered.subject).toContain("Nimbus Identity");
      expect(rendered.subject).not.toContain("Band Auth");
      expect(rendered.html).toContain("Nimbus Identity");
      expect(rendered.html).toContain("https://cdn.nimbus.example/logo.png");
      expect(rendered.html).not.toContain("Band Auth");
      expect(rendered.text).toContain(`/t/${tenantSlug}/verify-email`);
      expect(rendered.text).not.toContain("Band Auth");

      // 3. 非白名单发件域名自动回退到平台发件域，同时保留租户显示名且不泄露平台名
      const blockedMailer = resolveMailer(resendBaseEnv, {
        tenantId: defaultPool.id,
        brandName: "Nimbus Identity",
        logoUrl: "https://cdn.nimbus.example/logo.png",
        hidePlatformBrand: true,
        mailFromName: "Nimbus Security",
        mailFromEmail: "spoof@evil.example",
      });
      const sendFallback = await blockedMailer.send({
        to: "check2@example.com",
        template: "reset_password",
        data: { url: `${IDP_ORIGIN}/t/${tenantSlug}/reset-password?token=def` },
      });
      expect(sendFallback.ok).toBe(true);
      const fallbackPayload = capturedPayloads[1]!;
      expect(fallbackPayload.from).toBe("Nimbus Security <no-reply@auth.api.band>");
      expect(fallbackPayload.from).not.toContain("spoof@evil.example");
      expect(fallbackPayload.html).toContain("Nimbus Identity");
      expect(fallbackPayload.html).not.toContain("Band Auth");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("TC-AUTO-01: 品牌首字母 SVG Unicode/XML 安全、平台域带 client_id 默认白标、branding.loading 三层继承与越界清洗", async () => {
    // 1. 纯函数 SSOT：extractBrandInitial（中/英/Emoji 双码点不乱码）与 buildBrandMonogramSvg（XML 转义）
    expect(extractBrandInitial("acme cloud")).toBe("A");
    expect(extractBrandInitial("星河工作台")).toBe("星");
    expect(extractBrandInitial("🚀 Rocket App")).toBe("🚀");
    expect(extractBrandInitial("👨‍👩‍👧‍👦 Family Hub")).toBe("👨‍👩‍👧‍👦");
    expect(extractBrandInitial("   ", "z")).toBe("Z");

    const svg = buildBrandMonogramSvg({
      initial: "A&B <Test>",
      bgColor: TENANT_FALLBACK_PRIMARY_LIGHT,
      fgColor: "#FFFFFF",
    });
    expect(svg).toContain("A&amp;B &lt;Test&gt;");
    expect(svg).not.toContain("<Test>");
    expect(svg).toContain(TENANT_FALLBACK_PRIMARY_LIGHT);
    const uri = toSvgDataUri(svg);
    expect(uri.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(uri.slice("data:image/svg+xml;charset=utf-8,".length))).toBe(svg);

    // 越界 loading 读取端兜底归一化
    const normalizedBad = normalizeTenantLoadingConfig({
      preset: "unknown-preset",
      message: `<script>x</script>${"测".repeat(60)}`,
      showTopProgress: "yes",
    });
    expect(normalizedBad.preset).toBe(DEFAULT_TENANT_LOADING_CONFIG.preset);
    expect(normalizedBad.showTopProgress).toBe(true);
    expect(Array.from(normalizedBad.message ?? "").length).toBeLessThanOrEqual(
      LOADING_GUARDRAILS.maxMessageLength,
    );
    expect(normalizedBad.message).not.toContain("<script>");

    // 零配置白标身份自动回退炭蓝保底色
    const zeroConfigIdentity = resolveEffectiveBrandIdentity({
      branding: { hidePlatformBrand: true },
      siteDisplayName: "Acme Cloud",
    });
    expect(zeroConfigIdentity.brandName).toBe("Acme Cloud");
    expect(zeroConfigIdentity.initial).toBe("A");
    expect(zeroConfigIdentity.primaryColor).toBe(TENANT_FALLBACK_PRIMARY_LIGHT);

    // 2. 平台域携带具体业务 client_id 时 hidePlatformBrand 默认强制为 true
    const testEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
    };
    const superAdmin = await createSuperAdmin(testEnv);
    const tenantSlug = nextId("loading-tenant");
    const { tenant, defaultPool } = await createTenant(
      testEnv,
      superAdmin,
      "Orbit Systems",
      tenantSlug,
    );

    // 创建平台池业务站点（poolId = NULL，模拟在平台域授权接入的外部业务应用，且未配置任何 branding）
    const platformSite = await createSite(testEnv, superAdmin, {
      tenantId: tenant.id,
      displayName: "Orbit Platform App",
      redirectUris: ["https://orbit-app.example.com/cb"],
    });
    await testEnv.DB.prepare(`UPDATE "cidTenantSite" SET "poolId" = NULL WHERE "id" = ?`)
      .bind(platformSite.id)
      .run();

    // 裸访平台域保持 hidePlatformBrand === false
    const barePlatformRes = await workerFetch(testEnv, "/api/platform/branding");
    expect(barePlatformRes.status).toBe(200);
    const barePlatform = (await barePlatformRes.json()) as BrandingResponseDto;
    expect(barePlatform.branding.hidePlatformBrand).toBe(false);
    expect(barePlatform.branding.loading).toEqual(DEFAULT_TENANT_LOADING_CONFIG);

    // 平台域携带业务 client_id 时默认 hidePlatformBrand === true
    const platformWithClientRes = await workerFetch(
      testEnv,
      `/api/platform/branding?client_id=${encodeURIComponent(platformSite.clientId)}`,
    );
    expect(platformWithClientRes.status).toBe(200);
    const platformWithClient = (await platformWithClientRes.json()) as BrandingResponseDto;
    expect(platformWithClient.mode).toBe("platform");
    expect(platformWithClient.client?.clientId).toBe(platformSite.clientId);
    expect(platformWithClient.branding.hidePlatformBrand).toBe(true);
    expect(platformWithClient.branding.brandName).toBe("Orbit Platform App");

    // 3. branding.loading 三层继承合并（租户默认池 -> 二级池 -> 应用覆盖）与越界清洗
    const subPool = await createPool(testEnv, superAdmin, tenant.id, {
      slug: "enterprise",
      name: "Enterprise Pool",
      signupEnabled: false,
    });
    const subSite = await createSite(testEnv, superAdmin, {
      tenantId: tenant.id,
      poolId: subPool.id,
      displayName: "Orbit Enterprise Console",
      redirectUris: ["https://ent.orbit.example.com/cb"],
    });

    // 非法 preset 写入被 400 拦截
    const badPresetRes = await workerFetch(
      testEnv,
      `/platform/pools/${defaultPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branding: { loading: { preset: "spinner" } } }),
      },
      superAdmin.jar,
    );
    expect(badPresetRes.status).toBe(400);

    // 第 1 层（默认池模板）设置 skeleton + 默认文案 + 顶部进度条开
    const layer1Res = await workerFetch(
      testEnv,
      `/platform/pools/${defaultPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            brandName: "Orbit Base",
            loading: {
              preset: "skeleton",
              message: "正在验证 Orbit 身份",
              showTopProgress: true,
            },
          },
        }),
      },
      superAdmin.jar,
    );
    expect(layer1Res.status).toBe(200);

    // 第 2 层（二级池）只覆盖 showTopProgress: false，应继承 preset="skeleton" 与 message
    const layer2Res = await workerFetch(
      testEnv,
      `/platform/pools/${subPool.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            loading: { showTopProgress: false },
          },
        }),
      },
      superAdmin.jar,
    );
    expect(layer2Res.status).toBe(200);

    // 第 3 层（站点覆盖）传入含 HTML 标签且超长 (>40 字符) 的 message，应自动剥离标签并截断至 <=40 字符
    const rawLongMessage = `<b>正在进入工作台</b>${"一二三四五六七八九十".repeat(5)}`;
    const layer3Res = await workerFetch(
      testEnv,
      `/platform/sites/${subSite.id}/branding`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          branding: {
            loading: { message: rawLongMessage },
          },
        }),
      },
      superAdmin.jar,
    );
    expect(layer3Res.status).toBe(200);

    const mergedRes = await workerFetch(
      testEnv,
      `/t/${tenantSlug}/enterprise/api/platform/branding?client_id=${encodeURIComponent(subSite.clientId)}`,
    );
    expect(mergedRes.status).toBe(200);
    const mergedData = (await mergedRes.json()) as BrandingResponseDto;
    expect(mergedData.branding.loading?.preset).toBe("skeleton");
    expect(mergedData.branding.loading?.showTopProgress).toBe(false);
    expect(mergedData.branding.loading?.message).toBeTruthy();
    expect(mergedData.branding.loading?.message).not.toContain("<b>");
    expect(mergedData.branding.loading?.message).not.toContain("</b>");
    expect(Array.from(mergedData.branding.loading?.message ?? "").length).toBeLessThanOrEqual(
      LOADING_GUARDRAILS.maxMessageLength,
    );
  });
});

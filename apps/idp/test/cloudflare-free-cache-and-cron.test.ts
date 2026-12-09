/**
 * Cloudflare Workers Free 专项优化回归测试（workerd + D1 + caches.default）：
 * 1. 验证 /.well-known/*、/jwks、/platform/branding、/api/platform/branding、/platform/login-methods、/platform/openapi/tenant.json 返回公开 Cache-Control 与 CDN-Cache-Control；
 * 2. 验证私有接口保持 no-store，携带 Authorization 绕过公开缓存；
 * 3. 验证 prod 下 caches.default 命中零查 D1、防 CORS 串缓存（Origin A 写入后，Origin B 命中回 B，未授权 Origin C 无 CORS 头）且忽略未登记 query 防投毒；
 * 4. 验证 runScheduledMaintenance 在 respectScheduleCadence=true 下的每分钟 Outbox / 每 5 分钟域名轮询 / 每小时墓碑清理分频，以及默认全量兼容。
 */
import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode, runScheduledMaintenance } from "@idp/auth";
import worker, { type Env } from "../src/index";
import {
  applyPublicCacheHeaders,
  matchEdgeCache,
  resolvePublicCachePolicy,
  storeInEdgeCache,
} from "../src/public-cache";
import { clearTenantResolverCache } from "../src/tenant-resolver";
import { IDP_ORIGIN, registerVerifyAndSignIn, workerFetch } from "./helpers";

let seq = 0;
function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now()}`;
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "dev",
    PLATFORM_SIGNUP_ENABLED: "true",
    ...overrides,
  };
}

function createExecCtx() {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      pending.push(Promise.resolve(p));
    },
    passThroughOnException() {},
  } as unknown as ExecutionContext;
  return {
    ctx,
    async flush() {
      await Promise.all(pending.splice(0));
    },
  };
}

describe("Cloudflare Free 公开边缘缓存与 Cron 分频优化", () => {
  it("公开只读端点输出公开 Cache-Control / CDN-Cache-Control；私有接口与带 Authorization 保持 no-store", async () => {
    const devEnv = makeEnv({
      ENVIRONMENT: "dev",
      PLATFORM_CAPABILITIES: JSON.stringify({ openAPI: true }),
    });
    const superAdmin = await registerVerifyAndSignIn(devEnv, {
      email: `${nextId("cf-pub")}@example.com`,
      password: "StrongPassword#2026!",
      name: "CF Cache Admin",
    });
    await devEnv.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
      .bind(superAdmin.userId)
      .run();

    const setupRes = await workerFetch(
      devEnv,
      "/platform/admin/2fa/setup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      superAdmin.jar,
    );
    expect(setupRes.status).toBe(200);
    const { secret } = (await setupRes.json()) as { secret: string };
    const enableRes = await workerFetch(
      devEnv,
      "/platform/admin/2fa/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(secret) }),
      },
      superAdmin.jar,
    );
    expect(enableRes.status).toBe(200);

    const slug = nextId("cf-pub-ten");
    const createRes = await workerFetch(
      devEnv,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "CF Cache Tenant", slug, totpCode: await generateTotpCode(secret) }),
      },
      superAdmin.jar,
    );
    expect(createRes.status).toBe(201);

    const expectedPublicPaths = [
      { path: `/.well-known/openid-configuration`, maxAge: "max-age=300", sMaxAge: "s-maxage=300" },
      { path: `/.well-known/oauth-authorization-server`, maxAge: "max-age=300", sMaxAge: "s-maxage=300" },
      { path: `/jwks`, maxAge: "max-age=60", sMaxAge: "s-maxage=300" },
      { path: `/t/${slug}/platform/branding`, maxAge: "max-age=30", sMaxAge: "s-maxage=60" },
      { path: `/t/${slug}/api/platform/branding`, maxAge: "max-age=30", sMaxAge: "s-maxage=60" },
      { path: `/api/platform/login-methods`, maxAge: "max-age=30", sMaxAge: "s-maxage=60" },
      { path: `/t/${slug}/platform/login-methods`, maxAge: "max-age=30", sMaxAge: "s-maxage=60" },
      { path: `/t/${slug}/api/platform/login-methods`, maxAge: "max-age=30", sMaxAge: "s-maxage=60" },
      { path: `/t/${slug}/platform/openapi/tenant.json`, maxAge: "max-age=300", sMaxAge: "s-maxage=300" },
    ];

    for (const item of expectedPublicPaths) {
      const res = await workerFetch(devEnv, item.path);
      expect(res.status, `${item.path} failed`).toBe(200);
      const cc = res.headers.get("cache-control") ?? "";
      const cdnCc = res.headers.get("cdn-cache-control") ?? "";
      expect(cc, `${item.path} Cache-Control`).toContain("public");
      expect(cc, `${item.path} max-age`).toContain(item.maxAge);
      expect(cc, `${item.path} s-maxage`).toContain(item.sMaxAge);
      expect(cdnCc, `${item.path} CDN-Cache-Control`).toContain(item.sMaxAge);
      expect(res.headers.get("pragma"), `${item.path} Pragma`).toBeNull();
    }

    // 静态哈希资源输出 1 年 immutable 强缓存
    const assetEnv = makeEnv({
      ASSETS: {
        fetch: async () =>
          new Response("console.log('ok');", {
            status: 200,
            headers: { "Content-Type": "text/javascript; charset=utf-8" },
          }),
      } as unknown as Fetcher,
    });
    const assetRes = await workerFetch(assetEnv, "/assets/app-abc123.js");
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");

    // 私有接口保持 no-store
    const meRes = await workerFetch(devEnv, "/platform/me", { method: "GET" }, superAdmin.jar);
    expect(meRes.status).toBe(200);
    expect(meRes.headers.get("cache-control")).toContain("no-store");

    // 携带 Authorization 的公开端点请求必须绕过公开缓存策略
    const authBypassRes = await workerFetch(devEnv, `/t/${slug}/platform/branding`, {
      method: "GET",
      headers: { Authorization: "Bearer dummy_bypass_token" },
    });
    expect(authBypassRes.status).toBe(200);
    expect(authBypassRes.headers.get("cache-control")).toContain("no-store");
  });

  it("prod 启用 caches.default 时零查 D1 命中缓存、严防 CORS 串缓存，且忽略未登记 query 防投毒", async () => {
    clearTenantResolverCache();
    const devEnv = makeEnv({ ENVIRONMENT: "dev" });
    const superAdmin = await registerVerifyAndSignIn(devEnv, {
      email: `${nextId("cf-cors")}@example.com`,
      password: "StrongPassword#2026!",
      name: "CF CORS Admin",
    });
    await devEnv.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
      .bind(superAdmin.userId)
      .run();
    const setupRes = await workerFetch(
      devEnv,
      "/platform/admin/2fa/setup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      superAdmin.jar,
    );
    const { secret } = (await setupRes.json()) as { secret: string };
    await workerFetch(
      devEnv,
      "/platform/admin/2fa/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(secret) }),
      },
      superAdmin.jar,
    );

    const slug = nextId("cf-edge-ten");
    const createRes = await workerFetch(
      devEnv,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Edge Cache Org", slug, totpCode: await generateTotpCode(secret) }),
      },
      superAdmin.jar,
    );
    expect(createRes.status).toBe(201);

    let dbPrepareCount = 0;
    const rawDb = baseEnv.DB as D1Database;
    const spiedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (query: string) => {
            dbPrepareCount += 1;
            return target.prepare(query);
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === "function" ? val.bind(target) : val;
      },
    });

    const prodEnv = makeEnv({
      ENVIRONMENT: "prod",
      DB: spiedDb,
      TRUSTED_ORIGINS: "https://site-a.example,https://site-b.example",
    });

    const exec = createExecCtx();
    // 1) 首次由 Origin A 请求 -> 未命中缓存，回源查 D1 并写入 caches.default
    const resA = await worker.fetch(
      new Request(`${IDP_ORIGIN}/t/${slug}/platform/branding`, {
        method: "GET",
        headers: { Origin: "https://site-a.example" },
      }),
      prodEnv,
      exec.ctx,
    );
    await exec.flush();
    expect(resA.status).toBe(200);
    expect(resA.headers.get("access-control-allow-origin")).toBe("https://site-a.example");
    expect(resA.headers.get("vary")).toContain("Origin");
    expect(resA.headers.get("cache-control")).toContain("public, max-age=30");
    expect(dbPrepareCount).toBeGreaterThan(0);

    // 2) 重置 SQL 计数器，由 Origin B 请求同一路径 -> 应命中 caches.default（0 SQL 查询），且返回 Origin B 的 CORS 头而非 A
    dbPrepareCount = 0;
    const resB = await worker.fetch(
      new Request(`${IDP_ORIGIN}/t/${slug}/platform/branding`, {
        method: "GET",
        headers: { Origin: "https://site-b.example" },
      }),
      prodEnv,
      exec.ctx,
    );
    await exec.flush();
    expect(resB.status).toBe(200);
    expect(dbPrepareCount).toBe(0);
    expect(resB.headers.get("access-control-allow-origin")).toBe("https://site-b.example");
    expect(resB.headers.get("vary")).toContain("Origin");
    const bodyB = (await resB.json()) as { tenantSlug?: string };
    expect(bodyB.tenantSlug).toBe(slug);

    // 3) 未登记 Origin C 请求 -> 命中缓存（0 SQL 查询），但绝不泄露 A/B 的 CORS 头
    const resC = await worker.fetch(
      new Request(`${IDP_ORIGIN}/t/${slug}/platform/branding`, {
        method: "GET",
        headers: { Origin: "https://evil.example" },
      }),
      prodEnv,
      exec.ctx,
    );
    expect(resC.status).toBe(200);
    expect(dbPrepareCount).toBe(0);
    expect(resC.headers.get("access-control-allow-origin")).toBeNull();

    // 4) 带无关干扰 query (?unkeyed=123) 依然复用同一个 caches.default 缓存键，防止参数泛洪击穿
    const resPoison = await worker.fetch(
      new Request(`${IDP_ORIGIN}/t/${slug}/platform/branding?unkeyed_noise=999`, {
        method: "GET",
        headers: { Origin: "https://site-b.example" },
      }),
      prodEnv,
      exec.ctx,
    );
    expect(resPoison.status).toBe(200);
    expect(dbPrepareCount).toBe(0);
    expect(resPoison.headers.get("access-control-allow-origin")).toBe("https://site-b.example");

    clearTenantResolverCache();
  });

  it("Cron 分频调度：respectScheduleCadence=true 时第 1 分钟跳过域名轮询与墓碑清理、第 5 分钟执行轮询、整点执行清理", async () => {
    const baseHourMs = Date.UTC(2035, 0, 1, 12, 0, 0);
    const expiredTombId = nextId("tomb");
    const createdAtIso = new Date(baseHourMs - 400 * 86_400_000).toISOString();
    const expiredAtIso = new Date(baseHourMs - 60_000).toISOString();

    const cfCalls: string[] = [];
    const cfFetch: typeof fetch = async (input) => {
      cfCalls.push(typeof input === "string" ? input : input instanceof Request ? input.url : String(input));
      return Response.json({
        success: true,
        result: { status: "pending", ssl: { status: "pending_validation" } },
      });
    };

    const cronEnv = makeEnv({
      ENVIRONMENT: "prod",
      CF_SAAS_ZONE_ID: "zone-cadence-001",
      CF_SAAS_API_TOKEN: "token-cadence-test",
    });

    await cronEnv.DB.prepare(
      `INSERT INTO "cidDeletedIdentityTombstone" ("id", "poolId", "identifierType", "identifierHmac", "createdAt", "expiresAt")
       VALUES (?, 'platform', 'email', ?, ?, ?)`,
    )
      .bind(expiredTombId, nextId("hash"), createdAtIso, expiredAtIso)
      .run();

    // 构造 1 条 pending 自定义域名记录
    const devEnv = makeEnv({ ENVIRONMENT: "dev" });
    const superAdmin = await registerVerifyAndSignIn(devEnv, {
      email: `${nextId("cron-adm")}@example.com`,
      password: "StrongPassword#2026!",
      name: "Cron Admin",
    });
    await devEnv.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
      .bind(superAdmin.userId)
      .run();
    const setupRes = await workerFetch(
      devEnv,
      "/platform/admin/2fa/setup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      superAdmin.jar,
    );
    const { secret } = (await setupRes.json()) as { secret: string };
    await workerFetch(
      devEnv,
      "/platform/admin/2fa/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(secret) }),
      },
      superAdmin.jar,
    );
    const tenRes = await workerFetch(
      devEnv,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Cron Cadence Org", slug: nextId("cron-ten"), totpCode: await generateTotpCode(secret) }),
      },
      superAdmin.jar,
    );
    const { tenant, defaultPool } = (await tenRes.json()) as {
      tenant: { id: string };
      defaultPool: { id: string };
    };
    await devEnv.DB.prepare(
      `INSERT INTO "cidTenantDomain" ("id", "hostname", "tenantId", "poolId", "kind", "status", "cfHostnameId", "sslStatus", "createdAt", "updatedAt")
       VALUES (?, ?, ?, ?, 'saas', 'pending', ?, 'pending', ?, ?)`,
    )
      .bind(
        nextId("dom"),
        `${nextId("host")}.cadence.example`,
        tenant.id,
        defaultPool.id,
        nextId("cfh"),
        createdAtIso,
        createdAtIso,
      )
      .run();

    // minuteOfHour = 1 -> 跳过 5 分钟任务与整点任务，不发 CF API、不删墓碑
    const min1 = await runScheduledMaintenance(cronEnv, {
      nowMs: baseHourMs + 1 * 60_000,
      respectScheduleCadence: true,
      cfSaasFetch: cfFetch,
    });
    expect(min1.purgedTombstones).toBe(0);
    expect(min1.checkedDomains).toBe(0);
    expect(cfCalls.length).toBe(0);

    // minuteOfHour = 5 -> 执行域名轮询，但仍不删墓碑
    const min5 = await runScheduledMaintenance(cronEnv, {
      nowMs: baseHourMs + 5 * 60_000,
      respectScheduleCadence: true,
      cfSaasFetch: cfFetch,
    });
    expect(min5.purgedTombstones).toBe(0);
    expect(min5.checkedDomains).toBeGreaterThanOrEqual(1);
    expect(cfCalls.length).toBeGreaterThanOrEqual(1);

    // minuteOfHour = 0 -> 整点全量执行（清理到期墓碑）
    const min0 = await runScheduledMaintenance(cronEnv, {
      nowMs: baseHourMs,
      respectScheduleCadence: true,
      cfSaasFetch: cfFetch,
    });
    expect(min0.purgedTombstones).toBeGreaterThanOrEqual(1);
  });

  it("P1-4 拒绝 X-Idp-Cacheable: 0 写入，HTML 首包 (?oauth_query) 与 HEAD 图标复用 GET 缓存零查 D1", async () => {
    clearTenantResolverCache();
    // 1) 单元校验 X-Idp-Cacheable: 0 绝不覆写缓存头或写入 caches.default
    const policy = resolvePublicCachePolicy(
      "GET",
      "/platform/branding",
      new Request(`${IDP_ORIGIN}/platform/branding?client_id=bogus_cid`),
    )!;
    expect(policy).not.toBeNull();
    expect(
      resolvePublicCachePolicy(
        "GET",
        "/api/platform/branding",
        new Request(`${IDP_ORIGIN}/api/platform/branding`),
      )?.canonicalPath,
    ).toBe("/platform/branding");
    expect(
      resolvePublicCachePolicy(
        "GET",
        "/api/platform/login-methods",
        new Request(`${IDP_ORIGIN}/api/platform/login-methods`),
      )?.canonicalPath,
    ).toBe("/platform/login-methods");
    const uncacheableRaw = new Response(JSON.stringify({ ok: false }), {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "X-Idp-Cacheable": "0",
      },
    });
    const afterApply = applyPublicCacheHeaders(uncacheableRaw, policy);
    expect(afterApply.headers.get("cache-control")).toBe("no-store");

    const bogusKey = new Request(`${IDP_ORIGIN}/_test_uncacheable_?id=${nextId("uc")}`, {
      method: "GET",
    });
    const unitExec = createExecCtx();
    storeInEdgeCache(bogusKey, afterApply, unitExec.ctx);
    await unitExec.flush();
    expect(await matchEdgeCache(bogusKey)).toBeNull();

    // 2) 构造租户、站点 A 与站点 B（用于校验 ?oauth_query 不串缓存）
    const devEnv = makeEnv({ ENVIRONMENT: "dev" });
    const superAdmin = await registerVerifyAndSignIn(devEnv, {
      email: `${nextId("p14-adm")}@example.com`,
      password: "StrongPassword#2026!",
      name: "P14 Cache Admin",
    });
    await devEnv.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
      .bind(superAdmin.userId)
      .run();
    const setupRes = await workerFetch(
      devEnv,
      "/platform/admin/2fa/setup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      superAdmin.jar,
    );
    const { secret } = (await setupRes.json()) as { secret: string };
    await workerFetch(
      devEnv,
      "/platform/admin/2fa/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(secret) }),
      },
      superAdmin.jar,
    );

    const slug = nextId("p14-ten");
    const tenRes = await workerFetch(
      devEnv,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "P14 Cache Org", slug, totpCode: await generateTotpCode(secret) }),
      },
      superAdmin.jar,
    );
    expect(tenRes.status).toBe(201);
    const { tenant, defaultPool } = (await tenRes.json()) as {
      tenant: { id: string };
      defaultPool: { id: string };
    };

    const customHost = `auth-${nextId("p14")}.p14cache.example`;
    const createDomRes = await workerFetch(
      devEnv,
      `/platform/tenants/${tenant.id}/domains`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hostname: customHost,
          poolId: defaultPool.id,
          totpCode: await generateTotpCode(secret),
        }),
      },
      superAdmin.jar,
    );
    expect(createDomRes.status).toBe(201);
    const { domain } = (await createDomRes.json()) as { domain: { id: string } };
    const activateRes = await workerFetch(
      devEnv,
      `/platform/domains/${domain.id}/refresh`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ simulateActive: true }),
      },
      superAdmin.jar,
    );
    expect(activateRes.status).toBe(200);

    const createSite = async (displayName: string, brandName: string, primaryColor: string) => {
      const sRes = await workerFetch(
        devEnv,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: tenant.id,
            poolId: defaultPool.id,
            displayName,
            redirectUris: [`https://${displayName.toLowerCase()}.example/cb`],
          }),
        },
        superAdmin.jar,
      );
      const { site } = (await sRes.json()) as { site: { id: string; clientId: string } };
      await workerFetch(
        devEnv,
        `/platform/sites/${site.id}/branding`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ branding: { brandName, primaryColor } }),
        },
        superAdmin.jar,
      );
      return site;
    };

    const siteA = await createSite("SiteAlpha", "Alpha Cloud", "#DC2626");
    const siteB = await createSite("SiteBeta", "Beta Cloud", "#2563EB");

    let dbPrepareCount = 0;
    const rawDb = baseEnv.DB as D1Database;
    const spiedDb = new Proxy(rawDb, {
      get(target, prop, receiver) {
        if (prop === "prepare") {
          return (query: string) => {
            dbPrepareCount += 1;
            return target.prepare(query);
          };
        }
        const val = Reflect.get(target, prop, receiver);
        return typeof val === "function" ? val.bind(target) : val;
      },
    });

    const mockHtml =
      '<!doctype html><html lang="zh-CN"><head><title>统一认证中心</title></head><body></body></html>';
    const prodEnv = makeEnv({
      ENVIRONMENT: "prod",
      DB: spiedDb,
      ASSETS: {
        fetch: async () =>
          new Response(mockHtml, {
            status: 200,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          }),
      } as unknown as Fetcher,
    });

    const exec = createExecCtx();
    const tenantOrigin = `https://${customHost}`;
    const oauthQueryA = encodeURIComponent(`?client_id=${siteA.clientId}&response_type=code`);
    // 首次请求 ?oauth_query=SiteA：触发回源查 D1，并将覆写后的 public 响应异步写入 caches.default
    const firstHtmlRes = await worker.fetch(
      new Request(`${tenantOrigin}/login?oauth_query=${oauthQueryA}`, { method: "GET" }),
      prodEnv,
      exec.ctx,
    );
    await exec.flush();
    expect(firstHtmlRes.status).toBe(200);
    const firstHtml = await firstHtmlRes.text();
    expect(firstHtml).toContain("Alpha Cloud");
    expect(firstHtml).toContain("--primary:#DC2626");
    expect(dbPrepareCount).toBeGreaterThan(0);

    // 二次请求同一个 ?oauth_query=SiteA 与同 clientId 的 /platform/branding & /platform/login-methods：双命中缓存，零查 D1
    dbPrepareCount = 0;
    const secondHtmlRes = await worker.fetch(
      new Request(`${tenantOrigin}/login?oauth_query=${oauthQueryA}`, { method: "GET" }),
      prodEnv,
      exec.ctx,
    );
    await exec.flush();
    expect(secondHtmlRes.status).toBe(200);
    expect(dbPrepareCount).toBe(0);
    const secondHtml = await secondHtmlRes.text();
    expect(secondHtml).toContain("Alpha Cloud");

    const apiBrandRes = await worker.fetch(
      new Request(`${tenantOrigin}/platform/branding?client_id=${encodeURIComponent(siteA.clientId)}`, {
        method: "GET",
      }),
      prodEnv,
      exec.ctx,
    );
    expect(apiBrandRes.status).toBe(200);
    expect(dbPrepareCount).toBe(0);

    const apiMethodsRes = await worker.fetch(
      new Request(`${tenantOrigin}/platform/login-methods?client_id=${encodeURIComponent(siteA.clientId)}`, {
        method: "GET",
      }),
      prodEnv,
      exec.ctx,
    );
    expect(apiMethodsRes.status).toBe(200);
    expect(dbPrepareCount).toBe(0);

    const apiMethodsAliasRes = await worker.fetch(
      new Request(`${tenantOrigin}/api/platform/login-methods?client_id=${encodeURIComponent(siteA.clientId)}`, {
        method: "GET",
      }),
      prodEnv,
      exec.ctx,
    );
    expect(apiMethodsAliasRes.status).toBe(200);
    expect(dbPrepareCount).toBe(0);

    // 切换 ?oauth_query=SiteB 绝不串用 SiteA 缓存
    const oauthQueryB = encodeURIComponent(`?client_id=${siteB.clientId}&response_type=code`);
    const htmlBRes = await worker.fetch(
      new Request(`${tenantOrigin}/login?oauth_query=${oauthQueryB}`, { method: "GET" }),
      prodEnv,
      exec.ctx,
    );
    await exec.flush();
    expect(htmlBRes.status).toBe(200);
    const htmlB = await htmlBRes.text();
    expect(htmlB).toContain("Beta Cloud");
    expect(htmlB).toContain("--primary:#2563EB");

    // 3) HEAD 请求租户图标复用 GET 键查/写缓存：首次 HEAD 写完整 GET 缓存，二次 GET 命中零查 D1
    dbPrepareCount = 0;
    const headIconRes = await worker.fetch(
      new Request(`${tenantOrigin}/apple-touch-icon.png?client_id=${encodeURIComponent(siteB.clientId)}`, {
        method: "HEAD",
      }),
      prodEnv,
      exec.ctx,
    );
    await exec.flush();
    expect(headIconRes.status).toBe(200);
    expect(dbPrepareCount).toBe(0);
    expect(await headIconRes.text()).toBe("");

    const getIconRes = await worker.fetch(
      new Request(`${tenantOrigin}/apple-touch-icon.png?client_id=${encodeURIComponent(siteB.clientId)}`, {
        method: "GET",
      }),
      prodEnv,
      exec.ctx,
    );
    expect(getIconRes.status).toBe(200);
    expect(dbPrepareCount).toBe(0);
    const iconSvg = await getIconRes.text();
    expect(iconSvg).toContain("<svg");
    expect(iconSvg).toContain("#2563EB");

    // /site.webmanifest 首次写入后，二次 HEAD/GET 均零查 D1
    const firstManifestRes = await worker.fetch(
      new Request(`${tenantOrigin}/site.webmanifest?client_id=${encodeURIComponent(siteB.clientId)}`, {
        method: "GET",
      }),
      prodEnv,
      exec.ctx,
    );
    await exec.flush();
    expect(firstManifestRes.status).toBe(200);
    expect(dbPrepareCount).toBe(0);
    const firstManifest = (await firstManifestRes.json()) as { name: string; theme_color: string };
    expect(firstManifest.name).toBe("Beta Cloud");
    expect(firstManifest.theme_color).toBe("#2563EB");

    const headManifestRes = await worker.fetch(
      new Request(`${tenantOrigin}/site.webmanifest?client_id=${encodeURIComponent(siteB.clientId)}`, {
        method: "HEAD",
      }),
      prodEnv,
      exec.ctx,
    );
    expect(headManifestRes.status).toBe(200);
    expect(dbPrepareCount).toBe(0);
    expect(await headManifestRes.text()).toBe("");

    clearTenantResolverCache();
  });
});

import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode } from "@idp/auth";
import type { BrandingResponseDto, PublicLoginMethodsResponse } from "@idp/contracts";
import type { Env } from "../src/index";
import {
  CookieJar,
  createTestMailSink,
  generatePkce,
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
  const slug = nextId("p3-admin");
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
  expect(enableRes.status).toBe(200);
  const { totpURI } = (await enableRes.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret") ?? "";
  expect(secret.length).toBeGreaterThan(8);

  const verifyRes = await workerFetch(
    baseEnv,
    "/two-factor/verify-totp",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: await generateTotpCode(secret) }),
    },
    user.jar,
  );
  expect(verifyRes.status).toBe(200);

  return { ...user, totpSecret: secret };
}

async function createTenantWithSignup(
  baseEnv: Env,
  admin: AdminActor,
  name: string,
  slug: string,
): Promise<{ tenant: { id: string; slug: string }; defaultPool: { id: string; slug: string } }> {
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
  expect(res.status).toBe(201);
  const data = (await res.json()) as {
    tenant: { id: string; slug: string };
    defaultPool: { id: string; slug: string };
  };

  const patchRes = await workerFetch(
    baseEnv,
    `/platform/pools/${data.defaultPool.id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signupEnabled: true }),
    },
    admin.jar,
  );
  expect(patchRes.status).toBe(200);
  return data;
}

async function bindAndActivateDomain(
  devEnv: Env,
  admin: AdminActor,
  tenantId: string,
  poolId: string,
  hostname: string,
): Promise<{ id: string; hostname: string }> {
  const createRes = await workerFetch(
    devEnv,
    `/platform/tenants/${tenantId}/domains`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostname,
        poolId,
        totpCode: await generateTotpCode(admin.totpSecret),
      }),
    },
    admin.jar,
  );
  expect(createRes.status, `bind domain ${hostname} failed: ${createRes.status}`).toBe(201);
  const { domain } = (await createRes.json()) as { domain: { id: string; hostname: string } };

  const refreshRes = await workerFetch(
    devEnv,
    `/platform/domains/${domain.id}/refresh`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ simulateActive: true }),
    },
    admin.jar,
  );
  expect(refreshRes.status).toBe(200);
  return domain;
}

async function registerVerifiedUserAtOrigin(
  baseEnv: Env,
  origin: string,
  params: { email: string; password: string; name: string },
): Promise<void> {
  const sink = createTestMailSink();
  const envWithMail: Env = { ...baseEnv, MAILER: sink.mailer };
  const signUpRes = await workerFetch(envWithMail, `${origin}/sign-up/email`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      origin,
      "cf-connecting-ip": nextIp(),
    },
    body: JSON.stringify(params),
  });
  expect(signUpRes.status, `sign-up at ${origin} failed: ${signUpRes.status}`).toBe(200);

  const verifyMail = sink.lastFor(params.email);
  expect(verifyMail).toBeDefined();
  const verifyUrl = String(verifyMail!.data.url ?? "");
  expect(verifyUrl).toContain("token=");
  const verifyRes = await workerFetch(envWithMail, verifyUrl, { method: "GET" });
  expect([200, 302]).toContain(verifyRes.status);
}

describe("Phase 3: 自建 UI（loginUiMode=custom）、动态 CORS/Origin 信任源与 Headless OIDC/Account 闭环 (workerd + D1)", () => {
  it("站点 UI 与 CORS 白名单校验：拦截非法/非 HTTPS(prod)/通配符配置，防异常历史 URL 开放重定向与跨池泄露", async () => {
    const devEnv: Env = { ...env, ENVIRONMENT: "dev", PLATFORM_SIGNUP_ENABLED: "true" };
    const prodEnv: Env = { ...env, ENVIRONMENT: "prod", PLATFORM_SIGNUP_ENABLED: "true" };
    const superAdmin = await createSuperAdmin(devEnv);

    const { tenant: tenantA, defaultPool: poolA } = await createTenantWithSignup(
      devEnv,
      superAdmin,
      "Custom Guard A",
      nextId("guard-a"),
    );
    const { tenant: tenantB } = await createTenantWithSignup(
      devEnv,
      superAdmin,
      "Custom Guard B",
      nextId("guard-b"),
    );

    // 1. loginUiMode="custom" 缺 customLoginUrl -> 400
    const missingUrlRes = await workerFetch(
      prodEnv,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenantA.id,
          poolId: poolA.id,
          displayName: "Bad Missing URL",
          redirectUris: ["https://app.example.test/cb"],
          loginUiMode: "custom",
        }),
      },
      superAdmin.jar,
    );
    expect(missingUrlRes.status).toBe(400);

    // 2. prod 下非 HTTPS customLoginUrl -> 400
    const httpInProdRes = await workerFetch(
      prodEnv,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenantA.id,
          poolId: poolA.id,
          displayName: "Bad HTTP Prod",
          redirectUris: ["https://app.example.test/cb"],
          loginUiMode: "custom",
          customLoginUrl: "http://app.example.test/auth/login",
        }),
      },
      superAdmin.jar,
    );
    expect(httpInProdRes.status).toBe(400);

    // 3. 私网/元数据地址或协议相对 URL -> 400
    for (const badUrl of [
      "https://169.254.169.254/login",
      "https://127.0.0.1/login",
      "//evil.example.test/login",
    ]) {
      const badRes = await workerFetch(
        prodEnv,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: tenantA.id,
            poolId: poolA.id,
            displayName: "Bad SSRF URL",
            redirectUris: ["https://app.example.test/cb"],
            loginUiMode: "custom",
            customLoginUrl: badUrl,
          }),
        },
        superAdmin.jar,
      );
      expect(badRes.status, `expected 400 for ${badUrl}`).toBe(400);
    }

    // 4. allowedCorsOrigins 禁止通配符 * 或带路径 -> 400
    for (const badOrigins of [["*"], ["https://*.example.test"], ["https://app.example.test/path"]]) {
      const badCorsRes = await workerFetch(
        prodEnv,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: tenantA.id,
            poolId: poolA.id,
            displayName: "Bad CORS",
            redirectUris: ["https://app.example.test/cb"],
            allowedCorsOrigins: badOrigins,
          }),
        },
        superAdmin.jar,
      );
      expect(badCorsRes.status, `expected 400 for cors ${JSON.stringify(badOrigins)}`).toBe(400);
    }

    // 5. 创建一个合法站点，然后模拟数据库被脏写入恶意 customLoginUrl，验证不会开放重定向（自动降级回托管页）
    const siteRes = await workerFetch(
      devEnv,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenantA.id,
          poolId: poolA.id,
          displayName: "Fallback Safe App",
          redirectUris: ["https://app.example.test/cb"],
          loginUiMode: "custom",
          customLoginUrl: "https://app.example.test/auth/login",
          allowedCorsOrigins: ["https://app.example.test"],
        }),
      },
      superAdmin.jar,
    );
    expect(siteRes.status).toBe(201);
    const { site } = (await siteRes.json()) as { site: { id: string; clientId: string } };

    // 跨池请求池 A 的 client_id -> 403
    const crossPoolBranding = await workerFetch(
      devEnv,
      `/t/${tenantB.slug}/api/platform/branding?client_id=${encodeURIComponent(site.clientId)}`,
    );
    expect(crossPoolBranding.status).toBe(403);

    // 脏写入非法元数据 URL 到 DB，验证公开接口降级为 hosted 且 /oauth2/authorize 绝不跳转到恶意地址
    await devEnv.DB.prepare(`UPDATE "cidTenantSite" SET "customLoginUrl" = ? WHERE "id" = ?`)
      .bind("https://169.254.169.254/phish", site.id)
      .run();

    const safeBrandingRes = await workerFetch(
      prodEnv,
      `/t/${tenantA.slug}/api/platform/branding?client_id=${encodeURIComponent(site.clientId)}`,
    );
    expect(safeBrandingRes.status).toBe(200);
    const safeBranding = (await safeBrandingRes.json()) as BrandingResponseDto;
    expect(safeBranding.ui.mode).toBe("hosted");
    expect(safeBranding.ui.customLoginUrl).toBeNull();

    const { challenge } = await generatePkce();
    const authzRes = await workerFetch(
      prodEnv,
      `/t/${tenantA.slug}/oauth2/authorize?response_type=code&client_id=${encodeURIComponent(site.clientId)}&redirect_uri=${encodeURIComponent("https://app.example.test/cb")}&scope=openid+profile+email&state=st-safe&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256`,
    );
    expect(authzRes.status).toBe(302);
    const location = authzRes.headers.get("location") ?? "";
    expect(location).not.toContain("169.254.169.254");
    expect(location).toContain(`/t/${tenantA.slug}/login`);
  });

  it("完整自建 UI + Headless SDK 闭环：authorize -> 302 customLoginUrl -> CORS 预检 -> sign-in -> /oauth2/continue -> code -> /oauth2/token & /userinfo，及 Account 写放行与管理写阻断", async () => {
    const devEnv: Env = { ...env, ENVIRONMENT: "dev", PLATFORM_SIGNUP_ENABLED: "true" };
    const prodEnv: Env = { ...env, ENVIRONMENT: "prod", PLATFORM_SIGNUP_ENABLED: "true" };
    const superAdmin = await createSuperAdmin(devEnv);

    const suffix = nextId("p3");
    const authHost = `auth-${suffix}.example.test`;
    const authOrigin = `https://${authHost}`;
    const appOrigin = `https://app-${suffix}.example.test`;
    const customLoginUrl = `${appOrigin}/auth/login`;
    const customAccountUrl = `${appOrigin}/account`;
    const callbackUri = `${appOrigin}/auth/callback`;

    const { tenant, defaultPool } = await createTenantWithSignup(
      devEnv,
      superAdmin,
      "Custom UI SaaS",
      nextId("custom-saas"),
    );
    const domain = await bindAndActivateDomain(devEnv, superAdmin, tenant.id, defaultPool.id, authHost);

    // 创建 custom 模式站点并登记白名单 CORS Origin
    const siteRes = await workerFetch(
      prodEnv,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          poolId: defaultPool.id,
          authDomainId: domain.id,
          displayName: "Custom Headless App",
          redirectUris: [callbackUri],
          loginUiMode: "custom",
          customLoginUrl,
          customAccountUrl,
          allowedCorsOrigins: [appOrigin],
        }),
      },
      superAdmin.jar,
    );
    expect(siteRes.status).toBe(201);
    const { site, credentials } = (await siteRes.json()) as {
      site: { id: string; clientId: string };
      credentials: { clientId: string; clientSecret: string };
    };

    // 将站点标记为跳过首次授权确认（避免非核心 consent 交互干扰），并核对公开 branding 与 login-methods 返回 ui.mode="custom"
    await devEnv.DB.prepare(`UPDATE "oauthClient" SET "skipConsent" = 1 WHERE "clientId" = ?`)
      .bind(site.clientId)
      .run();

    // 1. 校验 GET /api/platform/branding 与 GET /platform/login-methods 返回 ui.mode === "custom" 且带精确 CORS 头
    const brandingRes = await workerFetch(
      prodEnv,
      `${authOrigin}/api/platform/branding?client_id=${encodeURIComponent(site.clientId)}`,
      { headers: { origin: appOrigin } },
    );
    expect(brandingRes.status).toBe(200);
    expect(brandingRes.headers.get("access-control-allow-origin")).toBe(appOrigin);
    expect(brandingRes.headers.get("access-control-allow-credentials")).toBe("true");
    expect(brandingRes.headers.get("x-frame-options")).toBeNull();
    const brandingBody = (await brandingRes.json()) as BrandingResponseDto;
    expect(brandingBody.mode).toBe("custom_domain");
    expect(brandingBody.ui.mode).toBe("custom");
    expect(brandingBody.ui.customLoginUrl).toBe(customLoginUrl);
    expect(brandingBody.ui.customAccountUrl).toBe(customAccountUrl);

    const methodsRes = await workerFetch(
      prodEnv,
      `${authOrigin}/platform/login-methods?client_id=${encodeURIComponent(site.clientId)}`,
      { headers: { origin: appOrigin } },
    );
    expect(methodsRes.status).toBe(200);
    const methodsBody = (await methodsRes.json()) as PublicLoginMethodsResponse;
    expect(methodsBody.ui?.mode).toBe("custom");
    expect(methodsBody.ui?.customLoginUrl).toBe(customLoginUrl);

    // 2. 校验 CORS 预检 OPTIONS：登记白名单 Origin 放行 204，未登记 Origin 拒绝 403
    const preflightOk = await workerFetch(prodEnv, `${authOrigin}/oauth2/continue`, {
      method: "OPTIONS",
      headers: {
        origin: appOrigin,
        "access-control-request-method": "POST",
        "access-control-request-headers": "content-type, x-idp-client-id",
      },
    });
    expect(preflightOk.status).toBe(204);
    expect(preflightOk.headers.get("access-control-allow-origin")).toBe(appOrigin);
    expect(preflightOk.headers.get("access-control-allow-credentials")).toBe("true");
    expect((preflightOk.headers.get("access-control-allow-headers") ?? "").toLowerCase()).toContain(
      "x-idp-client-id",
    );

    const preflightDenied = await workerFetch(prodEnv, `${authOrigin}/oauth2/continue`, {
      method: "OPTIONS",
      headers: {
        origin: "https://evil.example.test",
        "access-control-request-method": "POST",
      },
    });
    expect(preflightDenied.status).toBe(403);

    // 3. 注册一位池内端用户（后续以未登录状态发起 /oauth2/authorize）
    const endEmail = `alice-${suffix}@example.com`;
    const endPassword = "StrongUserPassword#2026!";
    await registerVerifiedUserAtOrigin(prodEnv, authOrigin, {
      email: endEmail,
      password: endPassword,
      name: "Alice Headless",
    });

    // 4. 未登录请求 /oauth2/authorize -> 302 重定向到 customLoginUrl 并保留签名 oauth_query
    const { verifier, challenge } = await generatePkce();
    const state = `st-${suffix}`;
    const authzUrl =
      `${authOrigin}/oauth2/authorize?response_type=code` +
      `&client_id=${encodeURIComponent(site.clientId)}` +
      `&redirect_uri=${encodeURIComponent(callbackUri)}` +
      `&scope=${encodeURIComponent("openid profile email")}` +
      `&state=${encodeURIComponent(state)}` +
      `&code_challenge=${encodeURIComponent(challenge)}` +
      `&code_challenge_method=S256`;

    const authzRes = await workerFetch(prodEnv, authzUrl, { method: "GET" });
    expect(authzRes.status).toBe(302);
    const loginRedirect = authzRes.headers.get("location") ?? "";
    expect(loginRedirect.startsWith(`${customLoginUrl}?`)).toBe(true);
    const parsedLoginRedirect = new URL(loginRedirect);
    expect(parsedLoginRedirect.searchParams.get("client_id")).toBe(site.clientId);
    expect(parsedLoginRedirect.searchParams.get("sig")).toBeTruthy();
    const oauthQuery = parsedLoginRedirect.searchParams.get("oauth_query") ?? "";
    expect(oauthQuery).toContain("sig=");

    // 5. 模拟自建登录页在 appOrigin 携带 Origin 调用 POST /sign-in/email 登录获取池 Cookie
    const userJar = new CookieJar();
    const signInRes = await workerFetch(
      prodEnv,
      `${authOrigin}/sign-in/email`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: appOrigin,
          "sec-fetch-site": "same-site",
          "cf-connecting-ip": nextIp(),
        },
        body: JSON.stringify({ email: endEmail, password: endPassword }),
      },
      userJar,
    );
    expect(signInRes.status, `sign-in failed: ${signInRes.status}`).toBe(200);
    expect(signInRes.headers.get("access-control-allow-origin")).toBe(appOrigin);
    expect(userJar.hasAny()).toBe(true);

    // 6. 带 Cookie + Origin 调用 POST /oauth2/continue 完成授权并拿到回调 code
    const continueRes = await workerFetch(
      prodEnv,
      `${authOrigin}/oauth2/continue`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: appOrigin,
          "sec-fetch-site": "same-site",
          "cf-connecting-ip": nextIp(),
        },
        body: JSON.stringify({ oauth_query: oauthQuery }),
      },
      userJar,
    );
    expect([200, 302]).toContain(continueRes.status);
    expect(continueRes.headers.get("access-control-allow-origin")).toBe(appOrigin);

    let callbackTarget = continueRes.headers.get("location") ?? "";
    if (!callbackTarget && continueRes.status === 200) {
      const continueJson = (await continueRes.json()) as { url?: string; redirect?: string };
      callbackTarget = continueJson.url ?? continueJson.redirect ?? "";
    }
    expect(callbackTarget.startsWith(`${callbackUri}?`), `unexpected callbackTarget: ${callbackTarget}`).toBe(
      true,
    );
    const callbackParsed = new URL(callbackTarget);
    expect(callbackParsed.searchParams.get("state")).toBe(state);
    const code = callbackParsed.searchParams.get("code") ?? "";
    expect(code.length).toBeGreaterThan(8);

    // 7. 用授权码 + PKCE 换票并调用 /oauth2/userinfo 验证完整 OIDC 闭环
    const basicAuth = btoa(`${credentials.clientId}:${credentials.clientSecret}`);
    const tokenRes = await workerFetch(prodEnv, `${authOrigin}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basicAuth}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: callbackUri,
        code_verifier: verifier,
      }).toString(),
    });
    expect(tokenRes.status, `token exchange failed: ${tokenRes.status}`).toBe(200);
    const tokenData = (await tokenRes.json()) as { access_token?: string; id_token?: string };
    expect(tokenData.access_token).toBeTruthy();
    expect(tokenData.id_token).toBeTruthy();

    const userInfoRes = await workerFetch(prodEnv, `${authOrigin}/oauth2/userinfo`, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    expect(userInfoRes.status).toBe(200);
    const userInfo = (await userInfoRes.json()) as { sub?: string; email?: string };
    expect(userInfo.sub).toBeTruthy();
    expect(userInfo.email).toBe(endEmail);

    // 8. Account API 写放行验证：同根白名单应用 Origin + same-site 携 Cookie 调 PATCH /platform/account/profile 成功
    const accountWriteOk = await workerFetch(
      prodEnv,
      `${authOrigin}/platform/account/profile`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          origin: appOrigin,
          "sec-fetch-site": "same-site",
          "cf-connecting-ip": nextIp(),
        },
        body: JSON.stringify({ name: "Alice Updated Via Custom UI" }),
      },
      userJar,
    );
    expect(accountWriteOk.status, `account write failed: ${accountWriteOk.status}`).toBe(200);
    expect(accountWriteOk.headers.get("access-control-allow-origin")).toBe(appOrigin);
    const accountBody = (await accountWriteOk.json()) as { updated: boolean; user: { name: string } };
    expect(accountBody.updated).toBe(true);
    expect(accountBody.user.name).toBe("Alice Updated Via Custom UI");

    // 9. 恶意跨站 Origin 调 Account API 写接口仍被拒绝 403
    const accountWriteEvil = await workerFetch(
      prodEnv,
      `${authOrigin}/platform/account/profile`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          origin: "https://evil.example.test",
          "sec-fetch-site": "cross-site",
          "cf-connecting-ip": nextIp(),
        },
        body: JSON.stringify({ name: "Evil Tamper" }),
      },
      userJar,
    );
    expect(accountWriteEvil.status).toBe(403);

    // 10. 管理端写接口（POST /platform/tenants）在应用 Origin 或伪造 Origin 下依然严格 403 阻断
    for (const forgedOrigin of [appOrigin, "https://evil.example.test"]) {
      const adminForged = await workerFetch(
        prodEnv,
        "/platform/tenants",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            origin: forgedOrigin,
            "sec-fetch-site": "cross-site",
          },
          body: JSON.stringify({ name: "Forged Tenant", slug: nextId("forged") }),
        },
        superAdmin.jar,
      );
      expect(adminForged.status, `expected 403 for forged admin origin ${forgedOrigin}`).toBe(403);
    }
  });
});

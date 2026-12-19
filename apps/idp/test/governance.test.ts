import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode, accessControl, platformRoles } from "@idp/auth";
import {
  CookieJar,
  IDP_ORIGIN,
  generatePkce,
  registerVerifyAndSignIn,
  workerFetch,
  type RegisteredUser,
} from "./helpers";

let userSeq = 0;

interface AdminActor extends RegisteredUser {
  totpSecret: string;
}

async function createUser(prefix: string, pathPrefix = ""): Promise<RegisteredUser> {
  userSeq += 1;
  return registerVerifyAndSignIn(
    env,
    {
      email: `${prefix}-${userSeq}-${Date.now()}@example.com`,
      password: "StrongAdminPassword#2026!",
      name: `Test ${prefix} ${userSeq}`,
    },
    undefined,
    pathPrefix,
  );
}

async function enablePoolSignup(poolId: string, adminJar: CookieJar): Promise<void> {
  const res = await workerFetch(
    env,
    `/platform/pools/${poolId}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signupEnabled: true }),
    },
    adminJar,
  );
  expect(res.status, `enable pool signup failed: ${res.status}`).toBe(200);
}

async function promoteAndEnable2fa(
  user: RegisteredUser,
  platformRole?: "super_admin" | "operator" | "auditor",
): Promise<AdminActor> {
  if (platformRole) {
    await env.DB.prepare(`UPDATE "user" SET "role" = ? WHERE "id" = ?`)
      .bind(platformRole, user.userId)
      .run();
  }

  const setupRes = await workerFetch(
    env,
    "/platform/admin/2fa/setup",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    },
    user.jar,
  );
  expect(setupRes.status, `2fa setup failed: ${setupRes.status}`).toBe(200);
  const setupBody = (await setupRes.json()) as { secret: string };

  const code = await generateTotpCode(setupBody.secret);
  const verifyRes = await workerFetch(
    env,
    "/platform/admin/2fa/verify",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    },
    user.jar,
  );
  expect(verifyRes.status, `2fa verify failed: ${verifyRes.status}`).toBe(200);

  return { ...user, totpSecret: setupBody.secret };
}

async function clearStepUp(userId: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM "cidAdminStepUp" WHERE "userId" = ?`).bind(userId).run();
}

async function issueAccessTokenViaAuthCode(params: {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  userJar: CookieJar;
  pathPrefix?: string;
}): Promise<{ status: number; body: Record<string, unknown> }> {
  const pkce = await generatePkce();
  const state = `st_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  const prefix = params.pathPrefix ? params.pathPrefix.replace(/\/+$/, "") : "";
  const authUrl = new URL(`${IDP_ORIGIN}${prefix}/oauth2/authorize`);
  authUrl.searchParams.set("client_id", params.clientId);
  authUrl.searchParams.set("redirect_uri", params.redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid profile email");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", pkce.challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const authRes = await workerFetch(env, authUrl.toString(), { method: "GET" }, params.userJar);
  if (authRes.status !== 302) {
    return {
      status: authRes.status,
      body: (await authRes.json().catch(() => ({}))) as Record<string, unknown>,
    };
  }
  const location = authRes.headers.get("location") ?? "";
  const callbackUrl = new URL(location);
  const code = callbackUrl.searchParams.get("code");
  if (!code) {
    return {
      status: 400,
      body: {
        error: callbackUrl.searchParams.get("error") ?? "no_code",
        location,
      },
    };
  }

  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: params.redirectUri,
    code_verifier: pkce.verifier,
  });
  const basic = btoa(`${params.clientId}:${params.clientSecret}`);
  const tokenRes = await workerFetch(env, `${prefix}/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basic}`,
    },
    body: form.toString(),
  });
  const body = (await tokenRes.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: tokenRes.status, body };
}

describe("P2 Platform Governance API (/platform/*), RBAC, 2FA Step-Up, Audit & 404 (workerd + D1)", () => {
  it("TC-P2-01/03/04/05/06: tenant & site CRUD, confidential-only, 4-field direct write, full-field readback & redirect URI validation", async () => {
    const superAdmin = await promoteAndEnable2fa(await createUser("super"), "super_admin");

    // TC-P2-01: 创建租户成功，重复 slug 返回 409
    const slug = `acme-${Date.now()}`;
    const createTenantRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Acme Academy", slug }),
      },
      superAdmin.jar,
    );
    expect(createTenantRes.status).toBe(201);
    const createdTenant = (await createTenantRes.json()) as {
      tenant: { id: string; slug: string; status: string };
      policy: { subScope: string; silentSso: string };
    };
    expect(createdTenant.tenant.status).toBe("active");
    expect(createdTenant.policy.subScope).toBe("pool");
    expect(createdTenant.policy.silentSso).toBe("off");

    const dupTenantRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Acme Dup", slug }),
      },
      superAdmin.jar,
    );
    expect(dupTenantRes.status).toBe(409);

    // TC-P2-03: 禁止 public client
    const publicClientRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: createdTenant.tenant.id,
          displayName: "Bad Public",
          public: true,
          redirectUris: ["https://bad.acme.example/cb"],
        }),
      },
      superAdmin.jar,
    );
    expect(publicClientRes.status).toBe(400);

    // TC-P2-06: Redirect URI 严格校验
    const badRedirectCases = [
      ["http://plain.acme.example/cb"], // prod 禁止 http
      ["https://*.acme.example/cb"], // 禁止通配符
      ["https://portal.acme.example/cb#frag"], // 禁止 fragment
      ["javascript:alert(1)"], // 禁止 javascript:
      ["https://a.acme.example/cb", "https://b.acme.example/cb"], // pairwise 禁止跨 host
    ];
    for (const redirectUris of badRedirectCases) {
      const badRes = await workerFetch(
        env,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: createdTenant.tenant.id,
            displayName: "Bad Redirect Site",
            redirectUris,
          }),
        },
        superAdmin.jar,
      );
      expect(badRes.status, `expected 400 for ${JSON.stringify(redirectUris)}`).toBe(400);
      const errBody = (await badRes.json()) as { error: string };
      expect(errBody.error).toBe("invalid_redirect_uri");
    }

    // TC-P2-03/04/05: 合法全字段创建站点 + 四字段直写 + 一次性 secret
    const createSiteRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: createdTenant.tenant.id,
          displayName: "Acme Portal",
          domain: "portal.acme.example",
          redirectUris: [
            "https://portal.acme.example/api/auth/callback",
            "https://portal.acme.example/api/auth/callback2",
          ],
          postLogoutRedirectUris: ["https://portal.acme.example/logged-out"],
          backchannelLogoutUri: "https://portal.acme.example/api/auth/backchannel-logout",
          backchannelLogoutSessionRequired: true,
          logoUrl: "https://portal.acme.example/logo.png",
          contactEmail: "ops@acme.example",
          verified: true,
          requireRealEmail: true,
          allowedEmailDomains: ["acme.example"],
          introspectionMode: "enabled",
        }),
      },
      superAdmin.jar,
    );
    expect(createSiteRes.status).toBe(201);
    expect(createSiteRes.headers.get("cache-control")).toContain("no-store");
    const createdSite = (await createSiteRes.json()) as {
      site: {
        id: string;
        clientId: string;
        displayName: string;
        domain: string;
        verified: boolean;
        allowedEmailDomains: string[];
        introspectionMode: string;
        backchannelLogoutUri: string;
      };
      credentials: { clientId: string; clientSecret: string; shownOnce: boolean };
    };
    expect(createdSite.credentials.shownOnce).toBe(true);
    expect(createdSite.credentials.clientSecret.startsWith("cs_")).toBe(true);

    // 验证 D1 oauthClient 四字段直写且仅存哈希（绝不存明文 secret）
    const oauthRow = await env.DB.prepare(
      `SELECT "clientSecret", "subjectType", "enableEndSession", "skipConsent", "requirePKCE"
       FROM "oauthClient" WHERE "clientId" = ?`,
    )
      .bind(createdSite.site.clientId)
      .first<{
        clientSecret: string;
        subjectType: string;
        enableEndSession: number;
        skipConsent: number;
        requirePKCE: number;
      }>();
    expect(oauthRow).toBeTruthy();
    expect(oauthRow!.clientSecret).not.toBe(createdSite.credentials.clientSecret);
    expect(oauthRow!.subjectType).toBe("pairwise");
    expect(oauthRow!.enableEndSession).toBe(1);
    expect(oauthRow!.skipConsent).toBe(1);
    expect(oauthRow!.requirePKCE).toBe(1);

    // 后续 GET 详情全字段一致且绝不返回 clientSecret
    const detailRes = await workerFetch(env, `/platform/sites/${createdSite.site.id}`, {}, superAdmin.jar);
    expect(detailRes.status).toBe(200);
    const detailText = await detailRes.text();
    expect(detailText).not.toContain(createdSite.credentials.clientSecret);
    const detailJson = JSON.parse(detailText) as { site: typeof createdSite.site & { logoUrl: string; contactEmail: string } };
    expect(detailJson.site.displayName).toBe("Acme Portal");
    expect(detailJson.site.domain).toBe("portal.acme.example");
    expect(detailJson.site.logoUrl).toBe("https://portal.acme.example/logo.png");
    expect(detailJson.site.contactEmail).toBe("ops@acme.example");
    expect(detailJson.site.verified).toBe(true);
    expect(detailJson.site.allowedEmailDomains).toEqual(["acme.example"]);
    expect(detailJson.site.introspectionMode).toBe("enabled");
    expect(detailJson.site.backchannelLogoutUri).toBe(
      "https://portal.acme.example/api/auth/backchannel-logout",
    );
  });

  it("TC-P2-02: tenant suspend disables OAuth client, rejects new tokens & makes introspection inactive; resume restores without re-registering", async () => {
    const superAdmin = await promoteAndEnable2fa(await createUser("super-life"), "super_admin");

    const tRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Lifecycle Org", slug: `life-${Date.now()}` }),
      },
      superAdmin.jar,
    );
    const { tenant, defaultPool } = (await tRes.json()) as {
      tenant: { id: string; slug: string };
      defaultPool: { id: string };
    };
    await enablePoolSignup(defaultPool.id, superAdmin.jar);
    const poolPath = `/t/${tenant.slug}`;
    const endUser = await createUser("enduser-life", poolPath);

    const redirectUri = "https://life.example.com/callback";
    const sRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "Life Site",
          redirectUris: [redirectUri],
          introspectionMode: "enabled",
        }),
      },
      superAdmin.jar,
    );
    const { credentials } = (await sRes.json()) as {
      credentials: { clientId: string; clientSecret: string };
    };

    // 活跃状态下换取 token 成功
    const firstToken = await issueAccessTokenViaAuthCode({
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      redirectUri,
      userJar: endUser.jar,
      pathPrefix: poolPath,
    });
    expect(firstToken.status).toBe(200);
    const accessToken = String(firstToken.body.access_token ?? "");
    expect(accessToken.length).toBeGreaterThan(10);

    // 停用租户（高危操作，step-up 在 2FA 刚绑定后有效）
    const suspendRes = await workerFetch(
      env,
      `/platform/tenants/${tenant.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "suspended", reason: "合规停用演练" }),
      },
      superAdmin.jar,
    );
    expect(suspendRes.status).toBe(200);

    // 1. 停用后已有 access_token 经 introspection 变为 inactive (或 client disabled 拒绝)
    const basic = btoa(`${credentials.clientId}:${credentials.clientSecret}`);
    const introRes = await workerFetch(env, `${poolPath}/oauth2/introspect`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({ token: accessToken }).toString(),
    });
    if (introRes.status === 200) {
      const introJson = (await introRes.json()) as { active: boolean };
      expect(introJson.active).toBe(false);
    } else {
      expect(introRes.status).toBeGreaterThanOrEqual(400);
    }

    // 2. 停用后拒签新 token（authorize 或 token 失败）
    const blockedToken = await issueAccessTokenViaAuthCode({
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      redirectUri,
      userJar: endUser.jar,
      pathPrefix: poolPath,
    });
    expect(blockedToken.status).not.toBe(200);

    // 3. 确认已写入 cidEventOutbox
    const outboxRow = await env.DB.prepare(
      `SELECT "eventType", "status" FROM "cidEventOutbox" WHERE "clientId" = ? ORDER BY "createdAt" DESC LIMIT 1`,
    )
      .bind(credentials.clientId)
      .first<{ eventType: string; status: string }>();
    expect(outboxRow?.eventType).toBe("tenant_suspended");
    expect(outboxRow?.status).toBe("pending");

    // 4. 恢复 active 后无需重新注册即可正常授权换 token
    const resumeRes = await workerFetch(
      env,
      `/platform/tenants/${tenant.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "active", reason: "恢复服务" }),
      },
      superAdmin.jar,
    );
    expect(resumeRes.status).toBe(200);

    const resumedToken = await issueAccessTokenViaAuthCode({
      clientId: credentials.clientId,
      clientSecret: credentials.clientSecret,
      redirectUri,
      userJar: endUser.jar,
      pathPrefix: poolPath,
    });
    expect(resumedToken.status).toBe(200);
  });

  it("TC-P2-07/08: non-destructive client_secret rotation overlap window, expiry enforcement & step-up/RBAC guard", async () => {
    const superAdmin = await promoteAndEnable2fa(await createUser("super-rot"), "super_admin");
    const operator = await promoteAndEnable2fa(await createUser("op-rot"), "operator");

    const tRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Rotate Org", slug: `rot-${Date.now()}` }),
      },
      superAdmin.jar,
    );
    const { tenant, defaultPool } = (await tRes.json()) as {
      tenant: { id: string; slug: string };
      defaultPool: { id: string };
    };
    await enablePoolSignup(defaultPool.id, superAdmin.jar);
    const poolPath = `/t/${tenant.slug}`;
    const endUser = await createUser("enduser-rot", poolPath);

    const redirectUri = "https://rotate.example.com/callback";
    const sRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "Rotate Site",
          redirectUris: [redirectUri],
        }),
      },
      superAdmin.jar,
    );
    const { site, credentials } = (await sRes.json()) as {
      site: { id: string };
      credentials: { clientId: string; clientSecret: string };
    };
    const oldSecret = credentials.clientSecret;

    // TC-P2-08: Operator 无权轮换 secret（403）
    const opRotRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/rotate-secret`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overlapHours: 24 }),
      },
      operator.jar,
    );
    expect(opRotRes.status).toBe(403);

    // TC-P2-08: Super Admin 清除 step-up 后调用返回 403 step_up_required
    await clearStepUp(superAdmin.userId);
    const noStepUpRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/rotate-secret`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overlapHours: 24 }),
      },
      superAdmin.jar,
    );
    expect(noStepUpRes.status).toBe(403);
    const noStepUpBody = (await noStepUpRes.json()) as { error: string };
    expect(noStepUpBody.error).toBe("step_up_required");

    // TC-P2-07: 携带有效 TOTP 完成 step-up 并轮换 secret（24h 重叠窗口）
    const totpCode = await generateTotpCode(superAdmin.totpSecret);
    const rotRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/rotate-secret`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overlapHours: 24, totpCode, reason: "季度轮换" }),
      },
      superAdmin.jar,
    );
    expect(rotRes.status).toBe(200);
    const rotBody = (await rotRes.json()) as {
      clientSecret: string;
      overlapExpiresAt: string;
      shownOnce: boolean;
    };
    const newSecret = rotBody.clientSecret;
    expect(newSecret).not.toBe(oldSecret);
    expect(rotBody.overlapExpiresAt).toBeTruthy();

    // 重叠窗口内：旧 secret 仍可换 token
    const oldStillWorks = await issueAccessTokenViaAuthCode({
      clientId: credentials.clientId,
      clientSecret: oldSecret,
      redirectUri,
      userJar: endUser.jar,
      pathPrefix: poolPath,
    });
    expect(oldStillWorks.status).toBe(200);

    // 重叠窗口内：新 secret 也可换 token
    const newWorks = await issueAccessTokenViaAuthCode({
      clientId: credentials.clientId,
      clientSecret: newSecret,
      redirectUri,
      userJar: endUser.jar,
      pathPrefix: poolPath,
    });
    expect(newWorks.status).toBe(200);

    // 模拟重叠窗口到期（将存储串里的过期时间戳调到 1 秒前），旧 secret 立即 401，新 secret 持续 200
    const row = await env.DB.prepare(`SELECT "clientSecret" FROM "oauthClient" WHERE "clientId" = ?`)
      .bind(credentials.clientId)
      .first<{ clientSecret: string }>();
    const expiredStored = row!.clientSecret.replace(/\|\d+$/, `|${Date.now() - 1000}`);
    await env.DB.prepare(`UPDATE "oauthClient" SET "clientSecret" = ? WHERE "clientId" = ?`)
      .bind(expiredStored, credentials.clientId)
      .run();

    const oldExpired = await issueAccessTokenViaAuthCode({
      clientId: credentials.clientId,
      clientSecret: oldSecret,
      redirectUri,
      userJar: endUser.jar,
      pathPrefix: poolPath,
    });
    expect(oldExpired.status).toBe(401);

    const newAfterExpiry = await issueAccessTokenViaAuthCode({
      clientId: credentials.clientId,
      clientSecret: newSecret,
      redirectUri,
      userJar: endUser.jar,
      pathPrefix: poolPath,
    });
    expect(newAfterExpiry.status).toBe(200);
  });

  it("TC-P2-09/10: three-tier policy merge with field sources & guardrails", async () => {
    const policyEnv = {
      ...env,
      PLATFORM_CAPABILITIES: JSON.stringify({ username: true }),
    };
    const superAdmin = await promoteAndEnable2fa(await createUser("super-pol"), "super_admin");

    // 平台开启 email_password + username_password
    const platRes = await workerFetch(
      policyEnv,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "username_password"],
          sessionTtl: 900,
          silentSso: "off",
          subScope: "tenant",
        }),
      },
      superAdmin.jar,
    );
    expect(platRes.status).toBe(200);

    // 建租户并设租户级策略 silentSso=on, subScope=site
    const tRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Policy Tenant", slug: `pol-${Date.now()}` }),
      },
      superAdmin.jar,
    );
    const { tenant } = (await tRes.json()) as { tenant: { id: string } };

    const tpRes = await workerFetch(
      env,
      `/platform/tenants/${tenant.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ silentSso: "on", subScope: "site", sessionTtl: 600 }),
      },
      superAdmin.jar,
    );
    expect(tpRes.status).toBe(200);

    // 建站点不设覆盖 → 继承租户 silentSso=on/subScope=site/sessionTtl=600 与平台 loginMethods
    const sRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "Policy Site",
          redirectUris: ["https://pol.example.com/cb"],
        }),
      },
      superAdmin.jar,
    );
    const { site } = (await sRes.json()) as { site: { id: string } };

    const g1 = await workerFetch(env, `/platform/sites/${site.id}/policy`, {}, superAdmin.jar);
    const p1 = (await g1.json()) as {
      effectivePolicy: {
        silentSso: string;
        subScope: string;
        sessionTtl: number;
        sources: Record<string, string>;
      };
    };
    expect(p1.effectivePolicy.silentSso).toBe("on");
    expect(p1.effectivePolicy.sources.silentSso).toBe("tenant");
    expect(p1.effectivePolicy.subScope).toBe("app");
    expect(p1.effectivePolicy.sources.subScope).toBe("tenant");
    expect(p1.effectivePolicy.sources.loginMethods).toBe("platform");

    // 站点覆盖 silentSso=ask → 来源变为 site，其余保持 tenant
    const spRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ silentSso: "ask", loginMethods: ["email_password"] }),
      },
      superAdmin.jar,
    );
    expect(spRes.status).toBe(200);
    const p2 = (await spRes.json()) as {
      effectivePolicy: { silentSso: string; sources: Record<string, string>; loginMethods: string[] };
    };
    expect(p2.effectivePolicy.silentSso).toBe("ask");
    expect(p2.effectivePolicy.sources.silentSso).toBe("site");
    expect(p2.effectivePolicy.sources.subScope).toBe("tenant");
    expect(p2.effectivePolicy.loginMethods).toEqual(["email_password"]);

    const updateMethods = (path: string, loginMethods: string[] | null) =>
      workerFetch(policyEnv, path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginMethods }),
      }, superAdmin.jar);
    const tenantPath = `/platform/tenants/${tenant.id}/policy`;
    const sitePath = `/platform/sites/${site.id}/policy`;
    // Reject a parent change that would leave this site without a common method.
    expect((await updateMethods(tenantPath, ["username_password"])).status).toBe(400);
    expect((await updateMethods(tenantPath, ["email_password"])).status).toBe(200);
    expect((await updateMethods(sitePath, ["username_password"])).status).toBe(400);
    const inherited = await updateMethods(sitePath, null);
    expect(inherited.status).toBe(200);
    expect(await inherited.json()).toMatchObject({
      effectivePolicy: { loginMethods: ["email_password"], sources: { loginMethods: "tenant" } },
    });

    // TC-P2-10: 禁止关闭最后一个登录方式（400）
    const emptyMethodsRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginMethods: [] }),
      },
      superAdmin.jar,
    );
    expect(emptyMethodsRes.status).toBe(400);

    // TC-P2-10: 禁止开启平台级未开放的登录方式（如 wechat_qr → 403）
    const forbiddenMethodRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginMethods: ["email_password", "wechat_qr"] }),
      },
      superAdmin.jar,
    );
    expect(forbiddenMethodRes.status).toBe(403);
  });

  it("TC-P2-11/12: preview ticket persists in D1, verifies exact config & rejects mismatch or foreign actor", async () => {
    const super1 = await promoteAndEnable2fa(await createUser("super-pv1"), "super_admin");
    const super2 = await promoteAndEnable2fa(await createUser("super-pv2"), "super_admin");

    const tRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Preview Org", slug: `prev-${Date.now()}` }),
      },
      super1.jar,
    );
    const { tenant } = (await tRes.json()) as { tenant: { id: string } };

    const sRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "Preview Site",
          redirectUris: ["https://preview.example.com/callback"],
        }),
      },
      super1.jar,
    );
    const { site } = (await sRes.json()) as { site: { id: string; clientId: string } };

    // 生成预演票据
    const ptRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ redirectUri: "https://preview.example.com/callback" }),
      },
      super1.jar,
    );
    expect(ptRes.status).toBe(201);
    const { ticket } = (await ptRes.json()) as {
      ticket: { id: string; issuer: string; clientId: string; redirectUri: string };
    };

    // TC-P2-12: 其他管理员尝试核验他人票据 → 403
    const foreignRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets/${ticket.id}/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actualConfig: {
            issuer: ticket.issuer,
            clientId: ticket.clientId,
            redirectUri: ticket.redirectUri,
          },
        }),
      },
      super2.jar,
    );
    expect(foreignRes.status).toBe(403);

    // TC-P2-12: 篡改 redirectUri → 400 preview_config_mismatch 并标 failed
    const mismatchRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets/${ticket.id}/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actualConfig: {
            issuer: ticket.issuer,
            clientId: ticket.clientId,
            redirectUri: "https://evil.example.com/callback",
          },
        }),
      },
      super1.jar,
    );
    expect(mismatchRes.status).toBe(400);
    const mismatchBody = (await mismatchRes.json()) as { error: string };
    expect(mismatchBody.error).toBe("preview_config_mismatch");

    // TC-P2-11: 正常一致核验通过并落盘 verified
    const ptRes2 = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      },
      super1.jar,
    );
    const { ticket: ticket2 } = (await ptRes2.json()) as {
      ticket: { id: string; issuer: string; clientId: string; redirectUri: string };
    };
    const okRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets/${ticket2.id}/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actualConfig: {
            issuer: ticket2.issuer,
            clientId: ticket2.clientId,
            redirectUri: ticket2.redirectUri,
          },
        }),
      },
      super1.jar,
    );
    expect(okRes.status).toBe(200);
    const dbRow = await env.DB.prepare(`SELECT "status" FROM "cidPreviewTicket" WHERE "id" = ?`)
      .bind(ticket2.id)
      .first<{ status: string }>();
    expect(dbRow?.status).toBe("verified");
  });

  it("TC-P2-13/14/15/16/17: blind match & daily quota, pairwise user masking, subScope derivation/reverse lookup, & FR-B44 claim Basic Auth API", async () => {
    const superAdmin = await promoteAndEnable2fa(await createUser("super-bm"), "super_admin");
    const siteAdminUser = await createUser("siteadmin-bm");

    // 创建两个租户（Tenant A 下两个站点，Tenant B 下一个站点）
    const tARes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Tenant A", slug: `ta-${Date.now()}` }),
      },
      superAdmin.jar,
    );
    const { tenant: tenantA, defaultPool: poolA } = (await tARes.json()) as {
      tenant: { id: string; slug: string };
      defaultPool: { id: string };
    };
    await enablePoolSignup(poolA.id, superAdmin.jar);
    const endUser = await createUser("enduser-bm", `/t/${tenantA.slug}`);

    const tBRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Tenant B", slug: `tb-${Date.now()}` }),
      },
      superAdmin.jar,
    );
    const { tenant: tenantB } = (await tBRes.json()) as { tenant: { id: string } };

    const sA1Res = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenantA.id,
          displayName: "Site A1",
          redirectUris: ["https://a1.example.com/cb"],
        }),
      },
      superAdmin.jar,
    );
    const sA1 = (await sA1Res.json()) as {
      site: { id: string; clientId: string };
      credentials: { clientId: string; clientSecret: string };
    };

    const sA2Res = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenantA.id,
          displayName: "Site A2",
          redirectUris: ["https://a2.example.com/cb"],
        }),
      },
      superAdmin.jar,
    );
    const sA2 = (await sA2Res.json()) as {
      site: { id: string; clientId: string };
      credentials: { clientId: string; clientSecret: string };
    };

    const sB1Res = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenantB.id,
          displayName: "Site B1",
          redirectUris: ["https://b1.example.com/cb"],
        }),
      },
      superAdmin.jar,
    );
    const sB1 = (await sB1Res.json()) as { site: { id: string } };

    // 授予 siteAdminUser 对 Site A1 的 site_admin 权限并启用 2FA
    const grantRes = await workerFetch(
      env,
      "/platform/admins",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: siteAdminUser.userId,
          role: "site_admin",
          tenantId: tenantA.id,
          siteId: sA1.site.id,
        }),
      },
      superAdmin.jar,
    );
    expect(grantRes.status).toBe(201);
    const siteAdmin = await promoteAndEnable2fa(siteAdminUser);

    // 写入一条端用户对 Site A1 的有效授权记录
    await env.DB.prepare(
      `INSERT INTO "cidSiteGrant" ("id", "siteId", "userId", "status", "grantedAt")
       VALUES (?, ?, ?, 'active', ?)`,
    )
      .bind(`sg_${Date.now()}`, sA1.site.id, endUser.userId, new Date().toISOString())
      .run();

    // TC-P2-16: subScope=tenant 时同租户 A1/A2 派生一致，跨租户 B1 不同
    const subA1 = (await (
      await workerFetch(
        env,
        `/platform/sites/${sA1.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: endUser.userId }),
        },
        superAdmin.jar,
      )
    ).json()) as { sub: string; subScope: string };
    const subA2 = (await (
      await workerFetch(
        env,
        `/platform/sites/${sA2.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: endUser.userId }),
        },
        superAdmin.jar,
      )
    ).json()) as { sub: string };
    const subB1 = (await (
      await workerFetch(
        env,
        `/platform/sites/${sB1.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: endUser.userId }),
        },
        superAdmin.jar,
      )
    ).json()) as { sub: string };
    expect(subA1.subScope).toBe("pool");
    expect(subA1.sub).toBe(subA2.sub);
    expect(subA1.sub).not.toBe(subB1.sub);
    expect(subA1.sub).not.toBe(endUser.userId);

    // 将 Site A2 覆盖为 subScope=site 后，A2 与 A1 派生出不同 sub
    await workerFetch(
      env,
      `/platform/sites/${sA2.site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ subScope: "site" }),
      },
      superAdmin.jar,
    );
    const subA2SiteScope = (await (
      await workerFetch(
        env,
        `/platform/sites/${sA2.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: endUser.userId }),
        },
        superAdmin.jar,
      )
    ).json()) as { sub: string; subScope: string };
    expect(subA2SiteScope.subScope).toBe("app");
    expect(subA2SiteScope.sub).not.toBe(subA1.sub);

    // P0-1 候选集反查 actorSub
    const siteAdminSubRes = (await (
      await workerFetch(
        env,
        `/platform/sites/${sA1.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: siteAdmin.userId }),
        },
        superAdmin.jar,
      )
    ).json()) as { sub: string };
    const revOk = (await (
      await workerFetch(
        env,
        `/platform/sites/${sA1.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ actorSub: siteAdminSubRes.sub }),
        },
        superAdmin.jar,
      )
    ).json()) as { matched: boolean; userId?: string };
    expect(revOk.matched).toBe(true);
    expect(revOk.userId).toBe(siteAdmin.userId);

    const revMiss = (await (
      await workerFetch(
        env,
        `/platform/sites/${sA1.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ actorSub: "non-existent-sub" }),
        },
        superAdmin.jar,
      )
    ).json()) as { matched: boolean };
    expect(revMiss.matched).toBe(false);

    // TC-P2-15: pairwise 站点对 site_admin 列表严格脱敏（无 email/userId）
    const usersRes = await workerFetch(env, `/platform/sites/${sA1.site.id}/users`, {}, siteAdmin.jar);
    expect(usersRes.status).toBe(200);
    const usersBody = (await usersRes.json()) as {
      masked: boolean;
      users: Array<Record<string, unknown>>;
    };
    expect(usersBody.masked).toBe(true);
    expect(usersBody.users.length).toBe(1);
    expect(usersBody.users[0]!.sub).toBe(subA1.sub);
    expect("email" in usersBody.users[0]!).toBe(false);
    expect("userId" in usersBody.users[0]!).toBe(false);

    // TC-P2-13 & TC-P2-14: 盲匹配命中/未命中 + 每日配额限制（配额=2，第 3 次返回 429）
    const quotaEnv = { ...env, BLIND_MATCH_DAILY_QUOTA: "2" };
    const bmHit = await workerFetch(
      quotaEnv,
      `/platform/sites/${sA1.site.id}/blind-match`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifierType: "email", value: endUser.email }),
      },
      siteAdmin.jar,
    );
    expect(bmHit.status).toBe(200);
    const bmHitBody = (await bmHit.json()) as Record<string, unknown>;
    expect(bmHitBody.matched).toBe(true);
    expect(bmHitBody.sub).toBe(subA1.sub);
    expect("email" in bmHitBody).toBe(false);
    expect("userId" in bmHitBody).toBe(false);

    const bmMiss = await workerFetch(
      quotaEnv,
      `/platform/sites/${sA1.site.id}/blind-match`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifierType: "email", value: "nobody@example.com" }),
      },
      siteAdmin.jar,
    );
    expect(bmMiss.status).toBe(200);
    expect(((await bmMiss.json()) as { matched: boolean }).matched).toBe(false);

    const bmQuotaExceeded = await workerFetch(
      quotaEnv,
      `/platform/sites/${sA1.site.id}/blind-match`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifierType: "email", value: endUser.email }),
      },
      siteAdmin.jar,
    );
    expect(bmQuotaExceeded.status).toBe(429);

    // TC-P2-17: FR-B44 Claim 定义与租户 HTTP Basic 读写
    const defWritable = await workerFetch(
      env,
      `/platform/sites/${sA1.site.id}/claims`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          claimName: "campus_tier",
          valueType: "string",
          maxLength: 64,
          tenantWritable: true,
        }),
      },
      superAdmin.jar,
    );
    expect(defWritable.status).toBe(201);

    const defReadonly = await workerFetch(
      env,
      `/platform/sites/${sA1.site.id}/claims`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          claimName: "platform_flag",
          valueType: "boolean",
          tenantWritable: false,
        }),
      },
      superAdmin.jar,
    );
    expect(defReadonly.status).toBe(201);

    const basicA1 = btoa(`${sA1.credentials.clientId}:${sA1.credentials.clientSecret}`);
    const basicA2 = btoa(`${sA2.credentials.clientId}:${sA2.credentials.clientSecret}`);

    // 本站 Basic 写入 tenant_writable claim 成功
    const writeOk = await workerFetch(env, `/platform/sites/${sA1.site.id}/claims`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${basicA1}`,
      },
      body: JSON.stringify({ sub: subA1.sub, claimName: "campus_tier", value: "vip" }),
    });
    expect(writeOk.status).toBe(200);
    expect(((await writeOk.json()) as { source: string }).source).toBe("tenant");

    // 本站 Basic 读回一致
    const readOk = await workerFetch(
      env,
      `/platform/sites/${sA1.site.id}/claims?sub=${encodeURIComponent(subA1.sub)}`,
      { method: "GET", headers: { Authorization: `Basic ${basicA1}` } },
    );
    expect(readOk.status).toBe(200);
    expect(((await readOk.json()) as { claims: Record<string, unknown> }).claims.campus_tier).toBe("vip");

    // 写入不可写 claim → 403
    const writeDenied = await workerFetch(env, `/platform/sites/${sA1.site.id}/claims`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${basicA1}`,
      },
      body: JSON.stringify({ sub: subA1.sub, claimName: "platform_flag", value: true }),
    });
    expect(writeDenied.status).toBe(403);

    // 跨 client Basic 写入 → 403
    const crossClient = await workerFetch(env, `/platform/sites/${sA1.site.id}/claims`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${basicA2}`,
      },
      body: JSON.stringify({ sub: subA1.sub, claimName: "campus_tier", value: "hacked" }),
    });
    expect(crossClient.status).toBe(403);
  });

  it("TC-P2-18/19/20/21/22/23: 4-tier RBAC, composite-key isolation, Origin/Sec-Fetch-Site guard, mandatory 2FA, sanitized cursor audit & official admin/access isolation", async () => {
    const superAdmin = await promoteAndEnable2fa(await createUser("super-sec"), "super_admin");
    const operator = await promoteAndEnable2fa(await createUser("op-sec"), "operator");
    const auditor = await promoteAndEnable2fa(await createUser("aud-sec"), "auditor");
    const unverifiedAdmin = await createUser("no2fa-sec");
    await env.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
      .bind(unverifiedAdmin.userId)
      .run();

    // TC-P2-21: REQUIRE_ADMIN_2FA="true" 时未启用 2FA 的管理员调用写接口返回 403 two_factor_required
    const strict2faEnv: Env = { ...env, REQUIRE_ADMIN_2FA: "true" };
    const no2faRes = await workerFetch(
      strict2faEnv,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "No2FA Org", slug: `no2fa-${Date.now()}` }),
      },
      unverifiedAdmin.jar,
    );
    expect(no2faRes.status).toBe(403);
    expect(((await no2faRes.json()) as { error: string }).error).toBe("two_factor_required");

    // 默认可选 2FA 模式下（未设 REQUIRE_ADMIN_2FA），/platform/me 暴露 requireAdmin2FA=false，普通写操作与高危写操作均可直接放行
    const optMeRes = await workerFetch(env, "/platform/me", {}, unverifiedAdmin.jar);
    expect(optMeRes.status).toBe(200);
    const optMeBody = (await optMeRes.json()) as {
      security: { requireAdmin2FA: boolean; twoFactorEnabled: boolean };
    };
    expect(optMeBody.security.requireAdmin2FA).toBe(false);
    expect(optMeBody.security.twoFactorEnabled).toBe(false);

    const optTenantRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Opt2FA Org", slug: `opt2fa-${Date.now()}` }),
      },
      unverifiedAdmin.jar,
    );
    expect(optTenantRes.status).toBe(201);

    const optPolicyRes = await workerFetch(
      env,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password"],
          sessionTtl: 900,
          silentSso: "off",
          subScope: "pool",
        }),
      },
      unverifiedAdmin.jar,
    );
    expect(optPolicyRes.status).toBe(200);

    // 可选 2FA 模式下显式传入无效 totpCode 仍严格拒绝
    const badCodePolicyRes = await workerFetch(
      env,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password"],
          sessionTtl: 900,
          silentSso: "off",
          subScope: "pool",
          totpCode: "000000",
        }),
      },
      unverifiedAdmin.jar,
    );
    expect(badCodePolicyRes.status).toBe(403);
    expect(((await badCodePolicyRes.json()) as { error: string }).error).toBe("step_up_required");

    // 完成 2FA 绑定后在强制模式下也立即放行
    await promoteAndEnable2fa(unverifiedAdmin);
    const after2faRes = await workerFetch(
      strict2faEnv,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "After2FA Org", slug: `after2fa-${Date.now()}` }),
      },
      unverifiedAdmin.jar,
    );
    expect(after2faRes.status).toBe(201);

    // 创建两个租户及站点用于复合键隔离测试
    const t1 = ((await (
      await workerFetch(
        env,
        "/platform/tenants",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Scope T1", slug: `st1-${Date.now()}` }),
        },
        superAdmin.jar,
      )
    ).json()) as { tenant: { id: string } }).tenant;
    const t2 = ((await (
      await workerFetch(
        env,
        "/platform/tenants",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: "Scope T2", slug: `st2-${Date.now()}` }),
        },
        superAdmin.jar,
      )
    ).json()) as { tenant: { id: string } }).tenant;

    const s1a = ((await (
      await workerFetch(
        env,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: t1.id,
            displayName: "Site 1A",
            redirectUris: ["https://s1a.example.com/cb"],
          }),
        },
        superAdmin.jar,
      )
    ).json()) as { site: { id: string }; credentials: { clientSecret: string } });

    const s1b = ((await (
      await workerFetch(
        env,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: t1.id,
            displayName: "Site 1B",
            redirectUris: ["https://s1b.example.com/cb"],
          }),
        },
        superAdmin.jar,
      )
    ).json()) as { site: { id: string } });

    // TC-P2-18: Operator 可读总览/更新非敏感站点配置，但创建租户 / 改全局角色 返回 403
    expect((await workerFetch(env, "/platform/overview", {}, operator.jar)).status).toBe(200);
    expect(
      (
        await workerFetch(
          env,
          "/platform/tenants",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Op Denied", slug: `opd-${Date.now()}` }),
          },
          operator.jar,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await workerFetch(
          env,
          "/platform/admins",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: auditor.userId, role: "super_admin" }),
          },
          operator.jar,
        )
      ).status,
    ).toBe(403);

    // TC-P2-18: Auditor 可读总览/审计，但任何写操作均 403
    expect((await workerFetch(env, "/platform/overview", {}, auditor.jar)).status).toBe(200);
    expect((await workerFetch(env, "/platform/audit-logs", {}, auditor.jar)).status).toBe(200);
    expect(
      (
        await workerFetch(
          env,
          `/platform/sites/${s1a.site.id}/policy`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ silentSso: "on" }),
          },
          auditor.jar,
        )
      ).status,
    ).toBe(403);

    // TC-P2-19: 复合键越权隔离（tenant_admin 跨租户 403；site_admin 同租户跨站 403）
    const taUser = await createUser("ta-sec");
    const saUser = await createUser("sa-sec");
    await workerFetch(
      env,
      "/platform/admins",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: taUser.userId, role: "tenant_admin", tenantId: t1.id }),
      },
      superAdmin.jar,
    );
    await workerFetch(
      env,
      "/platform/admins",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: saUser.userId,
          role: "site_admin",
          tenantId: t1.id,
          siteId: s1a.site.id,
        }),
      },
      superAdmin.jar,
    );
    const tenantAdmin = await promoteAndEnable2fa(taUser);
    const siteAdmin = await promoteAndEnable2fa(saUser);

    // tenant_admin 可看 T1，跨看/改 T2 均 403
    expect((await workerFetch(env, `/platform/tenants/${t1.id}`, {}, tenantAdmin.jar)).status).toBe(200);
    expect((await workerFetch(env, `/platform/tenants/${t2.id}`, {}, tenantAdmin.jar)).status).toBe(403);
    expect(
      (
        await workerFetch(
          env,
          `/platform/tenants/${t2.id}/policy`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ silentSso: "on" }),
          },
          tenantAdmin.jar,
        )
      ).status,
    ).toBe(403);

    // site_admin 可看/改 S1A，访问同租户另一站 S1B 均 403，改租户策略 / 轮换 secret 均 403
    expect((await workerFetch(env, `/platform/sites/${s1a.site.id}`, {}, siteAdmin.jar)).status).toBe(200);
    expect((await workerFetch(env, `/platform/sites/${s1b.site.id}`, {}, siteAdmin.jar)).status).toBe(403);
    expect(
      (
        await workerFetch(
          env,
          `/platform/sites/${s1b.site.id}/policy`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ silentSso: "ask" }),
          },
          siteAdmin.jar,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await workerFetch(
          env,
          `/platform/sites/${s1a.site.id}/rotate-secret`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ overlapHours: 24 }),
          },
          siteAdmin.jar,
        )
      ).status,
    ).toBe(403);

    // TC-P2-20: 写请求 Origin / Sec-Fetch-Site 校验（跨源、缺失 Origin、cross-site 均 403 invalid_origin 并写审计）
    const crossOriginRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: "https://evil.example.com",
        },
        body: JSON.stringify({ name: "Evil", slug: "evil-slug" }),
      },
      superAdmin.jar,
    );
    expect(crossOriginRes.status).toBe(403);
    expect(((await crossOriginRes.json()) as { error: string }).error).toBe("invalid_origin");

    const crossSiteFetchRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          origin: IDP_ORIGIN,
          "sec-fetch-site": "cross-site",
        },
        body: JSON.stringify({ name: "Evil2", slug: "evil-slug-2" }),
      },
      superAdmin.jar,
    );
    expect(crossSiteFetchRes.status).toBe(403);
    expect(((await crossSiteFetchRes.json()) as { error: string }).error).toBe("invalid_origin");

    // TC-P2-22: 审计日志游标分页稳定、脱敏不含明文 secret、无删除入口
    const page1Res = await workerFetch(env, "/platform/audit-logs?limit=5", {}, superAdmin.jar);
    expect(page1Res.status).toBe(200);
    const page1Text = await page1Res.text();
    expect(page1Text).not.toContain(s1a.credentials.clientSecret);
    const page1 = JSON.parse(page1Text) as {
      items: Array<{ id: string; action: string }>;
      nextCursor: string | null;
      hasMore: boolean;
    };
    expect(page1.items.length).toBe(5);
    expect(page1.hasMore).toBe(true);
    expect(page1.nextCursor).toBeTruthy();

    const page2Res = await workerFetch(
      env,
      `/platform/audit-logs?limit=5&cursor=${encodeURIComponent(page1.nextCursor!)}`,
      {},
      superAdmin.jar,
    );
    expect(page2Res.status).toBe(200);
    const page2 = (await page2Res.json()) as { items: Array<{ id: string }> };
    expect(page2.items.length).toBeGreaterThan(0);
    const p1Ids = new Set(page1.items.map((x) => x.id));
    for (const row of page2.items) {
      expect(p1Ids.has(row.id)).toBe(false);
    }

    // 确认审计日志存在被拒的 origin_check 记录且无删除入口
    const deniedAuditRes = await workerFetch(
      env,
      "/platform/audit-logs?limit=50&result=denied",
      {},
      superAdmin.jar,
    );
    const deniedAudit = (await deniedAuditRes.json()) as { items: Array<{ action: string }> };
    expect(deniedAudit.items.some((i) => i.action === "security.origin_check")).toBe(true);

    const deleteAuditRes = await workerFetch(
      env,
      "/platform/audit-logs",
      { method: "DELETE" },
      superAdmin.jar,
    );
    expect(deleteAuditRes.status).toBe(404);

    // TC-P2-23: 官方 admin + access 插件角色声明生效，危险内置端点仍返回 404
    expect(accessControl).toBeTruthy();
    expect(Object.keys(platformRoles)).toEqual(
      expect.arrayContaining(["super_admin", "operator", "auditor", "tenant_admin", "site_admin"]),
    );
    for (const dangerous of [
      ["POST", "/admin/impersonate-user"],
      ["POST", "/admin/remove-user"],
      ["POST", "/admin/set-role"],
    ] as const) {
      const res = await workerFetch(
        env,
        dangerous[1],
        {
          method: dangerous[0],
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
        superAdmin.jar,
      );
      expect(res.status, `dangerous admin endpoint ${dangerous[1]} must be 404`).toBe(404);
    }
  });

  it("TC-P2-24: missing /admin/assets/* and /assets/* (including case & double-slash variants) return exact 404, while valid admin assets return 200", async () => {
    for (const missing of [
      "/admin/assets/does-not-exist.js",
      "/admin/assets/missing-style.css",
      "/ADMIN/assets/does-not-exist.js",
      "/admin//assets/does-not-exist.js",
      "/assets/does-not-exist.js",
      "/ASSETS/does-not-exist.js",
    ]) {
      const res = await workerFetch(env, missing, { method: "GET" });
      expect(res.status, `expected exact 404 for ${missing}`).toBe(404);
      const body = (await res.json()) as { error: string };
      expect(body.error).toBe("not_found");
    }

    // 读取 /admin/ HTML 中引用的真实 JS 静态资源，验证正常返回 200 + JS MIME + 安全头
    const htmlRes = await workerFetch(env, "/admin/", { method: "GET" });
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    const match = html.match(/src="(\/admin\/assets\/[^"]+\.js)"/);
    expect(match, "admin HTML should reference a built JS asset").toBeTruthy();

    const assetRes = await workerFetch(env, match![1]!, { method: "GET" });
    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("content-type")).toContain("javascript");
    expect(assetRes.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("Hardening: official 2FA login interop (TOTP + backup code), 2FA overwrite guard, explicit bad TOTP rejection, SSRF block, >1000-row SQL audit cursor, M2M rotation overlap & 10-admin cap", async () => {
    // 1. 2FA 互通 + 防未授权覆写 + 加密 backupCodes + 显式错码必拒
    const adminUser = await createUser("super-2fa-interop");
    await env.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
      .bind(adminUser.userId)
      .run();

    const setupRes = await workerFetch(
      env,
      "/platform/admin/2fa/setup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      adminUser.jar,
    );
    expect(setupRes.status).toBe(200);
    const setup = (await setupRes.json()) as { secret: string; backupCodes: string[] };
    expect(setup.backupCodes.length).toBe(8);

    const verifyRes = await workerFetch(
      env,
      "/platform/admin/2fa/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(setup.secret) }),
      },
      adminUser.jar,
    );
    expect(verifyRes.status).toBe(200);

    // 验证 twoFactor.backupCodes 密文落库（不含明文备份码）
    const tfRow = await env.DB.prepare(
      `SELECT "secret", "backupCodes" FROM "twoFactor" WHERE "userId" = ?`,
    )
      .bind(adminUser.userId)
      .first<{ secret: string; backupCodes: string }>();
    expect(tfRow?.backupCodes.includes(setup.backupCodes[0]!)).toBe(false);
    expect(tfRow?.secret.startsWith("idp-aes:")).toBe(false);

    // 清除 step-up 后尝试覆写已启用的 2FA 必须被拒绝（403 step_up_required）
    await clearStepUp(adminUser.userId);
    const overwriteDenied = await workerFetch(
      env,
      "/platform/admin/2fa/setup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      adminUser.jar,
    );
    expect(overwriteDenied.status).toBe(403);
    expect(((await overwriteDenied.json()) as { error: string }).error).toBe("step_up_required");

    // 退出后通过官方 /sign-in/email -> /two-factor/verify-totp 重新登录成功
    const reloginJar1 = new CookieJar();
    const si1 = await workerFetch(
      env,
      "/sign-in/email",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: adminUser.email, password: adminUser.password }),
      },
      reloginJar1,
    );
    expect(si1.status).toBe(200);
    expect(((await si1.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(true);

    const officialTotp = await workerFetch(
      env,
      "/two-factor/verify-totp",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(setup.secret) }),
      },
      reloginJar1,
    );
    expect(officialTotp.status).toBe(200);
    expect((await workerFetch(env, "/platform/me", {}, reloginJar1)).status).toBe(200);

    // 再次通过官方 /two-factor/verify-backup-code 使用一次性备份码重登成功
    const reloginJar2 = new CookieJar();
    const si2 = await workerFetch(
      env,
      "/sign-in/email",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: adminUser.email, password: adminUser.password }),
      },
      reloginJar2,
    );
    expect(si2.status).toBe(200);
    const officialBackup = await workerFetch(
      env,
      "/two-factor/verify-backup-code",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: setup.backupCodes[0]! }),
      },
      reloginJar2,
    );
    expect(officialBackup.status).toBe(200);
    expect((await workerFetch(env, "/platform/me", {}, reloginJar2)).status).toBe(200);

    // 显式传入错误 totpCode 时，即使 5 分钟 step-up 窗口已激活也必须拒绝
    const validStepUp = await workerFetch(
      env,
      "/platform/admin/step-up",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(setup.secret) }),
      },
      reloginJar1,
    );
    expect(validStepUp.status).toBe(200);
    const badTotpEvenActive = await workerFetch(
      env,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionTtl: 900, totpCode: "000000" }),
      },
      reloginJar1,
    );
    expect(badTotpEvenActive.status).toBe(403);
    expect(((await badTotpEvenActive.json()) as { error: string }).error).toBe("step_up_required");

    // 2. SSRF / IPv4-mapped IPv6 / 非法状态拦截 + 停用租户下禁止单独恢复站点
    const tRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Hardening Org", slug: `hard-${Date.now()}` }),
      },
      reloginJar1,
    );
    expect(tRes.status).toBe(201);
    const { tenant, defaultPool: hardPool } = (await tRes.json()) as {
      tenant: { id: string; slug: string };
      defaultPool: { id: string };
    };
    await enablePoolSignup(hardPool.id, reloginJar1);

    for (const ssrfPayload of [
      {
        tenantId: tenant.id,
        displayName: "Bad Mapped IPv6",
        redirectUris: ["https://[::ffff:127.0.0.1]/cb"],
      },
      {
        tenantId: tenant.id,
        displayName: "Bad Metadata Backchannel",
        redirectUris: ["https://ok.example.com/cb"],
        backchannelLogoutUri: "https://169.254.169.254/latest/meta-data",
      },
      {
        tenantId: tenant.id,
        displayName: "Bad Private Backchannel",
        redirectUris: ["https://ok.example.com/cb"],
        backchannelLogoutUri: "https://10.0.0.5/hook",
      },
    ]) {
      const r = await workerFetch(
        env,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(ssrfPayload),
        },
        reloginJar1,
      );
      expect(r.status).toBe(400);
    }

    const okSiteRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "Hardening Site",
          redirectUris: ["https://hard.example.com/cb"],
        }),
      },
      reloginJar1,
    );
    expect(okSiteRes.status).toBe(201);
    const okSite = (await okSiteRes.json()) as {
      site: { id: string; clientId: string };
      credentials: { clientId: string; clientSecret: string };
    };

    // 非法名称 / 非法状态必须返回 400 而非静默忽略
    expect(
      (
        await workerFetch(
          env,
          `/platform/sites/${okSite.site.id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ displayName: "x" }),
          },
          reloginJar1,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await workerFetch(
          env,
          `/platform/sites/${okSite.site.id}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status: "bogus" }),
          },
          reloginJar1,
        )
      ).status,
    ).toBe(400);

    // 3. M2M HTTP Basic 在重叠窗口内新旧密钥均可读写 claims + tenant_admin actorSub 盲匹配 + 失败写审计
    const defRes = await workerFetch(
      env,
      `/platform/sites/${okSite.site.id}/claims`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimName: "tier", valueType: "string", tenantWritable: true }),
      },
      reloginJar1,
    );
    expect(defRes.status).toBe(201);

    const endUser = await createUser("m2m-user", `/t/${tenant.slug}`);
    const taUser = await createUser("m2m-ta");
    await workerFetch(
      env,
      "/platform/admins",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: taUser.userId, role: "tenant_admin", tenantId: tenant.id }),
      },
      reloginJar1,
    );
    await env.DB.prepare(
      `INSERT INTO "cidSiteGrant" ("id", "siteId", "poolId", "userId", "status", "grantedAt") VALUES (?, ?, ?, ?, 'active', ?)`,
    )
      .bind(`sg_m2m_${Date.now()}`, okSite.site.id, hardPool.id, endUser.userId, new Date().toISOString())
      .run();

    const endUserSub = (
      (await (
        await workerFetch(
          env,
          `/platform/sites/${okSite.site.id}/sub-resolve`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: endUser.userId }),
          },
          reloginJar1,
        )
      ).json()) as { sub: string }
    ).sub;
    const taSub = (
      (await (
        await workerFetch(
          env,
          `/platform/sites/${okSite.site.id}/sub-resolve`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: taUser.userId }),
          },
          reloginJar1,
        )
      ).json()) as { sub: string }
    ).sub;

    // 轮换密钥（保留 24h 重叠窗口）
    const rotRes = await workerFetch(
      env,
      `/platform/sites/${okSite.site.id}/rotate-secret`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ overlapHours: 24 }),
      },
      reloginJar1,
    );
    expect(rotRes.status).toBe(200);
    const { clientSecret: newSecret } = (await rotRes.json()) as { clientSecret: string };

    // 重叠窗口内：用旧密钥调 M2M blind-match（tenant_admin actorSub）和 claims 写入均成功
    const oldBasic = btoa(`${okSite.credentials.clientId}:${okSite.credentials.clientSecret}`);
    const newBasic = btoa(`${okSite.credentials.clientId}:${newSecret}`);
    const bmWithOld = await workerFetch(env, `/platform/sites/${okSite.site.id}/blind-match`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${oldBasic}` },
      body: JSON.stringify({
        actorSub: taSub,
        identifierType: "email",
        value: endUser.email,
      }),
    });
    expect(bmWithOld.status).toBe(200);
    expect(((await bmWithOld.json()) as { matched: boolean }).matched).toBe(true);

    const claimWithOld = await workerFetch(env, `/platform/sites/${okSite.site.id}/claims`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${oldBasic}` },
      body: JSON.stringify({ sub: endUserSub, claimName: "tier", value: "gold" }),
    });
    expect(claimWithOld.status).toBe(200);

    // 模拟重叠窗口过期后，旧密钥 M2M 返回 401 并记审计，新密钥继续 200
    const secRow = await env.DB.prepare(
      `SELECT "clientSecret" FROM "oauthClient" WHERE "clientId" = ?`,
    )
      .bind(okSite.site.clientId)
      .first<{ clientSecret: string }>();
    await env.DB.prepare(`UPDATE "oauthClient" SET "clientSecret" = ? WHERE "clientId" = ?`)
      .bind(secRow!.clientSecret.replace(/\|\d+$/, `|${Date.now() - 1000}`), okSite.site.clientId)
      .run();

    expect(
      (
        await workerFetch(env, `/platform/sites/${okSite.site.id}/claims`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", Authorization: `Basic ${oldBasic}` },
          body: JSON.stringify({ sub: endUserSub, claimName: "tier", value: "fail" }),
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await workerFetch(env, `/platform/sites/${okSite.site.id}/claims`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", Authorization: `Basic ${newBasic}` },
          body: JSON.stringify({ sub: endUserSub, claimName: "tier", value: "platinum" }),
        })
      ).status,
    ).toBe(200);

    // 4. 单站管理员 10 人上限保护（含 1 名 tenant_admin，再加 9 名 site_admin 成功，第 11 人 409）
    for (let i = 0; i < 9; i++) {
      const cand = await createUser(`cap-sa-${i}`);
      const r = await workerFetch(
        env,
        "/platform/admins",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            userId: cand.userId,
            role: "site_admin",
            tenantId: tenant.id,
            siteId: okSite.site.id,
          }),
        },
        reloginJar1,
      );
      expect(r.status, `site_admin #${i + 2} should succeed`).toBe(201);
    }
    const eleventh = await createUser("cap-sa-11");
    const capRes = await workerFetch(
      env,
      "/platform/admins",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: eleventh.userId,
          role: "site_admin",
          tenantId: tenant.id,
          siteId: okSite.site.id,
        }),
      },
      reloginJar1,
    );
    expect(capRes.status).toBe(409);

    // 5. 真 D1 SQL 游标分页（超过 1000 条记录后仍能精确过滤与翻页，零截断）
    const oldestTs = new Date(Date.now() - 86_400_000).toISOString();
    await env.DB.prepare(
      `INSERT INTO "cidAuditLog" ("id", "action", "tenantId", "siteId", "targetType", "result", "createdAt")
       VALUES (?, ?, ?, ?, 'site', 'success', ?)`,
    )
      .bind("audit_sql_oldest_001", "sql.cursor.marker", tenant.id, okSite.site.id, oldestTs)
      .run();

    const floodStmts = [];
    const baseMs = Date.now() + 10_000;
    for (let i = 0; i < 1005; i++) {
      floodStmts.push(
        env.DB.prepare(
          `INSERT INTO "cidAuditLog" ("id", "action", "targetType", "result", "createdAt")
           VALUES (?, 'sql.cursor.flood', 'site', 'success', ?)`,
        ).bind(`audit_sql_flood_${String(i).padStart(4, "0")}`, new Date(baseMs + i).toISOString()),
      );
    }
    await env.DB.batch(floodStmts);

    // 按 action 过滤可穿透 >1000 条新记录精准命中最旧记录
    const filteredOld = await workerFetch(
      env,
      `/platform/audit-logs?action=sql.cursor.marker&limit=5`,
      {},
      reloginJar1,
    );
    expect(filteredOld.status).toBe(200);
    const filteredOldBody = (await filteredOld.json()) as { items: Array<{ id: string }> };
    expect(filteredOldBody.items.map((x) => x.id)).toContain("audit_sql_oldest_001");

    // 连续 11 次 limit=100 游标翻页（共 >1005 条）可无重漏翻过第 1000 条边界
    let cursor: string | null = null;
    const seen = new Set<string>();
    let totalFetched = 0;
    for (let pageIdx = 0; pageIdx < 12; pageIdx++) {
      const url = cursor
        ? `/platform/audit-logs?action=sql.cursor.flood&limit=100&cursor=${encodeURIComponent(cursor)}`
        : `/platform/audit-logs?action=sql.cursor.flood&limit=100`;
      const pRes = await workerFetch(env, url, {}, reloginJar1);
      expect(pRes.status).toBe(200);
      const pBody = (await pRes.json()) as {
        items: Array<{ id: string }>;
        nextCursor: string | null;
        hasMore: boolean;
      };
      for (const item of pBody.items) {
        expect(seen.has(item.id)).toBe(false);
        seen.add(item.id);
      }
      totalFetched += pBody.items.length;
      cursor = pBody.nextCursor;
      if (!pBody.hasMore) break;
    }
    expect(totalFetched).toBe(1005);
  });
});

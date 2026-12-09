/**
 * OIDC 令牌自动透出组织身份与站点自定义 Claim（零数据库迁移）集成测试：
 * 1. SiteClaimPolicy 契约规范化与租户/站点策略合并 API（站点显式覆盖租户，均未设默认 false）；
 * 2. 默认关闭开关时 id_token 与 userinfo 不含 org_* 与站点自定义 claim；
 * 3. includeOrgClaims=true：0 组织不注入、1 组织自动注入、多组织未激活仅返 org_ids 不盲猜、
 *    多组织设置 activeOrganizationId 后精准注入、非成员 activeOrganizationId 拒注、跨池零泄漏，
 *    以及 subScope=app 时无需改写 sub 仍正确重签 id_token 并通过 JWKS 验签；
 * 4. includeSiteClaims=true：自定义 claim 注入 id_token 与 userinfo，且无法覆盖 sub/email/org_role 等保留字段。
 */
import { env as baseEnv } from "cloudflare:test";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import { describe, expect, it } from "vitest";
import { generateTotpCode } from "@idp/auth";
import {
  OIDC_RESERVED_CLAIMS,
  normalizeSiteClaimPolicy,
  resolveEffectiveSiteClaimPolicy,
} from "@idp/contracts";
import type { Env } from "../src/index";
import {
  CookieJar,
  IDP_ORIGIN,
  generatePkce,
  registerVerifyAndSignIn,
  workerFetch,
  type RegisteredUser,
} from "./helpers";

function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "dev",
    PLATFORM_CAPABILITIES: JSON.stringify({
      organization: true,
    }),
    ...overrides,
  };
}

async function createSuperAdmin(env: Env, email: string) {
  const admin = await registerVerifyAndSignIn(env, {
    email,
    password: "OidcClaimsAdmin#2026!",
    name: "OIDC Claims Admin",
  });
  await env.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
    .bind(admin.userId)
    .run();

  const setupRes = await workerFetch(
    env,
    "/platform/admin/2fa/setup",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    admin.jar,
  );
  expect(setupRes.status).toBe(200);
  const setup = (await setupRes.json()) as { secret: string };
  const code = await generateTotpCode(setup.secret);
  const verifyRes = await workerFetch(
    env,
    "/platform/admin/2fa/verify",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) },
    admin.jar,
  );
  expect(verifyRes.status).toBe(200);
  return { ...admin, totpSecret: setup.secret };
}

async function createTenantAndSite(
  env: Env,
  admin: Awaited<ReturnType<typeof createSuperAdmin>>,
  params: { tenantSlug: string; siteName: string; redirectUri: string },
) {
  const tenRes = await workerFetch(
    env,
    "/platform/tenants",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: `租户 ${params.tenantSlug}`, slug: params.tenantSlug }),
    },
    admin.jar,
  );
  expect(tenRes.status).toBe(201);
  const { tenant, defaultPool } = (await tenRes.json()) as {
    tenant: { id: string; slug: string };
    defaultPool: { id: string };
  };

  const poolRes = await workerFetch(
    env,
    `/platform/pools/${defaultPool.id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signupEnabled: true }),
    },
    admin.jar,
  );
  expect(poolRes.status).toBe(200);

  const siteRes = await workerFetch(
    env,
    "/platform/sites",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: tenant.id,
        displayName: params.siteName,
        redirectUris: [params.redirectUri],
        subStrategy: "pairwise",
      }),
    },
    admin.jar,
  );
  expect(siteRes.status).toBe(201);
  const { site, credentials } = (await siteRes.json()) as {
    site: { id: string; clientId: string };
    credentials: { clientSecret: string };
  };

  return {
    tenant,
    defaultPool,
    poolPath: `/t/${tenant.slug}`,
    poolIssuer: `${IDP_ORIGIN}/t/${tenant.slug}`,
    site,
    clientSecret: credentials.clientSecret,
    redirectUri: params.redirectUri,
  };
}

async function runOidcAuthFlow(
  env: Env,
  params: {
    poolPath: string;
    poolIssuer: string;
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    user: RegisteredUser;
  },
) {
  const pkce = await generatePkce();
  const state = `st_${crypto.randomUUID().slice(0, 8)}`;
  const nonce = `nc_${crypto.randomUUID().slice(0, 8)}`;
  const authUrl = new URL(`${params.poolIssuer}/oauth2/authorize`);
  authUrl.searchParams.set("client_id", params.clientId);
  authUrl.searchParams.set("redirect_uri", params.redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid profile email");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("nonce", nonce);
  authUrl.searchParams.set("code_challenge", pkce.challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const authRes = await workerFetch(env, authUrl.toString(), { method: "GET" }, params.user.jar);
  expect(authRes.status).toBe(302);
  const cb = new URL(authRes.headers.get("location")!);
  expect(cb.searchParams.get("state")).toBe(state);
  const code = cb.searchParams.get("code")!;
  expect(code).toBeTruthy();

  const basic = btoa(`${params.clientId}:${params.clientSecret}`);
  const tokenRes = await workerFetch(env, `${params.poolPath}/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basic}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: params.redirectUri,
      code_verifier: pkce.verifier,
    }).toString(),
  });
  expect(tokenRes.status).toBe(200);
  const tokenData = (await tokenRes.json()) as { access_token: string; id_token: string };
  expect(tokenData.access_token).toBeTruthy();
  expect(tokenData.id_token).toBeTruthy();

  // 通过当前池 JWKS 验签重签后的 id_token，确保签名、iss、aud 与 nonce 100% 合法
  const jwksRes = await workerFetch(env, `${params.poolPath}/jwks`, { method: "GET" });
  expect(jwksRes.status).toBe(200);
  const jwks = (await jwksRes.json()) as JSONWebKeySet;
  const verified = await jwtVerify(tokenData.id_token, createLocalJWKSet(jwks), {
    issuer: params.poolIssuer,
    audience: params.clientId,
  });
  const idTokenClaims = verified.payload as Record<string, unknown>;
  expect(idTokenClaims.nonce).toBe(nonce);

  // 调用 /oauth2/userinfo
  const uiRes = await workerFetch(env, `${params.poolPath}/oauth2/userinfo`, {
    method: "GET",
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  expect(uiRes.status).toBe(200);
  const userInfo = (await uiRes.json()) as Record<string, unknown>;

  return {
    accessToken: tokenData.access_token,
    idToken: tokenData.id_token,
    idTokenClaims,
    userInfo,
  };
}

describe("OIDC 组织身份与站点自定义 Claim 自动透出（零迁移）", () => {
  it("契约规范化与策略 API 合并：白名单校验、站点覆盖租户、默认全关", async () => {
    expect(normalizeSiteClaimPolicy(null)).toBeNull();
    expect(normalizeSiteClaimPolicy([])).toBeNull();
    expect(normalizeSiteClaimPolicy({})).toBeNull();
    expect(normalizeSiteClaimPolicy({ unknownKey: true, includeOrgClaims: "yes" })).toBeNull();
    expect(normalizeSiteClaimPolicy({ includeOrgClaims: true, extra: 1 })).toEqual({
      includeOrgClaims: true,
    });
    expect(normalizeSiteClaimPolicy({ includeOrgClaims: false, includeSiteClaims: false })).toEqual({
      includeOrgClaims: false,
      includeSiteClaims: false,
    });
    expect(
      resolveEffectiveSiteClaimPolicy({
        tenant: { includeOrgClaims: true, includeSiteClaims: true },
        site: { includeOrgClaims: false },
      }),
    ).toEqual({
      includeOrgClaims: false,
      includeSiteClaims: true,
    });
    for (const key of ["sub", "email", "email_verified", "org_id", "org_slug", "org_name", "org_role", "org_ids"]) {
      expect(OIDC_RESERVED_CLAIMS.has(key)).toBe(true);
    }

    const env = testEnv();
    const admin = await createSuperAdmin(env, "claim-policy-admin@example.com");
    const setup = await createTenantAndSite(env, admin, {
      tenantSlug: "claim-policy-ten",
      siteName: "Claim Policy Site",
      redirectUri: "https://policy-rp.example.com/cb",
    });

    // 默认读取：effectivePolicy.claimPolicy 均为 false
    const initSitePolicyRes = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/policy`,
      { method: "GET" },
      admin.jar,
    );
    expect(initSitePolicyRes.status).toBe(200);
    const initSitePolicy = (await initSitePolicyRes.json()) as {
      effectivePolicy: { claimPolicy: { includeOrgClaims: boolean; includeSiteClaims: boolean } };
    };
    expect(initSitePolicy.effectivePolicy.claimPolicy.includeOrgClaims).toBe(false);
    expect(initSitePolicy.effectivePolicy.claimPolicy.includeSiteClaims).toBe(false);

    // 非法布尔值被拒绝
    const badRes = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimPolicy: { includeOrgClaims: "true" } }),
      },
      admin.jar,
    );
    expect(badRes.status).toBe(400);

    // 租户开启 includeOrgClaims，站点未设置 -> 站点继承 true
    const tenPutRes = await workerFetch(
      env,
      `/platform/tenants/${setup.tenant.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimPolicy: { includeOrgClaims: true, ignored: "x" } }),
      },
      admin.jar,
    );
    expect(tenPutRes.status).toBe(200);
    const tenPutJson = (await tenPutRes.json()) as {
      policy: { claimPolicy?: Record<string, unknown> };
      effectivePolicy: { claimPolicy: Record<string, unknown> };
    };
    expect(tenPutJson.policy.claimPolicy).toEqual({ includeOrgClaims: true });
    expect(tenPutJson.effectivePolicy.claimPolicy).toEqual({
      includeOrgClaims: true,
      includeSiteClaims: false,
    });

    // 站点显式关闭 includeOrgClaims 并开启 includeSiteClaims -> 覆盖租户
    const sitePutRes = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimPolicy: { includeOrgClaims: false, includeSiteClaims: true } }),
      },
      admin.jar,
    );
    expect(sitePutRes.status).toBe(200);
    const sitePutJson = (await sitePutRes.json()) as {
      sitePolicy: { claimPolicy?: Record<string, unknown> };
      effectivePolicy: { claimPolicy: Record<string, unknown> };
    };
    expect(sitePutJson.sitePolicy.claimPolicy).toEqual({
      includeOrgClaims: false,
      includeSiteClaims: true,
    });
    expect(sitePutJson.effectivePolicy.claimPolicy).toEqual({
      includeOrgClaims: false,
      includeSiteClaims: true,
    });

    // 站点置 null -> 恢复继承租户的 includeOrgClaims: true
    const siteResetRes = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimPolicy: null }),
      },
      admin.jar,
    );
    expect(siteResetRes.status).toBe(200);
    const siteResetJson = (await siteResetRes.json()) as {
      effectivePolicy: { claimPolicy: Record<string, unknown> };
    };
    expect(siteResetJson.effectivePolicy.claimPolicy).toEqual({
      includeOrgClaims: true,
      includeSiteClaims: false,
    });
  });

  it("默认关闭开关时 id_token 与 userinfo 不含 org_* 与站点自定义 claim", async () => {
    const env = testEnv();
    const admin = await createSuperAdmin(env, "claim-off-admin@example.com");
    const setup = await createTenantAndSite(env, admin, {
      tenantSlug: "claim-off-ten",
      siteName: "Default Off RP",
      redirectUri: "https://off-rp.example.com/cb",
    });

    const user = await registerVerifyAndSignIn(
      env,
      {
        email: "claim-off-user@example.com",
        password: "ClaimOffUser#2026!",
        name: "Default Off User",
      },
      undefined,
      setup.poolPath,
    );

    // 用户加入组织并写入一条站点自定义 claim
    const orgRes = await workerFetch(
      env,
      `${setup.poolPath}/organization/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "默认关闭测试组织", slug: "off-org" }),
      },
      user.jar,
    );
    expect(orgRes.status).toBe(200);

    await env.DB.prepare(
      `INSERT INTO "cidUserSiteClaim" ("id", "clientId", "userId", "claimName", "valueJson", "source", "updatedAt")
       VALUES (?, ?, ?, ?, ?, 'platform', ?)`,
    )
      .bind(crypto.randomUUID(), setup.site.clientId, user.userId, "plan_tier", JSON.stringify("enterprise"), new Date().toISOString())
      .run();

    const flow = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath,
      poolIssuer: setup.poolIssuer,
      clientId: setup.site.clientId,
      clientSecret: setup.clientSecret,
      redirectUri: setup.redirectUri,
      user,
    });

    for (const bag of [flow.idTokenClaims, flow.userInfo]) {
      expect(bag.org_id).toBeUndefined();
      expect(bag.org_slug).toBeUndefined();
      expect(bag.org_name).toBeUndefined();
      expect(bag.org_role).toBeUndefined();
      expect(bag.org_ids).toBeUndefined();
      expect(bag.plan_tier).toBeUndefined();
    }
  });

  it("includeOrgClaims=true：0 组织不注入、1 组织自动注入（含 subScope=app 重签）、多组织未激活仅返 org_ids、激活后精准注入且跨池零泄漏", async () => {
    const env = testEnv();
    const admin = await createSuperAdmin(env, "claim-org-admin@example.com");
    const setup = await createTenantAndSite(env, admin, {
      tenantSlug: "claim-org-ten",
      siteName: "Org Claims RP",
      redirectUri: "https://org-rp.example.com/cb",
    });

    // 开启站点 includeOrgClaims，并特意设为 subScope=app 验证无需改写 sub 时仍重签 id_token
    const enableRes = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          subScope: "app",
          claimPolicy: { includeOrgClaims: true },
        }),
      },
      admin.jar,
    );
    expect(enableRes.status).toBe(200);

    const user = await registerVerifyAndSignIn(
      env,
      {
        email: "claim-org-user@example.com",
        password: "ClaimOrgUser#2026!",
        name: "Org Claims User",
      },
      undefined,
      setup.poolPath,
    );

    // 注入一条其他用户池的同名 userId 组织记录，确保绝不跨池泄漏
    const foreignOrgId = `foreign_org_${crypto.randomUUID().slice(0, 8)}`;
    await env.DB.prepare(
      `INSERT INTO "organization" ("id", "name", "slug", "createdAt", "poolId") VALUES (?, ?, ?, ?, ?)`,
    )
      .bind(foreignOrgId, "跨池孤立组织", "foreign-pool-org", new Date().toISOString(), "other-pool-id")
      .run();
    await env.DB.prepare(
      `INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt", "poolId") VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(crypto.randomUUID(), foreignOrgId, user.userId, "owner", new Date().toISOString(), "other-pool-id")
      .run();

    // 场景 A：当前池 0 个组织 -> 不注入任何 org_* 字段
    const flow0 = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath,
      poolIssuer: setup.poolIssuer,
      clientId: setup.site.clientId,
      clientSecret: setup.clientSecret,
      redirectUri: setup.redirectUri,
      user,
    });
    for (const bag of [flow0.idTokenClaims, flow0.userInfo]) {
      expect(bag.org_id).toBeUndefined();
      expect(bag.org_slug).toBeUndefined();
      expect(bag.org_name).toBeUndefined();
      expect(bag.org_role).toBeUndefined();
      expect(bag.org_ids).toBeUndefined();
    }

    // 场景 B：当前池 1 个组织 -> 即使清空 session.activeOrganizationId 也确定性自动注入
    const org1Res = await workerFetch(
      env,
      `${setup.poolPath}/organization/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "阿尔法团队", slug: "alpha-team" }),
      },
      user.jar,
    );
    expect(org1Res.status).toBe(200);
    const org1 = (await org1Res.json()) as { id: string; slug: string; name: string };

    await env.DB.prepare(`UPDATE "session" SET "activeOrganizationId" = NULL WHERE "userId" = ?`)
      .bind(user.userId)
      .run();

    const flow1 = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath,
      poolIssuer: setup.poolIssuer,
      clientId: setup.site.clientId,
      clientSecret: setup.clientSecret,
      redirectUri: setup.redirectUri,
      user,
    });
    for (const bag of [flow1.idTokenClaims, flow1.userInfo]) {
      expect(bag.org_id).toBe(org1.id);
      expect(bag.org_slug).toBe("alpha-team");
      expect(bag.org_name).toBe("阿尔法团队");
      expect(bag.org_role).toBe("owner");
      expect(bag.org_ids).toBeUndefined();
    }

    // 场景 C：当前池多个组织 + 未激活（activeOrganizationId = null）-> 仅返 org_ids，绝不盲猜 org_id/org_role
    const org2Res = await workerFetch(
      env,
      `${setup.poolPath}/organization/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "贝塔团队", slug: "beta-team" }),
      },
      user.jar,
    );
    expect(org2Res.status).toBe(200);
    const org2 = (await org2Res.json()) as { id: string; slug: string; name: string };

    const clearActiveRes = await workerFetch(
      env,
      `${setup.poolPath}/organization/set-active`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: null }),
      },
      user.jar,
    );
    expect(clearActiveRes.status).toBe(200);

    const flowMultiUnset = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath,
      poolIssuer: setup.poolIssuer,
      clientId: setup.site.clientId,
      clientSecret: setup.clientSecret,
      redirectUri: setup.redirectUri,
      user,
    });
    for (const bag of [flowMultiUnset.idTokenClaims, flowMultiUnset.userInfo]) {
      expect(bag.org_id).toBeUndefined();
      expect(bag.org_slug).toBeUndefined();
      expect(bag.org_name).toBeUndefined();
      expect(bag.org_role).toBeUndefined();
      expect(Array.isArray(bag.org_ids)).toBe(true);
      expect(new Set(bag.org_ids as string[])).toEqual(new Set([org1.id, org2.id]));
      expect(bag.org_ids as string[]).not.toContain(foreignOrgId);
    }

    // 场景 D：伪造/残留非成员 activeOrganizationId -> 严禁越权注入，仅返 org_ids
    await env.DB.prepare(`UPDATE "session" SET "activeOrganizationId" = ? WHERE "userId" = ?`)
      .bind(foreignOrgId, user.userId)
      .run();
    const flowInvalidActive = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath,
      poolIssuer: setup.poolIssuer,
      clientId: setup.site.clientId,
      clientSecret: setup.clientSecret,
      redirectUri: setup.redirectUri,
      user,
    });
    for (const bag of [flowInvalidActive.idTokenClaims, flowInvalidActive.userInfo]) {
      expect(bag.org_id).toBeUndefined();
      expect(bag.org_role).toBeUndefined();
      expect(new Set(bag.org_ids as string[])).toEqual(new Set([org1.id, org2.id]));
    }

    // 场景 E：多组织下通过 /organization/set-active 激活 org2 -> 精准注入 org2 + org_ids
    const setActiveRes = await workerFetch(
      env,
      `${setup.poolPath}/organization/set-active`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: org2.id }),
      },
      user.jar,
    );
    expect(setActiveRes.status).toBe(200);

    const flowMultiActive = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath,
      poolIssuer: setup.poolIssuer,
      clientId: setup.site.clientId,
      clientSecret: setup.clientSecret,
      redirectUri: setup.redirectUri,
      user,
    });
    for (const bag of [flowMultiActive.idTokenClaims, flowMultiActive.userInfo]) {
      expect(bag.org_id).toBe(org2.id);
      expect(bag.org_slug).toBe("beta-team");
      expect(bag.org_name).toBe("贝塔团队");
      expect(bag.org_role).toBe("owner");
      expect(new Set(bag.org_ids as string[])).toEqual(new Set([org1.id, org2.id]));
    }
  });

  it("includeSiteClaims=true：注入站点自定义 claim 且严禁覆盖 sub/email/org_role 等保留字段", async () => {
    const env = testEnv();
    const admin = await createSuperAdmin(env, "claim-site-admin@example.com");
    const setup = await createTenantAndSite(env, admin, {
      tenantSlug: "claim-site-ten",
      siteName: "Site Claims RP",
      redirectUri: "https://site-claims-rp.example.com/cb",
    });

    // 同时开启 includeOrgClaims 与 includeSiteClaims
    const policyRes = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          claimPolicy: { includeOrgClaims: true, includeSiteClaims: true },
        }),
      },
      admin.jar,
    );
    expect(policyRes.status).toBe(200);

    const user = await registerVerifyAndSignIn(
      env,
      {
        email: "claim-site-user@example.com",
        password: "ClaimSiteUser#2026!",
        name: "Site Claims User",
      },
      undefined,
      setup.poolPath,
    );

    // 创建一个组织以便验证 org_role 不可被站点自定义 claim 篡改
    const orgRes = await workerFetch(
      env,
      `${setup.poolPath}/organization/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "合规组织", slug: "compliance-org" }),
      },
      user.jar,
    );
    expect(orgRes.status).toBe(200);
    const org = (await orgRes.json()) as { id: string };

    // 通过治理 API 定义合法站点 claim，并用首个流程拿到 pairwise sub
    const defTier = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/claims`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimName: "plan_tier", valueType: "string", tenantWritable: true }),
      },
      admin.jar,
    );
    expect(defTier.status).toBe(201);

    const defFlags = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/claims`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimName: "feature_flags", valueType: "string[]", tenantWritable: true }),
      },
      admin.jar,
    );
    expect(defFlags.status).toBe(201);

    const firstFlow = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath,
      poolIssuer: setup.poolIssuer,
      clientId: setup.site.clientId,
      clientSecret: setup.clientSecret,
      redirectUri: setup.redirectUri,
      user,
    });
    const userSub = String(firstFlow.idTokenClaims.sub);

    // 写入合法站点自定义 claim
    const basic = btoa(`${setup.site.clientId}:${setup.clientSecret}`);
    const writeTier = await workerFetch(env, `/platform/sites/${setup.site.id}/claims`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${basic}`,
      },
      body: JSON.stringify({ sub: userSub, claimName: "plan_tier", value: "pro" }),
    });
    expect(writeTier.status).toBe(200);

    const writeFlags = await workerFetch(env, `/platform/sites/${setup.site.id}/claims`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${basic}`,
      },
      body: JSON.stringify({ sub: userSub, claimName: "feature_flags", value: ["sso", "audit"] }),
    });
    expect(writeFlags.status).toBe(200);

    // 模拟数据库直写保留字段企图（sub / email / org_role / iss / user_id），验证运行时强制跳过
    const nowIso = new Date().toISOString();
    for (const [badName, badVal] of [
      ["sub", "hijacked-sub"],
      ["email", "hijacked@evil.example.com"],
      ["org_role", "super_hacker"],
      ["iss", "https://evil.example.com"],
      ["user_id", "hijacked-uid"],
    ] as const) {
      await env.DB.prepare(
        `INSERT INTO "cidUserSiteClaim" ("id", "clientId", "userId", "claimName", "valueJson", "source", "updatedAt")
         VALUES (?, ?, ?, ?, ?, 'platform', ?)`,
      )
        .bind(crypto.randomUUID(), setup.site.clientId, user.userId, badName, JSON.stringify(badVal), nowIso)
        .run();
    }

    const secondFlow = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath,
      poolIssuer: setup.poolIssuer,
      clientId: setup.site.clientId,
      clientSecret: setup.clientSecret,
      redirectUri: setup.redirectUri,
      user,
    });

    for (const bag of [secondFlow.idTokenClaims, secondFlow.userInfo]) {
      // 合法站点自定义 claim 完整透出
      expect(bag.plan_tier).toBe("pro");
      expect(bag.feature_flags).toEqual(["sso", "audit"]);
      // 组织身份正常透出且未被站点 claim 覆盖
      expect(bag.org_id).toBe(org.id);
      expect(bag.org_slug).toBe("compliance-org");
      expect(bag.org_name).toBe("合规组织");
      expect(bag.org_role).toBe("owner");
      // 保留字段未被覆盖
      expect(bag.sub).toBe(userSub);
      expect(bag.email).not.toBe("hijacked@evil.example.com");
      expect(bag.user_id).toBeUndefined();
    }
    expect(secondFlow.idTokenClaims.email).toBeUndefined();
    expect(secondFlow.userInfo.email).toBe("claim-site-user@example.com");
    expect(secondFlow.idTokenClaims.iss).toBe(setup.poolIssuer);

    // 放开 roles：支持登记/写入并随 token & userinfo 透出；同时 PUT 拦截保留字 sub/org_id
    const defRoles = await workerFetch(
      env,
      `/platform/sites/${setup.site.id}/claims`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ claimName: "roles", valueType: "string[]", tenantWritable: true }),
      },
      admin.jar,
    );
    expect(defRoles.status).toBe(201);
    const writeRoles = await workerFetch(env, `/platform/sites/${setup.site.id}/claims`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${basic}` },
      body: JSON.stringify({ sub: userSub, claimName: "roles", value: ["platform:admin"] }),
    });
    expect(writeRoles.status).toBe(200);
    for (const reserved of ["sub", "org_id"]) {
      const denyRes = await workerFetch(env, `/platform/sites/${setup.site.id}/claims`, {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Basic ${basic}` },
        body: JSON.stringify({ sub: userSub, claimName: reserved, value: "x" }),
      });
      expect(denyRes.status).toBe(400);
    }

    // 多组织双设备隔离：设备1注销后残留 Bearer Token 调 /userinfo 仅返 org_ids，绝不串读设备2组织
    const org2R = await workerFetch(
      env,
      `${setup.poolPath}/organization/create`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: "第二组织", slug: "org-two" }) },
      user.jar,
    );
    expect(org2R.status).toBe(200);
    const org2 = (await org2R.json()) as { id: string };
    await workerFetch(
      env,
      `${setup.poolPath}/organization/set-active`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organizationId: org.id }) },
      user.jar,
    );
    const dev1Flow = await runOidcAuthFlow(env, {
      poolPath: setup.poolPath, poolIssuer: setup.poolIssuer, clientId: setup.site.clientId, clientSecret: setup.clientSecret, redirectUri: setup.redirectUri, user,
    });
    expect(dev1Flow.idTokenClaims.roles).toEqual(["platform:admin"]);
    expect(dev1Flow.userInfo.roles).toEqual(["platform:admin"]);
    expect(dev1Flow.userInfo.org_id).toBe(org.id);

    const dev2Jar = new CookieJar();
    const dev2SignIn = await workerFetch(
      env,
      `${setup.poolPath}/sign-in/email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "claim-site-user@example.com", password: "ClaimSiteUser#2026!" }),
      },
      dev2Jar,
    );
    expect(dev2SignIn.status).toBe(200);
    await workerFetch(
      env,
      `${setup.poolPath}/organization/set-active`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ organizationId: org2.id }) },
      dev2Jar,
    );
    // 仅删除设备1会话行（触发 ON DELETE SET NULL 使残留 access_token 的 sessionId=NULL），同时保留设备2活跃会话
    await env.DB.prepare(`DELETE FROM "session" WHERE "userId" = ? AND ("activeOrganizationId" = ? OR "activeOrganizationId" IS NULL)`)
      .bind(user.userId, org.id)
      .run();
    const staleUiRes = await workerFetch(env, `${setup.poolPath}/oauth2/userinfo`, {
      method: "GET",
      headers: { Authorization: `Bearer ${dev1Flow.accessToken}` },
    });
    expect(staleUiRes.status).toBe(200);
    const staleUi = (await staleUiRes.json()) as Record<string, unknown>;
    expect(staleUi.org_id).toBeUndefined();
    expect(staleUi.org_role).toBeUndefined();
    expect(new Set(staleUi.org_ids as string[])).toEqual(new Set([org.id, org2.id]));
  });
});

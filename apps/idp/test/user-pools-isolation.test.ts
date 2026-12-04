import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { createLocalJWKSet, jwtVerify } from "jose";
import { generateTotpCode } from "@idp/auth";
import type { Env } from "../src/index";
import {
  CookieJar,
  IDP_ORIGIN,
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

interface PoolEntity {
  id: string;
  tenantId: string;
  slug: string;
  name: string;
  isDefault: boolean;
  signupEnabled: boolean;
  subScope: string;
}

interface TenantEntity {
  id: string;
  name: string;
  slug: string;
  status: string;
}

interface SiteWithCreds {
  site: { id: string; tenantId: string; poolId?: string | null; clientId: string; displayName: string };
  credentials: { clientId: string; clientSecret: string };
}

function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now()}`;
}

function nextIp(): string {
  seq += 1;
  return `198.51.100.${(seq % 200) + 20}`;
}

/** 面向指定用户池入口（自定义域名或兜底路径）的请求工具，自动设置匹配的 Origin */
async function poolFetch(
  targetEnv: Env,
  baseOrigin: string,
  basePath: string,
  subPath: string,
  init: RequestInit = {},
  jar?: CookieJar,
): Promise<Response> {
  const normalizedBasePath = basePath === "/" ? "" : basePath.replace(/\/+$/, "");
  const fullUrl = subPath.startsWith("http")
    ? subPath
    : `${baseOrigin}${normalizedBasePath}${subPath.startsWith("/") ? subPath : `/${subPath}`}`;
  const headers = new Headers(init.headers);
  if (jar && jar.hasAny() && !headers.has("cookie")) {
    headers.set("cookie", jar.header());
  }
  if (!headers.has("cf-connecting-ip")) {
    headers.set("cf-connecting-ip", "198.51.100.42");
  }
  if (!headers.has("origin") && init.method && init.method !== "GET" && init.method !== "HEAD") {
    headers.set("origin", new URL(fullUrl).origin);
  }
  return workerFetch(targetEnv, fullUrl, { ...init, headers }, jar);
}

/** 在指定用户池入口完成真实注册 -> 邮件验证 -> 登录并获取池隔离 CookieJar */
async function registerVerifyAndSignInInPool(
  baseEnv: Env,
  baseOrigin: string,
  basePath: string,
  params: { email: string; password: string; name: string },
): Promise<RegisteredUser> {
  const sink = createTestMailSink();
  const envWithMailer: Env = { ...baseEnv, MAILER: sink.mailer };
  const jar = new CookieJar();
  const ip = nextIp();

  const signUpRes = await poolFetch(
    envWithMailer,
    baseOrigin,
    basePath,
    "/sign-up/email",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": ip },
      body: JSON.stringify(params),
    },
    jar,
  );
  if (signUpRes.status !== 200) {
    throw new Error(`pool sign-up failed (${signUpRes.status}): ${await signUpRes.text()}`);
  }
  const signUpBody = (await signUpRes.json()) as { user?: { id: string } };
  const userId = signUpBody.user?.id ?? "";

  const verifyMail = sink.lastFor(params.email);
  if (!verifyMail || verifyMail.template !== "verify_email") {
    throw new Error(`expected verify_email mail for ${params.email}`);
  }
  const verifyRes = await poolFetch(
    envWithMailer,
    baseOrigin,
    basePath,
    verifyMail.data.url,
    { method: "GET", headers: { "cf-connecting-ip": ip } },
    jar,
  );
  if (verifyRes.status >= 400) {
    throw new Error(`pool verify-email failed (${verifyRes.status}): ${await verifyRes.text()}`);
  }

  const signInRes = await poolFetch(
    envWithMailer,
    baseOrigin,
    basePath,
    "/sign-in/email",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": ip },
      body: JSON.stringify({ email: params.email, password: params.password }),
    },
    jar,
  );
  if (signInRes.status !== 200) {
    throw new Error(`pool sign-in failed (${signInRes.status}): ${await signInRes.text()}`);
  }

  return { ...params, userId, jar };
}

async function createPlatformUser(prefix: string): Promise<RegisteredUser> {
  return registerVerifyAndSignIn(env as unknown as Env, {
    email: `${nextId(prefix)}@example.com`,
    password: "PlatformUserPass#2026!",
    name: `User ${prefix}`,
  });
}

async function createAdminActor(
  prefix: string,
  platformRole?: "super_admin" | "operator" | "auditor",
): Promise<AdminActor> {
  const user = await createPlatformUser(prefix);
  if (platformRole) {
    await env.DB.prepare(`UPDATE "user" SET "role" = ? WHERE "id" = ?`)
      .bind(platformRole, user.userId)
      .run();
  }
  const setupRes = await workerFetch(
    env as unknown as Env,
    "/platform/admin/2fa/setup",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    user.jar,
  );
  expect(setupRes.status).toBe(200);
  const { secret } = (await setupRes.json()) as { secret: string };
  const code = await generateTotpCode(secret);
  const verifyRes = await workerFetch(
    env as unknown as Env,
    "/platform/admin/2fa/verify",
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

async function createTenantWithDefaultPool(
  superAdmin: AdminActor,
  params: { name: string; slug: string; subScope?: "pool" | "app"; signupEnabled?: boolean },
): Promise<{ tenant: TenantEntity; defaultPool: PoolEntity }> {
  const res = await workerFetch(
    env as unknown as Env,
    "/platform/tenants",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: params.name,
        slug: params.slug,
        subScope: params.subScope ?? "pool",
      }),
    },
    superAdmin.jar,
  );
  expect(res.status, `create tenant failed: ${res.status}`).toBe(201);
  const data = (await res.json()) as { tenant: TenantEntity; defaultPool: PoolEntity };
  let pool = data.defaultPool;

  if (params.signupEnabled === true) {
    const patchRes = await workerFetch(
      env as unknown as Env,
      `/platform/pools/${pool.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signupEnabled: true }),
      },
      superAdmin.jar,
    );
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as { pool: PoolEntity };
    pool = patched.pool;
  }

  return { tenant: data.tenant, defaultPool: pool };
}

async function seedActiveDomain(tenantId: string, poolId: string, hostname: string): Promise<void> {
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO "cidTenantDomain" ("id", "hostname", "tenantId", "poolId", "kind", "status", "createdAt", "updatedAt")
     VALUES (?, ?, ?, ?, 'custom', 'active', ?, ?)`,
  )
    .bind(nextId("dom"), hostname, tenantId, poolId, now, now)
    .run();
}

async function createSiteInPool(
  superAdmin: AdminActor,
  params: {
    tenantId: string;
    poolId: string;
    displayName: string;
    redirectUri: string;
    introspectionMode?: "enabled" | "off";
  },
): Promise<SiteWithCreds> {
  const res = await workerFetch(
    env as unknown as Env,
    "/platform/sites",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: params.tenantId,
        poolId: params.poolId,
        displayName: params.displayName,
        redirectUris: [params.redirectUri],
        subStrategy: "pairwise",
        skipConsent: true,
        introspectionMode: params.introspectionMode ?? "enabled",
      }),
    },
    superAdmin.jar,
  );
  expect(res.status, `create site failed: ${res.status}`).toBe(201);
  return (await res.json()) as SiteWithCreds;
}

async function issueTokensInPool(params: {
  baseOrigin: string;
  basePath: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  userJar: CookieJar;
}): Promise<{ accessToken: string; idToken: string; issuer: string }> {
  const pkce = await generatePkce();
  const state = nextId("st");
  const normalizedBasePath = params.basePath === "/" ? "" : params.basePath.replace(/\/+$/, "");
  const authUrl = new URL(`${params.baseOrigin}${normalizedBasePath}/oauth2/authorize`);
  authUrl.searchParams.set("client_id", params.clientId);
  authUrl.searchParams.set("redirect_uri", params.redirectUri);
  authUrl.searchParams.set("response_type", "code");
  authUrl.searchParams.set("scope", "openid profile email");
  authUrl.searchParams.set("state", state);
  authUrl.searchParams.set("code_challenge", pkce.challenge);
  authUrl.searchParams.set("code_challenge_method", "S256");

  const authRes = await poolFetch(
    env as unknown as Env,
    params.baseOrigin,
    params.basePath,
    authUrl.toString(),
    { method: "GET" },
    params.userJar,
  );
  expect(authRes.status, `authorize expected 302, got ${authRes.status}: ${await authRes.clone().text()}`).toBe(302);
  const location = authRes.headers.get("location") ?? "";
  const code = new URL(location).searchParams.get("code");
  expect(code, `missing authorization code in location=${location}`).toBeTruthy();

  const basic = btoa(`${params.clientId}:${params.clientSecret}`);
  const tokenRes = await poolFetch(
    env as unknown as Env,
    params.baseOrigin,
    params.basePath,
    "/oauth2/token",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code!,
        redirect_uri: params.redirectUri,
        code_verifier: pkce.verifier,
      }).toString(),
    },
  );
  expect(tokenRes.status, `token exchange failed (${tokenRes.status}): ${await tokenRes.clone().text()}`).toBe(200);
  const tokenBody = (await tokenRes.json()) as { access_token?: string; id_token?: string };
  expect(tokenBody.access_token).toBeTruthy();
  expect(tokenBody.id_token).toBeTruthy();

  return {
    accessToken: tokenBody.access_token!,
    idToken: tokenBody.id_token!,
    issuer: `${params.baseOrigin}${normalizedBasePath}`,
  };
}

describe("Phase 1 Gate-A: 多租户多用户池彻底隔离与治理回归（workerd + D1）", () => {
  it("Gate-A (1)~(5) & (7): 跨池同邮箱独立账号、Cookie/Token/JWKS 隔离、跨池 client_id 拒绝、伪造头无效、已有授权禁止换池", async () => {
    const superAdmin = await createAdminActor("gate-a-super", "super_admin");
    const suffix = `${Date.now().toString().slice(-6)}`;

    const tenantASlug = `pool-iso-a-${suffix}`;
    const tenantBSlug = `pool-iso-b-${suffix}`;
    const domainA = `auth-a-${suffix}.example.com`;
    const domainB = `auth-b-${suffix}.example.com`;
    const originA = `https://${domainA}`;
    const originB = `https://${domainB}`;

    const { tenant: tenantA, defaultPool: poolA } = await createTenantWithDefaultPool(superAdmin, {
      name: "Isolation Tenant A",
      slug: tenantASlug,
      subScope: "pool",
      signupEnabled: true,
    });
    const { tenant: tenantB, defaultPool: poolB } = await createTenantWithDefaultPool(superAdmin, {
      name: "Isolation Tenant B",
      slug: tenantBSlug,
      subScope: "pool",
      signupEnabled: true,
    });

    await seedActiveDomain(tenantA.id, poolA.id, domainA);
    await seedActiveDomain(tenantB.id, poolB.id, domainB);

    const siteA = await createSiteInPool(superAdmin, {
      tenantId: tenantA.id,
      poolId: poolA.id,
      displayName: "Pool A App",
      redirectUri: "https://app-a.example.com/callback",
      introspectionMode: "enabled",
    });
    const siteB = await createSiteInPool(superAdmin, {
      tenantId: tenantB.id,
      poolId: poolB.id,
      displayName: "Pool B App",
      redirectUri: "https://app-b.example.com/callback",
      introspectionMode: "enabled",
    });

    // =========================================================================
    // (1) 同邮箱在池 A、池 B 各自注册成功，A 密码登不进 B
    // =========================================================================
    const sharedEmail = `shared-${suffix}@example.com`;
    const passwordA = "PoolAPassword#2026!";
    const passwordB = "PoolBPassword#2026!";

    const userA = await registerVerifyAndSignInInPool(env as unknown as Env, originA, "/", {
      email: sharedEmail,
      password: passwordA,
      name: "Shared User In Pool A",
    });
    const userB = await registerVerifyAndSignInInPool(env as unknown as Env, originB, "/", {
      email: sharedEmail,
      password: passwordB,
      name: "Shared User In Pool B",
    });

    expect(userA.userId).toBeTruthy();
    expect(userB.userId).toBeTruthy();
    expect(userA.userId).not.toBe(userB.userId);

    // A 密码登不进 B
    const wrongPassInB = await poolFetch(env as unknown as Env, originB, "/", "/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": nextIp() },
      body: JSON.stringify({ email: sharedEmail, password: passwordA }),
    });
    expect([400, 401]).toContain(wrongPassInB.status);

    // B 密码登不进 A
    const wrongPassInA = await poolFetch(env as unknown as Env, originA, "/", "/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": nextIp() },
      body: JSON.stringify({ email: sharedEmail, password: passwordB }),
    });
    expect([400, 401]).toContain(wrongPassInA.status);

    // =========================================================================
    // (2) A 的会话 Cookie 在 B 域名及兜底路径（/t/...）下无效
    // =========================================================================
    const sessInA = await poolFetch(
      env as unknown as Env,
      originA,
      "/",
      "/get-session",
      { method: "GET" },
      userA.jar,
    );
    expect(sessInA.status).toBe(200);
    const sessInABody = (await sessInA.json()) as { user?: { id?: string } } | null;
    expect(sessInABody?.user?.id).toBe(userA.userId);

    const sessAInBDomain = await poolFetch(env as unknown as Env, originB, "/", "/get-session", {
      method: "GET",
      headers: { cookie: userA.jar.header() },
    });
    const sessAInBDomainBody = (await sessAInBDomain.json().catch(() => null)) as {
      user?: { id?: string };
      session?: unknown;
    } | null;
    expect(sessAInBDomainBody?.user?.id).toBeFalsy();

    const sessAInBFallback = await poolFetch(
      env as unknown as Env,
      IDP_ORIGIN,
      `/t/${tenantBSlug}`,
      "/get-session",
      {
        method: "GET",
        headers: { cookie: userA.jar.header() },
      },
    );
    const sessAInBFallbackBody = (await sessAInBFallback.json().catch(() => null)) as {
      user?: { id?: string };
      session?: unknown;
    } | null;
    expect(sessAInBFallbackBody?.user?.id).toBeFalsy();

    // =========================================================================
    // (3) A 的 Token 在 B 的 /oauth2/userinfo 和 /oauth2/introspect 上被拒，且两池 /jwks 公钥不同
    // =========================================================================
    const tokensA = await issueTokensInPool({
      baseOrigin: originA,
      basePath: "/",
      clientId: siteA.credentials.clientId,
      clientSecret: siteA.credentials.clientSecret,
      redirectUri: "https://app-a.example.com/callback",
      userJar: userA.jar,
    });
    const tokensB = await issueTokensInPool({
      baseOrigin: originB,
      basePath: "/",
      clientId: siteB.credentials.clientId,
      clientSecret: siteB.credentials.clientSecret,
      redirectUri: "https://app-b.example.com/callback",
      userJar: userB.jar,
    });
    expect(tokensB.accessToken).toBeTruthy();

    // 对照：A 的 token 在 A 的 /oauth2/userinfo 正常返回 200
    const userInfoA = await poolFetch(env as unknown as Env, originA, "/", "/oauth2/userinfo", {
      method: "GET",
      headers: { Authorization: `Bearer ${tokensA.accessToken}` },
    });
    expect(userInfoA.status).toBe(200);

    // A 的 token 在 B 的 /oauth2/userinfo 被拒
    const userInfoAOnB = await poolFetch(env as unknown as Env, originB, "/", "/oauth2/userinfo", {
      method: "GET",
      headers: { Authorization: `Bearer ${tokensA.accessToken}` },
    });
    expect([401, 403]).toContain(userInfoAOnB.status);

    // 对照：A 的 token 在 A 的 /oauth2/introspect 返回 active: true
    const introAOnA = await poolFetch(env as unknown as Env, originA, "/", "/oauth2/introspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${btoa(`${siteA.credentials.clientId}:${siteA.credentials.clientSecret}`)}`,
      },
      body: new URLSearchParams({ token: tokensA.accessToken }).toString(),
    });
    expect(introAOnA.status).toBe(200);
    expect(((await introAOnA.json()) as { active?: boolean }).active).toBe(true);

    // A 的 token 在 B 的 /oauth2/introspect 上被拒（非 200 或 active: false）
    const introAOnB = await poolFetch(env as unknown as Env, originB, "/", "/oauth2/introspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${btoa(`${siteB.credentials.clientId}:${siteB.credentials.clientSecret}`)}`,
      },
      body: new URLSearchParams({ token: tokensA.accessToken }).toString(),
    });
    if (introAOnB.status === 200) {
      const body = (await introAOnB.json()) as { active?: boolean };
      expect(body.active).toBe(false);
    } else {
      expect([400, 401, 403]).toContain(introAOnB.status);
    }

    // 两池 /jwks 公钥不同
    const [jwksARes, jwksBRes] = await Promise.all([
      poolFetch(env as unknown as Env, originA, "/", "/jwks", { method: "GET" }),
      poolFetch(env as unknown as Env, originB, "/", "/jwks", { method: "GET" }),
    ]);
    expect(jwksARes.status).toBe(200);
    expect(jwksBRes.status).toBe(200);
    const jwksA = (await jwksARes.json()) as { keys: Array<{ kid?: string; x?: string; n?: string }> };
    const jwksB = (await jwksBRes.json()) as { keys: Array<{ kid?: string; x?: string; n?: string }> };
    expect(jwksA.keys.length).toBeGreaterThanOrEqual(1);
    expect(jwksB.keys.length).toBeGreaterThanOrEqual(1);
    const kidsA = new Set(jwksA.keys.map((k) => k.kid).filter(Boolean));
    const kidsB = new Set(jwksB.keys.map((k) => k.kid).filter(Boolean));
    for (const kid of kidsA) {
      expect(kidsB.has(kid)).toBe(false);
    }

    // =========================================================================
    // (4) 属于池 A 应用的 client_id 在池 B 域名及兜底路径上请求 /oauth2/authorize 被拒（403）
    // =========================================================================
    const pkceCross = await generatePkce();
    const crossParams = new URLSearchParams({
      client_id: siteA.credentials.clientId,
      redirect_uri: "https://app-a.example.com/callback",
      response_type: "code",
      scope: "openid profile email",
      state: nextId("cross"),
      code_challenge: pkceCross.challenge,
      code_challenge_method: "S256",
    });

    // 4a. 池 B 自定义域名
    const crossAuthDomainB = await poolFetch(
      env as unknown as Env,
      originB,
      "/",
      `/oauth2/authorize?${crossParams.toString()}`,
      { method: "GET" },
      userB.jar,
    );
    expect(crossAuthDomainB.status).toBe(403);

    // 4b. 池 B 兜底路径（/t/:tenantBSlug）
    const userBFallbackJar = new CookieJar();
    const loginBFallback = await poolFetch(
      env as unknown as Env,
      IDP_ORIGIN,
      `/t/${tenantBSlug}`,
      "/sign-in/email",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": nextIp() },
        body: JSON.stringify({ email: sharedEmail, password: passwordB }),
      },
      userBFallbackJar,
    );
    expect(loginBFallback.status).toBe(200);

    const crossAuthFallbackB = await poolFetch(
      env as unknown as Env,
      IDP_ORIGIN,
      `/t/${tenantBSlug}`,
      `/oauth2/authorize?${crossParams.toString()}`,
      { method: "GET" },
      userBFallbackJar,
    );
    expect(crossAuthFallbackB.status).toBe(403);

    // =========================================================================
    // (5) 伪造 x-idp-tenant 请求头或 body 里的 tenantSlug / tenant 无效
    // =========================================================================
    // 5a. 在池 B 域名伪造 x-idp-tenant 与 body.tenantSlug/tenant 指向池 A，仍不能用池 A 密码登录
    const spoofedSignIn = await poolFetch(env as unknown as Env, originB, "/", "/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "cf-connecting-ip": nextIp(),
        "x-idp-tenant": tenantASlug,
        "x-tenant-id": tenantA.id,
      },
      body: JSON.stringify({
        email: sharedEmail,
        password: passwordA,
        tenantSlug: tenantASlug,
        tenant: tenantASlug,
      }),
    });
    expect([400, 401]).toContain(spoofedSignIn.status);

    // 5b. 在池 B 域名伪造 x-idp-tenant 指向池 A 仍无法授权池 A 的 client_id（403）
    const spoofedAuth = await poolFetch(
      env as unknown as Env,
      originB,
      "/",
      `/oauth2/authorize?${crossParams.toString()}`,
      {
        method: "GET",
        headers: {
          "x-idp-tenant": tenantASlug,
          "x-tenant-id": tenantA.id,
        },
      },
      userB.jar,
    );
    expect(spoofedAuth.status).toBe(403);

    // 5c. 池 A 会话伪造 x-idp-tenant 指向池 B 调 /get-session 仍返回池 A 用户
    const spoofedSession = await poolFetch(
      env as unknown as Env,
      originA,
      "/",
      "/get-session",
      {
        method: "GET",
        headers: {
          "x-idp-tenant": tenantBSlug,
          "x-tenant-id": tenantB.id,
        },
      },
      userA.jar,
    );
    expect(spoofedSession.status).toBe(200);
    const spoofedSessBody = (await spoofedSession.json()) as { user?: { id?: string } };
    expect(spoofedSessBody.user?.id).toBe(userA.userId);

    // =========================================================================
    // (7) 应用已有 grant/用户后尝试换 poolId 返回 409
    // =========================================================================
    const createPool2Res = await workerFetch(
      env as unknown as Env,
      `/platform/tenants/${tenantA.id}/pools`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Secondary Pool", slug: `extra-${suffix}` }),
      },
      superAdmin.jar,
    );
    expect(createPool2Res.status).toBe(201);
    const { pool: poolA2 } = (await createPool2Res.json()) as { pool: PoolEntity };

    const reassignRes = await workerFetch(
      env as unknown as Env,
      `/platform/sites/${siteA.site.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ poolId: poolA2.id }),
      },
      superAdmin.jar,
    );
    expect(reassignRes.status).toBe(409);
  });

  it("Gate-A (6): 池 signupEnabled=false 时注册返 403；平台 tenantSelfSignup=false 时租户自助开户返 403", async () => {
    const superAdmin = await createAdminActor("gate-a-signup-adm", "super_admin");
    const suffix = `${Date.now().toString().slice(-6)}`;
    const closedTenantSlug = `closed-reg-${suffix}`;

    // 新建租户默认主池 signupEnabled 为 false
    const { defaultPool } = await createTenantWithDefaultPool(superAdmin, {
      name: "Closed Signup Tenant",
      slug: closedTenantSlug,
      signupEnabled: false,
    });
    expect(defaultPool.signupEnabled).toBe(false);

    // 0. 平台默认池（未开启 PLATFORM_SIGNUP_ENABLED）自主注册返回 403 SIGNUP_DISABLED
    const sink = createTestMailSink();
    const envWithMailer: Env = { ...(env as unknown as Env), MAILER: sink.mailer };
    const blockedPlatformSignUp = await workerFetch(envWithMailer, "/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": nextIp() },
      body: JSON.stringify({
        email: `platform-blocked-${suffix}@example.com`,
        password: "BlockedUserPass#2026!",
        name: "Blocked Platform User",
      }),
    });
    expect(blockedPlatformSignUp.status).toBe(403);
    expect(((await blockedPlatformSignUp.json()) as { code?: string }).code).toBe("SIGNUP_DISABLED");

    // 1. 池 signupEnabled=false 时注册返 403 SIGNUP_DISABLED
    const blockedSignUp = await poolFetch(
      envWithMailer,
      IDP_ORIGIN,
      `/t/${closedTenantSlug}`,
      "/sign-up/email",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": nextIp() },
        body: JSON.stringify({
          email: `blocked-${suffix}@example.com`,
          password: "BlockedUserPass#2026!",
          name: "Blocked User",
        }),
      },
    );
    expect(blockedSignUp.status).toBe(403);
    expect(((await blockedSignUp.json()) as { code?: string }).code).toBe("SIGNUP_DISABLED");

    // 2. 平台默认 tenantSelfSignup=false，普通用户自助开户返 403
    const settingsRes = await workerFetch(
      env as unknown as Env,
      "/platform/settings",
      { method: "GET" },
      superAdmin.jar,
    );
    expect(settingsRes.status).toBe(200);
    const settingsBody = (await settingsRes.json()) as {
      settings: { tenantSelfSignup: boolean };
    };
    expect(settingsBody.settings.tenantSelfSignup).toBe(false);

    const normalUser = await createPlatformUser("self-signup-normal");
    const selfSignupRes = await workerFetch(
      env as unknown as Env,
      "/platform/tenants/self-signup",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Unauthorized Self Tenant",
          slug: `self-blocked-${suffix}`,
        }),
      },
      normalUser.jar,
    );
    expect(selfSignupRes.status).toBe(403);
  });

  it("Gate-A (8): subScope='pool' 时同池两应用 ID Token 里的 sub 与治理接口算出的 sub 完全一致", async () => {
    const superAdmin = await createAdminActor("gate-a-sub-adm", "super_admin");
    const suffix = `${Date.now().toString().slice(-6)}`;
    const tenantSlug = `sub-pool-${suffix}`;
    const hostname = `auth-sub-${suffix}.example.com`;
    const origin = `https://${hostname}`;

    const { tenant, defaultPool } = await createTenantWithDefaultPool(superAdmin, {
      name: "SubScope Pool Tenant",
      slug: tenantSlug,
      subScope: "pool",
      signupEnabled: true,
    });
    await seedActiveDomain(tenant.id, defaultPool.id, hostname);

    // 同一池下两个不同域名的应用
    const app1 = await createSiteInPool(superAdmin, {
      tenantId: tenant.id,
      poolId: defaultPool.id,
      displayName: "Pool Sub App 1",
      redirectUri: "https://sub-app1.example.com/callback",
    });
    const app2 = await createSiteInPool(superAdmin, {
      tenantId: tenant.id,
      poolId: defaultPool.id,
      displayName: "Pool Sub App 2",
      redirectUri: "https://sub-app2.example.com/callback",
    });

    const poolUser = await registerVerifyAndSignInInPool(env as unknown as Env, origin, "/", {
      email: `sub-user-${suffix}@example.com`,
      password: "PoolSubPass#2026!",
      name: "Pool Sub User",
    });

    const tok1 = await issueTokensInPool({
      baseOrigin: origin,
      basePath: "/",
      clientId: app1.credentials.clientId,
      clientSecret: app1.credentials.clientSecret,
      redirectUri: "https://sub-app1.example.com/callback",
      userJar: poolUser.jar,
    });
    const tok2 = await issueTokensInPool({
      baseOrigin: origin,
      basePath: "/",
      clientId: app2.credentials.clientId,
      clientSecret: app2.credentials.clientSecret,
      redirectUri: "https://sub-app2.example.com/callback",
      userJar: poolUser.jar,
    });

    // 通过该池 /jwks 验签两张 ID Token
    const jwksRes = await poolFetch(env as unknown as Env, origin, "/", "/jwks", { method: "GET" });
    expect(jwksRes.status).toBe(200);
    const jwks = (await jwksRes.json()) as { keys: unknown[] };
    const jwkSet = createLocalJWKSet(jwks as never);

    const verified1 = await jwtVerify(tok1.idToken, jwkSet, {
      issuer: origin,
      audience: app1.credentials.clientId,
    });
    const verified2 = await jwtVerify(tok2.idToken, jwkSet, {
      issuer: origin,
      audience: app2.credentials.clientId,
    });

    const idTokenSub1 = verified1.payload.sub;
    const idTokenSub2 = verified2.payload.sub;
    expect(idTokenSub1).toBeTruthy();
    expect(idTokenSub1).toBe(idTokenSub2);
    expect(idTokenSub1).not.toBe(poolUser.userId);

    // 对比治理接口 /platform/sites/:siteId/sub-resolve 算出的 sub
    const [govSub1Res, govSub2Res] = await Promise.all([
      workerFetch(
        env as unknown as Env,
        `/platform/sites/${app1.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: poolUser.userId }),
        },
        superAdmin.jar,
      ),
      workerFetch(
        env as unknown as Env,
        `/platform/sites/${app2.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: poolUser.userId }),
        },
        superAdmin.jar,
      ),
    ]);
    expect(govSub1Res.status).toBe(200);
    expect(govSub2Res.status).toBe(200);
    const govSub1 = (await govSub1Res.json()) as { sub: string; subScope: string };
    const govSub2 = (await govSub2Res.json()) as { sub: string; subScope: string };

    expect(govSub1.sub).toBe(idTokenSub1);
    expect(govSub2.sub).toBe(idTokenSub2);
    expect(govSub1.sub).toBe(govSub2.sub);
  });

  it("Gate-A (9): 租户管理员越权访问其他租户与用户池返回 403", async () => {
    const superAdmin = await createAdminActor("gate-a-rbac-super", "super_admin");
    const suffix = `${Date.now().toString().slice(-6)}`;

    const { tenant: tenantA } = await createTenantWithDefaultPool(superAdmin, {
      name: "RBAC Tenant A",
      slug: `rbac-a-${suffix}`,
    });
    const { tenant: tenantB, defaultPool: poolB } = await createTenantWithDefaultPool(superAdmin, {
      name: "RBAC Tenant B",
      slug: `rbac-b-${suffix}`,
    });

    // 创建租户 A 管理员并授予 tenant_admin + 绑定 2FA
    const tenantAdminAUser = await createPlatformUser("rbac-tadmin-a");
    const grantCode = await generateTotpCode(superAdmin.totpSecret);
    const grantRes = await workerFetch(
      env as unknown as Env,
      "/platform/admins",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: tenantAdminAUser.userId,
          role: "tenant_admin",
          tenantId: tenantA.id,
          reason: "Gate-A 租户管理员越权隔离验收",
          totpCode: grantCode,
        }),
      },
      superAdmin.jar,
    );
    expect(grantRes.status).toBe(201);

    // 为租户 A 管理员绑定 2FA 以确保非因缺 2FA 被拦
    const setup2fa = await workerFetch(
      env as unknown as Env,
      "/platform/admin/2fa/setup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      tenantAdminAUser.jar,
    );
    expect(setup2fa.status).toBe(200);
    const { secret } = (await setup2fa.json()) as { secret: string };
    const verify2fa = await workerFetch(
      env as unknown as Env,
      "/platform/admin/2fa/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(secret) }),
      },
      tenantAdminAUser.jar,
    );
    expect(verify2fa.status).toBe(200);

    // 1. 访问自己租户 A 的用户池列表 -> 200
    const ownPoolsRes = await workerFetch(
      env as unknown as Env,
      `/platform/tenants/${tenantA.id}/pools`,
      { method: "GET" },
      tenantAdminAUser.jar,
    );
    expect(ownPoolsRes.status).toBe(200);

    // 2. 越权读取租户 B 详情 / 用户池列表 / 单个用户池详情 -> 403
    const otherTenantRes = await workerFetch(
      env as unknown as Env,
      `/platform/tenants/${tenantB.id}`,
      { method: "GET" },
      tenantAdminAUser.jar,
    );
    expect(otherTenantRes.status).toBe(403);

    const otherPoolsListRes = await workerFetch(
      env as unknown as Env,
      `/platform/tenants/${tenantB.id}/pools`,
      { method: "GET" },
      tenantAdminAUser.jar,
    );
    expect(otherPoolsListRes.status).toBe(403);

    const otherPoolDetailRes = await workerFetch(
      env as unknown as Env,
      `/platform/pools/${poolB.id}`,
      { method: "GET" },
      tenantAdminAUser.jar,
    );
    expect(otherPoolDetailRes.status).toBe(403);

    // 3. 越权在租户 B 新建用户池 / 修改租户 B 用户池 -> 403
    const otherPoolCreateRes = await workerFetch(
      env as unknown as Env,
      `/platform/tenants/${tenantB.id}/pools`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Illegal Pool", slug: `illegal-${suffix}` }),
      },
      tenantAdminAUser.jar,
    );
    expect(otherPoolCreateRes.status).toBe(403);

    const otherPoolPatchRes = await workerFetch(
      env as unknown as Env,
      `/platform/pools/${poolB.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signupEnabled: true }),
      },
      tenantAdminAUser.jar,
    );
    expect(otherPoolPatchRes.status).toBe(403);
  });
});

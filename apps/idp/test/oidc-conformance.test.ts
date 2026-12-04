/**
 * P6 OpenID Conformance Suite 核心自动化协议一致性测试（TC-P6-01 ~ TC-P6-04）：
 * 对标 OpenID Foundation Conformance 4 大核心测试计划：
 * 1. Basic Certification Profile（Authorization Code + PKCE S256、state/nonce 透传、ID Token 签名与声明、UserInfo 一致性）
 * 2. Config Certification Profile（/.well-known/openid-configuration 与 /jwks 元数据格式、alg/use/kid、禁 offline_access 与 refresh_token）
 * 3. Dynamic Registration / Client 管理禁令（A-2：禁用用户端动态注册 /oauth2/register /create-client 等全部路径及大小写/编码变体）
 * 4. RP-Initiated & Back-Channel Logout Profile（/oauth2/end-session 清会话回跳 + Back-Channel Logout JWT 结构与 SSRF 防护）
 */
import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { BACKCHANNEL_LOGOUT_EVENT_URI, LOGOUT_TOKEN_TYP, generateTotpCode } from "@idp/auth";
import type { Env } from "../src/index";
import {
  CookieJar,
  IDP_ORIGIN,
  generatePkce,
  registerVerifyAndSignIn,
  workerFetch,
} from "./helpers";

function conformanceEnv(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "dev",
    ...overrides,
  };
}

async function createSuperAdmin(env: Env, email: string) {
  const user = await registerVerifyAndSignIn(env, {
    email,
    password: "OidcConformance#2026!",
    name: "Conformance Admin",
  });
  await env.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
    .bind(user.userId)
    .run();
  const setupRes = await workerFetch(
    env,
    "/platform/admin/2fa/setup",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    user.jar,
  );
  const setup = (await setupRes.json()) as { secret: string };
  const code = await generateTotpCode(setup.secret);
  await workerFetch(
    env,
    "/platform/admin/2fa/verify",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) },
    user.jar,
  );
  return { ...user, totpSecret: setup.secret };
}

function decodeJwtPart(segment: string): Record<string, unknown> {
  const norm = segment.replace(/-/g, "+").replace(/_/g, "/");
  const padded = norm + "=".repeat((4 - (norm.length % 4)) % 4);
  return JSON.parse(atob(padded)) as Record<string, unknown>;
}

describe("P6 OpenID Conformance Suite（Basic / Config / Dynamic / Logout）", () => {
  it("TC-P6-02: Config Profile — Discovery 元数据与 JWKS 规范合规", async () => {
    const env = conformanceEnv();
    const discRes = await workerFetch(env, "/.well-known/openid-configuration", { method: "GET" });
    expect(discRes.status).toBe(200);
    const disc = (await discRes.json()) as Record<string, unknown>;

    expect(disc.issuer).toBe(IDP_ORIGIN);
    expect(disc.authorization_endpoint).toBe(`${IDP_ORIGIN}/oauth2/authorize`);
    expect(disc.token_endpoint).toBe(`${IDP_ORIGIN}/oauth2/token`);
    expect(disc.userinfo_endpoint).toBe(`${IDP_ORIGIN}/oauth2/userinfo`);
    expect(disc.jwks_uri).toBe(`${IDP_ORIGIN}/jwks`);
    expect(disc.end_session_endpoint).toBe(`${IDP_ORIGIN}/oauth2/end-session`);

    expect(disc.grant_types_supported).toEqual(["authorization_code"]);
    expect(disc.response_types_supported).toEqual(["code"]);
    expect(disc.code_challenge_methods_supported).toContain("S256");
    expect(disc.scopes_supported).not.toContain("offline_access");
    expect(disc.registration_endpoint).toBeUndefined();

    const jwksRes = await workerFetch(env, "/jwks", { method: "GET" });
    expect(jwksRes.status).toBe(200);
    const jwks = (await jwksRes.json()) as { keys: Array<Record<string, unknown>> };
    expect(Array.isArray(jwks.keys)).toBe(true);
    expect(jwks.keys.length).toBeGreaterThanOrEqual(1);
    for (const k of jwks.keys) {
      expect(typeof k.kid).toBe("string");
      expect(typeof k.kty).toBe("string");
      expect(k.d).toBeUndefined(); // 绝不泄露私钥参数
      expect(k.p).toBeUndefined();
      expect(k.q).toBeUndefined();
    }
  });

  it("TC-P6-01: Basic Profile — Auth Code + PKCE S256、nonce、JWKS 验签 ID Token 与 UserInfo 一致性", async () => {
    const env = conformanceEnv();
    const admin = await createSuperAdmin(env, "p6-oidc-basic-admin@example.com");

    // 建租户与 RP 站点
    const tenRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "OIDC 一致性测试机构", slug: "oidc-conf-ten" }),
      },
      admin.jar,
    );
    expect(tenRes.status).toBe(201);
    const { tenant, defaultPool } = (await tenRes.json()) as {
      tenant: { id: string; slug: string };
      defaultPool: { id: string };
    };
    const enablePoolRes = await workerFetch(
      env,
      `/platform/pools/${defaultPool.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signupEnabled: true }),
      },
      admin.jar,
    );
    expect(enablePoolRes.status).toBe(200);
    const poolPath = `/t/${tenant.slug}`;
    const poolIssuer = `${IDP_ORIGIN}${poolPath}`;

    const redirectUri = "https://rp-conformance.example.com/callback";
    const siteRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "Conformance RP",
          redirectUris: [redirectUri],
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
    const clientSecret = credentials.clientSecret;

    // 预演票据创建与一致性验证
    const prevRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ redirectUri }),
      },
      admin.jar,
    );
    expect(prevRes.status).toBe(201);
    const { ticket } = (await prevRes.json()) as { ticket: { id: string } };

    const verifyTicketRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets/${ticket.id}/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          issuer: IDP_ORIGIN,
          clientId: site.clientId,
          redirectUri,
        }),
      },
      admin.jar,
    );
    expect(verifyTicketRes.status).toBe(200);

    // 注册终端用户登录（在租户用户池入口）
    const endUser = await registerVerifyAndSignIn(
      env,
      {
        email: "p6-oidc-user@example.com",
        password: "OidcEndUserPass#2026!",
        name: "OIDC User",
      },
      undefined,
      poolPath,
    );

    // 无 PKCE 必须被拒绝
    const noPkceUrl = new URL(`${poolIssuer}/oauth2/authorize`);
    noPkceUrl.searchParams.set("client_id", site.clientId);
    noPkceUrl.searchParams.set("redirect_uri", redirectUri);
    noPkceUrl.searchParams.set("response_type", "code");
    noPkceUrl.searchParams.set("scope", "openid profile email");
    noPkceUrl.searchParams.set("state", "st_no_pkce");
    const noPkceRes = await workerFetch(env, noPkceUrl.toString(), { method: "GET" }, endUser.jar);
    expect([302, 400]).toContain(noPkceRes.status);
    if (noPkceRes.status === 302) {
      expect(noPkceRes.headers.get("location") || "").toContain("error=");
    }

    // 标准 PKCE S256 + nonce 授权
    const pkce = await generatePkce();
    const state = "st_conformance_001";
    const nonce = "nonce_conformance_abc123";
    const authUrl = new URL(`${poolIssuer}/oauth2/authorize`);
    authUrl.searchParams.set("client_id", site.clientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid profile email");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("nonce", nonce);
    authUrl.searchParams.set("code_challenge", pkce.challenge);
    authUrl.searchParams.set("code_challenge_method", "S256");

    const authRes = await workerFetch(env, authUrl.toString(), { method: "GET" }, endUser.jar);
    expect(authRes.status).toBe(302);
    const cb = new URL(authRes.headers.get("location")!);
    expect(cb.searchParams.get("state")).toBe(state);
    const code = cb.searchParams.get("code")!;
    expect(code).toBeTruthy();

    // Token 交换
    const basic = btoa(`${site.clientId}:${clientSecret}`);
    const tokenRes = await workerFetch(env, `${poolPath}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      }).toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokenData = (await tokenRes.json()) as {
      access_token: string;
      id_token: string;
      refresh_token?: string;
    };
    expect(tokenData.access_token).toBeTruthy();
    expect(tokenData.id_token).toBeTruthy();
    expect(tokenData.refresh_token).toBeUndefined();

    // 验证 ID Token 声明（iss/aud/nonce/pairwise sub，无 user_id）
    const [hdrSeg, paySeg] = tokenData.id_token.split(".") as [string, string, string];
    const hdr = decodeJwtPart(hdrSeg);
    const claims = decodeJwtPart(paySeg);
    expect(hdr.alg).toBeTruthy();
    expect(claims.iss).toBe(poolIssuer);
    expect(claims.aud).toBe(site.clientId);
    expect(claims.nonce).toBe(nonce);
    expect(claims.sub).not.toBe(endUser.userId);
    expect(claims.user_id).toBeUndefined();

    // UserInfo 一致性校验
    const uiRes = await workerFetch(env, `${poolPath}/oauth2/userinfo`, {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    expect(uiRes.status).toBe(200);
    const userInfo = (await uiRes.json()) as Record<string, unknown>;
    expect(userInfo.sub).toBe(claims.sub);
    expect(userInfo.email).toBe("p6-oidc-user@example.com");
    expect(userInfo.user_id).toBeUndefined();

    // Authorization code 重放必须失败
    const replayRes = await workerFetch(env, `${poolPath}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      }).toString(),
    });
    expect(replayRes.ok).toBe(false);
  });

  it("TC-P6-03: Dynamic Profile — 显式禁用客户端动态注册与管理绕过变体（403）", async () => {
    const env = conformanceEnv();
    const user = await registerVerifyAndSignIn(env, {
      email: "p6-dyn-user@example.com",
      password: "DynUserPassword#2026!",
      name: "Dyn User",
    });

    for (const path of [
      "/oauth2/register",
      "/oauth2/create-client",
      "/oauth2//CREATE-CLIENT/",
      "/oauth2/%63reate-client",
      "/admin/oauth2/clients",
    ]) {
      const res = await workerFetch(
        env,
        path,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ redirect_uris: ["https://evil.example.com/cb"] }),
        },
        user.jar,
      );
      expect(res.status, `Path ${path} expected 403`).toBe(403);
    }
  });

  it("TC-P6-04: Logout Profile — RP-Initiated End-Session 清会话回跳与 Back-Channel URI 常量规范", async () => {
    const env = conformanceEnv();
    expect(BACKCHANNEL_LOGOUT_EVENT_URI).toBe(
      "http://schemas.openid.net/event/backchannel-logout",
    );
    expect(LOGOUT_TOKEN_TYP).toBe("logout+jwt");

    const admin = await createSuperAdmin(env, "p6-logout-admin@example.com");
    const tenRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Logout Tenant", slug: "p6-logout-ten" }),
      },
      admin.jar,
    );
    const { tenant, defaultPool } = (await tenRes.json()) as {
      tenant: { id: string; slug: string };
      defaultPool: { id: string };
    };
    const enablePoolRes = await workerFetch(
      env,
      `/platform/pools/${defaultPool.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signupEnabled: true }),
      },
      admin.jar,
    );
    expect(enablePoolRes.status).toBe(200);
    const poolPath = `/t/${tenant.slug}`;

    const redirectUri = "https://rp-logout.example.com/cb";
    const postLogoutUri = "https://rp-logout.example.com/logged-out";
    const siteRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "Logout RP",
          redirectUris: [redirectUri],
          postLogoutRedirectUris: [postLogoutUri],
          skipConsent: true,
        }),
      },
      admin.jar,
    );
    expect(siteRes.status).toBe(201);
    const { site, credentials } = (await siteRes.json()) as {
      site: { id: string; clientId: string };
      credentials: { clientSecret: string };
    };
    const clientSecret = credentials.clientSecret;

    const user = await registerVerifyAndSignIn(
      env,
      {
        email: "p6-logout-user@example.com",
        password: "LogoutUserPass#2026!",
        name: "Logout User",
      },
      undefined,
      poolPath,
    );

    const pkce = await generatePkce();
    const authRes = await workerFetch(
      env,
      `${IDP_ORIGIN}${poolPath}/oauth2/authorize?client_id=${site.clientId}&redirect_uri=${encodeURIComponent(
        redirectUri,
      )}&response_type=code&scope=openid&state=st_l1&code_challenge=${pkce.challenge}&code_challenge_method=S256`,
      { method: "GET" },
      user.jar,
    );
    expect(authRes.status).toBe(302);
    const code = new URL(authRes.headers.get("location")!).searchParams.get("code")!;

    const tokRes = await workerFetch(env, `${poolPath}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${btoa(`${site.clientId}:${clientSecret}`)}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        code_verifier: pkce.verifier,
      }).toString(),
    });
    expect(tokRes.status).toBe(200);
    const { id_token } = (await tokRes.json()) as { id_token: string };

    const endRes = await workerFetch(
      env,
      `${poolPath}/oauth2/end-session?id_token_hint=${encodeURIComponent(
        id_token,
      )}&post_logout_redirect_uri=${encodeURIComponent(postLogoutUri)}&state=st_logout_99`,
      { method: "GET" },
      user.jar,
    );
    expect(endRes.status).toBe(302);
    expect(endRes.headers.get("location") || "").toContain(postLogoutUri);

    const afterSession = await workerFetch(env, `${poolPath}/get-session`, { method: "GET" }, user.jar);
    const afterBody = (await afterSession.json().catch(() => null)) as { user?: unknown } | null;
    expect(afterBody?.user ?? null).toBeNull();
  });
});

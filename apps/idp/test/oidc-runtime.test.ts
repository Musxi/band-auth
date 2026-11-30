import { env } from "cloudflare:test";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";
import { describe, expect, it } from "vitest";
import {
  CookieJar,
  IDP_ORIGIN,
  generatePkce,
  registerVerifyAndSignIn,
  seedOAuthClient,
  workerFetch,
} from "./helpers";

function basicAuthHeader(clientId: string, clientSecret: string): string {
  return `Basic ${btoa(`${clientId}:${clientSecret}`)}`;
}

describe("P1 OIDC Runtime E2E (workerd + D1)", () => {
  it("TC-P1-01: GET /.well-known/openid-configuration returns fixed baseline", async () => {
    const res = await workerFetch(env, "/.well-known/openid-configuration");
    expect(res.status).toBe(200);
    const doc = (await res.json()) as Record<string, unknown>;

    expect(doc.issuer).toBe(IDP_ORIGIN);
    expect(doc.grant_types_supported).toEqual(["authorization_code"]);
    expect(Array.isArray(doc.scopes_supported)).toBe(true);
    expect(doc.scopes_supported).toContain("openid");
    expect(doc.scopes_supported).not.toContain("offline_access");
    expect(doc.code_challenge_methods_supported).toContain("S256");
    expect(typeof doc.jwks_uri).toBe("string");
  });

  it("TC-P1-02: GET /jwks returns asymmetric public keys without private fields", async () => {
    const res = await workerFetch(env, "/jwks");
    expect(res.status).toBe(200);
    const jwks = (await res.json()) as { keys?: Record<string, unknown>[] };
    expect(Array.isArray(jwks.keys)).toBe(true);
    expect((jwks.keys ?? []).length).toBeGreaterThanOrEqual(1);

    for (const key of jwks.keys ?? []) {
      expect(typeof key.kty).toBe("string");
      expect(key.kty).not.toBe("oct");
      for (const secretField of ["d", "p", "q", "dp", "dq", "qi", "k"]) {
        expect(secretField in key).toBe(false);
      }
    }
  });

  it("TC-P1-03: unauthenticated /oauth2/authorize 302s to same-origin /login preserving params", async () => {
    const client = await seedOAuthClient(env, { name: "TC03 RP" });
    const pkce = await generatePkce();
    const state = "state-tc-03";
    const params = new URLSearchParams({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      scope: "openid profile email",
      state,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });

    const res = await workerFetch(env, `/oauth2/authorize?${params.toString()}`);
    expect(res.status).toBe(302);
    const location = res.headers.get("location");
    expect(location).toBeTruthy();

    const redirectUrl = new URL(location!, IDP_ORIGIN);
    expect(redirectUrl.origin).toBe(IDP_ORIGIN);
    expect(redirectUrl.pathname).toBe("/login");
    expect(redirectUrl.searchParams.get("client_id")).toBe(client.clientId);
    expect(redirectUrl.searchParams.get("state")).toBe(state);
  });

  it("TC-P1-04/07/09/10/11/12/13: authorization_code PKCE S256 full flow, JWKS verify, userinfo, introspect/revoke and RP logout", async () => {
    const client = await seedOAuthClient(env, {
      name: "Full Flow RP",
      redirectUri: "https://rp-full.example.com/callback",
      postLogoutRedirectUri: "https://rp-full.example.com/logged-out",
      skipConsent: true,
    });

    const user = await registerVerifyAndSignIn(env, {
      email: "oidc-full@example.com",
      password: "StrongPassword#2026!",
      name: "OIDC Full User",
    });

    // TC-P1-04: 登录后 authorize（PKCE S256）-> 302 回 redirect_uri 带 code 与 state
    const pkce = await generatePkce();
    const state = "state-full-flow-123";
    const nonce = "nonce-full-flow-456";
    const authParams = new URLSearchParams({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      scope: "openid profile email",
      state,
      nonce,
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });

    const authRes = await workerFetch(env, `/oauth2/authorize?${authParams.toString()}`, {}, user.jar);
    expect(authRes.status).toBe(302);
    const cbLocation = authRes.headers.get("location");
    expect(cbLocation).toBeTruthy();
    const cbUrl = new URL(cbLocation!);
    expect(`${cbUrl.origin}${cbUrl.pathname}`).toBe(client.redirectUri);
    expect(cbUrl.searchParams.get("state")).toBe(state);
    const code = cbUrl.searchParams.get("code");
    expect(code).toBeTruthy();

    // TC-P1-07: /oauth2/token 换 code -> opaque access_token + id_token，无 refresh_token
    const tokenForm = new URLSearchParams({
      grant_type: "authorization_code",
      code: code!,
      redirect_uri: client.redirectUri,
      code_verifier: pkce.verifier,
    });
    const tokenRes = await workerFetch(env, "/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: basicAuthHeader(client.clientId, client.clientSecret),
      },
      body: tokenForm.toString(),
    });
    expect(tokenRes.status).toBe(200);
    const tokenData = (await tokenRes.json()) as {
      access_token: string;
      id_token: string;
      token_type: string;
      refresh_token?: string;
    };
    expect(typeof tokenData.access_token).toBe("string");
    expect(tokenData.access_token.split(".").length).not.toBe(3); // opaque access token
    expect(typeof tokenData.id_token).toBe("string");
    expect(tokenData.refresh_token).toBeUndefined();

    // TC-P1-09: grant_type=refresh_token 与 client_credentials 均被拒绝
    for (const badGrant of ["refresh_token", "client_credentials"]) {
      const badForm = new URLSearchParams({
        grant_type: badGrant,
        ...(badGrant === "refresh_token" ? { refresh_token: "fake-rt" } : {}),
      });
      const badRes = await workerFetch(env, "/oauth2/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: basicAuthHeader(client.clientId, client.clientSecret),
        },
        body: badForm.toString(),
      });
      expect(badRes.status).toBe(400);
      const errBody = (await badRes.json()) as { error?: string };
      expect(errBody.error).toBe("unsupported_grant_type");
    }

    // TC-P1-10: ID token 经 /jwks 验签，含 iss/aud/exp/nonce/sub，sub 为 pairwise 且无 user_id
    const jwksRes = await workerFetch(env, "/jwks");
    const jwks = (await jwksRes.json()) as JSONWebKeySet;
    const jwkSet = createLocalJWKSet(jwks);
    const verified = await jwtVerify(tokenData.id_token, jwkSet, {
      issuer: IDP_ORIGIN,
      audience: client.clientId,
    });
    const claims = verified.payload as Record<string, unknown>;
    expect(claims.iss).toBe(IDP_ORIGIN);
    expect(claims.aud).toBe(client.clientId);
    expect(typeof claims.exp).toBe("number");
    expect(claims.nonce).toBe(nonce);
    expect(typeof claims.sub).toBe("string");
    expect(claims.sub).not.toBe(user.userId); // pairwise sub，不得等于内部 user_id
    expect("user_id" in claims).toBe(false);

    // TC-P1-11: /oauth2/userinfo 返回 sub 与 ID token 一致且无 user_id
    const userInfoRes = await workerFetch(env, "/oauth2/userinfo", {
      method: "GET",
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    expect(userInfoRes.status).toBe(200);
    const userInfo = (await userInfoRes.json()) as Record<string, unknown>;
    expect(userInfo.sub).toBe(claims.sub);
    expect(userInfo.email).toBe(user.email);
    expect("user_id" in userInfo).toBe(false);

    // TC-P1-12: introspection / revocation
    const introspectActiveRes = await workerFetch(env, "/oauth2/introspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: basicAuthHeader(client.clientId, client.clientSecret),
      },
      body: new URLSearchParams({ token: tokenData.access_token }).toString(),
    });
    expect(introspectActiveRes.status).toBe(200);
    const activeBody = (await introspectActiveRes.json()) as { active?: boolean };
    expect(activeBody.active).toBe(true);

    const revokeRes = await workerFetch(env, "/oauth2/revoke", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: basicAuthHeader(client.clientId, client.clientSecret),
      },
      body: new URLSearchParams({ token: tokenData.access_token }).toString(),
    });
    expect(revokeRes.status).toBe(200);

    const introspectRevokedRes = await workerFetch(env, "/oauth2/introspect", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: basicAuthHeader(client.clientId, client.clientSecret),
      },
      body: new URLSearchParams({ token: tokenData.access_token }).toString(),
    });
    expect(introspectRevokedRes.status).toBe(200);
    const revokedBody = (await introspectRevokedRes.json()) as { active?: boolean };
    expect(revokedBody.active).toBe(false);

    // TC-P1-13: RP-initiated end-session -> 清除平台会话并跳回 post_logout_redirect_uri
    const logoutParams = new URLSearchParams({
      id_token_hint: tokenData.id_token,
      post_logout_redirect_uri: client.postLogoutRedirectUri,
      state: "logout-state-1",
    });
    const logoutRes = await workerFetch(
      env,
      `/oauth2/end-session?${logoutParams.toString()}`,
      { method: "GET" },
      user.jar,
    );
    expect(logoutRes.status).toBe(302);
    const postLogoutLoc = new URL(logoutRes.headers.get("location")!);
    expect(`${postLogoutLoc.origin}${postLogoutLoc.pathname}`).toBe(client.postLogoutRedirectUri);
    expect(postLogoutLoc.searchParams.get("state")).toBe("logout-state-1");

    // 验证平台会话已清除
    const sessionAfter = await workerFetch(env, "/get-session", { method: "GET" }, user.jar);
    const sessionJson = (await sessionAfter.json().catch(() => null)) as { user?: unknown } | null;
    expect(sessionJson?.user ?? null).toBeNull();
  });

  it("TC-P1-08: authorization code replay fails and revokes previously issued access token", async () => {
    const client = await seedOAuthClient(env, {
      name: "Replay Guard RP",
      redirectUri: "https://rp-replay.example.com/callback",
      skipConsent: true,
    });
    const user = await registerVerifyAndSignIn(env, {
      email: "oidc-replay@example.com",
      password: "StrongPassword#2026!",
      name: "Replay User",
    });

    const pkce = await generatePkce();
    const authParams = new URLSearchParams({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      scope: "openid email",
      state: "state-replay",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });
    const authRes = await workerFetch(env, `/oauth2/authorize?${authParams.toString()}`, {}, user.jar);
    expect(authRes.status).toBe(302);
    const code = new URL(authRes.headers.get("location")!).searchParams.get("code")!;

    const tokenForm = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: client.redirectUri,
      code_verifier: pkce.verifier,
    });
    const first = await workerFetch(env, "/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: basicAuthHeader(client.clientId, client.clientSecret),
      },
      body: tokenForm.toString(),
    });
    expect(first.status).toBe(200);
    const { access_token } = (await first.json()) as { access_token: string };

    // 第二次用相同 code 重放 -> 必须失败
    const replay = await workerFetch(env, "/oauth2/token", {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: basicAuthHeader(client.clientId, client.clientSecret),
      },
      body: tokenForm.toString(),
    });
    expect(replay.status).toBeGreaterThanOrEqual(400);

    // RFC 6749 §4.1.2 / OAuth 2.1: 检测到 code 重放后先前签发的 access_token 也随之失效
    const userInfoAfterReplay = await workerFetch(env, "/oauth2/userinfo", {
      method: "GET",
      headers: { Authorization: `Bearer ${access_token}` },
    });
    expect(userInfoAfterReplay.status).toBe(401);
  });

  it("TC-P1-05: authorize rejects missing PKCE or plain challenge method", async () => {
    const client = await seedOAuthClient(env, {
      name: "PKCE Check RP",
      redirectUri: "https://rp-pkce.example.com/cb",
    });
    const user = await registerVerifyAndSignIn(env, {
      email: "pkce-user@example.com",
      password: "StrongPassword#2026!",
      name: "PKCE User",
    });

    // 1. 缺 code_challenge
    const missingPkce = new URLSearchParams({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      scope: "openid",
      state: "s1",
    });
    const res1 = await workerFetch(env, `/oauth2/authorize?${missingPkce.toString()}`, {}, user.jar);
    if (res1.status === 302) {
      const loc = new URL(res1.headers.get("location")!);
      expect(loc.searchParams.get("error")).toBe("invalid_request");
    } else {
      expect(res1.status).toBe(400);
      const body = (await res1.json()) as { error?: string };
      expect(body.error).toBe("invalid_request");
    }

    // 2. code_challenge_method=plain
    const plainPkce = new URLSearchParams({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      scope: "openid",
      state: "s2",
      code_challenge: "plain-challenge-value-123456789012345678901234567890",
      code_challenge_method: "plain",
    });
    const res2 = await workerFetch(env, `/oauth2/authorize?${plainPkce.toString()}`, {}, user.jar);
    if (res2.status === 302) {
      const loc = new URL(res2.headers.get("location")!);
      expect(loc.searchParams.get("error")).toBe("invalid_request");
    } else {
      expect(res2.status).toBe(400);
      const body = (await res2.json()) as { error?: string };
      expect(body.error).toBe("invalid_request");
    }
  });

  it("TC-P1-06: invalid redirect_uri is rejected without redirecting to it", async () => {
    const client = await seedOAuthClient(env, {
      name: "Redirect Guard RP",
      redirectUri: "https://rp-good.example.com/cb",
    });
    const pkce = await generatePkce();
    const evilUri = "https://evil.example.net/steal";
    const params = new URLSearchParams({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: evilUri,
      scope: "openid",
      state: "s-evil",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });

    const res = await workerFetch(env, `/oauth2/authorize?${params.toString()}`);
    const location = res.headers.get("location") ?? "";
    expect(location.startsWith(evilUri)).toBe(false);
    if (res.status === 302) {
      // RFC 6749 §4.1.2.1: 非法 redirect_uri 只能留在同源错误页，绝不得重定向到非法 URI
      const locUrl = new URL(location, IDP_ORIGIN);
      expect(locUrl.origin).toBe(IDP_ORIGIN);
      expect(locUrl.searchParams.get("error")).toBeTruthy();
    } else {
      expect(res.status).toBeGreaterThanOrEqual(400);
    }
  });

  it("TC-P1-14: prompt=none unauthenticated returns login_required without login page", async () => {
    const client = await seedOAuthClient(env, {
      name: "Silent SSO RP",
      redirectUri: "https://rp-silent.example.com/cb",
    });
    const pkce = await generatePkce();
    const state = "state-prompt-none";
    const params = new URLSearchParams({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      scope: "openid",
      state,
      prompt: "none",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });

    const res = await workerFetch(env, `/oauth2/authorize?${params.toString()}`);
    expect(res.status).toBe(302);
    const loc = new URL(res.headers.get("location")!);
    expect(`${loc.origin}${loc.pathname}`).toBe(client.redirectUri);
    expect(loc.searchParams.get("error")).toBe("login_required");
    expect(loc.searchParams.get("state")).toBe(state);
  });

  it("TC-P1-15: prompt=select_account redirects to /select-account and continues via /oauth2/continue", async () => {
    const client = await seedOAuthClient(env, {
      name: "Select Account RP",
      redirectUri: "https://rp-select.example.com/cb",
      skipConsent: true,
    });

    const sharedJar = new CookieJar();
    await registerVerifyAndSignIn(
      env,
      { email: "acct1@example.com", password: "StrongPassword#2026!", name: "Account One" },
      sharedJar,
    );
    await registerVerifyAndSignIn(
      env,
      { email: "acct2@example.com", password: "StrongPassword#2026!", name: "Account Two" },
      sharedJar,
    );

    const pkce = await generatePkce();
    const state = "state-select-account";
    const params = new URLSearchParams({
      response_type: "code",
      client_id: client.clientId,
      redirect_uri: client.redirectUri,
      scope: "openid profile email",
      state,
      prompt: "select_account",
      code_challenge: pkce.challenge,
      code_challenge_method: "S256",
    });

    // 1. authorize 带 prompt=select_account -> 302 到 /select-account
    const res1 = await workerFetch(env, `/oauth2/authorize?${params.toString()}`, {}, sharedJar);
    expect(res1.status).toBe(302);
    const selectLoc = new URL(res1.headers.get("location")!, IDP_ORIGIN);
    expect(selectLoc.origin).toBe(IDP_ORIGIN);
    expect(selectLoc.pathname).toBe("/select-account");

    // 2. 列出多设备会话并切换到 acct1
    const listRes = await workerFetch(env, "/multi-session/list-device-sessions", {}, sharedJar);
    expect(listRes.status).toBe(200);
    const sessions = (await listRes.json()) as {
      session: { token: string };
      user: { email: string };
    }[];
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    const target = sessions.find((s) => s.user.email === "acct1@example.com");
    expect(target).toBeTruthy();

    const setActiveRes = await workerFetch(
      env,
      "/multi-session/set-active",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionToken: target!.session.token }),
      },
      sharedJar,
    );
    expect(setActiveRes.status).toBe(200);

    // 3. 调用 /oauth2/continue 完成选号并拿到带 code 的回调地址（与 SelectAccountPage.tsx 协议一致）
    const continueRes = await workerFetch(
      env,
      "/oauth2/continue",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          selected: true,
          oauth_query: selectLoc.search.replace(/^\?/, ""),
        }),
      },
      sharedJar,
    );
    if (continueRes.status !== 200) {
      throw new Error(`continue failed (${continueRes.status}): ${await continueRes.text()}`);
    }
    expect(continueRes.status).toBe(200);
    const continueBody = (await continueRes.json()) as { url?: string; uri?: string; redirect?: boolean };
    const nextUrl = continueBody.url ?? continueBody.uri;
    expect(typeof nextUrl).toBe("string");
    const finalCb = new URL(nextUrl!);
    expect(`${finalCb.origin}${finalCb.pathname}`).toBe(client.redirectUri);
    expect(finalCb.searchParams.get("state")).toBe(state);
    expect(finalCb.searchParams.get("code")).toBeTruthy();
  });
});

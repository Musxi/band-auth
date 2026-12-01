import assert from "node:assert/strict";
import { test } from "node:test";

import {
  JwksCache,
  OidcClientError,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  createCodeChallenge,
  createPkcePair,
  exchangeCode,
  randomToken,
  verifyIdToken,
  verifyLogoutToken,
} from "../src/index.js";

const ISSUER = "https://auth.example.test";
const CLIENT_ID = "cs_test_client";

const b64u = (input) =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");

const keyPair = await crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
);

const publicJwk = { ...(await crypto.subtle.exportKey("jwk", keyPair.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
const otherKeys = await crypto.subtle.generateKey(
  {
    name: "RSASSA-PKCS1-v1_5",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: "SHA-256",
  },
  true,
  ["sign", "verify"],
);
const rotatedJwk = { ...(await crypto.subtle.exportKey("jwk", otherKeys.publicKey)), kid: "k2", alg: "RS256", use: "sig" };

async function signToken(payload, { header = {}, key = keyPair.privateKey, kid = "k1" } = {}) {
  const head = b64u(JSON.stringify({ alg: "RS256", typ: "JWT", kid, ...header }));
  const body = b64u(JSON.stringify(payload));
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${Buffer.from(signature).toString("base64url")}`;
}

const now = () => Math.floor(Date.now() / 1000);

function idTokenPayload(overrides = {}) {
  return {
    iss: ISSUER,
    aud: CLIENT_ID,
    sub: "pairwise-sub-1",
    nonce: "n-1",
    iat: now(),
    exp: now() + 600,
    ...overrides,
  };
}

test("createCodeChallenge 符合 RFC 7636 示例向量", async () => {
  const challenge = await createCodeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
  assert.equal(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
});

test("createPkcePair 生成的 verifier 长度合规且 challenge 可复算", async () => {
  const { verifier, challenge } = await createPkcePair();
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
  assert.match(verifier, /^[A-Za-z0-9_-]+$/u);
  assert.equal(challenge, await createCodeChallenge(verifier));
  assert.notEqual(randomToken(32), verifier);
});

test("buildAuthorizationUrl 携带全部必需参数", () => {
  const url = new URL(
    buildAuthorizationUrl(
      { issuer: ISSUER, clientId: CLIENT_ID, redirectUri: "https://rp.test/cb", clientSecret: "s" },
      { state: "st", nonce: "no", codeChallenge: "ch", prompt: "select_account" },
    ),
  );
  assert.equal(url.pathname, "/oauth2/authorize");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("client_id"), CLIENT_ID);
  assert.equal(url.searchParams.get("redirect_uri"), "https://rp.test/cb");
  assert.equal(url.searchParams.get("scope"), "openid profile email");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("prompt"), "select_account");
});

test("buildAuthorizationUrl 缺少 state 时报错", () => {
  assert.throws(
    () =>
      buildAuthorizationUrl(
        { issuer: ISSUER, clientId: CLIENT_ID, redirectUri: "https://rp.test/cb" },
        { nonce: "n", codeChallenge: "c" },
      ),
    (err) => err instanceof OidcClientError && err.code === "invalid_request",
  );
});

test("buildEndSessionUrl 只带显式提供的参数", () => {
  const url = new URL(
    buildEndSessionUrl(
      { issuer: ISSUER, clientId: CLIENT_ID, redirectUri: "https://rp.test/cb" },
      { idTokenHint: "idt", postLogoutRedirectUri: "https://rp.test/" },
    ),
  );
  assert.equal(url.pathname, "/oauth2/end-session");
  assert.equal(url.searchParams.get("id_token_hint"), "idt");
  assert.equal(url.searchParams.get("post_logout_redirect_uri"), "https://rp.test/");
  assert.equal(url.searchParams.get("state"), null);
});

test("exchangeCode 用 Basic 认证换票且不返回 refreshToken", async () => {
  let captured;
  const fetchImpl = async (target, init) => {
    captured = { target, init };
    return new Response(
      JSON.stringify({
        access_token: "at",
        id_token: await signToken(idTokenPayload()),
        token_type: "Bearer",
        expires_in: 900,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const result = await exchangeCode(
    { issuer: ISSUER, clientId: CLIENT_ID, clientSecret: "sec", redirectUri: "https://rp.test/cb", fetch: fetchImpl },
    { code: "code-1", codeVerifier: "v".repeat(43) },
  );

  assert.equal(captured.target, `${ISSUER}/oauth2/token`);
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.headers.authorization, `Basic ${btoa(`${CLIENT_ID}:sec`)}`);
  const body = new URLSearchParams(captured.init.body);
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("code"), "code-1");
  assert.equal(body.get("code_verifier"), "v".repeat(43));
  assert.equal(result.accessToken, "at");
  assert.equal(result.refreshToken, undefined);
  assert.equal(result.claims.sub, "pairwise-sub-1");
});

test("exchangeCode 把端点错误码透出", async () => {
  const fetchImpl = async () =>
    new Response(JSON.stringify({ error: "invalid_grant", error_description: "code expired" }), {
      status: 400,
      headers: { "content-type": "application/json" },
    });
  await assert.rejects(
    exchangeCode(
      { issuer: ISSUER, clientId: CLIENT_ID, clientSecret: "sec", redirectUri: "https://rp.test/cb", fetch: fetchImpl },
      { code: "c", codeVerifier: "v".repeat(43) },
    ),
    (err) => err instanceof OidcClientError && err.code === "invalid_grant" && /expired/u.test(err.message),
  );
});

test("verifyIdToken 正常通过", async () => {
  const token = await signToken(idTokenPayload());
  const claims = await verifyIdToken(token, {
    issuer: ISSUER,
    clientId: CLIENT_ID,
    nonce: "n-1",
    jwks: { keys: [publicJwk] },
  });
  assert.equal(claims.sub, "pairwise-sub-1");
});

test("verifyIdToken 拒绝 nonce 不匹配", async () => {
  const token = await signToken(idTokenPayload());
  await assert.rejects(
    verifyIdToken(token, { issuer: ISSUER, clientId: CLIENT_ID, nonce: "other", jwks: { keys: [publicJwk] } }),
    (err) => err.code === "invalid_nonce",
  );
});

test("verifyIdToken 拒绝过期与错误 aud", async () => {
  const expired = await signToken(idTokenPayload({ exp: now() - 3600, iat: now() - 7200 }));
  await assert.rejects(
    verifyIdToken(expired, { issuer: ISSUER, clientId: CLIENT_ID, nonce: "n-1", jwks: { keys: [publicJwk] } }),
    (err) => err.code === "token_expired",
  );

  const wrongAud = await signToken(idTokenPayload({ aud: "someone-else" }));
  await assert.rejects(
    verifyIdToken(wrongAud, { issuer: ISSUER, clientId: CLIENT_ID, nonce: "n-1", jwks: { keys: [publicJwk] } }),
    (err) => err.code === "invalid_audience",
  );
});

test("verifyIdToken 拒绝 alg=none", async () => {
  const head = b64u(JSON.stringify({ alg: "none", kid: "k1" }));
  const body = b64u(JSON.stringify(idTokenPayload()));
  await assert.rejects(
    verifyIdToken(`${head}.${body}.sig`, {
      issuer: ISSUER,
      clientId: CLIENT_ID,
      nonce: "n-1",
      jwks: { keys: [publicJwk] },
    }),
    (err) => err.code === "unsupported_alg",
  );
});

test("verifyLogoutToken 正常通过并给出 sid", async () => {
  const token = await signToken(
    {
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "pairwise-sub-1",
      sid: "session-1",
      iat: now(),
      exp: now() + 120,
      jti: "jti-1",
      events: { "http://schemas.openid.net/event/backchannel-logout": {} },
    },
    { header: { typ: "logout+jwt" } },
  );
  const claims = await verifyLogoutToken(token, { issuer: ISSUER, clientId: CLIENT_ID, jwks: { keys: [publicJwk] } });
  assert.equal(claims.sid, "session-1");
  assert.equal(claims.jti, "jti-1");
});

test("verifyLogoutToken 拒绝 typ 错误、带 nonce、缺 jti、缺 events", async () => {
  const base = {
    iss: ISSUER,
    aud: CLIENT_ID,
    sub: "s",
    iat: now(),
    exp: now() + 120,
    jti: "jti",
    events: { "http://schemas.openid.net/event/backchannel-logout": {} },
  };

  const wrongTyp = await signToken(base, { header: { typ: "JWT" } });
  await assert.rejects(
    verifyLogoutToken(wrongTyp, { issuer: ISSUER, clientId: CLIENT_ID, jwks: { keys: [publicJwk] } }),
    (err) => err.code === "invalid_logout_token",
  );

  const withNonce = await signToken({ ...base, nonce: "n" }, { header: { typ: "logout+jwt" } });
  await assert.rejects(
    verifyLogoutToken(withNonce, { issuer: ISSUER, clientId: CLIENT_ID, jwks: { keys: [publicJwk] } }),
    (err) => err.code === "invalid_logout_token" && /nonce/u.test(err.message),
  );

  const noJti = await signToken({ ...base, jti: undefined }, { header: { typ: "logout+jwt" } });
  await assert.rejects(
    verifyLogoutToken(noJti, { issuer: ISSUER, clientId: CLIENT_ID, jwks: { keys: [publicJwk] } }),
    (err) => err.code === "invalid_logout_token" && /jti/u.test(err.message),
  );

  const noEvents = await signToken({ ...base, events: undefined }, { header: { typ: "logout+jwt" } });
  await assert.rejects(
    verifyLogoutToken(noEvents, { issuer: ISSUER, clientId: CLIENT_ID, jwks: { keys: [publicJwk] } }),
    (err) => err.code === "invalid_logout_token" && /events/u.test(err.message),
  );
});

test("JwksCache 在 kid 未命中时强制刷新一次", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    const keys = calls === 1 ? [publicJwk] : [publicJwk, rotatedJwk];
    return new Response(JSON.stringify({ keys }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const cache = new JwksCache({ fetchImpl, ttlMs: 60_000 });
  await cache.get(ISSUER);
  assert.equal(calls, 1);

  const token = await signToken(idTokenPayload(), { key: otherKeys.privateKey, kid: "k2" });
  const claims = await verifyIdToken(token, { issuer: ISSUER, clientId: CLIENT_ID, nonce: "n-1", jwks: cache });
  assert.equal(claims.sub, "pairwise-sub-1");
  assert.equal(calls, 2);
});

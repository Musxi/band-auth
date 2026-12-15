import assert from "node:assert/strict";
import { test } from "node:test";

import {
  JwksCache,
  OidcClientError,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  createCodeChallenge,
  createPkcePair,
  discover,
  exchangeCode,
  randomToken,
  verifyIdToken,
  verifyLogoutToken,
} from "../src/index.js";

const ISSUER = "https://auth.example.test";
const CLIENT_ID = "cs_test_client";

const b64u = (input) =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");

// 平台默认签名算法：EdDSA (Ed25519)
const edKeyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const edPublicJwk = {
  ...(await crypto.subtle.exportKey("jwk", edKeyPair.publicKey)),
  kid: "ed-1",
  alg: "EdDSA",
  use: "sig",
};

// ES256 (P-256)
const esKeyPair = await crypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const esPublicJwk = {
  ...(await crypto.subtle.exportKey("jwk", esKeyPair.publicKey)),
  kid: "es-1",
  alg: "ES256",
  use: "sig",
};

// RS256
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

async function signToken(
  payload,
  { header = {}, key = keyPair.privateKey, kid = "k1", alg = "RS256" } = {},
) {
  const head = b64u(JSON.stringify({ alg, typ: "JWT", kid, ...header }));
  const body = b64u(JSON.stringify(payload));
  const signAlg =
    alg === "EdDSA"
      ? { name: "Ed25519" }
      : alg === "ES256"
        ? { name: "ECDSA", hash: "SHA-256" }
        : "RSASSA-PKCS1-v1_5";
  const signature = await crypto.subtle.sign(
    signAlg,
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

test("exchangeCode 按 RFC 6749 URL 编码 Basic 凭据、禁重定向且不返回 refreshToken", async () => {
  let captured;
  const fetchImpl = async (target, init) => {
    captured = { target, init };
    return new Response(
      JSON.stringify({
        access_token: "at",
        id_token: await signToken(idTokenPayload(), {
          key: edKeyPair.privateKey,
          kid: "ed-1",
          alg: "EdDSA",
        }),
        token_type: "Bearer",
        expires_in: 900,
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };

  const secretWithSpecial = "sec:with+special/chars";
  const result = await exchangeCode(
    {
      issuer: ISSUER,
      clientId: CLIENT_ID,
      clientSecret: secretWithSpecial,
      redirectUri: "https://rp.test/cb",
      fetch: fetchImpl,
    },
    { code: "code-1", codeVerifier: "v".repeat(43) },
  );

  assert.equal(captured.target, `${ISSUER}/oauth2/token`);
  assert.equal(captured.init.method, "POST");
  assert.equal(captured.init.redirect, "manual");
  assert.equal(
    captured.init.headers.authorization,
    `Basic ${btoa(`${encodeURIComponent(CLIENT_ID)}:${encodeURIComponent(secretWithSpecial)}`)}`,
  );
  const body = new URLSearchParams(captured.init.body);
  assert.equal(body.get("grant_type"), "authorization_code");
  assert.equal(body.get("code"), "code-1");
  assert.equal(body.get("code_verifier"), "v".repeat(43));
  assert.equal(result.accessToken, "at");
  assert.equal(result.refreshToken, undefined);
  assert.equal(result.claims.sub, "pairwise-sub-1");
});

test("discover 与 exchangeCode 拒绝 3xx 重定向响应", async () => {
  const redirectFetch = async () =>
    new Response(null, { status: 302, headers: { location: "https://evil.test/token" } });
  await assert.rejects(
    discover({ issuer: ISSUER, clientId: CLIENT_ID, redirectUri: "https://rp.test/cb", fetch: redirectFetch }),
    (err) => err instanceof OidcClientError && err.code === "discovery_failed",
  );
  await assert.rejects(
    exchangeCode(
      { issuer: ISSUER, clientId: CLIENT_ID, clientSecret: "sec", redirectUri: "https://rp.test/cb", fetch: redirectFetch },
      { code: "c", codeVerifier: "v".repeat(43) },
    ),
    (err) => err instanceof OidcClientError && err.code === "token_request_failed",
  );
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

test("verifyIdToken 支持平台默认 EdDSA (Ed25519)、ES256 与 RS256", async () => {
  const edToken = await signToken(idTokenPayload(), {
    key: edKeyPair.privateKey,
    kid: "ed-1",
    alg: "EdDSA",
  });
  const edClaims = await verifyIdToken(edToken, {
    issuer: ISSUER,
    clientId: CLIENT_ID,
    nonce: "n-1",
    jwks: { keys: [edPublicJwk] },
  });
  assert.equal(edClaims.sub, "pairwise-sub-1");

  const esToken = await signToken(idTokenPayload(), {
    key: esKeyPair.privateKey,
    kid: "es-1",
    alg: "ES256",
  });
  const esClaims = await verifyIdToken(esToken, {
    issuer: ISSUER,
    clientId: CLIENT_ID,
    nonce: "n-1",
    jwks: { keys: [esPublicJwk] },
  });
  assert.equal(esClaims.sub, "pairwise-sub-1");

  const rsaToken = await signToken(idTokenPayload());
  const rsaClaims = await verifyIdToken(rsaToken, {
    issuer: ISSUER,
    clientId: CLIENT_ID,
    nonce: "n-1",
    jwks: { keys: [publicJwk] },
  });
  assert.equal(rsaClaims.sub, "pairwise-sub-1");
});

test("verifyIdToken 严格拦截 JWK 与 JWT header 算法混淆", async () => {
  const rsaSignedClaimingEdDsa = await signToken(idTokenPayload(), {
    header: { alg: "RS256" },
    key: keyPair.privateKey,
    kid: "ed-1",
    alg: "RS256",
  });
  await assert.rejects(
    verifyIdToken(rsaSignedClaimingEdDsa, {
      issuer: ISSUER,
      clientId: CLIENT_ID,
      nonce: "n-1",
      jwks: { keys: [edPublicJwk] },
    }),
    (err) => err.code === "alg_mismatch",
  );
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

test("verifyLogoutToken 支持 EdDSA 正常通过并给出 sid", async () => {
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
    { header: { typ: "logout+jwt" }, key: edKeyPair.privateKey, kid: "ed-1", alg: "EdDSA" },
  );
  const claims = await verifyLogoutToken(token, {
    issuer: ISSUER,
    clientId: CLIENT_ID,
    jwks: { keys: [edPublicJwk] },
  });
  assert.equal(claims.sid, "session-1");
  assert.equal(claims.jti, "jti-1");
});

test("verifyLogoutToken 拒绝 typ 错误、带 nonce、缺 jti、缺 events、超长有效期", async () => {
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

  const overlongExp = await signToken(
    { ...base, exp: now() + 3600 },
    { header: { typ: "logout+jwt" } },
  );
  await assert.rejects(
    verifyLogoutToken(overlongExp, { issuer: ISSUER, clientId: CLIENT_ID, jwks: { keys: [publicJwk] } }),
    (err) => err.code === "invalid_logout_token" && /有效期/u.test(err.message),
  );
});

test("JwksCache 在冷却窗口外允许刷新一次，但在冷却窗口内阻断随机 kid 放大攻击", async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    const keys = calls === 1 ? [publicJwk] : [publicJwk, rotatedJwk];
    return new Response(JSON.stringify({ keys }), { status: 200, headers: { "content-type": "application/json" } });
  };

  // refreshCooldownMs = 0：模拟超过冷却窗口后发生密钥轮换
  const rotatedCache = new JwksCache({ fetchImpl, ttlMs: 60_000, refreshCooldownMs: 0 });
  await rotatedCache.get(ISSUER);
  assert.equal(calls, 1);

  const token = await signToken(idTokenPayload(), { key: otherKeys.privateKey, kid: "k2" });
  const claims = await verifyIdToken(token, { issuer: ISSUER, clientId: CLIENT_ID, nonce: "n-1", jwks: rotatedCache });
  assert.equal(claims.sub, "pairwise-sub-1");
  assert.equal(calls, 2);

  // 默认 30s 冷却窗口：连续伪造未知 kid 不会触发无限 /jwks 出站请求（B-9）
  let floodCalls = 0;
  const floodCache = new JwksCache({
    ttlMs: 60_000,
    refreshCooldownMs: 30_000,
    fetchImpl: async () => {
      floodCalls += 1;
      return new Response(JSON.stringify({ keys: [edPublicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  await floodCache.get(ISSUER);
  assert.equal(floodCalls, 1);

  for (let i = 0; i < 5; i += 1) {
    const forged = await signToken(idTokenPayload(), {
      key: edKeyPair.privateKey,
      kid: `forged-kid-${i}`,
      alg: "EdDSA",
    });
    await assert.rejects(
      verifyIdToken(forged, { issuer: ISSUER, clientId: CLIENT_ID, nonce: "n-1", jwks: floodCache }),
      (err) => err.code === "unknown_kid",
    );
  }
  assert.equal(floodCalls, 1);
});

test("verifyIdToken 与 verifyLogoutToken 对非法 Base64URL 签名抛 invalid_signature、非法 iss 抛 invalid_issuer，JwksCache 限制 maxKeys 与过期刷新", async () => {
  const validToken = await signToken(idTokenPayload(), {
    key: edKeyPair.privateKey,
    kid: "ed-1",
    alg: "EdDSA",
  });
  const [hdr, pay] = validToken.split(".");

  // 1) 非法 Base64URL 签名必须抛出 invalid_signature
  await assert.rejects(
    verifyIdToken(`${hdr}.${pay}.not!valid*b64u`, {
      issuer: ISSUER,
      clientId: CLIENT_ID,
      nonce: "n-1",
      jwks: { keys: [edPublicJwk] },
    }),
    (err) => err instanceof OidcClientError && err.code === "invalid_signature",
  );

  // 2) 非法 iss（非 https 或不匹配）精确抛出 invalid_issuer
  for (const badIss of ["http://auth.example.test", "https://evil.example.test", 12345]) {
    const badIssIdToken = await signToken(idTokenPayload({ iss: badIss }), {
      key: edKeyPair.privateKey,
      kid: "ed-1",
      alg: "EdDSA",
    });
    await assert.rejects(
      verifyIdToken(badIssIdToken, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        nonce: "n-1",
        jwks: { keys: [edPublicJwk] },
      }),
      (err) => err instanceof OidcClientError && err.code === "invalid_issuer",
    );

    const badIssLogout = await signToken(
      {
        iss: badIss,
        aud: CLIENT_ID,
        sub: "pairwise-sub-1",
        sid: "s-1",
        jti: "jti-bad-iss",
        iat: now(),
        exp: now() + 90,
        events: { "http://schemas.openid.net/event/backchannel-logout": {} },
      },
      { header: { typ: "logout+jwt" }, key: edKeyPair.privateKey, kid: "ed-1", alg: "EdDSA" },
    );
    await assert.rejects(
      verifyLogoutToken(badIssLogout, {
        issuer: ISSUER,
        clientId: CLIENT_ID,
        jwks: { keys: [edPublicJwk] },
      }),
      (err) => err instanceof OidcClientError && err.code === "invalid_issuer",
    );
  }

  // 3) JwksCache 缓存过期后不额外重复请求，且 keys Map 受 maxKeys 限制
  let expiredCalls = 0;
  const cache = new JwksCache({
    ttlMs: 1,
    refreshCooldownMs: 0,
    maxKeys: 1,
    fetchImpl: async () => {
      expiredCalls += 1;
      return new Response(JSON.stringify({ keys: [edPublicJwk, publicJwk] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  await cache.findKey(ISSUER, "ed-1", "EdDSA");
  await new Promise((r) => setTimeout(r, 10));
  await cache.findKey(ISSUER, "k1", "RS256");
  assert.equal(expiredCalls, 2);
  assert.equal(cache.keys.size, 1);
  assert.equal(cache.keys.has(`${ISSUER}#k1#RS256`), true);
});

test("allowInsecureIssuer 仅显式允许回环 http issuer，其他 http 与默认行为仍拒绝", async () => {
  const loopback = "http://localhost:8787";
  const fetchDoc = async (url) => {
    const issuer = new URL(url).origin;
    return new Response(JSON.stringify({ issuer }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  await assert.rejects(
    discover({ issuer: loopback, clientId: CLIENT_ID, redirectUri: "http://localhost:8788/cb", fetch: fetchDoc }),
    (err) => err instanceof OidcClientError && err.code === "invalid_config",
  );
  const ok = await discover({
    issuer: loopback,
    clientId: CLIENT_ID,
    redirectUri: "http://localhost:8788/cb",
    allowInsecureIssuer: true,
    fetch: fetchDoc,
  });
  assert.equal(ok.issuer, loopback);
  const loopbackV6 = await discover({
    issuer: "http://127.0.0.1:8787",
    clientId: CLIENT_ID,
    redirectUri: "http://127.0.0.1:8788/cb",
    allowInsecureIssuer: true,
    fetch: fetchDoc,
  });
  assert.equal(loopbackV6.issuer, "http://127.0.0.1:8787");
  await assert.rejects(
    discover({
      issuer: "http://auth.example.test",
      clientId: CLIENT_ID,
      redirectUri: "http://localhost:8788/cb",
      allowInsecureIssuer: true,
      fetch: fetchDoc,
    }),
    (err) => err instanceof OidcClientError && err.code === "invalid_config",
  );
  await assert.rejects(
    discover({
      issuer: "http://localhost.evil.test",
      clientId: CLIENT_ID,
      redirectUri: "http://localhost:8788/cb",
      allowInsecureIssuer: true,
      fetch: fetchDoc,
    }),
    (err) => err instanceof OidcClientError && err.code === "invalid_config",
  );
});

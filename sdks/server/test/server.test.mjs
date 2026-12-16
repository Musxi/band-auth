import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BandAuthServerError,
  buildProxyRequestHeaders,
  buildSafeProxyTarget,
  createBandAuthHandlers,
  createManagementClient,
  d1SessionStore,
  decryptCookiePayload,
  encryptCookiePayload,
  issueWidgetToken,
  memorySessionStore,
  parseCookies,
  rewriteUpstreamSetCookie,
  serializeCookie,
  signCookiePayload,
  verifyCookiePayload,
  verifySmsGatewayRequest,
  verifyWebhook,
} from "../dist/index.js";

const ISSUER = "https://auth.example.test";
const CLIENT_ID = "cid_server_test";
const CLIENT_SECRET = "sec:server+test/123";
const REDIRECT_URI = "https://app.example.test/api/auth/callback";
const COOKIE_SECRET = "server-cookie-secret-at-least-32-chars";

const b64u = (input) =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");

const edKeyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const edPublicJwk = {
  ...(await crypto.subtle.exportKey("jwk", edKeyPair.publicKey)),
  kid: "ed-1",
  alg: "EdDSA",
  use: "sig",
};

async function signJwt(payload, headerOverrides = {}) {
  const head = b64u(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: "ed-1", ...headerOverrides }));
  const body = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign(
    { name: "Ed25519" },
    edKeyPair.privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
}

async function signStandardWebhook(secret, msgId, timestampSec, rawBody) {
  const keyBytes = secret.startsWith("whsec_")
    ? Buffer.from(secret.slice(6), "base64")
    : Buffer.from(secret, "utf8");
  const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${msgId}.${timestampSec}.${rawBody}`),
  );
  return `v1,${Buffer.from(mac).toString("base64")}`;
}

function extractCookiesFromResponse(response) {
  const setCookies = response.headers.getSetCookie?.() ?? [];
  return setCookies
    .map((line) => line.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

function mergeCookies(existing, nextHeader) {
  const map = new Map();
  for (const src of [existing, nextHeader]) {
    if (!src) continue;
    for (const part of src.split(";")) {
      const idx = part.indexOf("=");
      if (idx <= 0) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (v) map.set(k, v);
      else map.delete(k);
    }
  }
  return [...map.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

test("5 路由完整链路（start -> callback -> session -> backchannel 按 sid 精确吊销 -> logout）", async () => {
  const store = memorySessionStore();
  let issuedNonce = "";
  let currentSid = "sid-1";

  const fetchImpl = async (target, init) => {
    if (String(target).endsWith("/oauth2/token")) {
      const params = new URLSearchParams(String(init.body));
      assert.equal(params.get("grant_type"), "authorization_code");
      const now = Math.floor(Date.now() / 1000);
      const idToken = await signJwt({
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "user-pairwise-1",
        sid: currentSid,
        nonce: issuedNonce,
        iat: now,
        exp: now + 600,
        email: "alice@example.test",
      });
      return new Response(
        JSON.stringify({ access_token: "at_1", id_token: idToken, token_type: "Bearer", expires_in: 600 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (String(target).endsWith("/oauth2/userinfo")) {
      return new Response(
        JSON.stringify({ sub: "user-pairwise-1", email: "alice@example.test", name: "Alice" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const auth = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    sessionStore: store,
    jwks: { keys: [edPublicJwk] },
    fetch: fetchImpl,
    postLogoutRedirectUri: "https://app.example.test/",
  });

  // 1) start 登录第 1 个会话 (sid-1)
  const startRes1 = await auth.handler(
    new Request("https://app.example.test/api/auth/start?return_to=/dashboard"),
  );
  assert.equal(startRes1.status, 302);
  const authUrl1 = new URL(startRes1.headers.get("location"));
  assert.equal(authUrl1.origin, ISSUER);
  assert.equal(authUrl1.pathname, "/oauth2/authorize");
  issuedNonce = authUrl1.searchParams.get("nonce");
  const pendingCookie1 = extractCookiesFromResponse(startRes1);

  // 2) callback 换票建会话
  const cbRes1 = await auth.handler(
    new Request(
      `https://app.example.test/api/auth/callback?code=code_1&state=${authUrl1.searchParams.get("state")}`,
      { headers: { cookie: pendingCookie1 } },
    ),
  );
  assert.equal(cbRes1.status, 302);
  assert.equal(cbRes1.headers.get("location"), "/dashboard");
  const sessionCookie1 = mergeCookies("", extractCookiesFromResponse(cbRes1));

  // 建第 2 个同 sub 但不同 sid 的会话 (sid-2)
  currentSid = "sid-2";
  const startRes2 = await auth.handler(new Request("https://app.example.test/api/auth/start"));
  const authUrl2 = new URL(startRes2.headers.get("location"));
  issuedNonce = authUrl2.searchParams.get("nonce");
  const cbRes2 = await auth.handler(
    new Request(
      `https://app.example.test/api/auth/callback?code=code_2&state=${authUrl2.searchParams.get("state")}`,
      { headers: { cookie: extractCookiesFromResponse(startRes2) } },
    ),
  );
  const sessionCookie2 = mergeCookies("", extractCookiesFromResponse(cbRes2));

  // 验证两个会话均有效
  const s1Before = await (
    await auth.handler(new Request("https://app.example.test/api/auth/session", { headers: { cookie: sessionCookie1 } }))
  ).json();
  assert.equal(s1Before.authenticated, true);
  assert.equal(s1Before.session.sid, "sid-1");

  // 3) Back-Channel Logout 精确吊销 sid-1（同 sub 的 sid-2 不受影响）
  const now = Math.floor(Date.now() / 1000);
  const logoutToken = await signJwt(
    {
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "user-pairwise-1",
      sid: "sid-1",
      jti: "jti-logout-1",
      iat: now,
      exp: now + 90,
      events: { "http://schemas.openid.net/event/backchannel-logout": {} },
    },
    { typ: "logout+jwt" },
  );
  const bcRes = await auth.handler(
    new Request("https://app.example.test/api/auth/backchannel", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ logout_token: logoutToken }).toString(),
    }),
  );
  assert.equal(bcRes.status, 200);
  assert.equal((await bcRes.json()).revoked, 1);

  // jti 幂等重试返回 200
  const bcDup = await auth.handler(
    new Request("https://app.example.test/api/auth/backchannel", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ logout_token: logoutToken }).toString(),
    }),
  );
  assert.equal(bcDup.status, 200);
  assert.equal((await bcDup.json()).idempotent, true);

  // sid-1 已失效，sid-2 仍有效
  const s1After = await (
    await auth.handler(new Request("https://app.example.test/api/auth/session", { headers: { cookie: sessionCookie1 } }))
  ).json();
  assert.equal(s1After.authenticated, false);

  const s2After = await (
    await auth.handler(new Request("https://app.example.test/api/auth/session", { headers: { cookie: sessionCookie2 } }))
  ).json();
  assert.equal(s2After.authenticated, true);
  assert.equal(s2After.session.sid, "sid-2");

  // 4) logout 默认仅支持 POST + 同源，GET 返 405；POST 销毁 sid-2 并跳转 end-session
  const getLogoutDenied = await auth.handler(
    new Request("https://app.example.test/api/auth/logout", { headers: { cookie: sessionCookie2 } }),
  );
  assert.equal(getLogoutDenied.status, 405);

  const logoutRes = await auth.handler(
    new Request("https://app.example.test/api/auth/logout", {
      method: "POST",
      headers: { cookie: sessionCookie2, origin: "https://app.example.test" },
    }),
  );
  assert.equal(logoutRes.status, 302);
  const endSession = new URL(logoutRes.headers.get("location"));
  assert.equal(endSession.pathname, "/oauth2/end-session");
  assert.ok(endSession.searchParams.get("id_token_hint"));

  const s2AfterLogout = await (
    await auth.handler(new Request("https://app.example.test/api/auth/session", { headers: { cookie: sessionCookie2 } }))
  ).json();
  assert.equal(s2AfterLogout.authenticated, false);
});

test("d1SessionStore 正确执行 SQL 参数化读写、按 sid/sub 吊销与 jti 防重放", async () => {
  const rows = new Map();
  const jtis = new Map();

  const mockDb = {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          if (sql.includes('FROM "auth_server_sessions"')) {
            return rows.get(args[0]) ?? null;
          }
          if (sql.includes('FROM "auth_logout_jti"')) {
            return jtis.get(args[0]) ?? null;
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (sql.startsWith('INSERT INTO "auth_server_sessions"')) {
            const [id, sub, sid, idToken, claimsJson, expiresAt, createdAt] = args;
            rows.set(id, { id, sub, sid, idToken, claimsJson, expiresAt, createdAt });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.startsWith('DELETE FROM "auth_server_sessions" WHERE "id"')) {
            const existed = rows.delete(args[0]);
            return { success: true, meta: { changes: existed ? 1 : 0 } };
          }
          if (sql.startsWith('DELETE FROM "auth_server_sessions" WHERE "sid"')) {
            let changes = 0;
            for (const [id, row] of rows) {
              const sidMatches = row.sid === args[0];
              const subMatches = args.length > 1 ? row.sub === args[1] : true;
              if (sidMatches && subMatches) {
                rows.delete(id);
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (sql.startsWith('DELETE FROM "auth_server_sessions" WHERE "expiresAt"')) {
            let changes = 0;
            for (const [id, row] of rows) {
              if (Number(row.expiresAt) <= Number(args[0])) {
                rows.delete(id);
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (sql.startsWith('DELETE FROM "auth_logout_jti" WHERE "expiresAt"')) {
            let changes = 0;
            for (const [jti, row] of jtis) {
              if (Number(row.expiresAt) <= Number(args[0])) {
                jtis.delete(jti);
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (sql.startsWith('DELETE FROM "auth_server_sessions" WHERE "sub"')) {
            let changes = 0;
            for (const [id, row] of rows) {
              if (row.sub === args[0]) {
                rows.delete(id);
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (sql.startsWith('INSERT INTO "auth_logout_jti"')) {
            jtis.set(args[0], { jti: args[0], expiresAt: args[1] });
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  };

  const store = d1SessionStore(mockDb);
  const future = Date.now() + 60_000;
  await store.set({ id: "s1", sub: "u1", sid: "sid-a", claims: { sub: "u1" }, expiresAt: future, createdAt: Date.now() });
  await store.set({ id: "s2", sub: "u1", sid: "sid-b", claims: { sub: "u1" }, expiresAt: future, createdAt: Date.now() });

  const loaded = await store.get("s1");
  assert.equal(loaded?.sid, "sid-a");
  assert.equal(await store.revokeBySid("sid-a"), 1);
  assert.equal(await store.get("s1"), null);
  assert.equal((await store.get("s2"))?.id, "s2");
  assert.equal(await store.revokeBySub("u1"), 1);
  assert.equal(await store.get("s2"), null);

  assert.equal(await store.isJtiSeen("jti-1"), false);
  await store.markJtiSeen("jti-1", future);
  assert.equal(await store.isJtiSeen("jti-1"), true);
});

test("verifyWebhook 校验合法签名、双密钥轮换、篡改/超窗/重放拦截，verifySmsGatewayRequest 解析载荷", async () => {
  const rawSecret = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
  const newSecret = `whsec_${Buffer.from("fedcba9876543210fedcba9876543210").toString("base64")}`;
  const nowSec = Math.floor(Date.now() / 1000);
  const rawBody = JSON.stringify({ event: "user.banned", data: { sub: "sub_1" } });
  const msgId = "msg_001";
  const sig = await signStandardWebhook(rawSecret, msgId, nowSec, rawBody);

  const seen = new Set();
  const replayStore = {
    has: (id) => seen.has(id),
    add: (id) => seen.add(id),
  };

  // 1) 双密钥轮换验签通过
  const verified = await verifyWebhook(
    {
      "webhook-id": msgId,
      "webhook-timestamp": String(nowSec),
      "webhook-signature": sig,
    },
    rawBody,
    [newSecret, rawSecret],
    { nowSec, replayStore },
  );
  assert.equal(verified.id, msgId);
  assert.equal(verified.payload.event, "user.banned");

  // 2) 重放拦截
  await assert.rejects(
    verifyWebhook(
      { "webhook-id": msgId, "webhook-timestamp": String(nowSec), "webhook-signature": sig },
      rawBody,
      rawSecret,
      { nowSec, replayStore },
    ),
    (err) => err instanceof BandAuthServerError && err.code === "webhook_replay_detected",
  );

  // 3) 篡改载荷拦截
  await assert.rejects(
    verifyWebhook(
      { "webhook-id": "msg_002", "webhook-timestamp": String(nowSec), "webhook-signature": sig },
      JSON.stringify({ event: "tampered" }),
      rawSecret,
      { nowSec },
    ),
    (err) => err instanceof BandAuthServerError && err.code === "invalid_webhook_signature",
  );

  // 4) 超过 ±5 分钟时间窗拦截
  await assert.rejects(
    verifyWebhook(
      { "webhook-id": "msg_003", "webhook-timestamp": String(nowSec - 400), "webhook-signature": sig },
      rawBody,
      rawSecret,
      { nowSec },
    ),
    (err) => err instanceof BandAuthServerError && err.code === "webhook_timestamp_expired",
  );

  // 5) verifySmsGatewayRequest 验签与解析
  const smsBody = JSON.stringify({
    event: "sms.otp.send",
    poolId: "pool_main",
    tenantId: "ten_1",
    phoneNumber: "+8613800138000",
    code: "654321",
    timestamp: new Date().toISOString(),
  });
  const smsSig = await signStandardWebhook(rawSecret, "sms_1", nowSec, smsBody);
  const smsReq = new Request("https://sms.customer.test/hook", {
    method: "POST",
    headers: {
      "webhook-id": "sms_1",
      "webhook-timestamp": String(nowSec),
      "webhook-signature": smsSig,
    },
    body: smsBody,
  });
  const parsedSms = await verifySmsGatewayRequest(smsReq, smsBody, rawSecret, { nowSec });
  assert.equal(parsedSms.phone, "+8613800138000");
  assert.equal(parsedSms.code, "654321");
  assert.equal(parsedSms.purpose, "otp");
  assert.equal(parsedSms.poolId, "pool_main");
});

test("createManagementClient 与 issueWidgetToken 请求路径、Basic/Bearer 鉴权与响应正确", async () => {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method, headers: init.headers, body: init.body });
    if (String(url).endsWith("/oauth2/token")) {
      return new Response(JSON.stringify({ access_token: "m2m_at_1", expires_in: 300 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (String(url).endsWith("/platform/widgets/token")) {
      return new Response(
        JSON.stringify({
          token: "wt_jwt_1",
          tokenType: "Bearer",
          expiresIn: 900,
          expiresAt: "2027-01-01T00:00:00Z",
          scopes: ["widgets:users:read"],
          poolId: "pool_1",
          siteId: "site_1",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ users: [], total: 0, ok: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  // 默认 Basic Auth 模式
  const mgmt = createManagementClient({
    baseUrl: "https://auth.example.test",
    clientId: "cid_m2m",
    clientSecret: "sec_m2m",
    fetch: fetchImpl,
  });
  await mgmt.listUsers({ q: "alice", limit: 20 });
  await mgmt.banUser({ sub: "sub/with/slash", reason: "abuse" });
  await mgmt.writeClaim({ sub: "sub_1", claimName: "plan", value: "pro" });
  await mgmt.createOrganization({ name: "Acme", slug: "acme" });
  await mgmt.listAuditLogs({ limit: 10 });

  assert.match(calls[0].headers.authorization, /^Basic /);
  assert.equal(calls[0].url, "https://auth.example.test/platform/m2m/users?q=alice&limit=20");
  assert.equal(calls[1].url, "https://auth.example.test/platform/m2m/users/ban");
  assert.equal(calls[2].method, "PUT");
  assert.equal(calls[3].url, "https://auth.example.test/platform/m2m/organizations");

  // 可选 client_credentials 换票缓存模式
  const mgmtBearer = createManagementClient({
    baseUrl: "https://auth.example.test",
    clientId: "cid_m2m",
    clientSecret: "sec_m2m",
    tokenEndpoint: "https://auth.example.test/oauth2/token",
    fetch: fetchImpl,
  });
  await mgmtBearer.getUser("sub_1");
  await mgmtBearer.listOrganizations();
  const tokenCalls = calls.filter((c) => c.url.endsWith("/oauth2/token"));
  assert.equal(tokenCalls.length, 1);
  assert.equal(calls[calls.length - 1].headers.authorization, "Bearer m2m_at_1");

  // issueWidgetToken
  const widgetRes = await issueWidgetToken(
    {
      baseUrl: "https://auth.example.test",
      clientId: "cid_m2m",
      clientSecret: "sec_m2m",
      fetch: fetchImpl,
    },
    { actorSub: "admin_sub_1", scopes: ["widgets:users:read"] },
  );
  assert.equal(widgetRes.token, "wt_jwt_1");
  assert.equal(widgetRes.expiresIn, 900);
});

test("R3-2/4/5/7：cookieSecret>=32、pending AES-GCM 加密与域分离、logout CSRF 与 redirect 白名单、basePath='/'、callback 清 pending", async () => {
  assert.throws(
    () =>
      createBandAuthHandlers({
        issuer: ISSUER,
        clientId: CLIENT_ID,
        clientSecret: CLIENT_SECRET,
        redirectUri: REDIRECT_URI,
        cookieSecret: "short-secret-under-32",
      }),
    (err) => err instanceof BandAuthServerError && err.code === "invalid_config",
  );

  // SameSite=None 强制 Secure
  assert.match(serializeCookie("c", "v", { sameSite: "None", secure: false }), /; Secure;/);

  // 用途域分离 + 非两段 / 非 Base64URL 拒签
  const sessSig = await signCookiePayload("hello", COOKIE_SECRET, "session");
  assert.equal(await verifyCookiePayload(sessSig, COOKIE_SECRET, "session"), "hello");
  assert.equal(await verifyCookiePayload(sessSig, COOKIE_SECRET, "pending"), null);
  assert.equal(await verifyCookiePayload("bad.part!invalid", COOKIE_SECRET, "session"), null);
  assert.equal(await verifyCookiePayload("a.b.c", COOKIE_SECRET, "session"), null);

  const encPending = await encryptCookiePayload('{"verifier":"secret-pkce"}', COOKIE_SECRET, "pending");
  assert.ok(encPending.startsWith("v1."));
  assert.equal(await decryptCookiePayload(encPending, COOKIE_SECRET, "session"), null);
  assert.equal(await decryptCookiePayload(encPending, COOKIE_SECRET, "pending"), '{"verifier":"secret-pkce"}');

  // basePath: "/" 5 路由正常命中 + start 密文不泄露 verifier/nonce + callback 失败清除 pending cookie
  const rootAuth = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: "https://app.example.test/callback",
    cookieSecret: COOKIE_SECRET,
    basePath: "/",
    jwks: { keys: [edPublicJwk] },
    postLogoutRedirectUri: "https://app.example.test/",
    allowedPostLogoutRedirectUris: ["https://portal.example.test/after-logout"],
    fetch: async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 }),
  });

  const rootSessRes = await rootAuth.handler(new Request("https://app.example.test/session"));
  assert.equal(rootSessRes.status, 200);
  assert.deepEqual(await rootSessRes.json(), { authenticated: false, session: null, user: null });

  const startRes = await rootAuth.handler(new Request("https://app.example.test/start"));
  assert.equal(startRes.status, 302);
  const startAuthUrl = new URL(startRes.headers.get("location"));
  const rawPendingCookie = parseCookies(extractCookiesFromResponse(startRes)).get("ba_oidc_pending");
  assert.ok(rawPendingCookie && rawPendingCookie.startsWith("v1."));
  assert.equal(rawPendingCookie.includes("nonce"), false);
  assert.equal(rawPendingCookie.includes(startAuthUrl.searchParams.get("nonce")), false);

  // callback 换票失败附带清除 pendingCookie (Max-Age=0)
  const failCbRes = await rootAuth.handler(
    new Request(`https://app.example.test/callback?code=bad&state=${startAuthUrl.searchParams.get("state")}`, {
      headers: { cookie: extractCookiesFromResponse(startRes) },
    }),
  );
  assert.equal(failCbRes.status, 400);
  assert.match(failCbRes.headers.get("set-cookie") ?? "", /ba_oidc_pending=.*Max-Age=0/);

  // logout CSRF：跨站 Sec-Fetch-Site / Origin 不匹配返 403
  const crossSiteLogout = await rootAuth.handler(
    new Request("https://app.example.test/logout", {
      method: "POST",
      headers: { "sec-fetch-site": "cross-site", origin: "https://app.example.test" },
    }),
  );
  assert.equal(crossSiteLogout.status, 403);

  const badOriginLogout = await rootAuth.handler(
    new Request("https://app.example.test/logout", {
      method: "POST",
      headers: { origin: "https://evil.example.test" },
    }),
  );
  assert.equal(badOriginLogout.status, 403);

  // logout post_logout_redirect_uri：外域/协议相对拒绝 400，相对路径与白名单放行 302
  for (const evil of ["https://evil.example/phish", "//evil.example/phish"]) {
    const evilRes = await rootAuth.handler(
      new Request(`https://app.example.test/logout?post_logout_redirect_uri=${encodeURIComponent(evil)}`, {
        method: "POST",
        headers: { origin: "https://app.example.test" },
      }),
    );
    assert.equal(evilRes.status, 400);
  }

  const relRes = await rootAuth.handler(
    new Request("https://app.example.test/logout?post_logout_redirect_uri=%2Fbye", {
      method: "POST",
      headers: { origin: "https://app.example.test" },
    }),
  );
  assert.equal(relRes.status, 302);
  assert.equal(new URL(relRes.headers.get("location")).searchParams.get("post_logout_redirect_uri"), "https://app.example.test/bye");

  const allowRes = await rootAuth.handler(
    new Request(
      `https://app.example.test/logout?post_logout_redirect_uri=${encodeURIComponent("https://portal.example.test/after-logout")}`,
      { method: "POST", headers: { origin: "https://app.example.test" } },
    ),
  );
  assert.equal(allowRes.status, 302);
  assert.equal(
    new URL(allowRes.headers.get("location")).searchParams.get("post_logout_redirect_uri"),
    "https://portal.example.test/after-logout",
  );
});

test("R3-5/7：backchannel 吊销异常不写 jti 可重试与 TTL 覆盖、verifyWebhook 先验签再判重、D1 损坏 JSON 自愈与 pruneExpired、management 禁 3xx", async () => {
  // 1) backchannel revokeBySid 抛错时不写 jti，恢复后可重投成功，且 TTL >= (exp + 60) * 1000
  const baseStore = memorySessionStore();
  let failRevoke = true;
  let capturedJtiExp = 0;
  const flakyStore = {
    ...baseStore,
    async revokeBySid(sid, expectedSub) {
      if (failRevoke) throw new Error("transient d1 error");
      return baseStore.revokeBySid(sid, expectedSub);
    },
    async markJtiSeen(jti, expiresAtMs) {
      capturedJtiExp = expiresAtMs;
      return baseStore.markJtiSeen(jti, expiresAtMs);
    },
  };
  await flakyStore.set({
    id: "sess-a",
    sub: "sub-a",
    sid: "sid-shared",
    claims: { sub: "sub-a" },
    expiresAt: Date.now() + 60_000,
    createdAt: Date.now(),
  });
  await flakyStore.set({
    id: "sess-b",
    sub: "sub-b",
    sid: "sid-shared",
    claims: { sub: "sub-b" },
    expiresAt: Date.now() + 60_000,
    createdAt: Date.now(),
  });

  const auth = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    sessionStore: flakyStore,
    jwks: { keys: [edPublicJwk] },
  });

  const now = Math.floor(Date.now() / 1000);
  const expSec = now + 90;
  const logoutToken = await signJwt(
    {
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "sub-a",
      sid: "sid-shared",
      jti: "jti-retry-1",
      iat: now,
      exp: expSec,
      events: { "http://schemas.openid.net/event/backchannel-logout": {} },
    },
    { typ: "logout+jwt" },
  );

  const errRes = await auth.handler(
    new Request("https://app.example.test/api/auth/backchannel", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ logout_token: logoutToken }).toString(),
    }),
  );
  assert.equal(errRes.status, 500);
  assert.equal(await flakyStore.isJtiSeen("jti-retry-1"), false);

  failRevoke = false;
  const okRes = await auth.handler(
    new Request("https://app.example.test/api/auth/backchannel", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ logout_token: logoutToken }).toString(),
    }),
  );
  assert.equal(okRes.status, 200);
  assert.equal((await okRes.json()).revoked, 1);
  assert.equal(await flakyStore.get("sess-a"), null);
  assert.equal((await flakyStore.get("sess-b"))?.sub, "sub-b", "expectedSub 应防止跨 sub 误吊销");
  assert.ok(capturedJtiExp >= (expSec + 60) * 1000);

  // 2) verifyWebhook：重复 id 但错误签名 -> 401（绝不调 isDuplicateId 漏 409 Oracle）
  const whSecret = `whsec_${Buffer.from("0123456789abcdef0123456789abcdef").toString("base64")}`;
  const nowSec = Math.floor(Date.now() / 1000);
  let dupChecked = false;
  await assert.rejects(
    verifyWebhook(
      {
        "webhook-id": "msg_already_seen",
        "webhook-timestamp": String(nowSec),
        "webhook-signature": "v1,aW52YWxpZA==",
      },
      '{"event":"user.banned"}',
      whSecret,
      {
        nowSec,
        isDuplicateId: async () => {
          dupChecked = true;
          return true;
        },
      },
    ),
    (err) => err instanceof BandAuthServerError && err.status === 401 && err.code === "invalid_webhook_signature",
  );
  assert.equal(dupChecked, false);

  // 3) d1SessionStore 损坏 claimsJson 自愈删行 + pruneExpired
  const rows = new Map([
    [
      "corrupt-1",
      {
        id: "corrupt-1",
        sub: "u1",
        sid: "s1",
        idToken: null,
        claimsJson: "{not-json",
        expiresAt: Date.now() + 60_000,
        createdAt: Date.now(),
      },
    ],
    [
      "expired-1",
      {
        id: "expired-1",
        sub: "u2",
        sid: "s2",
        idToken: null,
        claimsJson: "{}",
        expiresAt: Date.now() - 1000,
        createdAt: Date.now() - 2000,
      },
    ],
  ]);
  const jtis = new Map([["expired-jti", { jti: "expired-jti", expiresAt: Date.now() - 1000 }]]);
  const d1 = d1SessionStore({
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          if (sql.includes('FROM "auth_server_sessions"')) return rows.get(args[0]) ?? null;
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (sql.startsWith('DELETE FROM "auth_server_sessions" WHERE "id"')) {
            return { success: true, meta: { changes: rows.delete(args[0]) ? 1 : 0 } };
          }
          if (sql.startsWith('DELETE FROM "auth_server_sessions" WHERE "expiresAt"')) {
            let changes = 0;
            for (const [id, row] of rows) {
              if (row.expiresAt <= args[0]) {
                rows.delete(id);
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (sql.startsWith('DELETE FROM "auth_logout_jti" WHERE "expiresAt"')) {
            let changes = 0;
            for (const [id, row] of jtis) {
              if (row.expiresAt <= args[0]) {
                jtis.delete(id);
                changes += 1;
              }
            }
            return { success: true, meta: { changes } };
          }
          return { success: true, meta: { changes: 0 } };
        },
      };
      return stmt;
    },
  });
  assert.equal(await d1.get("corrupt-1"), null);
  assert.equal(rows.has("corrupt-1"), false, "损坏 JSON 行应自动删除自愈");
  const pruned = await d1.pruneExpired();
  assert.equal(pruned.sessions, 1);
  assert.equal(pruned.jtis, 1);

  // 4) management & widget token 3xx 禁用跟随 + metadata 透传
  const redirectFetch = async (_u, init) => {
    assert.equal(init.redirect, "manual");
    return new Response(null, { status: 302, headers: { location: "https://evil.test/" } });
  };
  const mgmtRedirect = createManagementClient({
    baseUrl: "https://auth.example.test",
    clientId: "cid",
    clientSecret: "sec",
    fetch: redirectFetch,
  });
  await assert.rejects(() => mgmtRedirect.listUsers(), (err) => err instanceof BandAuthServerError);
  await assert.rejects(
    () =>
      issueWidgetToken(
        { baseUrl: "https://auth.example.test", clientId: "cid", clientSecret: "sec", fetch: redirectFetch },
        { actorSub: "sub_1", scopes: ["widgets:users:read"] },
      ),
    (err) => err instanceof BandAuthServerError,
  );
  // 代理工具导出的路径越界与头清洗基础断言
  assert.throws(
    () => buildSafeProxyTarget("https://auth.example.test/t/acme", "/api/auth/%2e%2e/other", "", { prefix: "/api/auth" }),
    (err) => err instanceof BandAuthServerError && err.status === 400,
  );
  const cleanedReqHeaders = buildProxyRequestHeaders(
    { "x-forwarded-for": "1.2.3.4", "cf-connecting-ip": "9.9.9.9" },
    new URL("https://app.example.test/api/auth/session"),
  );
  assert.equal(cleanedReqHeaders.get("x-forwarded-for"), null);
  assert.equal(cleanedReqHeaders.get("cf-connecting-ip"), null);
  const rewritten = rewriteUpstreamSetCookie(
    new Headers([["set-cookie", "s=1; Domain=auth.example.test; Path=/t/acme; Secure; SameSite=None"]]),
    false,
  );
  assert.match(rewritten.get("set-cookie") ?? "", /SameSite=Lax/);
});

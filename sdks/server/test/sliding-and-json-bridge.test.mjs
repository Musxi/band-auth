import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildProxyRequestHeaders,
  buildUpstreamProxyHeaders,
  createBandAuthHandlers,
  d1SessionStore,
  hasSessionCookie,
  memorySessionStore,
  parseCookies,
  rewriteUpstreamSetCookie,
  serializeSessionCookiePayload,
  signCookiePayload,
} from "../dist/index.js";

const ISSUER = "https://auth.example.test";
const CLIENT_ID = "cid_chg05";
const CLIENT_SECRET = "sec_chg05_secret";
const REDIRECT_URI = "https://app.example.test/api/auth/callback";
const COOKIE_SECRET = "chg05-cookie-secret-at-least-32-chars";

const b64u = (input) =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");

const edKeyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const edPublicJwk = {
  ...(await crypto.subtle.exportKey("jwk", edKeyPair.publicKey)),
  kid: "chg05-ed-1",
  alg: "EdDSA",
  use: "sig",
};

async function signJwt(payload, headerOverrides = {}) {
  const head = b64u(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: "chg05-ed-1", ...headerOverrides }));
  const body = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign(
    { name: "Ed25519" },
    edKeyPair.privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
}

function extractCookiePairs(response) {
  return (response.headers.getSetCookie?.() ?? [])
    .map((line) => line.split(";")[0])
    .filter(Boolean)
    .join("; ");
}

test("JSON OIDC 换票桥（?format=json 与 Accept: application/json）：start/callback 无 302 建会话与错误 JSON", async () => {
  const store = memorySessionStore();
  let expectedNonce = "";
  let failTokenExchange = false;

  const fetchImpl = async (target) => {
    if (String(target).endsWith("/oauth2/token")) {
      if (failTokenExchange) {
        return new Response(JSON.stringify({ error: "invalid_grant", error_description: "code expired" }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const idToken = await signJwt({
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "user-json-1",
        sid: "sid-json-1",
        nonce: expectedNonce,
        iat: nowSec,
        exp: nowSec + 600,
        email: "reader@example.test",
      });
      return new Response(
        JSON.stringify({ access_token: "at_json", id_token: idToken, token_type: "Bearer", expires_in: 600 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (String(target).endsWith("/oauth2/userinfo")) {
      return new Response(
        JSON.stringify({ sub: "user-json-1", email: "reader@example.test", name: "JSON Reader" }),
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
  });

  // 1) ?format=json start 返回 200 JSON + ba_oidc_pending HttpOnly Cookie
  const startRes = await auth.handler(
    new Request("https://app.example.test/api/auth/start?format=json&return_to=%2Farticles%2F42"),
  );
  assert.equal(startRes.status, 200);
  assert.equal(startRes.headers.get("cache-control"), "no-store");
  const startBody = await startRes.json();
  assert.equal(startBody.ok, true);
  assert.ok(startBody.authorizeUrl.startsWith(`${ISSUER}/oauth2/authorize?`));
  assert.ok(startBody.oauthQuery && !startBody.oauthQuery.startsWith("?"));
  assert.ok(startBody.state);

  const authParams = new URLSearchParams(startBody.oauthQuery);
  assert.equal(authParams.get("state"), startBody.state);
  assert.equal(authParams.get("code_challenge_method"), "S256");
  expectedNonce = authParams.get("nonce") ?? "";
  assert.ok(expectedNonce);

  const startSetCookies = startRes.headers.getSetCookie();
  assert.equal(startSetCookies.length, 1);
  assert.match(startSetCookies[0], /^ba_oidc_pending=/);
  assert.match(startSetCookies[0], /HttpOnly/);
  const pendingCookie = extractCookiePairs(startRes);

  // 2) ?format=json callback 换票验签成功 -> 200 JSON + 清除 pending + 种下 HttpOnly ba_session
  const cbRes = await auth.handler(
    new Request(
      `https://app.example.test/api/auth/callback?code=code_ok&state=${encodeURIComponent(startBody.state)}&format=json`,
      { headers: { cookie: pendingCookie } },
    ),
  );
  assert.equal(cbRes.status, 200);
  const cbBody = await cbRes.json();
  assert.equal(cbBody.ok, true);
  assert.equal(cbBody.authenticated, true);
  assert.equal(cbBody.returnTo, "/articles/42");
  assert.equal(cbBody.user.sub, "user-json-1");
  assert.equal(cbBody.user.email, "reader@example.test");

  const cbSetCookies = cbRes.headers.getSetCookie();
  assert.ok(cbSetCookies.some((c) => /^ba_oidc_pending=.*Max-Age=0/.test(c)));
  const sessionSetCookie = cbSetCookies.find((c) => /^ba_session=/.test(c));
  assert.ok(sessionSetCookie && /HttpOnly/.test(sessionSetCookie));

  const sessionCookie = sessionSetCookie.split(";")[0];
  const sessRes = await auth.handler(
    new Request("https://app.example.test/api/auth/session", { headers: { cookie: sessionCookie } }),
  );
  const sessBody = await sessRes.json();
  assert.equal(sessBody.authenticated, true);
  assert.equal(sessBody.user.sub, "user-json-1");

  // 3) Accept: application/json（不带 ?format=json）同样进入 JSON 模式，且异常返回结构化错误 JSON 不 302
  const acceptStart = await auth.handler(
    new Request("https://app.example.test/api/auth/start", {
      method: "POST",
      headers: { accept: "application/json" },
    }),
  );
  assert.equal(acceptStart.status, 200);
  const acceptStartBody = await acceptStart.json();
  assert.equal(acceptStartBody.ok, true);

  // OAuth error 分支返回 401 结构化 JSON
  const errOauthRes = await auth.handler(
    new Request("https://app.example.test/api/auth/callback?error=access_denied&error_description=cancelled&format=json", {
      headers: { cookie: extractCookiePairs(acceptStart) },
    }),
  );
  assert.equal(errOauthRes.status, 401);
  const errOauthBody = await errOauthRes.json();
  assert.equal(errOauthBody.ok, false);
  assert.equal(errOauthBody.error, "access_denied");

  // state 篡改返回 400 结构化 JSON
  const badStateRes = await auth.handler(
    new Request("https://app.example.test/api/auth/callback?code=c1&state=tampered&format=json", {
      headers: { cookie: extractCookiePairs(acceptStart) },
    }),
  );
  assert.equal(badStateRes.status, 400);
  assert.equal((await badStateRes.json()).error, "invalid_state");

  // 换票失败返回 400 结构化 JSON
  failTokenExchange = true;
  const failExchangeRes = await auth.handler(
    new Request(
      `https://app.example.test/api/auth/callback?code=expired&state=${encodeURIComponent(acceptStartBody.state)}`,
      {
        headers: {
          cookie: extractCookiePairs(acceptStart),
          accept: "application/json",
        },
      },
    ),
  );
  assert.equal(failExchangeRes.status, 400);
  const failBody = await failExchangeRes.json();
  assert.equal(failBody.ok, false);
  assert.ok(failBody.error);
});

test("BFF 滑动续期：剩余 <50% 触发、10 并发 Single-Flight 仅写 1 次、最小间隔节流与绝对超时严格拒签", async () => {
  const baseStore = memorySessionStore();
  let setCalls = 0;
  let nowMs = Date.now();

  const instrumentedStore = {
    ...baseStore,
    async set(record) {
      setCalls += 1;
      // 模拟异步 D1 写入延迟，充分验证 10 并发 Single-Flight Promise 合并
      await new Promise((resolve) => setTimeout(resolve, 25));
      return baseStore.set(record);
    },
  };

  // 空闲 100s，绝对 180s，阈值 50% (50s)，写节流 60s
  const auth = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    sessionStore: instrumentedStore,
    now: () => nowMs,
    slidingSession: {
      enabled: true,
      idleTtlSec: 100,
      absoluteTtlSec: 180,
      renewThresholdRatio: 0.5,
      minWriteIntervalSec: 60,
    },
  });

  const startMs = nowMs;
  const sessionId = "sess_sliding_1";
  const initialRecord = {
    id: sessionId,
    sub: "user_slide_1",
    sid: "idp_sid_1",
    claims: { sub: "user_slide_1", email: "slide@example.test" },
    createdAt: startMs,
    expiresAt: startMs + 100_000,
    absoluteExpiresAt: startMs + 180_000,
  };
  await baseStore.set(initialRecord);

  const makeCookie = async (expMs) => {
    const signed = await signCookiePayload(
      serializeSessionCookiePayload(sessionId, expMs),
      COOKIE_SECRET,
      "session",
    );
    return `ba_session=${encodeURIComponent(signed)}`;
  };

  let cookieHeader = await makeCookie(initialRecord.expiresAt);

  // 1) 过去 30s（剩余 70s >= 50s）：不触发续期，0 次 store.set，无 Set-Cookie
  nowMs = startMs + 30_000;
  const noSlideRes = await auth.session(
    new Request("https://app.example.test/api/auth/session", { headers: { cookie: cookieHeader } }),
  );
  assert.equal(noSlideRes.status, 200);
  assert.equal(setCalls, 0);
  assert.equal(noSlideRes.headers.getSetCookie().length, 0);

  // 2) 过去 60s（剩余 40s < 50s）：10 笔并发请求命中同一 sid，底层 store.set 严格仅写入 1 次
  nowMs = startMs + 60_000;
  const concurrentResponses = await Promise.all(
    Array.from({ length: 10 }, () =>
      auth.session(
        new Request("https://app.example.test/api/auth/session", { headers: { cookie: cookieHeader } }),
      ),
    ),
  );
  assert.equal(setCalls, 1, "10 笔并发请求应通过 Single-Flight 合并为 1 次底层 store.set 写入");

  const expectedFirstRenewalExp = startMs + 60_000 + 100_000; // 160s (< 180s 绝对上限)
  for (const res of concurrentResponses) {
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.authenticated, true);
    assert.equal(body.session.expiresAt, expectedFirstRenewalExp);
    assert.equal(body.session.absoluteExpiresAt, startMs + 180_000);
    const sc = res.headers.getSetCookie();
    assert.equal(sc.length, 1);
    assert.match(sc[0], /^ba_session=.*HttpOnly/);
  }

  // 更新为续期后的新 Cookie
  cookieHeader = concurrentResponses[0].headers.getSetCookie()[0].split(";")[0];

  // 3) 最小写间隔节流验证：仅前进 20s（距上次写入 20s < 60s），即使人为把剩余寿命调低也不重复写
  nowMs = startMs + 80_000;
  await baseStore.set({
    ...initialRecord,
    expiresAt: nowMs + 10_000, // 剩余 10s < 50s，但处于 60s 写节流窗口内
  });
  const throttledRes = await auth.session(
    new Request("https://app.example.test/api/auth/session", { headers: { cookie: cookieHeader } }),
  );
  assert.equal(throttledRes.status, 200);
  assert.equal((await throttledRes.json()).authenticated, true);
  assert.equal(setCalls, 1, "60s 最小写间隔节流窗口内不得重复写入 store.set");
  assert.equal(throttledRes.headers.getSetCookie().length, 0);

  // 4) 推进至 125s（距上次写入 65s > 60s 且剩余 < 50%）：续期写入第 2 次，且 expiresAt 严格钳制在 absoluteExpiresAt (180s)
  nowMs = startMs + 125_000;
  await baseStore.set({
    ...initialRecord,
    expiresAt: startMs + 160_000, // 剩余 35s < 50s
  });
  const cappedRes = await auth.session(
    new Request("https://app.example.test/api/auth/session", { headers: { cookie: cookieHeader } }),
  );
  assert.equal(setCalls, 2);
  const cappedBody = await cappedRes.json();
  assert.equal(cappedBody.authenticated, true);
  assert.equal(cappedBody.session.expiresAt, startMs + 180_000, "顺延上限不得超过 absoluteExpiresAt");
  cookieHeader = cappedRes.headers.getSetCookie()[0].split(";")[0];

  // 5) 超过 absoluteExpiresAt (181s)：即使 store 中人为把 expiresAt 拉长、Cookie exp 未到期，也必须严格拒绝续期返回未登录
  nowMs = startMs + 181_000;
  await baseStore.set({
    ...initialRecord,
    expiresAt: startMs + 300_000,
    absoluteExpiresAt: startMs + 180_000,
  });
  const longCookie = await makeCookie(startMs + 300_000);
  const absExpiredRes = await auth.session(
    new Request("https://app.example.test/api/auth/session", { headers: { cookie: longCookie } }),
  );
  assert.equal(absExpiredRes.status, 200);
  assert.deepEqual(await absExpiredRes.json(), { authenticated: false, session: null, user: null });
  assert.equal(setCalls, 2, "超过 absoluteExpiresAt 后绝不触发续期写入");
  assert.equal(await baseStore.get(sessionId), null, "超过绝对上限的会话应被立即清理");
});

test("appendLoggedOutParam 登出附加 logged_out=1 防反弹 & hasSessionCookie 零 DB 开销预判", async () => {
  let getCalls = 0;
  let setCalls = 0;
  const baseStore = memorySessionStore();
  const spyStore = {
    ...baseStore,
    async get(id) {
      getCalls += 1;
      return baseStore.get(id);
    },
    async set(rec) {
      setCalls += 1;
      return baseStore.set(rec);
    },
  };

  const auth = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    sessionStore: spyStore,
    postLogoutRedirectUri: "https://app.example.test/",
    appendLoggedOutParam: true,
    slidingSession: { idleTtlSec: 100, renewThresholdRatio: 0.5 },
  });

  // 1) hasSessionCookie 零 DB 开销
  assert.equal(hasSessionCookie(new Request("https://app.example.test/")), false);
  assert.equal(hasSessionCookie(new Request("https://app.example.test/", { headers: { cookie: "foo=1; ba_session=  " } })), false);
  assert.equal(hasSessionCookie(new Request("https://app.example.test/", { headers: { cookie: "ba_session=tok.sig" } })), true);
  assert.equal(auth.hasSessionCookie(new Request("https://app.example.test/", { headers: { cookie: "ba_session=tok.sig" } })), true);
  assert.equal(getCalls, 0, "hasSessionCookie 严禁触发任何 sessionStore.get 查询");

  // 2) 登出时附加 logged_out=1，且即使会话处于续期窗口也不误写 store.set
  const now = Date.now();
  await baseStore.set({
    id: "sess_logout_1",
    sub: "u_logout",
    sid: "sid_logout",
    idToken: "id_tok_hint",
    claims: { sub: "u_logout" },
    createdAt: now - 80_000,
    expiresAt: now + 20_000, // < 50%
    absoluteExpiresAt: now + 500_000,
  });
  const signed = await signCookiePayload(
    serializeSessionCookiePayload("sess_logout_1", now + 20_000),
    COOKIE_SECRET,
    "session",
  );
  const logoutRes = await auth.handler(
    new Request("https://app.example.test/api/auth/logout", {
      method: "POST",
      headers: {
        cookie: `ba_session=${encodeURIComponent(signed)}`,
        origin: "https://app.example.test",
      },
    }),
  );
  assert.equal(logoutRes.status, 302);
  const endSessionUrl = new URL(logoutRes.headers.get("location"));
  assert.equal(endSessionUrl.searchParams.get("post_logout_redirect_uri"), "https://app.example.test/?logged_out=1");
  assert.equal(setCalls, 0, "logout 读取旧会话时不得误触发滑动续期 store.set");
  assert.equal(parseCookies(extractCookiePairs(logoutRes)).get("ba_session"), "");
  assert.match(logoutRes.headers.get("set-cookie") ?? "", /ba_session=.*Max-Age=0/);

  // 3) JSON 模式登出返回 200 JSON { ok: true, endSessionUrl }
  const jsonLogoutRes = await auth.handler(
    new Request("https://app.example.test/api/auth/logout?format=json&post_logout_redirect_uri=%2Fgoodbye%3Ffrom%3Dnav", {
      method: "POST",
      headers: { origin: "https://app.example.test" },
    }),
  );
  assert.equal(jsonLogoutRes.status, 200);
  const jsonLogoutBody = await jsonLogoutRes.json();
  assert.equal(jsonLogoutBody.ok, true);
  assert.equal(
    new URL(jsonLogoutBody.endSessionUrl).searchParams.get("post_logout_redirect_uri"),
    "https://app.example.test/goodbye?from=nav&logged_out=1",
  );
});

test("d1SessionStore 支持 absoluteExpiresAt 读写并向后兼容缺列存量旧表", async () => {
  // 1) 新表模式（含 absoluteExpiresAt 列）
  const newRows = new Map();
  const newDb = {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          return newRows.get(args[0]) ?? null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (sql.startsWith('INSERT INTO "auth_server_sessions"')) {
            const [id, sub, sid, idToken, claimsJson, expiresAt, createdAt, absoluteExpiresAt] = args;
            newRows.set(id, { id, sub, sid, idToken, claimsJson, expiresAt, createdAt, absoluteExpiresAt });
          } else if (sql.startsWith('DELETE FROM "auth_server_sessions"')) {
            newRows.delete(args[0]);
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  const d1New = d1SessionStore(newDb);
  const now = Date.now();
  await d1New.set({
    id: "d1-abs-1",
    sub: "u1",
    claims: { sub: "u1" },
    createdAt: now,
    expiresAt: now + 60_000,
    absoluteExpiresAt: now + 120_000,
  });
  const loadedNew = await d1New.get("d1-abs-1");
  assert.equal(loadedNew?.absoluteExpiresAt, now + 120_000);

  // 2) 旧表模式（缺少 absoluteExpiresAt 列时自动降级，零报错）
  const legacyRows = new Map();
  const legacyDb = {
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          if (sql.includes("absoluteExpiresAt")) throw new Error("no such column: absoluteExpiresAt");
          return legacyRows.get(args[0]) ?? null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (sql.includes("absoluteExpiresAt")) throw new Error("no such column: absoluteExpiresAt");
          if (sql.startsWith('INSERT INTO "auth_server_sessions"')) {
            const [id, sub, sid, idToken, claimsJson, expiresAt, createdAt] = args;
            legacyRows.set(id, { id, sub, sid, idToken, claimsJson, expiresAt, createdAt });
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  const d1Legacy = d1SessionStore(legacyDb);
  await d1Legacy.set({
    id: "d1-legacy-1",
    sub: "u2",
    claims: { sub: "u2" },
    createdAt: now,
    expiresAt: now + 60_000,
    absoluteExpiresAt: now + 120_000,
  });
  const loadedLegacy = await d1Legacy.get("d1-legacy-1");
  assert.equal(loadedLegacy?.sub, "u2");
  assert.equal(loadedLegacy?.absoluteExpiresAt, undefined);
});

test("P0-5 + P1-10: backchannel jti 存储降级吊销、未知异常 HTTP 500、callback HTML 302 与时钟注入", async () => {
  let fakeNow = Date.now();
  const nowFn = () => fakeNow;

  // 1) memorySessionStore 注入时钟判定过期与 handler 透传 config.now
  const mem = memorySessionStore(nowFn);
  await mem.set({
    id: "mem_1",
    sub: "u_mem",
    claims: { sub: "u_mem" },
    createdAt: fakeNow,
    expiresAt: fakeNow + 10_000,
  });
  await mem.markJtiSeen("jti_1", fakeNow + 5_000);
  assert.equal((await mem.get("mem_1"))?.id, "mem_1");
  assert.equal(await mem.isJtiSeen("jti_1"), true);

  fakeNow += 6_000;
  assert.equal(await mem.isJtiSeen("jti_1"), false, "超过注入时钟后 jti 应失效");
  assert.equal((await mem.get("mem_1"))?.id, "mem_1");
  fakeNow += 5_000;
  assert.equal(await mem.get("mem_1"), null, "超过注入时钟后会话应过期");

  // 2) backchannel: isJtiSeen 与 markJtiSeen 同时故障时降级放行以保障 revokeBySid 执行
  const baseStore = memorySessionStore(nowFn);
  await baseStore.set({
    id: "sess_bc_1",
    sub: "sub_bc_1",
    sid: "sid_bc_1",
    claims: { sub: "sub_bc_1" },
    createdAt: fakeNow,
    expiresAt: fakeNow + 60_000,
  });
  const faultyJtiStore = {
    ...baseStore,
    async isJtiSeen() { throw new Error("jti read failure"); },
    async markJtiSeen() { throw new Error("jti write failure"); },
  };
  const bcAuth = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    sessionStore: faultyJtiStore,
    jwks: { keys: [edPublicJwk] },
    now: nowFn,
  });
  const logoutToken = await signJwt(
    {
      iss: ISSUER,
      aud: CLIENT_ID,
      sub: "sub_bc_1",
      sid: "sid_bc_1",
      jti: "jti_err_1",
      iat: Math.floor(fakeNow / 1000),
      exp: Math.floor(fakeNow / 1000) + 120,
      events: { "http://schemas.openid.net/event/backchannel-logout": {} },
    },
    { typ: "logout+jwt" },
  );
  const bcRes = await bcAuth.handler(
    new Request("https://app.example.test/api/auth/backchannel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ logout_token: logoutToken }),
    }),
  );
  assert.equal(bcRes.status, 200);
  assert.equal((await bcRes.json()).revoked, 1);
  assert.equal(await baseStore.get("sess_bc_1"), null, "即使 jti 存储双故障，revokeBySid 仍必须生效");

  // 3) 顶层 handler 未知非 BandAuthServerError 异常返回 HTTP 500
  const crashAuth = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    sessionStore: {
      ...baseStore,
      async get() { throw new Error("unexpected database outage"); },
    },
    now: nowFn,
  });
  const crashCookie = await signCookiePayload(
    serializeSessionCookiePayload("any_sid", fakeNow + 60_000),
    COOKIE_SECRET,
    "session",
  );
  const crashRes = await crashAuth.handler(
    new Request("https://app.example.test/api/auth/session", {
      headers: { cookie: `ba_session=${encodeURIComponent(crashCookie)}` },
    }),
  );
  assert.equal(crashRes.status, 500);
  assert.equal((await crashRes.json()).error, "auth_handler_error");

  // 4) callback 失败分流：errorRedirectUri 或 Accept: text/html 返回 302 + ?auth_error= 清理 pending；JSON 请求保持 JSON
  const htmlErrAuth = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    errorRedirectUri: "/auth/error",
    now: nowFn,
  });
  const htmlCbRes = await htmlErrAuth.handler(
    new Request("https://app.example.test/api/auth/callback?error=access_denied", {
      headers: { accept: "text/html,application/xhtml+xml" },
    }),
  );
  assert.equal(htmlCbRes.status, 302);
  assert.equal(htmlCbRes.headers.get("location"), "/auth/error?auth_error=access_denied");
  assert.match(htmlCbRes.headers.get("set-cookie") ?? "", /ba_oidc_pending=.*Max-Age=0/);

  const jsonCbRes = await htmlErrAuth.handler(
    new Request("https://app.example.test/api/auth/callback?error=access_denied&format=json"),
  );
  assert.equal(jsonCbRes.status, 401);
  assert.equal((await jsonCbRes.json()).error, "access_denied");
});

test("P1-11: 默认严格遵守 RFC 6265bis 保留 __Secure-/__Host- 前缀，仅 Loopback HTTP 显式开关双向映射", () => {
  assert.equal(buildUpstreamProxyHeaders, buildProxyRequestHeaders);

  const upstreamHeaders = new Headers();
  upstreamHeaders.append("set-cookie", "__Secure-ba_sid=tok1; Domain=auth.example.test; Path=/; HttpOnly; Secure; SameSite=None");
  upstreamHeaders.append("set-cookie", "__Host-ba_csrf=csrf1; Path=/; HttpOnly; Secure");

  // 1) 默认关闭：即使 !isHttps + localhost，也不剥离 __Secure-/__Host- 前缀与 Secure 标志
  const defaultRes = rewriteUpstreamSetCookie(upstreamHeaders, false, { host: "localhost:3000" });
  const defaultCookies = defaultRes.getSetCookie();
  assert.match(defaultCookies[0], /^__Secure-ba_sid=tok1;/);
  assert.match(defaultCookies[0], /\bSecure\b/);
  assert.match(defaultCookies[1], /^__Host-ba_csrf=csrf1;/);
  assert.match(defaultCookies[1], /\bSecure\b/);

  // 默认关闭时，请求侧伪造的 __ba_dev_sec_ 绝不会被映射成 __Secure-（防 Cookie Smuggling）
  const prodReqHeaders = buildUpstreamProxyHeaders(
    { cookie: "__ba_dev_sec_ba_sid=forged; normal=ok" },
    new URL("http://app.prod.test/api/auth/session"),
  );
  assert.equal(prodReqHeaders.get("cookie"), "__ba_dev_sec_ba_sid=forged; normal=ok");

  // 2) 开启 allowInsecureLocalhostPrefixRewrite 但 Host 非 Loopback（生产域）：物理阻断映射
  const nonLoopbackRes = rewriteUpstreamSetCookie(upstreamHeaders, false, {
    host: "app.prod.test",
    allowInsecureLocalhostPrefixRewrite: true,
  });
  assert.match(nonLoopbackRes.getSetCookie()[0], /^__Secure-ba_sid=tok1;/);
  const nonLoopbackReq = buildUpstreamProxyHeaders(
    { cookie: "__ba_dev_sec_ba_sid=forged" },
    new URL("http://app.prod.test/api/auth/session"),
    { allowInsecureLocalhostPrefixRewrite: true },
  );
  assert.equal(nonLoopbackReq.get("cookie"), "__ba_dev_sec_ba_sid=forged");

  // 3) 开启 allowInsecureLocalhostPrefixRewrite 且 isHttps=true：不执行降级映射
  const httpsLocalRes = rewriteUpstreamSetCookie(upstreamHeaders, true, {
    host: "localhost:3000",
    allowInsecureLocalhostPrefixRewrite: true,
  });
  assert.match(httpsLocalRes.getSetCookie()[0], /^__Secure-ba_sid=tok1;/);

  // 4) 开启 allowInsecureLocalhostPrefixRewrite 且 Loopback + !isHttps：安全双向映射
  for (const loopbackHost of ["localhost:3000", "127.0.0.1:8787", "[::1]:3000"]) {
    const devRes = rewriteUpstreamSetCookie(upstreamHeaders, false, {
      host: loopbackHost,
      allowInsecureLocalhostPrefixRewrite: true,
    });
    const devCookies = devRes.getSetCookie();
    assert.match(devCookies[0], /^__ba_dev_sec_ba_sid=tok1;/);
    assert.doesNotMatch(devCookies[0], /\bSecure\b/);
    assert.match(devCookies[1], /^__ba_dev_host_ba_csrf=csrf1;/);

    const devReq = buildUpstreamProxyHeaders(
      { cookie: "__ba_dev_sec_ba_sid=tok1; __ba_dev_host_ba_csrf=csrf1; plain=1" },
      new URL(`http://${loopbackHost}/api/auth/session`),
      { allowInsecureLocalhostPrefixRewrite: true },
    );
    assert.equal(devReq.get("cookie"), "__Secure-ba_sid=tok1; __Host-ba_csrf=csrf1; plain=1");
  }
});

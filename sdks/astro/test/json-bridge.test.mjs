import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { createBandAuthHandlers, d1SessionStore } from "@band-auth/server";
import { buildInitialSession, createAstroAuthMiddleware, createAstroAuthRoutes } from "../dist/index.js";

// node:sqlite 仅测试需要（Node ≥22.5）；SDK 运行时契约仍为 Node ≥20，故不收紧 engines
const { DatabaseSync } = await import("node:sqlite").catch(() => {
  throw new Error("json-bridge 测试需要 Node ≥22.5（node:sqlite）；SDK 运行时本身支持 Node ≥20");
});

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = dirname(dirname(dirname(HERE)));

/** 用 Node 内置 SQLite 实现 D1DatabaseLike，真实执行 session-store.sql 与参数化 SQL。 */
function createSqliteD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(join(REPO, "sdks/server/sql/session-store.sql"), "utf8"));
  return {
    raw: db,
    prepare(query) {
      let params = [];
      const stmt = () => db.prepare(query);
      const api = {
        bind(...values) {
          params = values;
          return api;
        },
        async first() {
          return stmt().get(...params) ?? null;
        },
        async run() {
          const result = stmt().run(...params);
          return { success: true, meta: { changes: Number(result.changes ?? 0) } };
        },
        async all() {
          return { success: true, results: stmt().all(...params) };
        },
      };
      return api;
    },
  };
}

const ISSUER = "https://auth.example.test";
const CLIENT_ID = "cid_astro_modal";
const CLIENT_SECRET = "sec_astro_modal_secret";
const REDIRECT_URI = "https://app.example.test/site-auth/callback";
const COOKIE_SECRET = "astro-json-bridge-secret-at-least-32-chars";

const b64u = (input) =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");

const edKeyPair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
const edPublicJwk = {
  ...(await crypto.subtle.exportKey("jwk", edKeyPair.publicKey)),
  kid: "astro-ed-1",
  alg: "EdDSA",
  use: "sig",
};

async function signJwt(payload, headerOverrides = {}) {
  const head = b64u(JSON.stringify({ alg: "EdDSA", typ: "JWT", kid: "astro-ed-1", ...headerOverrides }));
  const body = b64u(JSON.stringify(payload));
  const sig = await crypto.subtle.sign(
    { name: "Ed25519" },
    edKeyPair.privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
}

const cookiePairs = (res) =>
  (res.headers.getSetCookie?.() ?? []).map((line) => line.split(";")[0]).filter(Boolean).join("; ");

test("Astro JSON 换票桥：真实 D1(SQLite) 会话、自定义 basePath、callback/session/middleware/backchannel/logout CSRF", async () => {
  const db = createSqliteD1();
  const store = d1SessionStore(db);
  let expectedNonce = "";

  const fetchImpl = async (target) => {
    if (String(target).endsWith("/oauth2/token")) {
      const nowSec = Math.floor(Date.now() / 1000);
      const idToken = await signJwt({
        iss: ISSUER,
        aud: CLIENT_ID,
        sub: "user_astro_1",
        sid: "sid_astro_1",
        nonce: expectedNonce,
        iat: nowSec,
        exp: nowSec + 600,
        email: "astro@example.test",
        name: "Astro User",
      });
      return new Response(
        JSON.stringify({ access_token: "at_astro", id_token: idToken, token_type: "Bearer", expires_in: 600 }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    if (String(target).endsWith("/oauth2/userinfo")) {
      return new Response(
        JSON.stringify({ sub: "user_astro_1", email: "astro@example.test", name: "Astro User" }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  };

  const handlers = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    basePath: "/site-auth",
    sessionStore: store,
    jwks: { keys: [edPublicJwk] },
    fetch: fetchImpl,
  });
  const routes = createAstroAuthRoutes(handlers);
  const middleware = createAstroAuthMiddleware(handlers, { protectedPaths: ["/dashboard"] });

  // 未登录访问受保护页面 -> 302 到自定义前缀 start
  const guard = await middleware(
    { request: new Request("https://app.example.test/dashboard?tab=2"), locals: {} },
    async () => new Response("should not render"),
  );
  assert.equal(guard.status, 302);
  assert.equal(
    guard.headers.get("location"),
    "https://app.example.test/site-auth/start?return_to=%2Fdashboard%3Ftab%3D2",
  );

  // 1) JSON start
  const startRes = await routes.GET({
    request: new Request("https://app.example.test/site-auth/start?format=json&return_to=%2Fdashboard"),
    locals: {},
  });
  assert.equal(startRes.status, 200);
  assert.equal(startRes.headers.get("cache-control"), "no-store");
  const startBody = await startRes.json();
  assert.equal(startBody.ok, true);
  assert.match(startBody.authorizeUrl, /^https:\/\/auth\.example\.test\/oauth2\/authorize\?/);
  const oauthParams = new URLSearchParams(startBody.oauthQuery);
  expectedNonce = oauthParams.get("nonce") ?? "";
  assert.ok(expectedNonce);
  const pendingCookie = cookiePairs(startRes);
  assert.match(pendingCookie, /^ba_oidc_pending=/);

  // 2) JSON callback：写 D1 会话 + HttpOnly Cookie
  const cbRes = await routes.GET({
    request: new Request(
      `https://app.example.test/site-auth/callback?code=code_ok&state=${encodeURIComponent(startBody.state)}&format=json`,
      { headers: { cookie: pendingCookie } },
    ),
    locals: {},
  });
  assert.equal(cbRes.status, 200);
  const cbBody = await cbRes.json();
  assert.equal(cbBody.ok, true);
  assert.equal(cbBody.authenticated, true);
  assert.equal(cbBody.returnTo, "/dashboard");
  assert.equal(cbBody.user.sub, "user_astro_1");
  const cbCookies = cbRes.headers.getSetCookie();
  assert.ok(cbCookies.some((c) => /^ba_oidc_pending=.*Max-Age=0/.test(c)));
  const sessionSetCookie = cbCookies.find((c) => /^ba_session=/.test(c));
  assert.ok(sessionSetCookie && /HttpOnly/.test(sessionSetCookie) && /SameSite=Lax/i.test(sessionSetCookie));
  const sessionCookie = sessionSetCookie.split(";")[0];

  // 真实 SQLite 中已写入会话行
  const row = db.raw.prepare('SELECT "sub","sid" FROM "auth_server_sessions" LIMIT 1').get();
  assert.equal(row.sub, "user_astro_1");
  assert.equal(row.sid, "sid_astro_1");

  // 3) session JSON + middleware locals + buildInitialSession 安全字段
  const sessRes = await routes.GET({
    request: new Request("https://app.example.test/site-auth/session", { headers: { cookie: sessionCookie } }),
    locals: {},
  });
  assert.equal(sessRes.status, 200);
  const sessBody = await sessRes.json();
  assert.equal(sessBody.authenticated, true);
  assert.equal(sessBody.user.email, "astro@example.test");
  assert.equal(sessBody.session.sid, "sid_astro_1");

  const pageCtx = {
    request: new Request("https://app.example.test/dashboard", { headers: { cookie: sessionCookie } }),
    locals: {},
  };
  const pageRes = await middleware(pageCtx, async () => new Response("dashboard ok", { status: 200 }));
  assert.equal(pageRes.status, 200);
  assert.equal(pageCtx.locals.authSession.sub, "user_astro_1");
  const initial = buildInitialSession(pageCtx.locals.authSession);
  assert.equal(initial.session.id, pageCtx.locals.authSession.id);
  assert.equal(initial.session.userId, "user_astro_1");
  assert.equal(initial.user.email, "astro@example.test");
  assert.equal(initial.user.name, "Astro User");
  assert.equal(initial.user.id, "user_astro_1");
  assert.equal(Object.prototype.hasOwnProperty.call(initial, "idToken"), false);
  assert.equal(JSON.stringify(initial).includes("id_token"), false);
  assert.equal(JSON.stringify(initial).includes("sid_astro_1"), false);
  assert.equal(buildInitialSession(null), null);

  // 4) logout 必须同源 POST；跨站 Origin 403
  const badLogout = await routes.POST({
    request: new Request("https://app.example.test/site-auth/logout?format=json", {
      method: "POST",
      headers: { cookie: sessionCookie, origin: "https://evil.example" },
    }),
    locals: {},
  });
  assert.equal(badLogout.status, 403);
  assert.equal((await badLogout.json()).error, "csrf_forbidden");

  // 5) backchannel logout_token 吊销真实 SQLite 会话 + jti 重放幂等
  const nowSec = Math.floor(Date.now() / 1000);
  const logoutToken = await signJwt({
    iss: ISSUER,
    aud: CLIENT_ID,
    iat: nowSec,
    exp: nowSec + 120,
    sub: "user_astro_1",
    jti: "jti_astro_1",
    sid: "sid_astro_1",
    events: { "http://schemas.openid.net/event/backchannel-logout": {} },
  }, { typ: "logout+jwt" });
  const bc1 = await routes.POST({
    request: new Request("https://app.example.test/site-auth/backchannel", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ logout_token: logoutToken }).toString(),
    }),
    locals: {},
  });
  assert.equal(bc1.status, 200);
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS c FROM "auth_server_sessions"').get().c, 0);
  assert.equal(db.raw.prepare('SELECT "jti" FROM "auth_logout_jti"').get().jti, "jti_astro_1");

  const bc2 = await routes.POST({
    request: new Request("https://app.example.test/site-auth/backchannel", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ logout_token: logoutToken }).toString(),
    }),
    locals: {},
  });
  assert.equal(bc2.status, 200);

  // 会话已吊销 -> session 返回未认证
  const afterRes = await routes.GET({
    request: new Request("https://app.example.test/site-auth/session", { headers: { cookie: sessionCookie } }),
    locals: {},
  });
  assert.equal((await afterRes.json()).authenticated, false);
});

test("Astro JSON 换票桥错误分支：state 篡改 / OAuth error 返回结构化 JSON 且不 302", async () => {
  const db = createSqliteD1();
  const handlers = createBandAuthHandlers({
    issuer: ISSUER,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    redirectUri: REDIRECT_URI,
    cookieSecret: COOKIE_SECRET,
    basePath: "/site-auth",
    sessionStore: d1SessionStore(db),
    jwks: { keys: [edPublicJwk] },
    fetch: async () => new Response("{}", { status: 404 }),
  });
  const routes = createAstroAuthRoutes(handlers);

  const startRes = await routes.GET({
    request: new Request("https://app.example.test/site-auth/start?format=json"),
    locals: {},
  });
  const startBody = await startRes.json();
  const pendingCookie = cookiePairs(startRes);

  const badState = await routes.GET({
    request: new Request("https://app.example.test/site-auth/callback?code=c1&state=tampered&format=json", {
      headers: { cookie: pendingCookie },
    }),
    locals: {},
  });
  assert.equal(badState.status, 400);
  const badBody = await badState.json();
  assert.equal(badBody.ok, false);
  assert.equal(badBody.error, "invalid_state");

  const denied = await routes.GET({
    request: new Request(
      `https://app.example.test/site-auth/callback?error=access_denied&error_description=cancelled&state=${encodeURIComponent(startBody.state)}&format=json`,
      { headers: { cookie: pendingCookie } },
    ),
    locals: {},
  });
  assert.equal(denied.status, 401);
  const deniedBody = await denied.json();
  assert.equal(deniedBody.ok, false);
  assert.equal(deniedBody.error, "access_denied");
  assert.equal(db.raw.prepare('SELECT COUNT(*) AS c FROM "auth_server_sessions"').get().c, 0);
});

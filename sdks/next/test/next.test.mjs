import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createBandAuthHandlers,
  memorySessionStore,
  serializeSessionCookiePayload,
  signCookiePayload,
} from "@band-auth/server";
import {
  createNextAuthProxy,
  createNextAuthRouteHandler,
  createNextMiddleware,
} from "../dist/index.js";

const SECRET = "next-cookie-secret-at-least-32-chars";

test("createNextMiddleware 保护指定路径、验签通过放行、未登录重定向登录起点", async () => {
  const middleware = createNextMiddleware({
    cookieSecret: SECRET,
    protectedPaths: ["/dashboard", /^\/admin(\/|$)/],
  });

  // 1) 公开路径直接放行
  const pubRes = await middleware(new Request("https://next.example.test/"));
  assert.equal(pubRes.status, 200);
  assert.equal(pubRes.headers.get("x-middleware-next"), "1");

  // 2) 未登录访问受保护路径 -> 302 跳登录
  const unauthRes = await middleware(new Request("https://next.example.test/dashboard/billing?tab=1"));
  assert.equal(unauthRes.status, 302);
  assert.equal(
    unauthRes.headers.get("location"),
    "https://next.example.test/api/auth/start?return_to=%2Fdashboard%2Fbilling%3Ftab%3D1",
  );

  // 3) 伪造签名 Cookie -> 拒绝并跳转
  const forgedRes = await middleware(
    new Request("https://next.example.test/admin", {
      headers: { cookie: "ba_session=fake.bad" },
    }),
  );
  assert.equal(forgedRes.status, 302);

  // 4) 合法未过期 Session Cookie -> 放行；已过期或用途域错误 -> 302
  const validCookie = await signCookiePayload(
    serializeSessionCookiePayload("sess_123", Date.now() + 60_000),
    SECRET,
    "session",
  );
  const okRes = await middleware(
    new Request("https://next.example.test/dashboard", {
      headers: { cookie: `ba_session=${encodeURIComponent(validCookie)}` },
    }),
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("x-middleware-next"), "1");

  const expiredCookie = await signCookiePayload(
    serializeSessionCookiePayload("sess_exp", Date.now() - 5_000),
    SECRET,
    "session",
  );
  const expRes = await middleware(
    new Request("https://next.example.test/dashboard", {
      headers: { cookie: `ba_session=${encodeURIComponent(expiredCookie)}` },
    }),
  );
  assert.equal(expRes.status, 302);

  const wrongPurposeCookie = await signCookiePayload(
    serializeSessionCookiePayload("sess_123", Date.now() + 60_000),
    SECRET,
    "pending",
  );
  const wrongPurposeRes = await middleware(
    new Request("https://next.example.test/dashboard", {
      headers: { cookie: `ba_session=${encodeURIComponent(wrongPurposeCookie)}` },
    }),
  );
  assert.equal(wrongPurposeRes.status, 302);

  // 5) verifySession 在线吊销回调拦截
  const checkedSids = [];
  const verifiedMw = createNextMiddleware({
    cookieSecret: SECRET,
    protectedPaths: ["/dashboard"],
    verifySession: async (sid) => {
      checkedSids.push(sid);
      return sid !== "sess_revoked";
    },
  });
  const revokedCookie = await signCookiePayload(
    serializeSessionCookiePayload("sess_revoked", Date.now() + 60_000),
    SECRET,
    "session",
  );
  const revokedRes = await verifiedMw(
    new Request("https://next.example.test/dashboard", {
      headers: { cookie: `ba_session=${encodeURIComponent(revokedCookie)}` },
    }),
  );
  assert.equal(revokedRes.status, 302);
  assert.deepEqual(checkedSids, ["sess_revoked"]);
});

test("createNextAuthRouteHandler 与 createNextAuthProxy 正常工作", async () => {
  const auth = createBandAuthHandlers({
    issuer: "https://auth.example.test",
    clientId: "cid_next",
    clientSecret: "sec_next",
    redirectUri: "https://next.example.test/api/auth/callback",
    cookieSecret: SECRET,
  });

  const route = createNextAuthRouteHandler(auth);
  const sessRes = await route.GET(new Request("https://next.example.test/api/auth/session"));
  assert.equal(sessRes.status, 200);
  assert.deepEqual(await sessRes.json(), { authenticated: false, session: null, user: null });

  let capturedUrl = "";
  const proxy = createNextAuthProxy({
    targetBaseUrl: "https://auth.example.test/t/acme",
    prefix: "/api/auth",
    fetch: async (url) => {
      capturedUrl = String(url);
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });
  const proxyRes = await proxy.POST(
    new Request("https://next.example.test/api/auth/sign-in/email", {
      method: "POST",
      body: JSON.stringify({ email: "alice@example.test" }),
    }),
  );
  assert.equal(capturedUrl, "https://auth.example.test/t/acme/sign-in/email");
  assert.equal(proxyRes.status, 200);
});

test("R3-1 createNextAuthProxy 拦截穿越向量/白名单外路径、清洗头并重写 HTTP Set-Cookie", async () => {
  const proxy = createNextAuthProxy({
    targetBaseUrl: "https://auth.example.test/t/acme",
    prefix: "/api/auth",
    allowedPathPrefixes: ["/sign-in", "/session"],
    cookiePath: "/app",
    fetch: async (_url, init) => {
      const h = new Headers(init.headers);
      assert.equal(h.get("x-forwarded-for"), null);
      assert.equal(h.get("cf-connecting-ip"), null);
      const resHeaders = new Headers({ "content-type": "application/json" });
      resHeaders.append("set-cookie", "ba_s=1; Domain=auth.example.test; Path=/t/acme; HttpOnly; Secure; SameSite=None");
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: resHeaders });
    },
  });

  for (const bad of ["/api/auth/../x", "/api/auth/%2e%2e/x", "/api/auth/a%5cb", "/api/auth//evil"]) {
    const r = await proxy.GET(new Request(`http://localhost:3000${bad}`));
    assert.equal(r.status, 400);
  }
  const forbidden = await proxy.GET(new Request("http://localhost:3000/api/auth/admin/users"));
  assert.equal(forbidden.status, 403);

  const ok = await proxy.GET(
    new Request("http://localhost:3000/api/auth/session", {
      headers: { "x-forwarded-for": "5.5.5.5", "cf-connecting-ip": "6.6.6.6" },
    }),
  );
  assert.equal(ok.status, 200);
  const sc = ok.headers.getSetCookie()[0] ?? "";
  assert.doesNotMatch(sc, /Domain=/i);
  assert.doesNotMatch(sc, /\bSecure\b/i);
  assert.match(sc, /SameSite=Lax/);
  assert.match(sc, /Path=\/app/);
});


test("createNextMiddleware 传入 handlers 时透传滑动续期 Set-Cookie 并拦截受保护路径，路由支持 ?format=json", async () => {
  const store = memorySessionStore();
  const now = Date.now();
  await store.set({
    id: "next_s1",
    sub: "u_next",
    claims: { sub: "u_next" },
    createdAt: now - 70_000,
    expiresAt: now + 30_000,
    absoluteExpiresAt: now + 300_000,
  });

  const auth = createBandAuthHandlers({
    issuer: "https://auth.example.test",
    clientId: "cid_next",
    clientSecret: "sec_next",
    redirectUri: "https://next.example.test/api/auth/callback",
    cookieSecret: SECRET,
    sessionStore: store,
    slidingSession: { idleTtlSec: 100, absoluteTtlSec: 3600 },
  });

  const mw = createNextMiddleware({
    cookieSecret: SECRET,
    protectedPaths: ["/workspace"],
    handlers: auth,
  });

  // 1) 未登录访问受保护路径 -> 302
  const redirectRes = await mw(new Request("https://next.example.test/workspace/docs?id=9"));
  assert.equal(redirectRes.status, 302);
  assert.equal(
    redirectRes.headers.get("location"),
    "https://next.example.test/api/auth/start?return_to=%2Fworkspace%2Fdocs%3Fid%3D9",
  );

  // 2) 已登录命中续期窗口 -> 放行响应附带新 Set-Cookie
  const signed = await signCookiePayload(
    serializeSessionCookiePayload("next_s1", now + 30_000),
    SECRET,
    "session",
  );
  const okRes = await mw(
    new Request("https://next.example.test/workspace", {
      headers: { cookie: `ba_session=${encodeURIComponent(signed)}` },
    }),
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("x-middleware-next"), "1");
  assert.match(okRes.headers.getSetCookie()[0] ?? "", /^ba_session=.*HttpOnly/);

  // 3) App Router handler 支持 ?format=json start
  const route = createNextAuthRouteHandler(auth);
  const startJsonRes = await route.GET(
    new Request("https://next.example.test/api/auth/start?format=json&return_to=%2Fworkspace"),
  );
  assert.equal(startJsonRes.status, 200);
  const startJson = await startJsonRes.json();
  assert.equal(startJson.ok, true);
  assert.ok(startJson.oauthQuery);
  assert.match(startJsonRes.headers.getSetCookie()[0] ?? "", /^ba_oidc_pending=.*HttpOnly/);
});

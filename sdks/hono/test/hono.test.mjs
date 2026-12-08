import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createBandAuthHandlers,
  memorySessionStore,
  serializeSessionCookiePayload,
  signCookiePayload,
} from "@band-auth/server";
import { authProxy, createHonoAuthMiddleware, mountHonoAuthRoutes } from "../dist/index.js";

test("createHonoAuthMiddleware 与 mountHonoAuthRoutes 正确挂载并注入 authSession", async () => {
  const auth = createBandAuthHandlers({
    issuer: "https://auth.example.test",
    clientId: "cid_hono",
    clientSecret: "sec_hono",
    redirectUri: "https://app.example.test/api/auth/callback",
    cookieSecret: "hono-cookie-secret-at-least-32-chars",
  });

  const middleware = createHonoAuthMiddleware(auth);
  const store = new Map();
  const fakeCtx = {
    req: { raw: new Request("https://app.example.test/me") },
    set: (k, v) => store.set(k, v),
  };
  let nextCalled = false;
  await middleware(fakeCtx, async () => {
    nextCalled = true;
  });
  assert.equal(nextCalled, true);
  assert.equal(store.get("authSession"), null);

  const routes = [];
  mountHonoAuthRoutes(
    {
      all(path, handler) {
        routes.push({ path, handler });
      },
    },
    auth,
  );
  assert.equal(routes[0].path, "/api/auth/*");
  const sessionRes = await routes[0].handler({
    req: { raw: new Request("https://app.example.test/api/auth/session") },
    set: () => {},
  });
  assert.equal(sessionRes.status, 200);
  assert.deepEqual(await sessionRes.json(), { authenticated: false, session: null, user: null });
});

test("authProxy 剥离 prefix、透传 Cookie 与 Set-Cookie 且不跟随 3xx", async () => {
  let captured;
  const proxy = authProxy({
    targetBaseUrl: "https://auth.example.test/t/acme",
    prefix: "/api/auth",
    fetch: async (url, init) => {
      captured = { url: String(url), init };
      const headers = new Headers({ "content-type": "application/json" });
      headers.append("set-cookie", "ba_sid=xyz; Path=/; HttpOnly");
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    },
  });

  const res = await proxy(
    new Request("https://app.example.test/api/auth/sign-in/email?client_id=cid_1", {
      method: "POST",
      headers: {
        cookie: "foo=bar",
        "x-captcha-response": "cf_tok",
        "content-type": "application/json",
      },
      body: JSON.stringify({ email: "a@b.test" }),
    }),
  );

  assert.equal(captured.url, "https://auth.example.test/t/acme/sign-in/email?client_id=cid_1");
  assert.equal(captured.init.redirect, "manual");
  assert.equal(new Headers(captured.init.headers).get("cookie"), "foo=bar");
  assert.equal(new Headers(captured.init.headers).get("x-forwarded-host"), "app.example.test");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("set-cookie") ?? "", /ba_sid=xyz/);
});

test("R3-1 authProxy 阻断路径穿越/白名单外路径、剥离伪造转发头并归一化多条 Set-Cookie", async () => {
  const proxy = authProxy({
    targetBaseUrl: "https://auth.example.test/t/acme",
    prefix: "/api/auth",
    allowedPathPrefixes: ["/sign-in", "/session"],
    rewriteOrigin: true,
    extraHeaders: { "x-idp-client-id": "cid_enforced" },
    fetch: async (_url, init) => {
      const h = new Headers(init.headers);
      assert.equal(h.get("x-forwarded-for"), null);
      assert.equal(h.get("cf-connecting-ip"), null);
      assert.equal(h.get("x-real-ip"), null);
      assert.equal(h.get("forwarded"), null);
      assert.equal(h.get("x-custom-hop"), null);
      assert.equal(h.get("x-forwarded-host"), "app.local:3000");
      assert.equal(h.get("x-forwarded-proto"), "http");
      assert.equal(h.get("origin"), "https://auth.example.test");
      assert.equal(h.get("x-idp-client-id"), "cid_enforced");

      const resHeaders = new Headers({ "content-type": "application/json" });
      resHeaders.append("set-cookie", "ba_sid=1; Domain=auth.example.test; Path=/t/acme; HttpOnly; Secure; SameSite=None");
      resHeaders.append("set-cookie", "ba_hint=email; Domain=auth.example.test; Path=/t/acme; SameSite=Lax");
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: resHeaders });
    },
  });

  // 1) 路径穿越向量全部返 400（含绕过 prefix 的逃逸）
  for (const evilPath of [
    "/api/auth/../other",
    "/api/auth/%2e%2e/other",
    "/api/auth/a%5cb",
    "/api/auth/a%2fb",
    "/api/auth//evil.com/path",
    "/other-prefix/session",
  ]) {
    const badRes = await proxy(new Request(`http://app.local:3000${evilPath}`));
    assert.equal(badRes.status, 400, `expected 400 for ${evilPath}`);
  }

  // 2) 不在 allowedPathPrefixes 白名单内返 403
  const disallowedRes = await proxy(new Request("http://app.local:3000/api/auth/platform/users"));
  assert.equal(disallowedRes.status, 403);

  // 3) 伪造头剥离 + extraHeaders 强覆盖 + HTTP 下 Set-Cookie 降级与保留非 HttpOnly
  const okRes = await proxy(
    new Request("http://app.local:3000/api/auth/session", {
      headers: {
        origin: "http://app.local:3000",
        connection: "x-custom-hop",
        "x-custom-hop": "should-drop",
        "x-forwarded-for": "1.2.3.4",
        "x-forwarded-host": "evil.example",
        "cf-connecting-ip": "9.9.9.9",
        "x-real-ip": "8.8.8.8",
        forwarded: "for=1.2.3.4",
        "x-idp-client-id": "client_spoof",
      },
    }),
  );
  assert.equal(okRes.status, 200);
  const cookies = okRes.headers.getSetCookie();
  assert.equal(cookies.length, 2);
  assert.doesNotMatch(cookies[0], /Domain=/i);
  assert.doesNotMatch(cookies[0], /Path=\/t\/acme/i);
  assert.match(cookies[0], /Path=\//);
  assert.doesNotMatch(cookies[0], /\bSecure\b/i);
  assert.match(cookies[0], /SameSite=Lax/);
  assert.doesNotMatch(cookies[1], /\bHttpOnly\b/i);
  assert.match(cookies[1], /Path=\//);
});


test("createHonoAuthMiddleware 透传滑动续期 Set-Cookie 并支持受保护路径 302 直跳", async () => {
  const secret = "hono-sliding-secret-at-least-32-chars";
  const store = memorySessionStore();
  const now = Date.now();
  await store.set({
    id: "hono_s1",
    sub: "u_hono",
    claims: { sub: "u_hono" },
    createdAt: now - 70_000,
    expiresAt: now + 30_000,
    absoluteExpiresAt: now + 300_000,
  });
  const auth = createBandAuthHandlers({
    issuer: "https://auth.example.test",
    clientId: "cid_hono",
    clientSecret: "sec_hono",
    redirectUri: "https://app.example.test/api/auth/callback",
    cookieSecret: secret,
    sessionStore: store,
    slidingSession: { idleTtlSec: 100, absoluteTtlSec: 3600 },
  });

  const mw = createHonoAuthMiddleware(auth, { protectedPaths: ["/console"] });

  // 1) 未登录访问受保护路径直接 302
  const redirectRes = await mw(
    {
      req: { raw: new Request("https://app.example.test/console/settings?k=1") },
      set: () => {},
    },
    async () => {},
  );
  assert.equal(redirectRes?.status, 302);
  assert.equal(
    redirectRes?.headers.get("location"),
    "https://app.example.test/api/auth/start?return_to=%2Fconsole%2Fsettings%3Fk%3D1",
  );

  // 2) 已登录命中续期窗口 -> 通过 c.header 透传 Set-Cookie
  const signed = await signCookiePayload(
    serializeSessionCookiePayload("hono_s1", now + 30_000),
    secret,
    "session",
  );
  const appendedHeaders = [];
  const bag = new Map();
  await mw(
    {
      req: {
        raw: new Request("https://app.example.test/console", {
          headers: { cookie: `ba_session=${encodeURIComponent(signed)}` },
        }),
      },
      set: (k, v) => bag.set(k, v),
      header: (name, value, opts) => appendedHeaders.push({ name, value, opts }),
    },
    async () => {},
  );
  assert.equal(bag.get("authSession")?.sub, "u_hono");
  assert.equal(appendedHeaders.length, 1);
  assert.equal(appendedHeaders[0].name, "Set-Cookie");
  assert.deepEqual(appendedHeaders[0].opts, { append: true });
  assert.match(appendedHeaders[0].value, /^ba_session=.*HttpOnly/);
});

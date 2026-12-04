import assert from "node:assert/strict";
import { test } from "node:test";

import { createBandAuthHandlers } from "@band-auth/server";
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

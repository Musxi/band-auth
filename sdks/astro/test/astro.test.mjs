import assert from "node:assert/strict";
import { test } from "node:test";

import { createBandAuthHandlers } from "@band-auth/server";
import { createAstroAuthMiddleware, createAstroAuthRoutes } from "../dist/index.js";

test("createAstroAuthMiddleware 注入 locals.authSession 并正确放行，routes 分发 OIDC start", async () => {
  const auth = createBandAuthHandlers({
    issuer: "https://auth.example.test",
    clientId: "cid_astro",
    clientSecret: "sec_astro",
    redirectUri: "https://app.example.test/api/auth/callback",
    cookieSecret: "astro-cookie-secret-at-least-32-chars",
  });

  const middleware = createAstroAuthMiddleware(auth);
  const context = {
    request: new Request("https://app.example.test/profile"),
    locals: {},
  };

  let called = false;
  const res = await middleware(context, async () => {
    called = true;
    return new Response("ok", { status: 200 });
  });
  assert.equal(called, true);
  assert.equal(res.status, 200);
  assert.equal(context.locals.authSession, null);

  const routes = createAstroAuthRoutes(auth);
  const startRes = await routes.GET({
    request: new Request("https://app.example.test/api/auth/start"),
    locals: {},
  });
  assert.equal(startRes.status, 302);
  assert.match(startRes.headers.get("location") ?? "", /^https:\/\/auth\.example\.test\/oauth2\/authorize/);
});

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createBandAuthHandlers,
  memorySessionStore,
  serializeSessionCookiePayload,
  signCookiePayload,
} from "@band-auth/server";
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

test("createAstroAuthMiddleware 透传滑动续期 Set-Cookie 并支持受保护路径 302 直跳", async () => {
  const secret = "astro-sliding-secret-at-least-32-chars";
  const store = memorySessionStore();
  const now = Date.now();
  await store.set({
    id: "astro_s1",
    sub: "u_astro",
    claims: { sub: "u_astro" },
    createdAt: now - 70_000,
    expiresAt: now + 30_000, // 剩余 30s < 50% (50s)
    absoluteExpiresAt: now + 300_000,
  });

  const auth = createBandAuthHandlers({
    issuer: "https://auth.example.test",
    clientId: "cid_astro",
    clientSecret: "sec_astro",
    redirectUri: "https://app.example.test/api/auth/callback",
    cookieSecret: secret,
    sessionStore: store,
    slidingSession: { idleTtlSec: 100, absoluteTtlSec: 3600 },
  });

  const middleware = createAstroAuthMiddleware(auth, { protectedPaths: ["/admin"] });

  // 未登录访问受保护路径直接 302
  const redirectRes = await middleware(
    { request: new Request("https://app.example.test/admin/users?page=2"), locals: {} },
    async () => new Response("should not render"),
  );
  assert.equal(redirectRes.status, 302);
  assert.equal(
    redirectRes.headers.get("location"),
    "https://app.example.test/api/auth/start?return_to=%2Fadmin%2Fusers%3Fpage%3D2",
  );

  // 已登录命中滑动续期窗口 -> 自动向响应透传 Set-Cookie
  const signed = await signCookiePayload(
    serializeSessionCookiePayload("astro_s1", now + 30_000),
    secret,
    "session",
  );
  const ctx = {
    request: new Request("https://app.example.test/admin", {
      headers: { cookie: `ba_session=${encodeURIComponent(signed)}` },
    }),
    locals: {},
  };
  const okRes = await middleware(ctx, async () => new Response("admin ok", { status: 200 }));
  assert.equal(okRes.status, 200);
  assert.equal(ctx.locals.authSession?.sub, "u_astro");
  assert.match(okRes.headers.getSetCookie()[0] ?? "", /^ba_session=.*HttpOnly/);
});

import assert from "node:assert/strict";
import { test } from "node:test";

import {
  memorySessionStore,
  serializeSessionCookiePayload,
  signCookiePayload,
} from "@band-auth/server";
import { createPagesAuthHandler, createPagesAuthMiddleware } from "../dist/index.js";

function createFakeD1() {
  const queries = [];
  return {
    queries,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          queries.push({ sql, args });
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          queries.push({ sql, args });
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
}

test("createPagesAuthMiddleware 自动识别 env.DB 构建 d1SessionStore 并处理路由/注入 authSession", async () => {
  const fakeDb = createFakeD1();
  const onRequest = createPagesAuthMiddleware((env) => ({
    issuer: "https://auth.example.test",
    clientId: "cid_pages",
    clientSecret: "sec_pages",
    redirectUri: "https://pages.example.test/api/auth/callback",
    cookieSecret: String(env.COOKIE_SECRET),
  }));

  // 1) 命中 /api/auth/start
  const startRes = await onRequest({
    request: new Request("https://pages.example.test/api/auth/start"),
    env: { DB: fakeDb, COOKIE_SECRET: "pages-cookie-secret-at-least-32-chars" },
    data: {},
    next: async () => new Response("should not call next"),
  });
  assert.equal(startRes.status, 302);
  assert.match(startRes.headers.get("location") ?? "", /^https:\/\/auth\.example\.test\/oauth2\/authorize/);

  // 2) 普通页面注入 context.data.authSession 后放行
  const data = {};
  let nextCalled = false;
  const pageRes = await onRequest({
    request: new Request("https://pages.example.test/app"),
    env: { DB: fakeDb, COOKIE_SECRET: "pages-cookie-secret-at-least-32-chars" },
    data,
    next: async () => {
      nextCalled = true;
      return new Response("page ok", { status: 200 });
    },
  });
  assert.equal(nextCalled, true);
  assert.equal(pageRes.status, 200);
  assert.equal(data.authSession, null);

  // 3) 独立路由处理器
  const routeHandler = createPagesAuthHandler(() => ({
    issuer: "https://auth.example.test",
    clientId: "cid_pages",
    clientSecret: "sec_pages",
    redirectUri: "https://pages.example.test/api/auth/callback",
    cookieSecret: "pages-cookie-secret-at-least-32-chars",
  }));
  const sessRes = await routeHandler({
    request: new Request("https://pages.example.test/api/auth/session"),
    env: { DB: fakeDb },
    data: {},
    next: async () => new Response("noop"),
  });
  assert.equal(sessRes.status, 200);
  assert.deepEqual(await sessRes.json(), { authenticated: false, session: null, user: null });
});

test("R3-6 createPagesAuthHandler 跨请求复用顶层 JwksCache 并保持 30s 冷却窗口", async () => {
  const b64u = (v) => Buffer.from(v).toString("base64url");
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const pub = { ...(await crypto.subtle.exportKey("jwk", kp.publicKey)), kid: "pages-k1", alg: "EdDSA", use: "sig" };
  let jwksCalls = 0;

  const mkConfig = () => ({
    issuer: "https://pages-shared-jwks.example.test",
    clientId: "cid_pages_shared",
    clientSecret: "sec_pages_shared",
    redirectUri: "https://pages.example.test/api/auth/callback",
    cookieSecret: "pages-cookie-secret-at-least-32-chars",
  });

  const signLogout = async (kid) => {
    const now = Math.floor(Date.now() / 1000);
    const h = b64u(JSON.stringify({ alg: "EdDSA", typ: "logout+jwt", kid }));
    const p = b64u(
      JSON.stringify({
        iss: "https://pages-shared-jwks.example.test",
        aud: "cid_pages_shared",
        sub: "u1",
        sid: "s1",
        jti: `jti_${kid}`,
        iat: now,
        exp: now + 60,
        events: { "http://schemas.openid.net/event/backchannel-logout": {} },
      }),
    );
    const sig = await crypto.subtle.sign({ name: "Ed25519" }, kp.privateKey, new TextEncoder().encode(`${h}.${p}`));
    return `${h}.${p}.${b64u(sig)}`;
  };

  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/jwks")) {
      jwksCalls += 1;
      return new Response(JSON.stringify({ keys: [pub] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response("not found", { status: 404 });
  };

  try {
    const { createPagesAuthHandler: createFreshHandler } = await import(`../dist/index.js?r36=${Date.now()}`);
    const handler1 = createFreshHandler(mkConfig);
    const handler2 = createFreshHandler(mkConfig);
    const fakeDb = createFakeD1();

    // 第 1 次：有效 kid 触发 1 次 /jwks
    const res1 = await handler1({
      request: new Request("https://pages.example.test/api/auth/backchannel", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ logout_token: await signLogout("pages-k1") }).toString(),
      }),
      env: { DB: fakeDb },
      data: {},
      next: async () => new Response("noop"),
    });
    assert.equal(res1.status, 200);
    assert.equal(jwksCalls, 1);

    // 第 2 次（不同 handler 实例、未知随机 kid）：命中顶层共享 JwksCache 30s 冷却窗口，不再出站拉取 /jwks
    const res2 = await handler2({
      request: new Request("https://pages.example.test/api/auth/backchannel", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ logout_token: await signLogout("unknown-flood-kid") }).toString(),
      }),
      env: { DB: fakeDb },
      data: {},
      next: async () => new Response("noop"),
    });
    assert.equal(res2.status, 400);
    assert.equal(jwksCalls, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});


test("createPagesAuthMiddleware 透传滑动续期 Set-Cookie 并支持受保护路径 302 直跳", async () => {
  const secret = "pages-sliding-secret-at-least-32-chars";
  const store = memorySessionStore();
  const now = Date.now();
  await store.set({
    id: "pages_s1",
    sub: "u_pages",
    claims: { sub: "u_pages" },
    createdAt: now - 70_000,
    expiresAt: now + 30_000,
    absoluteExpiresAt: now + 300_000,
  });

  const onRequest = createPagesAuthMiddleware(
    () => ({
      issuer: "https://auth.example.test",
      clientId: "cid_pages",
      clientSecret: "sec_pages",
      redirectUri: "https://pages.example.test/api/auth/callback",
      cookieSecret: secret,
      sessionStore: store,
      slidingSession: { idleTtlSec: 100, absoluteTtlSec: 3600 },
    }),
    { protectedPaths: ["/dashboard"] },
  );

  // 1) 未登录访问受保护路径直接 302
  const redirectRes = await onRequest({
    request: new Request("https://pages.example.test/dashboard/home"),
    env: {},
    data: {},
    next: async () => new Response("should not render"),
  });
  assert.equal(redirectRes.status, 302);
  assert.equal(
    redirectRes.headers.get("location"),
    "https://pages.example.test/api/auth/start?return_to=%2Fdashboard%2Fhome",
  );

  // 2) 已登录命中续期窗口 -> 自动向 context.next() 响应附加 Set-Cookie
  const signed = await signCookiePayload(
    serializeSessionCookiePayload("pages_s1", now + 30_000),
    secret,
    "session",
  );
  const data = {};
  const okRes = await onRequest({
    request: new Request("https://pages.example.test/dashboard", {
      headers: { cookie: `ba_session=${encodeURIComponent(signed)}` },
    }),
    env: {},
    data,
    next: async () => new Response("dashboard ok", { status: 200 }),
  });
  assert.equal(okRes.status, 200);
  assert.equal(data.authSession?.sub, "u_pages");
  assert.match(okRes.headers.getSetCookie()[0] ?? "", /^ba_session=.*HttpOnly/);
});

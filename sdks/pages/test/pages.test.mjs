import assert from "node:assert/strict";
import { test } from "node:test";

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

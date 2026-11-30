// IdP Worker 同域托管（A-1）、安全响应头、环境兜底与前端安全跳转回归测试
// 运行：node --test tests/regression/idp-worker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import worker from "../../apps/idp/src/index.ts";
import { isSafeNavigateUrl } from "../../apps/auth-ui/src/lib/safe-navigate.ts";
import {
  ALL_CAPABILITIES_ENABLED,
  buildAuthOptions,
  resolveCapabilities,
} from "../../packages/auth/src/index.ts";

function makeAssets(html = "<!doctype html><html><body>ok</body></html>") {
  const calls = [];
  return {
    calls,
    async fetch(request) {
      calls.push(new URL(request.url).pathname);
      return new Response(html, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    },
  };
}

function baseEnv(overrides = {}) {
  return {
    ENVIRONMENT: "prod",
    BETTER_AUTH_URL: "https://auth.api.band",
    BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
    DB: {},
    ...overrides,
  };
}

test("TC-FR-B48-A1: 同域托管页面走 ASSETS 且无 302 死循环", async () => {
  for (const path of [
    "/",
    "/login",
    "/consent",
    "/select-account",
    "/forgot-password",
    "/reset-password",
    "/verify-email",
  ]) {
    const assets = makeAssets();
    const res = await worker.fetch(
      new Request(`https://auth.api.band${path}?client_id=c1`),
      baseEnv({ ASSETS: assets }),
    );
    assert.equal(res.status, 200, `expected 200 for ${path}`);
    assert.deepEqual(assets.calls, [path]);
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(res.headers.get("Content-Security-Policy"), "frame-ancestors 'none'");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  }
});

test("TC-FR-B48-A1: 邮箱验证回调与密码重置 API 路由不走 ASSETS", async () => {
  const apiRequests = [
    new Request("https://auth.api.band/verify-email?token=abc", { method: "GET" }),
    new Request("https://auth.api.band/reset-password/tok123?callbackURL=%2Freset-password", { method: "GET" }),
    new Request("https://auth.api.band/reset-password", { method: "POST" }),
  ];
  for (const req of apiRequests) {
    const assets = makeAssets();
    // 用缺失密钥的 env 验证它走到了 validateEnv（500）而不是被 ASSETS 截胡（200）
    const res = await worker.fetch(
      req,
      baseEnv({ ASSETS: assets, BETTER_AUTH_SECRET: "short" }),
    );
    assert.equal(res.status, 500, `expected API route to reach worker handler for ${req.method} ${req.url}`);
    assert.deepEqual(assets.calls, []);
  }
});

test("TC-FR-B48-A1: prod 即使误配 AUTH_UI_ORIGIN 也不 302 跳转", async () => {
  const assets = makeAssets();
  const res = await worker.fetch(
    new Request("https://auth.api.band/login"),
    baseEnv({ AUTH_UI_ORIGIN: "https://evil.example", ASSETS: assets }),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(assets.calls, ["/login"]);
});

test("TC-FR-B48-A1: dev 模式 AUTH_UI_ORIGIN 同源不 302，跨源保留 query 跳到 Vite", async () => {
  const assets = makeAssets();
  const sameOrigin = await worker.fetch(
    new Request("http://127.0.0.1:8787/login?client_id=c1"),
    baseEnv({
      ENVIRONMENT: "dev",
      BETTER_AUTH_URL: "http://127.0.0.1:8787",
      AUTH_UI_ORIGIN: "http://127.0.0.1:8787",
      ASSETS: assets,
    }),
  );
  assert.equal(sameOrigin.status, 200);

  const crossOrigin = await worker.fetch(
    new Request("http://127.0.0.1:8787/login?client_id=c1"),
    baseEnv({
      ENVIRONMENT: "dev",
      BETTER_AUTH_URL: "http://127.0.0.1:8787",
      AUTH_UI_ORIGIN: "http://127.0.0.1:5175",
      ASSETS: assets,
    }),
  );
  assert.equal(crossOrigin.status, 302);
  assert.equal(crossOrigin.headers.get("Location"), "http://127.0.0.1:5175/login?client_id=c1");
});

test("TC-FR-B48-A1: 缺少 ASSETS 时返回 503 而非 302 环", async () => {
  const res = await worker.fetch(new Request("https://auth.api.band/login"), baseEnv());
  assert.equal(res.status, 503);
});

test("TC-FR-B48-health: /health 不泄露环境标识并带安全头", async () => {
  const res = await worker.fetch(new Request("https://auth.api.band/health"), baseEnv());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, { ok: true, service: "zeph-auth-idp" });
  assert.equal("env" in body, false);
  assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
});

test("TC-FR-B48-env: 必填环境变量异常返回 500 且不泄露字段名", async () => {
  const cases = [
    baseEnv({ BETTER_AUTH_SECRET: "short" }),
    baseEnv({ PAIRWISE_SECRET: "" }),
    baseEnv({ ENVIRONMENT: "prod", BETTER_AUTH_URL: "http://auth.api.band" }),
  ];
  for (const env of cases) {
    const res = await worker.fetch(new Request("https://auth.api.band/oauth2/authorize"), env);
    assert.equal(res.status, 500);
    const text = await res.text();
    assert.equal(/BETTER_AUTH_SECRET|PAIRWISE_SECRET|BETTER_AUTH_URL/.test(text), false);
  }
});

test("TC-FR-B48-safe-navigate: 校验前端跳转目标协议与路径", () => {
  assert.equal(isSafeNavigateUrl("/login?client_id=c1", "https://auth.api.band"), true);
  assert.equal(isSafeNavigateUrl("https://rp.example/callback?code=1"), true);
  assert.equal(isSafeNavigateUrl("http://localhost:3000/cb"), true);
  assert.equal(isSafeNavigateUrl("http://127.0.0.1:5175/login"), true);

  for (const bad of [
    "",
    "   ",
    null,
    undefined,
    "javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "//evil.com",
    "/\\evil.com",
    "/\t/evil.com",
    "/%09/evil.com",
    "http://evil.com/cb",
    "https://user@evil.com/cb",
  ]) {
    assert.equal(isSafeNavigateUrl(bad, "https://auth.api.band"), false, `should reject ${String(bad)}`);
  }
});

test("TC-P1-16: 用户端与内置 OAuth Client 管理端点被网关返回 403", async () => {
  const paths = [
    ["POST", "/oauth2/create-client"],
    ["POST", "/oauth2/create-client/"],
    ["POST", "/oauth2/register"],
    ["POST", "/oauth2/update-client"],
    ["POST", "/oauth2/delete-client"],
    ["GET", "/oauth2/get-client"],
    ["GET", "/oauth2/get-clients"],
    ["POST", "/oauth2/client/rotate-secret"],
    ["POST", "/admin/oauth2/create-client"],
    ["GET", "/admin/oauth2/resources"],
  ];
  for (const [method, path] of paths) {
    const assets = makeAssets();
    const res = await worker.fetch(
      new Request(`https://auth.api.band${path}`, { method }),
      baseEnv({ ASSETS: assets }),
    );
    assert.equal(res.status, 403, `expected 403 for ${method} ${path}`);
    assert.deepEqual(assets.calls, [], `${path} must never hit ASSETS`);
  }
});

test("TC-P1-17: 危险端点 allowlist 外的路径返回 404", async () => {
  for (const [method, path] of [
    ["GET", "/ok"],
    ["GET", "/error"],
    ["GET", "/token"],
    ["POST", "/delete-user"],
    ["POST", "/refresh-token"],
    ["GET", "/unknown-path"],
    ["POST", "/admin/tenants"],
  ]) {
    const res = await worker.fetch(
      new Request(`https://auth.api.band${path}`, { method }),
      baseEnv({ ASSETS: makeAssets() }),
    );
    assert.equal(res.status, 404, `expected 404 for ${method} ${path}`);
  }
});

test("TC-P1-18: /admin/ 与子路径返回 200 HTML 并携带防点击劫持安全头", async () => {
  for (const path of ["/admin", "/admin/", "/admin/tenants", "/admin/audit"]) {
    const assets = makeAssets("<!doctype html><html><body>admin</body></html>");
    const res = await worker.fetch(
      new Request(`https://auth.api.band${path}`),
      baseEnv({ ASSETS: assets }),
    );
    assert.equal(res.status, 200, `expected 200 for ${path}`);
    assert.equal(assets.calls[0], "/admin/");
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(res.headers.get("Content-Security-Policy"), "frame-ancestors 'none'");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  }
});

test("TC-P1-20: 能力开关关闭 multiSession 后端点返回 404 且全开模式保持完整插件", async () => {
  const res = await worker.fetch(
    new Request("https://auth.api.band/multi-session/list-device-sessions"),
    baseEnv({ ZEPH_DISABLED_CAPABILITIES: "multiSession" }),
  );
  assert.equal(res.status, 404);

  const disabledCaps = resolveCapabilities({ ZEPH_DISABLED_CAPABILITIES: "multiSession" });
  assert.equal(disabledCaps.multiSession, false);
  const partialOpts = buildAuthOptions(baseEnv({ ZEPH_DISABLED_CAPABILITIES: "multiSession" }));
  const fullOpts = buildAuthOptions(baseEnv({ ZEPH_DISABLED_CAPABILITIES: "multiSession" }), {
    capabilities: ALL_CAPABILITIES_ENABLED,
  });
  assert.equal(partialOpts.plugins.length + 1, fullOpts.plugins.length);
});

// IdP Worker 同域托管（A-1）、安全响应头、环境兜底与前端安全跳转回归测试
// 运行：node --test tests/regression/idp-worker.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import worker from "../../apps/idp/src/index.ts";
import { isSafeNavigateUrl, resolveSafePublicUrl } from "../../apps/portal/src/lib/safe-navigate.ts";
import {
  buildCustomAccountRedirectUrl,
  resolveCustomAccountTarget,
} from "../../apps/portal/src/lib/custom-account-redirect.ts";
import { resolvePostLoginUrl } from "../../apps/portal/src/lib/auth-api.ts";
import { resolveCustomUiRedirectTarget } from "../../packages/auth/src/custom-ui-redirect.ts";
import {
  APP_VERSION,
  BUILD_VERSION,
  DISPLAY_VERSION,
} from "../../packages/contracts/src/index.ts";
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
    "/login",
    "/sign-up",
    "/account",
    "/consent",
    "/select-account",
    "/forgot-password",
    "/reset-password",
    "/verify-email",
    "/error",
  ]) {
    const assets = makeAssets();
    const res = await worker.fetch(
      new Request(`https://auth.api.band${path}?client_id=c1`),
      baseEnv({ ASSETS: assets }),
    );
    assert.equal(res.status, 200, `expected 200 for ${path}`);
    assert.deepEqual(assets.calls, ["/"]);
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(res.headers.get("Content-Security-Policy"), "frame-ancestors 'none'");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  }
});

test("TC-FR-B48-A1: embedded 模式未登录访问 /workspace-invitations 返回门户 HTML", async () => {
  const assets = makeAssets("<!doctype html><html><body>workspace portal</body></html>");
  const res = await worker.fetch(
    new Request("https://auth.api.band/workspace-invitations", { headers: { Accept: "text/html" } }),
    baseEnv({ UI_HOSTING_MODE: "embedded", ASSETS: assets }),
  );
  assert.equal(res.status, 200);
  assert.deepEqual(assets.calls, ["/"]);
  assert.match(res.headers.get("Content-Type"), /^text\/html\b/i);
  assert.match(await res.text(), /workspace portal/);
});

test("TC-FR-B48-A1: embedded 模式无有效会话 Cookie 访问 GET / 直接 302 跳转登录页且不命中 ASSETS", async () => {
  const unauthenticatedCookies = [
    null,
    "theme=dark; locale=zh-CN",
    "idp-platform.session_token=",
    '__Secure-idp-platform.session_token=""',
  ];
  for (const cookie of unauthenticatedCookies) {
    const assets = makeAssets();
    const headers = cookie ? { Cookie: cookie } : undefined;
    const res = await worker.fetch(
      new Request("https://auth.api.band/?client_id=c1", { headers }),
      baseEnv({ ASSETS: assets }),
    );
    assert.equal(res.status, 302, `expected 302 for cookie=${String(cookie)}`);
    assert.equal(res.headers.get("Location"), "https://auth.api.band/login?client_id=c1");
    assert.deepEqual(assets.calls, []);
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  }

  const customRouteAssets = makeAssets();
  const customRes = await worker.fetch(
    new Request("https://auth.api.band/?foo=bar"),
    baseEnv({ ASSETS: customRouteAssets, UI_LOGIN_PATH: "/signin" }),
  );
  assert.equal(customRes.status, 302);
  assert.equal(customRes.headers.get("Location"), "https://auth.api.band/signin?foo=bar");
  assert.deepEqual(customRouteAssets.calls, []);
});

test("TC-FR-B48-A1: embedded 模式携带有效会话 Cookie 访问 GET / 正常返回 ASSETS HTML", async () => {
  for (const cookie of [
    "idp-platform.session_token=tok_platform",
    "theme=dark; __Secure-idp-platform.session_token=tok_secure",
    "better-auth.session_token=tok_default",
    "__Secure-idp_acme_main_abc123.session_token=tok_pool",
  ]) {
    const assets = makeAssets();
    const res = await worker.fetch(
      new Request("https://auth.api.band/?client_id=c1", {
        headers: { Cookie: cookie },
      }),
      baseEnv({ ASSETS: assets }),
    );
    assert.equal(res.status, 200, `expected 200 for cookie=${cookie}`);
    assert.deepEqual(assets.calls, ["/"]);
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(res.headers.get("Content-Security-Policy"), "frame-ancestors 'none'");
  }
});

test("TC-FR-B48-A1: external 模式访问 GET / 优先跳转 PORTAL_ORIGIN", async () => {
  const assets = makeAssets();
  const res = await worker.fetch(
    new Request("https://auth.api.band/?client_id=c1"),
    baseEnv({
      ASSETS: assets,
      UI_HOSTING_MODE: "external",
      PORTAL_ORIGIN: "https://portal.example",
    }),
  );
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("Location"), "https://portal.example/?client_id=c1");
  assert.deepEqual(assets.calls, []);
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
  assert.deepEqual(assets.calls, ["/"]);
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

test("TC-FR-B48-health: /health 不泄露环境标识并带安全头与统一版本字段", async () => {
  const res = await worker.fetch(new Request("https://auth.api.band/health"), baseEnv());
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(body, {
    ok: true,
    service: "idp",
    version: APP_VERSION,
    buildVersion: BUILD_VERSION,
    displayVersion: DISPLAY_VERSION,
  });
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

test("resolveSafePublicUrl: 门户品牌资源相对路径解析到当前 origin，外链保留安全协议，危险协议拒绝", () => {
  assert.equal(
    resolveSafePublicUrl("/brand/logo-light.svg", "https://portal.example.com"),
    "https://portal.example.com/brand/logo-light.svg",
  );
  assert.equal(
    resolveSafePublicUrl("/favicon.svg?v=2", "https://portal.example.com/login"),
    "https://portal.example.com/favicon.svg?v=2",
  );
  assert.equal(
    resolveSafePublicUrl("https://cdn.example.com/logo.svg", "https://portal.example.com"),
    "https://cdn.example.com/logo.svg",
  );
  assert.equal(
    resolveSafePublicUrl("  https://cdn.example.com/logo.svg  ", "https://portal.example.com"),
    "https://cdn.example.com/logo.svg",
  );
  // SSR 无 origin 时保留原始安全相对路径
  assert.equal(resolveSafePublicUrl("/brand/logo-light.svg"), "/brand/logo-light.svg");

  for (const bad of [
    null,
    undefined,
    "",
    "   ",
    "javascript:alert(1)",
    "data:image/png;base64,AA",
    "//evil.example/a.svg",
    "/\\evil.example/a.svg",
    "http://evil.example/a.svg",
    "https://user:pass@evil.example/a.svg",
    "/%09/evil.example/a.svg",
  ]) {
    assert.equal(resolveSafePublicUrl(bad, "https://portal.example.com"), null, `should reject ${String(bad)}`);
  }
});

test("custom-ui-redirect 账号改写按 accountUiMode=custom 门控，embedded/hosted 保持托管页", () => {
  const loginUrl = "https://app.example/auth/login";
  const accountUrl = "https://app.example/account";
  const baseUi = {
    mode: "hosted",
    customLoginUrl: null,
    customAccountUrl: accountUrl,
    accountMode: "hosted",
  };
  assert.equal(
    resolveCustomUiRedirectTarget({
      siteUi: { ...baseUi, mode: "custom", customLoginUrl: loginUrl },
      isDefaultLoginTarget: true,
      isDefaultAccountTarget: false,
    }),
    loginUrl,
  );
  assert.equal(
    resolveCustomUiRedirectTarget({
      siteUi: baseUi,
      isDefaultLoginTarget: false,
      isDefaultAccountTarget: true,
    }),
    null,
    "accountUiMode=hosted 时不得改写默认 /account",
  );
  assert.equal(
    resolveCustomUiRedirectTarget({
      siteUi: { ...baseUi, accountMode: "embedded" },
      isDefaultLoginTarget: false,
      isDefaultAccountTarget: true,
    }),
    null,
    "accountUiMode=embedded 时不得改写默认 /account",
  );
  assert.equal(
    resolveCustomUiRedirectTarget({
      siteUi: { ...baseUi, accountMode: "custom" },
      isDefaultLoginTarget: false,
      isDefaultAccountTarget: true,
    }),
    accountUrl,
  );
});

test("Portal customAccountUrl 分流：仅 accountUiMode=custom 生效、参数透传与防循环校验", () => {
  assert.equal(resolveCustomAccountTarget({ accountUiMode: "hosted", customAccountUrl: "https://app.example/account" }), null);
  assert.equal(resolveCustomAccountTarget({ accountUiMode: "embedded", customAccountUrl: "https://app.example/account" }), null);
  assert.equal(resolveCustomAccountTarget({ accountUiMode: "custom", customAccountUrl: "https://app.example/account" }), "https://app.example/account");
  assert.equal(
    resolveCustomAccountTarget({ ui: { accountMode: "custom", customAccountUrl: "https://app.example/ui-account" } }),
    "https://app.example/ui-account",
  );
  assert.equal(resolveCustomAccountTarget({ accountUiMode: "custom", customAccountUrl: "javascript:alert(1)" }), null);
  assert.equal(resolveCustomAccountTarget({ accountUiMode: "custom", customAccountUrl: "http://evil.example/account" }), null);
  assert.equal(resolveCustomAccountTarget(null), null);

  assert.equal(
    buildCustomAccountRedirectUrl(
      "https://app.example/account",
      "https://auth.example/account?client_id=cid_1&return_to=%2Forders&redirect=%2Fhome&oauth_query=abc&keep=drop#security",
    ),
    "https://app.example/account?client_id=cid_1&return_to=%2Forders&redirect=%2Fhome&oauth_query=abc#security",
  );
  assert.equal(
    buildCustomAccountRedirectUrl(
      "https://app.example/account?client_id=explicit",
      "https://auth.example/account?client_id=cid_1&return_to=%2Forders",
    ),
    "https://app.example/account?client_id=explicit&return_to=%2Forders",
  );
  assert.equal(
    buildCustomAccountRedirectUrl("https://auth.example/account?return_to=%2Fa", "https://auth.example/account?return_to=%2Fa"),
    null,
    "目标与当前页面一致时应返回 null 防跳转死循环",
  );
  assert.equal(buildCustomAccountRedirectUrl("javascript:alert(1)", "https://auth.example/account"), null);
  assert.equal(
    buildCustomAccountRedirectUrl("https://app.example/account", null),
    "https://app.example/account",
  );
});

test("TC-FR-B48-safe-navigate: 校验前端跳转目标协议、路径与 return_to 边界", () => {
  assert.equal(isSafeNavigateUrl("/login?client_id=c1", "https://auth.api.band"), true);
  assert.equal(isSafeNavigateUrl("/admin/", "https://auth.api.band/"), true);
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

  // resolvePostLoginUrl: 放行同源管理台路径，拒绝开放重定向与 /login 死循环
  assert.equal(
    resolvePostLoginUrl("?return_to=%2Fadmin%2Ftenants", "https://auth.api.band"),
    "/admin/tenants",
  );
  for (const badReturn of [
    "?return_to=//evil.com",
    "?return_to=/%5cevil.com",
    "?return_to=/\\evil.com",
    "?return_to=https://evil.com/admin",
    "?return_to=javascript:alert(1)",
    "?return_to=/login",
    "?return_to=/login?return_to=/admin/",
  ]) {
    assert.equal(
      resolvePostLoginUrl(badReturn, "https://auth.api.band"),
      "/",
      `resolvePostLoginUrl should fallback to / for ${badReturn}`,
    );
  }
});

test("TC-P1-16: 用户端与内置 OAuth Client 管理端点及编码/双斜杠变体均返回 403", async () => {
  const paths = [
    ["POST", "/oauth2/create-client"],
    ["POST", "/oauth2/create-client/"],
    ["POST", "/oauth2//create-client"],
    ["POST", "/OAUTH2/create-client"],
    ["POST", "/%6fauth2/create-client"],
    ["POST", "/oauth2/create-client%2f"],
    ["POST", "/oauth2/register"],
    ["POST", "/oauth2/update-client"],
    ["POST", "/oauth2/delete-client"],
    ["GET", "/oauth2/get-client"],
    ["GET", "/oauth2/get-clients"],
    ["POST", "/oauth2/client/rotate-secret"],
    ["POST", "/admin/oauth2/create-client"],
    ["GET", "/admin/oauth2/resources"],
    ["GET", "/admin//oauth2/create-client"],
    ["GET", "/admin/OAUTH2/create-client"],
    ["GET", "/admin/oauth2%2fcreate-client"],
    ["GET", "/admin/%6fauth2/create-client"],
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

test("TC-P1-17: 危险端点 allowlist 外的路径与畸形编码路径返回 404", async () => {
  for (const [method, path] of [
    ["GET", "/ok"],
    // GET/HEAD /error 已由门户错误页承接返回 200，POST /error 仍返回 404
    ["POST", "/error"],
    ["GET", "/token"],
    ["POST", "/delete-user"],
    ["POST", "/refresh-token"],
    ["GET", "/unknown-path"],
    ["POST", "/admin/tenants"],
    ["GET", "/oauth2/%E0%A4%A"],
    ["GET", "//.well-known/openid-configuration"],
  ]) {
    const res = await worker.fetch(
      new Request(`https://auth.api.band${path}`, { method }),
      baseEnv({ ASSETS: makeAssets() }),
    );
    assert.equal(res.status, 404, `expected 404 for ${method} ${path}`);
  }
});

test("TC-P1-18: /admin/ 与带点号子路径均返回 200 管理台 HTML 并携带防点击劫持安全头", async () => {
  for (const path of [
    "/admin",
    "/admin/",
    "/admin/tenants",
    "/admin/audit",
    "/admin/users/alice.js",
    "/admin/sites/demo.json",
  ]) {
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

test("TC-P2-24: 缺失的 /admin/assets/* 与 /assets/* 遇到 SPA 假 200 HTML 回落时返回精确 404", async () => {
  // 模拟 Wrangler Static Assets single-page-application 对不存在资源回落 200 text/html
  const spaFallbackAssets = makeAssets("<!doctype html><html><body>fallback</body></html>");
  for (const missingPath of [
    "/admin/assets/missing-chunk.js",
    "/admin/assets/missing.css",
    "/assets/missing.js",
  ]) {
    const res = await worker.fetch(
      new Request(`https://auth.api.band${missingPath}`),
      baseEnv({ ASSETS: spaFallbackAssets }),
    );
    assert.equal(res.status, 404, `expected 404 for ${missingPath}`);
    const body = await res.json();
    assert.equal(body.error, "not_found");
  }

  // 真实存在的 JS 资源（返回 application/javascript）仍正常 200 放行
  const validJsAssets = {
    async fetch() {
      return new Response("console.log('ok');", {
        status: 200,
        headers: { "Content-Type": "application/javascript; charset=utf-8" },
      });
    },
  };
  const okRes = await worker.fetch(
    new Request("https://auth.api.band/admin/assets/index-real.js"),
    baseEnv({ ASSETS: validJsAssets }),
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get("X-Content-Type-Options"), "nosniff");
});

test("TC-P1-trustedOrigins: buildAuthOptions 包含 BETTER_AUTH_URL、PORTAL_ORIGIN（兼容 AUTH_UI_ORIGIN）与 ADMIN_UI_ORIGIN", () => {
  const opts = buildAuthOptions(
    baseEnv({
      ENVIRONMENT: "dev",
      BETTER_AUTH_URL: "http://127.0.0.1:8787",
      PORTAL_ORIGIN: "http://127.0.0.1:5175/",
      ADMIN_UI_ORIGIN: "http://127.0.0.1:5176/",
    }),
  );
  assert.deepEqual(opts.trustedOrigins, [
    "http://127.0.0.1:8787",
    "http://127.0.0.1:5175",
    "http://127.0.0.1:5176",
  ]);
});

test("TC-P1-20: 能力开关关闭 multiSession 后端点返回 404 且全开模式保持完整插件", async () => {
  const res = await worker.fetch(
    new Request("https://auth.api.band/multi-session/list-device-sessions"),
    baseEnv({ DISABLED_CAPABILITIES: "multiSession" }),
  );
  assert.equal(res.status, 404);

  const disabledCaps = resolveCapabilities({ DISABLED_CAPABILITIES: "multiSession" });
  assert.equal(disabledCaps.multiSession, false);
  const partialOpts = buildAuthOptions(baseEnv({ DISABLED_CAPABILITIES: "multiSession" }));
  const fullEnv = baseEnv({
    DISABLED_CAPABILITIES: "multiSession",
    TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
    STRIPE_WEBHOOK_SECRET: "whsec_regression_test_secret",
  });
  const fullMinusMultiOpts = buildAuthOptions(fullEnv, {
    capabilities: { ...ALL_CAPABILITIES_ENABLED, multiSession: false },
  });
  const fullOpts = buildAuthOptions(fullEnv, {
    capabilities: ALL_CAPABILITIES_ENABLED,
  });
  assert.equal(partialOpts.plugins.some((p) => p.id === "multi-session"), false);
  assert.equal(fullOpts.plugins.some((p) => p.id === "multi-session"), true);
  assert.equal(fullMinusMultiOpts.plugins.length + 1, fullOpts.plugins.length);
});

const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

function parseWranglerJsonc(source) {
  const withoutLineComments = source
    .split(/\r?\n/)
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  return JSON.parse(withoutLineComments);
}

test("TC-EDGE-ROUTING: render-wrangler 在 embedded 模式仅排除静态资源目录，不排除门户 HTML 路由", async () => {
  const renderScript = join(REPO_ROOT, "scripts/render-wrangler.mjs");
  const deployConfigPath = join(REPO_ROOT, "apps/idp/wrangler.deploy.jsonc");
  const hadDeployConfig = existsSync(deployConfigPath);
  const previousContent = hadDeployConfig ? await readFile(deployConfigPath, "utf8") : null;

  try {
    const runRender = (extraEnv = {}) => {
      const result = spawnSync(process.execPath, [renderScript], {
        cwd: REPO_ROOT,
        encoding: "utf8",
        env: {
          ...process.env,
          DEPLOY_D1_DATABASE_ID: "00000000-0000-0000-0000-000000000000",
          DEPLOY_WORKER_NAME: "idp-worker-test",
          DEPLOY_D1_DATABASE_NAME: "idp-db-test",
          ...extraEnv,
        },
      });
      assert.equal(
        result.status,
        0,
        `render-wrangler exited with ${result.status}: ${result.stderr}`,
      );
    };

    runRender({
      UI_HOSTING_MODE: "embedded",
      UI_LOGIN_PATH: "/custom-login",
    });
    const embeddedParsed = parseWranglerJsonc(await readFile(deployConfigPath, "utf8"));
    assert.equal(embeddedParsed.assets.not_found_handling, "none");
    assert.deepEqual(embeddedParsed.assets.run_worker_first, [
      "/*",
      "!/assets/*",
      "!/admin/assets/*",
    ]);
    for (const forbiddenExclusion of [
      "!/login",
      "!/custom-login",
      "!/sign-up",
      "!/account",
      "!/consent",
      "!/select-account",
      "!/forgot-password",
      "!/organization",
      "!/accept-invitation",
    ]) {
      assert.equal(
        embeddedParsed.assets.run_worker_first.includes(forbiddenExclusion),
        false,
        `run_worker_first must not exclude ${forbiddenExclusion}`,
      );
    }

    runRender({ UI_HOSTING_MODE: "external" });
    const externalParsed = parseWranglerJsonc(await readFile(deployConfigPath, "utf8"));
    assert.deepEqual(externalParsed.assets.run_worker_first, ["/*"]);
  } finally {
    if (hadDeployConfig && previousContent !== null) {
      await writeFile(deployConfigPath, previousContent, "utf8");
    } else {
      await rm(deployConfigPath, { force: true });
    }
  }
});

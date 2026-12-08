// P0-7 升级控制面 OIDC 双 SHA 核验 / 分支锁定 / releasing 状态机 & P1-12/P2 脚本护栏回归单测
// 运行：node --test tests/regression/upgrades-lifecycle.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
import { buildUpgradeLifecycleEndpoints } from "../../packages/governance/src/domains/upgrades-lifecycle.ts";
import { activelyVerifyWithGithubApi } from "../../packages/governance/src/domains/upgrades-service.ts";

const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

function makeAllPassedChecks() {
  return [
    { key: "guardrails", status: "passed", durationMs: 100 },
    { key: "typecheck", status: "passed", durationMs: 100 },
    { key: "migration", status: "passed", durationMs: 100 },
    { key: "bundle", status: "passed", durationMs: 100 },
    { key: "vitest", status: "passed", durationMs: 100 },
    { key: "coupling_regression", status: "passed", durationMs: 100 },
    { key: "oidc_conformance", status: "passed", durationMs: 100 },
    { key: "e2e", status: "passed", durationMs: 100 },
  ];
}

function createMemoryAdapter(initialRuns = []) {
  const runs = new Map(initialRuns.map((r) => [r.id, { ...r }]));
  const auditLogs = [];

  return {
    runs,
    auditLogs,
    adapter: {
      async findOne({ model, where }) {
        if (model === "cidUpgradeRun") {
          const idCond = where?.find((w) => w.field === "id");
          if (idCond) return runs.get(idCond.value) ?? null;
        }
        return null;
      },
      async findMany({ model }) {
        if (model === "cidUpgradeRun") {
          return [...runs.values()];
        }
        return [];
      },
      async update({ model, where, update }) {
        if (model === "cidUpgradeRun") {
          const idCond = where?.find((w) => w.field === "id");
          const current = idCond ? runs.get(idCond.value) : null;
          if (!current) return null;
          const next = { ...current, ...update };
          runs.set(current.id, next);
          return next;
        }
        return null;
      },
      async create({ model, data }) {
        if (model === "cidAuditLog") {
          auditLogs.push(data);
          return data;
        }
        return data;
      },
    },
  };
}

function createBaseOptions(overrides = {}) {
  return {
    environment: "dev",
    upgradeGithubRepo: "example-org/idp-platform",
    upgradeGithubToken: "gh_test_token",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. activelyVerifyWithGithubApi 双 SHA 核验单测
// ---------------------------------------------------------------------------

test("activelyVerifyWithGithubApi: 双 SHA 分离核验通过并返回权威 PR head.sha", async () => {
  const MAIN_TRIGGER_SHA = "sha_main_trigger_001";
  const PR_BRANCH_HEAD_SHA = "sha_pr_branch_002";
  const requestedUrls = [];

  const options = createBaseOptions({
    upgradeFetch: async (url) => {
      requestedUrls.push(String(url));
      if (String(url).includes("/actions/runs/5001")) {
        return new Response(JSON.stringify({ head_sha: MAIN_TRIGGER_SHA, status: "completed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (String(url).includes("/pulls/88")) {
        return new Response(
          JSON.stringify({
            number: 88,
            state: "open",
            merged: false,
            html_url: "https://github.com/example-org/idp-platform/pull/88",
            head: { sha: PR_BRANCH_HEAD_SHA },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (String(url).includes(`/commits/${PR_BRANCH_HEAD_SHA}/check-runs`)) {
        return new Response(JSON.stringify({ check_runs: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    },
  });

  const res = await activelyVerifyWithGithubApi(
    {
      workflowRunId: "5001",
      triggerSha: MAIN_TRIGGER_SHA,
      prHeadSha: PR_BRANCH_HEAD_SHA,
      prNumber: 88,
    },
    options,
  );

  assert.equal(res.verified, true);
  assert.equal(res.headSha, PR_BRANCH_HEAD_SHA);
  assert.equal(res.triggerSha, MAIN_TRIGGER_SHA);
  assert.equal(res.prState, "open");
  assert.equal(res.prMerged, false);
  assert.ok(requestedUrls.some((u) => u.includes(`/commits/${PR_BRANCH_HEAD_SHA}/check-runs`)));
});

test("activelyVerifyWithGithubApi: run.head_sha 或 pr.head.sha 不一致时拒绝", async () => {
  const optionsMismatchRun = createBaseOptions({
    upgradeFetch: async (url) => {
      if (String(url).includes("/actions/runs/")) {
        return new Response(JSON.stringify({ head_sha: "sha_other_run" }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    },
  });
  const resRun = await activelyVerifyWithGithubApi(
    { workflowRunId: "5001", triggerSha: "sha_main_trigger_001" },
    optionsMismatchRun,
  );
  assert.equal(resRun.verified, false);
  assert.match(resRun.reason ?? "", /trigger sha/i);

  const optionsMismatchPr = createBaseOptions({
    upgradeFetch: async (url) => {
      if (String(url).includes("/actions/runs/")) {
        return new Response(JSON.stringify({ head_sha: "sha_main_trigger_001" }), { status: 200 });
      }
      if (String(url).includes("/pulls/88")) {
        return new Response(
          JSON.stringify({ number: 88, state: "open", head: { sha: "sha_pr_actual" } }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    },
  });
  const resPr = await activelyVerifyWithGithubApi(
    {
      workflowRunId: "5001",
      triggerSha: "sha_main_trigger_001",
      prHeadSha: "sha_pr_claimed",
      prNumber: 88,
    },
    optionsMismatchPr,
  );
  assert.equal(resPr.verified, false);
  assert.match(resPr.reason ?? "", /prHeadSha/i);
});

// ---------------------------------------------------------------------------
// 2. /platform/upgrades/:id/sync 分支锁定、双 SHA 落库与 releasing 阶段解除 409
// ---------------------------------------------------------------------------

test("platformUpgradesSync: 校验 OIDC ref === refs/heads/main 与 event_name === workflow_dispatch", async () => {
  const { adapter } = createMemoryAdapter([
    {
      id: "run_branch_1",
      fromVersion: "1.7.29",
      toVersion: "1.7.30",
      status: "running",
      branchName: "upgrade/better-auth-1.7.30",
      checksJson: "[]",
      oidcJtiUsed: "[]",
      triggeredBy: "u1",
      triggeredReason: "routine",
      createdAt: new Date(),
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    },
  ]);

  const callSync = async (claims) => {
    const { platformUpgradesSync } = buildUpgradeLifecycleEndpoints(
      createBaseOptions({
        upgradeFetch: async () => new Response(JSON.stringify({ head_sha: claims.sha }), { status: 200 }),
        verifyOidcJwt: async () => claims,
      }),
    );
    return await platformUpgradesSync({
      params: { id: "run_branch_1" },
      headers: new Headers({ authorization: "Bearer fake.jwt.token" }),
      body: { status: "running" },
      context: { adapter },
    });
  };

  // 非 main 分支拒绝 (403)
  const badRefRes = await callSync({
    repository: "example-org/idp-platform",
    workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/feature",
    ref: "refs/heads/feature",
    event_name: "workflow_dispatch",
    run_id: "1001",
    sha: "sha_main_1",
    jti: "jti_bad_ref",
  });
  assert.equal(badRefRes.status, 403);

  // 非 workflow_dispatch 触发拒绝 (403)
  const badEventRes = await callSync({
    repository: "example-org/idp-platform",
    workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/main",
    ref: "refs/heads/main",
    event_name: "pull_request",
    run_id: "1002",
    sha: "sha_main_1",
    jti: "jti_bad_event",
  });
  assert.equal(badEventRes.status, 403);
});

test("platformUpgradesSync: verify 双 SHA 落库 prHeadSha 且 releasing 阶段不再因 main claims.sha 误报 409", async () => {
  const MAIN_VERIFY_SHA = "sha_main_before_verify";
  const PR_COMMIT_SHA = "sha_pr_locked_commit";
  const MAIN_RELEASE_TRIGGER_SHA = "sha_main_before_release_merge";

  let prState = "open";
  let prMerged = false;
  let remotePrHeadSha = PR_COMMIT_SHA;
  let currentRunHeadSha = MAIN_VERIFY_SHA;

  const { adapter, runs } = createMemoryAdapter([
    {
      id: "run_dual_sha",
      fromVersion: "1.7.29",
      toVersion: "1.7.30",
      status: "running",
      branchName: "upgrade/better-auth-1.7.30",
      checksJson: "[]",
      oidcJtiUsed: "[]",
      triggeredBy: "u1",
      triggeredReason: "routine",
      createdAt: new Date(),
      updatedAt: new Date(),
      expiresAt: new Date(Date.now() + 3600_000),
    },
  ]);

  let currentClaims = {};
  const options = createBaseOptions({
    verifyOidcJwt: async () => currentClaims,
    upgradeFetch: async (url) => {
      const s = String(url);
      if (s.includes("/actions/runs/")) {
        return new Response(JSON.stringify({ head_sha: currentRunHeadSha, status: "completed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (s.includes("/pulls/99")) {
        return new Response(
          JSON.stringify({
            number: 99,
            state: prState,
            merged: prMerged,
            html_url: "https://github.com/example-org/idp-platform/pull/99",
            head: { sha: remotePrHeadSha },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (s.includes("/check-runs")) {
        return new Response(JSON.stringify({ check_runs: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response("Not Found", { status: 404 });
    },
  });
  const { platformUpgradesSync } = buildUpgradeLifecycleEndpoints(options);

  // Step 1: upgrade-verify.yml 完成，OIDC sha 为 main SHA，body.prHeadSha 为 PR SHA
  currentClaims = {
    repository: "example-org/idp-platform",
    workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/main",
    ref: "refs/heads/main",
    event_name: "workflow_dispatch",
    run_id: "7001",
    sha: MAIN_VERIFY_SHA,
    jti: "jti_verify_1",
  };
  const verifyRes = await platformUpgradesSync({
    params: { id: "run_dual_sha" },
    headers: new Headers({ authorization: "Bearer verify.jwt" }),
    body: {
      status: "awaiting_approval",
      prNumber: 99,
      prHeadSha: PR_COMMIT_SHA,
      headSha: MAIN_VERIFY_SHA,
      checks: makeAllPassedChecks(),
    },
    context: { adapter },
  });
  assert.equal(verifyRes.status, 200);
  const storedAfterVerify = runs.get("run_dual_sha");
  assert.equal(storedAfterVerify.status, "awaiting_approval");
  assert.equal(storedAfterVerify.headSha, PR_COMMIT_SHA);

  // Step 2: 模拟管理员批准进入 releasing，接着 upgrade-release.yml 在 main 上通过 workflow_dispatch 触发
  // 此时 claims.sha 是 main 的触发 commit (MAIN_RELEASE_TRIGGER_SHA !== PR_COMMIT_SHA)
  runs.set("run_dual_sha", { ...storedAfterVerify, status: "releasing" });
  currentRunHeadSha = MAIN_RELEASE_TRIGGER_SHA;
  currentClaims = {
    repository: "example-org/idp-platform",
    workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-release.yml@refs/heads/main",
    ref: "refs/heads/main",
    event_name: "workflow_dispatch",
    run_id: "7002",
    sha: MAIN_RELEASE_TRIGGER_SHA,
    jti: "jti_release_open_block",
  };

  // 若 PR 尚未合并 (state=open)，禁止直接标为 released (409)
  const notMergedRes = await platformUpgradesSync({
    params: { id: "run_dual_sha" },
    headers: new Headers({ authorization: "Bearer release.jwt" }),
    body: { status: "released", headSha: MAIN_RELEASE_TRIGGER_SHA },
    context: { adapter },
  });
  assert.equal(notMergedRes.status, 409);

  // 若 PR head.sha 被篡改，返回 409 冲突拦截
  prState = "closed";
  prMerged = true;
  remotePrHeadSha = "sha_pr_tampered";
  currentClaims = { ...currentClaims, jti: "jti_release_tampered" };
  const tamperedRes = await platformUpgradesSync({
    params: { id: "run_dual_sha" },
    headers: new Headers({ authorization: "Bearer release.jwt" }),
    body: { status: "released", headSha: MAIN_RELEASE_TRIGGER_SHA },
    context: { adapter },
  });
  assert.equal(tamperedRes.status, 409);

  // 当 PR 远端 head.sha === 审批锁定 PR_COMMIT_SHA 且已合并时，尽管 claims.sha !== run.headSha，仍放行 200 -> released
  remotePrHeadSha = PR_COMMIT_SHA;
  currentClaims = { ...currentClaims, jti: "jti_release_ok" };
  const releaseOkRes = await platformUpgradesSync({
    params: { id: "run_dual_sha" },
    headers: new Headers({ authorization: "Bearer release.jwt" }),
    body: { status: "released", headSha: MAIN_RELEASE_TRIGGER_SHA },
    context: { adapter },
  });
  assert.equal(releaseOkRes.status, 200);
  const storedAfterRelease = runs.get("run_dual_sha");
  assert.equal(storedAfterRelease.status, "released");
  assert.equal(storedAfterRelease.headSha, PR_COMMIT_SHA);
});

// ---------------------------------------------------------------------------
// 3. release-sdk.mjs 版本基线守卫 & band-auth-selfcheck.mjs 安全校验
// ---------------------------------------------------------------------------

test("release-sdk.mjs: --version 与全仓基线不一致时必须拦截并提示 bump-version.mjs", () => {
  const result = spawnSync(
    process.execPath,
    [join(repoRoot, "scripts/release-sdk.mjs"), "--version", "9.9.9"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /bump-version\.mjs --set 9\.9\.9/);
});

test("band-auth-selfcheck.mjs: 拒绝非 Loopback http:// --issuer 且支持 --origin /sign-in/email OPTIONS 跨源写预检", async () => {
  const helpOut = execFileSync(
    process.execPath,
    [join(repoRoot, "sdks/server/bin/band-auth-selfcheck.mjs"), "--help"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.match(helpOut, /--origin <origin>/);

  const nonLoopback = spawnSync(
    process.execPath,
    [
      join(repoRoot, "sdks/server/bin/band-auth-selfcheck.mjs"),
      "--issuer",
      "http://auth.example.com",
    ],
    { cwd: repoRoot, encoding: "utf8" },
  );
  assert.equal(nonLoopback.status, 2);
  assert.match(nonLoopback.stderr, /https:\/\//);

  // 启动本地 Loopback HTTP Mock 服务验证 --origin 对 /sign-in/email 发送 POST OPTIONS 预检
  const seenPreflights = [];
  const server = http.createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (req.method === "OPTIONS") {
      seenPreflights.push({
        path: urlPath,
        origin: req.headers.origin,
        acrm: req.headers["access-control-request-method"],
      });
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "https://app.example.com",
        "Access-Control-Allow-Credentials": "true",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      });
      res.end();
      return;
    }
    if (urlPath === "/.well-known/openid-configuration") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          issuer: serverOrigin,
          authorization_endpoint: `${serverOrigin}/oauth2/authorize`,
          token_endpoint: `${serverOrigin}/oauth2/token`,
          userinfo_endpoint: `${serverOrigin}/oauth2/userinfo`,
          jwks_uri: `${serverOrigin}/jwks`,
          end_session_endpoint: `${serverOrigin}/oauth2/end-session`,
          code_challenge_methods_supported: ["S256"],
          grant_types_supported: ["authorization_code"],
          token_endpoint_auth_methods_supported: ["client_secret_basic"],
        }),
      );
      return;
    }
    if (urlPath === "/jwks") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ keys: [{ kty: "OKP", crv: "Ed25519", kid: "k1", use: "sig" }] }));
      return;
    }
    if (urlPath === "/api/platform/branding") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          mode: "platform",
          branding: { brandName: "Acme", hidePlatformBrand: false, loading: { preset: "bar" } },
        }),
      );
      return;
    }
    if (urlPath === "/api/platform/login-methods") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ effectiveMethods: ["email_password"], otpExpiresInSec: 300 }));
      return;
    }
    if (urlPath === "/login") {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(
        '<html><head><title>Acme 登录</title><link rel="icon" href="https://cdn.example.com/icon.png"><script id="__BAND_AUTH_BOOTSTRAP__" type="application/json">{"branding":{"brandName":"Acme"}}</script></head></html>',
      );
      return;
    }
    if (urlPath === "/favicon.ico") {
      res.writeHead(200, { "Content-Type": "image/png" });
      res.end(Buffer.from([1, 2, 3, 4]));
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const serverOrigin = `http://127.0.0.1:${address.port}`;

  try {
    const res = await execFileAsync(
      process.execPath,
      [
        join(repoRoot, "sdks/server/bin/band-auth-selfcheck.mjs"),
        "--issuer",
        serverOrigin,
        "--origin",
        "https://app.example.com",
        "--json",
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    assert.ok(res.stdout, "expected json output from selfcheck");
    const signInPreflight = seenPreflights.find((p) => p.path === "/sign-in/email");
    assert.ok(signInPreflight, "expected OPTIONS preflight to /sign-in/email");
    assert.equal(signInPreflight.origin, "https://app.example.com");
    assert.equal(signInPreflight.acrm, "POST");
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});

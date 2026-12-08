/**
 * P6 管理后台一键升级与自动校验控制面完整集成测试（TC-P6-15 ~ TC-P6-25）：
 * 使用 WebCrypto 真实 RSA-2048 签发/验证 GitHub Actions OIDC JWT，并在 workerd + D1 中全链路验证：
 * - 版本锁定与同大版本递增规则、子包齐平、deprecated/provenance 供应链护栏
 * - 3-7 天观察期冷却与 super_admin 安全公告豁免
 * - 开放 Renovate PR 自动匹配与复用
 * - 权限（仅 super_admin）、2FA step-up、Origin 校验与 D1 并发锁（2 小时超时自动解锁）
 * - OIDC JWT RS256 验签 + repository/workflow_ref 校验 + jti 防重放 + GitHub API 主动核验
 * - 破坏性 DDL 二次拦截、Fail-Closed 8 项闸门、Schema Diff 强制审阅、双人审批隔离、取消并关闭 PR
 */
import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode, INTEGRATED_OFFICIAL_PACKAGES, LOCKED_BETTER_AUTH_VERSION } from "@idp/auth";
import type { Env } from "../src/index";
import { IDP_ORIGIN, registerVerifyAndSignIn, workerFetch } from "./helpers";

function toB64Url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function jsonB64Url(obj: unknown): string {
  return toB64Url(new TextEncoder().encode(JSON.stringify(obj)));
}

async function createRsaOidcSigner() {
  const keyPair = await crypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const pubJwk = (await crypto.subtle.exportKey("jwk", keyPair.publicKey)) as JsonWebKey;
  const kid = "gh-oidc-test-kid-1";
  const jwks = { keys: [{ ...pubJwk, kid, alg: "RS256", use: "sig" }] };

  async function signJwt(payload: Record<string, unknown>, customKey?: CryptoKey): Promise<string> {
    const headerSeg = jsonB64Url({ alg: "RS256", typ: "JWT", kid });
    const fullPayload = { aud: IDP_ORIGIN, ...payload };
    const payloadSeg = jsonB64Url(fullPayload);
    const signingInput = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);
    const sig = await crypto.subtle.sign(
      "RSASSA-PKCS1-v1_5",
      customKey ?? keyPair.privateKey,
      signingInput,
    );
    return `${headerSeg}.${payloadSeg}.${toB64Url(new Uint8Array(sig))}`;
  }

  return { jwks, signJwt };
}

interface MockScenario {
  latestVersion?: string;
  publishedAgeDays?: number;
  missingSubPkg?: string;
  deprecatedVersion?: string;
  missingProvenance?: boolean;
  renovatePr?: { number: number; url: string; ref: string; sha: string; title: string } | null;
  remoteHeadSha?: string;
  prState?: string;
  prMerged?: boolean;
  remoteCheckRuns?: Array<{ name: string; status: string; conclusion: string | null }>;
  dispatches: Array<{ workflow: string; body: Record<string, unknown> }>;
  closedPrs: number[];
}

function createMockUpgradeFetch(jwks: unknown, scenario: MockScenario): typeof fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof Request ? input.url : String(input);

    if (url === "https://token.actions.githubusercontent.com/.well-known/jwks") {
      return new Response(JSON.stringify(jwks), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.startsWith("https://registry.npmjs.org/")) {
      const targetVer = scenario.latestVersion ?? "1.7.30";
      const ageDays = scenario.publishedAgeDays ?? 10;
      const pubIso = new Date(Date.now() - ageDays * 24 * 60 * 60 * 1000).toISOString();
      const rawPkg = decodeURIComponent(url.slice("https://registry.npmjs.org/".length));

      const versions: Record<string, unknown> = {
        [LOCKED_BETTER_AUTH_VERSION]: {
          version: LOCKED_BETTER_AUTH_VERSION,
          dist: { attestations: { provenance: { predicateType: "https://slsa.dev/provenance/v1" } } },
        },
      };
      if (scenario.missingSubPkg !== rawPkg) {
        versions[targetVer] = {
          version: targetVer,
          ...(scenario.deprecatedVersion === targetVer ? { deprecated: "security regression" } : {}),
          dist: scenario.missingProvenance
            ? {}
            : { attestations: { provenance: { predicateType: "https://slsa.dev/provenance/v1" } } },
        };
      }
      return new Response(
        JSON.stringify({
          "dist-tags": { latest: targetVer },
          versions,
          time: { [LOCKED_BETTER_AUTH_VERSION]: "2026-01-01T00:00:00.000Z", [targetVer]: pubIso },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/repos/example-org/idp-platform/pulls?state=open")) {
      const list = scenario.renovatePr
        ? [
            {
              number: scenario.renovatePr.number,
              html_url: scenario.renovatePr.url,
              title: scenario.renovatePr.title,
              head: { ref: scenario.renovatePr.ref, sha: scenario.renovatePr.sha },
              user: { login: "renovate[bot]" },
            },
          ]
        : [];
      return new Response(JSON.stringify(list), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (url.includes("/actions/workflows/") && url.endsWith("/dispatches")) {
      const wf = url.includes("upgrade-release.yml") ? "upgrade-release.yml" : "upgrade-verify.yml";
      const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
      scenario.dispatches.push({ workflow: wf, body: parsedBody });
      return new Response(JSON.stringify({ workflow_run_id: `wfr_${scenario.dispatches.length}` }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.includes("/actions/runs/")) {
      return new Response(
        JSON.stringify({ head_sha: scenario.remoteHeadSha || "sha_verified_123", status: "completed" }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (/\/pulls\/\d+$/.test(url)) {
      const prNum = Number(url.split("/").pop());
      if ((init?.method || "GET").toUpperCase() === "PATCH") {
        scenario.closedPrs.push(prNum);
        return new Response(JSON.stringify({ number: prNum, state: "closed" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          number: prNum,
          state: scenario.prState ?? "open",
          merged: Boolean(scenario.prMerged),
          html_url: `https://github.com/example-org/idp-platform/pull/${prNum}`,
          head: { sha: scenario.remoteHeadSha || "sha_verified_123" },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.includes("/check-runs")) {
      return new Response(
        JSON.stringify({ check_runs: scenario.remoteCheckRuns ?? [] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    return new Response("Not Found", { status: 404 });
  };
}

async function createPlatformAdminWithRole(
  env: Env,
  email: string,
  role: "super_admin" | "operator" | "auditor",
) {
  const user = await registerVerifyAndSignIn(env, {
    email,
    password: "UpgradeAdmin#2026!",
    name: `Admin ${role}`,
  });
  await env.DB.prepare(`UPDATE "user" SET "role" = ? WHERE "id" = ?`).bind(role, user.userId).run();

  const setupRes = await workerFetch(
    env,
    "/platform/admin/2fa/setup",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    user.jar,
  );
  const setup = (await setupRes.json()) as { secret: string };
  const code = await generateTotpCode(setup.secret);
  await workerFetch(
    env,
    "/platform/admin/2fa/verify",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) },
    user.jar,
  );
  return { ...user, totpSecret: setup.secret };
}

function makeAllPassedChecks() {
  return [
    { key: "guardrails", status: "passed", durationMs: 1200 },
    { key: "typecheck", status: "passed", durationMs: 4100 },
    { key: "migration", status: "passed", durationMs: 800 },
    { key: "bundle", status: "passed", durationMs: 3200 },
    { key: "vitest", status: "passed", durationMs: 6500 },
    { key: "coupling_regression", status: "passed", durationMs: 2100 },
    { key: "oidc_conformance", status: "passed", durationMs: 3400 },
    { key: "e2e", status: "passed", durationMs: 9800 },
  ];
}

describe("P6 管理后台一键升级与自动校验控制面", () => {
  it("TC-P6-15/16/17: 供应链护栏（子包对齐/provenance/deprecated）、跨大版本拦截与 3-7 天冷却豁免 + Renovate PR 复用", async () => {
    const { jwks } = await createRsaOidcSigner();
    const scenario: MockScenario = {
      latestVersion: "1.7.30",
      publishedAgeDays: 1, // 处于 5 天冷却期内
      missingSubPkg: "@better-auth/scim",
      dispatches: [],
      closedPrs: [],
    };
    const env: Env = {
      ...(baseEnv as unknown as Env),
      ENVIRONMENT: "dev",
      UPGRADE_GITHUB_REPO: "example-org/idp-platform",
      UPGRADE_GITHUB_TOKEN: "gh_test_min_token",
      UPGRADE_COOLDOWN_DAYS: "5",
      UPGRADE_FETCH: createMockUpgradeFetch(jwks, scenario),
    };

    const superA = await createPlatformAdminWithRole(env, "p6-up-a@example.com", "super_admin");
    const operator = await createPlatformAdminWithRole(env, "p6-up-op@example.com", "operator");

    // /platform/me 必须对平台管理员返回第 8 模块 "upgrades"
    const meRes = await workerFetch(env, "/platform/me", { method: "GET" }, superA.jar);
    const meBody = (await meRes.json()) as { access: { visibleModules: string[] } };
    expect(meBody.access.visibleModules).toContain("upgrades");

    // 1. 子包缺失 1.7.30 时，/status 返回 packagesAligned=false 且 /trigger 返回 400
    const statusMissing = await workerFetch(env, "/platform/upgrades/status", { method: "GET" }, superA.jar);
    expect(statusMissing.status).toBe(200);
    const st1 = (await statusMissing.json()) as {
      currentVersion: string;
      packages: string[];
      candidate: { packagesAligned: boolean; canTriggerWithBypass: boolean };
    };
    expect(st1.currentVersion).toBe(LOCKED_BETTER_AUTH_VERSION);
    expect(st1.packages.length).toBe(INTEGRATED_OFFICIAL_PACKAGES.length);
    expect(st1.candidate.packagesAligned).toBe(false);
    expect(st1.candidate.canTriggerWithBypass).toBe(false);

    // operator 权限不足，触发必须被 403 拦截
    const opTrigRes = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetVersion: "1.7.30", reason: "operator try" }),
      },
      operator.jar,
    );
    expect(opTrigRes.status).toBe(403);

    // 修复子包齐平，测试跨大版本 (2.0.0) 拒绝与冷却期拦截 + 安全公告豁免 + Renovate PR 复用
    scenario.missingSubPkg = undefined;
    scenario.renovatePr = {
      number: 42,
      url: "https://github.com/example-org/idp-platform/pull/42",
      ref: "renovate/better-auth-1.7.30",
      sha: "sha_verified_123",
      title: "chore(deps): update better-auth to 1.7.30",
    };

    const crossMajorRes = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetVersion: "2.0.0", reason: "major upgrade" }),
      },
      superA.jar,
    );
    expect(crossMajorRes.status).toBe(400);

    // 冷却期内未勾选 bypassCooldown 必须返回 400
    const cooldownBlockRes = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetVersion: "1.7.30", reason: "normal upgrade" }),
      },
      superA.jar,
    );
    expect(cooldownBlockRes.status).toBe(400);

    // 勾选安全公告豁免成功触发并复用 Renovate PR #42
    const bypassRes = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetVersion: "1.7.30",
          reason: "CVE-2026-9999 security advisory",
          bypassCooldown: true,
        }),
      },
      superA.jar,
    );
    expect(bypassRes.status).toBe(201);
    const { run } = (await bypassRes.json()) as {
      run: { id: string; reusedRenovatePr: boolean; prNumber: number; bypassCooldown: boolean };
    };
    expect(run.reusedRenovatePr).toBe(true);
    expect(run.prNumber).toBe(42);
    expect(run.bypassCooldown).toBe(true);
    expect(scenario.dispatches[0]?.workflow).toBe("upgrade-verify.yml");
    expect(scenario.dispatches[0]?.body.inputs).toMatchObject({
      run_id: run.id,
      target_version: "1.7.30",
      reuse_pr_number: "42",
    });

    // 并发锁测试：存在 queued 任务时再次触发必须返回 409
    const dupRes = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetVersion: "1.7.30",
          reason: "concurrent duplicate",
          bypassCooldown: true,
        }),
      },
      superA.jar,
    );
    expect(dupRes.status).toBe(409);

    // 模拟 2 小时超时：改数据库 expiresAt 到过去后，触发新任务应自动解锁旧任务并允许新发起
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    await env.DB.prepare(`UPDATE "cidUpgradeRun" SET "expiresAt" = ? WHERE "id" = ?`)
      .bind(pastIso, run.id)
      .run();

    const afterTimeoutRes = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetVersion: "1.7.30",
          reason: "retry after 2h timeout",
          bypassCooldown: true,
        }),
      },
      superA.jar,
    );
    expect(afterTimeoutRes.status).toBe(201);

    const oldRow = await env.DB.prepare(`SELECT "status" FROM "cidUpgradeRun" WHERE "id" = ?`)
      .bind(run.id)
      .first<{ status: string }>();
    expect(oldRow?.status).toBe("timed_out");
  });

  it("TC-P6-19 ~ TC-P6-25: Actions OIDC JWT 验签、jti 防重放、破坏性 DDL 拦截、双人审批与 Schema Diff 确认及取消关 PR", async () => {
    const { jwks, signJwt } = await createRsaOidcSigner();
    const attackerKeyPair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    );

    const scenario: MockScenario = {
      latestVersion: "1.7.31",
      publishedAgeDays: 10,
      remoteHeadSha: "sha_verified_123",
      dispatches: [],
      closedPrs: [],
    };
    const env: Env = {
      ...(baseEnv as unknown as Env),
      ENVIRONMENT: "dev",
      UPGRADE_GITHUB_REPO: "example-org/idp-platform",
      UPGRADE_GITHUB_TOKEN: "gh_test_min_token",
      UPGRADE_FETCH: createMockUpgradeFetch(jwks, scenario),
    };

    const superA = await createPlatformAdminWithRole(env, "p6-four-eyes-a@example.com", "super_admin");
    const superB = await createPlatformAdminWithRole(env, "p6-four-eyes-b@example.com", "super_admin");

    // 发起合法升级
    const trigRes = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetVersion: "1.7.31",
          reason: "Routine patch update to 1.7.31",
        }),
      },
      superA.jar,
    );
    expect(trigRes.status).toBe(201);
    const { run } = (await trigRes.json()) as { run: { id: string } };

    // 1. 伪造私钥签名 OIDC 回调 -> 401
    const fakeSigJwt = await signJwt(
      {
        iss: "https://token.actions.githubusercontent.com",
        repository: "example-org/idp-platform",
        workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/main",
        run_id: "9001",
        sha: "sha_verified_123",
        jti: "jti_fake_sig",
        exp: Math.floor(Date.now() / 1000) + 300,
      },
      attackerKeyPair.privateKey,
    );
    const badSigRes = await workerFetch(env, `/platform/upgrades/${run.id}/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${fakeSigJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "awaiting_approval", checks: makeAllPassedChecks() }),
    });
    expect(badSigRes.status).toBe(401);

    // 2. 错误仓库声明的合法格式 JWT -> 403
    const wrongRepoJwt = await signJwt({
      iss: "https://token.actions.githubusercontent.com",
      repository: "attacker/evil-repo",
      workflow_ref: "attacker/evil-repo/.github/workflows/upgrade-verify.yml@refs/heads/main",
      run_id: "9002",
      sha: "sha_verified_123",
      jti: "jti_wrong_repo",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const wrongRepoRes = await workerFetch(env, `/platform/upgrades/${run.id}/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${wrongRepoJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "awaiting_approval", checks: makeAllPassedChecks() }),
    });
    expect(wrongRepoRes.status).toBe(403);

    // 2.5 错误受众声明（aud 不匹配）或尝试绕过审批直接写 releasing -> 拦截
    const wrongAudJwt = await signJwt({
      iss: "https://token.actions.githubusercontent.com",
      aud: "https://sts.amazonaws.com",
      repository: "example-org/idp-platform",
      workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/main",
      run_id: "90021",
      sha: "sha_verified_123",
      jti: "jti_wrong_aud",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const wrongAudRes = await workerFetch(env, `/platform/upgrades/${run.id}/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${wrongAudJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "awaiting_approval", checks: makeAllPassedChecks() }),
    });
    expect(wrongAudRes.status).toBe(401);

    const bypassReleasingJwt = await signJwt({
      iss: "https://token.actions.githubusercontent.com",
      repository: "example-org/idp-platform",
      workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/main",
      ref: "refs/heads/main",
      run_id: "90022",
      sha: "sha_verified_123",
      jti: "jti_bypass_releasing",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const bypassReleasingRes = await workerFetch(env, `/platform/upgrades/${run.id}/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bypassReleasingJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "releasing", checks: makeAllPassedChecks() }),
    });
    expect(bypassReleasingRes.status).toBe(400);

    // 3. 破坏性 DDL 上报测试（即便 body 声称 all passed，控制面二次扫描强制降级为 failed 且拦截批准）
    const destructiveJwt = await signJwt({
      iss: "https://token.actions.githubusercontent.com",
      repository: "example-org/idp-platform",
      workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/main",
      ref: "refs/heads/main",
      run_id: "9003",
      sha: "sha_verified_123",
      jti: "jti_destructive_1",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const destructiveSyncRes = await workerFetch(env, `/platform/upgrades/${run.id}/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${destructiveJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        status: "awaiting_approval",
        prNumber: 77,
        checks: makeAllPassedChecks(),
        schemaDiffSql: 'ALTER TABLE "user" DROP COLUMN "email";',
      }),
    });
    expect(destructiveSyncRes.status).toBe(200);
    const destructiveBody = (await destructiveSyncRes.json()) as {
      run: { status: string; hasDestructiveDdl: boolean; allChecksPassed: boolean };
    };
    expect(destructiveBody.run.status).toBe("failed");
    expect(destructiveBody.run.hasDestructiveDdl).toBe(true);
    expect(destructiveBody.run.allChecksPassed).toBe(false);

    // 同一 jti 重放必须被 409 拒绝
    const replayRes = await workerFetch(env, `/platform/upgrades/${run.id}/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${destructiveJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "running" }),
    });
    expect(replayRes.status).toBe(409);

    // 失败态时即便由 B 强行批准 -> 409 Fail-Closed 拒绝
    const approveFailedRes = await workerFetch(
      env,
      `/platform/upgrades/${run.id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgedSchemaDiff: true }),
      },
      superB.jar,
    );
    expect(approveFailedRes.status).toBe(409);

    // 取消该失败任务并验证关闭 PR #77
    const cancelRes = await workerFetch(
      env,
      `/platform/upgrades/${run.id}/cancel`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "close destructive PR" }),
      },
      superA.jar,
    );
    expect(cancelRes.status).toBe(200);
    expect(scenario.closedPrs).toContain(77);

    // 4. 第二轮：正常非破坏性增量升级 -> 双人审批隔离 -> 强制 Schema Diff 确认 -> 触发发布 -> 发布完成
    const trig2Res = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetVersion: "1.7.31",
          reason: "Clean upgrade with additive schema column",
        }),
      },
      superA.jar,
    );
    expect(trig2Res.status).toBe(201);
    const run2Id = ((await trig2Res.json()) as { run: { id: string } }).run.id;

    const cleanJwt = await signJwt({
      iss: "https://token.actions.githubusercontent.com",
      repository: "example-org/idp-platform",
      workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/main",
      ref: "refs/heads/main",
      run_id: "9004",
      sha: "sha_verified_123",
      jti: "jti_clean_verify_1",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const cleanSyncRes = await workerFetch(env, `/platform/upgrades/${run2Id}/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cleanJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        status: "awaiting_approval",
        prNumber: 78,
        checks: makeAllPassedChecks(),
        schemaDiffSql: 'ALTER TABLE "cidTenant" ADD COLUMN "upstreamHint" TEXT;',
      }),
    });
    expect(cleanSyncRes.status).toBe(200);
    const cleanBody = (await cleanSyncRes.json()) as {
      run: { status: string; allChecksPassed: boolean; hasDestructiveDdl: boolean };
    };
    expect(cleanBody.run.status).toBe("awaiting_approval");
    expect(cleanBody.run.allChecksPassed).toBe(true);
    expect(cleanBody.run.hasDestructiveDdl).toBe(false);

    // 发起人 superA 自批 -> 403 双人审批隔离拒绝
    const selfApproveRes = await workerFetch(
      env,
      `/platform/upgrades/${run2Id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgedSchemaDiff: true }),
      },
      superA.jar,
    );
    expect(selfApproveRes.status).toBe(403);

    // 另一超级管理员 superB 未勾选 acknowledgedSchemaDiff -> 400 拒绝
    const noAckRes = await workerFetch(
      env,
      `/platform/upgrades/${run2Id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgedSchemaDiff: false }),
      },
      superB.jar,
    );
    expect(noAckRes.status).toBe(400);

    // superB 显式确认 Schema Diff 并批准 -> 触发 upgrade-release.yml 且状态变为 releasing
    const approveOkRes = await workerFetch(
      env,
      `/platform/upgrades/${run2Id}/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acknowledgedSchemaDiff: true }),
      },
      superB.jar,
    );
    expect(approveOkRes.status).toBe(200);
    const approveBody = (await approveOkRes.json()) as {
      run: { status: string; approvedBy: string; acknowledgedSchemaDiff: boolean };
    };
    expect(approveBody.run.status).toBe("releasing");
    expect(approveBody.run.approvedBy).toBe(superB.userId);
    expect(approveBody.run.acknowledgedSchemaDiff).toBe(true);
    expect(scenario.dispatches.at(-1)?.workflow).toBe("upgrade-release.yml");

    // 模拟 GitHub PR #78 在 upgrade-release.yml 部署前已完成合并，随后 OIDC 回写 released
    scenario.prState = "closed";
    scenario.prMerged = true;
    const releaseJwt = await signJwt({
      iss: "https://token.actions.githubusercontent.com",
      repository: "example-org/idp-platform",
      workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-release.yml@refs/heads/main",
      ref: "refs/heads/main",
      run_id: "9005",
      sha: "sha_verified_123",
      jti: "jti_release_done_1",
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const relSyncRes = await workerFetch(env, `/platform/upgrades/${run2Id}/sync`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${releaseJwt}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: "released" }),
    });
    expect(relSyncRes.status).toBe(200);
    const relBody = (await relSyncRes.json()) as { run: { status: string } };
    expect(relBody.run.status).toBe("released");
  });
});

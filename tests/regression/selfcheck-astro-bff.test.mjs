// band-auth-selfcheck.mjs: --astro-bff 同源/白标/signupEnabled/CORS 推导/邮件只读检查回归
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import http from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const repoRoot = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
const selfcheckEntry = join(repoRoot, "sdks/server/bin/band-auth-selfcheck.mjs");

function createMockAuthServer() {
  const preflights = [];
  let scenario = "pass";
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const urlPath = url.pathname;
    if (req.method === "OPTIONS") {
      preflights.push({ path: urlPath, origin: req.headers.origin, acrm: req.headers["access-control-request-method"] });
      res.writeHead(204, {
        "Access-Control-Allow-Origin": req.headers.origin || "",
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
        JSON.stringify(
          scenario === "pass"
            ? {
                mode: "tenant",
                signupEnabled: true,
                branding: { brandName: "Acme", hidePlatformBrand: true, loading: { preset: "bar" } },
              }
            : {
                mode: "tenant",
                branding: { brandName: "Acme", hidePlatformBrand: false, loading: { preset: "bar" } },
              },
        ),
      );
      return;
    }
    if (urlPath === "/api/platform/login-methods") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify(
          scenario === "pass"
            ? { effectiveMethods: ["email_otp"], otpExpiresInSec: 300, capabilities: { emailOtp: true } }
            : {
                effectiveMethods: ["email_password"],
                otpExpiresInSec: 300,
                capabilities: { emailOtp: true, magicLink: true },
              },
        ),
      );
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
    if (urlPath === "/api/auth/session") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify({ authenticated: false, session: null, user: null }));
      return;
    }
    if (urlPath === "/api/auth/start") {
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Set-Cookie": "ba_pending=1; Path=/; HttpOnly; SameSite=Lax",
      });
      res.end(
        JSON.stringify({
          ok: true,
          state: "state_1",
          authorizeUrl: `${serverOrigin}/oauth2/authorize?client_id=cs_live_demo&state=state_1`,
        }),
      );
      return;
    }
    if (urlPath === "/api/auth/logout") {
      res.writeHead(405, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "method_not_allowed" }));
      return;
    }
    res.writeHead(404).end();
  });
  let serverOrigin = "";
  return {
    server,
    preflights,
    setScenario(next) {
      scenario = next;
    },
    get origin() {
      return serverOrigin;
    },
    setOrigin(value) {
      serverOrigin = value;
    },
  };
}

test("band-auth-selfcheck --astro-bff: 同源/回调/白标/signupEnabled/邮件与 CORS 推导", async () => {
  const mock = createMockAuthServer();
  await new Promise((resolve) => mock.server.listen(0, "127.0.0.1", resolve));
  const address = mock.server.address();
  const issuerOrigin = `http://127.0.0.1:${address.port}`;
  mock.setOrigin(issuerOrigin);
  const appOrigin = `http://localhost:${address.port}`;

  try {
    const pass = await execFileAsync(
      process.execPath,
      [
        selfcheckEntry,
        "--issuer",
        issuerOrigin,
        "--origin",
        appOrigin,
        "--redirect-uri",
        `${appOrigin}/api/auth/callback`,
        "--astro-bff",
        `${appOrigin}/api/auth`,
        "--json",
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    const passReport = JSON.parse(pass.stdout);
    const byName = (name) => passReport.results.find((r) => r.name === name);
    assert.equal(passReport.failed, 0, JSON.stringify(passReport.results.filter((r) => !r.ok)));
    for (const name of [
      "Astro BFF 与业务站点同源对齐校验",
      "Astro BFF 回调地址与 OIDC redirect_uri 对齐校验",
      "Astro 站点白标去平台品牌校验",
      "Astro 站点 signupEnabled 策略字段校验",
      "Astro 邮件通道能力校验（只读）",
    ]) {
      assert.equal(byName(name)?.ok, true, name);
    }
    const corsPreflight = passReport.results.find((r) => r.name.startsWith("CORS OPTIONS 预检放行校验"));
    assert.equal(corsPreflight?.ok, true);
    assert.ok(
      mock.preflights.some((p) => p.path === "/platform/branding" && p.origin === appOrigin),
      "expected CORS preflight derived from --astro-bff origin",
    );
    assert.ok(
      mock.preflights.some((p) => p.path === "/sign-in/email" && p.origin === appOrigin && p.acrm === "POST"),
      "expected POST preflight derived from --astro-bff origin",
    );

    mock.preflights.length = 0;
    const bffOnly = await execFileAsync(
      process.execPath,
      [
        selfcheckEntry,
        "--issuer",
        issuerOrigin,
        "--redirect-uri",
        `${appOrigin}/api/auth/callback`,
        "--astro-bff",
        `${appOrigin}/api/auth`,
        "--json",
      ],
      { cwd: repoRoot, encoding: "utf8" },
    );
    const bffOnlyReport = JSON.parse(bffOnly.stdout);
    assert.equal(bffOnlyReport.failed, 0, JSON.stringify(bffOnlyReport.results.filter((r) => !r.ok)));
    assert.ok(
      mock.preflights.some((p) => p.path === "/platform/branding" && p.origin === appOrigin),
      "expected CORS preflight derived from --astro-bff origin without --origin",
    );
    assert.ok(
      mock.preflights.some((p) => p.path === "/sign-in/email" && p.origin === appOrigin && p.acrm === "POST"),
      "expected POST preflight derived from --astro-bff origin without --origin",
    );

    mock.setScenario("fail");
    let failReport = null;
    try {
      await execFileAsync(
        process.execPath,
        [
          selfcheckEntry,
          "--issuer",
          issuerOrigin,
          "--origin",
          appOrigin,
          "--redirect-uri",
          `${appOrigin}/wrong/callback`,
          "--astro-bff",
          `${issuerOrigin}/api/auth`,
          "--json",
        ],
        { cwd: repoRoot, encoding: "utf8" },
      );
    } catch (err) {
      failReport = JSON.parse(err.stdout);
    }
    assert.ok(failReport, "expected selfcheck to exit non-zero in failure scenario");
    const failedNames = failReport.results.filter((r) => !r.ok).map((r) => r.name);
    assert.ok(failedNames.includes("Astro BFF 与业务站点同源对齐校验"));
    assert.ok(failedNames.includes("Astro BFF 回调地址与 OIDC redirect_uri 对齐校验"));
    assert.ok(failedNames.includes("Astro 站点白标去平台品牌校验"));
    assert.ok(failedNames.includes("Astro 站点 signupEnabled 策略字段校验"));
    for (const name of failedNames) {
      const item = failReport.results.find((r) => r.name === name);
      assert.match(item?.remediation || "", /请/, `${name} remediation should be actionable Chinese`);
    }
    const mailWarning = failReport.warnings.find((w) => w.name === "Astro 邮件通道能力校验（只读）");
    assert.ok(mailWarning, "expected read-only mail capability warning when mail methods are not enabled");
    assert.match(mailWarning.detail, /只读探测不会触发发信/);
    assert.match(mailWarning.detail, /收件闭环/);
  } finally {
    mock.server.closeAllConnections?.();
    mock.server.close();
  }
});

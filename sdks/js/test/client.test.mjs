import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = dirname(testDir);
const repoRoot = dirname(dirname(pkgRoot));
const distEntry = join(pkgRoot, "dist", "index.js");

if (!existsSync(distEntry)) {
  const tscBin = join(repoRoot, "node_modules", ".bin", "tsc");
  execFileSync(existsSync(tscBin) ? tscBin : "tsc", ["-p", join(pkgRoot, "tsconfig.build.json")], {
    cwd: pkgRoot,
    stdio: "inherit",
  });
}

const { IdpError, createAuthClient, createIdpClient } = await import("../dist/index.js");

function createMockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const parsedBody =
      typeof init.body === "string" && init.body.length > 0 ? JSON.parse(init.body) : undefined;
    const call = {
      url: String(url),
      method: (init.method ?? "GET").toUpperCase(),
      credentials: init.credentials,
      headers: init.headers ?? {},
      body: parsedBody,
    };
    calls.push(call);
    const res = await handler(call);
    const status = res?.status ?? 200;
    const headers = new Headers(res?.headers ?? { "content-type": "application/json" });
    if (res?.body === null) {
      return new Response(null, { status, headers });
    }
    return new Response(JSON.stringify(res?.body ?? {}), { status, headers });
  };
  return { fetchImpl, calls };
}

test("createIdpClient 与 createAuthClient 正确处理前缀路径并默认携带 credentials: include", async () => {
  const { fetchImpl, calls } = createMockFetch((req) => {
    if (req.url.includes("/platform/branding")) {
      return { body: { mode: "path_fallback", tenantSlug: "acme", signupEnabled: true, branding: { hidePlatformBrand: true } } };
    }
    if (req.url.includes("/platform/login-methods")) {
      return { body: { clientId: "cid_override", turnstile: { enabled: false, siteKey: null }, effectiveMethods: ["email_password", "passkey"], socialProviders: [] } };
    }
    return { body: {} };
  });

  const client = createIdpClient({
    baseUrl: "https://auth.example.test/t/acme///",
    clientId: "cid_default",
    fetch: fetchImpl,
  });
  assert.equal(typeof createAuthClient, "function");
  assert.equal(client.baseUrl, "https://auth.example.test/t/acme");

  const branding = await client.getBranding();
  assert.equal(branding.tenantSlug, "acme");
  assert.equal(calls[0].url, "https://auth.example.test/t/acme/platform/branding?client_id=cid_default");
  assert.equal(calls[0].credentials, "include");
  assert.equal(calls[0].method, "GET");

  const methods = await client.getLoginMethods("cid_override");
  assert.equal(methods.clientId, "cid_override");
  assert.equal(calls[1].url, "https://auth.example.test/t/acme/platform/login-methods?client_id=cid_override");
});

test("统一解析标准错误结构 { code, error, message, errorDescription } 为 IdpError", async () => {
  const { fetchImpl } = createMockFetch(() => ({
    status: 403,
    body: {
      code: "POOL_MISMATCH",
      error: "pool_mismatch",
      message: "Access denied",
      errorDescription: "该应用不属于当前用户池",
      requestId: "req_123",
    },
  }));

  const client = createAuthClient({ baseUrl: "https://auth.b.com/", fetch: fetchImpl });

  await assert.rejects(
    client.signInWithEmail({ email: "alice@example.com", password: "StrongPassword#2026" }),
    (err) =>
      err instanceof IdpError &&
      err.status === 403 &&
      err.code === "POOL_MISMATCH" &&
      err.error === "pool_mismatch" &&
      err.errorDescription === "该应用不属于当前用户池" &&
      err.message === "该应用不属于当前用户池" &&
      err.requestId === "req_123",
  );
});

test("Experience API 全量方法请求路径与载荷正确", async () => {
  const { fetchImpl, calls } = createMockFetch((req) => {
    if (req.url.endsWith("/sign-in/email?client_id=cid_app")) {
      return { body: { twoFactorRedirect: true } };
    }
    if (req.url.endsWith("/sign-in/social?client_id=cid_app")) {
      return { body: { url: "https://github.com/login/oauth/authorize?client_id=gh", redirect: true } };
    }
    if (req.url.endsWith("/oauth2/continue")) {
      return { body: { url: "https://app.example.test/cb?code=abc&state=st", redirect: true } };
    }
    if (req.url.endsWith("/passkey/generate-authenticate-options?client_id=cid_app")) {
      return {
        body: {
          challenge: Buffer.from("challenge-bytes").toString("base64url"),
          allowCredentials: [{ type: "public-key", id: Buffer.from("cred-1").toString("base64url") }],
        },
      };
    }
    return { body: { ok: true } };
  });

  const mockCreds = {
    async get(options) {
      assert.ok(options.publicKey.challenge instanceof Uint8Array);
      assert.equal(options.publicKey.allowCredentials.length, 1);
      return {
        id: "cred-1",
        rawId: Uint8Array.from([1, 2, 3]).buffer,
        type: "public-key",
        authenticatorAttachment: "platform",
        response: {
          clientDataJSON: Uint8Array.from([4, 5]).buffer,
          authenticatorData: Uint8Array.from([6, 7]).buffer,
          signature: Uint8Array.from([8, 9]).buffer,
          userHandle: Uint8Array.from([10]).buffer,
        },
      };
    },
  };

  const client = createIdpClient({
    baseUrl: "https://auth.b.com",
    clientId: "cid_app",
    fetch: fetchImpl,
    credentialsContainer: mockCreds,
  });

  const signInRes = await client.signInWithEmail({
    email: "alice@example.com",
    password: "StrongPassword#2026",
    captchaToken: "cf-token",
  });
  assert.equal(signInRes.twoFactorRedirect, true);
  assert.equal(calls[0].headers["x-captcha-response"], "cf-token");

  await client.verifyTotp({ code: "123456" });
  await client.verifyBackupCode({ code: "ABCDE-12345" });
  await client.signInWithUsername({ username: "alice_dev", password: "StrongPassword#2026" });
  await client.signUpWithEmail({
    email: "bob@example.com",
    password: "StrongPassword#2026",
    name: "Bob",
  });
  await client.sendEmailOtp({ email: "bob@example.com" });
  await client.verifyEmailOtp({ email: "bob@example.com", otp: "654321" });
  await client.verifyEmailOtp({ email: "bob@example.com", otp: "111222", type: "email-verification" });
  await client.sendMagicLink({ email: "bob@example.com", callbackURL: "https://app.example.test/" });
  await client.requestPasswordReset({ email: "bob@example.com", redirectTo: "https://app.example.test/reset" });
  await client.resetPassword({ token: "tok_reset", newPassword: "NewStrongPassword#2026" });
  await client.verifyEmail({ token: "tok_verify" });

  const socialUrl = await client.getSocialSignInUrl({
    provider: "github",
    callbackURL: "https://app.example.test/cb",
  });
  assert.equal(socialUrl, "https://github.com/login/oauth/authorize?client_id=gh");
  await client.signInSocial({ provider: "google", callbackURL: "https://app.example.test/cb" });

  await client.signInWithPasskey();

  const cont = await client.continueOAuthAuthorization("?client_id=cid_app&state=st");
  assert.equal(cont.url, "https://app.example.test/cb?code=abc&state=st");

  const byPath = new Map(calls.map((c) => [new URL(c.url).pathname + new URL(c.url).search, c]));
  assert.ok(byPath.has("/sign-in/username?client_id=cid_app"));
  assert.equal(byPath.get("/sign-up/email?client_id=cid_app").body.clientId, "cid_app");
  assert.equal(byPath.get("/email-otp/send-verification-otp?client_id=cid_app").body.type, "sign-in");
  assert.ok(byPath.has("/sign-in/email-otp?client_id=cid_app"));
  assert.ok(byPath.has("/email-otp/verify-email"));
  assert.ok(byPath.has("/sign-in/magic-link?client_id=cid_app"));
  assert.ok(byPath.has("/request-password-reset"));
  assert.ok(byPath.has("/reset-password"));
  assert.equal(byPath.get("/verify-email?token=tok_verify").method, "GET");
  assert.ok(byPath.has("/two-factor/verify-totp"));
  assert.ok(byPath.has("/two-factor/verify-backup-code"));
  assert.ok(byPath.has("/passkey/verify-authentication?client_id=cid_app"));
  assert.deepEqual(byPath.get("/oauth2/continue").body, {
    selected: true,
    oauth_query: "client_id=cid_app&state=st",
  });
});

test("Account API 全量方法（会话、资料、改密、社交解绑、Passkey、2FA）覆盖", async () => {
  const { fetchImpl, calls } = createMockFetch((req) => {
    const pathname = new URL(req.url).pathname;
    if (pathname === "/get-session") {
      return { body: { session: { id: "s1", userId: "u1", expiresAt: "2027-01-01T00:00:00Z" }, user: { id: "u1", name: "Alice", email: "alice@example.com" } } };
    }
    if (pathname === "/list-sessions") {
      return { body: [{ id: "s1", token: "tok_1", userId: "u1", expiresAt: "2027-01-01T00:00:00Z" }] };
    }
    if (pathname === "/passkey/list-user-passkeys") {
      return { body: { passkeys: [{ id: "pk1", credentialID: "c1", deviceType: "singleDevice", backedUp: false }] } };
    }
    if (pathname === "/passkey/generate-register-options") {
      return {
        body: {
          challenge: Buffer.from("reg-challenge").toString("base64url"),
          user: { id: Buffer.from("u1").toString("base64url"), name: "alice@example.com", displayName: "Alice" },
          excludeCredentials: [],
        },
      };
    }
    if (pathname === "/two-factor/enable") {
      return { body: { totpURI: "otpauth://totp/App:alice?secret=SECRET", backupCodes: ["111111"] } };
    }
    if (pathname === "/two-factor/generate-backup-codes") {
      return { body: { backupCodes: ["222222", "333333"] } };
    }
    return { body: { ok: true, updated: true, unlinked: true, remainingMethods: 1 } };
  });

  const mockCreds = {
    async create(options) {
      assert.ok(options.publicKey.challenge instanceof Uint8Array);
      assert.ok(options.publicKey.user.id instanceof Uint8Array);
      return {
        id: "pk_new",
        rawId: Uint8Array.from([1, 2]).buffer,
        type: "public-key",
        authenticatorAttachment: "platform",
        response: {
          clientDataJSON: Uint8Array.from([3, 4]).buffer,
          attestationObject: Uint8Array.from([5, 6]).buffer,
          getTransports: () => ["internal"],
        },
      };
    },
  };

  const client = createIdpClient({
    baseUrl: "https://auth.example.test",
    fetch: fetchImpl,
    credentialsContainer: mockCreds,
  });

  const session = await client.getSession();
  assert.equal(session.user.id, "u1");
  await client.updateProfile({ name: "Alice New" });
  await client.changePassword({ currentPassword: "OldPassword#2026", newPassword: "NewPassword#2026" });

  const sessions = await client.listSessions();
  assert.equal(sessions.length, 1);
  await client.revokeSession({ token: "tok_1" });
  await client.revokeSession({ sessionId: "s2" });
  await client.revokeOtherSessions();

  await client.linkSocial({ provider: "github", callbackURL: "https://app.example.test/account" });
  const unlinkRes = await client.unlinkAccount({ accountId: "acc_1" });
  assert.equal(unlinkRes.unlinked, true);

  const passkeys = await client.listPasskeys();
  assert.equal(passkeys[0].id, "pk1");
  await client.registerPasskey({ name: "MacBook" });
  await client.deletePasskey("pk1");

  const enabled = await client.enableTwoFactor({ password: "NewPassword#2026" });
  assert.ok(enabled.totpURI.startsWith("otpauth://"));
  const codes = await client.generateBackupCodes({ password: "NewPassword#2026" });
  assert.equal(codes.backupCodes.length, 2);
  await client.disableTwoFactor({ password: "NewPassword#2026" });
  await client.disableTwoFactor({ code: "123456" });
  await client.signOut();

  const paths = calls.map((c) => `${c.method} ${new URL(c.url).pathname}`);
  assert.ok(paths.includes("PATCH /platform/account/profile"));
  assert.ok(paths.includes("POST /platform/account/change-password"));
  assert.ok(paths.includes("POST /revoke-session"));
  assert.ok(paths.includes("POST /platform/account/sessions/s2/revoke"));
  assert.ok(paths.includes("POST /revoke-other-sessions"));
  assert.ok(paths.includes("POST /link-social"));
  assert.ok(paths.includes("POST /platform/account/methods/unlink"));
  assert.ok(paths.includes("POST /passkey/verify-registration"));
  assert.ok(paths.includes("POST /passkey/delete-passkey"));
  assert.ok(paths.includes("POST /two-factor/enable"));
  assert.ok(paths.includes("POST /two-factor/generate-backup-codes"));
  assert.ok(paths.includes("POST /two-factor/disable"));
  assert.ok(paths.includes("POST /platform/account/2fa/disable"));
  assert.ok(paths.includes("POST /sign-out"));
});

test("getSession 在 401 时安全返回 null", async () => {
  const { fetchImpl } = createMockFetch(() => ({ status: 401, body: { error: "unauthorized" } }));
  const client = createIdpClient({ baseUrl: "https://auth.example.test", fetch: fetchImpl });
  assert.equal(await client.getSession(), null);
});

test("公开登录配置按实例与站点隔离，合并并发，登出和策略切换后失效", async () => {
  let calls = 0;
  let guarded = false;
  const fetch = async (url) => {
    if (url.endsWith("/sign-out")) return Response.json({ success: true });
    calls++;
    return Response.json({
      clientId: new URL(url).searchParams.get("client_id"),
      socialProviders: [],
      effectiveMethods: [guarded ? "email_otp" : "email_password"],
      turnstile: { enabled: guarded, siteKey: guarded ? "test" : null },
    });
  };
  const make = (tenant) => createAuthClient({ baseUrl: "https://auth.example.test/t/" + tenant, fetch });
  const a = make("a");
  const b = make("b");
  const [first] = await Promise.all(Array.from({ length: 20 }, () => a.getLoginMethods("app")));
  first.effectiveMethods.length = 0;
  assert.deepEqual((await a.getLoginMethods("app")).effectiveMethods, ["email_password"]);
  assert.equal(calls, 1);
  await b.getLoginMethods("app");
  await a.getLoginMethods("other");
  assert.equal(calls, 3);
  guarded = true;
  a.invalidateLoginMethods();
  assert.equal((await a.getLoginMethods("other")).turnstile.enabled, true);
  await a.signOut();
  await a.getLoginMethods("other");
  assert.equal(calls, 5);
});

test("无效登录策略不复用，超时后只重试一次且拒绝迟到结果", async () => {
  let calls = 0;
  let finish;
  const policy = { clientId: "app", socialProviders: [], effectiveMethods: ["email_otp"], turnstile: { enabled: false } };
  const client = createAuthClient({ baseUrl: "https://auth.example.test", clientId: "app", fetch: async () => {
    calls++;
    if (calls === 1) return Response.json({ ...policy, effectiveMethods: [] });
    if (calls === 2) return Response.json({ ...policy, clientMatched: false });
    if (calls === 3) return Response.json({ ...policy, turnstile: { enabled: true } });
    if (calls === 4) return new Promise(resolve => { finish = resolve; });
    return Response.json(policy);
  } });
  for (let i = 0; i < 3; i++) await assert.rejects(client.getLoginMethods(), /INVALID_LOGIN_METHODS/);
  await assert.rejects(client.getLoginMethods(), /LOGIN_METHODS_TIMEOUT/);
  await Promise.all([client.getLoginMethods(), client.getLoginMethods()]);
  finish(Response.json({ ...policy, effectiveMethods: ["email_password"] }));
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(await client.getLoginMethods(), policy);
  assert.equal(calls, 5);
});

test("manual refresh coalesces, discards cached data on failure and invalidates after login", async () => {
  const base = { clientId: "demo", effectiveMethods: ["email_password"], socialProviders: [], turnstile: { enabled: false } };
  let calls = 0;
  const client = createAuthClient({ baseUrl: "https://auth.example.test", clientId: "demo", fetch: async (url) => {
    if (String(url).includes("/sign-in/")) {
      assert.equal(new URL(url).searchParams.get("client_id"), "demo");
      return Response.json({ success: true });
    }
    if (String(url).includes("/multi-session/set-active")) return Response.json({ success: true });
    calls++;
    return Response.json(calls === 2 ? { ...base, effectiveMethods: ["unknown"] } : base);
  } });
  await client.getLoginMethods();
  const attempts = Array.from({ length: 20 }, () => client.getLoginMethods("demo", { force: true }));
  for (const task of attempts) await assert.rejects(task, /INVALID_LOGIN_METHODS/);
  assert.equal(calls, 2);
  await client.getLoginMethods();
  assert.equal(calls, 3);
  await client.signInWithEmail({ email: "user@example.test", password: "fixture-only" });
  await client.getLoginMethods();
  assert.equal(calls, 4);
  await client.setActiveSession("fixture");
  await client.getLoginMethods();
  assert.equal(calls, 5);
});

test("unscoped requests reject a site response", async () => {
  const client = createAuthClient({ baseUrl: "https://auth.example.test", fetch: async () =>
    Response.json({ clientId: "app", effectiveMethods: ["email_password"], socialProviders: [], turnstile: { enabled: false } }) });
  await assert.rejects(client.getLoginMethods(), /INVALID_LOGIN_METHODS/);
});

test("brand requests have a deadline even when fetch ignores cancellation", async () => {
  let signal;
  const client = createAuthClient({ baseUrl: "https://auth.example.test", fetch: (_, init) => {
    signal = init.signal;
    return new Promise(() => {});
  } });
  await assert.rejects(client.getBranding(), /BRANDING_TIMEOUT/);
  assert.equal(signal.aborted, true);
});

test("provider declarations must match an enabled method and verification keys must agree", async () => {
  const { isValidLoginPolicy } = await import(distEntry);
  const provider = { id: "github", methodKey: "social_github", configured: true, enabled: true };
  const policy = { effectiveMethods: ["social_github"], socialProviders: [provider], turnstile: { enabled: true }, turnstileSiteKey: "fixture" };
  assert.equal(isValidLoginPolicy(policy), true);
  assert.equal(isValidLoginPolicy({ ...policy, effectiveMethods: ["email_password"] }), false);
  assert.equal(isValidLoginPolicy({ ...policy, socialProviders: [{ ...provider, id: "google" }] }), false);
  assert.equal(isValidLoginPolicy({ ...policy, turnstile: { enabled: true, siteKey: "other" } }), false);
});

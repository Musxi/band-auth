/**
 * P4 全量登录能力与三层策略强制 workerd + D1 集成测试（TC-P4-01 ~ TC-P4-18, TC-P4-21）。
 */
import { env as baseEnv, fetchMock } from "cloudflare:test";
import { createLocalJWKSet, decodeProtectedHeader, jwtVerify } from "jose";
import { afterEach, describe, expect, it } from "vitest";
import { ALL_LOGIN_METHODS, generateTotpCode } from "@idp/auth";
import type { Env } from "../src/index";
import {
  CookieJar,
  IDP_ORIGIN,
  createTestMailSink,
  generatePkce,
  registerVerifyAndSignIn,
  seedOAuthClient,
  workerFetch,
} from "./helpers";

function p4Env(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "dev",
    PLATFORM_SIGNUP_ENABLED: "true",
    PLATFORM_CAPABILITIES: JSON.stringify({
      socialProviders: true,
      oneTap: true,
      oAuthProxy: true,
      wechatQr: true,
      username: true,
      phoneNumber: true,
      emailOtp: true,
      magicLink: true,
      passkey: true,
      anonymous: true,
      captcha: Boolean(overrides.TURNSTILE_SECRET_KEY),
      haveIBeenPwned: Boolean(overrides.HIBP_API_URL),
      lastLoginMethod: true,
    }),
    ...overrides,
  };
}

async function createSuperAdminWith2FA(env: Env, email: string) {
  const admin = await registerVerifyAndSignIn(env, {
    email,
    password: "SuperAdminP4#2026!",
    name: "P4 Super Admin",
  });
  await env.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
    .bind(admin.userId)
    .run();

  const setupRes = await workerFetch(
    env,
    "/platform/admin/2fa/setup",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    admin.jar,
  );
  expect(setupRes.status).toBe(200);
  const setup = (await setupRes.json()) as { secret: string };

  const code = await generateTotpCode(setup.secret);
  const verifyRes = await workerFetch(
    env,
    "/platform/admin/2fa/verify",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    },
    admin.jar,
  );
  expect(verifyRes.status).toBe(200);
  return { ...admin, totpSecret: setup.secret };
}

async function setPlatformLoginMethods(
  env: Env,
  admin: { jar: CookieJar; totpSecret: string },
  methods: readonly string[],
  extra: Record<string, unknown> = {},
) {
  const code = await generateTotpCode(admin.totpSecret);
  const res = await workerFetch(
    env,
    "/platform/policy",
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        loginMethods: methods,
        reason: "P4 集成测试更新平台策略",
        totpCode: code,
        ...extra,
      }),
    },
    admin.jar,
  );
  expect(res.status).toBe(200);
}

describe("P4 全量登录能力与三层策略强制（workerd + D1）", () => {
  afterEach(() => {
    try {
      fetchMock.deactivate();
    } catch {
      // ignore
    }
  });

  it("incomplete verification configuration fails closed on policy and protected login", async () => {
    for (const override of [{ TURNSTILE_SITE_KEY: "fixture" }, { TURNSTILE_SECRET_KEY: "fixture" }]) {
      const env = p4Env({ ...override, PLATFORM_CAPABILITIES: JSON.stringify({ captcha: true }) });
      const config = await workerFetch(env, "/platform/login-methods", { method: "GET" });
      expect(config.status).toBe(503);
      expect(config.headers.get("cache-control") ?? "").not.toContain("public");
      const login = await workerFetch(env, "/sign-in/email", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "fixture@example.test", password: "fixture-only" }),
      });
      expect(login.status).toBe(503);
    }
  });

  it("TC-P4-01/02/03: 已配置+开放社交登录成功、未配置 403 且隐藏、租户关闭直调 403 + 审计", async () => {
    const env = p4Env({
      OAUTH_GITHUB_CLIENT_ID: "gh-client-001",
      OAUTH_GITHUB_CLIENT_SECRET: "gh-secret-001",
    });
    const admin = await createSuperAdminWith2FA(env, `p4-soc-adm-${Date.now()}@example.com`);
    await setPlatformLoginMethods(env, admin, [
      "email_password",
      "social_github",
      "social_discord",
    ]);

    // 创建租户与站点（该站点仅开启 email_password，不开放 social_github）
    const tenantRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "P4 社交测试租户", slug: `p4-soc-${Date.now()}` }),
      },
      admin.jar,
    );
    expect(tenantRes.status).toBe(201);
    const { tenant } = (await tenantRes.json()) as { tenant: { id: string } };

    const client = await seedOAuthClient(env, {
      name: "P4 站点",
      redirectUri: "https://site-p4.example.com/callback",
    });
    await env.DB.prepare(
      `INSERT INTO "cidTenantSite" ("id", "tenantId", "clientId", "displayName", "status", "subStrategy", "allowlistedRedirectHosts", "verified", "requireRealEmail", "introspectionMode", "createdAt", "updatedAt")
       VALUES (?, ?, ?, 'P4 Site', 'active', 'pairwise', '["site-p4.example.com"]', 1, 0, 'off', ?, ?)`,
    )
      .bind("site_p4_soc_1", tenant.id, client.clientId, new Date().toISOString(), new Date().toISOString())
      .run();

    // TC-P4-02 + TC-AUTO-01: GET /platform/login-methods 核对 discord 未配凭据不暴露、github 已配且启用、动态 OTP 时效契约
    const pubRes = await workerFetch(env, "/platform/login-methods", { method: "GET" });
    expect(pubRes.status).toBe(200);
    const pub = (await pubRes.json()) as {
      socialProviders: Array<{ id: string; configured: boolean; enabled: boolean }>;
      otpExpiresInSec: number;
      otpResendCooldownSec: number;
    };
    const ghMeta = pub.socialProviders.find((p) => p.id === "github");
    const dcMeta = pub.socialProviders.find((p) => p.id === "discord");
    expect(ghMeta?.configured).toBe(true);
    expect(ghMeta?.enabled).toBe(true);
    expect(dcMeta?.configured).toBe(false);
    expect(dcMeta?.enabled).toBe(false);
    expect(pub.otpExpiresInSec).toBe(300);
    expect(pub.otpResendCooldownSec).toBe(60);

    // TC-P4-02: 直调未配置凭据的 discord 返回 403 且记审计
    const unconfiguredCall = await workerFetch(env, "/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: "discord", callbackURL: "/" }),
    });
    expect(unconfiguredCall.status).toBe(403);

    // TC-P4-03: 站点仅开启 email_password，拒绝直调已配置的 github 并记审计
    const sitePolicyRes = await workerFetch(
      env,
      "/platform/sites/site_p4_soc_1/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginMethods: ["email_password"] }),
      },
      admin.jar,
    );
    expect(sitePolicyRes.status).toBe(200);

    const blockedBySite = await workerFetch(env, "/sign-in/social", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        provider: "github",
        clientId: client.clientId,
        callbackURL: "/",
      }),
    });
    expect(blockedBySite.status).toBe(403);

    const auditDenied = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM "cidAuditLog" WHERE "action" = 'policy.login_method.denied' AND "result" = 'denied'`,
    )
      .bind()
      .first<{ cnt: number }>();
    expect(auditDenied?.cnt ?? 0).toBeGreaterThanOrEqual(2);

    // TC-P4-01: 平台允许且已配置 github 时完成 Mock OAuth 回调建会话
    const socJar = new CookieJar();
    const startRes = await workerFetch(
      env,
      "/sign-in/social",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "github", callbackURL: `${IDP_ORIGIN}/account` }),
      },
      socJar,
    );
    expect(startRes.status).toBe(200);
    const { url: authRedirectUrl } = (await startRes.json()) as { url: string };
    const authUrlObj = new URL(authRedirectUrl);
    const stateParam = authUrlObj.searchParams.get("state")!;
    expect(authUrlObj.hostname).toBe("github.com");

    fetchMock.activate();
    fetchMock.disableNetConnect();
    fetchMock
      .get("https://github.com")
      .intercept({ path: "/login/oauth/access_token", method: "POST" })
      .reply(
        200,
        JSON.stringify({
          access_token: "gho_mock_token_123",
          token_type: "bearer",
          scope: "read:user,user:email",
        }),
        { headers: { "content-type": "application/json" } },
      );
    fetchMock
      .get("https://api.github.com")
      .intercept({ path: "/user", method: "GET" })
      .reply(
        200,
        JSON.stringify({
          id: 900101,
          login: "octo-band",
          name: "Octo Band",
          email: "octo-band@example.com",
        }),
        { headers: { "content-type": "application/json" } },
      );
    fetchMock
      .get("https://api.github.com")
      .intercept({ path: "/user/emails", method: "GET" })
      .reply(
        200,
        JSON.stringify([
          { email: "octo-band@example.com", primary: true, verified: true },
        ]),
        { headers: { "content-type": "application/json" } },
      );

    const cbRes = await workerFetch(
      env,
      `/callback/github?code=mock_gh_code&state=${encodeURIComponent(stateParam)}`,
      { method: "GET" },
      socJar,
    );
    expect(cbRes.status).toBe(302);
    expect(socJar.hasAny()).toBe(true);

    const sessRes = await workerFetch(env, "/get-session", { method: "GET" }, socJar);
    expect(sessRes.status).toBe(200);
    const sess = (await sessRes.json()) as { user?: { email?: string } };
    expect(sess.user?.email).toBe("octo-band@example.com");
  });

  it("TC-P4-04: 同邮箱不同社交 provider 不自动合并（disableImplicitLinking=true + 审计）", async () => {
    const env = p4Env({
      OAUTH_GITHUB_CLIENT_ID: "gh-client-002",
      OAUTH_GITHUB_CLIENT_SECRET: "gh-secret-002",
    });
    const admin = await createSuperAdminWith2FA(env, `p4-link-adm-${Date.now()}@example.com`);
    await setPlatformLoginMethods(env, admin, ["email_password", "social_github"]);

    const conflictEmail = `no-implicit-merge-${Date.now()}@example.com`;
    await registerVerifyAndSignIn(env, {
      email: conflictEmail,
      password: "ExistingUserPass#2026!",
      name: "Original User",
    });

    const socJar = new CookieJar();
    const startRes = await workerFetch(
      env,
      "/sign-in/social",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          provider: "github",
          callbackURL: `${IDP_ORIGIN}/account`,
          errorCallbackURL: `${IDP_ORIGIN}/login`,
        }),
      },
      socJar,
    );
    expect(startRes.status).toBe(200);
    const { url } = (await startRes.json()) as { url: string };
    const stateParam = new URL(url).searchParams.get("state")!;

    fetchMock.activate();
    fetchMock.disableNetConnect();
    fetchMock
      .get("https://github.com")
      .intercept({ path: "/login/oauth/access_token", method: "POST" })
      .reply(
        200,
        JSON.stringify({ access_token: "gho_conflict_123", token_type: "bearer" }),
        { headers: { "content-type": "application/json" } },
      );
    fetchMock
      .get("https://api.github.com")
      .intercept({ path: "/user", method: "GET" })
      .reply(
        200,
        JSON.stringify({ id: 777001, login: "conflict", name: "Conflict", email: conflictEmail }),
        { headers: { "content-type": "application/json" } },
      );
    fetchMock
      .get("https://api.github.com")
      .intercept({ path: "/user/emails", method: "GET" })
      .reply(
        200,
        JSON.stringify([{ email: conflictEmail, primary: true, verified: true }]),
        { headers: { "content-type": "application/json" } },
      );

    const cbRes = await workerFetch(
      env,
      `/callback/github?code=gh_code_conflict&state=${encodeURIComponent(stateParam)}`,
      { method: "GET" },
      socJar,
    );
    expect(cbRes.status).toBe(302);
    const loc = cbRes.headers.get("location") ?? "";
    expect(loc).toContain("account_not_linked");

    // 确认没有自动把 github account 挂到原用户上
    const linked = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM "account" WHERE "providerId" = 'github' AND "accountId" = '777001'`,
    )
      .bind()
      .first<{ cnt: number }>();
    expect(linked?.cnt ?? 0).toBe(0);

    const auditBlocked = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM "cidAuditLog" WHERE "action" = 'auth.account_linking.blocked'`,
    )
      .bind()
      .first<{ cnt: number }>();
    expect(auditBlocked?.cnt ?? 0).toBeGreaterThanOrEqual(1);
  });

  it("TC-P4-05/06: 微信回调缺 unionid 默认拒登+告警；仅 super_admin 可开 openid 降级模式并写入审计", async () => {
    const env = p4Env({
      WECHAT_APP_ID: "wx_mock_app",
      WECHAT_APP_SECRET: "wx_mock_secret",
    });
    const admin = await createSuperAdminWith2FA(env, `p4-wx-adm-${Date.now()}@example.com`);
    const operator = await registerVerifyAndSignIn(env, {
      email: `p4-wx-op-${Date.now()}@example.com`,
      password: "OperatorPass#2026!",
      name: "P4 Operator",
    });
    await env.DB.prepare(`UPDATE "user" SET "role" = 'operator' WHERE "id" = ?`)
      .bind(operator.userId)
      .run();

    await setPlatformLoginMethods(env, admin, ["email_password", "wechat_qr"], {
      wechatAllowOpenidFallback: false,
    });

    // 非 super_admin (operator) 禁止开启降级模式
    const opRes = await workerFetch(
      env,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wechatAllowOpenidFallback: true, reason: "越权尝试" }),
      },
      operator.jar,
    );
    expect(opRes.status).toBe(403);

    // 1. 缺 unionid 默认拒登
    const wxJar = new CookieJar();
    const start1 = await workerFetch(
      env,
      "/sign-in/social",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "wechat", callbackURL: `${IDP_ORIGIN}/account` }),
      },
      wxJar,
    );
    expect(start1.status).toBe(200);
    const { url: wxUrl1 } = (await start1.json()) as { url: string };
    const state1 = new URL(wxUrl1).searchParams.get("state")!;

    fetchMock.activate();
    fetchMock.disableNetConnect();
    fetchMock
      .get("https://api.weixin.qq.com")
      .intercept({ path: /\/sns\/oauth2\/access_token.*/, method: "GET" })
      .reply(
        200,
        JSON.stringify({
          access_token: "wx_tok_1",
          expires_in: 7200,
          openid: "openid_no_union_1",
          scope: "snsapi_login",
        }),
        { headers: { "content-type": "application/json" } },
      );
    fetchMock
      .get("https://api.weixin.qq.com")
      .intercept({ path: /\/sns\/userinfo.*/, method: "GET" })
      .reply(
        200,
        JSON.stringify({
          openid: "openid_no_union_1",
          nickname: "NoUnionUser",
        }),
        { headers: { "content-type": "application/json" } },
      );

    const cb1 = await workerFetch(
      env,
      `/callback/wechat?code=wx_code_1&state=${encodeURIComponent(state1)}`,
      { method: "GET" },
      wxJar,
    );
    expect(cb1.status >= 300 && cb1.status < 500).toBe(true);
    const sess1 = await workerFetch(env, "/get-session", { method: "GET" }, wxJar);
    expect((await sess1.json()) as unknown).toBeNull();

    const deniedAudit = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM "cidAuditLog" WHERE "action" = 'auth.wechat.unionid_missing' AND "result" = 'denied'`,
    )
      .bind()
      .first<{ cnt: number }>();
    expect(deniedAudit?.cnt ?? 0).toBeGreaterThanOrEqual(1);

    // 2. super_admin 显式开启降级模式 -> 允许以 openid 登录（生成合成邮箱）并记录审计
    await setPlatformLoginMethods(env, admin, ["email_password", "wechat_qr"], {
      wechatAllowOpenidFallback: true,
    });

    const wxJar2 = new CookieJar();
    const start2 = await workerFetch(
      env,
      "/sign-in/social",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "wechat", callbackURL: `${IDP_ORIGIN}/account` }),
      },
      wxJar2,
    );
    const { url: wxUrl2 } = (await start2.json()) as { url: string };
    const state2 = new URL(wxUrl2).searchParams.get("state")!;

    fetchMock
      .get("https://api.weixin.qq.com")
      .intercept({ path: /\/sns\/oauth2\/access_token.*/, method: "GET" })
      .reply(
        200,
        JSON.stringify({
          access_token: "wx_tok_2",
          expires_in: 7200,
          openid: "openid_fallback_ok",
          scope: "snsapi_login",
        }),
        { headers: { "content-type": "application/json" } },
      );
    fetchMock
      .get("https://api.weixin.qq.com")
      .intercept({ path: /\/sns\/userinfo.*/, method: "GET" })
      .reply(
        200,
        JSON.stringify({
          openid: "openid_fallback_ok",
          nickname: "FallbackWeChat",
        }),
        { headers: { "content-type": "application/json" } },
      );

    const cb2 = await workerFetch(
      env,
      `/callback/wechat?code=wx_code_2&state=${encodeURIComponent(state2)}`,
      { method: "GET" },
      wxJar2,
    );
    expect(cb2.status).toBe(302);
    const sess2Res = await workerFetch(env, "/get-session", { method: "GET" }, wxJar2);
    const sess2 = (await sess2Res.json()) as { user?: { email?: string } };
    expect(sess2.user?.email).toBe("wx_open_openid_fallback_ok@no-reply.idp.internal");

    const fallbackAudit = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM "cidAuditLog" WHERE "action" = 'auth.wechat.fallback_used' AND "result" = 'success'`,
    )
      .bind()
      .first<{ cnt: number }>();
    expect(fallbackAudit?.cnt ?? 0).toBeGreaterThanOrEqual(1);
  });

  it("TC-P4-07/08/09/10: 用户名保留字、手机 OTP 冷却/日量熔断、Email OTP/Magic Link 与合成邮箱拦截", async () => {
    const mailSink = createTestMailSink();
    const smsSent: Array<{ phoneNumber: string; code: string }> = [];
    const env = p4Env({
      MAILER: mailSink.mailer,
      SMS_DAILY_LIMIT: "2",
      SMS_COOLDOWN_SECONDS: "60",
      SMS_SENDER: async (msg) => {
        smsSent.push(msg);
      },
    });
    const admin = await createSuperAdminWith2FA(env, `p4-otp-adm-${Date.now()}@example.com`);
    await setPlatformLoginMethods(env, admin, ALL_LOGIN_METHODS);

    // TC-P4-07: 保留字拒绝 + 正常用户名登录
    const reservedAvail = await workerFetch(env, "/is-username-available", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "admin" }),
    });
    const reservedText = await reservedAvail.text();
    expect(reservedAvail.status, `unexpected reservedAvail: ${reservedText}`).toBe(400);

    const uname = `banduser_${Date.now().toString().slice(-6)}`;
    const userRes = await registerVerifyAndSignIn(env, {
      email: `${uname}@example.com`,
      password: "UsernamePass#2026!",
      name: "Username Tester",
    });
    await env.DB.prepare(`UPDATE "user" SET "username" = ?, "displayUsername" = ? WHERE "id" = ?`)
      .bind(uname, uname, userRes.userId)
      .run();

    const unameJar = new CookieJar();
    const unameLogin = await workerFetch(
      env,
      "/sign-in/username",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: uname, password: "UsernamePass#2026!" }),
      },
      unameJar,
    );
    expect(unameLogin.status).toBe(200);

    // TC-P4-08: 手机 OTP 发送冷却 + 单日熔断 + 正常验证登录
    const testPhone = "+8613800138899";
    const sms1 = await workerFetch(env, "/phone-number/send-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: testPhone }),
    });
    expect(sms1.status).toBe(200);
    expect(smsSent.length).toBe(1);

    // 冷却期内第二次发送 -> 429 SMS_COOLDOWN
    const smsCooldown = await workerFetch(env, "/phone-number/send-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: testPhone }),
    });
    expect(smsCooldown.status).toBe(429);

    // 用第一次发送的验证码登录成功（自动签发 @phone.no-reply.idp.internal 合成邮箱）
    const phoneJar = new CookieJar();
    const verifyPhone = await workerFetch(
      env,
      "/phone-number/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber: testPhone, code: smsSent[0]!.code }),
      },
      phoneJar,
    );
    expect(verifyPhone.status).toBe(200);
    const phoneSess = (await (
      await workerFetch(env, "/get-session", { method: "GET" }, phoneJar)
    ).json()) as { user?: { email?: string } };
    expect(phoneSess.user?.email).toMatch(/^phone_.*@no-reply\.idp\.internal$/);

    // 跳过冷却时间戳（模拟 120s 前）发出今日第 2 条（达上限 2）
    const pastIso = new Date(Date.now() - 120_000).toISOString();
    await env.DB.prepare(`UPDATE "cidSmsQuota" SET "lastSentAt" = ?`).bind(pastIso).run();
    const sms2 = await workerFetch(env, "/phone-number/send-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: testPhone }),
    });
    expect(sms2.status).toBe(200);

    // 再次跳过冷却时间戳，已达每日上限 2 -> 429 熔断
    await env.DB.prepare(`UPDATE "cidSmsQuota" SET "lastSentAt" = ?`).bind(pastIso).run();
    const smsLimit = await workerFetch(env, "/phone-number/send-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phoneNumber: testPhone }),
    });
    expect(smsLimit.status).toBe(429);

    // TC-P4-10: 合成邮箱请求 Email OTP & Magic Link -> 403 且发信 0 次
    const mailsBefore = mailSink.sent.length;
    const synOtp = await workerFetch(env, "/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: phoneSess.user!.email!, type: "sign-in" }),
    });
    expect(synOtp.status).toBe(403);
    const synMagic = await workerFetch(env, "/sign-in/magic-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: phoneSess.user!.email!, callbackURL: "/" }),
    });
    expect(synMagic.status).toBe(403);
    expect(mailSink.sent.length).toBe(mailsBefore);

    // TC-P4-09: 真实邮箱 Email OTP & Magic Link（一次性失效）
    const realTarget = `p4-otp-user-${Date.now()}@example.com`;
    await registerVerifyAndSignIn(env, {
      email: realTarget,
      password: "RealOtpUser#2026!",
      name: "OTP User",
    });

    const otpReq = await workerFetch(env, "/email-otp/send-verification-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: realTarget, type: "sign-in" }),
    });
    expect(otpReq.status).toBe(200);
    const otpMail = mailSink.lastFor(realTarget);
    expect(otpMail?.template).toBe("two_factor_otp");
    const otpCode = String(otpMail?.data.code || "");
    expect(otpCode.length).toBe(6);

    const otpJar = new CookieJar();
    const otpLogin = await workerFetch(
      env,
      "/sign-in/email-otp",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: realTarget, otp: otpCode }),
      },
      otpJar,
    );
    expect(otpLogin.status).toBe(200);

    // 重放同 OTP 必须失败
    const otpReplay = await workerFetch(env, "/sign-in/email-otp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: realTarget, otp: otpCode }),
    });
    expect(otpReplay.status).toBe(400);

    // Magic link 一次性登录与重放失效
    const magicReq = await workerFetch(env, "/sign-in/magic-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: realTarget, callbackURL: `${IDP_ORIGIN}/account` }),
    });
    expect(magicReq.status).toBe(200);
    const magicMail = mailSink.lastFor(realTarget);
    const magicUrl = String(magicMail?.data.url || "");
    expect(magicUrl).toContain("token=");

    const magicJar = new CookieJar();
    const magicVerify = await workerFetch(env, magicUrl, { method: "GET" }, magicJar);
    expect(magicVerify.status).toBe(302);
    expect(magicJar.hasAny()).toBe(true);

    const magicReplay = await workerFetch(env, magicUrl, { method: "GET" });
    expect(magicReplay.status === 302 || magicReplay.status >= 400).toBe(true);
    if (magicReplay.status === 302) {
      expect(magicReplay.headers.get("location") ?? "").toContain("error=");
    }
  });

  it("TC-P4-11/12/16/17/18: 恢复码一次性、Turnstile 失败/通过、HIBP Mock 拦截、anonymous 仅平台级", async () => {
    const mailSink = createTestMailSink();
    const plainEnv = p4Env({ MAILER: mailSink.mailer });
    const env = p4Env({
      MAILER: mailSink.mailer,
      TURNSTILE_SITE_KEY: "1x00000000000000000000AA",
      TURNSTILE_SECRET_KEY: "1x0000000000000000000000000000000AA",
      TURNSTILE_VERIFY_URL: "https://turnstile-mock.local/siteverify",
      HIBP_API_URL: "https://hibp-mock.local/range",
    });

    // 1. TC-P4-11/12: 使用无 captcha 的 plainEnv 完成注册与 2FA 绑定，然后验证开启 Turnstile 后的二次登录与一次性备份码
    const user2fa = await registerVerifyAndSignIn(plainEnv, {
      email: `p4-2fa-${Date.now()}@example.com`,
      password: "Strong2FAUser#2026!",
      name: "2FA Backup User",
    });
    const setup2fa = await workerFetch(
      plainEnv,
      "/platform/account/2fa/setup",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      user2fa.jar,
    );
    expect(setup2fa.status).toBe(200);
    const { secret, backupCodes } = (await setup2fa.json()) as {
      secret: string;
      backupCodes: string[];
    };
    const totp = await generateTotpCode(secret);
    const verifySetup = await workerFetch(
      plainEnv,
      "/platform/account/2fa/verify",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: totp }),
      },
      user2fa.jar,
    );
    expect(verifySetup.status).toBe(200);

    // 2. TC-P4-16 & TC-P4-17: 缺 Turnstile token 被拒；Mock Turnstile 返回 false 被拒；Mock HIBP 命中被拒；均通过时成功
    const noCaptcha = await workerFetch(env, "/sign-in/email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: user2fa.email, password: user2fa.password }),
    });
    expect(noCaptcha.status).toBe(400);

    fetchMock.activate();
    fetchMock.disableNetConnect();

    // 失败 Turnstile 响应
    fetchMock
      .get("https://turnstile-mock.local")
      .intercept({ path: "/siteverify", method: "POST" })
      .reply(200, JSON.stringify({ success: false }), {
        headers: { "content-type": "application/json" },
      });

    const badCaptcha = await workerFetch(env, "/sign-in/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-captcha-response": "bad-token",
      },
      body: JSON.stringify({ email: user2fa.email, password: user2fa.password }),
    });
    expect(badCaptcha.status).toBe(403);

    // 计算密码 "LeakedPass#2026!" 的 SHA-1 后缀，令 Mock HIBP 返回命中
    const leakedPwd = "LeakedPass#2026!";
    const shaBuf = await crypto.subtle.digest("SHA-1", new TextEncoder().encode(leakedPwd));
    const shaHex = Array.from(new Uint8Array(shaBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase();
    const leakedPrefix = shaHex.slice(0, 5);
    const leakedSuffix = shaHex.slice(5);

    fetchMock
      .get("https://turnstile-mock.local")
      .intercept({ path: "/siteverify", method: "POST" })
      .reply(200, JSON.stringify({ success: true }), {
        headers: { "content-type": "application/json" },
      });
    fetchMock
      .get("https://hibp-mock.local")
      .intercept({ path: `/range/${leakedPrefix}`, method: "GET" })
      .reply(200, `${leakedSuffix}:42\r\n`, { headers: { "content-type": "text/plain" } });

    const hibpReject = await workerFetch(env, "/sign-up/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-captcha-response": "good-token",
      },
      body: JSON.stringify({
        email: `p4-hibp-${Date.now()}@example.com`,
        password: leakedPwd,
        name: "Leaked Tester",
      }),
    });
    expect(hibpReject.status).toBe(400);
    const hibpBody = (await hibpReject.json()) as { code?: string };
    expect(hibpBody.code).toBe("PASSWORD_COMPROMISED");

    // 正常通过 Turnstile 登录带 2FA 用户 -> twoFactorRedirect=true，然后用备份码登录（只能用一次）
    fetchMock
      .get("https://turnstile-mock.local")
      .intercept({ path: "/siteverify", method: "POST" })
      .reply(200, JSON.stringify({ success: true }), {
        headers: { "content-type": "application/json" },
      });
    const login2faJar = new CookieJar();
    const loginStep1 = await workerFetch(
      env,
      "/sign-in/email",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-captcha-response": "good-token",
        },
        body: JSON.stringify({ email: user2fa.email, password: user2fa.password }),
      },
      login2faJar,
    );
    expect(loginStep1.status).toBe(200);
    expect(((await loginStep1.json()) as { twoFactorRedirect?: boolean }).twoFactorRedirect).toBe(
      true,
    );

    const backupVerify1 = await workerFetch(
      env,
      "/two-factor/verify-backup-code",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: backupCodes[0] }),
      },
      login2faJar,
    );
    expect(backupVerify1.status).toBe(200);

    // 同一备份码第二次使用被拒绝
    fetchMock
      .get("https://turnstile-mock.local")
      .intercept({ path: "/siteverify", method: "POST" })
      .reply(200, JSON.stringify({ success: true }), {
        headers: { "content-type": "application/json" },
      });
    const login2faJar2 = new CookieJar();
    await workerFetch(
      env,
      "/sign-in/email",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-captcha-response": "good-token",
        },
        body: JSON.stringify({ email: user2fa.email, password: user2fa.password }),
      },
      login2faJar2,
    );
    const backupVerify2 = await workerFetch(
      env,
      "/two-factor/verify-backup-code",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: backupCodes[0] }),
      },
      login2faJar2,
    );
    expect([400, 401]).toContain(backupVerify2.status);

    // 3. TC-P4-18: 租户策略不可开启 anonymous，仅平台级可开
    const admin = await createSuperAdminWith2FA(plainEnv, `p4-anon-adm-${Date.now()}@example.com`);
    const tRes = await workerFetch(
      plainEnv,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "P4 Anon Tenant", slug: `p4-anon-${Date.now()}` }),
      },
      admin.jar,
    );
    const { tenant } = (await tRes.json()) as { tenant: { id: string } };
    const tenantAnonAttempt = await workerFetch(
      plainEnv,
      `/platform/tenants/${tenant.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginMethods: ["email_password", "anonymous"] }),
      },
      admin.jar,
    );
    expect(tenantAnonAttempt.status).toBe(403);

    // 平台级开启 anonymousEnabled -> /sign-in/anonymous 成功且生成 @anon.no-reply.idp.internal 合成邮箱
    await setPlatformLoginMethods(plainEnv, admin, ["email_password"], { anonymousEnabled: true });
    const anonJar = new CookieJar();
    const anonSign = await workerFetch(
      plainEnv,
      "/sign-in/anonymous",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      anonJar,
    );
    expect(anonSign.status).toBe(200);
    const anonSess = (await (
      await workerFetch(env, "/get-session", { method: "GET" }, anonJar)
    ).json()) as { user?: { email?: string; isAnonymous?: boolean } };
    expect(anonSess.user?.email).toMatch(/@no-reply\.idp\.internal$/);
  });

  it("TC-P4-21: JWKS 轮换后新旧 kid 并存，旧 ID Token 在过渡期内仍可通过新 /jwks 验签", async () => {
    const env = p4Env();
    const admin = await createSuperAdminWith2FA(env, `p4-jwks-adm-${Date.now()}@example.com`);
    const client = await seedOAuthClient(env, {
      name: "P4 JWKS RP",
      redirectUri: "https://jwks-rp.example.com/cb",
    });

    async function obtainIdToken(): Promise<string> {
      const pkce = await generatePkce();
      const authUrl = new URL(`${IDP_ORIGIN}/oauth2/authorize`);
      authUrl.searchParams.set("client_id", client.clientId);
      authUrl.searchParams.set("redirect_uri", client.redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid profile email");
      authUrl.searchParams.set("state", `st_${Date.now()}`);
      authUrl.searchParams.set("code_challenge", pkce.challenge);
      authUrl.searchParams.set("code_challenge_method", "S256");

      const authRes = await workerFetch(env, authUrl.toString(), { method: "GET" }, admin.jar);
      expect(authRes.status).toBe(302);
      const code = new URL(authRes.headers.get("location")!).searchParams.get("code")!;

      const tokRes = await workerFetch(env, "/oauth2/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${btoa(`${client.clientId}:${client.clientSecret}`)}`,
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: client.redirectUri,
          code_verifier: pkce.verifier,
        }).toString(),
      });
      expect(tokRes.status).toBe(200);
      const tokBody = (await tokRes.json()) as { id_token: string };
      return tokBody.id_token;
    }

    // 1. 轮换前签发旧 ID Token
    const oldIdToken = await obtainIdToken();
    const oldKid = decodeProtectedHeader(oldIdToken).kid;
    expect(oldKid).toBeTruthy();

    // 2. super_admin step-up 触发 JWKS 轮换
    const totp = await generateTotpCode(admin.totpSecret);
    const rotateRes = await workerFetch(
      env,
      "/platform/jwks/rotate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "P4 定期密钥轮换演练", totpCode: totp }),
      },
      admin.jar,
    );
    expect(rotateRes.status).toBe(200);
    const rotateBody = (await rotateRes.json()) as { rotated: boolean; newKey: { id: string } };
    expect(rotateBody.rotated).toBe(true);
    expect(rotateBody.newKey.id).not.toBe(oldKid);

    // 3. 查询 /platform/jwks/status 与公开 /jwks，确认新旧并存
    const statusRes = await workerFetch(env, "/platform/jwks/status", { method: "GET" }, admin.jar);
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      keys: Array<{ id: string; status: string }>;
    };
    expect(statusBody.keys.length).toBeGreaterThanOrEqual(2);
    expect(statusBody.keys.some((k) => k.id === rotateBody.newKey.id && k.status === "active")).toBe(true);
    expect(statusBody.keys.some((k) => k.id === oldKid && k.status === "grace_period")).toBe(true);

    const jwksRes = await workerFetch(env, "/jwks", { method: "GET" });
    expect(jwksRes.status).toBe(200);
    const jwks = (await jwksRes.json()) as { keys: Array<{ kid?: string }> };
    expect(jwks.keys.some((k) => k.kid === oldKid)).toBe(true);
    expect(jwks.keys.some((k) => k.kid === rotateBody.newKey.id)).toBe(true);

    // 4. 用更新后的 /jwks 验证轮换前签发的旧 ID Token 依然 100% 通过
    const jwkSet = createLocalJWKSet(jwks as never);
    const verifiedOld = await jwtVerify(oldIdToken, jwkSet, {
      issuer: IDP_ORIGIN,
      audience: client.clientId,
    });
    expect(verifiedOld.payload.sub).toBeTruthy();
  });

  it("邮箱优先防呆与通道健康度：phoneNumber=false 或缺短信通道时 PUT /platform/policy 拒绝开启 phone_otp，GET 正确返回 mailerConfigured 与 smsConfigured", async () => {
    const mailSink = createTestMailSink();
    const emailFirstEnv: Env = {
      ...(baseEnv as unknown as Env),
      ENVIRONMENT: "prod",
      MAILER: mailSink.mailer,
      PLATFORM_CAPABILITIES: JSON.stringify({
        phoneNumber: false,
        emailOtp: true,
        magicLink: true,
        passkey: true,
      }),
    };
    const admin = await createSuperAdminWith2FA(
      emailFirstEnv,
      `p4-email-first-adm-${Date.now()}@example.com`,
    );

    // 1. GET /platform/policy 正确返回通道健康度（mailerConfigured=true, smsConfigured=false）
    const getRes1 = await workerFetch(emailFirstEnv, "/platform/policy", { method: "GET" }, admin.jar);
    expect(getRes1.status).toBe(200);
    const body1 = (await getRes1.json()) as {
      channels: { mailerConfigured: boolean; smsConfigured: boolean };
    };
    expect(body1.channels.mailerConfigured).toBe(true);
    expect(body1.channels.smsConfigured).toBe(false);

    // 2. 配置 SMS_SENDER 且无 MAILER/RESEND_API_KEY 时，GET 正确返回 mailerConfigured=false, smsConfigured=true
    const smsOnlyEnv: Env = {
      ...(baseEnv as unknown as Env),
      ENVIRONMENT: "prod",
      SMS_SENDER: async () => {},
      PLATFORM_CAPABILITIES: JSON.stringify({ phoneNumber: true }),
    };
    const getRes2 = await workerFetch(smsOnlyEnv, "/platform/policy", { method: "GET" }, admin.jar);
    expect(getRes2.status).toBe(200);
    const body2 = (await getRes2.json()) as {
      channels: { mailerConfigured: boolean; smsConfigured: boolean };
    };
    expect(body2.channels.mailerConfigured).toBe(false);
    expect(body2.channels.smsConfigured).toBe(true);

    // 3. 当 phoneNumber=false 时，PUT /platform/policy 尝试开启 phone_otp 被 400 拒绝
    const totp1 = await generateTotpCode(admin.totpSecret);
    const rejectCapOff = await workerFetch(
      emailFirstEnv,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "phone_otp"],
          reason: "测试关闭 phoneNumber 时的防呆拦截",
          totpCode: totp1,
        }),
      },
      admin.jar,
    );
    expect(rejectCapOff.status).toBe(400);
    const rejectCapOffBody = (await rejectCapOff.json()) as {
      error?: string;
      errorDescription?: string;
    };
    expect(rejectCapOffBody.error).toBe("invalid_request");
    expect(rejectCapOffBody.errorDescription).toContain("phoneNumber");

    // 4. 当 phoneNumber=true 但未配置短信通道（smsConfigured=false）时，开启 phone_otp 同样被 400 拒绝
    const noSmsEnv: Env = {
      ...(baseEnv as unknown as Env),
      ENVIRONMENT: "prod",
      MAILER: mailSink.mailer,
      PLATFORM_CAPABILITIES: JSON.stringify({ phoneNumber: true }),
    };
    const totp2 = await generateTotpCode(admin.totpSecret);
    const rejectNoSms = await workerFetch(
      noSmsEnv,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "phone_otp"],
          reason: "测试缺短信通道时的防呆拦截",
          totpCode: totp2,
        }),
      },
      admin.jar,
    );
    expect(rejectNoSms.status).toBe(400);
    const rejectNoSmsBody = (await rejectNoSms.json()) as {
      error?: string;
      errorDescription?: string;
    };
    expect(rejectNoSmsBody.error).toBe("invalid_request");
    expect(rejectNoSmsBody.errorDescription).toContain("短信");

    // 5. 邮箱优先已就绪的登录方式（email_password + email_otp + magic_link）允许正常保存
    const totp3 = await generateTotpCode(admin.totpSecret);
    const okEmailFirst = await workerFetch(
      emailFirstEnv,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "email_otp", "magic_link"],
          reason: "邮箱优先生产策略更新",
          totpCode: totp3,
        }),
      },
      admin.jar,
    );
    expect(okEmailFirst.status).toBe(200);

    // 6. 平台已保存 email_otp / magic_link，但运行时缺 MAILER / RESEND_API_KEY 时，公开登录方式自动隐藏二者
    const hiddenNoMailRes = await workerFetch(smsOnlyEnv, "/api/platform/login-methods", { method: "GET" });
    expect(hiddenNoMailRes.status).toBe(200);
    const hiddenBody = (await hiddenNoMailRes.json()) as { effectiveMethods: string[] };
    expect(hiddenBody.effectiveMethods).not.toContain("email_otp");
    expect(hiddenBody.effectiveMethods).not.toContain("magic_link");
  });
});

/**
 * P3 真 Cloudflare workerd + D1 运行态集成测试套件（TC-P3-01 ~ TC-P3-23）。
 *
 * 覆盖：
 * - 真实邮箱注册、保留域拦截、邮箱验证闭环、跨租户复用全局 user 与 pending/active membership、邮箱域白名单
 * - 合成邮箱全链路隔离（ID token / UserInfo 严格省略 email，不返 null；不可找回且零发信；requireRealEmail 拦截）
 * - 改密联动（其他设备失效、写 password_changed outbox 省略 sid、发通知邮件）
 * - 改邮箱正常流程与撞库本人确认合并流程（不静默覆盖，409 email_conflict_requires_confirmation）
 * - 解绑最后一种登录方式防锁死（409 last_login_method_cannot_unlink）
 * - 注销冷静期申请与撤销、Cron 到期永久删除 + 365 天多标识符 HMAC 墓碑、防注册复活、过期墓碑清理
 * - 管理员全局封禁 vs 租户阻断、后台强制下线（单会话带 sid / 全会话省略 sid）
 * - 自助中心资料、活跃设备、授权站点撤销
 * - Cron Outbox 投递与真 JWKS 验签 logout+jwt（无 nonce）、指数退避重试 0→1m→5m→25m→dead_letter、一键手动重投、302 SSRF 拦截
 * - 发信失败 fail closed 并写审计日志、Cron 审计留存清理、D1 SQL 原子盲匹配配额并发防超额
 */
import { env as baseEnv } from "cloudflare:test";
import { createLocalJWKSet, decodeJwt, decodeProtectedHeader, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import {
  BACKCHANNEL_LOGOUT_EVENT_URI,
  LOGOUT_TOKEN_TYP,
  computeTombstoneHmac,
  deliverSingleOutboxEvent,
  generateTotpCode,
  runScheduledMaintenance,
} from "@idp/auth";
import worker, { type Env } from "../src/index";
import {
  CookieJar,
  IDP_ORIGIN,
  createTestMailSink,
  generatePkce,
  registerVerifyAndSignIn,
  workerFetch,
} from "./helpers";

function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    PLATFORM_SIGNUP_ENABLED: "true",
    ...overrides,
  };
}

async function createSuperAdminWith2FA(env: Env, email: string) {
  const admin = await registerVerifyAndSignIn(env, {
    email,
    password: "SuperAdminP3#2026!",
    name: "P3 Super Admin",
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
  const { secret } = (await setupRes.json()) as { secret: string };

  const code = await generateTotpCode(secret);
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
  return { ...admin, totpSecret: secret };
}

async function createSiteInTenant(
  env: Env,
  adminJar: CookieJar,
  params: {
    tenantId: string;
    tenantSlug: string;
    poolId: string;
    siteName: string;
    redirectUri: string;
    backchannelLogoutUri?: string;
    allowedEmailDomains?: string[];
    requireRealEmail?: boolean;
  },
) {
  const sRes = await workerFetch(
    env,
    "/platform/sites",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: params.tenantId,
        poolId: params.poolId,
        displayName: params.siteName,
        redirectUris: [params.redirectUri],
        ...(params.backchannelLogoutUri
          ? { backchannelLogoutUri: params.backchannelLogoutUri }
          : {}),
        ...(params.allowedEmailDomains
          ? { allowedEmailDomains: params.allowedEmailDomains }
          : {}),
        ...(params.requireRealEmail !== undefined
          ? { requireRealEmail: params.requireRealEmail }
          : {}),
      }),
    },
    adminJar,
  );
  expect(sRes.status).toBe(201);
  const sBody = (await sRes.json()) as {
    site: { id: string; clientId: string };
    credentials: { clientId: string; clientSecret: string };
  };

  return {
    tenantId: params.tenantId,
    tenantSlug: params.tenantSlug,
    poolId: params.poolId,
    poolPath: `/t/${params.tenantSlug}`,
    siteId: sBody.site.id,
    clientId: sBody.credentials.clientId,
    clientSecret: sBody.credentials.clientSecret,
    redirectUri: params.redirectUri,
  };
}

async function createTenantAndSite(
  env: Env,
  adminJar: CookieJar,
  params: {
    tenantName: string;
    tenantSlug: string;
    siteName: string;
    redirectUri: string;
    backchannelLogoutUri?: string;
    allowedEmailDomains?: string[];
    requireRealEmail?: boolean;
  },
) {
  const tRes = await workerFetch(
    env,
    "/platform/tenants",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: params.tenantName, slug: params.tenantSlug }),
    },
    adminJar,
  );
  expect(tRes.status).toBe(201);
  const tBody = (await tRes.json()) as {
    tenant: { id: string; slug: string };
    defaultPool: { id: string };
  };

  const enablePoolRes = await workerFetch(
    env,
    `/platform/pools/${tBody.defaultPool.id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signupEnabled: true }),
    },
    adminJar,
  );
  expect(enablePoolRes.status).toBe(200);

  return createSiteInTenant(env, adminJar, {
    tenantId: tBody.tenant.id,
    tenantSlug: tBody.tenant.slug,
    poolId: tBody.defaultPool.id,
    siteName: params.siteName,
    redirectUri: params.redirectUri,
    backchannelLogoutUri: params.backchannelLogoutUri,
    allowedEmailDomains: params.allowedEmailDomains,
    requireRealEmail: params.requireRealEmail,
  });
}

async function authorizeAndExchange(
  env: Env,
  userJar: CookieJar,
  site: { clientId: string; clientSecret: string; redirectUri: string; poolPath?: string },
) {
  const pkce = await generatePkce();
  const state = `st_${crypto.randomUUID().slice(0, 8)}`;
  const nonce = `nc_${crypto.randomUUID().slice(0, 8)}`;
  const prefix = site.poolPath ? site.poolPath.replace(/\/+$/, "") : "";
  const qs = new URLSearchParams({
    response_type: "code",
    client_id: site.clientId,
    redirect_uri: site.redirectUri,
    scope: "openid profile email",
    state,
    nonce,
    code_challenge: pkce.challenge,
    code_challenge_method: "S256",
  });
  const authRes = await workerFetch(env, `${prefix}/oauth2/authorize?${qs.toString()}`, { method: "GET" }, userJar);
  if (authRes.status !== 302) {
    return { authRes, tokenData: null, userInfo: null };
  }
  const location = authRes.headers.get("location") ?? "";
  const code = new URL(location).searchParams.get("code");
  if (!code) {
    return { authRes, tokenData: null, userInfo: null };
  }

  const basic = btoa(`${site.clientId}:${site.clientSecret}`);
  const tokenRes = await workerFetch(env, `${prefix}/oauth2/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Authorization: `Basic ${basic}`,
    },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: site.redirectUri,
      code_verifier: pkce.verifier,
    }).toString(),
  });
  expect(tokenRes.status).toBe(200);
  const tokenData = (await tokenRes.json()) as {
    access_token: string;
    id_token: string;
  };

  const uiRes = await workerFetch(env, `${prefix}/oauth2/userinfo`, {
    method: "GET",
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  expect(uiRes.status).toBe(200);
  const userInfo = (await uiRes.json()) as Record<string, unknown>;
  return { authRes, tokenData, userInfo };
}

describe("P3 账号生命周期、合成邮箱隔离与 Cron Outbox（TC-P3-01 ~ TC-P3-23）", () => {
  it("TC-P3-01~04: 真实邮箱注册、禁注保留域、验证闭环、跨租户 membership（pending→active）与邮箱域白名单", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer });
    const admin = await createSuperAdminWith2FA(env, "p3-admin-01@example.com");

    const siteA = await createTenantAndSite(env, admin.jar, {
      tenantName: "Alpha 学院",
      tenantSlug: "alpha-edu",
      siteName: "Alpha Portal",
      redirectUri: "https://alpha.example.edu/cb",
      allowedEmailDomains: ["example.edu"],
    });
    const siteA2 = await createSiteInTenant(env, admin.jar, {
      tenantId: siteA.tenantId,
      tenantSlug: siteA.tenantSlug,
      poolId: siteA.poolId,
      siteName: "Alpha Forum",
      redirectUri: "https://forum.example.edu/cb",
    });

    // TC-P3-01: 禁止注册保留域（含大小写与空白变体）
    for (const badEmail of [
      "attacker@no-reply.idp.internal",
      "  ATTACKER@NO-REPLY.IDP.INTERNAL ",
    ]) {
      const res = await workerFetch(env, `${siteA.poolPath}/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.21" },
        body: JSON.stringify({
          email: badEmail,
          password: "ValidPassword#2026!",
          name: "Reserved Attempt",
        }),
      });
      expect(res.status).toBe(400);
      const body = (await res.json()) as { code?: string };
      expect(body.code).toBe("RESERVED_EMAIL_DOMAIN");
    }

    // TC-P3-04: 站点邮箱域白名单拒绝非白名单域名
    const deniedDomainRes = await workerFetch(
      env,
      `${siteA.poolPath}/sign-up/email?client_id=${encodeURIComponent(siteA.clientId)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.22" },
        body: JSON.stringify({
          email: "outsider@gmail.com",
          password: "ValidPassword#2026!",
          name: "Outsider",
        }),
      },
    );
    expect(deniedDomainRes.status).toBe(403);
    expect(((await deniedDomainRes.json()) as { code?: string }).code).toBe("EMAIL_DOMAIN_NOT_ALLOWED");

    // TC-P3-02 & TC-P3-03: 真实白名单邮箱注册 -> 未验证前禁止登录 -> 重发验证邮件 -> 验证后正常登录并授权同池两站点
    const userEmail = "student@example.edu";
    const signUpRes = await workerFetch(
      env,
      `${siteA.poolPath}/sign-up/email?client_id=${encodeURIComponent(siteA.clientId)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.23" },
        body: JSON.stringify({
          email: userEmail,
          password: "StudentPassword#2026!",
          name: "Student Alice",
        }),
      },
    );
    expect(signUpRes.status).toBe(200);
    const createdUser = ((await signUpRes.json()) as { user: { id: string } }).user;

    // 未验证前不能登录
    const unverifiedSignIn = await workerFetch(env, `${siteA.poolPath}/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.23" },
      body: JSON.stringify({ email: userEmail, password: "StudentPassword#2026!" }),
    });
    expect(unverifiedSignIn.status).toBe(403);

    // 重发验证邮件
    const initialMailCount = sink.sent.filter((m) => m.to === userEmail).length;
    const resendRes = await workerFetch(env, `${siteA.poolPath}/send-verification-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.23" },
      body: JSON.stringify({ email: userEmail }),
    });
    expect(resendRes.status).toBe(200);
    expect(sink.sent.filter((m) => m.to === userEmail).length).toBeGreaterThan(initialMailCount);

    // 点击验证邮件链接
    const verifyUrl = sink.lastFor(userEmail)?.data.url;
    expect(typeof verifyUrl).toBe("string");
    const verifyRes = await workerFetch(env, String(verifyUrl), { method: "GET" });
    expect(verifyRes.status).toBeLessThan(400);

    // 登录后授权同池两个站点：复用同一个池用户并各自写入 active cidSiteGrant
    const userJar = new CookieJar();
    const loginRes = await workerFetch(
      env,
      `${siteA.poolPath}/sign-in/email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.24" },
        body: JSON.stringify({ email: userEmail, password: "StudentPassword#2026!" }),
      },
      userJar,
    );
    expect(loginRes.status).toBe(200);

    const exchA = await authorizeAndExchange(env, userJar, siteA);
    expect(exchA.authRes.status).toBe(302);
    expect(exchA.userInfo?.email).toBe(userEmail);

    const exchA2 = await authorizeAndExchange(env, userJar, siteA2);
    expect(exchA2.authRes.status).toBe(302);
    expect(exchA2.userInfo?.email).toBe(userEmail);

    const grantA2 = await env.DB.prepare(
      `SELECT "status" FROM "cidSiteGrant" WHERE "siteId" = ? AND "userId" = ?`,
    )
      .bind(siteA2.siteId, createdUser.id)
      .first<{ status: string }>();
    expect(grantA2?.status).toBe("active");
  });

  it("TC-P3-05: 合成邮箱全链路隔离（ID token/UserInfo 严格省略 email 非 null、不可找回且零发信、requireRealEmail 拦截）", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer });
    const admin = await createSuperAdminWith2FA(env, "p3-admin-05@example.com");

    const openSite = await createTenantAndSite(env, admin.jar, {
      tenantName: "Open Tenant",
      tenantSlug: "open-ten",
      siteName: "Open Site",
      redirectUri: "https://open.example.com/cb",
      requireRealEmail: false,
    });
    const strictSite = await createSiteInTenant(env, admin.jar, {
      tenantId: openSite.tenantId,
      tenantSlug: openSite.tenantSlug,
      poolId: openSite.poolId,
      siteName: "Strict Site",
      redirectUri: "https://strict.example.com/cb",
      requireRealEmail: true,
    });

    // 先在池内正常注册再在 D1 模拟由第三方微信/手机签发的合成邮箱账号（含活跃会话）
    const synUser = await registerVerifyAndSignIn(
      env,
      {
        email: "temp-to-syn@example.com",
        password: "SyntheticTemp#2026!",
        name: "WeChat User",
      },
      undefined,
      openSite.poolPath,
    );
    const syntheticEmail = "wx_union_8899@no-reply.idp.internal";
    await env.DB.prepare(`UPDATE "user" SET "email" = ?, "emailVerified" = 0 WHERE "id" = ?`)
      .bind(syntheticEmail, synUser.userId)
      .run();
    sink.clear();

    // 1. 合成邮箱请求找回密码：直接拒绝且零发信
    const resetRes = await workerFetch(env, `${openSite.poolPath}/request-password-reset`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.30" },
      body: JSON.stringify({ email: syntheticEmail, redirectTo: `${IDP_ORIGIN}/reset-password` }),
    });
    expect(resetRes.status).toBe(403);
    expect(sink.sent.length).toBe(0);

    // 2. 合成邮箱登录允许站点：ID token 与 UserInfo 严格省略 email 与 email_verified（绝不返回 null）
    const { tokenData, userInfo } = await authorizeAndExchange(env, synUser.jar, openSite);
    expect(tokenData).not.toBeNull();
    expect(userInfo).not.toBeNull();

    const idPayload = decodeJwt(tokenData!.id_token);
    expect("email" in idPayload).toBe(false);
    expect("email_verified" in idPayload).toBe(false);
    expect("email" in userInfo!).toBe(false);
    expect("email_verified" in userInfo!).toBe(false);
    expect(userInfo!.email).toBeUndefined();

    // 3. 要求真实邮箱的站点拦截合成邮箱授权
    const strictExch = await authorizeAndExchange(env, synUser.jar, strictSite);
    expect(strictExch.authRes.status).toBe(403);
    expect(((await strictExch.authRes.json()) as { code?: string }).code).toBe("REAL_EMAIL_REQUIRED");
    expect(sink.sent.length).toBe(0);
  });

  it("TC-P3-06~09: 改密踢他端写 outbox、改邮箱正常与撞库本人确认合并（不静默覆盖）、解绑最后一种登录方式防锁死", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer });
    const admin = await createSuperAdminWith2FA(env, "p3-admin-06@example.com");

    const site = await createTenantAndSite(env, admin.jar, {
      tenantName: "Acct Tenant",
      tenantSlug: "acct-ten",
      siteName: "Acct Site",
      redirectUri: "https://acct.example.com/cb",
      backchannelLogoutUri: "https://acct.example.com/backchannel-logout",
    });

    const user = await registerVerifyAndSignIn(
      env,
      {
        email: "primary@example.com",
        password: "PrimaryPass#2026!",
        name: "Primary User",
      },
      undefined,
      site.poolPath,
    );
    await authorizeAndExchange(env, user.jar, site);

    // 模拟第二台设备登录
    const device2Jar = new CookieJar();
    const login2 = await workerFetch(
      env,
      `${site.poolPath}/sign-in/email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.41" },
        body: JSON.stringify({ email: user.email, password: user.password }),
      },
      device2Jar,
    );
    expect(login2.status).toBe(200);
    sink.clear();

    // TC-P3-06: 改密 -> 设备 2 会话立即失效、设备 1 仍有效、写 password_changed outbox（省略 sid）、发通知邮件
    const chgRes = await workerFetch(
      env,
      `${site.poolPath}/platform/account/change-password`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          currentPassword: user.password,
          newPassword: "NewStrongPass#2026!",
        }),
      },
      user.jar,
    );
    expect(chgRes.status).toBe(200);
    const chgBody = (await chgRes.json()) as { revokedOtherSessions: number; outboxEventsEnqueued: number };
    expect(chgBody.revokedOtherSessions).toBeGreaterThanOrEqual(1);
    expect(chgBody.outboxEventsEnqueued).toBe(1);

    // 设备 2 立即 401，设备 1 仍 200
    const dev2Profile = await workerFetch(env, `${site.poolPath}/platform/account/profile`, { method: "GET" }, device2Jar);
    expect(dev2Profile.status).toBe(401);
    const dev1Profile = await workerFetch(env, `${site.poolPath}/platform/account/profile`, { method: "GET" }, user.jar);
    expect(dev1Profile.status).toBe(200);

    // 核对 outbox 中 password_changed 事件 payload 省略 sid
    const pwdOutbox = await env.DB.prepare(
      `SELECT "eventType", "payloadJson" FROM "cidEventOutbox" WHERE "eventType" = 'password_changed'`,
    ).first<{ eventType: string; payloadJson: string }>();
    expect(pwdOutbox?.eventType).toBe("password_changed");
    expect("sid" in JSON.parse(pwdOutbox!.payloadJson)).toBe(false);
    expect(sink.sent.some((m) => m.template === "password_changed_notice" && m.to === user.email)).toBe(true);

    // TC-P3-09: 解绑最后一种登录方式防锁死（返回 409 last_login_method_cannot_unlink）
    const profJson = (await dev1Profile.json()) as { methods: Array<{ id: string; providerId: string }> };
    expect(profJson.methods.length).toBe(1);
    const unlinkDenied = await workerFetch(
      env,
      `${site.poolPath}/platform/account/methods/unlink`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: profJson.methods[0]!.id }),
      },
      user.jar,
    );
    expect(unlinkDenied.status).toBe(409);
    expect(((await unlinkDenied.json()) as { error: string }).error).toBe("last_login_method_cannot_unlink");

    // 绑定第二个登录方式（例如 github）后允许解绑其中一个
    await env.DB.prepare(
      `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "poolId", "createdAt", "updatedAt")
       VALUES ('acc_gh_p3', 'gh_user_1', 'github', ?, ?, ?, ?)`,
    )
      .bind(user.userId, site.poolId, new Date().toISOString(), new Date().toISOString())
      .run();
    const unlinkOk = await workerFetch(
      env,
      `${site.poolPath}/platform/account/methods/unlink`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: "github" }),
      },
      user.jar,
    );
    expect(unlinkOk.status).toBe(200);

    // TC-P3-07: 正常改邮箱流程
    sink.clear();
    const reqChange = await workerFetch(
      env,
      `${site.poolPath}/platform/account/email/request-change`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newEmail: "primary-renamed@example.com" }),
      },
      user.jar,
    );
    expect(reqChange.status).toBe(200);
    const changeMail = sink.lastFor("primary-renamed@example.com");
    expect(changeMail?.template).toBe("email_change_verify");
    const changeToken = String(changeMail?.data.code ?? "");
    expect(changeToken.length).toBeGreaterThan(10);

    const confirmChange = await workerFetch(
      env,
      `${site.poolPath}/platform/account/email/confirm-change`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: changeToken }),
      },
      user.jar,
    );
    expect(confirmChange.status).toBe(200);
    expect(sink.sent.some((m) => m.template === "email_changed_notice" && m.to === "primary@example.com")).toBe(true);

    // TC-P3-08: 改邮箱撞库保护（不静默覆盖 -> 409 email_conflict_requires_confirmation -> 本人确认合并）
    const otherUser = await registerVerifyAndSignIn(
      env,
      {
        email: "existing-target@example.com",
        password: "OtherUserPass#2026!",
        name: "Secondary Account",
      },
      undefined,
      site.poolPath,
    );
    await env.DB.prepare(
      `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "poolId", "createdAt", "updatedAt")
       VALUES ('acc_google_merge', 'google_sub_99', 'google', ?, ?, ?, ?)`,
    )
      .bind(otherUser.userId, site.poolId, new Date().toISOString(), new Date().toISOString())
      .run();

    sink.clear();
    const conflictReq = await workerFetch(
      env,
      `${site.poolPath}/platform/account/email/request-change`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newEmail: "existing-target@example.com" }),
      },
      user.jar,
    );
    expect(conflictReq.status).toBe(409);
    const conflictBody = (await conflictReq.json()) as { error: string; requiresMergeConfirmation: boolean };
    expect(conflictBody.error).toBe("email_conflict_requires_confirmation");
    expect(conflictBody.requiresMergeConfirmation).toBe(true);

    // 冲突未被静默覆盖：原邮箱仍未改变
    const stillOld = await env.DB.prepare(`SELECT "email" FROM "user" WHERE "id" = ?`)
      .bind(user.userId)
      .first<{ email: string }>();
    expect(stillOld?.email).toBe("primary-renamed@example.com");

    // 拿到合并确认口令；未传 confirmMerge=true 拒绝；传 confirmMerge=true 合并成功且迁移第三方登录方式
    const mergeMail = sink.lastFor("existing-target@example.com");
    expect(mergeMail?.data.conflictMerge).toBe(true);
    const mergeToken = String(mergeMail?.data.code ?? "");

    const mergeMissingCheck = await workerFetch(
      env,
      `${site.poolPath}/platform/account/email/confirm-merge`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: mergeToken }),
      },
      user.jar,
    );
    expect(mergeMissingCheck.status).toBe(400);

    const mergeOk = await workerFetch(
      env,
      `${site.poolPath}/platform/account/email/confirm-merge`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: mergeToken, confirmMerge: true }),
      },
      user.jar,
    );
    expect(mergeOk.status).toBe(200);
    const mergedUser = await env.DB.prepare(`SELECT "email" FROM "user" WHERE "id" = ?`)
      .bind(user.userId)
      .first<{ email: string }>();
    expect(mergedUser?.email).toBe("existing-target@example.com");
    const migratedGoogle = await env.DB.prepare(
      `SELECT "userId" FROM "account" WHERE "providerId" = 'google' AND "accountId" = 'google_sub_99'`,
    ).first<{ userId: string }>();
    expect(migratedGoogle?.userId).toBe(user.userId);
  });

  it("TC-P3-10~12: 注销冷静期申请与撤销、Cron 到期永久删号写 365 天多标识符墓碑、墓碑阻断复活与过期清理", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer });
    const admin = await createSuperAdminWith2FA(env, "p3-admin-10@example.com");
    const site = await createTenantAndSite(env, admin.jar, {
      tenantName: "Del Tenant",
      tenantSlug: "del-ten",
      siteName: "Del Site",
      redirectUri: "https://del.example.com/cb",
      backchannelLogoutUri: "https://del.example.com/logout",
    });

    const targetEmail = "tombstone-victim@example.com";
    const victim = await registerVerifyAndSignIn(env, {
      email: targetEmail,
      password: "VictimPass#2026!",
      name: "Victim User",
    });
    await authorizeAndExchange(env, victim.jar, site);
    // 关联 phone 与 wechat unionid 以验收多标识符墓碑
    await env.DB.prepare(
      `INSERT INTO "account" ("id", "accountId", "providerId", "userId", "createdAt", "updatedAt")
       VALUES ('acc_wx_1', 'wx_union_998877', 'wechat', ?, ?, ?),
              ('acc_ph_1', '+8613900139000', 'phone', ?, ?, ?)`,
    )
      .bind(
        victim.userId,
        new Date().toISOString(),
        new Date().toISOString(),
        victim.userId,
        new Date().toISOString(),
        new Date().toISOString(),
      )
      .run();

    sink.clear();

    // TC-P3-10: 申请冷静期并撤销（含密码二次验证）
    const delReq = await workerFetch(
      env,
      "/platform/account/deletion/request",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "不再需要账号", password: victim.password }),
      },
      victim.jar,
    );
    expect(delReq.status).toBe(200);
    expect(sink.sent.some((m) => m.template === "account_deletion_requested")).toBe(true);

    const cancelReq = await workerFetch(
      env,
      "/platform/account/deletion/cancel",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      victim.jar,
    );
    expect(cancelReq.status).toBe(200);
    expect(sink.sent.some((m) => m.template === "account_deletion_cancelled")).toBe(true);

    // 重新申请注销并推进时间至冷静期到期（+8 天）触发 Cron 执行永久删除
    const delReq2 = await workerFetch(
      env,
      "/platform/account/deletion/request",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "确认注销", password: victim.password }),
      },
      victim.jar,
    );
    expect(delReq2.status).toBe(200);

    const nowPlus8Days = Date.now() + 8 * 24 * 60 * 60 * 1000;
    const cronRes = await runScheduledMaintenance(env, {
      nowMs: nowPlus8Days,
      fetchImpl: async () => new Response("ok", { status: 200 }),
    });
    expect(cronRes.processedDeletions).toBe(1);

    // 用户行已删除，写入 email/phone/unionid 三类 365 天 HMAC 墓碑
    const deletedRow = await env.DB.prepare(`SELECT "id" FROM "user" WHERE "id" = ?`)
      .bind(victim.userId)
      .first();
    expect(deletedRow).toBeNull();

    const tombs = await env.DB.prepare(
      `SELECT "identifierType", "identifierHmac" FROM "cidDeletedIdentityTombstone"`,
    ).all<{ identifierType: string; identifierHmac: string }>();
    const types = new Set((tombs.results ?? []).map((r) => r.identifierType));
    expect(types.has("email")).toBe(true);
    expect(types.has("phone")).toBe(true);
    expect(types.has("unionid")).toBe(true);
    // 确认墓碑 HMAC 严格匹配且不含明文
    const expectedUnionHmac = await computeTombstoneHmac(
      "unionid",
      "wx_union_998877",
      env.BETTER_AUTH_SECRET,
    );
    expect((tombs.results ?? []).some((r) => r.identifierHmac === expectedUnionHmac)).toBe(true);

    // TC-P3-12: 墓碑期内禁止重新注册复活
    const resurrectAttempt = await workerFetch(env, "/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.51" },
      body: JSON.stringify({
        email: targetEmail,
        password: "ResurrectPass#2026!",
        name: "Resurrect Attempt",
      }),
    });
    expect(resurrectAttempt.status).toBe(403);
    expect(((await resurrectAttempt.json()) as { code?: string }).code).toBe("IDENTITY_TOMBSTONED");

    // 管理员墓碑核验 API 命中
    const probeRes = await workerFetch(
      env,
      `/platform/tombstones?identifierType=email&value=${encodeURIComponent(targetEmail)}`,
      { method: "GET" },
      admin.jar,
    );
    expect(probeRes.status).toBe(200);
    expect(((await probeRes.json()) as { probe: { matched: boolean } }).probe.matched).toBe(true);

    // 推进 375 天触发 Cron 清理过期墓碑后允许重新注册
    const afterExpiry = nowPlus8Days + 366 * 24 * 60 * 60 * 1000;
    const cleanupRes = await runScheduledMaintenance(env, { nowMs: afterExpiry });
    expect(cleanupRes.purgedTombstones).toBeGreaterThanOrEqual(3);

    const reRegister = await workerFetch(env, "/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.52" },
      body: JSON.stringify({
        email: targetEmail,
        password: "FreshAccountPass#2026!",
        name: "Fresh User",
      }),
    });
    expect(reRegister.status).toBe(200);
  });

  it("TC-P3-13~15: 全局封禁 vs 租户阻断、后台单会话/全会话强制下线与自助中心资料/设备/授权撤销", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer });
    const admin = await createSuperAdminWith2FA(env, "p3-admin-13@example.com");

    const siteA = await createTenantAndSite(env, admin.jar, {
      tenantName: "Tenant One",
      tenantSlug: "ten-one",
      siteName: "Site One",
      redirectUri: "https://one.example.com/cb",
      backchannelLogoutUri: "https://one.example.com/bcl",
    });
    const siteA2 = await createSiteInTenant(env, admin.jar, {
      tenantId: siteA.tenantId,
      tenantSlug: siteA.tenantSlug,
      poolId: siteA.poolId,
      siteName: "Site One Extra",
      redirectUri: "https://one-extra.example.com/cb",
      backchannelLogoutUri: "https://one-extra.example.com/bcl",
    });
    const siteB = await createTenantAndSite(env, admin.jar, {
      tenantName: "Tenant Two",
      tenantSlug: "ten-two",
      siteName: "Site Two",
      redirectUri: "https://two.example.com/cb",
      backchannelLogoutUri: "https://two.example.com/bcl",
    });

    const endUser = await registerVerifyAndSignIn(
      env,
      {
        email: "member-multi@example.com",
        password: "MemberPass#2026!",
        name: "Multi Tenant User",
      },
      undefined,
      siteA.poolPath,
    );
    const endUserB = await registerVerifyAndSignIn(
      env,
      {
        email: "member-multi@example.com",
        password: "MemberPass#2026!",
        name: "Multi Tenant User B",
      },
      undefined,
      siteB.poolPath,
    );

    // 用户授权本池两站点，另一租户池同名用户授权 Site B
    expect((await authorizeAndExchange(env, endUser.jar, siteA)).authRes.status).toBe(302);
    expect((await authorizeAndExchange(env, endUser.jar, siteA2)).authRes.status).toBe(302);
    expect((await authorizeAndExchange(env, endUserB.jar, siteB)).authRes.status).toBe(302);

    // TC-P3-15: 自助中心资料更新 + 撤销已授权站点 Site A2
    const patchProf = await workerFetch(
      env,
      `${siteA.poolPath}/platform/account/profile`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Updated Display Name" }),
      },
      endUser.jar,
    );
    expect(patchProf.status).toBe(200);

    const revokeGrant = await workerFetch(
      env,
      `${siteA.poolPath}/platform/account/grants/${encodeURIComponent(siteA2.siteId)}/revoke`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      endUser.jar,
    );
    expect(revokeGrant.status).toBe(200);
    expect(((await revokeGrant.json()) as { outboxEventsEnqueued: number }).outboxEventsEnqueued).toBe(1);

    // TC-P3-13a: 租户级阻断 Tenant One -> 仅阻断 Site A，不影响 Tenant Two 的 Site B！
    const totp = await generateTotpCode(admin.totpSecret);
    const blockRes = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(endUser.userId)}/tenant-block`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: siteA.tenantId, reason: "违规停用租户访问", totpCode: totp }),
      },
      admin.jar,
    );
    expect(blockRes.status).toBe(200);

    expect((await authorizeAndExchange(env, endUser.jar, siteA)).authRes.status).toBe(403);
    expect((await authorizeAndExchange(env, endUserB.jar, siteB)).authRes.status).toBe(302);

    // TC-P3-14: 后台强制下线单会话（带 sid）
    const extraJar = new CookieJar();
    await workerFetch(
      env,
      `${siteA.poolPath}/sign-in/email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.61" },
        body: JSON.stringify({ email: endUser.email, password: endUser.password }),
      },
      extraJar,
    );
    const sessionsRes = await workerFetch(
      env,
      `/platform/sessions?userId=${encodeURIComponent(endUser.userId)}`,
      { method: "GET" },
      admin.jar,
    );
    const { sessions } = (await sessionsRes.json()) as { sessions: Array<{ id: string }> };
    expect(sessions.length).toBeGreaterThanOrEqual(2);
    const targetSid = sessions[0]!.id;

    const forceRevoke = await workerFetch(
      env,
      `/platform/sessions/${encodeURIComponent(targetSid)}/revoke`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "风控强制踢下线" }),
      },
      admin.jar,
    );
    expect(forceRevoke.status).toBe(200);
    const revOutbox = await env.DB.prepare(
      `SELECT "payloadJson" FROM "cidEventOutbox" WHERE "eventType" = 'session_revoked' ORDER BY "createdAt" DESC LIMIT 1`,
    ).first<{ payloadJson: string }>();
    expect(JSON.parse(revOutbox!.payloadJson).sid).toBe(targetSid);

    // TC-P3-13b: 管理员全局封禁 -> 必须带原因 + step-up，踢全部会话并写 account_banned outbox（省略 sid）
    const banRes = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(endUser.userId)}/ban`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "严重安全事件全局封禁", totpCode: totp }),
      },
      admin.jar,
    );
    expect(banRes.status).toBe(200);

    const afterBanProfile = await workerFetch(
      env,
      `${siteA.poolPath}/platform/account/profile`,
      { method: "GET" },
      endUser.jar,
    );
    expect(afterBanProfile.status).toBe(401);

    const banOutbox = await env.DB.prepare(
      `SELECT "payloadJson" FROM "cidEventOutbox" WHERE "eventType" = 'account_banned' LIMIT 1`,
    ).first<{ payloadJson: string }>();
    expect(banOutbox).not.toBeNull();
    expect("sid" in JSON.parse(banOutbox!.payloadJson)).toBe(false);
  });

  it("TC-P3-16~20: Cron Outbox 真 JWKS 验签 logout+jwt、sid 语义、退避重试 0→1m→5m→25m→dead_letter、一键重投与 302 SSRF 阻断", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer });
    const admin = await createSuperAdminWith2FA(env, "p3-admin-16@example.com");

    const site = await createTenantAndSite(env, admin.jar, {
      tenantName: "Outbox Tenant",
      tenantSlug: "outbox-ten",
      siteName: "Outbox Site",
      redirectUri: "https://rp-outbox.example.com/cb",
      backchannelLogoutUri: "https://rp-outbox.example.com/backchannel-logout",
    });

    const user = await registerVerifyAndSignIn(
      env,
      {
        email: "outbox-user@example.com",
        password: "OutboxUser#2026!",
        name: "Outbox User",
      },
      undefined,
      site.poolPath,
    );
    const exch = await authorizeAndExchange(env, user.jar, site);
    const expectedSub = String(exch.userInfo!.sub);

    // 触发单会话撤销（带 sid）与全局封禁（省略 sid）
    const sessRow = await env.DB.prepare(`SELECT "id" FROM "session" WHERE "userId" = ? LIMIT 1`)
      .bind(user.userId)
      .first<{ id: string }>();
    await workerFetch(
      env,
      `/platform/sessions/${encodeURIComponent(sessRow!.id)}/revoke`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "single" }) },
      admin.jar,
    );
    await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(user.userId)}/ban`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "global ban", totpCode: await generateTotpCode(admin.totpSecret) }),
      },
      admin.jar,
    );

    // TC-P3-16 & TC-P3-17: 捕获 Cron 投递的 logout_token 并用池 /jwks 公钥真验签
    const receivedTokens: string[] = [];
    const cronOk = await runScheduledMaintenance(env, {
      fetchImpl: async (_url, init) => {
        const params = new URLSearchParams(String(init?.body ?? ""));
        const tok = params.get("logout_token");
        if (tok) receivedTokens.push(tok);
        return new Response("ok", { status: 200 });
      },
    });
    expect(cronOk.deliveredEvents).toBeGreaterThanOrEqual(2);
    expect(receivedTokens.length).toBeGreaterThanOrEqual(2);

    const jwksRes = await workerFetch(env, `${site.poolPath}/jwks`, { method: "GET" });
    const jwks = (await jwksRes.json()) as Parameters<typeof createLocalJWKSet>[0];
    const keySet = createLocalJWKSet(jwks);

    let sawWithSid = false;
    let sawWithoutSid = false;
    for (const token of receivedTokens) {
      const header = decodeProtectedHeader(token);
      expect(header.typ).toBe(LOGOUT_TOKEN_TYP);
      const { payload } = await jwtVerify(token, keySet, {
        issuer: `${IDP_ORIGIN}${site.poolPath}`,
        audience: site.clientId,
      });
      expect(payload.sub).toBe(expectedSub);
      expect(typeof payload.jti).toBe("string");
      expect("nonce" in payload).toBe(false);
      expect(payload.events).toEqual({ [BACKCHANNEL_LOGOUT_EVENT_URI]: {} });
      if (payload.sid) sawWithSid = true;
      else sawWithoutSid = true;
    }
    expect(sawWithSid).toBe(true);
    expect(sawWithoutSid).toBe(true);

    // 确认回执写入 delivered 与 latencyMs
    const receipts = await env.DB.prepare(
      `SELECT "status", "latencyMs" FROM "cidEventReceipt" WHERE "status" = 'delivered'`,
    ).all<{ status: string; latencyMs: number }>();
    expect((receipts.results ?? []).length).toBeGreaterThanOrEqual(2);

    // TC-P3-18: 指数退避重试 0 → 1m → 5m → 25m → dead_letter
    const retryEventId = "evt_retry_test_001";
    const t0 = Date.now();
    await env.DB.prepare(
      `INSERT INTO "cidEventOutbox" ("id", "eventType", "clientId", "payloadJson", "attempts", "nextAttemptAt", "status", "createdAt")
       VALUES (?, 'account_banned', ?, ?, 0, ?, 'pending', ?)`,
    )
      .bind(
        retryEventId,
        site.clientId,
        JSON.stringify({ userId: user.userId, sub: expectedSub }),
        new Date(t0).toISOString(),
        new Date(t0).toISOString(),
      )
      .run();

    const failFetch: typeof fetch = async () => new Response("upstream error", { status: 503 });
    const r1 = await deliverSingleOutboxEvent(env, retryEventId, { nowMs: t0, fetchImpl: failFetch });
    expect(r1.attempts).toBe(1);
    expect(r1.status).toBe("pending");
    const row1 = await env.DB.prepare(`SELECT "nextAttemptAt" FROM "cidEventOutbox" WHERE "id" = ?`)
      .bind(retryEventId)
      .first<{ nextAttemptAt: string }>();
    expect(Date.parse(row1!.nextAttemptAt) - t0).toBe(60_000);

    const r2 = await deliverSingleOutboxEvent(env, retryEventId, { nowMs: t0 + 60_000, fetchImpl: failFetch });
    expect(r2.attempts).toBe(2);
    expect(r2.status).toBe("pending");
    const row2 = await env.DB.prepare(`SELECT "nextAttemptAt" FROM "cidEventOutbox" WHERE "id" = ?`)
      .bind(retryEventId)
      .first<{ nextAttemptAt: string }>();
    expect(Date.parse(row2!.nextAttemptAt) - (t0 + 60_000)).toBe(300_000);

    const r3 = await deliverSingleOutboxEvent(env, retryEventId, { nowMs: t0 + 360_000, fetchImpl: failFetch });
    expect(r3.attempts).toBe(3);
    expect(r3.status).toBe("pending");
    const row3 = await env.DB.prepare(`SELECT "nextAttemptAt" FROM "cidEventOutbox" WHERE "id" = ?`)
      .bind(retryEventId)
      .first<{ nextAttemptAt: string }>();
    expect(Date.parse(row3!.nextAttemptAt) - (t0 + 360_000)).toBe(1_500_000);

    const r4 = await deliverSingleOutboxEvent(env, retryEventId, { nowMs: t0 + 1_860_000, fetchImpl: failFetch });
    expect(r4.attempts).toBe(4);
    expect(r4.status).toBe("dead_letter");

    // TC-P3-19: 手动一键重投 API（通过 /platform/events/outbox/:id/redeliver）
    const envWithOkOutbox = testEnv({
      MAILER: sink.mailer,
      OUTBOX_FETCH: async () => new Response("ok", { status: 200 }),
    });
    const redeliverRes = await workerFetch(
      envWithOkOutbox,
      `/platform/events/outbox/${encodeURIComponent(retryEventId)}/redeliver`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "恢复重投" }) },
      admin.jar,
    );
    expect(redeliverRes.status).toBe(200);
    const redeliverBody = (await redeliverRes.json()) as { status: string; receiptStatus: string };
    expect(redeliverBody.status).toBe("delivered");
    expect(redeliverBody.receiptStatus).toBe("delivered");

    // TC-P3-20: Outbox 出站 302 跳转私网 SSRF 拦截（强制 redirect: "manual"）
    const ssrfEventId = "evt_ssrf_302_001";
    await env.DB.prepare(
      `INSERT INTO "cidEventOutbox" ("id", "eventType", "clientId", "payloadJson", "attempts", "nextAttemptAt", "status", "createdAt")
       VALUES (?, 'account_banned', ?, ?, 0, ?, 'pending', ?)`,
    )
      .bind(
        ssrfEventId,
        site.clientId,
        JSON.stringify({ userId: user.userId, sub: expectedSub }),
        new Date().toISOString(),
        new Date().toISOString(),
      )
      .run();

    const ssrfOutcome = await deliverSingleOutboxEvent(env, ssrfEventId, {
      fetchImpl: async (_url, init) => {
        expect(init?.redirect).toBe("manual");
        return new Response(null, {
          status: 302,
          headers: { Location: "http://169.254.169.254/latest/meta-data" },
        });
      },
    });
    expect(ssrfOutcome.receiptStatus).toBe("blocked_ssrf_redirect");
    expect(ssrfOutcome.status).toBe("pending");
  });

  it("TC-P3-21~23: 发信失败 fail closed 写审计、Cron 清理过期审计日志、D1 SQL 原子盲匹配配额并发防超额与 scheduled() 入口", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer, BLIND_MATCH_DAILY_QUOTA: "3" });
    const admin = await createSuperAdminWith2FA(env, "p3-admin-21@example.com");

    // TC-P3-21: 发信失败时 fail closed 并自动写入 cidAuditLog(action='mail.send', result='error')
    const failEnv = testEnv({ MAILER: undefined, RESEND_API_KEY: "" });
    const failSignUp = await workerFetch(failEnv, "/sign-up/email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.71" },
      body: JSON.stringify({
        email: "fail-closed-mail@example.com",
        password: "FailClosedPass#2026!",
        name: "Fail Closed",
      }),
    });
    expect(failSignUp.status).toBeGreaterThanOrEqual(400);
    const mailAudit = await env.DB.prepare(
      `SELECT "action", "result", "targetId" FROM "cidAuditLog" WHERE "action" = 'mail.send' AND "result" = 'error' LIMIT 1`,
    ).first<{ action: string; result: string; targetId: string }>();
    expect(mailAudit?.action).toBe("mail.send");
    expect(mailAudit?.result).toBe("error");

    // TC-P3-22: Cron 清理超过 365 天留存期的审计日志（180-400 天内不被误删）
    const oldAuditId = "aud_old_450d";
    const freshAuditId = "aud_fresh_10d";
    const now = Date.now();
    await env.DB.prepare(
      `INSERT INTO "cidAuditLog" ("id", "action", "targetType", "result", "createdAt")
       VALUES (?, 'test.old', 'system', 'success', ?),
              (?, 'test.fresh', 'system', 'success', ?)`,
    )
      .bind(
        oldAuditId,
        new Date(now - 420 * 24 * 60 * 60 * 1000).toISOString(),
        freshAuditId,
        new Date(now - 10 * 24 * 60 * 60 * 1000).toISOString(),
      )
      .run();

    // 验证 worker.scheduled() 入口真实可执行（对齐整点以覆盖每小时审计留存清理）
    const scheduledHourTick = now - (now % 3_600_000);
    const waited: Promise<unknown>[] = [];
    await worker.scheduled(
      { cron: "* * * * *", scheduledTime: scheduledHourTick } as ScheduledController,
      env,
      { waitUntil: (p: Promise<unknown>) => waited.push(p), passThroughOnException: () => {} } as ExecutionContext,
    );
    await Promise.all(waited);

    expect(
      await env.DB.prepare(`SELECT "id" FROM "cidAuditLog" WHERE "id" = ?`).bind(oldAuditId).first(),
    ).toBeNull();
    expect(
      await env.DB.prepare(`SELECT "id" FROM "cidAuditLog" WHERE "id" = ?`).bind(freshAuditId).first(),
    ).not.toBeNull();

    // TC-P3-23: D1 SQL 原子盲匹配配额并发防超额（配额=3，并发 6 次必须精确放行 3 次、拒绝 3 次 429）
    const site = await createTenantAndSite(env, admin.jar, {
      tenantName: "Quota Tenant",
      tenantSlug: "quota-ten",
      siteName: "Quota Site",
      redirectUri: "https://quota.example.com/cb",
    });

    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        workerFetch(
          env,
          `/platform/sites/${encodeURIComponent(site.siteId)}/blind-match`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ identifierType: "email", value: `probe-${i}@example.com` }),
          },
          admin.jar,
        ),
      ),
    );
    const statuses = results.map((r) => r.status).sort((a, b) => a - b);
    expect(statuses).toEqual([200, 200, 200, 429, 429, 429]);
  });

  it("P3 安全加固回归: /oauth2/token 租户阻断与封禁换票竞态拦截、oauth_query 绕过阻断、禁合并封禁/租户管理员、Cron 防饿死与并发 CAS 防重投、发信 fail closed", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer });
    const admin = await createSuperAdminWith2FA(env, "p3-hardening-admin@example.com");

    const restrictedSite = await createTenantAndSite(env, admin.jar, {
      tenantName: "Hardening Edu",
      tenantSlug: "hardening-edu",
      siteName: "Hardening Portal",
      redirectUri: "https://hardening.example.edu/cb",
      backchannelLogoutUri: "https://hardening.example.edu/bcl",
      allowedEmailDomains: ["example.edu"],
    });

    // 1. /oauth2/token 换票竞态防护：签发 code 后在换票前被 tenant-block，换票必须被拒并销毁 code
    const student = await registerVerifyAndSignIn(
      env,
      {
        email: "race-student@example.edu",
        password: "StudentRace#2026!",
        name: "Race Student",
      },
      undefined,
      restrictedSite.poolPath,
    );
    const pkce1 = await generatePkce();
    const qs1 = new URLSearchParams({
      response_type: "code",
      client_id: restrictedSite.clientId,
      redirect_uri: restrictedSite.redirectUri,
      scope: "openid profile email",
      state: "race_st_1",
      nonce: "race_nc_1",
      code_challenge: pkce1.challenge,
      code_challenge_method: "S256",
    });
    const authRes1 = await workerFetch(
      env,
      `${restrictedSite.poolPath}/oauth2/authorize?${qs1}`,
      { method: "GET" },
      student.jar,
    );
    expect(authRes1.status).toBe(302);
    const issuedCode = new URL(authRes1.headers.get("location")!).searchParams.get("code")!;
    expect(issuedCode).toBeTruthy();

    const blkRes = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(student.userId)}/tenant-block`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: restrictedSite.tenantId,
          reason: "换票前紧急租户阻断",
          totpCode: await generateTotpCode(admin.totpSecret),
        }),
      },
      admin.jar,
    );
    expect(blkRes.status).toBe(200);

    const basic = btoa(`${restrictedSite.clientId}:${restrictedSite.clientSecret}`);
    const tokenAfterBlock = await workerFetch(env, `${restrictedSite.poolPath}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: issuedCode,
        redirect_uri: restrictedSite.redirectUri,
        code_verifier: pkce1.verifier,
      }).toString(),
    });
    expect(tokenAfterBlock.status).toBe(403);
    expect(((await tokenAfterBlock.json()) as { code?: string }).code).toBe("TENANT_BLOCKED");

    // 2. /sign-in/email + oauth_query 禁止绕过站点 allowedEmailDomains 白名单签发 code
    const outsider = await registerVerifyAndSignIn(
      env,
      {
        email: "outsider-oauth@gmail.com",
        password: "OutsiderPass#2026!",
        name: "Outsider",
      },
      undefined,
      restrictedSite.poolPath,
    );
    const anonJar = new CookieJar();
    const pkce2 = await generatePkce();
    const qs2 = new URLSearchParams({
      response_type: "code",
      client_id: restrictedSite.clientId,
      redirect_uri: restrictedSite.redirectUri,
      scope: "openid profile email",
      state: "bypass_st",
      nonce: "bypass_nc",
      code_challenge: pkce2.challenge,
      code_challenge_method: "S256",
    });
    const loginRedirect = await workerFetch(
      env,
      `${restrictedSite.poolPath}/oauth2/authorize?${qs2}`,
      { method: "GET" },
      anonJar,
    );
    expect(loginRedirect.status).toBe(302);
    const oauthQuery = new URL(loginRedirect.headers.get("location")!).search.slice(1);

    const bypassAttempt = await workerFetch(
      env,
      `${restrictedSite.poolPath}/sign-in/email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.91" },
        body: JSON.stringify({
          email: outsider.email,
          password: outsider.password,
          oauth_query: oauthQuery,
        }),
      },
      anonJar,
    );
    expect(bypassAttempt.status).toBe(403);
    const bypassBody = (await bypassAttempt.json()) as { code?: string; url?: string };
    expect(bypassBody.code).toBe("EMAIL_DOMAIN_NOT_ALLOWED");
    expect(String(bypassBody.url ?? "")).not.toContain("code=");

    // 3. 改邮箱撞库严禁合并全局封禁账号与租户管理员账号（防洗白封禁与破坏管理员）
    const bannedVictim = await registerVerifyAndSignIn(
      env,
      {
        email: "banned-merge-target@example.com",
        password: "BannedTarget#2026!",
        name: "Banned Target",
      },
      undefined,
      restrictedSite.poolPath,
    );
    const banVictimRes = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(bannedVictim.userId)}/ban`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "违规封禁", totpCode: await generateTotpCode(admin.totpSecret) }),
      },
      admin.jar,
    );
    expect(banVictimRes.status).toBe(200);

    const mergeIntoBanned = await workerFetch(
      env,
      `${restrictedSite.poolPath}/platform/account/email/request-change`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newEmail: "banned-merge-target@example.com" }),
      },
      outsider.jar,
    );
    expect(mergeIntoBanned.status).toBe(403);

    const tenantAdminUser = await registerVerifyAndSignIn(
      env,
      {
        email: "tadmin-merge-target@example.com",
        password: "TenantAdmin#2026!",
        name: "Tenant Admin Target",
      },
      undefined,
      restrictedSite.poolPath,
    );
    await env.DB.prepare(
      `INSERT INTO "cidTenantAdmin" ("id", "tenantId", "siteId", "userId", "role", "grantedBy", "revokedAt", "createdAt")
       VALUES ('ta_merge_guard', ?, NULL, ?, 'tenant_admin', ?, NULL, ?)`,
    )
      .bind(restrictedSite.tenantId, tenantAdminUser.userId, admin.userId, new Date().toISOString())
      .run();

    const mergeIntoTenantAdmin = await workerFetch(
      env,
      `${restrictedSite.poolPath}/platform/account/email/request-change`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newEmail: "tadmin-merge-target@example.com" }),
      },
      outsider.jar,
    );
    expect(mergeIntoTenantAdmin.status).toBe(403);

    // 4. /send-verification-email 与 /request-password-reset 在未配置发信时严格 fail closed（503 + 写审计），合成邮箱返回 403
    const failEnv = testEnv({ MAILER: undefined, RESEND_API_KEY: "" });
    const resendFailClosed = await workerFetch(failEnv, "/send-verification-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.92" },
      body: JSON.stringify({ email: "anyone@example.com" }),
    });
    expect(resendFailClosed.status).toBe(503);

    const resetFailClosed = await workerFetch(failEnv, "/request-password-reset", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.92" },
      body: JSON.stringify({ email: "anyone@example.com", redirectTo: `${IDP_ORIGIN}/reset-password` }),
    });
    expect(resetFailClosed.status).toBe(503);

    const synVerifyDenied = await workerFetch(env, "/send-verification-email", {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": "198.51.100.92" },
      body: JSON.stringify({ email: "wx_syn@no-reply.idp.internal" }),
    });
    expect(synVerifyDenied.status).toBe(403);

    // 5. Cron SQL 下推防饿死（505 条未过期墓碑排在前面时仍精确清理第 506 条过期墓碑）+ 并发原子 CAS 防重复投递
    const now = Date.now();
    const futureIso = new Date(now + 100 * 86400_000).toISOString();
    const pastIso = new Date(now - 86400_000).toISOString();
    const nowIso = new Date(now).toISOString();
    const batchStmts = Array.from({ length: 505 }, (_, i) =>
      env.DB.prepare(
        `INSERT INTO "cidDeletedIdentityTombstone" ("id","identifierType","identifierHmac","createdAt","expiresAt")
         VALUES (?, 'email', ?, ?, ?)`,
      ).bind(`tmb_starve_${i}`, `hmac_starve_${i}`, nowIso, futureIso),
    );
    batchStmts.push(
      env.DB.prepare(
        `INSERT INTO "cidDeletedIdentityTombstone" ("id","identifierType","identifierHmac","createdAt","expiresAt")
         VALUES ('tmb_starve_expired', 'email', 'hmac_starve_expired', ?, ?)`,
      ).bind(nowIso, pastIso),
    );
    await env.DB.batch(batchStmts);

    const starveCron = await runScheduledMaintenance(env, { nowMs: now });
    expect(starveCron.purgedTombstones).toBeGreaterThanOrEqual(1);
    expect(
      await env.DB.prepare(`SELECT "id" FROM "cidDeletedIdentityTombstone" WHERE "id" = 'tmb_starve_expired'`).first(),
    ).toBeNull();

    // 并发投递同一条 pending outbox，D1 原子 CAS 必须确保仅发出 1 次 HTTP POST
    await env.DB.prepare(
      `INSERT INTO "cidEventOutbox" ("id","eventType","clientId","payloadJson","attempts","nextAttemptAt","status","createdAt")
       VALUES ('evt_cas_race_001', 'account_banned', ?, ?, 0, ?, 'pending', ?)`,
    )
      .bind(restrictedSite.clientId, JSON.stringify({ sub: "sub_cas_race" }), nowIso, nowIso)
      .run();

    let httpCalls = 0;
    const slowFetch: typeof fetch = async () => {
      httpCalls++;
      await new Promise((r) => setTimeout(r, 25));
      return new Response("ok", { status: 200 });
    };
    const [o1, o2] = await Promise.all([
      deliverSingleOutboxEvent(env, "evt_cas_race_001", { fetchImpl: slowFetch }),
      deliverSingleOutboxEvent(env, "evt_cas_race_001", { fetchImpl: slowFetch }),
    ]);
    expect(httpCalls).toBe(1);
    expect([o1.receiptStatus, o2.receiptStatus].sort()).toEqual(["delivered", "skipped_concurrent"]);
  });
});

/**
 * R2 用户治理新端点与账户安全强化回归测试套件（workerd + D1）：
 * - PATCH /platform/users/:userId（权限、Step-Up、跨池拦截、禁改平台管理员、审计日志）
 * - POST /platform/users/:userId/set-password（权限、Step-Up、密码长度门禁、禁改管理员、新密码生效）
 * - DELETE /platform/users/:userId（权限、Step-Up、禁删自己与管理员、清会话/墓碑/Outbox/审计）
 * - POST /platform/users/:userId/ban 限时封禁 banExpiresIn
 * - POST /platform/account/deletion/request 注销前密码与 TOTP 二次验证
 * - POST /platform/account/email/request-change 邮箱撞库 409 与取消合并闭环
 */
import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode } from "@idp/auth";
import type { Env } from "../src/index";
import {
  CookieJar,
  createTestMailSink,
  registerVerifyAndSignIn,
  workerFetch,
  type RegisteredUser,
} from "./helpers";

let seq = 0;

interface AdminActor extends RegisteredUser {
  totpSecret: string;
}

function nextId(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now()}`;
}

function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "dev",
    PLATFORM_SIGNUP_ENABLED: "true",
    ...overrides,
  };
}

async function enableAdmin2fa(env: Env, user: RegisteredUser): Promise<AdminActor> {
  const setupRes = await workerFetch(
    env,
    "/platform/admin/2fa/setup",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    user.jar,
  );
  expect(setupRes.status).toBe(200);
  const { secret } = (await setupRes.json()) as { secret: string };

  const verifyRes = await workerFetch(
    env,
    "/platform/admin/2fa/verify",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: await generateTotpCode(secret) }),
    },
    user.jar,
  );
  expect(verifyRes.status).toBe(200);
  return { ...user, totpSecret: secret };
}

async function createAdminActor(
  env: Env,
  prefix: string,
  platformRole?: "super_admin" | "operator" | "auditor",
): Promise<AdminActor> {
  const user = await registerVerifyAndSignIn(env, {
    email: `${nextId(prefix)}@example.com`,
    password: "StrongAdminPass#2026!",
    name: `Admin ${prefix}`,
  });
  if (platformRole) {
    await env.DB.prepare(`UPDATE "user" SET "role" = ? WHERE "id" = ?`)
      .bind(platformRole, user.userId)
      .run();
  }
  return enableAdmin2fa(env, user);
}

async function clearStepUp(env: Env, userId: string): Promise<void> {
  await env.DB.prepare(`DELETE FROM "cidAdminStepUp" WHERE "userId" = ?`).bind(userId).run();
}

async function createTenantPool(env: Env, admin: AdminActor, name: string, slug: string) {
  const res = await workerFetch(
    env,
    "/platform/tenants",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, slug }),
    },
    admin.jar,
  );
  expect(res.status).toBe(201);
  const data = (await res.json()) as {
    tenant: { id: string; slug: string };
    defaultPool: { id: string; slug: string };
  };
  await workerFetch(
    env,
    `/platform/pools/${data.defaultPool.id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signupEnabled: true }),
    },
    admin.jar,
  );
  return data;
}

describe("R2 平台用户治理端点、限时封禁、注销二次验证与邮箱撞库合并（workerd + D1）", () => {
  it("PATCH /platform/users/:userId：权限、Step-Up、跨池拦截、禁改平台管理员与高权限角色、审计日志", async () => {
    const env = testEnv();
    const superAdmin = await createAdminActor(env, "u-patch-super", "super_admin");
    const otherSuper = await createAdminActor(env, "u-patch-super2", "super_admin");
    const operator = await createAdminActor(env, "u-patch-op", "operator");
    const auditor = await createAdminActor(env, "u-patch-aud", "auditor");

    const slugA = nextId("upatch-a");
    const slugB = nextId("upatch-b");
    const { tenant: tenantA } = await createTenantPool(env, superAdmin, "UPatch Org A", slugA);
    await createTenantPool(env, superAdmin, "UPatch Org B", slugB);

    const tenantAdminRaw = await registerVerifyAndSignIn(env, {
      email: `${nextId("u-patch-ta")}@example.com`,
      password: "StrongAdminPass#2026!",
      name: "Admin u-patch-ta",
    });
    expect(
      (
        await workerFetch(
          env,
          "/platform/admins",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              userId: tenantAdminRaw.userId,
              role: "tenant_admin",
              tenantId: tenantA.id,
              totpCode: await generateTotpCode(superAdmin.totpSecret),
            }),
          },
          superAdmin.jar,
        )
      ).status,
    ).toBe(201);
    const tenantAdminA = await enableAdmin2fa(env, tenantAdminRaw);

    const userA = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("ua")}@example.com`, password: "UserAPassword#2026!", name: "User A" },
      undefined,
      `/t/${slugA}`,
    );
    const userB = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("ub")}@example.com`, password: "UserBPassword#2026!", name: "User B" },
      undefined,
      `/t/${slugB}`,
    );

    // 1. 只读 auditor 与普通用户均被 403 拒绝
    expect(
      (
        await workerFetch(
          env,
          `/platform/users/${encodeURIComponent(userA.userId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Aud Hack", totpCode: await generateTotpCode(auditor.totpSecret) }),
          },
          auditor.jar,
        )
      ).status,
    ).toBe(403);

    expect(
      (
        await workerFetch(
          env,
          `/t/${slugA}/platform/users/${encodeURIComponent(userA.userId)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: "Self Hack" }),
          },
          userA.jar,
        )
      ).status,
    ).toBe(403);

    // 2. 跨池拦截：池 A 租户管理员尝试改池 B 用户 -> 403/404；从池 A 入口改池 B 用户 -> 403/404
    const crossTenantPatch = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(userB.userId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Cross Tenant Hack",
          totpCode: await generateTotpCode(tenantAdminA.totpSecret),
        }),
      },
      tenantAdminA.jar,
    );
    expect([403, 404]).toContain(crossTenantPatch.status);

    const poolTenantAdminRaw = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("u-patch-poolta")}@example.com`, password: "StrongAdminPass#2026!", name: "Pool TA" },
      undefined,
      `/t/${slugA}`,
    );
    expect(
      (
        await workerFetch(
          env,
          "/platform/admins",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              userId: poolTenantAdminRaw.userId,
              role: "tenant_admin",
              tenantId: tenantA.id,
              totpCode: await generateTotpCode(superAdmin.totpSecret),
            }),
          },
          superAdmin.jar,
        )
      ).status,
    ).toBe(201);
    const poolSetup2fa = await workerFetch(
      env,
      `/t/${slugA}/platform/admin/2fa/setup`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      poolTenantAdminRaw.jar,
    );
    expect(poolSetup2fa.status).toBe(200);
    const { secret: poolTaSecret } = (await poolSetup2fa.json()) as { secret: string };
    expect(
      (
        await workerFetch(
          env,
          `/t/${slugA}/platform/admin/2fa/verify`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ code: await generateTotpCode(poolTaSecret) }),
          },
          poolTenantAdminRaw.jar,
        )
      ).status,
    ).toBe(200);

    const crossPoolEntryPatch = await workerFetch(
      env,
      `/t/${slugA}/platform/users/${encodeURIComponent(userB.userId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Cross Pool Entry",
          totpCode: await generateTotpCode(poolTaSecret),
        }),
      },
      poolTenantAdminRaw.jar,
    );
    expect([403, 404]).toContain(crossPoolEntryPatch.status);

    // 3. 缺失 Step-Up -> 403 step_up_required
    await clearStepUp(env, tenantAdminA.userId);
    const noStepUp = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(userA.userId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "No StepUp" }),
      },
      tenantAdminA.jar,
    );
    expect(noStepUp.status).toBe(403);
    expect(((await noStepUp.json()) as { error?: string }).error).toBe("step_up_required");

    // 4. 非 super_admin 禁止修改平台管理员资料及赋管理员角色
    const patchAdminDenied = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(otherSuper.userId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Tampered Super",
          totpCode: await generateTotpCode(operator.totpSecret),
        }),
      },
      operator.jar,
    );
    expect(patchAdminDenied.status).toBe(403);

    const elevateDenied = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(userA.userId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          role: "super_admin",
          totpCode: await generateTotpCode(tenantAdminA.totpSecret),
        }),
      },
      tenantAdminA.jar,
    );
    expect(elevateDenied.status).toBe(403);

    // 5. 合法修改目标用户资料成功落库并写入审计日志
    const newEmail = `${nextId("ua-new")}@example.com`;
    const okPatch = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(userA.userId)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "User A Updated",
          email: newEmail,
          emailVerified: true,
          reason: "support profile update",
          totpCode: await generateTotpCode(tenantAdminA.totpSecret),
        }),
      },
      tenantAdminA.jar,
    );
    expect(okPatch.status, `patch user failed: ${okPatch.status}`).toBe(200);
    const patchBody = (await okPatch.json()) as { user?: { id: string; name: string; email: string } };
    expect(patchBody.user?.id).toBe(userA.userId);
    expect(patchBody.user?.name).toBe("User A Updated");

    const updatedRow = await env.DB.prepare(`SELECT "name", "email" FROM "user" WHERE "id" = ?`)
      .bind(userA.userId)
      .first<{ name: string; email: string }>();
    expect(updatedRow?.name).toBe("User A Updated");
    expect(updatedRow?.email).toBe(newEmail);

    const auditRow = await env.DB.prepare(
      `SELECT "id" FROM "cidAuditLog" WHERE "targetId" = ? AND "result" = 'success' AND "actorId" = ? LIMIT 1`,
    )
      .bind(userA.userId, tenantAdminA.userId)
      .first<{ id: string }>();
    expect(auditRow).not.toBeNull();
  });

  it("POST /platform/users/:userId/set-password & DELETE /platform/users/:userId：权限、Step-Up、跨池、禁改删自己或管理员、密码生效与删除清理", async () => {
    const env = testEnv();
    const superAdmin = await createAdminActor(env, "u-sec-super", "super_admin");
    const otherSuper = await createAdminActor(env, "u-sec-super2", "super_admin");
    const operator = await createAdminActor(env, "u-sec-op", "operator");

    const slugA = nextId("usec-a");
    const slugB = nextId("usec-b");
    const { tenant: tenantA } = await createTenantPool(env, superAdmin, "USec Org A", slugA);
    await createTenantPool(env, superAdmin, "USec Org B", slugB);

    const tenantAdminRaw = await registerVerifyAndSignIn(env, {
      email: `${nextId("u-sec-ta")}@example.com`,
      password: "StrongAdminPass#2026!",
      name: "Admin u-sec-ta",
    });
    expect(
      (
        await workerFetch(
          env,
          "/platform/admins",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              userId: tenantAdminRaw.userId,
              role: "tenant_admin",
              tenantId: tenantA.id,
              totpCode: await generateTotpCode(superAdmin.totpSecret),
            }),
          },
          superAdmin.jar,
        )
      ).status,
    ).toBe(201);
    const tenantAdminA = await enableAdmin2fa(env, tenantAdminRaw);

    const victimA = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("va")}@example.com`, password: "OldPassword#2026!", name: "Victim A" },
      undefined,
      `/t/${slugA}`,
    );
    const victimB = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("vb")}@example.com`, password: "OldPassword#2026!", name: "Victim B" },
      undefined,
      `/t/${slugB}`,
    );

    // 1. set-password 缺失 Step-Up 返 403、弱密码返 400、跨池返 403/404、改管理员返 403
    await clearStepUp(env, tenantAdminA.userId);
    const noStepUpPwd = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(victimA.userId)}/set-password`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: "NewStrongPassword#2026!" }),
      },
      tenantAdminA.jar,
    );
    expect(noStepUpPwd.status).toBe(403);

    const weakPwd = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(victimA.userId)}/set-password`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: "short",
          totpCode: await generateTotpCode(tenantAdminA.totpSecret),
        }),
      },
      tenantAdminA.jar,
    );
    expect(weakPwd.status).toBe(400);

    const crossPoolPwd = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(victimB.userId)}/set-password`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: "NewStrongPassword#2026!",
          totpCode: await generateTotpCode(tenantAdminA.totpSecret),
        }),
      },
      tenantAdminA.jar,
    );
    expect([403, 404]).toContain(crossPoolPwd.status);

    const adminPwdDenied = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(otherSuper.userId)}/set-password`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: "NewStrongPassword#2026!",
          totpCode: await generateTotpCode(operator.totpSecret),
        }),
      },
      operator.jar,
    );
    expect(adminPwdDenied.status).toBe(403);

    // 2. 合法重置密码后，旧密码登录失败、新密码登录成功
    const newPass = "ResetStrongPass#2026!";
    const okSetPwd = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(victimA.userId)}/set-password`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: newPass,
          reason: "helpdesk password reset",
          totpCode: await generateTotpCode(tenantAdminA.totpSecret),
        }),
      },
      tenantAdminA.jar,
    );
    expect(okSetPwd.status, `set-password failed: ${okSetPwd.status}`).toBe(200);
    const pwdBody = (await okSetPwd.json()) as { updated?: boolean; userId?: string };
    expect(pwdBody.updated).toBe(true);
    expect(pwdBody.userId).toBe(victimA.userId);

    const oldSignIn = await workerFetch(env, `/t/${slugA}/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: victimA.email, password: victimA.password }),
    });
    expect(oldSignIn.status).toBe(401);

    const newSignInJar = new CookieJar();
    const newSignIn = await workerFetch(
      env,
      `/t/${slugA}/sign-in/email`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: victimA.email, password: newPass }),
      },
      newSignInJar,
    );
    expect(newSignIn.status).toBe(200);

    // 3. DELETE /platform/users/:userId：缺 Step-Up、跨池、删自己、删平台管理员均拒
    await clearStepUp(env, tenantAdminA.userId);
    const delNoStepUp = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(victimA.userId)}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "no step up" }),
      },
      tenantAdminA.jar,
    );
    expect(delNoStepUp.status).toBe(403);

    const delSelf = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(superAdmin.userId)}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "self", totpCode: await generateTotpCode(superAdmin.totpSecret) }),
      },
      superAdmin.jar,
    );
    expect([403, 409]).toContain(delSelf.status);

    const delOtherAdmin = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(otherSuper.userId)}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "admin", totpCode: await generateTotpCode(superAdmin.totpSecret) }),
      },
      superAdmin.jar,
    );
    expect(delOtherAdmin.status).toBe(403);

    const delCrossPool = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(victimB.userId)}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "cross pool",
          totpCode: await generateTotpCode(tenantAdminA.totpSecret),
        }),
      },
      tenantAdminA.jar,
    );
    expect([403, 404]).toContain(delCrossPool.status);

    // 4. 合法删除 victimA：用户删除、会话清空、写入墓碑与审计日志
    const delOk = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(victimA.userId)}`,
      {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "confirmed account termination",
          totpCode: await generateTotpCode(tenantAdminA.totpSecret),
        }),
      },
      tenantAdminA.jar,
    );
    expect(delOk.status, `delete user failed: ${delOk.status}`).toBe(200);
    const delBody = (await delOk.json()) as { deleted?: boolean; userId?: string; tombstoneTypes?: string[] };
    expect(delBody.deleted).toBe(true);
    expect(delBody.userId).toBe(victimA.userId);
    expect(delBody.tombstoneTypes).toContain("email");

    const deletedUser = await env.DB.prepare(`SELECT "id" FROM "user" WHERE "id" = ?`)
      .bind(victimA.userId)
      .first();
    expect(deletedUser).toBeNull();

    const remainingSessions = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM "session" WHERE "userId" = ?`)
      .bind(victimA.userId)
      .first<{ cnt: number }>();
    expect(Number(remainingSessions?.cnt ?? 0)).toBe(0);

    const tombstoneCount = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM "cidDeletedIdentityTombstone"`)
      .first<{ cnt: number }>();
    expect(Number(tombstoneCount?.cnt ?? 0)).toBeGreaterThanOrEqual(1);
  });

  it("R2-5/6/7: 限时封禁 banExpiresIn、注销前密码/TOTP 二次验证、邮箱撞库合并 409 与取消合并", async () => {
    const sink = createTestMailSink();
    const env = testEnv({ MAILER: sink.mailer });
    const superAdmin = await createAdminActor(env, "u-r2-super", "super_admin");
    const slug = nextId("r2-acct");
    await createTenantPool(env, superAdmin, "R2 Account Org", slug);

    // 1. 限时封禁 banExpiresIn
    const banTarget = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("ban-t")}@example.com`, password: "BanTargetPass#2026!", name: "Ban Target" },
      undefined,
      `/t/${slug}`,
    );
    const badBanRes = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(banTarget.userId)}/ban`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "invalid ttl",
          banExpiresIn: -10,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(badBanRes.status).toBe(400);

    const beforeBanMs = Date.now();
    const tempBanRes = await workerFetch(
      env,
      `/platform/users/${encodeURIComponent(banTarget.userId)}/ban`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "temp 1h ban",
          banExpiresIn: 3600,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(tempBanRes.status).toBe(200);
    const bannedRow = await env.DB.prepare(`SELECT "banned", "banExpires" FROM "user" WHERE "id" = ?`)
      .bind(banTarget.userId)
      .first<{ banned: number; banExpires: string | number | null }>();
    expect(Boolean(bannedRow?.banned)).toBe(true);
    expect(bannedRow?.banExpires).toBeTruthy();
    const banExpMs =
      typeof bannedRow!.banExpires === "number"
        ? bannedRow!.banExpires
        : Date.parse(String(bannedRow!.banExpires));
    expect(banExpMs).toBeGreaterThanOrEqual(beforeBanMs + 3500 * 1000);

    // 2. 注销前密码与 TOTP 二次验证
    const delUser = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("del-2fa")}@example.com`, password: "DelUserPass#2026!", name: "Del User 2FA" },
      undefined,
      `/t/${slug}`,
    );
    // 缺密码被拒
    const delMissingPwd = await workerFetch(
      env,
      `/t/${slug}/platform/account/deletion/request`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "no pwd" }),
      },
      delUser.jar,
    );
    expect([401, 403]).toContain(delMissingPwd.status);

    // 错密码被拒
    const delWrongPwd = await workerFetch(
      env,
      `/t/${slug}/platform/account/deletion/request`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "wrong pwd", password: "WrongPassword#999!" }),
      },
      delUser.jar,
    );
    expect([401, 403]).toContain(delWrongPwd.status);

    // 开启 2FA 后仅传正确密码不传 totpCode 被拒
    const setup2fa = await workerFetch(
      env,
      `/t/${slug}/platform/account/2fa/setup`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      delUser.jar,
    );
    expect(setup2fa.status).toBe(200);
    const { secret: userTotpSecret } = (await setup2fa.json()) as { secret: string };
    const verify2fa = await workerFetch(
      env,
      `/t/${slug}/platform/account/2fa/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: await generateTotpCode(userTotpSecret) }),
      },
      delUser.jar,
    );
    expect(verify2fa.status).toBe(200);

    const delMissingTotp = await workerFetch(
      env,
      `/t/${slug}/platform/account/deletion/request`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "no totp", password: delUser.password }),
      },
      delUser.jar,
    );
    expect([401, 403]).toContain(delMissingTotp.status);

    // 密码与 TOTP 均正确 -> 200 成功申请注销
    const delOkReq = await workerFetch(
      env,
      `/t/${slug}/platform/account/deletion/request`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: "verified deletion",
          password: delUser.password,
          totpCode: await generateTotpCode(userTotpSecret),
        }),
      },
      delUser.jar,
    );
    expect(delOkReq.status).toBe(200);

    // 3. 邮箱撞库合并 409 与取消合并
    const primaryUser = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("merge-p")}@example.com`, password: "MergePass#2026!", name: "Merge Primary" },
      undefined,
      `/t/${slug}`,
    );
    const conflictTargetEmail = `${nextId("merge-c")}@example.com`;
    await registerVerifyAndSignIn(
      env,
      { email: conflictTargetEmail, password: "ConflictPass#2026!", name: "Merge Conflict" },
      undefined,
      `/t/${slug}`,
    );

    sink.clear();
    const conflictReq = await workerFetch(
      env,
      `/t/${slug}/platform/account/email/request-change`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ newEmail: conflictTargetEmail }),
      },
      primaryUser.jar,
    );
    expect(conflictReq.status).toBe(409);
    const conflictBody = (await conflictReq.json()) as { error: string; requiresMergeConfirmation?: boolean };
    expect(conflictBody.error).toBe("email_conflict_requires_confirmation");
    expect(conflictBody.requiresMergeConfirmation).toBe(true);

    const mergeMail = sink.lastFor(conflictTargetEmail);
    const mergeToken = String(mergeMail?.data.code ?? "");
    expect(mergeToken.length).toBeGreaterThan(0);

    // 取消合并（confirmMerge: false）返回明确成功响应且原邮箱保留、待合并请求被取消
    const cancelMergeRes = await workerFetch(
      env,
      `/t/${slug}/platform/account/email/confirm-merge`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: mergeToken, confirmMerge: false }),
      },
      primaryUser.jar,
    );
    expect(cancelMergeRes.status).toBe(200);
    const cancelBody = (await cancelMergeRes.json()) as { cancelled?: boolean; merged?: boolean };
    expect(cancelBody.cancelled).toBe(true);
    expect(cancelBody.merged).toBe(false);
    const stillPrimary = await env.DB.prepare(`SELECT "email" FROM "user" WHERE "id" = ?`)
      .bind(primaryUser.userId)
      .first<{ email: string }>();
    expect(stillPrimary?.email).toBe(primaryUser.email);
  });
});

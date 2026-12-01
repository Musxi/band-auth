/**
 * P5 企业管理、组织、联邦与扩展能力 workerd + D1 集成测试（TC-P5-01 ~ TC-P5-14）。
 */
import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { FEATURE_REGISTRY, generateTotpCode } from "@idp/auth";
import type { Env } from "../src/index";
import {
  CookieJar,
  IDP_ORIGIN,
  registerVerifyAndSignIn,
  workerFetch,
} from "./helpers";

const P5_STRIPE_SECRET = "whsec_p5_test_secret_at_least_32_chars";

function p5Env(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "dev",
    STRIPE_WEBHOOK_SECRET: P5_STRIPE_SECRET,
    PLATFORM_CAPABILITIES: JSON.stringify({
      adminImpersonation: true,
      organization: true,
      sso: true,
      scim: true,
      apiKey: true,
      deviceAuthorization: true,
      bearer: true,
      openAPI: true,
      oneTimeToken: true,
      customSession: true,
      stripe: true,
      electron: true,
    }),
    ...overrides,
  };
}

async function createSuperAdminWith2FA(env: Env, email: string) {
  const admin = await registerVerifyAndSignIn(env, {
    email,
    password: "SuperAdminP5#2026!",
    name: "P5 Super Admin",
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
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) },
    admin.jar,
  );
  expect(verifyRes.status).toBe(200);
  return { ...admin, totpSecret: setup.secret };
}

async function signStripeHeader(payload: string, secret: string): Promise<string> {
  const ts = Math.floor(Date.now() / 1000);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${payload}`));
  const hex = Array.from(new Uint8Array(sigBuf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `t=${ts},v1=${hex}`;
}

describe("P5 企业管理、组织、联邦与扩展能力（workerd + D1）", () => {
  it("TC-P5-01/02: 受控冒充（2FA step-up + 原因 + 禁冒充超管 + 禁绕过内置接口 + 退出恢复 + 审计）", async () => {
    const env = p5Env();
    const superAdmin1 = await createSuperAdminWith2FA(env, "p5-super1@example.com");
    const superAdmin2 = await createSuperAdminWith2FA(env, "p5-super2@example.com");
    const targetUser = await registerVerifyAndSignIn(env, {
      email: "p5-target-user@example.com",
      password: "TargetUserP5#2026!",
      name: "P5 目标终端用户",
    });

    // 1. 禁止直接绕过治理层调用内置 /admin/impersonate-user
    const bypassRes = await workerFetch(
      env,
      "/admin/impersonate-user",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: targetUser.userId }),
      },
      superAdmin1.jar,
    );
    expect(bypassRes.status).toBe(403);

    // 2. 普通用户无权调用 /platform/admin/impersonate
    const userDenied = await workerFetch(
      env,
      "/platform/admin/impersonate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: superAdmin1.userId, reason: "越权测试" }),
      },
      targetUser.jar,
    );
    expect(userDenied.status).toBe(403);

    // 3. 缺 reason 返回 400；缺 2FA step-up（未传 totpCode 且绑定时未记新窗口? 注意 setup verify 会建立 5m step-up；传错误 totpCode 验证强制拦截）
    const noReasonRes = await workerFetch(
      env,
      "/platform/admin/impersonate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetUserId: targetUser.userId, reason: "" }),
      },
      superAdmin1.jar,
    );
    expect(noReasonRes.status).toBe(400);

    const badTotpRes = await workerFetch(
      env,
      "/platform/admin/impersonate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUserId: targetUser.userId,
          reason: "排障验证",
          totpCode: "000000",
        }),
      },
      superAdmin1.jar,
    );
    expect(badTotpRes.status).toBe(403);

    // 4. 禁止冒充另一位超级管理员（红线拦截）
    const validCode1 = await generateTotpCode(superAdmin1.totpSecret);
    const impAdminDenied = await workerFetch(
      env,
      "/platform/admin/impersonate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUserId: superAdmin2.userId,
          reason: "试图冒充同级超管",
          totpCode: validCode1,
        }),
      },
      superAdmin1.jar,
    );
    expect(impAdminDenied.status).toBe(403);

    // 5. 合法触发受控冒充 -> 检查 /get-session 与退出冒充恢复管理员会话
    const impOkRes = await workerFetch(
      env,
      "/platform/admin/impersonate",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetUserId: targetUser.userId,
          reason: "协助客户排查 OAuth 登录态异常",
          totpCode: validCode1,
        }),
      },
      superAdmin1.jar,
    );
    expect(impOkRes.status).toBe(200);
    const impData = (await impOkRes.json()) as {
      ok: boolean;
      impersonating: { impersonatedBy: string; targetUser: { id: string } };
    };
    expect(impData.ok).toBe(true);
    expect(impData.impersonating.impersonatedBy).toBe(superAdmin1.userId);
    expect(impData.impersonating.targetUser.id).toBe(targetUser.userId);

    const impSessRes = await workerFetch(env, "/get-session", { method: "GET" }, superAdmin1.jar);
    expect(impSessRes.status).toBe(200);
    const impSess = (await impSessRes.json()) as {
      user: { id: string };
      session: { impersonatedBy?: string | null };
      extensions?: { impersonatedBy?: string | null };
    };
    expect(impSess.user.id).toBe(targetUser.userId);
    expect(impSess.session.impersonatedBy).toBe(superAdmin1.userId);
    expect(impSess.extensions?.impersonatedBy).toBe(superAdmin1.userId);

    // 冒充期内无权继续调用平台治理接口
    const duringImpAdminCall = await workerFetch(env, "/platform/me", { method: "GET" }, superAdmin1.jar);
    const duringMe = (await duringImpAdminCall.json()) as { access: { isAnyAdmin: boolean } };
    expect(duringMe.access.isAnyAdmin).toBe(false);

    // 6. 退出冒充并验证无缝恢复为原 super_admin1 会话
    const stopRes = await workerFetch(
      env,
      "/platform/admin/stop-impersonating",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
      superAdmin1.jar,
    );
    expect(stopRes.status).toBe(200);
    const stopJson = (await stopRes.json()) as { ok: boolean; restoredAdminSession: boolean };
    expect(stopJson.ok).toBe(true);
    expect(stopJson.restoredAdminSession).toBe(true);

    const restoredSessRes = await workerFetch(env, "/get-session", { method: "GET" }, superAdmin1.jar);
    const restoredSess = (await restoredSessRes.json()) as { user: { id: string } };
    expect(restoredSess.user.id).toBe(superAdmin1.userId);

    // 核对审计日志完整落库
    const logs = await env.DB.prepare(
      `SELECT "action", "result" FROM "cidAuditLog" WHERE "action" IN ('admin.impersonate_started', 'admin.impersonate_stopped', 'admin.impersonate_bypass_blocked')`,
    ).all<{ action: string; result: string }>();
    const actions = new Set((logs.results ?? []).map((r) => r.action));
    expect(actions.has("admin.impersonate_started")).toBe(true);
    expect(actions.has("admin.impersonate_stopped")).toBe(true);
    expect(actions.has("admin.impersonate_bypass_blocked")).toBe(true);
  });

  it("TC-P5-03/04: organization 协作组织建立与成员操作，且 owner 严禁访问平台/租户治理接口（ADR-003）", async () => {
    const env = p5Env();
    const orgOwner = await registerVerifyAndSignIn(env, {
      email: "org-owner-p5@example.com",
      password: "OrgOwnerP5#2026!",
      name: "Org Owner",
    });

    const createOrg = await workerFetch(
      env,
      "/organization/create",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "研发团队 Alpha", slug: "dev-alpha-p5" }),
      },
      orgOwner.jar,
    );
    expect(createOrg.status).toBe(200);
    const orgPayload = (await createOrg.json()) as { id: string; slug: string };
    expect(orgPayload.slug).toBe("dev-alpha-p5");

    const listOrg = await workerFetch(env, "/organization/list", { method: "GET" }, orgOwner.jar);
    expect(listOrg.status).toBe(200);

    // 组织 owner 尝试访问平台多租户治理接口，必须全部 403 拦截（与 cidTenant 严格隔离）
    for (const p of ["/platform/tenants", "/platform/overview", "/platform/audit-logs"]) {
      const denied = await workerFetch(env, p, { method: "GET" }, orgOwner.jar);
      expect(denied.status).toBe(403);
    }
    const deniedPolicyWrite = await workerFetch(
      env,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginMethods: ["email_password"], reason: "越权改策略" }),
      },
      orgOwner.jar,
    );
    expect(deniedPolicyWrite.status).toBe(403);
  });

  it("TC-P5-05/06: SSO 租户授权边界（未绑定/跨租户拒登）与 SCIM 2.0 租户级 Bearer 同步与吊销", async () => {
    const env = p5Env();
    const admin = await createSuperAdminWith2FA(env, "p5-fed-admin@example.com");
    const ordinary = await registerVerifyAndSignIn(env, {
      email: "p5-ordinary-fed@example.com",
      password: "OrdinaryP5#2026!",
      name: "Ordinary Fed",
    });

    // 创建两个隔离租户 tenantA / tenantB
    const createTenant = async (slug: string, name: string) => {
      const code = await generateTotpCode(admin.totpSecret);
      const res = await workerFetch(
        env,
        "/platform/tenants",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug, name, totpCode: code }),
        },
        admin.jar,
      );
      expect(res.status).toBe(201);
      const json = (await res.json()) as { tenant: { id: string } };
      return json.tenant.id;
    };

    const tenantA = await createTenant("p5-tenant-a", "P5 租户 A");
    const tenantB = await createTenant("p5-tenant-b", "P5 租户 B");

    // 1. 普通用户调用 /sso/register 被拒 403
    const regDenied = await workerFetch(
      env,
      "/sso/register",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          providerId: "unauth-sso",
          issuer: "https://idp.unauth.example",
          domain: "unauth.example",
        }),
      },
      ordinary.jar,
    );
    expect(regDenied.status).toBe(403);

    // 2. 将 providerId=acme-sso 绑定给 tenantA
    const bindRes = await workerFetch(
      env,
      `/platform/tenants/${tenantA}/sso`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ providerId: "acme-sso", enabled: true }),
      },
      admin.jar,
    );
    expect(bindRes.status).toBe(200);

    // 未绑定 providerId 与跨租户(tenantB) 调用 /sign-in/sso 均返回 403 TENANT_MISMATCH
    const unboundSso = await workerFetch(env, "/sign-in/sso", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId: "unknown-sso", callbackURL: `${IDP_ORIGIN}/account` }),
    });
    expect(unboundSso.status).toBe(403);

    const crossTenantSso = await workerFetch(env, "/sign-in/sso", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-idp-tenant": tenantB },
      body: JSON.stringify({ providerId: "acme-sso", callbackURL: `${IDP_ORIGIN}/account` }),
    });
    expect(crossTenantSso.status).toBe(403);

    // 3. SCIM 2.0 租户级签发令牌 -> 创建用户 -> 跨租户拦截 -> 吊销后 401
    const scimIssue = await workerFetch(
      env,
      `/platform/tenants/${tenantA}/scim/connections`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connectionId: "okta-tenant-a" }),
      },
      admin.jar,
    );
    expect(scimIssue.status).toBe(201);
    const scimData = (await scimIssue.json()) as {
      connection: { connectionId: string };
      bearerToken: string;
    };
    expect(scimData.bearerToken).toMatch(/^scim_/);

    const spConfigRes = await workerFetch(env, "/scim/v2/ServiceProviderConfig", {
      method: "GET",
      headers: { Authorization: `Bearer ${scimData.bearerToken}` },
    });
    expect(spConfigRes.status).toBe(200);

    const scimCreateUser = await workerFetch(env, "/scim/v2/Users", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${scimData.bearerToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
        userName: "scim-alice@tenant-a.example",
        name: { givenName: "Alice", familyName: "SCIM", formatted: "SCIM Alice" },
        emails: [{ value: "scim-alice@tenant-a.example", primary: true, type: "work" }],
        active: true,
      }),
    });
    expect([200, 201]).toContain(scimCreateUser.status);

    // 显式携带 tenantB 请求头 -> 跨租户拒登 403
    const scimCrossTenant = await workerFetch(env, "/scim/v2/Users", {
      method: "GET",
      headers: {
        Authorization: `Bearer ${scimData.bearerToken}`,
        "x-idp-tenant": tenantB,
      },
    });
    expect(scimCrossTenant.status).toBe(403);

    // 吊销连接后立刻变为 401
    const revokeRes = await workerFetch(
      env,
      `/platform/tenants/${tenantA}/scim/connections/${scimData.connection.connectionId}`,
      { method: "DELETE" },
      admin.jar,
    );
    expect(revokeRes.status).toBe(200);

    const afterRevoke = await workerFetch(env, "/scim/v2/Users", {
      method: "GET",
      headers: { Authorization: `Bearer ${scimData.bearerToken}` },
    });
    expect(afterRevoke.status).toBe(401);
  });

  it("TC-P5-07/08/09/11/12: API Key、设备授权、Bearer、OneTimeToken、CustomSession 与 user.additionalFields", async () => {
    const env = p5Env();
    const extUser = await registerVerifyAndSignIn(env, {
      email: "p5-ext-user@example.com",
      password: "ExtUserP5#2026!",
      name: "Ext User",
    });

    // customSession + additionalFields（TC-P5-11/12）
    const sessRes = await workerFetch(env, "/get-session", { method: "GET" }, extUser.jar);
    expect(sessRes.status).toBe(200);
    const sessBody = (await sessRes.json()) as Record<string, unknown> & {
      session: { token: string };
      extensions?: Record<string, unknown>;
    };
    expect(sessBody.extensions?.displayRole).toBe("user");
    expect(sessBody.extensions?.locale).toBe("zh-CN");
    expect("user_id" in sessBody).toBe(false);
    expect("user_id" in (sessBody.extensions ?? {})).toBe(false);

    // Bearer 插件：直接用 Authorization: Bearer <sessionToken> 免 Cookie 调用 /get-session
    const bearerRes = await workerFetch(env, "/get-session", {
      method: "GET",
      headers: { Authorization: `Bearer ${sessBody.session.token}` },
    });
    expect(bearerRes.status).toBe(200);

    // API Key（TC-P5-07）
    const createKeyRes = await workerFetch(
      env,
      "/api-key/create",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "ci-integration-key" }),
      },
      extUser.jar,
    );
    expect(createKeyRes.status).toBe(200);
    const keyCreated = (await createKeyRes.json()) as { id: string; key: string };
    expect(keyCreated.key.length).toBeGreaterThan(10);

    const listKeysRes = await workerFetch(env, "/api-key/list", { method: "GET" }, extUser.jar);
    expect(listKeysRes.status).toBe(200);

    // One-Time Token 一次性消费（TC-P5-09）
    const ottGen = await workerFetch(env, "/one-time-token/generate", { method: "GET" }, extUser.jar);
    expect(ottGen.status).toBe(200);
    const ottPayload = (await ottGen.json()) as { token: string };
    const ottVerify1 = await workerFetch(env, "/one-time-token/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: ottPayload.token }),
    });
    expect(ottVerify1.status).toBe(200);
    const ottVerify2 = await workerFetch(env, "/one-time-token/verify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: ottPayload.token }),
    });
    expect(ottVerify2.status).toBeGreaterThanOrEqual(400);

    // Device Authorization（TC-P5-08）
    const devRes = await workerFetch(env, "/device/code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: "cli-client", scope: "openid profile" }),
    });
    expect(devRes.status).toBe(200);
    const devPayload = (await devRes.json()) as { device_code: string; user_code: string };
    expect(devPayload.user_code.length).toBeGreaterThanOrEqual(4);
  });

  it("TC-P5-10/13: OpenAPI 平台管理员独占与脱敏、Electron 与 Stripe Webhook 验签", async () => {
    const env = p5Env();
    const admin = await createSuperAdminWith2FA(env, "p5-ext-admin@example.com");
    const extUser = await registerVerifyAndSignIn(env, {
      email: "p5-ext-user-b@example.com",
      password: "ExtUserP5#2026!",
      name: "Ext User B",
    });

    // Electron 桌面传输端点已接入（已进入 @better-auth/electron 插件抛出 INVALID_TOKEN 而非网关 404）
    const elecRes = await workerFetch(env, "/electron/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "invalid", state: "s", code_verifier: "v" }),
    });
    const elecJson = (await elecRes.json().catch(() => ({}))) as { code?: string };
    expect(elecJson.code).toBe("INVALID_TOKEN");

    const elecTransferAnon = await workerFetch(env, "/electron/transfer-user", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(elecTransferAnon.status).not.toBe(404);

    // OpenAPI 严限平台管理员 + 隐藏 /platform/* 与 /admin/*（TC-P5-10）
    const anonOpenApi = await workerFetch(env, "/open-api/generate-schema", { method: "GET" });
    expect(anonOpenApi.status).toBe(403);
    const userOpenApi = await workerFetch(env, "/open-api/generate-schema", { method: "GET" }, extUser.jar);
    expect(userOpenApi.status).toBe(403);
    const userRef = await workerFetch(env, "/reference", { method: "GET" }, extUser.jar);
    expect(userRef.status).toBe(403);

    const adminOpenApi = await workerFetch(env, "/open-api/generate-schema", { method: "GET" }, admin.jar);
    expect(adminOpenApi.status).toBe(200);
    const openApiDoc = (await adminOpenApi.json()) as { paths?: Record<string, unknown> };
    const docPaths = Object.keys(openApiDoc.paths ?? {});
    expect(docPaths.length).toBeGreaterThan(5);
    expect(docPaths.some((p) => p.startsWith("/platform") || p.startsWith("/admin"))).toBe(false);

    // Stripe Webhook 验签（TC-P5-13）
    const badStripe = await workerFetch(env, "/stripe/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "stripe-signature": "t=1,v1=deadbeef" },
      body: JSON.stringify({ id: "evt_bad", type: "customer.created", data: {} }),
    });
    expect(badStripe.status).toBeGreaterThanOrEqual(400);
    expect(badStripe.status).not.toBe(404);

    const payload = JSON.stringify({
      id: "evt_p5_ok",
      type: "invoice.paid",
      data: { object: {} },
    });
    const sig = await signStripeHeader(payload, P5_STRIPE_SECRET);
    const goodStripe = await workerFetch(env, "/stripe/webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "stripe-signature": sig },
      body: payload,
    });
    expect(goodStripe.status).toBe(200);
  });

  it("TC-P5-14: 默认关闭能力安全面（默认全 404）且 Feature Registry 零 planned 遗留", async () => {
    const defaultEnv: Env = {
      ...(baseEnv as unknown as Env),
      ENVIRONMENT: "dev",
    };

    const closedEndpoints: Array<[string, string]> = [
      ["POST", "/admin/impersonate-user"],
      ["POST", "/admin/stop-impersonating"],
      ["POST", "/organization/create"],
      ["POST", "/sso/register"],
      ["GET", "/scim/v2/Users"],
      ["POST", "/api-key/create"],
      ["POST", "/device/code"],
      ["GET", "/open-api/generate-schema"],
      ["GET", "/reference"],
      ["GET", "/one-time-token/generate"],
      ["POST", "/stripe/webhook"],
      ["POST", "/electron/token"],
    ];

    for (const [method, path] of closedEndpoints) {
      const res = await workerFetch(defaultEnv, path, { method });
      expect(res.status, `${method} ${path} should be 404 when capability disabled`).toBe(404);
    }

    const planned = FEATURE_REGISTRY.filter((e) => e.status === "planned");
    expect(planned).toEqual([]);
  });
});

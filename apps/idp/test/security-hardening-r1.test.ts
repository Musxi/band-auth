/**
 * R1 核心安全防线全量回归测试套件（workerd + D1）：
 * 覆盖：
 * - R1-1: POST /platform/users 鉴权前置（未登录/越权不写 cidUserPool 且跨池不暴露存在性枚举）
 * - R1-2: site_admin 禁改 m2mScopes / allowedCorsOrigins（403）且高危变更强制 Step-Up + 审计快照
 * - R1-3: 跨池调用 POST /platform/widgets/api/sso 绑同租户他池或租户级 providerId 返回 403
 * - R1-4: 池级 loginMethodsJson 收紧登录方式运行时生效 + 未测通短信网关禁开 phone_otp
 * - R1-5 & R1-11: 停用站点后既有 Widget JWT 失效、payload 不含内部 user.id、空 scopes 被拒、单站 site_admin 禁签池级管理 Scope
 * - R1-6: PATCH /platform/webhooks/:webhookId 强制 Step-Up、载荷含 sub 不含 userId、siteId 级订阅隔离他站事件
 * - R1-7: resolvePoolUserBySub 超过 500 人（520 用户）分页可查、禁封平台管理员、M2M 组织跨池拒、审计与 SSO 绑定过滤 poolId=null
 * - R1-12 & R1-13: /platform/sso/discover 跨池不泄 Oracle 与 sso=false 禁用、/platform/login-methods 返回 capabilities 且跨池 client_id 不泄 siteName
 * - R1-14: /platform/openapi/tenant.json 在 capabilities.openAPI=false 时关闭且裁剪未引用 components.schemas
 * - R1-7 CORS: 平台管理 GET /platform/* 不接受池站点自定义 allowedCorsOrigins
 */
import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode } from "@idp/auth";
import type { PublicLoginMethodsResponse, SsoDiscoveryResultDto } from "@idp/contracts";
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

function r1Env(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "dev",
    PLATFORM_SIGNUP_ENABLED: "true",
    PLATFORM_CAPABILITIES: JSON.stringify({
      adminImpersonation: true,
      organization: true,
      sso: true,
      scim: true,
      apiKey: true,
      deviceAuthorization: true,
      bearer: true,
      openAPI: true,
      phoneNumber: true,
      emailOtp: true,
      magicLink: true,
      passkey: true,
      username: true,
      emailPassword: true,
    }),
    ...overrides,
  };
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const segment = token.split(".")[1] ?? "";
  const b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return JSON.parse(atob(pad)) as Record<string, unknown>;
}

async function enableAdmin2fa(env: Env, user: RegisteredUser): Promise<AdminActor> {
  const setupRes = await workerFetch(
    env,
    "/platform/admin/2fa/setup",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    user.jar,
  );
  expect(setupRes.status, `2fa setup failed: ${setupRes.status}`).toBe(200);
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
  expect(verifyRes.status, `2fa verify failed: ${verifyRes.status}`).toBe(200);
  return { ...user, totpSecret: secret };
}

async function createAdminActor(
  env: Env,
  prefix: string,
  platformRole?: "super_admin" | "operator",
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

async function createTenantAndDefaultPool(
  env: Env,
  admin: AdminActor,
  name: string,
  slug: string,
) {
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
  expect(res.status, `create tenant failed: ${res.status}`).toBe(201);
  const data = (await res.json()) as {
    tenant: { id: string; slug: string };
    defaultPool: { id: string; slug: string };
  };
  const patchPool = await workerFetch(
    env,
    `/platform/pools/${data.defaultPool.id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signupEnabled: true }),
    },
    admin.jar,
  );
  expect(patchPool.status).toBe(200);
  return data;
}

async function createPool(
  env: Env,
  admin: AdminActor,
  tenantId: string,
  params: { name: string; slug: string; signupEnabled?: boolean; loginMethods?: string[] },
) {
  const res = await workerFetch(
    env,
    `/platform/tenants/${tenantId}/pools`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: params.name,
        slug: params.slug,
        signupEnabled: params.signupEnabled ?? true,
        ...(params.loginMethods ? { loginMethods: params.loginMethods } : {}),
      }),
    },
    admin.jar,
  );
  return res;
}

async function createSite(
  env: Env,
  admin: AdminActor,
  params: {
    tenantId: string;
    poolId?: string;
    displayName: string;
    domainHost: string;
    m2mScopes?: string[];
    allowedCorsOrigins?: string[];
    loginMethods?: string[];
  },
) {
  const res = await workerFetch(
    env,
    "/platform/sites",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: params.tenantId,
        ...(params.poolId ? { poolId: params.poolId } : {}),
        displayName: params.displayName,
        redirectUris: [`https://${params.domainHost}/callback`],
        ...(params.m2mScopes ? { m2mScopes: params.m2mScopes } : {}),
        ...(params.allowedCorsOrigins ? { allowedCorsOrigins: params.allowedCorsOrigins } : {}),
        ...(params.loginMethods ? { loginMethods: params.loginMethods } : {}),
      }),
    },
    admin.jar,
  );
  expect(res.status, `create site failed: ${res.status}`).toBe(201);
  return (await res.json()) as {
    site: { id: string; clientId: string; tenantId: string; poolId: string };
    credentials: { clientId: string; clientSecret: string };
  };
}

async function seedPoolJwks(env: Env, poolId: string): Promise<void> {
  const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
  const privJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  await env.DB.prepare(
    `INSERT INTO "jwks" ("id", "publicKey", "privateKey", "createdAt", "alg", "crv", "poolId")
     VALUES (?, ?, ?, ?, 'EdDSA', 'Ed25519', ?)`,
  )
    .bind(nextId("jwk"), JSON.stringify(pubJwk), JSON.stringify(privJwk), new Date().toISOString(), poolId)
    .run();
}

describe("R1 安全防线加固回归测试套件（workerd + D1）", () => {
  it("R1-1: 未登录/越权调用 POST /platform/users 传入任意 tenantId 不写 cidUserPool 且不暴露池存在性枚举", async () => {
    const env = r1Env();
    const superAdmin = await createAdminActor(env, "r1-ucreate-admin", "super_admin");
    const slugA = nextId("r1-uc-a");
    const { tenant: tenantA } = await createTenantAndDefaultPool(env, superAdmin, "R1 Create Org", slugA);

    // 模拟删除默认池后观察不会在鉴权前被 ensureTenantDefaultPool 偷偷创建
    await env.DB.prepare(`DELETE FROM "cidUserPool" WHERE "tenantId" = ?`).bind(tenantA.id).run();
    const beforePoolCountRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM "cidUserPool"`).first<{
      cnt: number;
    }>();
    const beforePoolCount = Number(beforePoolCountRow?.cnt ?? 0);

    const anonRealTenant = await workerFetch(env, "/platform/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: tenantA.id,
        email: "probe-real@example.com",
        name: "Probe Real",
      }),
    });
    const anonFakeTenant = await workerFetch(env, "/platform/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: "non_existent_tenant_id_999",
        email: "probe-fake@example.com",
        name: "Probe Fake",
      }),
    });
    expect(anonRealTenant.status).toBe(anonFakeTenant.status);
    expect([401, 403]).toContain(anonRealTenant.status);
    expect(((await anonRealTenant.json()) as { error?: string }).error).toBe(
      ((await anonFakeTenant.json()) as { error?: string }).error,
    );

    // 普通用户跨租户/不存在租户同样统一拒绝，不泄露存在性
    const normalUser = await registerVerifyAndSignIn(env, {
      email: `${nextId("r1-normal")}@example.com`,
      password: "NormalUserPass#2026!",
      name: "Normal User",
    });
    const lowPrivReal = await workerFetch(
      env,
      "/platform/users",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenantA.id,
          email: "low-real@example.com",
          name: "Low Real",
        }),
      },
      normalUser.jar,
    );
    const lowPrivFake = await workerFetch(
      env,
      "/platform/users",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: "non_existent_tenant_id_999",
          email: "low-fake@example.com",
          name: "Low Fake",
        }),
      },
      normalUser.jar,
    );
    expect(lowPrivReal.status).toBe(403);
    expect(lowPrivFake.status).toBe(403);
    expect(((await lowPrivReal.json()) as { error?: string }).error).toBe(
      ((await lowPrivFake.json()) as { error?: string }).error,
    );

    const afterPoolCountRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM "cidUserPool"`).first<{
      cnt: number;
    }>();
    expect(Number(afterPoolCountRow?.cnt ?? 0)).toBe(beforePoolCount);
  });

  it("R1-2: site_admin 修改 m2mScopes / allowedCorsOrigins 返回 403 且高危变更强制 Step-Up 并写入审计快照", async () => {
    const env = r1Env();
    const superAdmin = await createAdminActor(env, "r1-site-super", "super_admin");
    const slug = nextId("r1-site");
    const { tenant, defaultPool } = await createTenantAndDefaultPool(env, superAdmin, "R1 Site Org", slug);
    const createdSite = await createSite(env, superAdmin, {
      tenantId: tenant.id,
      poolId: defaultPool.id,
      displayName: "R1 Site App",
      domainHost: `${slug}.example.test`,
      m2mScopes: ["users:read"],
      allowedCorsOrigins: [`https://${slug}.example.test`],
    });

    const siteAdminRaw = await registerVerifyAndSignIn(env, {
      email: `${nextId("r1-site-admin")}@example.com`,
      password: "StrongAdminPass#2026!",
      name: "R1 Site Admin",
    });
    const tenantAdminRaw = await registerVerifyAndSignIn(env, {
      email: `${nextId("r1-ten-admin")}@example.com`,
      password: "StrongAdminPass#2026!",
      name: "R1 Tenant Admin",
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
              userId: siteAdminRaw.userId,
              role: "site_admin",
              tenantId: tenant.id,
              siteId: createdSite.site.id,
              totpCode: await generateTotpCode(superAdmin.totpSecret),
            }),
          },
          superAdmin.jar,
        )
      ).status,
    ).toBe(201);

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
              tenantId: tenant.id,
              totpCode: await generateTotpCode(superAdmin.totpSecret),
            }),
          },
          superAdmin.jar,
        )
      ).status,
    ).toBe(201);

    const siteAdmin = await enableAdmin2fa(env, siteAdminRaw);
    const tenantAdmin = await enableAdmin2fa(env, tenantAdminRaw);

    // 1. site_admin 尝试修改 m2mScopes 或 allowedCorsOrigins -> 403
    const saM2mRes = await workerFetch(
      env,
      `/platform/sites/${createdSite.site.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          m2mScopes: ["users:read", "users:manage"],
          totpCode: await generateTotpCode(siteAdmin.totpSecret),
        }),
      },
      siteAdmin.jar,
    );
    expect(saM2mRes.status).toBe(403);

    const saCorsRes = await workerFetch(
      env,
      `/platform/sites/${createdSite.site.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          allowedCorsOrigins: [`https://hijack-${slug}.example.test`],
          totpCode: await generateTotpCode(siteAdmin.totpSecret),
        }),
      },
      siteAdmin.jar,
    );
    expect(saCorsRes.status).toBe(403);

    // 2. tenant_admin 清除 Step-Up 后未传 totpCode 修改 m2mScopes / allowedCorsOrigins -> 403 step_up_required
    await clearStepUp(env, tenantAdmin.userId);
    const noStepUpM2m = await workerFetch(
      env,
      `/platform/sites/${createdSite.site.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ m2mScopes: ["users:read", "users:manage"] }),
      },
      tenantAdmin.jar,
    );
    expect(noStepUpM2m.status).toBe(403);
    expect(((await noStepUpM2m.json()) as { error?: string }).error).toBe("step_up_required");

    const noStepUpCors = await workerFetch(
      env,
      `/platform/sites/${createdSite.site.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allowedCorsOrigins: [`https://app2-${slug}.example.test`] }),
      },
      tenantAdmin.jar,
    );
    expect(noStepUpCors.status).toBe(403);
    expect(((await noStepUpCors.json()) as { error?: string }).error).toBe("step_up_required");

    // 3. tenant_admin 携带有效 totpCode 修改成功，且审计快照含 m2mScopes 与 allowedCorsOrigins
    const okPatch = await workerFetch(
      env,
      `/platform/sites/${createdSite.site.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          m2mScopes: ["users:read", "users:manage"],
          allowedCorsOrigins: [`https://app2-${slug}.example.test`],
          totpCode: await generateTotpCode(tenantAdmin.totpSecret),
        }),
      },
      tenantAdmin.jar,
    );
    expect(okPatch.status).toBe(200);

    const auditRow = await env.DB.prepare(
      `SELECT "targetSnapshotJson" FROM "cidAuditLog" WHERE "targetId" = ? AND "action" = 'site.update' ORDER BY "createdAt" DESC LIMIT 1`,
    )
      .bind(createdSite.site.id)
      .first<{ targetSnapshotJson: string }>();
    expect(auditRow?.targetSnapshotJson).toBeTruthy();
    const snapshot = JSON.parse(auditRow!.targetSnapshotJson) as Record<string, unknown>;
    expect(snapshot.m2mScopes).toEqual(["users:read", "users:manage"]);
    expect(snapshot.allowedCorsOrigins).toEqual([`https://app2-${slug}.example.test`]);
  });

  it("R1-3 & R1-5 & R1-11: Widget 跨池 SSO 绑定返 403 pool_mismatch、停用站点使 JWT 失效、payload 隐匿内部 ID、空 scopes 与单站管理员越权全拒", async () => {
    const env = r1Env();
    const superAdmin = await createAdminActor(env, "r1-wgt-super", "super_admin");
    const slug = nextId("r1-wgt");
    const { tenant, defaultPool: poolA } = await createTenantAndDefaultPool(env, superAdmin, "R1 Widget Org", slug);

    const poolBRes = await createPool(env, superAdmin, tenant.id, {
      name: "Second Pool",
      slug: `${slug}-b`,
    });
    expect(poolBRes.status).toBe(201);
    const { pool: poolB } = (await poolBRes.json()) as { pool: { id: string; slug: string } };

    const siteA = await createSite(env, superAdmin, {
      tenantId: tenant.id,
      poolId: poolA.id,
      displayName: "Widget Site A",
      domainHost: `a-${slug}.example.test`,
      m2mScopes: ["widgets:issue", "users:read", "users:manage", "orgs:manage", "sso:manage", "audit:read"],
    });
    await seedPoolJwks(env, poolA.id);

    // 1. 构造单站 site_admin（非租户管理员）与租户管理员
    const siteAdminUser = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("r1-sa")}@example.com`, password: "SiteAdminPass#2026!", name: "Single Site Admin" },
      undefined,
      `/t/${slug}`,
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
              userId: siteAdminUser.userId,
              role: "site_admin",
              tenantId: tenant.id,
              siteId: siteA.site.id,
              totpCode: await generateTotpCode(superAdmin.totpSecret),
            }),
          },
          superAdmin.jar,
        )
      ).status,
    ).toBe(201);

    const tenantAdminUser = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("r1-ta")}@example.com`, password: "TenantAdminPass#2026!", name: "Tenant Admin" },
      undefined,
      `/t/${slug}`,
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
              userId: tenantAdminUser.userId,
              role: "tenant_admin",
              tenantId: tenant.id,
              totpCode: await generateTotpCode(superAdmin.totpSecret),
            }),
          },
          superAdmin.jar,
        )
      ).status,
    ).toBe(201);

    const resolveSub = async (userId: string) => {
      const r = await workerFetch(
        env,
        `/platform/sites/${siteA.site.id}/sub-resolve`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId }),
        },
        superAdmin.jar,
      );
      expect(r.status).toBe(200);
      return ((await r.json()) as { sub: string }).sub;
    };

    const siteAdminSub = await resolveSub(siteAdminUser.userId);
    const tenantAdminSub = await resolveSub(tenantAdminUser.userId);
    const basicA = `Basic ${btoa(`${siteA.credentials.clientId}:${siteA.credentials.clientSecret}`)}`;

    // 2. 空 scopes 被拒（400）
    const emptyScopeRes = await workerFetch(env, `/t/${slug}/platform/widgets/token`, {
      method: "POST",
      headers: { Authorization: basicA, "Content-Type": "application/json" },
      body: JSON.stringify({ actorSub: tenantAdminSub, scopes: [] }),
    });
    expect(emptyScopeRes.status).toBe(400);

    // 3. 单站 site_admin 无法签发池级管理 Scope（users:manage / orgs:manage / sso:manage / audit:read）
    for (const privScope of [
      "widgets:users:manage",
      "widgets:orgs:manage",
      "widgets:sso:manage",
      "widgets:audit:read",
    ]) {
      const deniedIssue = await workerFetch(env, `/t/${slug}/platform/widgets/token`, {
        method: "POST",
        headers: { Authorization: basicA, "Content-Type": "application/json" },
        body: JSON.stringify({ actorSub: siteAdminSub, scopes: [privScope] }),
      });
      expect(deniedIssue.status, `single site_admin must not issue ${privScope}`).toBe(403);
    }

    // 4. 租户管理员合法签发全权 Widget JWT：payload.sub 绝不等于内部 user.id
    const issueRes = await workerFetch(env, `/t/${slug}/platform/widgets/token`, {
      method: "POST",
      headers: { Authorization: basicA, "Content-Type": "application/json" },
      body: JSON.stringify({
        actorSub: tenantAdminSub,
        scopes: ["widgets:users:read", "widgets:sso:manage", "widgets:audit:read"],
      }),
    });
    expect(issueRes.status, `issue widget token failed: ${issueRes.status}`).toBe(200);
    const { token: widgetJwt } = (await issueRes.json()) as { token: string };
    const jwtPayload = decodeJwtPayload(widgetJwt);
    expect(jwtPayload.sub).not.toBe(tenantAdminUser.userId);
    expect(jwtPayload.sub).toBe(tenantAdminSub);
    expect(jwtPayload.act_sub).toBe(tenantAdminSub);

    // 5. R1-3: 写入池 B 的 SSO 绑定与租户级 (poolId=null) SSO 绑定，池 A Widget 尝试绑定他池/租户级 providerId 返回 403
    const providerPoolB = nextId("sso-poolb");
    const providerNullPool = nextId("sso-null");
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO "cidSsoTenantBinding" ("id", "tenantId", "poolId", "providerId", "enabled", "createdBy", "createdAt")
       VALUES (?, ?, ?, ?, 1, ?, ?), (?, ?, NULL, ?, 1, ?, ?)`,
    )
      .bind(
        nextId("sb-b"),
        tenant.id,
        poolB.id,
        providerPoolB,
        superAdmin.userId,
        nowIso,
        nextId("sb-null"),
        tenant.id,
        providerNullPool,
        superAdmin.userId,
        nowIso,
      )
      .run();

    const crossPoolBind = await workerFetch(env, `/t/${slug}/platform/widgets/api/sso`, {
      method: "POST",
      headers: { Authorization: `Bearer ${widgetJwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ providerId: providerPoolB, enabled: true }),
    });
    expect(crossPoolBind.status).toBe(403);
    expect(((await crossPoolBind.json()) as { error?: string }).error).toBe("pool_mismatch");

    const tenantLevelBind = await workerFetch(env, `/t/${slug}/platform/widgets/api/sso`, {
      method: "POST",
      headers: { Authorization: `Bearer ${widgetJwt}`, "Content-Type": "application/json" },
      body: JSON.stringify({ providerId: providerNullPool, enabled: false }),
    });
    expect(tenantLevelBind.status).toBe(403);

    // 6. R1-5: 停用站点后既有未过期 Widget JWT 立即返回 401/403
    const okBeforeDisable = await workerFetch(env, `/t/${slug}/platform/widgets/api/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${widgetJwt}` },
    });
    expect(okBeforeDisable.status).toBe(200);

    const disableSiteRes = await workerFetch(
      env,
      `/platform/sites/${siteA.site.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "disabled",
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(disableSiteRes.status).toBe(200);

    const afterDisable = await workerFetch(env, `/t/${slug}/platform/widgets/api/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${widgetJwt}` },
    });
    expect([401, 403]).toContain(afterDisable.status);
  });

  it("R1-4: 池级 loginMethodsJson 收紧运行时生效，未测通短信网关时新建池/站点开启 phone_otp 返回 400", async () => {
    const env = r1Env({
      ENVIRONMENT: "prod",
      SMS_SENDER: undefined,
      SMS_API_URL: undefined,
    });
    const superAdmin = await createAdminActor(env, "r1-pol-super", "super_admin");
    const slug = nextId("r1-pol");
    const { tenant, defaultPool } = await createTenantAndDefaultPool(env, superAdmin, "R1 Policy Org", slug);

    // 1. 未测通短信网关时，尝试在平台放行 phone_otp 先测新建池与新建站点拦截（先把平台允许列表含 email_password + username_password）
    await workerFetch(
      env,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "username_password"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );

    // 池级收紧 loginMethods 为仅 ["email_password"]
    const tightenPoolRes = await workerFetch(
      env,
      `/platform/pools/${defaultPool.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ loginMethods: ["email_password"] }),
      },
      superAdmin.jar,
    );
    expect(tightenPoolRes.status).toBe(200);

    const methodsRes = await workerFetch(env, `/t/${slug}/platform/login-methods`, { method: "GET" });
    expect(methodsRes.status).toBe(200);
    const methodsBody = (await methodsRes.json()) as PublicLoginMethodsResponse;
    expect(methodsBody.effectiveMethods).toContain("email_password");
    expect(methodsBody.effectiveMethods).not.toContain("username_password");

    // 运行时调用被池级收紧掉的 username 登录端点应被拒绝
    const blockedUsernameRes = await workerFetch(env, `/t/${slug}/sign-in/username`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "someuser", password: "SomePassword#2026!" }),
    });
    expect(blockedUsernameRes.status).toBe(403);

    // 2. 在平台已启用 phone_otp（例如平台另有池已测通短信网关）的前提下，未测通短信网关时新建池/新建站点开启 phone_otp 均返 400
    const verifiedPoolRes = await createPool(env, superAdmin, tenant.id, {
      name: "Verified SMS Pool",
      slug: `${slug}-verified`,
    });
    expect(verifiedPoolRes.status).toBe(201);
    const { pool: verifiedPool } = (await verifiedPoolRes.json()) as { pool: { id: string } };
    await env.DB.prepare(`UPDATE "cidUserPool" SET "smsGatewayJson" = ? WHERE "id" = ?`)
      .bind(
        JSON.stringify({
          enabled: true,
          endpointUrl: "https://sms.verified.example/send",
          verified: true,
          secretEnc: "mock",
        }),
        verifiedPool.id,
      )
      .run();

    const enablePlatformPhone = await workerFetch(
      env,
      "/platform/policy",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "username_password", "phone_otp"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(enablePlatformPhone.status).toBe(200);

    const badPoolPhoneRes = await createPool(env, superAdmin, tenant.id, {
      name: "Phone Unverified Pool",
      slug: `${slug}-ph`,
      loginMethods: ["email_password", "phone_otp"],
    });
    expect(badPoolPhoneRes.status).toBe(400);

    const badSitePhoneRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          poolId: defaultPool.id,
          displayName: "Bad Phone Site",
          redirectUris: [`https://ph-${slug}.example.test/cb`],
          loginMethods: ["email_password", "phone_otp"],
        }),
      },
      superAdmin.jar,
    );
    expect(badSitePhoneRes.status).toBe(400);
  });

  it("R1-6: PATCH /platform/webhooks/:webhookId 缺失 Step-Up 被拒、事件载荷含 sub 不含 userId、siteId 级订阅不收他站事件", async () => {
    const env = r1Env({
      ENVIRONMENT: "prod",
      OUTBOUND_DNS_RESOLVER: async () => ["93.184.216.34"],
    });
    const superAdmin = await createAdminActor(env, "r1-wh-super", "super_admin");
    const slug = nextId("r1-wh");
    const { tenant, defaultPool } = await createTenantAndDefaultPool(env, superAdmin, "R1 Webhook Org", slug);

    const site1 = await createSite(env, superAdmin, {
      tenantId: tenant.id,
      poolId: defaultPool.id,
      displayName: "WH Site 1",
      domainHost: `wh1-${slug}.example.test`,
      m2mScopes: ["users:read", "users:manage"],
    });
    const site2 = await createSite(env, superAdmin, {
      tenantId: tenant.id,
      poolId: defaultPool.id,
      displayName: "WH Site 2",
      domainHost: `wh2-${slug}.example.test`,
      m2mScopes: ["users:read", "users:manage"],
    });

    const wh1Res = await workerFetch(
      env,
      `/platform/tenants/${tenant.id}/webhooks`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poolId: defaultPool.id,
          siteId: site1.site.id,
          url: "https://hooks1.acme.example/events",
          events: ["user.banned", "user.created"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(wh1Res.status).toBe(201);
    const wh1 = ((await wh1Res.json()) as { webhook: { id: string } }).webhook;

    const wh2Res = await workerFetch(
      env,
      `/platform/tenants/${tenant.id}/webhooks`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poolId: defaultPool.id,
          siteId: site2.site.id,
          url: "https://hooks2.acme.example/events",
          events: ["user.banned", "user.created"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(wh2Res.status).toBe(201);
    const wh2 = ((await wh2Res.json()) as { webhook: { id: string } }).webhook;

    // 1. 清除 Step-Up 后 PATCH /platform/webhooks/:webhookId 必须被 403 step_up_required 拒绝
    await clearStepUp(env, superAdmin.userId);
    const patchNoStepUp = await workerFetch(
      env,
      `/platform/webhooks/${wh1.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "disabled" }),
      },
      superAdmin.jar,
    );
    expect(patchNoStepUp.status).toBe(403);
    expect(((await patchNoStepUp.json()) as { error?: string }).error).toBe("step_up_required");

    const patchWithStepUp = await workerFetch(
      env,
      `/platform/webhooks/${wh1.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          events: ["user.banned", "user.created"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(patchWithStepUp.status).toBe(200);

    // 2. 站点作用域事件（site2 user.created）-> 仅 wh2 入队，wh1 不收他站事件
    const scopedRes = await workerFetch(
      { ...env, MAILER: createTestMailSink().mailer },
      `/t/${slug}/sign-up/email?client_id=${encodeURIComponent(site2.credentials.clientId)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: `${nextId("r1-wh-scoped")}@example.com`,
          password: "ScopedPass#2026!",
          name: "Scoped Signup",
        }),
      },
    );
    expect(scopedRes.status).toBe(200);
    const wh1Created = await env.DB.prepare(
      `SELECT "id" FROM "cidEventOutbox" WHERE "webhookId" = ? AND "eventType" = 'webhook:user.created'`,
    )
      .bind(wh1.id)
      .all();
    expect((wh1Created.results ?? []).length).toBe(0);
    const wh2Created = await env.DB.prepare(
      `SELECT "id" FROM "cidEventOutbox" WHERE "webhookId" = ? AND "eventType" = 'webhook:user.created'`,
    )
      .bind(wh2.id)
      .all();
    expect((wh2Created.results ?? []).length).toBe(1);

    // 3. 通过 site2 发起 M2M 全局封禁触发 user.banned -> wh1 与 wh2 均收到且各自独立派生站点 pairwise sub（不含 userId）
    const victim = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("r1-wh-victim")}@example.com`, password: "VictimPass#2026!", name: "WH Victim" },
      undefined,
      `/t/${slug}`,
    );
    const sub1Res = await workerFetch(
      env,
      `/platform/sites/${site1.site.id}/sub-resolve`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: victim.userId }) },
      superAdmin.jar,
    );
    const victimSub1 = ((await sub1Res.json()) as { sub: string }).sub;
    const subRes = await workerFetch(
      env,
      `/platform/sites/${site2.site.id}/sub-resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: victim.userId }),
      },
      superAdmin.jar,
    );
    const victimSub = ((await subRes.json()) as { sub: string }).sub;

    const basic2 = `Basic ${btoa(`${site2.credentials.clientId}:${site2.credentials.clientSecret}`)}`;
    const banRes = await workerFetch(env, `/t/${slug}/platform/m2m/users/ban`, {
      method: "POST",
      headers: { Authorization: basic2, "Content-Type": "application/json" },
      body: JSON.stringify({ sub: victimSub, reason: "site2_ban_event" }),
    });
    expect(banRes.status).toBe(200);

    const wh1Outbox = await env.DB.prepare(
      `SELECT "payloadJson" FROM "cidEventOutbox" WHERE "webhookId" = ? AND "eventType" = 'webhook:user.banned'`,
    )
      .bind(wh1.id)
      .first<{ payloadJson: string }>();
    expect(wh1Outbox).not.toBeNull();
    expect(wh1Outbox!.payloadJson).toContain(victimSub1);
    expect(wh1Outbox!.payloadJson).not.toContain(victim.userId);

    const wh2Outbox = await env.DB.prepare(
      `SELECT "payloadJson" FROM "cidEventOutbox" WHERE "webhookId" = ? AND "eventType" = 'webhook:user.banned'`,
    )
      .bind(wh2.id)
      .first<{ payloadJson: string }>();
    expect(wh2Outbox).not.toBeNull();
    const payload = JSON.parse(wh2Outbox!.payloadJson) as {
      data?: Record<string, unknown>;
      sub?: string;
      userId?: string;
    };
    const serialized = JSON.stringify(payload);
    expect(serialized).toContain(victimSub);
    expect(serialized).not.toContain(victim.userId);
  });

  it("R1-7: resolvePoolUserBySub 超过 500 人仍可查第 520 人、禁封平台管理员、M2M 组织跨池拒、审计/SSO 过滤 poolId=null", async () => {
    const env = r1Env();
    const superAdmin = await createAdminActor(env, "r1-500-super", "super_admin");
    const slugA = nextId("r1-500-a");
    const slugB = nextId("r1-500-b");
    const { tenant: tenantA, defaultPool: poolA } = await createTenantAndDefaultPool(env, superAdmin, "R1 500 Org A", slugA);
    const { defaultPool: poolB } = await createTenantAndDefaultPool(env, superAdmin, "R1 500 Org B", slugB);

    const siteA = await createSite(env, superAdmin, {
      tenantId: tenantA.id,
      poolId: poolA.id,
      displayName: "M2M 500 Site",
      domainHost: `m500-${slugA}.example.test`,
      m2mScopes: ["users:read", "users:manage", "orgs:manage", "audit:read", "widgets:issue", "sso:manage"],
    });
    await seedPoolJwks(env, poolA.id);

    // 1. 批量插入 520 个池内用户，验证第 520 名用户仍然能被 resolvePoolUserBySub 命中
    const baseTime = Date.now() - 1_000_000;
    const stmts: D1PreparedStatement[] = [];
    let target520Id = "";
    for (let i = 1; i <= 520; i++) {
      const uid = `usr_bulk_${slugA}_${i}`;
      if (i === 520) target520Id = uid;
      const iso = new Date(baseTime + i * 100).toISOString();
      stmts.push(
        env.DB.prepare(
          `INSERT INTO "user" ("id", "name", "email", "emailVerified", "createdAt", "updatedAt", "poolId", "role")
           VALUES (?, ?, ?, 1, ?, ?, ?, 'user')`,
        ).bind(uid, `Bulk User ${i}`, `bulk-${i}-${slugA}@example.com`, iso, iso, poolA.id),
      );
    }
    for (let offset = 0; offset < stmts.length; offset += 100) {
      await env.DB.batch(stmts.slice(offset, offset + 100));
    }

    const sub520Res = await workerFetch(
      env,
      `/platform/sites/${siteA.site.id}/sub-resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: target520Id }),
      },
      superAdmin.jar,
    );
    expect(sub520Res.status).toBe(200);
    const sub520 = ((await sub520Res.json()) as { sub: string }).sub;

    const basicA = `Basic ${btoa(`${siteA.credentials.clientId}:${siteA.credentials.clientSecret}`)}`;
    const fetch520Res = await workerFetch(
      env,
      `/t/${slugA}/platform/m2m/users?sub=${encodeURIComponent(sub520)}`,
      { method: "GET", headers: { Authorization: basicA } },
    );
    expect(fetch520Res.status, `520th user lookup failed: ${fetch520Res.status}`).toBe(200);
    const fetch520Body = (await fetch520Res.json()) as { user?: { email?: string } };
    expect(fetch520Body.user?.email).toBe(`bulk-520-${slugA}@example.com`);

    // 2. M2M 禁止封禁平台管理员（super_admin）
    const poolSuper = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("r1-psup")}@example.com`, password: "PoolSuperPass#2026!", name: "Pool Super" },
      undefined,
      `/t/${slugA}`,
    );
    await env.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
      .bind(poolSuper.userId)
      .run();
    const superSubRes = await workerFetch(
      env,
      `/platform/sites/${siteA.site.id}/sub-resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: poolSuper.userId }),
      },
      superAdmin.jar,
    );
    const poolSuperSub = ((await superSubRes.json()) as { sub: string }).sub;
    const banSuperRes = await workerFetch(env, `/t/${slugA}/platform/m2m/users/ban`, {
      method: "POST",
      headers: { Authorization: basicA, "Content-Type": "application/json" },
      body: JSON.stringify({ sub: poolSuperSub, reason: "attempt_ban_admin" }),
    });
    expect(banSuperRes.status).toBe(403);

    // 3. M2M 组织操作跨池拒：池 B 建一个组织，池 A M2M 尝试往池 B 组织加成员返 403/404
    const userB = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("r1-orgb")}@example.com`, password: "OrgBUserPass#2026!", name: "Org B Owner" },
      undefined,
      `/t/${slugB}`,
    );
    const orgBRes = await workerFetch(
      env,
      `/t/${slugB}/organization/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Pool B Org", slug: `orgb-${slugB}` }),
      },
      userB.jar,
    );
    expect(orgBRes.status).toBe(200);
    const orgB = (await orgBRes.json()) as { id: string };

    const crossOrgOp = await workerFetch(env, `/t/${slugA}/platform/m2m/organizations`, {
      method: "POST",
      headers: { Authorization: basicA, "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "add_member",
        organizationId: orgB.id,
        sub: sub520,
        role: "member",
      }),
    });
    expect([403, 404]).toContain(crossOrgOp.status);

    // 4. m2mListAuditLogs 与 widgetListSsoBindings 严格过滤 poolId=null 跨池记录
    const nullAuditId = nextId("aud-null");
    const nullSsoId = nextId("sso-null-row");
    const nullSsoProvider = nextId("prov-null-list");
    const nowIso = new Date().toISOString();
    await env.DB.prepare(
      `INSERT INTO "cidAuditLog" ("id", "action", "tenantId", "poolId", "targetType", "result", "createdAt")
       VALUES (?, 'tenant.secret.leak', ?, NULL, 'tenant', 'success', ?)`,
    )
      .bind(nullAuditId, tenantA.id, nowIso)
      .run();
    await env.DB.prepare(
      `INSERT INTO "cidSsoTenantBinding" ("id", "tenantId", "poolId", "providerId", "enabled", "createdBy", "createdAt")
       VALUES (?, ?, NULL, ?, 1, ?, ?)`,
    )
      .bind(nullSsoId, tenantA.id, nullSsoProvider, superAdmin.userId, nowIso)
      .run();

    const auditListRes = await workerFetch(env, `/t/${slugA}/platform/m2m/audit-logs?limit=50`, {
      method: "GET",
      headers: { Authorization: basicA },
    });
    expect(auditListRes.status).toBe(200);
    const auditBody = (await auditListRes.json()) as { logs?: Array<{ id: string }> };
    expect((auditBody.logs ?? []).some((l) => l.id === nullAuditId)).toBe(false);

    // 用 tenant_admin 签发 Widget Token 查询 /platform/widgets/api/sso
    const taUser = await registerVerifyAndSignIn(
      env,
      { email: `${nextId("r1-wta")}@example.com`, password: "WidgetTaPass#2026!", name: "Widget TA" },
      undefined,
      `/t/${slugA}`,
    );
    await workerFetch(
      env,
      "/platform/admins",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: taUser.userId,
          role: "tenant_admin",
          tenantId: tenantA.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    const taSubRes = await workerFetch(
      env,
      `/platform/sites/${siteA.site.id}/sub-resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: taUser.userId }),
      },
      superAdmin.jar,
    );
    const taSub = ((await taSubRes.json()) as { sub: string }).sub;
    const wgtTokenRes = await workerFetch(env, `/t/${slugA}/platform/widgets/token`, {
      method: "POST",
      headers: { Authorization: basicA, "Content-Type": "application/json" },
      body: JSON.stringify({ actorSub: taSub, scopes: ["widgets:sso:manage"] }),
    });
    expect(wgtTokenRes.status).toBe(200);
    const wgtToken = ((await wgtTokenRes.json()) as { token: string }).token;

    const wgtSsoList = await workerFetch(env, `/t/${slugA}/platform/widgets/api/sso`, {
      method: "GET",
      headers: { Authorization: `Bearer ${wgtToken}` },
    });
    expect(wgtSsoList.status).toBe(200);
    const ssoBindingsBody = (await wgtSsoList.json()) as { bindings?: Array<{ providerId: string }> };
    expect((ssoBindingsBody.bindings ?? []).some((b) => b.providerId === nullSsoProvider)).toBe(false);
  });

  it("R1-12 & R1-13 & R1-14 & CORS: sso/discover 防 Oracle 与能力门禁、login-methods 返回 capabilities 且跨池不泄 siteName、OpenAPI 裁剪、管理端不接受站点 CORS", async () => {
    const env = r1Env();
    const superAdmin = await createAdminActor(env, "r1-disc-super", "super_admin");
    const slugA = nextId("r1-disc-a");
    const slugB = nextId("r1-disc-b");
    const { tenant: tenantA, defaultPool: poolA } = await createTenantAndDefaultPool(env, superAdmin, "Disc A", slugA);
    const { tenant: tenantB, defaultPool: poolB } = await createTenantAndDefaultPool(env, superAdmin, "Disc B", slugB);

    const widgetOrigin = `https://widget-${slugA}.example.test`;
    await createSite(env, superAdmin, {
      tenantId: tenantA.id,
      poolId: poolA.id,
      displayName: "Site A Secret Name",
      domainHost: `a-${slugA}.example.test`,
      allowedCorsOrigins: [widgetOrigin],
    });
    const siteB = await createSite(env, superAdmin, {
      tenantId: tenantB.id,
      poolId: poolB.id,
      displayName: "Secret Pool B Site Name",
      domainHost: `b-${slugB}.example.test`,
    });

    // 1. 池 A 入口用池 B 的 clientId 调 /platform/sso/discover -> 静默返回 200 { matched: false }，不暴露 403 Oracle
    const crossClientDiscover = await workerFetch(env, `/t/${slugA}/platform/sso/discover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", clientId: siteB.site.clientId }),
    });
    expect(crossClientDiscover.status).toBe(200);
    expect(((await crossClientDiscover.json()) as SsoDiscoveryResultDto).matched).toBe(false);

    // 2. 池 B 关闭 capabilities.sso=false 后，/platform/sso/discover 返回禁用（403/404）
    const disableSsoRes = await workerFetch(
      env,
      `/platform/pools/${poolB.id}/capabilities`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          capabilities: { sso: false },
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(disableSsoRes.status).toBe(200);

    const disabledSsoDiscover = await workerFetch(env, `/t/${slugB}/platform/sso/discover`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com" }),
    });
    expect([403, 404]).toContain(disabledSsoDiscover.status);

    // 3. GET /t/${slugA}/platform/login-methods?client_id=${siteB.site.clientId} 返回 capabilities 且不泄露 siteName
    const crossLoginMethods = await workerFetch(
      env,
      `/t/${slugA}/platform/login-methods?client_id=${encodeURIComponent(siteB.site.clientId)}`,
      { method: "GET" },
    );
    expect(crossLoginMethods.status).toBe(200);
    const lmBody = (await crossLoginMethods.json()) as PublicLoginMethodsResponse;
    expect(lmBody.siteName).toBeNull();
    expect(lmBody.capabilities).toBeTruthy();
    expect(typeof lmBody.capabilities?.sso).toBe("boolean");

    // 4. R1-14: openAPI=false 时 /platform/openapi/tenant.json 返回 404；openAPI=true 时不泄露未引用 components.schemas
    const noOpenApiEnv = r1Env({
      PLATFORM_CAPABILITIES: JSON.stringify({ openAPI: false }),
    });
    const closedOpenApi = await workerFetch(noOpenApiEnv, `/t/${slugA}/platform/openapi/tenant.json`, {
      method: "GET",
    });
    expect(closedOpenApi.status).toBe(404);

    const openApiRes = await workerFetch(env, `/t/${slugA}/platform/openapi/tenant.json`, {
      method: "GET",
    });
    expect(openApiRes.status).toBe(200);
    const openApiDoc = (await openApiRes.json()) as {
      paths?: Record<string, unknown>;
      components?: { schemas?: Record<string, unknown> };
    };
    const schemasMap = openApiDoc.components?.schemas ?? {};
    const schemaNames = Object.keys(schemasMap);
    const pathsJson = JSON.stringify(openApiDoc.paths ?? {});
    const reachable = new Set<string>();
    const queue: string[] = [];
    const REF_RE = /#\/components\/schemas\/([A-Za-z0-9_.-]+)/g;
    for (const match of pathsJson.matchAll(REF_RE)) {
      const name = match[1];
      if (name && !reachable.has(name)) {
        reachable.add(name);
        queue.push(name);
      }
    }
    while (queue.length > 0) {
      const cur = queue.shift()!;
      const curDef = schemasMap[cur];
      if (!curDef) continue;
      for (const match of JSON.stringify(curDef).matchAll(REF_RE)) {
        const refName = match[1];
        if (refName && !reachable.has(refName)) {
          reachable.add(refName);
          queue.push(refName);
        }
      }
    }
    for (const sName of schemaNames) {
      expect(
        reachable.has(sName),
        `unreferenced schema leaked in tenant openapi: ${sName}`,
      ).toBe(true);
    }

    // 5. 平台管理端点 GET /platform/* 不接受池站点自定义 allowedCorsOrigins
    const widgetCorsRes = await workerFetch(env, `/t/${slugA}/platform/login-methods`, {
      method: "GET",
      headers: { Origin: widgetOrigin },
    });
    expect(widgetCorsRes.status).toBe(200);
    expect(widgetCorsRes.headers.get("access-control-allow-origin")).toBe(widgetOrigin);

    for (const adminPath of ["/platform/tenants", "/platform/users", `/t/${slugA}/platform/users`]) {
      const adminCorsRes = await workerFetch(
        env,
        adminPath,
        {
          method: "GET",
          headers: { Origin: widgetOrigin },
        },
        superAdmin.jar,
      );
      expect(
        adminCorsRes.headers.get("access-control-allow-origin"),
        `platform admin path ${adminPath} must not echo site allowedCorsOrigins`,
      ).toBeNull();
    }

    const adminPreflight = await workerFetch(env, "/platform/tenants", {
      method: "OPTIONS",
      headers: {
        Origin: widgetOrigin,
        "Access-Control-Request-Method": "GET",
      },
    });
    expect(adminPreflight.status).toBe(403);
  });
});

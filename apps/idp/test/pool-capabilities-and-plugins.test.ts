import { env } from "cloudflare:test";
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

function nextIp(): string {
  seq += 1;
  return `198.51.100.${(seq % 200) + 20}`;
}

const publicDnsResolver = async () => ["93.184.216.34"];

async function verifyStandardWebhookSignature(params: {
  secret: string;
  msgId: string;
  timestamp: string;
  body: string;
  signatureHeader: string;
}): Promise<boolean> {
  const rawKey = params.secret.startsWith("whsec_")
    ? Uint8Array.from(atob(params.secret.slice(6)), (c) => c.charCodeAt(0))
    : new TextEncoder().encode(params.secret);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    rawKey,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sigBytes = new Uint8Array(
    await crypto.subtle.sign(
      "HMAC",
      cryptoKey,
      new TextEncoder().encode(`${params.msgId}.${params.timestamp}.${params.body}`),
    ),
  );
  let bin = "";
  for (let i = 0; i < sigBytes.length; i++) bin += String.fromCharCode(sigBytes[i]!);
  const expected = `v1,${btoa(bin)}`;
  return params.signatureHeader.split(/\s+/).includes(expected);
}

async function createSuperAdmin(baseEnv: Env): Promise<AdminActor> {
  const slug = nextId("m2-admin");
  const user = await registerVerifyAndSignIn(baseEnv, {
    email: `${slug}@example.com`,
    password: "StrongPassword#2026!",
    name: `Super Admin ${slug}`,
  });

  await baseEnv.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
    .bind(user.userId)
    .run();

  const enableRes = await workerFetch(
    baseEnv,
    "/two-factor/enable",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: user.password }),
    },
    user.jar,
  );
  expect(enableRes.status).toBe(200);
  const { totpURI } = (await enableRes.json()) as { totpURI: string };
  const secret = new URL(totpURI).searchParams.get("secret") ?? "";

  const verifyRes = await workerFetch(
    baseEnv,
    "/two-factor/verify-totp",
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

async function createTenantPool(
  baseEnv: Env,
  admin: AdminActor,
  name: string,
  slug: string,
): Promise<{ tenant: { id: string; slug: string }; defaultPool: { id: string; slug: string } }> {
  const res = await workerFetch(
    baseEnv,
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
  const patchRes = await workerFetch(
    baseEnv,
    `/platform/pools/${data.defaultPool.id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signupEnabled: true }),
    },
    admin.jar,
  );
  expect(patchRes.status).toBe(200);
  return data;
}

async function setPoolCapabilities(
  baseEnv: Env,
  admin: AdminActor,
  poolId: string,
  capabilities: Record<string, boolean>,
): Promise<Response> {
  return workerFetch(
    baseEnv,
    `/platform/pools/${poolId}/capabilities`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        capabilities,
        totpCode: await generateTotpCode(admin.totpSecret),
      }),
    },
    admin.jar,
  );
}

describe("M2 池级能力开关、插件多池隔离、短信网关、设备码、SSO 发现与租户 OpenAPI (workerd + D1)", () => {
  it("1) 池未开启能力对应端点返 404，写入超平台上限能力被拒，开启后生效", async () => {
    const restrictedEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
      DISABLED_CAPABILITIES: "sso",
    };
    const superAdmin = await createSuperAdmin(restrictedEnv);
    const tenantSlug = nextId("cap-gate");
    const { defaultPool } = await createTenantPool(restrictedEnv, superAdmin, "Cap Gate Org", tenantSlug);

    // 1. 尝试在池级开启超出平台上限的能力（sso 已被平台禁用）-> 400/403 拒绝
    const overCeilingRes = await setPoolCapabilities(restrictedEnv, superAdmin, defaultPool.id, {
      sso: true,
    });
    expect([400, 403]).toContain(overCeilingRes.status);

    // 2. 在池级显式关闭 organization / apiKey / deviceAuthorization / phoneNumber -> 对应端点全部返 404
    const fullEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
      PLATFORM_CAPABILITIES: JSON.stringify({
        organization: true,
        apiKey: true,
        deviceAuthorization: true,
        sso: true,
        phoneNumber: true,
      }),
    };
    const disablePoolRes = await setPoolCapabilities(fullEnv, superAdmin, defaultPool.id, {
      organization: false,
      apiKey: false,
      deviceAuthorization: false,
      sso: false,
      phoneNumber: false,
    });
    expect(disablePoolRes.status).toBe(200);

    const disabledEndpoints: Array<[string, string]> = [
      ["GET", `/t/${tenantSlug}/organization/list`],
      ["GET", `/t/${tenantSlug}/api-key/list`],
      ["POST", `/t/${tenantSlug}/device/code`],
      ["POST", `/t/${tenantSlug}/sign-in/sso`],
      ["POST", `/t/${tenantSlug}/phone-number/send-otp`],
    ];
    for (const [method, path] of disabledEndpoints) {
      const res = await workerFetch(fullEnv, path, {
        method,
        headers: method === "POST" ? { "Content-Type": "application/json" } : {},
        body: method === "POST" ? JSON.stringify({}) : undefined,
      });
      expect(res.status, `expected 404 for disabled capability endpoint ${method} ${path}`).toBe(404);
    }

    // 3. 在平台上限内开启池能力后，端点不再返回 404
    const enablePoolRes = await setPoolCapabilities(fullEnv, superAdmin, defaultPool.id, {
      organization: true,
      apiKey: true,
      deviceAuthorization: true,
      sso: true,
      phoneNumber: true,
    });
    expect(enablePoolRes.status).toBe(200);

    const orgListRes = await workerFetch(fullEnv, `/t/${tenantSlug}/organization/list`, {
      method: "GET",
    });
    expect(orgListRes.status).not.toBe(404);
  });

  it("2 & 3) 跨池隔离 organization / team / organizationRole / apiKey 与动态角色权限校验", async () => {
    const testEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
      PLATFORM_CAPABILITIES: JSON.stringify({ organization: true, apiKey: true }),
    };
    const superAdmin = await createSuperAdmin(testEnv);
    const slugA = nextId("iso-org-a");
    const slugB = nextId("iso-org-b");
    const { defaultPool: poolA } = await createTenantPool(testEnv, superAdmin, "Iso Org A", slugA);
    const { defaultPool: poolB } = await createTenantPool(testEnv, superAdmin, "Iso Org B", slugB);

    expect(
      (await setPoolCapabilities(testEnv, superAdmin, poolA.id, { organization: true, apiKey: true })).status,
    ).toBe(200);
    expect(
      (await setPoolCapabilities(testEnv, superAdmin, poolB.id, { organization: true, apiKey: true })).status,
    ).toBe(200);

    const userA = await registerVerifyAndSignIn(
      testEnv,
      { email: `owner-a-${nextId("u")}@example.com`, password: "StrongUserPassword#2026!", name: "Owner A" },
      undefined,
      `/t/${slugA}`,
    );
    const memberA = await registerVerifyAndSignIn(
      testEnv,
      { email: `member-a-${nextId("u")}@example.com`, password: "StrongUserPassword#2026!", name: "Member A" },
      undefined,
      `/t/${slugA}`,
    );
    const userB = await registerVerifyAndSignIn(
      testEnv,
      { email: `owner-b-${nextId("u")}@example.com`, password: "StrongUserPassword#2026!", name: "Owner B" },
      undefined,
      `/t/${slugB}`,
    );

    // 池 A 创建组织、团队、动态角色与 API Key
    const createOrgRes = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Pool A Corp", slug: `org-a-${Date.now()}` }),
      },
      userA.jar,
    );
    expect(createOrgRes.status, `create org failed: ${createOrgRes.status}`).toBe(200);
    const orgA = (await createOrgRes.json()) as { id: string };
    expect(orgA.id).toBeTruthy();

    const createTeamRes = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/create-team`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Core Eng", organizationId: orgA.id }),
      },
      userA.jar,
    );
    expect(createTeamRes.status, `create team failed: ${createTeamRes.status}`).toBe(200);
    const teamA = (await createTeamRes.json()) as { id: string };
    expect(teamA.id).toBeTruthy();

    // 动态角色：只读角色（无 member:delete / organization:update 权限）与高权限角色（含 organization:update）
    const createReadonlyRoleRes = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/create-role`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgA.id,
          role: "custom_viewer",
          permission: { invitation: ["create"] },
        }),
      },
      userA.jar,
    );
    expect(createReadonlyRoleRes.status, `create readonly role failed: ${createReadonlyRoleRes.status}`).toBe(200);

    const createEditorRoleRes = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/create-role`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgA.id,
          role: "custom_editor",
          permission: { organization: ["update"] },
        }),
      },
      userA.jar,
    );
    expect(createEditorRoleRes.status, `create editor role failed: ${createEditorRoleRes.status}`).toBe(200);

    // 将 memberA 加入组织并赋予 custom_viewer 角色，验证动态角色权限：无 organization:update 权限被拒，切到 custom_editor 后通过
    const nowIso = new Date().toISOString();
    const memberRowId = `mem_${Date.now()}_${seq++}`;
    await testEnv.DB.prepare(
      `INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt", "poolId")
       VALUES (?, ?, ?, 'custom_viewer', ?, ?)`,
    )
      .bind(memberRowId, orgA.id, memberA.userId, nowIso, poolA.id)
      .run();

    const setActiveMember = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/set-active`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgA.id }),
      },
      memberA.jar,
    );
    expect(setActiveMember.status).toBe(200);

    const deniedPermRes = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/has-permission`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions: { organization: ["update"] } }),
      },
      memberA.jar,
    );
    expect(deniedPermRes.status).toBe(200);
    expect(((await deniedPermRes.json()) as { success?: boolean }).success).toBe(false);

    const deniedUpdateOrg = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/update`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgA.id, data: { name: "Unauthorized Rename" } }),
      },
      memberA.jar,
    );
    expect([401, 403]).toContain(deniedUpdateOrg.status);

    // 授予 custom_editor 动态角色后，has-permission 与 update 均通过
    const promoteRoleRes = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/update-member-role`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: orgA.id,
          memberId: memberRowId,
          role: "custom_editor",
        }),
      },
      userA.jar,
    );
    expect(promoteRoleRes.status, `update-member-role failed: ${promoteRoleRes.status}`).toBe(200);

    const allowedPermRes = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/has-permission`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions: { organization: ["update"] } }),
      },
      memberA.jar,
    );
    expect(allowedPermRes.status).toBe(200);
    expect(((await allowedPermRes.json()) as { success?: boolean }).success).toBe(true);

    const allowedUpdateOrg = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/update`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: orgA.id, data: { name: "Authorized Rename" } }),
      },
      memberA.jar,
    );
    expect(allowedUpdateOrg.status).toBe(200);

    // 池 A 创建 API Key
    const createKeyRes = await workerFetch(
      testEnv,
      `/t/${slugA}/api-key/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Pool A Service Key" }),
      },
      userA.jar,
    );
    expect(createKeyRes.status, `create api-key failed: ${createKeyRes.status}`).toBe(200);
    const keyA = (await createKeyRes.json()) as { id: string; key: string };
    expect(keyA.id).toBeTruthy();

    // 跨池隔离：池 B 用户绝不能访问或读取池 A 的 org / team / role / apiKey
    const crossOrgRes = await workerFetch(
      testEnv,
      `/t/${slugB}/organization/get-full-organization?organizationId=${encodeURIComponent(orgA.id)}`,
      { method: "GET" },
      userB.jar,
    );
    if (crossOrgRes.status === 200) {
      expect(await crossOrgRes.json()).toBeNull();
    } else {
      expect([400, 403, 404]).toContain(crossOrgRes.status);
    }

    const crossTeamsRes = await workerFetch(
      testEnv,
      `/t/${slugB}/organization/list-teams?organizationId=${encodeURIComponent(orgA.id)}`,
      { method: "GET" },
      userB.jar,
    );
    if (crossTeamsRes.status === 200) {
      const teamsBody = await crossTeamsRes.json();
      expect(Array.isArray(teamsBody) ? teamsBody.length : 0).toBe(0);
    } else {
      expect([400, 403, 404]).toContain(crossTeamsRes.status);
    }

    const crossRolesRes = await workerFetch(
      testEnv,
      `/t/${slugB}/organization/list-roles?organizationId=${encodeURIComponent(orgA.id)}`,
      { method: "GET" },
      userB.jar,
    );
    if (crossRolesRes.status === 200) {
      const rolesBody = await crossRolesRes.json();
      expect(Array.isArray(rolesBody) ? rolesBody.length : 0).toBe(0);
    } else {
      expect([400, 403, 404]).toContain(crossRolesRes.status);
    }

    const crossKeyGetRes = await workerFetch(
      testEnv,
      `/t/${slugB}/api-key/get?id=${encodeURIComponent(keyA.id)}`,
      { method: "GET" },
      userB.jar,
    );
    expect([400, 403, 404]).toContain(crossKeyGetRes.status);

    const crossKeyListRes = await workerFetch(
      testEnv,
      `/t/${slugB}/api-key/list`,
      { method: "GET" },
      userB.jar,
    );
    expect(crossKeyListRes.status).toBe(200);
    const keyListB = (await crossKeyListRes.json()) as Array<{ id: string }> | { apiKeys?: Array<{ id: string }> };
    const itemsB = Array.isArray(keyListB) ? keyListB : (keyListB.apiKeys ?? []);
    expect(itemsB.some((k) => k.id === keyA.id)).toBe(false);
  });

  it("6) 短信网关：未测通拒开 phone_otp、SSRF 内网拦截、测通后 Standard Webhooks 签名发 OTP 与配额限流", async () => {
    const capturedSmsRequests: Array<{
      url: string;
      headers: Record<string, string>;
      body: string;
    }> = [];
    const mockSmsFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headersObj: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => {
        headersObj[k.toLowerCase()] = v;
      });
      capturedSmsRequests.push({
        url,
        headers: headersObj,
        body: String(init?.body ?? ""),
      });
      return Response.json({ ok: true, id: `sms-${capturedSmsRequests.length}` }, { status: 200 });
    };

    const prodSmsEnv: Env = {
      ...env,
      ENVIRONMENT: "prod",
      PLATFORM_SIGNUP_ENABLED: "true",
      PLATFORM_CAPABILITIES: JSON.stringify({ phoneNumber: true }),
      SMS_SENDER: undefined,
      SMS_API_URL: undefined,
      SMS_COOLDOWN_SECONDS: "60",
      SMS_DAILY_LIMIT: "2",
      OUTBOUND_FETCH: mockSmsFetch,
      OUTBOUND_DNS_RESOLVER: publicDnsResolver,
    };
    const superAdmin = await createSuperAdmin(prodSmsEnv);
    const tenantSlug = nextId("sms-gw");
    const { tenant, defaultPool } = await createTenantPool(prodSmsEnv, superAdmin, "SMS Pool Org", tenantSlug);

    expect(
      (await setPoolCapabilities(prodSmsEnv, superAdmin, defaultPool.id, { phoneNumber: true })).status,
    ).toBe(200);

    // 1. SSRF 拦截：内网/元数据/非 HTTPS 地址均被 400 拒绝
    for (const badUrl of [
      "https://169.254.169.254/sms",
      "https://127.0.0.1/sms",
      "http://sms.acme.example/send",
    ]) {
      const ssrfRes = await workerFetch(
        prodSmsEnv,
        `/platform/pools/${defaultPool.id}/sms-gateway`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            enabled: true,
            endpointUrl: badUrl,
            totpCode: await generateTotpCode(superAdmin.totpSecret),
          }),
        },
        superAdmin.jar,
      );
      expect(ssrfRes.status, `expected 400 for SSRF url ${badUrl}`).toBe(400);
    }

    // 2. 配置合法公网网关（但尚未测通 verified=false），尝试在策略开启 phone_otp -> 400 拒绝
    const putGwRes = await workerFetch(
      prodSmsEnv,
      `/platform/pools/${defaultPool.id}/sms-gateway`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          endpointUrl: "https://sms.acme.example/send",
          cooldownSeconds: 60,
          dailyLimit: 2,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(putGwRes.status).toBe(200);
    const putGwData = (await putGwRes.json()) as {
      secret: string;
      gateway: { verified: boolean };
    };
    expect(putGwData.gateway.verified).toBe(false);
    expect(putGwData.secret.startsWith("whsec_")).toBe(true);

    const enablePhoneBeforeTest = await workerFetch(
      prodSmsEnv,
      `/platform/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "phone_otp"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(enablePhoneBeforeTest.status).toBe(400);

    // 3. 测通短信网关（POST /test）-> 校验 Standard Webhooks 签名且落库 verified=true
    const testGwRes = await workerFetch(
      prodSmsEnv,
      `/platform/pools/${defaultPool.id}/sms-gateway/test`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber: "+14155550100" }),
      },
      superAdmin.jar,
    );
    expect(testGwRes.status, `test sms gateway failed: ${testGwRes.status}`).toBe(200);
    expect(capturedSmsRequests.length).toBe(1);
    const testReq = capturedSmsRequests[0]!;
    expect(testReq.headers["webhook-id"]).toBeTruthy();
    expect(testReq.headers["webhook-timestamp"]).toBeTruthy();
    expect(testReq.headers["webhook-signature"]).toBeTruthy();
    expect(
      await verifyStandardWebhookSignature({
        secret: putGwData.secret,
        msgId: testReq.headers["webhook-id"]!,
        timestamp: testReq.headers["webhook-timestamp"]!,
        body: testReq.body,
        signatureHeader: testReq.headers["webhook-signature"]!,
      }),
    ).toBe(true);

    // 4. 测通后允许在平台与租户策略开启 phone_otp
    const enablePlatformPhone = await workerFetch(
      prodSmsEnv,
      `/platform/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "phone_otp"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(enablePlatformPhone.status).toBe(200);

    const enablePhoneAfterTest = await workerFetch(
      prodSmsEnv,
      `/platform/tenants/${tenant.id}/policy`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          loginMethods: ["email_password", "phone_otp"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(enablePhoneAfterTest.status).toBe(200);

    // 5. 触发池内 /phone-number/send-otp -> 通过网关投递含 Standard Webhooks 签名的 OTP，二次触发冷却限流 429
    const phone = "+14155550199";
    const sendOtp1 = await workerFetch(prodSmsEnv, `/t/${tenantSlug}/phone-number/send-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": nextIp() },
      body: JSON.stringify({ phoneNumber: phone }),
    });
    expect(sendOtp1.status, `send-otp failed: ${sendOtp1.status}`).toBe(200);
    expect(capturedSmsRequests.length).toBe(2);
    const otpReq = capturedSmsRequests[1]!;
    expect(
      await verifyStandardWebhookSignature({
        secret: putGwData.secret,
        msgId: otpReq.headers["webhook-id"]!,
        timestamp: otpReq.headers["webhook-timestamp"]!,
        body: otpReq.body,
        signatureHeader: otpReq.headers["webhook-signature"]!,
      }),
    ).toBe(true);
    const otpPayload = JSON.parse(otpReq.body) as { phoneNumber?: string; code?: string };
    expect(otpPayload.phoneNumber).toBe(phone);
    expect(otpPayload.code).toMatch(/^\d{6}$/);

    // 立即重发同手机号触发冷却限流 429
    const sendOtp2 = await workerFetch(prodSmsEnv, `/t/${tenantSlug}/phone-number/send-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": nextIp() },
      body: JSON.stringify({ phoneNumber: phone }),
    });
    expect(sendOtp2.status).toBe(429);
  });

  it("8) /device/code → approve → token 设备码闭环、/platform/sso/discover 池隔离与限流、GET /platform/openapi/tenant.json 严格过滤", async () => {
    const testEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
      PLATFORM_CAPABILITIES: JSON.stringify({
        deviceAuthorization: true,
        sso: true,
        organization: true,
        openAPI: true,
      }),
    };
    const superAdmin = await createSuperAdmin(testEnv);
    const slugA = nextId("dev-sso-a");
    const slugB = nextId("dev-sso-b");
    const { tenant: tenantA, defaultPool: poolA } = await createTenantPool(
      testEnv,
      superAdmin,
      "Device SSO A",
      slugA,
    );
    const { defaultPool: poolB } = await createTenantPool(testEnv, superAdmin, "Device SSO B", slugB);

    expect(
      (
        await setPoolCapabilities(testEnv, superAdmin, poolA.id, {
          deviceAuthorization: true,
          sso: true,
          organization: true,
        })
      ).status,
    ).toBe(200);
    expect(
      (await setPoolCapabilities(testEnv, superAdmin, poolB.id, { sso: true })).status,
    ).toBe(200);

    // 1. 设备码闭环：/device/code -> 用户登录 /device/approve -> /device/token
    const deviceCodeRes = await workerFetch(testEnv, `/t/${slugA}/device/code`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: "cli-device-app", scope: "openid profile" }),
    });
    expect(deviceCodeRes.status, `device/code failed: ${deviceCodeRes.status}`).toBe(200);
    const deviceCodeData = (await deviceCodeRes.json()) as {
      device_code: string;
      user_code: string;
    };
    expect(deviceCodeData.device_code).toBeTruthy();
    expect(deviceCodeData.user_code).toBeTruthy();

    const poolUser = await registerVerifyAndSignIn(
      testEnv,
      { email: `dev-user-${nextId("u")}@example.com`, password: "StrongUserPassword#2026!", name: "Device User" },
      undefined,
      `/t/${slugA}`,
    );

    // 1.5 验证 /device HTML 页面 vs JSON API 精确分流（ui-hosting.ts）
    const deviceHtmlBare = await workerFetch(testEnv, `/t/${slugA}/device`, { method: "GET" });
    expect(deviceHtmlBare.status).toBe(200);
    expect((deviceHtmlBare.headers.get("content-type") ?? "").toLowerCase()).toContain("text/html");
    expect(deviceHtmlBare.headers.get("x-frame-options")).toBe("DENY");
    await deviceHtmlBare.text();

    const deviceHtmlWithCode = await workerFetch(
      testEnv,
      `/t/${slugA}/device?user_code=${encodeURIComponent(deviceCodeData.user_code)}`,
      { method: "GET", headers: { Accept: "text/html,application/xhtml+xml" } },
    );
    expect(deviceHtmlWithCode.status).toBe(200);
    expect((deviceHtmlWithCode.headers.get("content-type") ?? "").toLowerCase()).toContain("text/html");
    await deviceHtmlWithCode.text();

    // Better Auth 1.7.29 设备码流程：带 Accept: application/json（或无 text/html）调用 GET /device?user_code=... 透传 API 认领
    const claimDeviceRes = await workerFetch(
      testEnv,
      `/t/${slugA}/device?user_code=${encodeURIComponent(deviceCodeData.user_code)}`,
      { method: "GET", headers: { Accept: "application/json" } },
      poolUser.jar,
    );
    expect(claimDeviceRes.status, `device claim failed: ${claimDeviceRes.status}`).toBe(200);
    expect((claimDeviceRes.headers.get("content-type") ?? "").toLowerCase()).toContain("application/json");
    await claimDeviceRes.text();

    const approveRes = await workerFetch(
      testEnv,
      `/t/${slugA}/device/approve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userCode: deviceCodeData.user_code }),
      },
      poolUser.jar,
    );
    expect(approveRes.status, `device/approve failed: ${approveRes.status}`).toBe(200);
    await approveRes.text();

    const tokenRes = await workerFetch(testEnv, `/t/${slugA}/device/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        device_code: deviceCodeData.device_code,
        client_id: "cli-device-app",
      }),
    });
    expect(tokenRes.status, `device/token failed: ${tokenRes.status}`).toBe(200);
    const tokenData = (await tokenRes.json()) as { access_token?: string };
    expect(tokenData.access_token).toBeTruthy();

    // 2. /platform/sso/discover：池 A 绑定企业 SSO 域名 corp-a.example，池 A 命中、池 B 不泄露、超 30 次/分触发 429
    const providerId = `oidc-corp-a-${Date.now()}`;
    await testEnv.DB.prepare(
      `INSERT INTO "ssoProvider" ("id", "issuer", "domain", "providerId", "userId", "poolId")
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
      .bind(`sp_${Date.now()}`, "https://idp.corp-a.example", "corp-a.example", providerId, poolUser.userId, poolA.id)
      .run();
    await testEnv.DB.prepare(
      `INSERT INTO "cidSsoTenantBinding" ("id", "tenantId", "poolId", "providerId", "enabled", "createdBy", "createdAt")
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    )
      .bind(`sb_${Date.now()}`, tenantA.id, poolA.id, providerId, superAdmin.userId, new Date().toISOString())
      .run();

    // 验证 /platform/login-methods 暴露当前池 ssoDomains
    const methodsRes = await workerFetch(testEnv, `/t/${slugA}/platform/login-methods`);
    expect(methodsRes.status).toBe(200);
    const methodsBody = (await methodsRes.json()) as PublicLoginMethodsResponse;
    expect((methodsBody.ssoDomains ?? []).some((d) => d.providerId === providerId)).toBe(true);

    const discoverIp = nextIp();
    const hitRes = await workerFetch(testEnv, `/t/${slugA}/platform/sso/discover`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": discoverIp },
      body: JSON.stringify({ email: "alice@corp-a.example" }),
    });
    expect(hitRes.status).toBe(200);
    const hitBody = (await hitRes.json()) as SsoDiscoveryResultDto;
    expect(hitBody.matched).toBe(true);
    expect(hitBody.providerId).toBe(providerId);

    // 池 B 用同一邮箱探测，绝不泄露池 A SSO 信息
    const crossMissRes = await workerFetch(testEnv, `/t/${slugB}/platform/sso/discover`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "cf-connecting-ip": nextIp() },
      body: JSON.stringify({ email: "alice@corp-a.example" }),
    });
    expect(crossMissRes.status).toBe(200);
    expect(((await crossMissRes.json()) as SsoDiscoveryResultDto).matched).toBe(false);

    // 同 IP 高频探测超过 30 次/分触发 429 防枚举限流
    let rateLimited = false;
    for (let i = 0; i < 35; i++) {
      const r = await workerFetch(testEnv, `/t/${slugA}/platform/sso/discover`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "cf-connecting-ip": discoverIp },
        body: JSON.stringify({ email: `probe-${i}@unknown.example` }),
      });
      await r.text();
      if (r.status === 429) {
        rateLimited = true;
        break;
      }
    }
    expect(rateLimited).toBe(true);

    // 3. GET /platform/openapi/tenant.json：存在且仅含 Experience/Account/M2M/Widget，严禁暴露 /platform/tenants 等平台管理端点
    const openApiRes = await workerFetch(testEnv, `/t/${slugA}/platform/openapi/tenant.json`, {
      method: "GET",
    });
    expect(openApiRes.status, `tenant openapi failed: ${openApiRes.status}`).toBe(200);
    const openApiDoc = (await openApiRes.json()) as {
      openapi?: string;
      paths?: Record<string, unknown>;
    };
    const pathKeys = Object.keys(openApiDoc.paths ?? {});
    expect(pathKeys.length).toBeGreaterThan(0);
    expect(pathKeys.some((p) => p.startsWith("/platform/m2m/"))).toBe(true);
    expect(pathKeys.some((p) => p.startsWith("/platform/widgets/api/"))).toBe(true);
    expect(pathKeys.some((p) => p === "/platform/tenants" || p.startsWith("/platform/tenants/"))).toBe(false);
    expect(pathKeys.some((p) => p === "/platform/admins" || p.startsWith("/platform/admins/"))).toBe(false);
    expect(pathKeys.some((p) => p === "/admin" || p.startsWith("/admin/"))).toBe(false);
    expect(pathKeys.some((p) => p === "/platform/settings")).toBe(false);

    // 平台未开启 openAPI 能力 -> 返回 404
    const closedOpenApiEnv: Env = {
      ...testEnv,
      PLATFORM_CAPABILITIES: JSON.stringify({ openAPI: false }),
    };
    const closedOpenApiRes = await workerFetch(closedOpenApiEnv, `/t/${slugB}/platform/openapi/tenant.json`, {
      method: "GET",
    });
    expect(closedOpenApiRes.status).toBe(404);
    await closedOpenApiRes.text();
    // 等待 Better Auth 内置 rateLimit 异步落盘完成，避免 vitest-pool-workers 回收 D1 孤立存储时残留 -shm
    await new Promise((r) => setTimeout(r, 50));
  });

  it("9) R2-2 & R4: 组织级 API Key 创建与列表查询闭环（不落入个人 Key）及跨池同 providerId 的 cidSsoTenantBinding 不冲突", async () => {
    const testEnv: Env = {
      ...env,
      ENVIRONMENT: "dev",
      PLATFORM_SIGNUP_ENABLED: "true",
      PLATFORM_CAPABILITIES: JSON.stringify({ organization: true, apiKey: true, sso: true }),
    };
    const superAdmin = await createSuperAdmin(testEnv);
    const slugA = nextId("orgkey-a");
    const slugB = nextId("orgkey-b");
    const { tenant: tenantA, defaultPool: poolA } = await createTenantPool(
      testEnv,
      superAdmin,
      "OrgKey Org A",
      slugA,
    );
    const { tenant: tenantB, defaultPool: poolB } = await createTenantPool(
      testEnv,
      superAdmin,
      "OrgKey Org B",
      slugB,
    );

    expect(
      (await setPoolCapabilities(testEnv, superAdmin, poolA.id, { organization: true, apiKey: true, sso: true })).status,
    ).toBe(200);
    expect(
      (await setPoolCapabilities(testEnv, superAdmin, poolB.id, { organization: true, apiKey: true, sso: true })).status,
    ).toBe(200);

    const ownerA = await registerVerifyAndSignIn(
      testEnv,
      { email: `orgkey-owner-${nextId("u")}@example.com`, password: "StrongUserPassword#2026!", name: "OrgKey Owner" },
      undefined,
      `/t/${slugA}`,
    );

    const createOrgRes = await workerFetch(
      testEnv,
      `/t/${slugA}/organization/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Keyed Corp", slug: `keyed-${slugA}` }),
      },
      ownerA.jar,
    );
    expect(createOrgRes.status).toBe(200);
    const orgA = (await createOrgRes.json()) as { id: string };

    // 1. 创建个人 Key 与组织级 API Key（configId: "organization", organizationId: orgA.id）
    const personalKeyRes = await workerFetch(
      testEnv,
      `/t/${slugA}/api-key/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Personal Key" }),
      },
      ownerA.jar,
    );
    expect(personalKeyRes.status, `create personal api-key failed: ${personalKeyRes.status}`).toBe(200);
    const personalKey = (await personalKeyRes.json()) as { id: string; configId?: string; referenceId?: string };

    const orgKeyRes = await workerFetch(
      testEnv,
      `/t/${slugA}/api-key/create`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Organization Key",
          configId: "organization",
          organizationId: orgA.id,
        }),
      },
      ownerA.jar,
    );
    expect(orgKeyRes.status, `create org api-key failed: ${orgKeyRes.status}`).toBe(200);
    const orgKey = (await orgKeyRes.json()) as { id: string; configId?: string; referenceId?: string };
    expect(orgKey.id).toBeTruthy();
    expect(orgKey.configId).toBe("organization");
    expect(orgKey.referenceId).toBe(orgA.id);

    // 个人列表只含个人 Key，不含组织 Key；组织列表只含组织 Key，不含个人 Key
    const listPersonalRes = await workerFetch(
      testEnv,
      `/t/${slugA}/api-key/list`,
      { method: "GET" },
      ownerA.jar,
    );
    expect(listPersonalRes.status).toBe(200);
    const listPersonalBody = (await listPersonalRes.json()) as { apiKeys?: Array<{ id: string }> } | Array<{ id: string }>;
    const personalItems = Array.isArray(listPersonalBody) ? listPersonalBody : (listPersonalBody.apiKeys ?? []);
    expect(personalItems.some((k) => k.id === personalKey.id)).toBe(true);
    expect(personalItems.some((k) => k.id === orgKey.id)).toBe(false);

    const listOrgRes = await workerFetch(
      testEnv,
      `/t/${slugA}/api-key/list?configId=organization&organizationId=${encodeURIComponent(orgA.id)}`,
      { method: "GET" },
      ownerA.jar,
    );
    expect(listOrgRes.status, `list org api-key failed: ${listOrgRes.status}`).toBe(200);
    const listOrgBody = (await listOrgRes.json()) as { apiKeys?: Array<{ id: string; configId?: string }> } | Array<{ id: string; configId?: string }>;
    const orgItems = Array.isArray(listOrgBody) ? listOrgBody : (listOrgBody.apiKeys ?? []);
    expect(orgItems.some((k) => k.id === orgKey.id)).toBe(true);
    expect(orgItems.some((k) => k.id === personalKey.id)).toBe(false);

    // 2. R4: cidSsoTenantBinding 使用 (poolId, providerId) 复合唯一，跨池同 providerId 不冲突，同池重复冲突
    const sharedProviderId = `shared-oidc-${Date.now()}`;
    const nowIso = new Date().toISOString();
    await testEnv.DB.prepare(
      `INSERT INTO "cidSsoTenantBinding" ("id", "tenantId", "poolId", "providerId", "enabled", "createdBy", "createdAt")
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    )
      .bind(`sb_a_${Date.now()}`, tenantA.id, poolA.id, sharedProviderId, superAdmin.userId, nowIso)
      .run();

    await testEnv.DB.prepare(
      `INSERT INTO "cidSsoTenantBinding" ("id", "tenantId", "poolId", "providerId", "enabled", "createdBy", "createdAt")
       VALUES (?, ?, ?, ?, 1, ?, ?)`,
    )
      .bind(`sb_b_${Date.now()}`, tenantB.id, poolB.id, sharedProviderId, superAdmin.userId, nowIso)
      .run();

    await expect(
      testEnv.DB.prepare(
        `INSERT INTO "cidSsoTenantBinding" ("id", "tenantId", "poolId", "providerId", "enabled", "createdBy", "createdAt")
         VALUES (?, ?, ?, ?, 1, ?, ?)`,
      )
        .bind(`sb_dup_${Date.now()}`, tenantA.id, poolA.id, sharedProviderId, superAdmin.userId, nowIso)
        .run(),
    ).rejects.toThrow();
  });
});

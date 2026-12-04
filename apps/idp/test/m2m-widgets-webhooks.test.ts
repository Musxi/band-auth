import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode, runScheduledMaintenance } from "@idp/auth";
import type { TenantWebhookDto, WidgetTokenResponseDto } from "@idp/contracts";
import type { Env } from "../src/index";
import {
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

const publicDnsResolver = async () => ["93.184.216.34"];

function toBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function decodeJwtPart(segment: string): Record<string, unknown> {
  const b64 = segment.replace(/-/g, "+").replace(/_/g, "/");
  const pad = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return JSON.parse(atob(pad)) as Record<string, unknown>;
}

async function signCustomEd25519Jwt(params: {
  privateKey: CryptoKey;
  header: Record<string, unknown>;
  payload: Record<string, unknown>;
}): Promise<string> {
  const enc = new TextEncoder();
  const h = toBase64Url(enc.encode(JSON.stringify(params.header)));
  const p = toBase64Url(enc.encode(JSON.stringify(params.payload)));
  const input = `${h}.${p}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, params.privateKey, enc.encode(input)));
  return `${input}.${toBase64Url(sig)}`;
}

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
  const slug = nextId("m2-sec-admin");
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

async function createTenantAndSite(
  baseEnv: Env,
  admin: AdminActor,
  params: { tenantName: string; tenantSlug: string; siteName: string; m2mScopes: string[]; allowedCorsOrigins?: string[] },
) {
  const tRes = await workerFetch(
    baseEnv,
    "/platform/tenants",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: params.tenantName, slug: params.tenantSlug }),
    },
    admin.jar,
  );
  expect(tRes.status).toBe(201);
  const { tenant, defaultPool } = (await tRes.json()) as {
    tenant: { id: string; slug: string };
    defaultPool: { id: string; slug: string };
  };

  await workerFetch(
    baseEnv,
    `/platform/pools/${defaultPool.id}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ signupEnabled: true }),
    },
    admin.jar,
  );

  const sRes = await workerFetch(
    baseEnv,
    "/platform/sites",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: tenant.id,
        poolId: defaultPool.id,
        displayName: params.siteName,
        redirectUris: [`https://${params.tenantSlug}.example.test/cb`],
        m2mScopes: params.m2mScopes,
        ...(params.allowedCorsOrigins ? { allowedCorsOrigins: params.allowedCorsOrigins } : {}),
      }),
    },
    admin.jar,
  );
  expect(sRes.status, `create site failed: ${sRes.status}`).toBe(201);
  const { site, credentials } = (await sRes.json()) as {
    site: { id: string; clientId: string };
    credentials: { clientId: string; clientSecret: string };
  };
  return { tenant, pool: defaultPool, site, credentials };
}

describe("M2 M2M 机对机 API、Widget Token 安全矩阵与租户 Webhook 投递 (workerd + D1)", () => {
  it("4) M2M：错凭据 401、缺 scope 403、跨池 sub 403、正常 CRUD 脱敏且全量写 actorRole=m2m 审计", async () => {
    const testEnv: Env = { ...env, ENVIRONMENT: "dev", PLATFORM_SIGNUP_ENABLED: "true" };
    const superAdmin = await createSuperAdmin(testEnv);

    const slugA = nextId("m2m-a");
    const slugB = nextId("m2m-b");
    const a = await createTenantAndSite(testEnv, superAdmin, {
      tenantName: "M2M Corp A",
      tenantSlug: slugA,
      siteName: "M2M App A",
      m2mScopes: ["users:read", "users:manage", "claims:write"],
    });
    const b = await createTenantAndSite(testEnv, superAdmin, {
      tenantName: "M2M Corp B",
      tenantSlug: slugB,
      siteName: "M2M App B",
      m2mScopes: ["users:read", "users:manage"],
    });

    const basicA = `Basic ${btoa(`${a.credentials.clientId}:${a.credentials.clientSecret}`)}`;
    const basicBad = `Basic ${btoa(`${a.credentials.clientId}:wrong-secret-value`)}`;
    const basicB = `Basic ${btoa(`${b.credentials.clientId}:${b.credentials.clientSecret}`)}`;

    // 1. 错误凭据 -> 401
    const badCredRes = await workerFetch(testEnv, `/t/${slugA}/platform/m2m/users`, {
      method: "GET",
      headers: { Authorization: basicBad },
    });
    expect(badCredRes.status).toBe(401);

    // 2. 缺 scope -> 403（站点 A 未授 audit:read 与 orgs:manage）
    const noAuditScope = await workerFetch(testEnv, `/t/${slugA}/platform/m2m/audit-logs`, {
      method: "GET",
      headers: { Authorization: basicA },
    });
    expect(noAuditScope.status).toBe(403);

    const noOrgScope = await workerFetch(testEnv, `/t/${slugA}/platform/m2m/organizations`, {
      method: "GET",
      headers: { Authorization: basicA },
    });
    expect(noOrgScope.status).toBe(403);

    // 3. 合法凭据创建池 A 与池 B 用户，并验证查询/封禁/解封/Claim 写入
    const createUserARes = await workerFetch(testEnv, `/t/${slugA}/platform/m2m/users`, {
      method: "POST",
      headers: { Authorization: basicA, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: `m2m-user-a-${Date.now()}@example.com`,
        name: "M2M Alice",
        password: "StrongTempPassword#2026!",
        emailVerified: true,
      }),
    });
    expect(createUserARes.status, `m2m create user A failed: ${createUserARes.status}`).toBe(201);
    const createdA = (await createUserARes.json()) as { user: { sub: string; email: string } };
    expect(createdA.user.sub).toBeTruthy();
    expect("id" in createdA.user).toBe(false);

    const createUserBRes = await workerFetch(testEnv, `/t/${slugB}/platform/m2m/users`, {
      method: "POST",
      headers: { Authorization: basicB, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: `m2m-user-b-${Date.now()}@example.com`,
        name: "M2M Bob",
        password: "StrongTempPassword#2026!",
        emailVerified: true,
      }),
    });
    expect(createUserBRes.status).toBe(201);
    const createdB = (await createUserBRes.json()) as { user: { sub: string } };

    const toUrlSafeSub = (sub: string) => sub.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");

    // 池 A 查自己用户（覆盖 Base64url 路径参数与 ?sub= 原始值两种方式）、封禁（含固定路径 body.sub）、解封均 200
    const getARes = await workerFetch(
      testEnv,
      `/t/${slugA}/platform/m2m/users/${toUrlSafeSub(createdA.user.sub)}`,
      { method: "GET", headers: { Authorization: basicA } },
    );
    expect(getARes.status).toBe(200);

    const getAByQueryRes = await workerFetch(
      testEnv,
      `/t/${slugA}/platform/m2m/users?sub=${encodeURIComponent(createdA.user.sub)}`,
      { method: "GET", headers: { Authorization: basicA } },
    );
    expect(getAByQueryRes.status).toBe(200);

    const banARes = await workerFetch(
      testEnv,
      `/t/${slugA}/platform/m2m/users/ban`,
      {
        method: "POST",
        headers: { Authorization: basicA, "Content-Type": "application/json" },
        body: JSON.stringify({ sub: createdA.user.sub, reason: "abuse_check" }),
      },
    );
    expect(banARes.status).toBe(200);

    const unbanARes = await workerFetch(
      testEnv,
      `/t/${slugA}/platform/m2m/users/${toUrlSafeSub(createdA.user.sub)}/unban`,
      {
        method: "POST",
        headers: { Authorization: basicA, "Content-Type": "application/json" },
        body: JSON.stringify({ reason: "cleared" }),
      },
    );
    expect(unbanARes.status).toBe(200);

    // 4. 跨池操作拒绝：
    //    (a) 站点 A 凭据访问池 B 入口 -> 401/403（池 B 隔离找不到池 A 客户端或直接拒绝）
    const crossPoolEntry = await workerFetch(testEnv, `/t/${slugB}/platform/m2m/users`, {
      method: "GET",
      headers: { Authorization: basicA },
    });
    expect([401, 403]).toContain(crossPoolEntry.status);

    //    (b) 站点 A 凭据在池 A 入口操作池 B 的 sub -> 403/404 拒绝（找不到或跨池拦截）
    const crossSubBan = await workerFetch(
      testEnv,
      `/t/${slugA}/platform/m2m/users/ban`,
      {
        method: "POST",
        headers: { Authorization: basicA, "Content-Type": "application/json" },
        body: JSON.stringify({ sub: createdB.user.sub, reason: "cross_pool_attack" }),
      },
    );
    expect([403, 404]).toContain(crossSubBan.status);

    // 5. 核实 cidAuditLog 写入了 actorRole = 'm2m' 审计记录
    const auditRow = await testEnv.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM "cidAuditLog" WHERE "actorRole" = 'm2m' AND "siteId" = ?`,
    )
      .bind(a.site.id)
      .first<{ cnt: number }>();
    expect(Number(auditRow?.cnt ?? 0)).toBeGreaterThanOrEqual(3);
  });

  it("5) Widget Token：合法签发与调用、过期 401 widget_token_expired、篡改/错 typ/错 aud/跨池/缺 scope/调 impersonate 与管理端全拒绝", async () => {
    const testEnv: Env = { ...env, ENVIRONMENT: "dev", PLATFORM_SIGNUP_ENABLED: "true" };
    const superAdmin = await createSuperAdmin(testEnv);

    const slugA = nextId("wgt-a");
    const slugB = nextId("wgt-b");
    const appOrigin = `https://${slugA}.example.test`;
    const a = await createTenantAndSite(testEnv, superAdmin, {
      tenantName: "Widget Org A",
      tenantSlug: slugA,
      siteName: "Widget App A",
      m2mScopes: ["widgets:issue", "users:read", "audit:read"],
      allowedCorsOrigins: [appOrigin],
    });
    await createTenantAndSite(testEnv, superAdmin, {
      tenantName: "Widget Org B",
      tenantSlug: slugB,
      siteName: "Widget App B",
      m2mScopes: ["widgets:issue", "users:read"],
    });

    // 在池 A 注册一位用户并授予其站点 A 的 site_admin 权限
    const siteAdminUser = await registerVerifyAndSignIn(
      testEnv,
      { email: `wgt-admin-${nextId("u")}@example.com`, password: "StrongUserPassword#2026!", name: "Widget Admin" },
      undefined,
      `/t/${slugA}`,
    );
    const grantAdminRes = await workerFetch(
      testEnv,
      "/platform/admins",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: siteAdminUser.userId,
          role: "site_admin",
          tenantId: a.tenant.id,
          siteId: a.site.id,
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(grantAdminRes.status).toBe(201);

    // 通过治理接口解析该管理员在站点 A 的 pairwise actorSub
    const subResolveRes = await workerFetch(
      testEnv,
      `/platform/sites/${a.site.id}/sub-resolve`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: siteAdminUser.userId }),
      },
      superAdmin.jar,
    );
    expect(subResolveRes.status).toBe(200);
    const { sub: actorSub } = (await subResolveRes.json()) as { sub: string };
    expect(actorSub).toBeTruthy();

    // 预置一对测试可控的 Ed25519 JWKS 密钥写入池 A，使签发与伪造边界测试均使用真实 Ed25519 公私钥验证
    const kp = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const pubJwk = await crypto.subtle.exportKey("jwk", kp.publicKey);
    const privJwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
    const kid = `jwk_wgt_${Date.now()}`;
    await testEnv.DB.prepare(
      `INSERT INTO "jwks" ("id", "publicKey", "privateKey", "createdAt", "alg", "crv", "poolId")
       VALUES (?, ?, ?, ?, 'EdDSA', 'Ed25519', ?)`,
    )
      .bind(kid, JSON.stringify(pubJwk), JSON.stringify(privJwk), new Date().toISOString(), a.pool.id)
      .run();

    const basicA = `Basic ${btoa(`${a.credentials.clientId}:${a.credentials.clientSecret}`)}`;

    // 1. 尝试申请超出站点授权范围的 scope（widgets:users:manage 未授 users:manage）-> 403
    const overScopeIssue = await workerFetch(testEnv, `/t/${slugA}/platform/widgets/token`, {
      method: "POST",
      headers: { Authorization: basicA, "Content-Type": "application/json" },
      body: JSON.stringify({ actorSub, scopes: ["widgets:users:manage"] }),
    });
    expect(overScopeIssue.status).toBe(403);

    // 2. 合法签发 15 分钟 Widget Token（单站 site_admin 仅允许签发非池级管理 Scope）
    const issueRes = await workerFetch(testEnv, `/t/${slugA}/platform/widgets/token`, {
      method: "POST",
      headers: { Authorization: basicA, "Content-Type": "application/json" },
      body: JSON.stringify({ actorSub, scopes: ["widgets:users:read"] }),
    });
    expect(issueRes.status, `issue widget token failed: ${issueRes.status}`).toBe(200);
    const issued = (await issueRes.json()) as WidgetTokenResponseDto;
    expect(issued.tokenType).toBe("Bearer");
    expect(issued.expiresIn).toBe(900);

    const [rawHeader, rawPayload, rawSig] = issued.token.split(".");
    const headerObj = decodeJwtPart(rawHeader!);
    const payloadObj = decodeJwtPart(rawPayload!);
    expect(headerObj.typ).toBe("band-auth-widget+jwt");
    expect(payloadObj.aud).toBe("band-auth:widgets");
    expect(payloadObj.pool_id).toBe(a.pool.id);
    expect(payloadObj.act_sub).toBe(actorSub);

    // 3. 合法 Bearer Token 携带白名单 Origin 调 Widget API 成功
    const meRes = await workerFetch(testEnv, `/t/${slugA}/platform/widgets/api/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${issued.token}`, origin: appOrigin },
    });
    expect(meRes.status).toBe(200);
    expect(meRes.headers.get("access-control-allow-origin")).toBe(appOrigin);

    const listUsersRes = await workerFetch(testEnv, `/t/${slugA}/platform/widgets/api/users`, {
      method: "GET",
      headers: { Authorization: `Bearer ${issued.token}`, origin: appOrigin },
    });
    expect(listUsersRes.status).toBe(200);

    // 4. 缺 scope 越权调用（无 widgets:users:manage 却调 POST /users 创建用户）-> 403
    const missingScopeRes = await workerFetch(testEnv, `/t/${slugA}/platform/widgets/api/users`, {
      method: "POST",
      headers: { Authorization: `Bearer ${issued.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ email: "unauth-create@example.com", name: "No Scope" }),
    });
    expect(missingScopeRes.status).toBe(403);

    // 5. 跨池使用池 A 的 Widget Token 调池 B Widget API -> 403
    const crossPoolWidgetRes = await workerFetch(testEnv, `/t/${slugB}/platform/widgets/api/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${issued.token}` },
    });
    expect([401, 403]).toContain(crossPoolWidgetRes.status);

    // 6. 篡改签名中间有效字节（避免只改动末尾 base64url padding 零位）-> 401
    const flippedChar = rawSig![10] === "A" ? "B" : "A";
    const tamperedSig = `${rawSig!.slice(0, 10)}${flippedChar}${rawSig!.slice(11)}`;
    const tamperedToken = `${rawHeader}.${rawPayload}.${tamperedSig}`;
    const tamperedRes = await workerFetch(testEnv, `/t/${slugA}/platform/widgets/api/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${tamperedToken}` },
    });
    expect(tamperedRes.status).toBe(401);

    // 7. 过期令牌（真实签名，exp = now - 60）-> 精确返 401 widget_token_expired
    const nowSec = Math.floor(Date.now() / 1000);
    const expiredToken = await signCustomEd25519Jwt({
      privateKey: kp.privateKey,
      header: { alg: "EdDSA", typ: "band-auth-widget+jwt", kid },
      payload: {
        ...payloadObj,
        iat: nowSec - 1200,
        exp: nowSec - 60,
      },
    });
    const expiredRes = await workerFetch(testEnv, `/t/${slugA}/platform/widgets/api/me`, {
      method: "GET",
      headers: { Authorization: `Bearer ${expiredToken}` },
    });
    expect(expiredRes.status).toBe(401);
    const expiredErr = (await expiredRes.json()) as { error: string };
    expect(expiredErr.error).toBe("widget_token_expired");

    // 8. 错误 typ（非 band-auth-widget+jwt）与错误 aud（非 band-auth:widgets）-> 401
    const wrongTypToken = await signCustomEd25519Jwt({
      privateKey: kp.privateKey,
      header: { alg: "EdDSA", typ: "JWT", kid },
      payload: { ...payloadObj, exp: nowSec + 600 },
    });
    expect(
      (
        await workerFetch(testEnv, `/t/${slugA}/platform/widgets/api/me`, {
          method: "GET",
          headers: { Authorization: `Bearer ${wrongTypToken}` },
        })
      ).status,
    ).toBe(401);

    const wrongAudToken = await signCustomEd25519Jwt({
      privateKey: kp.privateKey,
      header: { alg: "EdDSA", typ: "band-auth-widget+jwt", kid },
      payload: { ...payloadObj, aud: "other:service", exp: nowSec + 600 },
    });
    expect(
      (
        await workerFetch(testEnv, `/t/${slugA}/platform/widgets/api/me`, {
          method: "GET",
          headers: { Authorization: `Bearer ${wrongAudToken}` },
        })
      ).status,
    ).toBe(401);

    // 9. 持 Widget Token 尝试调 /admin/impersonate-user 或 /platform/tenants 等管理接口 -> 严拒（401/403/404）
    const impersonateAttempt = await workerFetch(testEnv, `/t/${slugA}/admin/impersonate-user`, {
      method: "POST",
      headers: { Authorization: `Bearer ${issued.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ userId: siteAdminUser.userId }),
    });
    expect([401, 403, 404]).toContain(impersonateAttempt.status);

    const tenantsAttempt = await workerFetch(testEnv, `/platform/tenants`, {
      method: "GET",
      headers: { Authorization: `Bearer ${issued.token}` },
    });
    expect([401, 403]).toContain(tenantsAttempt.status);
  });

  it("7) 租户 Webhook：SSRF 拦截、Standard Webhooks 签名与 24h 双密钥轮换、Outbox/Cron 投递成功/重试/进死信", async () => {
    const receivedHooks: Array<{
      url: string;
      headers: Record<string, string>;
      body: string;
    }> = [];
    let mockStatus = 200;

    const mockWebhookFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const headersObj: Record<string, string> = {};
      new Headers(init?.headers).forEach((v, k) => {
        headersObj[k.toLowerCase()] = v;
      });
      receivedHooks.push({
        url,
        headers: headersObj,
        body: String(init?.body ?? ""),
      });
      return new Response(mockStatus >= 200 && mockStatus < 300 ? '{"received":true}' : "server error", {
        status: mockStatus,
      });
    };

    const prodWebhookEnv: Env = {
      ...env,
      ENVIRONMENT: "prod",
      PLATFORM_SIGNUP_ENABLED: "true",
      OUTBOUND_FETCH: mockWebhookFetch,
      OUTBOUND_DNS_RESOLVER: publicDnsResolver,
    };
    const superAdmin = await createSuperAdmin(prodWebhookEnv);
    const slug = nextId("wh-org");
    const setup = await createTenantAndSite(prodWebhookEnv, superAdmin, {
      tenantName: "Webhook Org",
      tenantSlug: slug,
      siteName: "Webhook App",
      m2mScopes: ["webhooks:manage"],
    });

    // 1. SSRF 拦截：私网/元数据/明文 HTTP 地址均被 400 拒绝
    for (const badUrl of [
      "https://169.254.169.254/hook",
      "https://127.0.0.1/hook",
      "http://hooks.acme.example/events",
    ]) {
      const badRes = await workerFetch(
        prodWebhookEnv,
        `/platform/tenants/${setup.tenant.id}/webhooks`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            poolId: setup.pool.id,
            url: badUrl,
            events: ["user.created"],
            totpCode: await generateTotpCode(superAdmin.totpSecret),
          }),
        },
        superAdmin.jar,
      );
      expect(badRes.status, `expected 400 for SSRF webhook url ${badUrl}`).toBe(400);
    }

    // 2. 创建合法 Webhook 订阅并获取首次明文密钥 secret1
    const createRes = await workerFetch(
      prodWebhookEnv,
      `/platform/tenants/${setup.tenant.id}/webhooks`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poolId: setup.pool.id,
          siteId: setup.site.id,
          url: "https://hooks.acme.example/events",
          events: ["user.created", "user.banned"],
          totpCode: await generateTotpCode(superAdmin.totpSecret),
        }),
      },
      superAdmin.jar,
    );
    expect(createRes.status, `create webhook failed: ${createRes.status}`).toBe(201);
    const createdWh = (await createRes.json()) as { webhook: TenantWebhookDto; secret: string };
    const secret1 = createdWh.secret;
    expect(secret1.startsWith("whsec_")).toBe(true);

    // 3. 发送测试事件并校验 Standard Webhooks 三件套请求头与 HMAC-SHA256 签名
    const testRes1 = await workerFetch(
      prodWebhookEnv,
      `/platform/webhooks/${createdWh.webhook.id}/test`,
      { method: "POST" },
      superAdmin.jar,
    );
    expect(testRes1.status).toBe(200);
    expect(receivedHooks.length).toBe(1);
    const req1 = receivedHooks[0]!;
    expect(req1.headers["webhook-id"]).toBeTruthy();
    expect(req1.headers["webhook-timestamp"]).toBeTruthy();
    expect(req1.headers["webhook-signature"]).toBeTruthy();
    expect(
      await verifyStandardWebhookSignature({
        secret: secret1,
        msgId: req1.headers["webhook-id"]!,
        timestamp: req1.headers["webhook-timestamp"]!,
        body: req1.body,
        signatureHeader: req1.headers["webhook-signature"]!,
      }),
    ).toBe(true);

    // 4. 轮换密钥（24h 双密钥并存）：新旧密钥同时出现在空格分隔的 webhook-signature 中
    const rotateRes = await workerFetch(
      prodWebhookEnv,
      `/platform/webhooks/${createdWh.webhook.id}/rotate-secret`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ totpCode: await generateTotpCode(superAdmin.totpSecret) }),
      },
      superAdmin.jar,
    );
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as { secret: string; webhook: TenantWebhookDto };
    const secret2 = rotated.secret;
    expect(secret2).not.toBe(secret1);

    const testRes2 = await workerFetch(
      prodWebhookEnv,
      `/platform/webhooks/${createdWh.webhook.id}/test`,
      { method: "POST" },
      superAdmin.jar,
    );
    expect(testRes2.status).toBe(200);
    expect(receivedHooks.length).toBe(2);
    const req2 = receivedHooks[1]!;
    const sigParts = (req2.headers["webhook-signature"] ?? "").split(/\s+/).filter(Boolean);
    expect(sigParts.length).toBe(2);
    expect(
      await verifyStandardWebhookSignature({
        secret: secret2,
        msgId: req2.headers["webhook-id"]!,
        timestamp: req2.headers["webhook-timestamp"]!,
        body: req2.body,
        signatureHeader: req2.headers["webhook-signature"]!,
      }),
    ).toBe(true);
    expect(
      await verifyStandardWebhookSignature({
        secret: secret1,
        msgId: req2.headers["webhook-id"]!,
        timestamp: req2.headers["webhook-timestamp"]!,
        body: req2.body,
        signatureHeader: req2.headers["webhook-signature"]!,
      }),
    ).toBe(true);

    // 5. Outbox / Cron 投递状态机验证：成功 -> delivered；失败重试 -> pending；耗尽重试 -> dead_letter
    const nowIso = new Date().toISOString();
    const okOutboxId = `ob_wh_ok_${Date.now()}`;
    await prodWebhookEnv.DB.prepare(
      `INSERT INTO "cidEventOutbox"
       ("id", "eventType", "clientId", "poolId", "webhookId", "payloadJson", "status", "attempts", "nextAttemptAt", "createdAt")
       VALUES (?, 'user.created', ?, ?, ?, ?, 'pending', 0, ?, ?)`,
    )
      .bind(
        okOutboxId,
        setup.site.clientId,
        setup.pool.id,
        createdWh.webhook.id,
        JSON.stringify({ event: "user.created", sub: "sub_demo_ok" }),
        nowIso,
        nowIso,
      )
      .run();

    mockStatus = 200;
    await runScheduledMaintenance(prodWebhookEnv);

    const okRow = await prodWebhookEnv.DB.prepare(`SELECT "status", "attempts" FROM "cidEventOutbox" WHERE "id" = ?`)
      .bind(okOutboxId)
      .first<{ status: string; attempts: number }>();
    expect(okRow?.status).toBe("delivered");
    expect(Number(okRow?.attempts ?? 0)).toBe(1);

    // 投递失败重试与进死信验证
    const failOutboxId = `ob_wh_fail_${Date.now()}`;
    await prodWebhookEnv.DB.prepare(
      `INSERT INTO "cidEventOutbox"
       ("id", "eventType", "clientId", "poolId", "webhookId", "payloadJson", "status", "attempts", "nextAttemptAt", "createdAt")
       VALUES (?, 'user.banned', ?, ?, ?, ?, 'pending', 0, ?, ?)`,
    )
      .bind(
        failOutboxId,
        setup.site.clientId,
        setup.pool.id,
        createdWh.webhook.id,
        JSON.stringify({ event: "user.banned", sub: "sub_demo_fail" }),
        nowIso,
        nowIso,
      )
      .run();

    mockStatus = 500;
    await runScheduledMaintenance(prodWebhookEnv);
    const retryRow = await prodWebhookEnv.DB.prepare(`SELECT "status", "attempts" FROM "cidEventOutbox" WHERE "id" = ?`)
      .bind(failOutboxId)
      .first<{ status: string; attempts: number }>();
    expect(retryRow?.status).toBe("pending");
    expect(Number(retryRow?.attempts ?? 0)).toBe(1);

    // 推进到末次重试（强制 nextAttemptAt 到期并持续 500）直至进入 dead_letter
    for (let step = 0; step < 12; step++) {
      await prodWebhookEnv.DB.prepare(
        `UPDATE "cidEventOutbox" SET "nextAttemptAt" = ? WHERE "id" = ? AND "status" = 'pending'`,
      )
        .bind(new Date(Date.now() - 1000).toISOString(), failOutboxId)
        .run();
      await runScheduledMaintenance(prodWebhookEnv);
      const cur = await prodWebhookEnv.DB.prepare(`SELECT "status" FROM "cidEventOutbox" WHERE "id" = ?`)
        .bind(failOutboxId)
        .first<{ status: string }>();
      if (cur?.status === "dead_letter") break;
    }

    const deadRow = await prodWebhookEnv.DB.prepare(`SELECT "status", "attempts" FROM "cidEventOutbox" WHERE "id" = ?`)
      .bind(failOutboxId)
      .first<{ status: string; attempts: number }>();
    expect(deadRow?.status).toBe("dead_letter");
    expect(Number(deadRow?.attempts ?? 0)).toBeGreaterThanOrEqual(4);

    // 查询投递历史接口应能看到记录
    const deliveriesRes = await workerFetch(
      prodWebhookEnv,
      `/platform/webhooks/${createdWh.webhook.id}/deliveries`,
      { method: "GET" },
      superAdmin.jar,
    );
    expect(deliveriesRes.status).toBe(200);
  });
});

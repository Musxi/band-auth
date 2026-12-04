import assert from "node:assert/strict";
import { test } from "node:test";

import {
  BandAuthError,
  BandAuthErrorCode,
  IdpError,
  createAuthClient,
  createBandAuthClient,
  createIdpClient,
} from "../dist/index.js";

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
    const res = await handler(call, calls.length);
    const status = res?.status ?? 200;
    const headers = new Headers(res?.headers ?? { "content-type": "application/json" });
    if (res?.body === null) {
      return new Response(null, { status, headers });
    }
    return new Response(JSON.stringify(res?.body ?? {}), { status, headers });
  };
  return { fetchImpl, calls };
}

test("导出别名 createBandAuthClient / BandAuthError / BandAuthErrorCode 完备可用", () => {
  assert.equal(createBandAuthClient, createIdpClient);
  assert.equal(createAuthClient, createBandAuthClient);
  assert.equal(BandAuthError, IdpError);
  assert.equal(BandAuthErrorCode.POOL_MISMATCH, "POOL_MISMATCH");
  assert.equal(BandAuthErrorCode.SIGNUP_DISABLED, "SIGNUP_DISABLED");
  assert.equal(BandAuthErrorCode.invalid_origin, "invalid_origin");
  assert.equal(BandAuthErrorCode.last_login_method_cannot_unlink, "last_login_method_cannot_unlink");
  assert.equal(BandAuthErrorCode.step_up_required, "step_up_required");
  assert.equal(BandAuthErrorCode.widget_token_expired, "widget_token_expired");
  assert.equal(BandAuthErrorCode.CAPABILITY_DISABLED, "CAPABILITY_DISABLED");
  assert.equal(BandAuthErrorCode.RATE_LIMITED, "RATE_LIMITED");
});

test("三态 transport：session 与 console 模式均携带 credentials: include", async () => {
  const { fetchImpl, calls } = createMockFetch(() => ({ body: { ok: true } }));

  const sessionClient = createBandAuthClient({
    transport: { kind: "session", baseUrl: "https://auth.example.test/t/acme/", clientId: "cid_s" },
    fetch: fetchImpl,
  });
  assert.equal(sessionClient.kind, "session");
  await sessionClient.getBranding();
  assert.equal(calls[0].credentials, "include");
  assert.equal(calls[0].url, "https://auth.example.test/t/acme/platform/branding?client_id=cid_s");

  const consoleClient = createBandAuthClient({
    transport: { kind: "console", baseUrl: "https://auth.example.test/" },
    fetch: fetchImpl,
  });
  assert.equal(consoleClient.kind, "console");
  await consoleClient.getAccountProfile();
  assert.equal(calls[1].credentials, "include");
  assert.equal(calls[1].url, "https://auth.example.test/platform/account/profile");
});

test("三态 transport：widget 模式注入 Bearer 且遇到 401 widget_token_expired 自动重试 1 次", async () => {
  let tokenCounter = 0;
  const getToken = async () => {
    tokenCounter += 1;
    return `wt_token_${tokenCounter}`;
  };

  const { fetchImpl, calls } = createMockFetch((req, idx) => {
    if (idx === 1) {
      return {
        status: 401,
        body: { code: "widget_token_expired", error: "widget_token_expired", message: "token expired" },
      };
    }
    return { body: { user: { id: "u1", name: "Alice" } } };
  });

  const widgetClient = createBandAuthClient({
    transport: { kind: "widget", baseUrl: "https://auth.example.test", getToken },
    fetch: fetchImpl,
  });

  assert.equal(widgetClient.kind, "widget");
  const profile = await widgetClient.getAccountProfile();
  assert.equal(profile.user.id, "u1");
  assert.equal(tokenCounter, 2);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].credentials, undefined);
  assert.equal(calls[0].headers.Authorization, "Bearer wt_token_1");
  assert.equal(calls[1].headers.Authorization, "Bearer wt_token_2");
});

test("widget 模式遇到连续 401 widget_token_expired 最多只重试 1 次；非过期 401 不重试", async () => {
  let tokenSeq = 0;
  const alwaysExpiredFetch = createMockFetch(() => ({
    status: 401,
    body: { code: "widget_token_expired", message: "expired" },
  }));

  const client = createBandAuthClient({
    transport: {
      kind: "widget",
      baseUrl: "https://auth.example.test",
      getToken: async () => `tok_${++tokenSeq}`,
    },
    fetch: alwaysExpiredFetch.fetchImpl,
  });

  await assert.rejects(
    client.getAccountProfile(),
    (err) => err instanceof BandAuthError && err.status === 401 && err.code === "widget_token_expired",
  );
  assert.equal(tokenSeq, 2);
  assert.equal(alwaysExpiredFetch.calls.length, 2);

  // 非 widget_token_expired 错误码不重试
  let otherSeq = 0;
  const otherErrFetch = createMockFetch(() => ({
    status: 401,
    body: { code: "unauthorized", message: "invalid token" },
  }));
  const client2 = createBandAuthClient({
    transport: {
      kind: "widget",
      baseUrl: "https://auth.example.test",
      getToken: async () => `tok_${++otherSeq}`,
    },
    fetch: otherErrFetch.fetchImpl,
  });
  await assert.rejects(
    client2.getAccountProfile(),
    (err) => err instanceof BandAuthError && err.code === "unauthorized",
  );
  assert.equal(otherSeq, 1);
  assert.equal(otherErrFetch.calls.length, 1);
});

test("widget 模式下 getSession 首次遇到 widget_token_expired 先续期重试 1 次", async () => {
  let seq = 0;
  const { fetchImpl, calls } = createMockFetch((req, idx) => {
    if (idx === 1) {
      return { status: 401, body: { code: "widget_token_expired", message: "expired" } };
    }
    return {
      body: {
        session: { id: "s1", userId: "u1", expiresAt: "2027-01-01T00:00:00Z" },
        user: { id: "u1", name: "Alice", email: "alice@example.com" },
      },
    };
  });
  const client = createBandAuthClient({
    transport: {
      kind: "widget",
      baseUrl: "https://auth.example.test",
      getToken: async () => `wt_${++seq}`,
    },
    fetch: fetchImpl,
  });
  const session = await client.getSession();
  assert.equal(session?.user.id, "u1");
  assert.equal(calls.length, 2);
});

test("Account 补全接口（改邮箱、授权站点、注销冷静期、多会话、匿名、上次登录方式）全覆盖", async () => {
  const { fetchImpl, calls } = createMockFetch((req) => {
    const pathname = new URL(req.url).pathname;
    if (pathname === "/platform/account/profile") {
      return {
        body: {
          authorizedSites: [
            {
              siteId: "site_1",
              clientId: "cid_1",
              displayName: "Demo App",
              domain: "app.example.test",
              tenantName: "Acme",
              grantedAt: "2026-12-01T00:00:00Z",
            },
          ],
        },
      };
    }
    if (pathname === "/multi-session/list-device-sessions") {
      return {
        body: [
          {
            session: { id: "s1", token: "st_1", userId: "u1", expiresAt: "2027-01-01T00:00:00Z" },
            user: { id: "u1", name: "Alice", email: "alice@example.com" },
          },
        ],
      };
    }
    if (pathname === "/multi-session/set-active") {
      return {
        body: {
          session: { id: "s1", token: "st_1", userId: "u1", expiresAt: "2027-01-01T00:00:00Z" },
          user: { id: "u1", name: "Alice", email: "alice@example.com" },
        },
      };
    }
    return { body: { ok: true, status: "pending", revoked: true, changed: true, merged: true } };
  });

  const client = createBandAuthClient({ baseUrl: "https://auth.example.test", fetch: fetchImpl });

  await client.requestEmailChange({ newEmail: "new@example.com" });
  await client.confirmEmailChange({ token: "emc_1" });
  await client.confirmEmailMerge({ token: "emc_2", confirmMerge: true });

  const sites = await client.listAuthorizedSites();
  assert.equal(sites.length, 1);
  assert.equal(sites[0].siteId, "site_1");
  await client.revokeAuthorizedSite("site_1");

  await client.requestAccountDeletion({ password: "StrongPassword#2026", totpCode: "123456" });
  await client.cancelAccountDeletion();

  const deviceSessions = await client.listDeviceSessions();
  assert.equal(deviceSessions.length, 1);
  await client.setActiveSession("st_1");
  await client.revokeDeviceSession("st_1");
  await client.signInAnonymous();

  const prevDoc = globalThis.document;
  globalThis.document = {
    cookie:
      "__Secure-band.last_used_login_method=passkey; __Secure-acme_auth.last_used_login_method=email_otp; foo=bar",
  };
  try {
    const lastMethod = await client.getLastLoginMethod();
    assert.equal(lastMethod, "passkey");
    const customPrefixClient = createBandAuthClient({
      baseUrl: "https://auth.example.test",
      cookiePrefix: "acme_auth",
      fetch: fetchImpl,
    });
    assert.equal(await customPrefixClient.getLastLoginMethod(), "email_otp");
  } finally {
    if (prevDoc === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDoc;
    }
  }

  const records = new Map(calls.map((c) => [`${c.method} ${new URL(c.url).pathname}`, c]));
  assert.deepEqual(records.get("POST /platform/account/email/request-change").body, {
    newEmail: "new@example.com",
  });
  assert.deepEqual(records.get("POST /platform/account/email/confirm-change").body, {
    token: "emc_1",
  });
  assert.deepEqual(records.get("POST /platform/account/email/confirm-merge").body, {
    token: "emc_2",
    confirmMerge: true,
  });
  assert.ok(records.has("GET /platform/account/profile"));
  assert.ok(records.has("POST /platform/account/grants/site_1/revoke"));
  assert.deepEqual(records.get("POST /platform/account/deletion/request").body, {
    password: "StrongPassword#2026",
    totpCode: "123456",
  });
  assert.ok(records.has("POST /platform/account/deletion/cancel"));
  assert.ok(records.has("GET /multi-session/list-device-sessions"));
  assert.deepEqual(records.get("POST /multi-session/set-active").body, { sessionToken: "st_1" });
  assert.deepEqual(records.get("POST /multi-session/revoke").body, { sessionToken: "st_1" });
  assert.ok(records.has("POST /sign-in/anonymous"));
  assert.equal(records.has("GET /last-login-method"), false);
});

test("Organization 模块（组织、成员、邀请、Teams 与 Dynamic Roles）全量覆盖", async () => {
  const { fetchImpl, calls } = createMockFetch((req) => {
    const pathname = new URL(req.url).pathname;
    if (pathname === "/organization/list" || pathname === "/organization/list-teams" || pathname === "/organization/list-roles") {
      return { body: [] };
    }
    if (pathname === "/organization/has-permission") {
      return { body: { error: null, success: true } };
    }
    return { body: { id: "org_1", success: true } };
  });

  const client = createBandAuthClient({ baseUrl: "https://auth.example.test", fetch: fetchImpl });

  await client.organization.create({ name: "Acme Org", slug: "acme-org" });
  await client.organization.list();
  await client.organization.setActive({ organizationId: "org_1" });
  await client.organization.getFull({ organizationId: "org_1", membersLimit: 50 });
  await client.organization.update({ organizationId: "org_1", data: { name: "Acme v2" } });
  await client.organization.delete({ organizationId: "org_1" });

  await client.organization.inviteMember({ email: "bob@example.com", role: "member", organizationId: "org_1" });
  await client.organization.acceptInvitation("inv_1");
  await client.organization.cancelInvitation("inv_1");
  await client.organization.rejectInvitation("inv_1");
  await client.organization.updateMemberRole({ memberId: "m_1", role: "admin", organizationId: "org_1" });
  await client.organization.removeMember({ memberIdOrEmail: "m_1", organizationId: "org_1" });
  await client.organization.leave("org_1");

  await client.organization.createTeam({ name: "Core", organizationId: "org_1" });
  await client.organization.listTeams({ organizationId: "org_1" });
  await client.organization.updateTeam({ teamId: "t_1", data: { name: "Core Engineering", organizationId: "org_1" } });
  await client.organization.removeTeam({ teamId: "t_1", organizationId: "org_1" });
  await client.organization.addTeamMember({ teamId: "t_1", userId: "u_2", organizationId: "org_1" });
  await client.organization.removeTeamMember({ teamId: "t_1", userId: "u_2", organizationId: "org_1" });

  await client.organization.createRole({
    organizationId: "org_1",
    role: "auditor",
    permission: { member: ["read"] },
  });
  await client.organization.listRoles({ organizationId: "org_1" });
  await client.organization.updateRole({
    organizationId: "org_1",
    roleName: "auditor",
    data: { permission: { member: ["read", "update"] } },
  });
  await client.organization.deleteRole({ organizationId: "org_1", roleName: "auditor" });
  const perm = await client.organization.hasPermission({
    organizationId: "org_1",
    permissions: { organization: ["update"] },
  });
  assert.equal(perm.success, true);

  const paths = calls.map((c) => `${c.method} ${new URL(c.url).pathname}`);
  const expected = [
    "POST /organization/create",
    "GET /organization/list",
    "POST /organization/set-active",
    "GET /organization/get-full-organization",
    "POST /organization/update",
    "POST /organization/delete",
    "POST /organization/invite-member",
    "POST /organization/accept-invitation",
    "POST /organization/cancel-invitation",
    "POST /organization/reject-invitation",
    "POST /organization/update-member-role",
    "POST /organization/remove-member",
    "POST /organization/leave",
    "POST /organization/create-team",
    "GET /organization/list-teams",
    "POST /organization/update-team",
    "POST /organization/remove-team",
    "POST /organization/add-team-member",
    "POST /organization/remove-team-member",
    "POST /organization/create-role",
    "GET /organization/list-roles",
    "POST /organization/update-role",
    "POST /organization/delete-role",
    "POST /organization/has-permission",
  ];
  for (const entry of expected) {
    assert.ok(paths.includes(entry), `缺少端点调用: ${entry}`);
  }
});

test("API Key、Device Authorization、SSO 与 Phone/OneTap 接口全量覆盖", async () => {
  const { fetchImpl, calls } = createMockFetch((req) => {
    const pathname = new URL(req.url).pathname;
    if (pathname === "/api-key/list") {
      return { body: { apiKeys: [{ id: "ak_1", name: "CI" }], total: 1 } };
    }
    if (pathname === "/device/code") {
      return {
        body: {
          device_code: "dc_1",
          user_code: "ABCD-EFGH",
          verification_uri: "https://auth.example.test/device",
          verification_uri_complete: "https://auth.example.test/device?user_code=ABCD-EFGH",
          expires_in: 1800,
          interval: 5,
        },
      };
    }
    if (pathname === "/platform/sso/discover") {
      return { body: { matched: true, providerId: "okta-acme", providerType: "oidc" } };
    }
    return { body: { ok: true, success: true } };
  });

  const client = createBandAuthClient({
    baseUrl: "https://auth.example.test",
    clientId: "cid_app",
    fetch: fetchImpl,
  });

  // API Key（用户级与组织级）
  await client.apiKey.create({ name: "Org Key", organizationId: "org_1", prefix: "ba_" });
  await client.apiKey.get("ak_1");
  const listRes = await client.apiKey.list({ organizationId: "org_1", limit: 10 });
  assert.equal(listRes.total, 1);
  await client.apiKey.update({ keyId: "ak_1", enabled: false });
  await client.apiKey.delete("ak_1");

  // Device Authorization
  const devCode = await client.device.requestCode({ scope: "openid profile" });
  assert.equal(devCode.user_code, "ABCD-EFGH");
  await client.device.pollToken({ deviceCode: devCode.device_code });
  await client.device.approve("ABCD-EFGH");
  await client.device.deny({ userCode: "ABCD-EFGH" });

  // SSO
  const discovered = await client.sso.discover({ email: "alice@acme.com" });
  assert.equal(discovered.providerId, "okta-acme");
  await client.sso.signIn({ providerId: "okta-acme", callbackURL: "https://app.example.test/cb" });

  // Phone OTP & One Tap
  await client.sendPhoneOtp({ phoneNumber: "+8613800138000" });
  await client.verifyPhoneOtp({ phoneNumber: "+8613800138000", code: "123456" });
  await client.signInWithOneTap({ idToken: "google_id_token", callbackURL: "https://app.example.test/" });

  const byKey = new Map(calls.map((c) => [`${c.method} ${new URL(c.url).pathname}`, c]));
  assert.equal(byKey.get("POST /api-key/create").body.organizationId, "org_1");
  assert.equal(byKey.get("POST /api-key/create").body.configId, "organization");
  assert.equal(new URL(byKey.get("GET /api-key/get").url).searchParams.get("id"), "ak_1");
  assert.equal(new URL(byKey.get("GET /api-key/list").url).searchParams.get("organizationId"), "org_1");
  assert.equal(new URL(byKey.get("GET /api-key/list").url).searchParams.get("configId"), "organization");
  assert.deepEqual(byKey.get("POST /api-key/update").body, { keyId: "ak_1", enabled: false });
  assert.deepEqual(byKey.get("POST /api-key/delete").body, { keyId: "ak_1" });

  assert.deepEqual(byKey.get("POST /device/code").body, { client_id: "cid_app", scope: "openid profile" });
  assert.deepEqual(byKey.get("POST /device/token").body, {
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: "dc_1",
    client_id: "cid_app",
  });
  assert.deepEqual(byKey.get("POST /device/approve").body, { userCode: "ABCD-EFGH" });
  assert.deepEqual(byKey.get("POST /device/deny").body, { userCode: "ABCD-EFGH" });

  assert.deepEqual(byKey.get("POST /platform/sso/discover").body, {
    email: "alice@acme.com",
    clientId: "cid_app",
  });
  assert.deepEqual(byKey.get("POST /sign-in/sso").body, {
    providerId: "okta-acme",
    callbackURL: "https://app.example.test/cb",
  });

  assert.deepEqual(byKey.get("POST /phone-number/send-otp").body, { phoneNumber: "+8613800138000" });
  assert.deepEqual(byKey.get("POST /phone-number/verify").body, {
    phoneNumber: "+8613800138000",
    code: "123456",
  });
  assert.deepEqual(byKey.get("POST /one-tap/callback").body, {
    idToken: "google_id_token",
    callbackURL: "https://app.example.test/",
  });
});

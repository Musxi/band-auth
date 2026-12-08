import test from "node:test";
import assert from "node:assert/strict";
import {
  computeSubjectForClient,
  enqueueTenantWebhookEvents,
  executePermanentUserDeletion,
  finalizeUserBanEffects,
  governancePlugin,
} from "../src/index.ts";

function createInMemoryAdapter(seed = {}) {
  let seq = 1;
  const tables = {
    user: [...(seed.user ?? [])],
    session: [...(seed.session ?? [])],
    account: [...(seed.account ?? [])],
    oauthAccessToken: [...(seed.oauthAccessToken ?? [])],
    oauthConsent: [...(seed.oauthConsent ?? [])],
    oauthClient: [...(seed.oauthClient ?? [])],
    cidTenant: [...(seed.cidTenant ?? [])],
    cidUserPool: [...(seed.cidUserPool ?? [])],
    cidTenantSite: [...(seed.cidTenantSite ?? [])],
    cidTenantPolicy: [...(seed.cidTenantPolicy ?? [])],
    cidSitePolicy: [...(seed.cidSitePolicy ?? [])],
    cidPlatformPolicy: [...(seed.cidPlatformPolicy ?? [])],
    cidSiteGrant: [...(seed.cidSiteGrant ?? [])],
    cidTenantWebhook: [...(seed.cidTenantWebhook ?? [])],
    cidEventOutbox: [...(seed.cidEventOutbox ?? [])],
    cidDeletedIdentityTombstone: [...(seed.cidDeletedIdentityTombstone ?? [])],
    cidAuditLog: [...(seed.cidAuditLog ?? [])],
    cidTenantAdmin: [...(seed.cidTenantAdmin ?? [])],
    cidClientAdminGrant: [...(seed.cidClientAdminGrant ?? [])],
    cidSsoTenantBinding: [...(seed.cidSsoTenantBinding ?? [])],
  };

  const matchWhere = (row, where = []) =>
    where.every((w) =>
      w.operator === "in" && Array.isArray(w.value) ? w.value.includes(row[w.field]) : row[w.field] === w.value,
    );

  return {
    tables,
    findOne: async ({ model, where = [] }) => {
      const rows = tables[model] ?? [];
      return rows.find((r) => matchWhere(r, where)) ?? null;
    },
    findMany: async ({ model, where = [], limit = 200 }) => {
      const rows = tables[model] ?? [];
      return rows.filter((r) => matchWhere(r, where)).slice(0, limit);
    },
    create: async ({ model, data }) => {
      const rows = (tables[model] ??= []);
      const row = { id: data.id ?? `${model}_${seq++}`, ...data };
      rows.push(row);
      return row;
    },
    update: async ({ model, where = [], update }) => {
      const rows = tables[model] ?? [];
      const row = rows.find((r) => matchWhere(r, where));
      if (!row) return null;
      Object.assign(row, update);
      return row;
    },
    updateMany: async ({ model, where = [], update }) => {
      const rows = tables[model] ?? [];
      let count = 0;
      for (const row of rows) {
        if (matchWhere(row, where)) {
          Object.assign(row, update);
          count++;
        }
      }
      return count;
    },
    delete: async ({ model, where = [] }) => {
      const rows = tables[model] ?? [];
      tables[model] = rows.filter((r) => !matchWhere(r, where));
    },
    count: async ({ model, where = [] }) => (tables[model] ?? []).filter((r) => matchWhere(r, where)).length,
  };
}

test("P1-1 site-claims 拒绝新增 OIDC 保留字段（name / roles / amr / token_use / client_id）", async () => {
  const adapter = createInMemoryAdapter({
    cidTenant: [{ id: "ten_1", slug: "acme", name: "Acme", status: "active" }],
    cidUserPool: [{ id: "pool_1", tenantId: "ten_1", slug: "main", name: "Main", isDefault: true, signupEnabled: true, subScope: "pool" }],
    cidTenantSite: [{ id: "site_1", tenantId: "ten_1", poolId: "pool_1", clientId: "cli_1", displayName: "App1", status: "active", subStrategy: "pairwise", allowlistedRedirectHosts: '["app.example.com"]' }],
    oauthClient: [{ id: "oc_1", clientId: "cli_1", redirectUris: ["https://app.example.com/cb"], subjectType: "pairwise" }],
  });
  const plugin = governancePlugin({
    pairwiseSecret: "pairwise-secret-32-chars-minimum",
    baseUrl: "https://auth.example.com",
    trustedOrigins: ["https://auth.example.com"],
  });
  const endpoint = plugin.endpoints.defineSiteClaim;

  const secret = "app-secret-32-chars-minimum-value";
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const rawToken = "sess_tok_adm";
  const sigBuf = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawToken));
  const sigB64 = Buffer.from(sigBuf).toString("base64");
  const signedCookie = `better-auth.session_token=${encodeURIComponent(`${rawToken}.${sigB64}`)}`;

  for (const reservedName of ["name", "roles", "amr", "token_use", "client_id", "groups"]) {
    const res = await endpoint({
      params: { siteId: "site_1" },
      body: { claimName: reservedName, valueType: "string" },
      headers: new Headers({
        Origin: "https://auth.example.com",
        Cookie: signedCookie,
      }),
      request: new Request("https://auth.example.com/platform/sites/site_1/claims", {
        method: "POST",
        headers: {
          Origin: "https://auth.example.com",
          Cookie: signedCookie,
        },
      }),
      context: {
        adapter,
        authCookies: { sessionToken: { name: "better-auth.session_token" } },
        internalAdapter: {
          findSession: async () => ({
            user: {
              id: "adm_1",
              role: "super_admin",
              email: "adm@example.com",
              name: "Admin",
              emailVerified: true,
              twoFactorEnabled: true,
            },
            session: { id: "s1", userId: "adm_1", expiresAt: new Date(Date.now() + 60_000) },
          }),
        },
        secret,
        baseURL: "https://auth.example.com",
      },
    });
    assert.equal(res.status, 400, `expected 400 for reserved claimName=${reservedName}`);
    const body = await res.json();
    assert.match(body.errorDescription ?? body.message ?? "", /保留字段/);
  }
});

test("P1-5 租户 Webhook 按 wh.siteId 与池级唯一活跃站点独立派生 sub；删号与封禁统一触发 Webhook", async () => {
  const pairwiseSecret = "pairwise-secret-at-least-32-chars!";
  const adapter = createInMemoryAdapter({
    user: [{ id: "u_target", poolId: "pool_a", email: "target@example.edu", name: "Target User" }],
    session: [{ id: "sess_1", userId: "u_target" }],
    oauthAccessToken: [{ id: "at_1", userId: "u_target", clientId: "cli_a1" }],
    cidTenant: [{ id: "ten_1", slug: "acme", name: "Acme", status: "active" }],
    cidUserPool: [
      { id: "pool_a", tenantId: "ten_1", slug: "main", name: "Main", isDefault: true, signupEnabled: true, subScope: "app" },
      { id: "pool_single", tenantId: "ten_1", slug: "single", name: "Single", isDefault: false, signupEnabled: true, subScope: "app" },
    ],
    cidTenantSite: [
      { id: "site_a1", tenantId: "ten_1", poolId: "pool_a", clientId: "cli_a1", displayName: "App1", status: "active", subStrategy: "pairwise", allowlistedRedirectHosts: '["app1.example.com"]' },
      { id: "site_a2", tenantId: "ten_1", poolId: "pool_a", clientId: "cli_a2", displayName: "App2", status: "active", subStrategy: "pairwise", allowlistedRedirectHosts: '["app2.example.com"]' },
      { id: "site_sole", tenantId: "ten_1", poolId: "pool_single", clientId: "cli_sole", displayName: "Sole", status: "active", subStrategy: "pairwise", allowlistedRedirectHosts: '["sole.example.com"]' },
    ],
    oauthClient: [
      { id: "oc_a1", clientId: "cli_a1", redirectUris: ["https://app1.example.com/cb"], subjectType: "pairwise" },
      { id: "oc_a2", clientId: "cli_a2", redirectUris: ["https://app2.example.com/cb"], subjectType: "pairwise" },
      { id: "oc_sole", clientId: "cli_sole", redirectUris: ["https://sole.example.com/cb"], subjectType: "pairwise" },
    ],
    cidSiteGrant: [{ id: "g_1", siteId: "site_a1", userId: "u_target", status: "active" }],
    cidTenantWebhook: [
      { id: "wh_a1", tenantId: "ten_1", poolId: "pool_a", siteId: "site_a1", url: "https://app1.example.com/wh", eventsJson: JSON.stringify(["user.banned", "user.deleted"]), secretEnc: "enc", status: "active" },
      { id: "wh_a2", tenantId: "ten_1", poolId: "pool_a", siteId: "site_a2", url: "https://app2.example.com/wh", eventsJson: JSON.stringify(["user.banned", "user.deleted"]), secretEnc: "enc", status: "active" },
      { id: "wh_sole_pool", tenantId: "ten_1", poolId: "pool_single", siteId: null, url: "https://sole.example.com/wh", eventsJson: JSON.stringify(["user.deleted"]), secretEnc: "enc", status: "active" },
    ],
  });

  const expectedSubA1 = await computeSubjectForClient(adapter, { userId: "u_target", clientId: "cli_a1", pairwiseSecret });
  const expectedSubA2 = await computeSubjectForClient(adapter, { userId: "u_target", clientId: "cli_a2", pairwiseSecret });
  const expectedSubSole = await computeSubjectForClient(adapter, { userId: "u_target", clientId: "cli_sole", pairwiseSecret });
  assert.notEqual(expectedSubA1, expectedSubA2);

  // 1. 控制台封禁辅助函数触发 user.banned，各 wh.siteId 各自得到与 OIDC 一致的 sub
  await finalizeUserBanEffects(adapter, {
    userId: "u_target",
    poolId: "pool_a",
    tenantId: "ten_1",
    reason: "abuse_violation",
    pairwiseSecret,
    poolAdapter: adapter,
  });

  const bannedWebhooks = adapter.tables.cidEventOutbox.filter((r) => r.eventType === "webhook:user.banned");
  assert.equal(bannedWebhooks.length, 2);
  const bannedByWh = new Map(bannedWebhooks.map((r) => [r.webhookId, JSON.parse(r.payloadJson)]));
  assert.equal(bannedByWh.get("wh_a1").data.sub, expectedSubA1);
  assert.equal(bannedByWh.get("wh_a2").data.sub, expectedSubA2);
  assert.equal(bannedByWh.get("wh_a1").data.reason, "abuse_violation");
  assert.equal(adapter.tables.session.length, 0);

  // 2. executePermanentUserDeletion 自动入队 user.deleted（覆盖 Cron 冷静期删号与管理员删号）
  const delOutcome = await executePermanentUserDeletion(adapter, {
    userId: "u_target",
    tombstoneSecret: "tombstone-secret-32-chars-minimum",
    pairwiseSecret,
    poolId: "pool_a",
    reason: "cooling_off_expired",
  });
  assert.equal(delOutcome.deleted, true);

  const deletedWebhooks = adapter.tables.cidEventOutbox.filter((r) => r.eventType === "webhook:user.deleted");
  assert.equal(deletedWebhooks.length, 2);
  const delByWh = new Map(deletedWebhooks.map((r) => [r.webhookId, JSON.parse(r.payloadJson)]));
  assert.equal(delByWh.get("wh_a1").data.sub, expectedSubA1);
  assert.equal(delByWh.get("wh_a2").data.sub, expectedSubA2);

  // 3. 池级无 siteId Webhook 在池内仅有唯一活跃站点时按该站点派生 sub
  await enqueueTenantWebhookEvents(adapter, {
    poolId: "pool_single",
    tenantId: "ten_1",
    eventType: "user.deleted",
    userId: "u_target",
    pairwiseSecret,
    payload: { reason: "single_site_test" },
  });
  const soleRow = adapter.tables.cidEventOutbox.find((r) => r.webhookId === "wh_sole_pool");
  assert.ok(soleRow);
  assert.equal(JSON.parse(soleRow.payloadJson).data.sub, expectedSubSole);
});

test("P2 /platform/login-methods 与 /platform/branding 对无效 client_id 附加 X-Idp-Cacheable: 0", async () => {
  const adapter = createInMemoryAdapter({
    cidTenant: [{ id: "ten_1", slug: "acme", name: "Acme", status: "active" }],
    cidUserPool: [{ id: "pool_1", tenantId: "ten_1", slug: "main", name: "Main", isDefault: true, signupEnabled: true, subScope: "pool" }],
    cidTenantSite: [
      { id: "site_ok", tenantId: "ten_1", poolId: "pool_1", clientId: "valid_client", displayName: "Valid App", status: "active", subStrategy: "pairwise", allowlistedRedirectHosts: '["app.example.com"]' },
      { id: "site_other", tenantId: "ten_1", poolId: "pool_other", clientId: "other_pool_client", displayName: "Other App", status: "active", subStrategy: "pairwise", allowlistedRedirectHosts: '["other.example.com"]' },
    ],
  });

  const plugin = governancePlugin({
    pairwiseSecret: "pairwise-secret-32-chars-minimum",
    poolContext: {
      mode: "pool",
      tenantId: "ten_1",
      tenantSlug: "acme",
      poolId: "pool_1",
      poolSlug: "main",
      issuer: "https://auth.example.com/t/acme",
      baseURL: "https://auth.example.com/t/acme",
      basePath: "/t/acme",
      hostname: "auth.example.com",
      signupEnabled: true,
      subScope: "pool",
      capabilities: {},
    },
  });

  // 1. /platform/login-methods: 有效 client_id 无 X-Idp-Cacheable: 0；无效或跨池 client_id 带 X-Idp-Cacheable: 0
  const validLmRes = await plugin.endpoints.getPublicLoginMethods({
    request: new Request("https://auth.example.com/platform/login-methods?client_id=valid_client"),
    context: { adapter },
  });
  assert.equal(validLmRes.status, 200);
  assert.equal(validLmRes.headers.get("X-Idp-Cacheable"), null);

  for (const badClient of ["nonexistent_client", "other_pool_client"]) {
    const badLmRes = await plugin.endpoints.getPublicLoginMethods({
      request: new Request(`https://auth.example.com/platform/login-methods?client_id=${badClient}`),
      context: { adapter },
    });
    assert.equal(badLmRes.status, 200);
    assert.equal(badLmRes.headers.get("X-Idp-Cacheable"), "0");
  }

  // 2. /platform/branding: 有效 client_id 无 X-Idp-Cacheable: 0；无效或跨池 client_id 带 X-Idp-Cacheable: 0
  const validBrRes = await plugin.endpoints.getPublicBranding({
    query: { client_id: "valid_client" },
    request: new Request("https://auth.example.com/platform/branding?client_id=valid_client"),
    context: { adapter, baseURL: "https://auth.example.com" },
  });
  assert.equal(validBrRes.status, 200);
  assert.equal(validBrRes.headers.get("X-Idp-Cacheable"), null);

  for (const badClient of ["nonexistent_client", "other_pool_client"]) {
    const badBrRes = await plugin.endpoints.getPublicBranding({
      query: { client_id: badClient },
      request: new Request(`https://auth.example.com/platform/branding?client_id=${badClient}`),
      context: { adapter, baseURL: "https://auth.example.com" },
    });
    assert.equal(badBrRes.headers.get("X-Idp-Cacheable"), "0");
  }
});

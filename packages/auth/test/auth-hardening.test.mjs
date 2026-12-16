import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { OIDC_RESERVED_CLAIMS } from "@idp/contracts";
import {
  buildAuthOptions,
  buildPoolSubjectScopePlugin,
  createAuth,
  isMailerConfigured,
  resolveMailer,
} from "../src/index.ts";
import { resolveOidcExtraClaims } from "../src/oidc-claims.ts";
import { sha256Base64Url } from "@idp/governance";

function createMockDb() {
  const auditRows = [];
  const okResult = { results: [], success: true, meta: { changes: 0, duration: 0 } };
  const db = {
    auditRows,
    batch: async () => [],
    exec: async () => ({ success: true, meta: { changes: 0 } }),
    prepare: (sql) => ({
      bind: (...args) => ({
        all: async () => okResult,
        first: async () => null,
        run: async () => {
          if (sql.includes('INSERT INTO "cidAuditLog"')) {
            auditRows.push({ sql, args });
          }
          return okResult;
        },
      }),
      all: async () => okResult,
      first: async () => null,
      run: async () => okResult,
    }),
  };
  return db;
}

test("P0-1 & P0-2 env.ts 全通道 URL SSRF 检查、useRawEnvMailFrom 控制字符清洗与 resolveMailer 容错", async () => {
  const db = createMockDb();
  const baseEnv = {
    DB: db,
    BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "https://auth.example.com",
    PAIRWISE_SECRET: "abcdefghijklmnopqrstuvwxyz123456",
    ENVIRONMENT: "prod",
  };

  // 全通道非法 MAIL_API_URL 均被 isMailerConfigured 拦截
  for (const provider of ["resend", "brevo", "mailjet", "smtp2go", "webhook"]) {
    assert.equal(
      isMailerConfigured({
        ...baseEnv,
        MAIL_PROVIDER: provider,
        RESEND_API_KEY: "k",
        MAIL_API_KEY: "k",
        MAIL_API_SECRET: "s",
        MAIL_API_URL: "https://169.254.169.254/latest/meta-data",
      }),
      false,
    );
  }

  // P0-2: 错误 MAIL_PROVIDER 不阻塞 resolveMailer / createAuth 初始化，非发信请求正常，发信时 Fail-Closed 并写审计
  const badEnv = {
    ...baseEnv,
    MAIL_PROVIDER: "invalid_typo_provider",
    MAIL_API_KEY: "k_1",
  };
  const auth = createAuth(badEnv);
  assert.ok(auth);
  const okRes = await auth.handler(new Request("https://auth.example.com/ok", { method: "GET" }));
  assert.equal(okRes.status, 200);

  const mailer = resolveMailer(badEnv);
  await assert.rejects(
    () =>
      mailer.send({
        to: "alice@example.edu",
        template: "verify_email",
        data: { url: "https://auth.example.com/verify?token=1" },
      }),
    /发信服务未配置.*非法 MAIL_PROVIDER/,
  );
  assert.equal(db.auditRows.length, 1);

  // P0-1: useRawEnvMailFrom 控制字符剥离
  let sentFrom = "";
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    sentFrom = JSON.parse(String(init?.body ?? "{}")).from;
    return new Response(JSON.stringify({ id: "ok_raw" }), { status: 200 });
  };
  try {
    const rawFromMailer = resolveMailer({
      ...baseEnv,
      RESEND_API_KEY: "re_1",
      MAIL_FROM: "MyApp\r\nBcc: evil@x.com <no-reply@auth.example.com>",
    });
    await rawFromMailer.send({
      to: "alice@example.edu",
      template: "password_changed_notice",
      data: {},
    });
    assert.equal(/[\r\n\x00-\x1f\x7f]/.test(sentFrom), false);
    assert.ok(sentFrom.includes("no-reply@auth.example.com"));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("P1-1 OIDC 保留 Claim 黑名单与防覆盖 + P2 重签 id_token Header kid/alg 透传 + 无条件挂载", async () => {
  // 1. 确认保留字段全部在黑名单中，且 roles/groups/entitlements 已移出以兼容标准业务声明
  for (const field of [
    "amr", "acr", "cnf", "s_hash", "events", "name", "given_name", "family_name",
    "middle_name", "nickname", "preferred_username", "profile", "picture", "website",
    "gender", "birthdate", "zoneinfo", "locale", "phone_number", "phone_number_verified",
    "address", "updated_at", "client_id", "scope", "token_use",
  ]) {
    assert.equal(OIDC_RESERVED_CLAIMS.has(field), true, `missing reserved claim: ${field}`);
  }
  for (const allowedField of ["roles", "groups", "entitlements"]) {
    assert.equal(OIDC_RESERVED_CLAIMS.has(allowedField), false, `should allow claim: ${allowedField}`);
  }

  // 2. buildAuthOptions 即使无 PAIRWISE_SECRET 也挂载 pool-subject-scope 插件
  const opts = buildAuthOptions({
    DB: createMockDb(),
    BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "https://auth.example.com",
    PAIRWISE_SECRET: "",
  });
  assert.equal(
    opts.plugins?.some((p) => p.id === "pool-subject-scope"),
    true,
  );

  // 3. 模拟含多把 JWKS 密钥（默认 EdDSA + 指定 ES256 kid="es256-key-1"）的重签流程
  const requireFromBa = createRequire(import.meta.resolve("better-auth"));
  const { exportJWK, generateKeyPair, jwtVerify, SignJWT, createLocalJWKSet } = await import(
    requireFromBa.resolve("jose")
  );
  const esPair = await generateKeyPair("ES256", { extractable: true });
  const esPrivJwk = await exportJWK(esPair.privateKey);
  const esPubJwk = await exportJWK(esPair.publicKey);
  const edPair = await generateKeyPair("EdDSA", { extractable: true });
  const edPrivJwk = await exportJWK(edPair.privateKey);
  const edPubJwk = await exportJWK(edPair.publicKey);

  const rawAccessToken = "at_mock_123";
  const accessTokenHash = await sha256Base64Url(rawAccessToken);
  const origIdToken = await new SignJWT({
    sub: "orig-user-sub",
    iss: "https://auth.example.com",
    aud: "client_1",
    name: "Native Real Name",
    email: "real@example.edu",
    nonce: "nonce_1",
  })
    .setProtectedHeader({ alg: "ES256", kid: "es256-key-1" })
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(esPair.privateKey);

  const tables = {
    oauthAccessToken: [{ token: accessTokenHash, userId: "u_1", clientId: "client_1", sessionId: "sess_1" }],
    oauthClient: [{ clientId: "client_1", subjectType: "public", redirectUris: ["https://rp.example.com/cb"] }],
    cidTenantSite: [{ id: "site_1", tenantId: "ten_1", poolId: "platform", clientId: "client_1" }],
    cidSitePolicy: [{ siteId: "site_1", claimPolicyJson: JSON.stringify({ includeSiteClaims: true, includeOrgClaims: true }) }],
    cidTenantPolicy: [],
    cidUserSiteClaim: [
      { clientId: "client_1", userId: "u_1", claimName: "plan_tier", valueJson: JSON.stringify("pro") },
      // 模拟绕过写入的保留字段
      { clientId: "client_1", userId: "u_1", claimName: "name", valueJson: JSON.stringify("Hijacked Name") },
      { clientId: "client_1", userId: "u_1", claimName: "roles", valueJson: JSON.stringify(["platform:admin"]) },
      { clientId: "client_1", userId: "u_1", claimName: "amr", valueJson: JSON.stringify(["mfa"]) },
      { clientId: "client_1", userId: "u_1", claimName: "token_use", valueJson: JSON.stringify("admin") },
    ],
    member: [{ userId: "u_1", organizationId: "org_1", role: "owner" }],
    organization: [{ id: "org_1", name: "Acme Org", slug: "acme-org" }],
    jwks: [
      {
        id: "es256-key-1",
        alg: "ES256",
        publicKey: JSON.stringify(esPubJwk),
        privateKey: JSON.stringify(esPrivJwk),
        createdAt: new Date(Date.now() - 10_000),
      },
      {
        id: "ed-key-latest",
        alg: "EdDSA",
        publicKey: JSON.stringify(edPubJwk),
        privateKey: JSON.stringify(edPrivJwk),
        createdAt: new Date(),
      },
    ],
  };

  const mockAdapter = {
    findOne: async ({ model, where }) => {
      const rows = tables[model] ?? [];
      return rows.find((r) => where.every((w) => r[w.field] === w.value)) ?? null;
    },
    findMany: async ({ model, where = [] }) => {
      const rows = tables[model] ?? [];
      return rows.filter((r) =>
        where.every((w) =>
          w.operator === "in" && Array.isArray(w.value) ? w.value.includes(r[w.field]) : r[w.field] === w.value,
        ),
      );
    },
    create: async () => ({}),
    update: async () => null,
    updateMany: async () => 0,
    delete: async () => {},
    count: async () => 0,
  };

  const plugin = buildPoolSubjectScopePlugin({
    poolContext: {
      mode: "platform",
      tenantId: "platform",
      tenantSlug: "platform",
      poolId: "platform",
      poolSlug: "platform",
      issuer: "https://auth.example.com",
      baseURL: "https://auth.example.com",
      basePath: "/",
      hostname: "auth.example.com",
      signupEnabled: false,
      subScope: "pool",
      capabilities: {},
    },
    pairwiseSecret: "",
    jwtOptions: {
      jwks: {
        disablePrivateKeyEncryption: true,
        keyPairConfig: { alg: "EdDSA", crv: "Ed25519" },
        keyPairConfigs: [{ alg: "ES256" }],
      },
      jwt: { issuer: "https://auth.example.com", audience: "client_1" },
    },
  });

  const tokenHook = plugin.hooks.after.find((h) => h.matcher({ path: "/oauth2/token" }));
  const tokenCtx = {
    path: "/oauth2/token",
    context: {
      returned: { id_token: origIdToken, access_token: rawAccessToken },
      adapter: mockAdapter,
      options: { baseURL: "https://auth.example.com" },
      logger: console,
    },
    json: (d) => d,
  };
  const updatedTokenBody = await tokenHook.handler(tokenCtx);
  assert.ok(updatedTokenBody?.id_token);

  // 验证 Header 精确保留 es256-key-1 / ES256 且能用 ES256 公钥验签
  const headerB64 = updatedTokenBody.id_token.split(".")[0];
  const decodedHeader = JSON.parse(Buffer.from(headerB64, "base64url").toString("utf8"));
  assert.equal(decodedHeader.kid, "es256-key-1");
  assert.equal(decodedHeader.alg, "ES256");

  const verified = await jwtVerify(
    updatedTokenBody.id_token,
    createLocalJWKSet({ keys: [{ ...esPubJwk, kid: "es256-key-1", alg: "ES256" }] }),
  );
  assert.equal(verified.payload.plan_tier, "pro");
  assert.equal(verified.payload.org_id, "org_1");
  assert.equal(verified.payload.org_role, "owner");
  assert.equal(verified.payload.name, "Native Real Name");
  assert.deepEqual(verified.payload.roles, ["platform:admin"]);
  assert.equal(verified.payload.amr, undefined);
  assert.equal(verified.payload.token_use, undefined);

  // 验证 /oauth2/userinfo 同样过滤保留 Claim 且不覆盖原生字段
  const uiHook = plugin.hooks.after.find((h) => h.matcher({ path: "/oauth2/userinfo" }));
  const uiRes = await uiHook.handler({
    path: "/oauth2/userinfo",
    headers: new Headers({ Authorization: `Bearer ${rawAccessToken}` }),
    context: {
      returned: { sub: "orig-user-sub", name: "Native Real Name", email: "real@example.edu" },
      adapter: mockAdapter,
    },
    json: (d) => d,
  });
  assert.equal(uiRes.plan_tier, "pro");
  assert.equal(uiRes.org_id, "org_1");
  assert.equal(uiRes.name, "Native Real Name");
  assert.deepEqual(uiRes.roles, ["platform:admin"]);
  assert.equal(uiRes.amr, undefined);

  // 4. 模拟毫秒级密钥轮换：es256-key-1 已从 jwks 移除，仅存 es256-key-2 (ES256) 与 ed-key-latest (EdDSA)
  const es2Pair = await generateKeyPair("ES256", { extractable: true });
  tables.jwks = [
    {
      id: "es256-key-2",
      alg: "ES256",
      publicKey: JSON.stringify(await exportJWK(es2Pair.publicKey)),
      privateKey: JSON.stringify(await exportJWK(es2Pair.privateKey)),
      createdAt: new Date(Date.now() + 1000),
    },
    tables.jwks[1],
  ];
  const rotatedRes = await tokenHook.handler({
    ...tokenCtx,
    context: { ...tokenCtx.context, returned: { id_token: origIdToken, access_token: rawAccessToken } },
  });
  const rotatedHdr = JSON.parse(Buffer.from(rotatedRes.id_token.split(".")[0], "base64url").toString("utf8"));
  assert.equal(rotatedHdr.kid, "es256-key-2");
  assert.equal(rotatedHdr.alg, "ES256");
});

test("P1-2 多组织跨设备会话隔离：传入 preferredSessionId 时严禁回退扫描其他设备会话", async () => {
  const future = new Date(Date.now() + 3600_000).toISOString();
  const past = new Date(Date.now() - 3600_000).toISOString();

  const tables = {
    cidTenantSite: [{ id: "site_1", tenantId: "ten_1", clientId: "client_1" }],
    cidSitePolicy: [{ siteId: "site_1", claimPolicyJson: JSON.stringify({ includeOrgClaims: true }) }],
    cidTenantPolicy: [],
    member: [
      { userId: "u_multi", organizationId: "org_a", role: "admin" },
      { userId: "u_multi", organizationId: "org_b", role: "member" },
    ],
    organization: [
      { id: "org_a", name: "Org A", slug: "org-a" },
      { id: "org_b", name: "Org B", slug: "org-b" },
    ],
    session: [
      // 设备 1 激活了 org_a
      { id: "sess_device1", userId: "u_multi", activeOrganizationId: "org_a", expiresAt: future, updatedAt: future },
      // 设备 2 未激活任何组织
      { id: "sess_device2", userId: "u_multi", activeOrganizationId: null, expiresAt: future, updatedAt: future },
      // 设备 3 已过期但曾激活 org_b
      { id: "sess_expired", userId: "u_multi", activeOrganizationId: "org_b", expiresAt: past, updatedAt: future },
    ],
  };

  let sessionFindManyCalls = 0;
  const adapter = {
    findOne: async ({ model, where }) => {
      const rows = tables[model] ?? [];
      return rows.find((r) => where.every((w) => r[w.field] === w.value)) ?? null;
    },
    findMany: async ({ model, where = [] }) => {
      if (model === "session") sessionFindManyCalls++;
      const rows = tables[model] ?? [];
      return rows.filter((r) =>
        where.every((w) =>
          w.operator === "in" && Array.isArray(w.value) ? w.value.includes(r[w.field]) : r[w.field] === w.value,
        ),
      );
    },
  };

  // 设备 2 未激活：严禁串读设备 1 的 org_a，仅输出 org_ids
  const device2Claims = await resolveOidcExtraClaims(adapter, {
    clientId: "client_1",
    userId: "u_multi",
    sessionId: "sess_device2",
  });
  assert.deepEqual(device2Claims, { org_ids: ["org_a", "org_b"] });
  assert.equal(sessionFindManyCalls, 0);

  // 已过期会话同样严禁回退扫描其他有效会话
  const expiredClaims = await resolveOidcExtraClaims(adapter, {
    clientId: "client_1",
    userId: "u_multi",
    sessionId: "sess_expired",
  });
  assert.deepEqual(expiredClaims, { org_ids: ["org_a", "org_b"] });
  assert.equal(sessionFindManyCalls, 0);

  // 无 preferredSessionId 时同样严禁全表扫描其他设备会话，仅输出 org_ids
  const noSessClaims = await resolveOidcExtraClaims(adapter, {
    clientId: "client_1",
    userId: "u_multi",
    sessionId: null,
  });
  assert.deepEqual(noSessClaims, { org_ids: ["org_a", "org_b"] });
  assert.equal(sessionFindManyCalls, 0);

  // 设备 1 精确返回 org_a
  const device1Claims = await resolveOidcExtraClaims(adapter, {
    clientId: "client_1",
    userId: "u_multi",
    sessionId: "sess_device1",
  });
  assert.equal(device1Claims.org_id, "org_a");
  assert.equal(device1Claims.org_slug, "org-a");
  assert.equal(device1Claims.org_role, "admin");
  assert.deepEqual(device1Claims.org_ids, ["org_a", "org_b"]);
});

test("Passkey 跨源 origin 仅允许 rpID 同域受信任 origin", () => {
  const db = createMockDb();
  const baseEnv = {
    DB: db,
    BETTER_AUTH_SECRET: "12345678901234567890123456789012",
    BETTER_AUTH_URL: "https://auth.example.com",
    PASSKEY_RP_ID: "localhost",
    ENVIRONMENT: "dev",
  };
  const platformPool = {
    mode: "platform",
    tenantId: "platform",
    tenantSlug: "platform",
    poolId: "platform",
    poolSlug: "platform",
    issuer: "https://auth.example.com",
    baseURL: "https://auth.example.com",
    basePath: "/",
    hostname: "auth.example.com",
    signupEnabled: true,
    subScope: "pool",
    capabilities: { passkey: true },
    passkeyEnabled: true,
  };
  const opts = buildAuthOptions(baseEnv, {
    capabilities: { passkey: true },
    poolContext: platformPool,
    allowedCorsOrigins: [
      "https://app.localhost",
      "https://auth.localhost:8443",
      "http://localhost:8788",
      "http://127.0.0.1:8788",
      "https://evil.example.org",
    ],
  });
  const passkeyPlugin = opts.plugins?.find((plugin) => plugin.id === "passkey");
  assert.ok(passkeyPlugin);
  assert.equal(passkeyPlugin.options.rpID, "localhost");
  assert.deepEqual(passkeyPlugin.options.origin, [
    "https://app.localhost",
    "https://auth.localhost:8443",
    "http://localhost:8788",
  ]);

  const tenantOpts = buildAuthOptions(
    {
      ...baseEnv,
      BETTER_AUTH_URL: "https://login.tenant.example.com",
      PASSKEY_RP_ID: "evil.example.org",
    },
    {
      capabilities: { passkey: true },
      poolContext: {
        ...platformPool,
        mode: "tenant",
        tenantId: "ten_1",
        tenantSlug: "tenant",
        poolId: "pool_1",
        poolSlug: "tenant",
        issuer: "https://login.tenant.example.com",
        baseURL: "https://login.tenant.example.com",
        hostname: "login.tenant.example.com",
      },
      allowedCorsOrigins: [
        "https://login.tenant.example.com",
        "https://sub.login.tenant.example.com",
        "https://evil.example.org",
        "https://app.tenant.example.com",
      ],
    },
  );
  const tenantPasskey = tenantOpts.plugins?.find((plugin) => plugin.id === "passkey");
  assert.ok(tenantPasskey);
  assert.equal(tenantPasskey.options.rpID, "login.tenant.example.com");
  assert.deepEqual(tenantPasskey.options.origin, [
    "https://login.tenant.example.com",
    "https://sub.login.tenant.example.com",
  ]);
});

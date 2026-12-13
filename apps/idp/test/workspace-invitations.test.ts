import { env as baseEnv } from "cloudflare:test";
import { generateTotpCode } from "@idp/auth";
import { describe, expect, it } from "vitest";
import { createTestMailSink, registerVerifyAndSignIn, workerFetch, type CookieJar } from "./helpers";

async function setupWorkspace() {
  const sink = createTestMailSink();
  const env = { ...baseEnv, MAILER: sink.mailer };
  const slug = `workspace-${Date.now()}`;
  const register = (name: string, prefix = "") =>
    registerVerifyAndSignIn(env, {
      email: `${name}-${slug}@example.com`,
      name,
      password: "WorkspacePassword#2026!",
    }, undefined, prefix);
  const admin = await register("inviter");
  const invitee = await register("invitee");

  function write(path: string, body: object, jar: CookieJar, method = "POST") {
    return workerFetch(
      env,
      path,
      { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) },
      jar,
    );
  }

  async function enableAdmin2FA(jar: CookieJar, prefix = "") {
    const setup = await write(`${prefix}/platform/admin/2fa/setup`, {}, jar);
    expect(setup.status).toBe(200);
    const { secret } = await setup.json<{ secret: string }>();
    const verify = await write(
      `${prefix}/platform/admin/2fa/verify`,
      { code: await generateTotpCode(secret) },
      jar,
    );
    expect(verify.status).toBe(200);
    return secret;
  }

  await env.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
    .bind(admin.userId)
    .run();
  const adminTotpSecret = await enableAdmin2FA(admin.jar);

  const name = "Workspace Test";
  const created = await write("/platform/tenants", { name, slug }, admin.jar);
  expect(created.status).toBe(201);
  const { tenant, defaultPool } = await created.json<{
    tenant: { id: string };
    defaultPool: { id: string; slug: string };
  }>();
  const path = `/platform/tenants/${tenant.id}/invitations`;
  const create = (email: string) => write(path, { email }, admin.jar);
  const grantTenantAdmin = async (userId = invitee.userId) =>
    write(
      "/platform/admins",
      {
        userId,
        role: "tenant_admin",
        tenantId: tenant.id,
        totpCode: await generateTotpCode(adminTotpSecret),
      },
      admin.jar,
    );

  const poolPrefix = `/t/${slug}/${defaultPool.slug}`;
  async function registerPoolUser(name: string) {
    await env.DB.prepare(`UPDATE "cidUserPool" SET "signupEnabled" = 1 WHERE "id" = ?`)
      .bind(defaultPool.id).run();
    return register(name, poolPrefix);
  }

  async function setupPoolAdmin() {
    const user = await registerPoolUser("pool-admin");
    await env.DB.prepare(
      `INSERT INTO "cidTenantAdmin" ("id", "tenantId", "userId", "role", "grantedBy", "createdAt")
       VALUES (?, ?, ?, 'tenant_admin', ?, ?)`,
    ).bind(crypto.randomUUID(), tenant.id, user.userId, admin.userId, new Date().toISOString()).run();
    await enableAdmin2FA(user.jar, poolPrefix);
    return {
      create: () => write(`${poolPrefix}${path}`, { email: invitee.email }, user.jar),
      resend: (id: string, expectedUpdatedAt: string) =>
        write(`${poolPrefix}${path}/${id}/resend`, { expectedUpdatedAt }, user.jar),
    };
  }

  function mailedToken() {
    const mail = sink.lastFor(invitee.email);
    expect(mail).toMatchObject({ template: "workspace_admin_invite", data: { tenantName: name } });
    if (!mail?.data.url) throw new Error("Missing workspace invitation URL in mail");
    const url = new URL(mail.data.url);
    expect(url.pathname).toBe("/workspace-invitations");
    expect(url.searchParams.has("token")).toBe(false);
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    if (!token) throw new Error("Missing workspace invitation token in mail");
    return token;
  }

  async function invite(email = invitee.email) {
    const response = await create(email);
    expect(response.status).toBe(201);
    const { invitation } = await response.json<{ invitation: { id: string } }>();
    expect(invitation).toMatchObject({
      id: expect.any(String),
      email: invitee.email,
      role: "tenant_admin",
      status: "pending",
    });
    expect(invitation).not.toHaveProperty("token");
    expect(invitation).not.toHaveProperty("tokenHash");
    return { id: invitation.id, token: mailedToken() };
  }

  const listResponse = (query = "") => workerFetch(env, path + query, {}, admin.jar);
  async function page(query = "") {
    const response = await listResponse(query);
    expect(response.status).toBe(200);
    return response.json<{
      invitations: { id: string; status: string; createdAt: string; updatedAt: string; expiresAt: string }[];
      limit: number;
      offset: number;
      hasMore: boolean;
    }>();
  }

  async function pendingInvitation() {
    const { token } = await invite();
    const { invitations } = await page();
    expect(invitations).toMatchObject([{ email: invitee.email, status: "pending" }]);
    return { id: invitations[0]!.id, updatedAt: invitations[0]!.updatedAt, token };
  }

  async function grants() {
    const rows = await env.DB.prepare(
      `SELECT "userId", "siteId", "role", "grantedBy", "revokedAt"
       FROM "cidTenantAdmin" WHERE "tenantId" = ?`,
    )
      .bind(tenant.id)
      .all();
    return rows.results;
  }

  return {
    admin,
    invitee,
    sink,
    grantTenantAdmin,
    setupPoolAdmin,
    registerPoolUser,
    poolId: defaultPool.id,
    acceptInPool: (token: string, jar: CookieJar) =>
      write(`${poolPrefix}/platform/workspace-invitations/accept`, { token }, jar),
    storedInvitation: (id: string) =>
      env.DB.prepare(`SELECT * FROM "cidTenantAdminInvitation" WHERE "id" = ?`).bind(id).first(),
    create,
    invite,
    pendingInvitation,
    mailedToken,
    listResponse,
    page,
    list: async () => (await page()).invitations,
    grants,
    workspace: { id: tenant.id, name, slug },
    expectedGrant: {
      userId: invitee.userId,
      siteId: null,
      role: "tenant_admin",
      grantedBy: admin.userId,
      revokedAt: null,
    },
    accept: (token: string, jar = invitee.jar) =>
      write("/platform/workspace-invitations/accept", { token }, jar),
    resend: async (id: string, expectedUpdatedAt?: unknown) => {
      const version = expectedUpdatedAt === undefined
        ? (await page()).invitations.find((item) => item.id === id)?.updatedAt
        : expectedUpdatedAt;
      return write(`${path}/${id}/resend`, { expectedUpdatedAt: version }, admin.jar);
    },
    resendWithoutVersion: (id: string) =>
      write(`${path}/${id}/resend`, {}, admin.jar),
    revoke: async (id: string, expectedUpdatedAt?: unknown) => {
      const version = expectedUpdatedAt === undefined
        ? (await page()).invitations.find((item) => item.id === id)?.updatedAt
        : expectedUpdatedAt;
      return write(`${path}/${id}`, { reason: "Cancelled", expectedUpdatedAt: version }, admin.jar, "DELETE");
    },
    revokeWithoutVersion: (id: string) =>
      write(`${path}/${id}`, { reason: "Cancelled" }, admin.jar, "DELETE"),
  };
}

describe("Workspace admin invitations (workerd + D1)", () => {
  it("requires an existing verified platform account before delivering an invitation", async () => {
    const ws = await setupWorkspace();
    const unknownEmail = `unknown-${Date.now()}@example.com`;
    const unknown = await ws.create(unknownEmail);
    expect(unknown.status).toBe(400);
    expect(await unknown.json()).toMatchObject({
      error: "invalid_request",
      errorDescription: expect.stringContaining("注册并验证平台账号"),
    });

    await baseEnv.DB.prepare(`UPDATE "user" SET "emailVerified" = 0 WHERE "id" = ?`)
      .bind(ws.invitee.userId)
      .run();
    const unverified = await ws.create(ws.invitee.email);
    expect(unverified.status).toBe(400);
    expect(await unverified.json()).toMatchObject({
      error: "invalid_request",
      errorDescription: expect.stringContaining("验证平台账号"),
    });

    expect(await ws.list()).toEqual([]);
    expect(ws.sink.sent).toHaveLength(0);
  });

  it("does not treat a verified account in a tenant pool as a platform account", async () => {
    const ws = await setupWorkspace();
    const poolAdmin = await ws.registerPoolUser("pool-only");
    const denied = await ws.create(poolAdmin.email);
    expect(denied.status).toBe(400);
    expect(await denied.json()).toMatchObject({
      error: "invalid_request",
      errorDescription: expect.stringContaining("平台账号"),
    });
    expect(await ws.list()).toEqual([]);
    expect(ws.sink.sent).toHaveLength(0);
  });

  it("does not mutate or deliver invitations when creation or resend audit writes fail", async () => {
    const ws = await setupWorkspace();
    await baseEnv.DB.prepare(`
      CREATE TRIGGER fail_workspace_invitation_create_audit
      BEFORE INSERT ON "cidAuditLog"
      WHEN NEW."action" = 'tenant.invitation.create'
      BEGIN
        SELECT RAISE(ABORT, 'forced audit write failure');
      END;
    `).run();

    try {
      expect((await ws.create(ws.invitee.email)).status).toBe(500);
      expect(await ws.list()).toEqual([]);
      expect(ws.sink.sent).toHaveLength(0);
    } finally {
      await baseEnv.DB.prepare("DROP TRIGGER fail_workspace_invitation_create_audit").run();
    }

    const { id, updatedAt } = await ws.pendingInvitation();
    const original = await ws.storedInvitation(id);
    await baseEnv.DB.prepare(`
      CREATE TRIGGER fail_workspace_invitation_resend_audit
      BEFORE INSERT ON "cidAuditLog"
      WHEN NEW."action" = 'tenant.invitation.resend'
      BEGIN
        SELECT RAISE(ABORT, 'forced audit write failure');
      END;
    `).run();

    try {
      expect((await ws.resend(id, updatedAt)).status).toBe(500);
      expect(await ws.storedInvitation(id)).toEqual(original);
      expect(ws.sink.sent).toHaveLength(1);
    } finally {
      await baseEnv.DB.prepare("DROP TRIGGER fail_workspace_invitation_resend_audit").run();
    }
  });

  it("rolls back revocation when its audit write fails", async () => {
    const ws = await setupWorkspace();
    const { id, updatedAt, token } = await ws.pendingInvitation();
    const original = await ws.storedInvitation(id);
    await baseEnv.DB.prepare(`
      CREATE TRIGGER fail_workspace_invitation_revoke_audit
      BEFORE INSERT ON "cidAuditLog"
      WHEN NEW."action" = 'tenant.invitation.revoke'
      BEGIN
        SELECT RAISE(ABORT, 'forced audit write failure');
      END;
    `).run();

    try {
      expect((await ws.revoke(id, updatedAt)).status).toBe(500);
      expect(await ws.storedInvitation(id)).toEqual(original);
    } finally {
      await baseEnv.DB.prepare("DROP TRIGGER fail_workspace_invitation_revoke_audit").run();
    }

    expect((await ws.accept(token)).status).toBe(200);
    expect(await ws.grants()).toEqual([ws.expectedGrant]);
  });

  it("creates and lists one pending invitation for a normalized email without sending duplicates", async () => {
    const ws = await setupWorkspace();
    const { id, token } = await ws.invite(` ${ws.invitee.email.toUpperCase()} `);
    expect((await ws.create(ws.invitee.email)).status).toBe(409);
    expect(ws.sink.sent).toHaveLength(1);
    const invitations = await ws.list();
    expect(invitations).toMatchObject([
      {
        tenantId: ws.workspace.id,
        email: ws.invitee.email,
        role: "tenant_admin",
        inviterId: ws.admin.userId,
        status: "pending",
        acceptedAt: null,
        revokedAt: null,
      },
    ]);
    expect(invitations[0]).not.toHaveProperty("tokenHash");
    expect(JSON.stringify(invitations)).not.toContain(token);
    expect(await ws.grants()).toEqual([]);
    expect(invitations[0]!.id, "create and list must return the same invitation ID").toBe(id);
    const stored = await baseEnv.DB.prepare(`SELECT "updatedAt" FROM "cidTenantAdminInvitation" WHERE "id" = ?`)
      .bind(id).first<string>("updatedAt");
    expect(invitations[0]!.updatedAt).toBe(stored);
    expect(new Date(invitations[0]!.updatedAt).toISOString()).toBe(stored);
  });

  it("serializes a direct workspace grant against invitation creation", async () => {
    const ws = await setupWorkspace();
    const [invitation, direct] = await Promise.all([
      ws.create(ws.invitee.email),
      ws.grantTenantAdmin(),
    ]);
    expect([invitation.status, direct.status].sort()).toEqual([201, 409]);

    if (invitation.status === 201) {
      const token = ws.mailedToken();
      expect(await ws.grants()).toEqual([]);
      expect((await ws.accept(token)).status).toBe(200);
      expect(await ws.grants()).toEqual([ws.expectedGrant]);
      expect((await ws.grantTenantAdmin()).status).toBe(409);
    } else {
      expect(await ws.list()).toEqual([]);
      expect(await ws.grants()).toEqual([ws.expectedGrant]);
    }
  });

  it("keeps same-email accounts in different pools independent", async () => {
    const ws = await setupWorkspace();
    const other = await ws.registerPoolUser("invitee");
    const { token } = await ws.pendingInvitation();
    expect((await ws.grantTenantAdmin()).status).toBe(409);
    expect((await ws.grantTenantAdmin(other.userId)).status).toBe(201);
    expect((await ws.accept(token)).status).toBe(200);
    expect(await ws.grants()).toEqual(expect.arrayContaining([
      ws.expectedGrant, { ...ws.expectedGrant, userId: other.userId },
    ]));
  });

  it("rolls back a direct grant on audit failure and records only one success after expiry", async () => {
    const ws = await setupWorkspace();
    const { id } = await ws.pendingInvitation();
    await baseEnv.DB.prepare(`UPDATE "cidTenantAdminInvitation" SET "expiresAt" = ? WHERE "id" = ?`)
      .bind(new Date(Date.now() - 60_000).toISOString(), id).run();
    await baseEnv.DB.prepare(`
      CREATE TRIGGER fail_workspace_grant_audit BEFORE INSERT ON "cidAuditLog"
      WHEN NEW."action" = 'admin.role.grant' AND NEW."result" = 'success'
      BEGIN SELECT RAISE(ABORT, 'forced audit write failure'); END;
    `).run();
    try {
      expect((await ws.grantTenantAdmin()).status).toBe(500);
      expect(await ws.grants()).toEqual([]);
    } finally {
      await baseEnv.DB.prepare("DROP TRIGGER fail_workspace_grant_audit").run();
    }
    const direct = await ws.grantTenantAdmin();
    expect(direct.status).toBe(201);
    const { grantId } = await direct.json<{ grantId: string }>();
    expect((await ws.grantTenantAdmin()).status).toBe(409);
    expect((await ws.create(ws.invitee.email)).status).toBe(409);
    expect(await ws.grants()).toEqual([ws.expectedGrant]);
    const logs = await baseEnv.DB.prepare(`
      SELECT "targetId", "actorId" FROM "cidAuditLog"
      WHERE "tenantId" = ? AND "action" = 'admin.role.grant' AND "result" = 'success'
    `).bind(ws.workspace.id).all();
    expect(logs.results).toEqual([{ targetId: grantId, actorId: ws.admin.userId }]);
  });

  it("forbids creation and re-invitation by a workspace admin on a tenant pool entry", async () => {
    const ws = await setupWorkspace();
    const poolAdmin = await ws.setupPoolAdmin();
    const denied = await poolAdmin.create();
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: "forbidden",
      errorDescription: expect.stringContaining("平台管理台"),
    });
    expect(await ws.list()).toEqual([]);
    expect(ws.sink.sent).toHaveLength(0);

    const { id, updatedAt } = await ws.pendingInvitation();
    expect((await ws.revoke(id, updatedAt)).status).toBe(200);
    const revoked = await ws.storedInvitation(id);
    expect(revoked).toMatchObject({ status: "revoked", accountPoolId: "platform" });
    expect((await poolAdmin.create()).status).toBe(403);
    expect(await ws.storedInvitation(id)).toEqual(revoked);
    expect(ws.sink.sent).toHaveLength(1);
  });

  it("forbids a tenant pool resend without rotating the original platform link", async () => {
    const ws = await setupWorkspace();
    const poolAdmin = await ws.setupPoolAdmin();
    const { id, updatedAt, token } = await ws.pendingInvitation();
    const original = await ws.storedInvitation(id);
    const denied = await poolAdmin.resend(id, updatedAt);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({
      error: "forbidden",
      errorDescription: expect.stringContaining("平台管理台"),
    });
    expect(await ws.storedInvitation(id)).toEqual(original);
    expect(ws.sink.sent).toHaveLength(1);
    expect((await ws.accept(token)).status).toBe(200);
  });

  it("refuses platform resend of a legacy pool invitation but allows acceptance in its original pool", async () => {
    const ws = await setupWorkspace();
    const recipient = await ws.registerPoolUser("invitee");
    const { id, updatedAt, token } = await ws.pendingInvitation();
    // Simulate a pre-existing invitation bound to the same email in a tenant pool.
    await baseEnv.DB.prepare(`UPDATE "cidTenantAdminInvitation" SET "accountPoolId" = ? WHERE "id" = ?`)
      .bind(ws.poolId, id).run();
    const original = await ws.storedInvitation(id);
    const denied = await ws.resend(id, updatedAt);
    expect(denied.status).toBe(409);
    expect(await denied.json()).toMatchObject({
      error: "conflict",
      errorDescription: expect.stringContaining("撤销后重新邀请"),
    });
    expect(ws.sink.sent).toHaveLength(1);
    expect((await ws.accept(token)).status).toBe(403);
    expect(await ws.storedInvitation(id)).toEqual(original);
    expect((await ws.acceptInPool(token, recipient.jar)).status).toBe(200);
    expect(await ws.grants()).toEqual([{ ...ws.expectedGrant, userId: recipient.userId }]);
  });

  it("rejects both stale confirmations after a re-invitation reuses the same ID", async () => {
    const ws = await setupWorkspace();
    const { id, updatedAt } = await ws.pendingInvitation();
    expect((await ws.revoke(id, updatedAt)).status).toBe(200);
    expect((await ws.create(ws.invitee.email)).status).toBe(200);
    const current = (await ws.list())[0]!;
    expect(current).toMatchObject({ id, status: "pending" });
    expect(Date.parse(current.updatedAt)).toBeGreaterThan(Date.parse(updatedAt));
    const replacement = ws.mailedToken();
    for (const action of [ws.resend, ws.revoke]) {
      const stale = await action(id, updatedAt);
      expect(stale.status).toBe(409);
      expect(await stale.json()).toMatchObject({
        error: "conflict",
        errorDescription: expect.stringContaining("刷新后重新确认"),
      });
    }
    expect(ws.sink.sent).toHaveLength(2);
    expect(await ws.list()).toEqual([current]);
    expect((await ws.accept(replacement)).status).toBe(200);
  });

  it("advances millisecond versions even if the clock lags, without extending the invitation TTL", async () => {
    const ws = await setupWorkspace();
    const { id } = await ws.invite();
    const ahead = new Date(Date.now() + 60_000);
    ahead.setUTCMilliseconds(789);
    await baseEnv.DB.prepare(`UPDATE "cidTenantAdminInvitation" SET "updatedAt" = ? WHERE "id" = ?`)
      .bind(ahead.toISOString(), id).run();
    const version = (await ws.list())[0]!.updatedAt;
    expect(version).toBe(ahead.toISOString());
    expect((await ws.resend(id, version)).status).toBe(200);
    const resent = (await ws.list())[0]!;
    expect(Date.parse(resent.updatedAt)).toBeGreaterThan(ahead.getTime());
    expect(Date.parse(resent.expiresAt)).toBeLessThanOrEqual(Date.now() + 7 * 86_400_000);
    expect((await ws.revoke(id, version)).status).toBe(409);
    expect((await ws.revoke(id, resent.updatedAt)).status).toBe(200);
    const revoked = (await ws.list())[0]!;
    expect(Date.parse(revoked.updatedAt)).toBeGreaterThan(Date.parse(resent.updatedAt));
    expect((await ws.create(ws.invitee.email)).status).toBe(200);
    expect(Date.parse((await ws.list())[0]!.updatedAt)).toBeGreaterThan(Date.parse(revoked.updatedAt));
  });

  it("rejects malformed versions instead of treating them as legacy requests", async () => {
    const ws = await setupWorkspace();
    const { id, updatedAt } = await ws.pendingInvitation();
    for (const invalid of [null, "", "invalid", "2026-02-30T00:00:00.000Z", Date.parse(updatedAt)]) {
      expect((await ws.resend(id, invalid)).status).toBe(400);
      expect((await ws.revoke(id, invalid)).status).toBe(400);
    }
    expect((await ws.resendWithoutVersion(id)).status).toBe(400);
    expect((await ws.revokeWithoutVersion(id)).status).toBe(400);
    expect(await ws.list()).toMatchObject([{ id, status: "pending", updatedAt }]);
    expect(ws.sink.sent).toHaveLength(1);
    const resent = await ws.resend(id, updatedAt);
    expect(resent.status).toBe(200);
    const current = (await ws.list())[0]!;
    expect((await ws.revoke(id, current.updatedAt)).status).toBe(200);
  });

  it("commits only one of a resend and a revocation confirmed on the same version", async () => {
    const ws = await setupWorkspace();
    const { id, updatedAt } = await ws.pendingInvitation();
    const [resend, revoke] = await Promise.all([ws.resend(id, updatedAt), ws.revoke(id, updatedAt)]);
    expect([resend.status, revoke.status].sort()).toEqual([200, 409]);
    const resent = resend.status === 200;
    expect(ws.sink.sent).toHaveLength(resent ? 2 : 1);
    expect(await ws.list()).toMatchObject([{ id, status: resent ? "pending" : "revoked" }]);
  });

  it("paginates tied history and brings a revived invitation back to the first page", async () => {
    const ws = await setupWorkspace();
    const { id } = await ws.invite();
    expect((await ws.revoke(id)).status).toBe(200);
    const original = "2020-01-01T00:00:00.000Z";
    await baseEnv.DB.prepare(
      `UPDATE "cidTenantAdminInvitation" SET "createdAt" = ?, "updatedAt" = ? WHERE "id" = ?`,
    ).bind(original, original, id).run();
    // Equal activity times span the page boundary. One invitation is still pending.
    await baseEnv.DB.prepare(
      `WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM seq WHERE n < 201)
       INSERT INTO "cidTenantAdminInvitation"
         ("id", "tenantId", "email", "role", "accountPoolId", "tokenHash", "status",
          "expiresAt", "inviterId", "createdAt", "updatedAt")
       SELECT 'history-' || n, ?, 'history-' || n || '@example.com', 'tenant_admin',
              'platform', 'hash-' || n, CASE WHEN n = 1 THEN 'pending' ELSE 'revoked' END,
              ?, ?, '2021-01-01T00:00:00.000Z', '2021-01-01T00:00:00.000Z'
       FROM seq`,
    ).bind(ws.workspace.id, new Date(Date.now() + 60_000).toISOString(), ws.admin.userId).run();

    expect((await ws.page("?offset=200")).invitations.at(-1)?.id).toBe(id);
    expect((await ws.create(ws.invitee.email)).status).toBe(200);
    const first = await ws.page();
    expect(first).toMatchObject({ limit: 200, offset: 0, hasMore: true });
    expect(first.invitations).toHaveLength(200);
    expect(first.invitations[0]).toMatchObject({ id, status: "pending", createdAt: original });
    expect(first.invitations[1]).toMatchObject({ id: "history-1", status: "pending" });
    const last = await ws.page("?offset=200&limit=2");
    expect(last).toMatchObject({ limit: 2, offset: 200, hasMore: false });
    expect(last.invitations).toHaveLength(2);
    const ids = [...first.invitations, ...last.invitations].map((row) => row.id);
    expect(new Set(ids).size).toBe(202);
    expect((await ws.page("?limit=1&offset=1")).invitations).toEqual([first.invitations[1]]);
    expect((await ws.revoke(id)).status).toBe(200);
    expect((await ws.page("?limit=1")).invitations[0]?.id).toBe("history-1");
  });

  it("bounds invitation page size and rejects invalid offsets and limits", async () => {
    const ws = await setupWorkspace();
    expect(await ws.page("?limit=999")).toMatchObject({ limit: 200, invitations: [], hasMore: false });
    for (const query of ["?limit=0", "?limit=2.5", "?offset=-1", "?offset=bad"]) {
      expect((await ws.listResponse(query)).status, query).toBe(400);
    }
  });

  it("grants the verified recipient workspace admin access exactly once", async () => {
    const ws = await setupWorkspace();
    const { token } = await ws.invite();
    const accepted = await ws.accept(token);
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({ accepted: true, tenant: ws.workspace });
    expect((await ws.accept(token)).status).toBe(409);
    expect((await ws.create(ws.invitee.email)).status).toBe(409);
    expect(await ws.list()).toMatchObject([
      { status: "accepted", acceptedAt: expect.any(String), revokedAt: null },
    ]);
    expect(await ws.grants()).toEqual([ws.expectedGrant]);
  });

  it("rolls back acceptance and the admin grant when its audit write fails", async () => {
    const ws = await setupWorkspace();
    const { id, token } = await ws.pendingInvitation();
    await baseEnv.DB.prepare(`
      CREATE TRIGGER fail_workspace_invitation_accept_audit
      BEFORE INSERT ON "cidAuditLog"
      WHEN NEW."action" = 'tenant.invitation.accept'
      BEGIN
        SELECT RAISE(ABORT, 'forced audit write failure');
      END;
    `).run();

    try {
      const failed = await ws.accept(token);
      expect(failed.status).toBe(500);
      expect(await ws.storedInvitation(id)).toMatchObject({
        status: "pending",
        invitedUserId: null,
        acceptedAt: null,
        acceptanceId: null,
      });
      expect(await ws.grants()).toEqual([]);
    } finally {
      await baseEnv.DB.prepare("DROP TRIGGER fail_workspace_invitation_accept_audit").run();
    }

    expect((await ws.accept(token)).status).toBe(200);
    expect(await ws.grants()).toEqual([ws.expectedGrant]);
    const audit = await baseEnv.DB.prepare(
      `SELECT "result" FROM "cidAuditLog" WHERE "action" = 'tenant.invitation.accept' AND "targetId" = ?`,
    ).bind(id).first<{ result: string }>();
    expect(audit).toEqual({ result: "success" });
  });

  it("rejects a different verified email without consuming the invitation", async () => {
    const ws = await setupWorkspace();
    const { token } = await ws.invite();
    const denied = await ws.accept(token, ws.admin.jar);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: "forbidden" });
    expect(await ws.grants()).toEqual([]);
    expect(await ws.list()).toMatchObject([{ status: "pending", acceptedAt: null }]);
    expect((await ws.accept(token)).status).toBe(200);
  });

  it("rejects a matching email that is no longer verified", async () => {
    const ws = await setupWorkspace();
    const { id, token } = await ws.pendingInvitation();
    await baseEnv.DB.prepare(`UPDATE "user" SET "emailVerified" = 0 WHERE "id" = ?`)
      .bind(ws.invitee.userId)
      .run();
    expect((await ws.resend(id, (await ws.list())[0]!.updatedAt)).status).toBe(409);
    expect(ws.sink.sent).toHaveLength(1);
    const denied = await ws.accept(token);
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: "forbidden" });
    expect(await ws.list()).toMatchObject([{ status: "pending", acceptedAt: null }]);
    expect(await ws.grants()).toEqual([]);
  });

  it("resends with a new link and accepts only the latest invitation", async () => {
    const ws = await setupWorkspace();
    const { id, token } = await ws.pendingInvitation();
    const resent = await ws.resend(id);
    expect(resent.status).toBe(200);
    expect(await resent.json()).toMatchObject({ invitation: { id, status: "pending" } });
    expect(ws.sink.sent).toHaveLength(2);
    const replacement = ws.mailedToken();
    expect(replacement).not.toBe(token);
    expect((await ws.accept(token)).status).toBe(404);
    expect(await ws.grants()).toEqual([]);
    expect((await ws.accept(replacement)).status).toBe(200);
    expect(await ws.grants()).toEqual([ws.expectedGrant]);
  });

  it("explains recovery after failed creation, re-invitation and resend without exposing delivery errors", async () => {
    const ws = await setupWorkspace();
    const successfulSend = ws.sink.mailer.send;
    const setDeliveryFailure = () => {
      ws.sink.mailer.send = async () => {
        throw new Error("mail provider unavailable");
      };
    };
    const statusFor = async (id: string) =>
      baseEnv.DB.prepare(`SELECT "status" FROM "cidTenantAdminInvitation" WHERE "id" = ?`)
        .bind(id)
        .first<{ status: string }>();

    setDeliveryFailure();
    for (const attempt of ["create", "re-invite"]) {
      const failed = await ws.create(ws.invitee.email);
      expect(failed.status, attempt).toBe(500);
      const body = await failed.json();
      expect(body).toMatchObject({
        error: "internal_error",
        errorDescription: expect.stringMatching(/邮件发送失败.*链接已失效.*检查.*重新邀请/),
      });
      expect(JSON.stringify(body)).not.toContain("mail provider unavailable");
      expect(await ws.list()).toMatchObject([{ status: "revoked" }]);
    }

    ws.sink.mailer.send = successfulSend;
    const created = await ws.create(ws.invitee.email);
    expect(created.status).toBe(200);
    const { invitation } = await created.json<{ invitation: { id: string } }>();
    const previouslyDeliveredToken = ws.mailedToken();

    setDeliveryFailure();
    const failedResend = await ws.resend(invitation.id);
    expect(failedResend.status).toBe(500);
    expect(await failedResend.json()).toMatchObject({
      error: "internal_error",
      errorDescription: expect.stringMatching(/原链接已失效.*重新邀请/),
    });
    expect(await statusFor(invitation.id)).toEqual({ status: "revoked" });
    expect((await ws.accept(previouslyDeliveredToken)).status).toBe(404);
    expect(await ws.grants()).toEqual([]);
    ws.sink.mailer.send = successfulSend;
    expect((await ws.create(ws.invitee.email)).status).toBe(200);
    expect((await ws.accept(ws.mailedToken())).status).toBe(200);
    expect(await ws.grants()).toEqual([ws.expectedGrant]);
  });

  it("keeps a newer successful resend when the original creation reports a delivery failure", async () => {
    const ws = await setupWorkspace();
    const deliver = ws.sink.mailer.send;
    ws.sink.mailer.send = async () => {
      ws.sink.mailer.send = deliver;
      const { id, updatedAt } = (await ws.list())[0]!;
      await ws.resend(id, updatedAt);
      throw new Error("provider timeout");
    };

    const earlier = await ws.create(ws.invitee.email);
    expect(earlier.status).toBe(409);
    const body = await earlier.json();
    expect(body).toMatchObject({
      error: "conflict",
      errorDescription: expect.stringContaining("请刷新后确认"),
    });
    expect(JSON.stringify(body)).not.toMatch(/provider timeout|重新邀请|链接已失效/);
    expect(await ws.list()).toMatchObject([{ status: "pending" }]);
    expect((await ws.accept(ws.mailedToken())).status).toBe(200);
  });

  it("does not report a delivered invitation as pending after a concurrent revocation", async () => {
    const ws = await setupWorkspace();
    const deliver = ws.sink.mailer.send;
    const deliverThenRevoke = async (...args: Parameters<typeof deliver>) => {
      const result = await deliver(...args);
      const current = (await ws.list())[0]!;
      expect((await ws.revoke(current.id, current.updatedAt)).status).toBe(200);
      return result;
    };

    ws.sink.mailer.send = deliverThenRevoke;
    const created = await ws.create(ws.invitee.email);
    expect(created.status).toBe(409);
    expect(await created.json()).toMatchObject({
      error: "conflict",
      errorDescription: expect.stringContaining("邀请状态刚刚变化"),
    });
    expect(await ws.list()).toMatchObject([{ status: "revoked" }]);

    ws.sink.mailer.send = deliver;
    expect((await ws.create(ws.invitee.email)).status).toBe(200);
    const current = (await ws.list())[0]!;
    ws.sink.mailer.send = deliverThenRevoke;
    const resent = await ws.resend(current.id, current.updatedAt);
    expect(resent.status).toBe(409);
    expect(await resent.json()).toMatchObject({
      error: "conflict",
      errorDescription: expect.stringContaining("邀请状态刚刚变化"),
    });
    expect(await ws.list()).toMatchObject([{ status: "revoked" }]);
    expect(ws.sink.sent).toHaveLength(3);
  });

  it("does not recommend re-inviting when a newer resend succeeds before the first fails", async () => {
    const ws = await setupWorkspace();
    const { id, token } = await ws.invite();
    const deliver = ws.sink.mailer.send;
    ws.sink.mailer.send = async () => {
      ws.sink.mailer.send = deliver;
      await ws.resend(id);
      throw new Error("earlier delivery failed");
    };

    const earlier = await ws.resend(id);
    expect(earlier.status).toBe(409);
    expect(await earlier.json()).toMatchObject({
      error: "conflict",
      errorDescription: expect.stringContaining("请刷新后确认"),
    });
    expect(await ws.list()).toMatchObject([{ id, status: "pending" }]);
    expect(ws.mailedToken()).not.toBe(token);
    expect((await ws.accept(ws.mailedToken())).status).toBe(200);
  });

  it("revokes a pending invitation and refuses both acceptance and resend", async () => {
    const ws = await setupWorkspace();
    const { id, token } = await ws.pendingInvitation();
    const revoked = await ws.revoke(id);
    expect(revoked.status).toBe(200);
    expect(await revoked.json()).toMatchObject({ revoked: true, invitationId: id });
    expect((await ws.accept(token)).status).toBe(409);
    expect((await ws.resend(id)).status).toBe(409);
    expect(await ws.list()).toMatchObject([
      { id, status: "revoked", revokedAt: expect.any(String), acceptedAt: null },
    ]);
    expect(ws.sink.sent).toHaveLength(1);
    expect(await ws.grants()).toEqual([]);
  });

  it("directs expired recipients to re-invitation on every visit and accepts the new link", async () => {
    const ws = await setupWorkspace();
    const { id, token } = await ws.pendingInvitation();
    await baseEnv.DB.prepare(`UPDATE "cidTenantAdminInvitation" SET "expiresAt" = ? WHERE "id" = ?`)
      .bind(new Date(Date.now() - 60_000).toISOString(), id)
      .run();
    expect(await ws.list()).toMatchObject([{ id, status: "expired" }]);
    const resend = await ws.resend(id);
    expect(resend.status).toBe(409);
    expect(await resend.json()).toMatchObject({ errorDescription: expect.stringContaining("重新邀请") });
    expect((await ws.revoke(id)).status).toBe(409);
    // First visit persists expiry; later visits must give the same recovery instruction.
    for (let visit = 0; visit < 2; visit++) {
      const expired = await ws.accept(token);
      expect(expired.status).toBe(409);
      expect(await expired.json()).toMatchObject({
        errorDescription: expect.stringContaining("请联系管理员重新邀请"),
      });
    }
    const stored = await baseEnv.DB.prepare(
      `SELECT "status", "activeKey", "acceptedAt" FROM "cidTenantAdminInvitation" WHERE "id" = ?`,
    )
      .bind(id)
      .first();
    expect(stored).toEqual({ status: "expired", activeKey: null, acceptedAt: null });
    expect(ws.sink.sent).toHaveLength(1);
    expect(await ws.grants()).toEqual([]);
    expect((await ws.create(ws.invitee.email)).status).toBe(200);
    expect(await ws.list()).toMatchObject([{ id, status: "pending" }]);
    expect((await ws.accept(token)).status).toBe(404);
    expect((await ws.accept(ws.mailedToken())).status).toBe(200);
    expect(await ws.grants()).toEqual([ws.expectedGrant]);
  });

  it("commits exactly one outcome when acceptance races revocation", async () => {
    const ws = await setupWorkspace();
    const { id, token } = await ws.pendingInvitation();
    const [accept, revoke] = await Promise.all([ws.accept(token), ws.revoke(id)]);
    expect([accept.status, revoke.status].sort()).toEqual([200, 409]);
    const accepted = accept.status === 200;
    expect(await ws.list()).toMatchObject([
      {
        id,
        status: accepted ? "accepted" : "revoked",
        acceptedAt: accepted ? expect.any(String) : null,
        revokedAt: accepted ? null : expect.any(String),
      },
    ]);
    expect(await ws.grants()).toEqual(accepted ? [ws.expectedGrant] : []);
  });
});

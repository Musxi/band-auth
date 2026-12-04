import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = dirname(testDir);
const repoRoot = dirname(dirname(pkgRoot));

const portalRequire = createRequire(join(repoRoot, "apps", "portal", "package.json"));
const pkgRequire = createRequire(join(pkgRoot, "package.json"));
function loadReactDep(id) {
  try {
    return pkgRequire(id);
  } catch {
    return portalRequire(id);
  }
}

const React = loadReactDep("react");
const { renderToStaticMarkup } = loadReactDep("react-dom/server");

const sdk = await import("../dist/index.js");
const adminSdk = await import("../dist/admin/index.js");

const {
  BandAuthError,
  BandAuthProvider,
  createBandAuthClient,
} = sdk;

const {
  ApiKeysManagement,
  AuditLogViewer,
  BandAuthAdminConsole,
  CreateUserDialog,
  InvitationsManagement,
  InviteUserDialog,
  OrganizationsManagement,
  RolesPermissions,
  SessionsManagement,
  SsoScimPortal,
  TeamsManagement,
  UserDetailSheet,
  UsersManagement,
  WebhooksManagement,
  buildAuditLogsCsv,
  buildAuditLogsJson,
  createAdminClient,
  escapeCsvCell,
  isStepUpRequiredError,
  mapAdminErrorMessage,
} = adminSdk;

const sampleUsers = [
  {
    id: "usr_1",
    sub: "sub_pair_1",
    name: "Alice",
    email: "alice@example.com",
    emailVerified: true,
    role: "user",
    banned: false,
    lifecycleStatus: "active",
    activeSessions: 2,
    createdAt: "2026-01-01T00:00:00Z",
  },
  {
    id: "usr_2",
    sub: "sub_pair_2",
    name: "Bob",
    email: "bob@example.com",
    emailVerified: false,
    role: "user",
    banned: true,
    banReason: "abuse",
    lifecycleStatus: "banned",
    activeSessions: 0,
    createdAt: "2026-01-02T00:00:00Z",
  },
];

const sampleLogs = [
  {
    id: "aud_1",
    actorId: "usr_admin",
    actorRole: "super_admin",
    action: "user.global.ban",
    tenantId: "ten_1",
    siteId: null,
    targetType: "user",
    targetId: "usr_2",
    result: "success",
    reason: "=cmd|'/C calc'!A0",
    targetSnapshot: { banned: true },
    createdAt: "2026-01-03T00:00:00Z",
  },
];

const noopFetch = async () =>
  new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });

test("admin 子路径导出完整性与 gzip 体积门禁 (<= 90 KB)", () => {
  for (const name of [
    "BandAuthAdminConsole",
    "UsersManagement",
    "UserDetailSheet",
    "CreateUserDialog",
    "InviteUserDialog",
    "RolesPermissions",
    "OrganizationsManagement",
    "TeamsManagement",
    "InvitationsManagement",
    "ApiKeysManagement",
    "SsoScimPortal",
    "SessionsManagement",
    "AuditLogViewer",
    "WebhooksManagement",
    "createAdminClient",
    "useAdminClient",
    "useAdminLocalization",
    "resolveAdminLocalization",
    "escapeCsvCell",
    "buildAuditLogsCsv",
    "buildAuditLogsJson",
    "mapAdminErrorMessage",
    "isStepUpRequiredError",
    "useStepUpRunner",
  ]) {
    assert.ok(adminSdk[name], `缺少导出 ${name}`);
  }

  const distAdminFile = join(pkgRoot, "dist", "admin", "index.js");
  assert.ok(existsSync(distAdminFile), "dist/admin/index.js 必须存在");
  const gzipSize = gzipSync(readFileSync(distAdminFile)).byteLength;
  assert.ok(gzipSize <= 90 * 1024, `dist/admin/index.js gzip 体积 ${gzipSize} 超过 90 KB 上限`);
});

test("console vs widget 双传输层路径映射、impersonate 严格隔离与 401 token 续签重试", async () => {
  // 1. console 传输层
  const consoleCalls = [];
  const consoleClient = createAdminClient({
    transport: { kind: "console", baseUrl: "https://auth.example.com" },
    fetch: async (url, init) => {
      consoleCalls.push({ url: String(url), method: init?.method, credentials: init?.credentials });
      if (String(url).includes("/platform/admin/impersonate")) {
        return new Response(
          JSON.stringify({
            ok: true,
            impersonating: {
              sessionId: "sess_imp",
              impersonatedBy: "usr_admin",
              targetUser: { id: "usr_1", email: "alice@example.com", name: "Alice" },
              expiresAt: "2026-01-01T01:00:00Z",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ users: sampleUsers, total: 2 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    },
  });

  assert.equal(consoleClient.transportKind, "console");
  assert.equal(consoleClient.canImpersonate, true);
  const consoleUsers = await consoleClient.listUsers({ q: "alice" });
  assert.equal(consoleUsers.total, 2);
  assert.ok(consoleCalls[0].url.endsWith("/platform/users?q=alice"));
  assert.equal(consoleCalls[0].credentials, "include");

  const impRes = await consoleClient.impersonateUser({
    targetUserId: "usr_1",
    reason: "support check",
    totpCode: "123456",
  });
  assert.equal(impRes.ok, true);
  assert.ok(consoleCalls[1].url.endsWith("/platform/admin/impersonate"));

  // 2. widget 传输层：401 widget_token_expired 自动续签重试 1 次 + 禁止 impersonate
  let tokenReads = 0;
  const widgetCalls = [];
  const widgetClient = createAdminClient({
    transport: {
      kind: "widget",
      baseUrl: "https://auth.example.com/t/acme",
      getToken: async () => {
        tokenReads += 1;
        return tokenReads === 1 ? "expired_tok_1" : "fresh_tok_2";
      },
    },
    fetch: async (url, init) => {
      const auth = new Headers(init?.headers).get("authorization");
      widgetCalls.push({ url: String(url), auth, credentials: init?.credentials });
      if (auth === "Bearer expired_tok_1") {
        return new Response(
          JSON.stringify({
            error: "widget_token_expired",
            code: "widget_token_expired",
            message: "Widget 访问令牌已过期",
          }),
          { status: 401, headers: { "content-type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          users: [{ sub: "sub_pair_1", name: "Alice", email: "alice@example.com", banned: false }],
          total: 1,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    },
  });

  assert.equal(widgetClient.transportKind, "widget");
  assert.equal(widgetClient.canImpersonate, false);

  const widgetUsers = await widgetClient.listUsers({ q: "alice" });
  assert.equal(tokenReads, 2, "401 widget_token_expired 应自动触发第二次 getToken()");
  assert.equal(widgetCalls.length, 2);
  assert.equal(widgetCalls[0].auth, "Bearer expired_tok_1");
  assert.equal(widgetCalls[1].auth, "Bearer fresh_tok_2");
  assert.equal(widgetCalls[0].url, "https://auth.example.com/t/acme/platform/widgets/api/users?q=alice");
  assert.equal(widgetCalls[0].credentials, undefined);
  assert.equal(widgetUsers.users[0].id, "sub_pair_1");

  const callsBeforeImpersonate = widgetCalls.length;
  await assert.rejects(
    () => widgetClient.impersonateUser({ targetUserId: "sub_pair_1", reason: "forbidden" }),
    (err) => err instanceof BandAuthError && err.status === 403 && err.code === "forbidden",
  );
  await assert.rejects(
    () => widgetClient.stopImpersonating(),
    (err) => err instanceof BandAuthError && err.status === 403 && err.code === "forbidden",
  );
  assert.equal(widgetCalls.length, callsBeforeImpersonate, "widget 模式禁止发出任何 impersonate 网络请求");
});

test("Step-Up 与错误码映射正确工作", () => {
  const stepUpErr = new BandAuthError({
    status: 403,
    code: "step_up_required",
    error: "step_up_required",
    message: "需要 TOTP",
  });
  assert.equal(isStepUpRequiredError(stepUpErr), true);
  assert.ok(mapAdminErrorMessage(stepUpErr, "zh-CN").includes("Step-Up"));
});

test("CSV 导出严格防御公式注入 (= + - @ \\t \\r)", () => {
  assert.equal(escapeCsvCell("=SUM(A1:A2)"), `"'=SUM(A1:A2)"`);
  assert.equal(escapeCsvCell("+cmd|' /C calc'!A0"), `"'+cmd|' /C calc'!A0"`);
  assert.equal(escapeCsvCell("-2+3"), `"'-2+3"`);
  assert.equal(escapeCsvCell("@evil"), `"'@evil"`);
  assert.equal(escapeCsvCell("\t123"), `"'\t123"`);
  assert.equal(escapeCsvCell("\r123"), `"'\r123"`);
  assert.equal(escapeCsvCell("  =1+1"), `"'  =1+1"`);
  assert.equal(escapeCsvCell('normal "quoted"'), `"normal ""quoted"""`);

  const csv = buildAuditLogsCsv(sampleLogs);
  assert.ok(csv.startsWith("\uFEFF"), "CSV 应包含 UTF-8 BOM");
  assert.ok(csv.includes(`"'=cmd|'/C calc'!A0"`), "危险 reason 单元格必须被单引号前缀转义");

  const json = buildAuditLogsJson(sampleLogs);
  assert.equal(JSON.parse(json)[0].id, "aud_1");
});

test("console 模式与 widget 模式下 UI 组件 SSR 渲染及 impersonate 按钮可见性边界", () => {
  const consoleTransport = { kind: "console", baseUrl: "https://auth.example.com" };
  const widgetTransport = {
    kind: "widget",
    baseUrl: "https://auth.example.com/t/acme",
    getToken: async () => "widget_tok",
  };

  const consoleClient = createBandAuthClient({ transport: consoleTransport, fetch: noopFetch });
  const widgetClient = createBandAuthClient({ transport: widgetTransport, fetch: noopFetch });

  const consoleHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client: consoleClient,
        transport: consoleTransport,
        autoLoad: false,
        initialSession: {
          session: { id: "s1", userId: "u1", expiresAt: "2027-01-01T00:00:00Z" },
          user: { id: "u1", email: "admin@example.com", name: "Admin" },
        },
      },
      React.createElement(BandAuthAdminConsole, { tenantId: "ten_1", siteId: "site_1", organizationId: "org_1" }),
      React.createElement(UsersManagement, { initialUsers: sampleUsers }),
      React.createElement(UserDetailSheet, {
        user: sampleUsers[0],
        open: true,
        onOpenChange: () => {},
      }),
      React.createElement(CreateUserDialog, { open: true, onOpenChange: () => {} }),
      React.createElement(InviteUserDialog, { open: true, onOpenChange: () => {} }),
      React.createElement(RolesPermissions, { organizationId: "org_1", siteId: "site_1" }),
      React.createElement(OrganizationsManagement, {
        initialOrganizations: [{ id: "org_1", name: "Acme Org", slug: "acme-org", createdAt: "2026-01-01T00:00:00Z" }],
      }),
      React.createElement(TeamsManagement, {
        organizationId: "org_1",
        initialTeams: [{ id: "team_1", name: "Platform", organizationId: "org_1", createdAt: "2026-01-01T00:00:00Z" }],
      }),
      React.createElement(InvitationsManagement, {
        organizationId: "org_1",
        initialInvitations: [],
      }),
      React.createElement(ApiKeysManagement, { initialKeys: [] }),
      React.createElement(SsoScimPortal, { tenantId: "ten_1" }),
      React.createElement(SessionsManagement, { initialSessions: [] }),
      React.createElement(AuditLogViewer, { initialLogs: sampleLogs }),
      React.createElement(WebhooksManagement, { tenantId: "ten_1", initialWebhooks: [] }),
    ),
  );

  assert.ok(consoleHtml.includes("嵌入管理控制台"));
  assert.ok(consoleHtml.includes("data-admin-impersonate-btn"), "console 模式应渲染模拟登录按钮");
  assert.ok(consoleHtml.includes("模拟登录"));
  assert.ok(consoleHtml.includes("Acme Org"));
  assert.ok(consoleHtml.includes("user.global.ban"));

  const widgetHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client: widgetClient,
        transport: widgetTransport,
        autoLoad: false,
        initialSession: null,
      },
      React.createElement(BandAuthAdminConsole, { organizationId: "org_1" }),
      React.createElement(UsersManagement, { initialUsers: sampleUsers, allowImpersonate: true }),
      React.createElement(UserDetailSheet, {
        user: sampleUsers[0],
        open: true,
        onOpenChange: () => {},
        allowImpersonate: true,
      }),
    ),
  );

  assert.ok(widgetHtml.includes('data-transport="widget"'));
  assert.ok(!widgetHtml.includes("data-admin-impersonate-btn"), "widget 模式严禁渲染 impersonate 按钮");
  assert.ok(!widgetHtml.includes("模拟登录"), "widget 模式严禁出现模拟登录按钮文案");
});

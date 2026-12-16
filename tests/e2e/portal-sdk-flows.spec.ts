import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const RP_URL = `http://127.0.0.1:${process.env.E2E_RP_PORT || 8788}`;
const SUPER_EMAIL = process.env.E2E_M6_PORTAL_SUPER_EMAIL || "m6-portal-super@example.com";
const PASSWORD = process.env.E2E_USER_PASSWORD || "AdminPass#2026!";

const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

function computeTotp(secret: string, timeMs = Date.now()): string {
  const cleaned = secret.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32.indexOf(ch);
    if (idx === -1) throw new Error(`invalid base32 char: ${ch}`);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const counter = Math.floor(timeMs / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  buf.writeUInt32BE(counter >>> 0, 4);
  const hmac = createHmac("sha1", Buffer.from(bytes)).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  return errors;
}

async function assertNoHorizontalOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `${label} 存在横向溢出 (scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth})`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

async function signInAtPath(page: Page, loginPath: string, email: string, password = PASSWORD) {
  await page.goto(`${IDP_URL}${loginPath}`);
  await expect(page.getByLabel("邮箱")).toBeVisible();
  await page.getByLabel("邮箱").fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL((u) => !u.pathname.endsWith("/login"));
}

async function ensureAdminWith2fa(page: Page): Promise<string> {
  await signInAtPath(page, "/login", SUPER_EMAIL);
  await page.goto(`${IDP_URL}/admin/`);
  const me = await page.evaluate(async () => {
    const res = await fetch("/platform/me", { credentials: "include" });
    return res.json();
  });
  if (me?.security?.twoFactorEnabled) {
    return "";
  }
  const setup = await page.evaluate(async () => {
    const res = await fetch("/platform/admin/2fa/setup", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    return res.json();
  });
  const secret = String(setup.secret ?? "");
  expect(secret.length).toBeGreaterThanOrEqual(16);
  const verifyStatus = await page.evaluate(async (code) => {
    const res = await fetch("/platform/admin/2fa/verify", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    return res.status;
  }, computeTotp(secret));
  expect(verifyStatus).toBe(200);
  return secret;
}

async function registerAndVerifyPoolUser(
  page: Page,
  request: APIRequestContext,
  poolPrefix: string,
  email: string,
  name: string,
  password = "PoolUserPass#2026!",
) {
  await page.goto(`${IDP_URL}${poolPrefix}/sign-up`);
  await page.getByLabel("显示名称").fill(name);
  await page.getByLabel("邮箱").fill(email);
  await page.getByLabel(/密码（8–128 位）/).fill(password);
  await page.getByLabel("确认密码").fill(password);
  await page.getByRole("button", { name: "创建账号" }).click();

  let verifyUrl = "";
  await expect
    .poll(
      async () => {
        const res = await request.get(`${RP_URL}/mock-mail/messages?to=${encodeURIComponent(email)}`);
        if (!res.ok()) return false;
        const body = (await res.json()) as { messages: Array<{ text: string }> };
        const latest = body.messages[body.messages.length - 1];
        const m = latest?.text?.match(/https?:\/\/[^\s]+/);
        if (m) {
          verifyUrl = m[0];
          return true;
        }
        return false;
      },
      { timeout: 10_000 },
    )
    .toBe(true);

  await page.goto(verifyUrl);
  await signInAtPath(page, `${poolPrefix}/login`, email, password);
}

test.describe.serial("M3-M6 门户全链路 E2E（白标与池能力隔离、账户中心原子卡片、组织与动态角色、RFC 8628 设备码）", () => {
  let slugFull = "";
  let slugRestricted = "";
  let ownerEmail = "";
  let memberEmail = "";
  let customAccountClientId = "";
  let embeddedAccountClientId = "";
  const userPassword = "PoolUserPass#2026!";

  test("M6-E2E-01: 门户白标品牌隔离与用户池能力开关（organization / apiKey / deviceAuthorization）生效", async ({
    page,
    request,
  }) => {
    const errors = trackPageErrors(page);
    await page.setExtraHTTPHeaders({ "cf-connecting-ip": "198.51.100.161" });
    await page.setViewportSize({ width: 1280, height: 800 });

    const adminSecret = await ensureAdminWith2fa(page);
    const stamp = Date.now().toString(36);
    slugFull = `m6-full-${stamp}`;
    slugRestricted = `m6-min-${stamp}`;

    const setupResult = await page.evaluate(
      async ({ slugA, slugB, code, rpOrigin }) => {
        const headers = { "Content-Type": "application/json" };
        const createTenant = async (name: string, slug: string) => {
          const r = await fetch("/platform/tenants", {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({ name, slug }),
          });
          return r.json();
        };
        const a = await createTenant("星河协同租户", slugA);
        const b = await createTenant("极简隔离租户", slugB);

        await fetch(`/platform/pools/${a.defaultPool.id}`, {
          method: "PATCH",
          credentials: "include",
          headers,
          body: JSON.stringify({
            signupEnabled: true,
            branding: { brandName: "星河身份空间", primaryColor: "#0f766e" },
          }),
        });
        await fetch(`/platform/pools/${b.defaultPool.id}`, {
          method: "PATCH",
          credentials: "include",
          headers,
          body: JSON.stringify({
            signupEnabled: true,
            branding: { brandName: "极简租户门户", primaryColor: "#1d4ed8" },
          }),
        });

        const capA = await fetch(`/platform/pools/${a.defaultPool.id}/capabilities`, {
          method: "PUT",
          credentials: "include",
          headers,
          body: JSON.stringify({
            capabilities: {
              organization: true,
              apiKey: true,
              deviceAuthorization: true,
              passkey: true,
              emailOtp: true,
            },
            ...(code ? { totpCode: code } : {}),
          }),
        });
        const capB = await fetch(`/platform/pools/${b.defaultPool.id}/capabilities`, {
          method: "PUT",
          credentials: "include",
          headers,
          body: JSON.stringify({
            capabilities: {
              organization: false,
              apiKey: false,
              deviceAuthorization: false,
            },
            ...(code ? { totpCode: code } : {}),
          }),
        });
        const createUiSite = async (displayName: string, accountUiMode: "custom" | "embedded") => {
          const sRes = await fetch("/platform/sites", {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              tenantId: a.tenant.id,
              poolId: a.defaultPool.id,
              displayName,
              redirectUris: [`https://${slugA}.example.test/callback`],
              allowedCorsOrigins: [rpOrigin],
              accountUiMode,
              customAccountUrl: `${rpOrigin}/`,
              siteUrl: rpOrigin,
            }),
          });
          const sData = await sRes.json();
          return { status: sRes.status, clientId: String(sData?.credentials?.clientId ?? "") };
        };
        const customSite = await createUiSite("自定义账号中心站点", "custom");
        const embeddedSite = await createUiSite("内嵌账号中心站点", "embedded");
        return {
          capA: capA.status,
          capB: capB.status,
          customSite,
          embeddedSite,
        };
      },
      {
        slugA: slugFull,
        slugB: slugRestricted,
        code: adminSecret ? computeTotp(adminSecret) : "",
        rpOrigin: RP_URL,
      },
    );

    expect(setupResult.capA).toBe(200);
    expect(setupResult.capB).toBe(200);
    expect(setupResult.customSite.status).toBe(201);
    expect(setupResult.embeddedSite.status).toBe(201);
    customAccountClientId = setupResult.customSite.clientId;
    embeddedAccountClientId = setupResult.embeddedSite.clientId;
    expect(customAccountClientId).toBeTruthy();
    expect(embeddedAccountClientId).toBeTruthy();

    // 验证两租户登录页呈现各自白标品牌名，互不串租户
    await page.goto(`${IDP_URL}/t/${slugFull}/login`);
    await expect(page.getByText("星河身份空间").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, "租户 A 白标登录页");

    await page.goto(`${IDP_URL}/t/${slugRestricted}/login`);
    await expect(page.getByText("极简租户门户").first()).toBeVisible();

    // 验证租户 B 禁用设备码与组织能力后端点精确返回 404
    const disabledDeviceRes = await request.post(`${IDP_URL}/t/${slugRestricted}/device/code`, {
      data: { client_id: "cli-test" },
    });
    expect(disabledDeviceRes.status()).toBe(404);
    const disabledOrgRes = await request.get(`${IDP_URL}/t/${slugRestricted}/organization/list`);
    expect(disabledOrgRes.status()).toBe(404);

    expect(errors).toEqual([]);
  });

  test("M6-E2E-02: 账户中心全原子卡片（资料、安全/改密/2FA、设备会话、个人 API Key、冷静期注销与撤销）", async ({
    browser,
    request,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      extraHTTPHeaders: { "cf-connecting-ip": "198.51.100.162" },
    });
    const page = await context.newPage();
    const errors = trackPageErrors(page);

    try {
      ownerEmail = `m6-owner-${Date.now().toString(36)}@example.com`;
      await registerAndVerifyPoolUser(page, request, `/t/${slugFull}`, ownerEmail, "星河负责人", userPassword);

      await page.goto(`${IDP_URL}/t/${slugFull}/account`);
      await expect(page.getByText("账号与安全中心").first()).toBeVisible();
      await assertNoHorizontalOverflow(page, "M6 账户中心桌面端");

      // 1. 资料卡片：修改显示名称
      await page.getByLabel("显示名称").fill("星河负责人（已更新）");
      await page.getByRole("button", { name: "保存资料" }).click();
      await expect(page.getByText("个人资料已更新")).toBeVisible();

      // 2. 安全设置：修改密码 + 启用 2FA + 虚拟认证器添加 Passkey（兜底路径预期提示禁用或正常卡片展示）
      await page.getByRole("button", { name: "安全设置" }).click();
      await expect(page.getByText("修改密码")).toBeVisible();
      await expect(page.getByText("双因素认证（TOTP 2FA）")).toBeVisible();
      await page.getByPlaceholder("当前密码").fill(userPassword);
      await page.getByPlaceholder("新密码（8–128 位）").fill("PoolUserNew#2026!");
      await page.getByPlaceholder("确认新密码").fill("PoolUserNew#2026!");
      await page.getByRole("button", { name: "更新密码" }).click();
      await expect(page.getByText(/密码修改成功/)).toBeVisible();

      await page.getByRole("button", { name: "启用 TOTP 2FA" }).click();
      await expect(page.getByPlaceholder("输入 6 位动态验证码激活")).toBeVisible();
      const secretText = await page.getByText(/密钥：/).textContent();
      const totpSecret = secretText?.match(/密钥：\s*([A-Z2-7=]+)/)?.[1] ?? "";
      expect(totpSecret.length).toBeGreaterThanOrEqual(16);
      await page.getByPlaceholder("输入 6 位动态验证码激活").fill(computeTotp(totpSecret));
      await page.getByRole("button", { name: "确认激活 2FA" }).click();
      await expect(page.getByText("已开启 TOTP 双因素认证")).toBeVisible();
      await expect(page.getByRole("heading", { name: "恢复备份码" })).toBeVisible();
      await page.getByRole("button", { name: "关闭", exact: true }).click();
      await expect(page.locator("[data-band-auth-two-factor-card]").getByText("已启用", { exact: true })).toBeVisible();

      // 关闭 2FA 闭环验证（同时避免后续用例密码登录被二次校验拦截）
      await page.getByPlaceholder("输入当前 6 位 TOTP 码关闭").fill(computeTotp(totpSecret));
      await page.getByRole("button", { name: "关闭 2FA" }).click();
      await expect(page.getByText("已关闭 TOTP 双因素认证")).toBeVisible();
      await expect(page.locator("[data-band-auth-two-factor-card]").getByText("未启用", { exact: true })).toBeVisible();

      // 3. 设备与授权卡片
      await page.getByRole("button", { name: "设备与授权" }).click();
      await expect(page.getByText(/活跃会话/).first()).toBeVisible();
      await expect(page.getByText(/已授权应用/).first()).toBeVisible();

      // 4. API Keys 卡片：创建并展示一次性明文密钥，再删除清理
      await page.getByRole("button", { name: "API Keys" }).click();
      await expect(page.getByText("个人 API Keys")).toBeVisible();
      await page.getByPlaceholder("密钥名称（如 CLI Token）").fill("E2E Personal CLI");
      await page.getByRole("button", { name: "创建 API Key" }).click();
      await expect(page.getByText(/请立即复制完整密钥/)).toBeVisible();
      await expect(page.getByText("E2E Personal CLI")).toBeVisible();
      await page.locator("[data-band-auth-api-keys-card]").getByRole("button", { name: "删除" }).first().click();
      await expect(page.getByText("E2E Personal CLI")).toHaveCount(0);
      await expect(page.getByText("暂无个人 API Key。")).toBeVisible();

      // 5. 账号注销卡片：申请进入冷静期并立即撤销
      await page.getByRole("button", { name: "账号注销" }).click();
      await page.getByPlaceholder("注销原因（可选）").fill("M6 E2E 冷静期验证");
      await page.getByPlaceholder(/输入当前密码确认/).fill("PoolUserNew#2026!");
      await page.getByRole("button", { name: "申请注销账号" }).click();
      await expect(page.getByRole("button", { name: "撤销注销申请" })).toBeVisible();
      await page.getByRole("button", { name: "撤销注销申请" }).click();
      await expect(page.getByRole("button", { name: "申请注销账号" })).toBeVisible();

      // 移动端 375x812 验证页面可交互与卡片可见
      await page.setViewportSize({ width: 375, height: 812 });
      await expect(page.getByText("账号与安全中心").first()).toBeVisible();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("M6-E2E-03: 组织创建 -> 邀请成员 -> 接受邀请 -> 动态角色权限创建与权限拦截生效", async ({
    browser,
    request,
  }) => {
    const ownerCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      extraHTTPHeaders: { "cf-connecting-ip": "198.51.100.163" },
    });
    const memberCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      extraHTTPHeaders: { "cf-connecting-ip": "198.51.100.164" },
    });
    const ownerPage = await ownerCtx.newPage();
    const memberPage = await memberCtx.newPage();
    const ownerErrors = trackPageErrors(ownerPage);
    const memberErrors = trackPageErrors(memberPage);

    try {
      const prefix = `/t/${slugFull}`;
      await signInAtPath(ownerPage, `${prefix}/login`, ownerEmail, "PoolUserNew#2026!");

      // 1. 负责人打开 /organization 通过 UI 创建组织
      await ownerPage.goto(`${IDP_URL}${prefix}/organization`);
      await expect(ownerPage.getByRole("heading", { name: "组织管理", level: 1 })).toBeVisible();
      await ownerPage.getByRole("button", { name: /创建组织/ }).first().click();
      const orgSlug = `m6-org-${Date.now().toString(36)}`;
      await ownerPage.locator("#band-auth-create-org-name").fill("星河研发中心");
      await ownerPage.locator("#band-auth-create-org-slug").fill(orgSlug);
      await ownerPage.getByRole("dialog").locator('button[type="submit"]').click();
      await expect(ownerPage.getByText("星河研发中心").first()).toBeVisible();

      // 2. 注册受邀成员账号
      memberEmail = `m6-member-${Date.now().toString(36)}@example.com`;
      await registerAndVerifyPoolUser(memberPage, request, prefix, memberEmail, "星河协作者", userPassword);

      // 3. 负责人通过组织 API / 视图创建只读动态角色与编辑动态角色并向成员发出邀请
      const inviteAndRoleRes = await ownerPage.evaluate(
        async ({ pfx, targetEmail }) => {
          const headers = { "Content-Type": "application/json" };
          const list = await (await fetch(`${pfx}/organization/list`, { credentials: "include" })).json();
          const orgId = Array.isArray(list) ? list[0]?.id : "";
          if (!orgId) throw new Error("missing orgId");

          const viewerRole = await fetch(`${pfx}/organization/create-role`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              organizationId: orgId,
              role: "e2e_viewer",
              permission: { invitation: ["create"] },
            }),
          });
          const editorRole = await fetch(`${pfx}/organization/create-role`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              organizationId: orgId,
              role: "e2e_editor",
              permission: { organization: ["update"] },
            }),
          });
          const inviteRes = await fetch(`${pfx}/organization/invite-member`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              organizationId: orgId,
              email: targetEmail,
              role: "e2e_viewer",
            }),
          });
          const invitation = await inviteRes.json();
          return {
            orgId,
            viewerStatus: viewerRole.status,
            editorStatus: editorRole.status,
            inviteStatus: inviteRes.status,
            invitationId: invitation?.id ?? "",
          };
        },
        { pfx: prefix, targetEmail: memberEmail },
      );

      expect(inviteAndRoleRes.viewerStatus).toBe(200);
      expect(inviteAndRoleRes.editorStatus).toBe(200);
      expect(inviteAndRoleRes.inviteStatus).toBe(200);
      expect(inviteAndRoleRes.invitationId).toBeTruthy();

      // 4. 先退出登录验证 /accept-invitation?id=... 未登录跳转 /login?return_to=... 登录后回跳闭环，再点击「接受邀请」
      await memberCtx.clearCookies();
      await memberPage.goto(
        `${IDP_URL}${prefix}/accept-invitation?id=${encodeURIComponent(inviteAndRoleRes.invitationId)}`,
      );
      await expect(memberPage.getByRole("button", { name: "登录后处理邀请" })).toBeVisible();
      await memberPage.getByRole("button", { name: "登录后处理邀请" }).click();
      await memberPage.waitForURL((u) => u.pathname.endsWith("/login"));
      const inviteLoginUrl = new URL(memberPage.url());
      expect(inviteLoginUrl.searchParams.get("return_to")).toContain(`/accept-invitation?id=${inviteAndRoleRes.invitationId}`);
      await memberPage.getByLabel("邮箱").fill(memberEmail);
      await memberPage.locator('input[type="password"]').first().fill(userPassword);
      await memberPage.getByRole("button", { name: "登录", exact: true }).click();
      await memberPage.waitForURL((u) => u.pathname.endsWith("/accept-invitation"));
      await expect(memberPage.getByRole("button", { name: "接受邀请" })).toBeVisible();
      await memberPage.getByRole("button", { name: "接受邀请" }).click();
      await expect(memberPage.getByText(/已接受|加入/)).toBeVisible();
      await memberPage.waitForURL((u) => u.pathname.endsWith("/organization"));

      // 5. 校验动态角色权限拦截生效：e2e_viewer 尝试 organization:update 被拒（has-permission=false 且 update 返 403）
      const viewerCheck = await memberPage.evaluate(
        async ({ pfx, orgId }) => {
          const headers = { "Content-Type": "application/json" };
          await fetch(`${pfx}/organization/set-active`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({ organizationId: orgId }),
          });
          const permRes = await fetch(`${pfx}/organization/has-permission`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({ permissions: { organization: ["update"] } }),
          });
          const permData = await permRes.json();
          const updateRes = await fetch(`${pfx}/organization/update`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({ organizationId: orgId, data: { name: "非法越权改名" } }),
          });
          return { hasPerm: Boolean(permData?.success), updateStatus: updateRes.status };
        },
        { pfx: prefix, orgId: inviteAndRoleRes.orgId },
      );
      expect(viewerCheck.hasPerm).toBe(false);
      expect([401, 403]).toContain(viewerCheck.updateStatus);

      // 6. 负责人将成员提升为 e2e_editor 后，再次校验权限通过且改名成功
      const promoted = await ownerPage.evaluate(
        async ({ pfx, orgId, targetEmail }) => {
          const full = await (
            await fetch(`${pfx}/organization/get-full-organization?organizationId=${encodeURIComponent(orgId)}`, {
              credentials: "include",
            })
          ).json();
          const target = (full?.members ?? []).find(
            (m: { user?: { email?: string } }) => m.user?.email === targetEmail,
          );
          if (!target?.id) throw new Error("member not found");
          const res = await fetch(`${pfx}/organization/update-member-role`, {
            method: "POST",
            credentials: "include",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ organizationId: orgId, memberId: target.id, role: "e2e_editor" }),
          });
          return res.status;
        },
        { pfx: prefix, orgId: inviteAndRoleRes.orgId, targetEmail: memberEmail },
      );
      expect(promoted).toBe(200);

      const editorCheck = await memberPage.evaluate(
        async ({ pfx, orgId }) => {
          const headers = { "Content-Type": "application/json" };
          const permRes = await fetch(`${pfx}/organization/has-permission`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({ permissions: { organization: ["update"] } }),
          });
          const permData = await permRes.json();
          const updateRes = await fetch(`${pfx}/organization/update`, {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({ organizationId: orgId, data: { name: "星河研发中心（已授权改名）" } }),
          });
          return { hasPerm: Boolean(permData?.success), updateStatus: updateRes.status };
        },
        { pfx: prefix, orgId: inviteAndRoleRes.orgId },
      );
      expect(editorCheck.hasPerm).toBe(true);
      expect(editorCheck.updateStatus).toBe(200);

      expect(ownerErrors).toEqual([]);
      expect(memberErrors).toEqual([]);
    } finally {
      await ownerCtx.close();
      await memberCtx.close();
    }
  });

  test("M6-E2E-04: RFC 8628 设备码授权页面认领与浏览器一键批准换票闭环", async ({
    browser,
    request,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      extraHTTPHeaders: { "cf-connecting-ip": "198.51.100.165" },
    });
    const page = await context.newPage();
    const errors = trackPageErrors(page);

    try {
      const prefix = `/t/${slugFull}`;
      // 1. CLI 设备发起 /device/code 请求
      const codeRes = await request.post(`${IDP_URL}${prefix}/device/code`, {
        data: { client_id: "m6-cli-device", scope: "openid profile" },
      });
      expect(codeRes.status()).toBe(200);
      const { device_code: deviceCode, user_code: userCode } = (await codeRes.json()) as {
        device_code: string;
        user_code: string;
      };
      expect(deviceCode).toBeTruthy();
      expect(userCode).toBeTruthy();

      // 2. 先在未登录状态下访问 /device?user_code=... 验证跳转 /login?return_to=... 登录成功回跳闭环，再认领并批准
      await page.goto(`${IDP_URL}${prefix}/device?user_code=${encodeURIComponent(userCode)}`);
      await expect(page.getByRole("button", { name: "前往登录并回跳" })).toBeVisible();
      await page.getByRole("button", { name: "前往登录并回跳" }).click();
      await page.waitForURL((u) => u.pathname.endsWith("/login"));
      const deviceLoginUrl = new URL(page.url());
      expect(deviceLoginUrl.searchParams.get("return_to")).toContain(`/device?user_code=${userCode}`);
      await page.getByLabel("邮箱").fill(ownerEmail);
      await page.locator('input[type="password"]').first().fill("PoolUserNew#2026!");
      await page.getByRole("button", { name: "登录", exact: true }).click();
      await page.waitForURL((u) => u.pathname.endsWith("/device"));
      await expect(page.getByRole("heading", { name: "设备授权确认" }).first()).toBeVisible();
      await expect(page.getByRole("button", { name: "同意授权" })).toBeVisible();
      await assertNoHorizontalOverflow(page, "M6 设备码确认页");

      await page.getByRole("button", { name: "同意授权" }).click();
      await expect(page.getByText(/设备授权已通过/)).toBeVisible();

      // 3. CLI 端轮询 /device/token 换票成功
      const tokenRes = await request.post(`${IDP_URL}${prefix}/device/token`, {
        data: {
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
          device_code: deviceCode,
          client_id: "m6-cli-device",
        },
      });
      expect(tokenRes.status()).toBe(200);
      const tokenData = (await tokenRes.json()) as { access_token?: string };
      expect(tokenData.access_token).toBeTruthy();

      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("M6-E2E-05: accountUiMode=custom 登录落地/自动登录/直接访问 /account 跳自定义账号页并保留参数，embedded 保持托管页", async ({
    browser,
    request,
  }) => {
    const prefix = `/t/${slugFull}`;
    const email = `m6-account-redirect-${Date.now().toString(36)}@example.com`;
    const password = "PoolUserPass#2026!";
    const signupContext = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      extraHTTPHeaders: { "cf-connecting-ip": "198.51.100.166" },
    });
    const signupPage = await signupContext.newPage();
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      extraHTTPHeaders: { "cf-connecting-ip": "198.51.100.166" },
    });
    const page = await context.newPage();
    const errors = trackPageErrors(page);

    try {
      await registerAndVerifyPoolUser(signupPage, request, prefix, email, "账号中心分流用户", password);
      await signupPage.waitForURL((u) => u.pathname.endsWith("/account"));
      await signupContext.close();

      // 1. 登录成功落地：携带 client_id 的普通登录（非 OAuth、无 return_to）跳转 customAccountUrl
      await page.goto(`${IDP_URL}${prefix}/login?client_id=${encodeURIComponent(customAccountClientId)}`);
      await expect(page.getByLabel("邮箱")).toBeVisible();
      await page.getByLabel("邮箱").fill(email);
      await page.locator('input[type="password"]').first().fill(password);
      await page.getByRole("button", { name: "登录", exact: true }).click();
      await page.waitForURL(
        (u) =>
          u.origin === RP_URL &&
          u.searchParams.get("client_id") === customAccountClientId,
      );
      await expect(page.getByText("测试用 OIDC Relying Party")).toBeVisible();

      // 2. 自动登录落地：已登录访问登录页同样跳转 customAccountUrl
      await page.goto(`${IDP_URL}${prefix}/login?client_id=${encodeURIComponent(customAccountClientId)}`);
      await page.waitForURL(
        (u) =>
          u.origin === RP_URL &&
          u.searchParams.get("client_id") === customAccountClientId,
      );

      // 3. 直接访问托管 /account：跳转 customAccountUrl 并保留 client_id / return_to / hash
      await page.goto(
        `${IDP_URL}${prefix}/account?client_id=${encodeURIComponent(customAccountClientId)}&return_to=${encodeURIComponent("/dashboard")}#security`,
      );
      await page.waitForURL(
        (u) =>
          u.origin === RP_URL &&
          u.searchParams.get("client_id") === customAccountClientId &&
          u.searchParams.get("return_to") === "/dashboard" &&
          u.hash === "#security",
      );

      // 4. embedded：即使配置了 customAccountUrl 也不自动跳转，直接访问 /account 保持托管账号中心
      await page.goto(`${IDP_URL}${prefix}/account?client_id=${encodeURIComponent(embeddedAccountClientId)}`);
      await expect(page.getByText("账号与安全中心").first()).toBeVisible();
      expect(new URL(page.url()).origin).toBe(IDP_URL);

      // 5. embedded 自动登录落地：保持平台托管 /account
      await page.goto(`${IDP_URL}${prefix}/login?client_id=${encodeURIComponent(embeddedAccountClientId)}`);
      await page.waitForURL(
        (u) => u.origin === IDP_URL && u.pathname === `${prefix}/account`,
      );
      await expect(page.getByText("账号与安全中心").first()).toBeVisible();

      expect(errors).toEqual([]);
    } finally {
      await signupContext.close();
      await context.close();
    }
  });
});

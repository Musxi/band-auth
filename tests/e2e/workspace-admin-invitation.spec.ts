import { expect, test, type APIRequestContext, type Page, type Route } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const RP_URL = `http://127.0.0.1:${process.env.E2E_RP_PORT || 8788}`;
const ADMIN_EMAIL = process.env.E2E_USER_EMAIL || "admin@example.com";
const INVITEE_EMAIL = process.env.E2E_M6_MEMBER_EMAIL || "m6-member@example.com";
const PASSWORD = process.env.E2E_USER_PASSWORD || "AdminPass#2026!";
const ADMIN_IP = "198.51.100.181";
const INVITEE_IP = "198.51.100.182";
const RETURN_URL = `${IDP_URL}/workspace-invitations`;
const ACCEPT_URL = `${IDP_URL}/platform/workspace-invitations/accept`;

async function signInByApi(request: APIRequestContext, email: string, ip: string) {
  const signIn = await request.post("/sign-in/email", {
    headers: { Origin: IDP_URL, "cf-connecting-ip": ip },
    data: { email, password: PASSWORD },
  });
  await expect(signIn).toBeOK();
}

test.beforeEach(async ({ request, page }) => {
  // request 只登录邀请方；受邀人的 page 和 page.request 使用独立的浏览器会话。
  await signInByApi(request, ADMIN_EMAIL, ADMIN_IP);
  await page.setExtraHTTPHeaders({ "cf-connecting-ip": INVITEE_IP });
});

async function createWorkspace(request: APIRequestContext, slug: string) {
  const name = `E2E ${slug}`;
  const workspace = await request.post("/platform/tenants", {
    headers: { Origin: IDP_URL, "cf-connecting-ip": ADMIN_IP },
    data: { name, slug },
  });
  expect(workspace.status()).toBe(201);
  const { tenant }: { tenant: { id: string } } = await workspace.json();
  return { name, tenantId: tenant.id, invitationsPath: `/platform/tenants/${tenant.id}/invitations` };
}

async function readInvitation(request: APIRequestContext, name: string, count: number) {
  // 本地收件箱按投递顺序追加；只读取这个收件人、这个工作空间的第 count 封邮件。
  const mailbox = await request.get(`${RP_URL}/mock-mail/messages`, { params: { to: INVITEE_EMAIL } });
  await expect(mailbox).toBeOK();
  const { messages }: { messages: { subject: string; text: string; html: string }[] } =
    await mailbox.json();
  const mails = messages.filter((message) => message.subject.includes(name));
  expect(mails.length).toBe(count);
  const mail = mails[count - 1];
  const href = mail?.text.match(/https?:\/\/\S+/)?.[0];
  if (!mail || !href) throw new Error("未收到包含工作空间邀请链接的邮件");
  const link = new URL(href);
  expect(link.origin + link.pathname + link.search).toBe(RETURN_URL);
  expect(mail.html.includes(`href="${href}"`)).toBe(true);
  const token = new URLSearchParams(link.hash.slice(1)).get("token");
  if (!token) throw new Error("工作空间邀请邮件缺少令牌");
  return { href, token };
}

async function confirmAction(admin: Page, action: string, confirm: string) {
  await admin.getByRole("button", { name: action, exact: true }).click();
  const dialog = admin.getByRole("alertdialog");
  await expect(dialog).toContainText(INVITEE_EMAIL);
  await dialog.getByRole("button", { name: confirm, exact: true }).click();
  await expect(dialog).toBeHidden();
}

test("工作空间管理员邀请：管理台创建、重发、撤销、重新邀请，未登录打开邮件后登录回跳接受", async ({
  browser,
  request,
  page,
}, testInfo) => {
  const slug = `workspace-invite-${testInfo.repeatEachIndex}-${testInfo.retry}`;
  const { name, tenantId, invitationsPath } = await createWorkspace(request, slug);
  const adminContext = await browser.newContext({
    baseURL: IDP_URL,
    storageState: await request.storageState(),
    extraHTTPHeaders: { "cf-connecting-ip": ADMIN_IP },
  });
  let invitationId: string;
  let latest: Awaited<ReturnType<typeof readInvitation>>;
  try {
    const admin = await adminContext.newPage();
    await admin.goto(`/admin/tenants?tenant=${tenantId}`);
    await admin.getByRole("tab", { name: "管理员邀请" }).click();
    await expect(admin.getByText(`工作空间管理员邀请 · ${name}`)).toBeVisible();
    const row = admin.getByRole("listitem").filter({ hasText: INVITEE_EMAIL });
    await admin.getByLabel("受邀人邮箱").fill(INVITEE_EMAIL);
    const creation = admin.waitForResponse(
      (res) => res.url() === `${IDP_URL}${invitationsPath}` && res.request().method() === "POST",
    );
    await admin.getByRole("button", { name: "发送邀请", exact: true }).click();
    const created = await creation;
    expect(created.status()).toBe(201);
    const { invitation } = await created.json();
    expect(invitation).toMatchObject({ email: INVITEE_EMAIL, role: "tenant_admin", status: "pending" });
    invitationId = invitation.id;
    await expect(row).toContainText("待接受");
    const first = await readInvitation(request, name, 1);

    await confirmAction(admin, `重发邀请给 ${INVITEE_EMAIL}`, "确认重发");
    await expect(admin.getByText(`已向 ${INVITEE_EMAIL} 重发邀请，原链接已失效。`)).toBeVisible();
    await expect(row).toContainText("待接受");
    const resent = await readInvitation(request, name, 2);
    expect(resent.token !== first.token).toBe(true);

    await confirmAction(admin, `撤销对 ${INVITEE_EMAIL} 的邀请`, "确认撤销");
    await expect(row).toContainText("已撤销");
    await confirmAction(admin, `重新邀请 ${INVITEE_EMAIL}`, "确认重新邀请");
    await expect(row).toContainText("待接受");
    latest = await readInvitation(request, name, 3);
    expect(new Set([first.token, resent.token, latest.token]).size).toBe(3);
  } finally {
    await adminContext.close();
  }

  const { href, token } = latest;
  await page.goto(href);
  await expect(page).toHaveURL(`${IDP_URL}/login?return_to=${encodeURIComponent(RETURN_URL)}`);
  await page.getByLabel("邮箱").fill(INVITEE_EMAIL);
  await page.locator('input[type="password"]').fill(PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await expect(page).toHaveURL(RETURN_URL);
  await expect(page.getByText(`当前账号：${INVITEE_EMAIL}`)).toBeVisible();
  const accept = page.getByRole("button", { name: "接受邀请", exact: true });
  await expect(accept).toBeEnabled();
  expect((await page.request.get(invitationsPath)).status()).toBe(403);

  // 对比门户实际提交的令牌与原始邮件，不向浏览器写入令牌或重建回跳链接。
  const acceptance = page.waitForResponse(
    (response) => response.url() === ACCEPT_URL && response.request().method() === "POST",
  );
  await accept.click();
  const accepted = await acceptance;
  expect(accepted.request().postDataJSON().token === token).toBe(true);
  expect(accepted.status()).toBe(200);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  await expect(page.getByText("工作空间管理员权限已生效。")).toBeVisible();

  const me = await page.request.get("/platform/me");
  await expect(me).toBeOK();
  expect(await me.json()).toMatchObject({
    user: { email: INVITEE_EMAIL, emailVerified: true },
    access: {
      effectiveRole: "tenant_admin",
      isPlatformAdmin: false,
      tenantGrants: expect.arrayContaining([
        expect.objectContaining({ tenantId, siteId: null, role: "tenant_admin" }),
      ]),
    },
  });
  await page.goto(`/admin/tenants?tenant=${tenantId}`);
  const listResponse = page.waitForResponse(
    (response) =>
      response.request().method() === "GET" && new URL(response.url()).pathname === invitationsPath,
  );
  await page.getByRole("tab", { name: "管理员邀请" }).click();
  const list = await listResponse;
  expect(list.status()).toBe(200);
  expect(await list.json()).toMatchObject({
    invitations: [{ id: invitationId, email: INVITEE_EMAIL, status: "accepted" }],
  });
  await expect(page.getByText(`工作空间管理员邀请 · ${name}`)).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: INVITEE_EMAIL })).toContainText("已接受");
  await expect(page.getByLabel("受邀人邮箱")).toBeEditable();
});

async function inviteByApi(request: APIRequestContext, slug: string) {
  const { name, invitationsPath } = await createWorkspace(request, slug);
  const created = await request.post(invitationsPath, {
    headers: { Origin: IDP_URL, "cf-connecting-ip": ADMIN_IP },
    data: { email: INVITEE_EMAIL },
  });
  expect(created.status()).toBe(201);
  return { name, ...(await readInvitation(request, name, 1)) };
}

// 请求照常交给本地 IdP 处理，只控制浏览器收到真实响应的时机。
async function holdAcceptance(page: Page, token: string, status: number) {
  let capture!: (route: Route) => void;
  const intercepted = new Promise<Route>((resolve) => {
    capture = resolve;
  });
  await page.route(ACCEPT_URL, capture, { times: 1 });
  await page.getByRole("button", { name: "接受邀请", exact: true }).click();
  const route = await intercepted;
  expect(route.request().postDataJSON().token === token).toBe(true);
  const response = await route.fetch();
  expect(response.status()).toBe(status);
  await expect(page.getByRole("button", { name: "正在确认…" })).toBeDisabled();

  return async () => {
    const delivered = page.waitForResponse((res) => res.request() === route.request());
    await route.fulfill({ response });
    await (await delivered).finished();
    // 让响应处理和 React 渲染完成后再断言，避免在旧响应尚未生效时误通过。
    await page.evaluate(
      () => new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
    );
  };
}

test("工作空间管理员邀请：同标签页换链接清除旧状态，迟到的成功和失败响应不覆盖当前邀请", async ({
  request,
  page,
}, testInfo) => {
  const suffix = `${testInfo.repeatEachIndex}-${testInfo.retry}`;
  const first = await inviteByApi(request, `invite-first-${suffix}`);
  const second = await inviteByApi(request, `invite-second-${suffix}`);
  await signInByApi(page.request, INVITEE_EMAIL, INVITEE_IP);
  await page.goto(first.href);
  await expect(page).toHaveURL(RETURN_URL);
  const documentStart = await page.evaluate(() => performance.timeOrigin);
  const accept = page.getByRole("button", { name: "接受邀请", exact: true });
  const alert = page.getByRole("alert");
  const success = page.getByText("工作空间管理员权限已生效。");

  async function openInSameTab(link: { href: string; token: string }) {
    await page.evaluate((href) => window.location.assign(href), link.href);
    await expect(page).toHaveURL(RETURN_URL);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
    await expect(accept).toBeEnabled();
    await expect(alert).toHaveCount(0);
    await expect(success).toHaveCount(0);
    const saved = await page.evaluate(
      (token) => sessionStorage.getItem("workspace-invitation-token") === token,
      link.token,
    );
    expect(saved).toBe(true);
  }

  // 保持拦截器活跃，否则 Playwright 在一次性路由结束时会放行仍在等待的请求。
  await page.route(ACCEPT_URL, (route) => route.continue());
  const deliverFirst = await holdAcceptance(page, first.token, 200);
  await openInSameTab(second);
  const accepted = page.waitForResponse(ACCEPT_URL);
  await accept.click();
  expect((await accepted).request().postDataJSON().token === second.token).toBe(true);
  const secondHeading = page.getByRole("heading", { name: second.name, exact: true });
  await expect(secondHeading).toBeVisible();
  await deliverFirst();
  await expect(secondHeading).toBeVisible();
  await expect(success).toBeVisible();

  // 两封邀请均已接受。再次打开分别验证旧成功页、已显示的错误和迟到的错误。
  await openInSameTab(first);
  await accept.click();
  await expect(alert).toContainText("已处理");
  await openInSameTab(second);
  const deliverConflict = await holdAcceptance(page, second.token, 409);
  await openInSameTab(first);
  const deliverCurrent = await holdAcceptance(page, first.token, 409);
  await deliverConflict();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("button", { name: "正在确认…" })).toBeDisabled();
  await deliverCurrent();
  await expect(alert).toContainText("已处理");
  await expect(accept).toBeEnabled();
});

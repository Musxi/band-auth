import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Browser, type BrowserContext, type Page } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const RP_ORIGIN = `http://127.0.0.1:${process.env.E2E_RP_PORT || 8788}`;
const MODAL_BASE = `http://localhost:${process.env.E2E_RP_PORT || 8788}/web-modal`;
const PASSWORD = process.env.E2E_USER_PASSWORD || "AdminPass#2026!";

const MODAL_SUPER_EMAIL = "modal-super@example.com";
const MODAL_FLOW_EMAIL = "modal-flow@example.com";
const MODAL_MFA_EMAIL = "modal-mfa@example.com";
const MODAL_PASSKEY_EMAIL = "modal-passkey@example.com";
const P4_USER_EMAIL = "p4-user@example.com";
const ALT_USER_EMAIL = "p5-target@example.com";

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

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  return errors;
}

let ipSeq = 120;
async function newContext(
  browser: Browser,
  viewport: { width: number; height: number } = { width: 1440, height: 900 },
): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport });
  const ip = `198.51.100.${++ipSeq}`;
  await context.route(`${IDP_URL}/**`, async (route) => {
    const headers = { ...route.request().headers(), "cf-connecting-ip": ip };
    await route.continue({ headers });
  });
  return context;
}

function modalHost(page: Page) {
  return page.locator("band-auth-signin-modal").first();
}

function modalDialog(page: Page) {
  return modalHost(page).locator("[role='dialog']");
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

async function hostedSignIn(page: Page, email: string, password = PASSWORD) {
  await page.goto(`${IDP_URL}/login`);
  await expect(page.getByLabel("邮箱", { exact: true })).toBeVisible();
  await page.getByLabel("邮箱", { exact: true }).fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL((u) => u.pathname !== "/login");
}

async function modalSignIn(page: Page, email: string, password = PASSWORD) {
  const dialog = modalDialog(page);
  await expect(dialog.getByLabel("邮箱", { exact: true })).toBeVisible({ timeout: 15_000 });
  await dialog.getByLabel("邮箱", { exact: true }).fill(email);
  await dialog.locator('input[type="password"]').first().fill(password);
  await dialog.getByRole("button", { name: "登录", exact: true }).click();
}

async function waitModalSuccess(page: Page) {
  await page.waitForFunction(() => Boolean((window as unknown as { __modalSuccess?: unknown }).__modalSuccess), null, {
    timeout: 25_000,
  });
}

async function resetModalSuccess(page: Page) {
  await page.evaluate(() => {
    delete (window as unknown as { __modalSuccess?: unknown }).__modalSuccess;
    document.body.removeAttribute("data-modal-success");
  });
}

async function bffSession(page: Page) {
  return page.evaluate(async () => {
    const res = await fetch("/api/auth/session", { credentials: "include" });
    return res.json();
  });
}

async function waitAuthenticated(page: Page) {
  await expect
    .poll(async () => {
      const session = await bffSession(page);
      return session?.authenticated === true && Boolean(session?.session?.sub ?? session?.user?.sub);
    })
    .toBe(true);
}

async function mailMessages(request: APIRequestContext, email: string) {
  const res = await request.get(`${RP_ORIGIN}/mock-mail/messages?to=${encodeURIComponent(email)}`);
  expect(res.ok()).toBe(true);
  return ((await res.json()) as { messages: Array<{ subject: string; text: string }> }).messages;
}

async function waitForMailCount(request: APIRequestContext, email: string, count: number) {
  await expect
    .poll(async () => (await mailMessages(request, email)).length, { timeout: 12_000 })
    .toBeGreaterThanOrEqual(count);
  const messages = await mailMessages(request, email);
  return messages[messages.length - 1]!;
}

function extractLink(text: string): string {
  const match = text.match(/https?:\/\/[^\s<>"']+/);
  if (!match) throw new Error(`邮件正文未包含链接: ${text}`);
  return match[0].replace(/[),.;，。]+$/, "");
}

function tokenFromVerifyLink(link: string): string {
  const url = new URL(link);
  const token = url.searchParams.get("token");
  if (token) return token;
  const segments = url.pathname.split("/").filter(Boolean);
  const last = segments[segments.length - 1];
  if (!last) throw new Error(`验证链接缺少 token: ${link}`);
  return decodeURIComponent(last);
}

let adminContext: BrowserContext;
let adminPage: Page;
let adminTotpSecret = "";

async function adminRequest(path: string, method: string, body?: unknown) {
  return adminPage.evaluate(
    async ({ path, method, body }) => {
      const res = await fetch(path, {
        method,
        credentials: "include",
        headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let json: unknown = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: res.status, text, json };
    },
    { path, method, body },
  );
}

async function setPlatformSignupEnabled(enabled: boolean) {
  const res = await adminRequest("/platform/pools/platform", "PATCH", { signupEnabled: enabled });
  expect(res.status, `更新 platform 池 signupEnabled=${enabled} 失败: ${res.text}`).toBe(200);
}

async function setMultiLoginPolicy() {
  const platform = await adminRequest("/platform/policy", "PUT", {
    loginMethods: ["email_password", "email_otp", "passkey", "wechat_qr"],
    reason: "Web Component E2E 开启真实登录方式",
    totpCode: computeTotp(adminTotpSecret),
  });
  expect(platform.status, `更新平台策略失败: ${platform.text}`).toBe(200);
  const site = await adminRequest("/platform/sites/site_e2e_ref_rp_001/policy", "PUT", { loginMethods: null });
  expect(site.status, `重置站点策略失败: ${site.text}`).toBe(200);
}

async function restoreDefaultPolicy() {
  const site = await adminRequest("/platform/sites/site_e2e_ref_rp_001/policy", "PUT", { loginMethods: null });
  expect(site.status, `恢复站点策略失败: ${site.text}`).toBe(200);
  const platform = await adminRequest("/platform/policy", "PUT", {
    loginMethods: ["email_password"],
    reason: "Web Component E2E 测试结束恢复默认策略",
    totpCode: computeTotp(adminTotpSecret),
  });
  expect(platform.status, `恢复平台策略失败: ${platform.text}`).toBe(200);
}

test.describe.configure({ mode: "serial" });

test.describe.serial("Web Component 真实运行时全链路验收（真实 IdP + BFF + mock mail/wechat）", () => {
  test.beforeAll(async ({ browser }) => {
    adminContext = await newContext(browser);
    adminPage = await adminContext.newPage();
    await hostedSignIn(adminPage, MODAL_SUPER_EMAIL);
    await adminPage.goto(`${IDP_URL}/admin/`);
    const setup = await adminPage.evaluate(async () => {
      const res = await fetch("/platform/admin/2fa/setup", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      return { status: res.status, body: await res.json() };
    });
    expect(setup.status, JSON.stringify(setup.body)).toBe(200);
    adminTotpSecret = String((setup.body as { secret?: string }).secret ?? "");
    expect(adminTotpSecret.length).toBeGreaterThanOrEqual(16);
    const verifyStatus = await adminPage.evaluate(async (code) => {
      const res = await fetch("/platform/admin/2fa/verify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      return res.status;
    }, computeTotp(adminTotpSecret));
    expect(verifyStatus).toBe(200);
  });

  test.afterAll(async () => {
    await restoreDefaultPolicy();
    await adminContext?.close();
  });

  test("注册开关关闭/开启、注册验证邮件、重发冷却与 Web Modal 登录", async ({ browser, request }) => {
    test.setTimeout(90_000);
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors = trackErrors(page);
    const createdEmail = `modal-signup-${Date.now()}@example.com`;
    try {
      await setPlatformSignupEnabled(false);
      await page.goto(`${MODAL_BASE}?autoOpen=1&view=sign-in`);
      const dialog = modalDialog(page);
      await expect(dialog.getByLabel("邮箱", { exact: true })).toBeVisible({ timeout: 15_000 });
      await expect(dialog.getByText("还没有账号？")).toHaveCount(0);
      await expect(dialog.getByRole("link", { name: /立即注册/ })).toHaveCount(0);

      await page.goto(`${MODAL_BASE}?autoOpen=1&view=sign-up`);
      const disabledCard = dialog.locator('[data-idp-signup][data-signup-enabled="false"]');
      await expect(disabledCard).toBeVisible({ timeout: 15_000 });
      await expect(disabledCard.getByText("暂未开放自主注册")).toBeVisible();
      await expect(disabledCard.getByText(/管理员邀请/)).toBeVisible();
      await disabledCard.getByRole("link", { name: "返回登录" }).click();
      await expect(dialog.getByLabel("邮箱", { exact: true })).toBeVisible();

      await setPlatformSignupEnabled(true);
      await page.goto(`${MODAL_BASE}?autoOpen=1&view=sign-up`);
      const signupCard = dialog.locator('[data-idp-signup][data-signup-enabled="true"]');
      await expect(signupCard).toBeVisible({ timeout: 15_000 });
      await signupCard.getByLabel("显示名称").fill("Modal 注册验收");
      await signupCard.getByLabel("邮箱", { exact: true }).fill(createdEmail);
      await signupCard.getByLabel("密码（8–128 位）").fill("SignupPass#2026!");
      await signupCard.getByLabel("确认密码").fill("SignupPass#2026!");
      await signupCard.getByRole("button", { name: "创建账号" }).click();
      await expect(signupCard.getByText(`已向`)).toBeVisible({ timeout: 15_000 });
      await expect(signupCard.getByText(createdEmail)).toBeVisible();

      const firstMail = await waitForMailCount(request, createdEmail, 1);
      const firstLink = extractLink(firstMail.text);
      const firstToken = tokenFromVerifyLink(firstLink);

      const resendButton = signupCard.getByRole("button", { name: "重新发送验证邮件" });
      await resendButton.click();
      await expect(signupCard.getByText("验证邮件已重新发送，请查收邮箱。")).toBeVisible({ timeout: 15_000 });
      const cooldownButton = signupCard.locator("button[data-band-resend-cooldown]");
      await expect(cooldownButton).toBeDisabled();
      await expect(cooldownButton).toHaveAttribute("data-band-resend-cooldown", /\d+/);
      await expect(cooldownButton).toContainText(/秒后可重新发送/);

      const secondMail = await waitForMailCount(request, createdEmail, 2);
      const secondToken = tokenFromVerifyLink(extractLink(secondMail.text));
      const verifyToken = secondToken || firstToken;

      await page.goto(`${MODAL_BASE}?autoOpen=1&view=callback&token=${encodeURIComponent(verifyToken)}`);
      const callbackDialog = modalDialog(page);
      await expect(callbackDialog.getByText("邮箱验证成功！您现在可以继续使用账号。")).toBeVisible({
        timeout: 20_000,
      });

      await page.goto(`${MODAL_BASE}?autoOpen=1`);
      await modalSignIn(page, createdEmail, "SignupPass#2026!");
      await waitModalSuccess(page);
      await waitAuthenticated(page);

      await page.evaluate(async () => {
        const modal = (window as unknown as { __modal: { signOut(): Promise<void> } }).__modal;
        await modal.signOut();
      });
      await expect.poll(async () => (await bffSession(page)).authenticated === false).toBe(true);
      expect(errors).toEqual([]);
    } finally {
      await page.evaluate(async () => {
        const modal = (window as unknown as { __modal?: { signOut(): Promise<void> } }).__modal;
        if (modal) await modal.signOut().catch(() => undefined);
      }).catch(() => undefined);
      await setPlatformSignupEnabled(true);
      await context.close();
    }
  });

  test("忘记密码完整邮件闭环：Web Modal 发信 -> 读取邮件 -> 重置密码 -> 回跳登录", async ({ browser, request }) => {
    test.setTimeout(90_000);
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors = trackErrors(page);
    const newPassword = "ResetFlowPass#2026!";
    try {
      const beforeCount = (await mailMessages(request, MODAL_FLOW_EMAIL)).length;
      await page.goto(
        `${MODAL_BASE}?autoOpen=1&view=forgot-password&redirectTo=${encodeURIComponent(`${IDP_URL}/reset-password`)}`,
      );
      const dialog = modalDialog(page);
      await expect(dialog.locator("[data-band-auth-forgot-password]")).toBeVisible({ timeout: 15_000 });
      await dialog.getByLabel("邮箱", { exact: true }).fill(MODAL_FLOW_EMAIL);
      await dialog.getByRole("button", { name: "发送重置邮件" }).click();
      await expect(dialog.getByRole("status")).toContainText("如果该邮箱已注册，重置密码邮件已发送至您的收件箱。", {
        timeout: 15_000,
      });

      const mail = await waitForMailCount(request, MODAL_FLOW_EMAIL, beforeCount + 1);
      const resetLink = extractLink(mail.text);
      expect(resetLink.startsWith(`${IDP_URL}/reset-password/`)).toBe(true);

      await page.goto(resetLink);
      await page.waitForURL((u) => u.pathname === "/reset-password" && u.searchParams.get("token") !== null, {
        timeout: 20_000,
      });
      await expect(page.getByRole("heading", { name: "设置新密码" })).toBeVisible({ timeout: 15_000 });
      await page.getByLabel("密码（8–128 位）").fill(newPassword);
      await page.getByLabel("确认密码").fill(newPassword);
      await page.getByRole("button", { name: "确认重置密码" }).click();
      await expect(page.getByText("密码重置成功，请使用新密码登录。")).toBeVisible({ timeout: 15_000 });
      await page.getByRole("button", { name: "返回登录" }).first().click();
      await page.waitForURL((u) => u.pathname === "/login");

      await page.goto(`${MODAL_BASE}?autoOpen=1`);
      await resetModalSuccess(page);
      await modalSignIn(page, MODAL_FLOW_EMAIL, newPassword);
      await waitModalSuccess(page);
      await waitAuthenticated(page);

      await page.evaluate(async () => {
        const modal = (window as unknown as { __modal: { signOut(): Promise<void> } }).__modal;
        await modal.signOut();
      });
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("Web Modal 真实登录方式：Email OTP 与微信扫码（含未配置社交隐藏）", async ({ browser, request }) => {
    test.setTimeout(90_000);
    await setMultiLoginPolicy();
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors = trackErrors(page);
    try {
      const beforeCount = (await mailMessages(request, MODAL_FLOW_EMAIL)).length;
      await page.goto(`${MODAL_BASE}?autoOpen=1`);
      const dialog = modalDialog(page);
      await expect(dialog.getByRole("tab", { name: "验证码登录" })).toBeVisible({ timeout: 15_000 });
      await expect(dialog.getByRole("button", { name: /GitHub/ })).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: /Discord/ })).toHaveCount(0);
      await dialog.getByRole("tab", { name: "验证码登录" }).click();
      await dialog.getByLabel("邮箱", { exact: true }).fill(MODAL_FLOW_EMAIL);
      await dialog.getByRole("button", { name: "获取验证码" }).click();
      await expect(dialog.getByText(/验证码已发送至 .*分钟内有效/)).toBeVisible({ timeout: 15_000 });

      const mail = await waitForMailCount(request, MODAL_FLOW_EMAIL, beforeCount + 1);
      const code = mail.text.match(/\b(\d{6})\b/)?.[1] ?? "";
      expect(code).toMatch(/^\d{6}$/);
      await dialog.getByLabel("6 位邮箱验证码").fill(code);
      await dialog.getByRole("button", { name: "验证并登录", exact: true }).click();
      await waitModalSuccess(page);
      await waitAuthenticated(page);

      await page.evaluate(async () => {
        const modal = (window as unknown as { __modal: { signOut(): Promise<void> } }).__modal;
        await modal.signOut();
      });
      await expect.poll(async () => (await bffSession(page)).authenticated === false).toBe(true);

      await page.goto(`${MODAL_BASE}?autoOpen=1`);
      await resetModalSuccess(page);
      const popupDialog = modalDialog(page);
      const wechatButton = popupDialog.locator('[data-provider="wechat"]');
      await expect(wechatButton).toBeVisible({ timeout: 15_000 });
      const popupNavs: string[] = [];
      page.on("popup", (popupPage) => {
        popupPage.on("request", (req) => {
          if (req.isNavigationRequest()) popupNavs.push(req.url());
        });
      });
      const popupPromise = page.waitForEvent("popup");
      await wechatButton.click();
      const popup = await popupPromise;
      await waitModalSuccess(page);
      const outcome = await bffSession(page);
      expect(outcome.authenticated).toBe(true);
      expect(popupNavs.some((u) => u.includes("/mock-wechat/connect/qrconnect"))).toBe(true);
      expect(popupNavs.some((u) => u.includes("/callback/wechat"))).toBe(true);
      if (!popup.isClosed()) await popup.close().catch(() => undefined);

      await page.evaluate(async () => {
        const modal = (window as unknown as { __modal: { signOut(): Promise<void> } }).__modal;
        await modal.signOut();
      });
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      await restoreDefaultPolicy();
    }
  });

  test("Web Modal 真实登录方式：TOTP 与恢复备份码", async ({ browser }) => {
    test.setTimeout(90_000);
    await setMultiLoginPolicy();
    const setupContext = await newContext(browser);
    const setupPage = await setupContext.newPage();
    const mainContext = await newContext(browser);
    const page = await mainContext.newPage();
    const errors = trackErrors(page);
    try {
      await hostedSignIn(setupPage, MODAL_MFA_EMAIL);
      const setup = await setupPage.evaluate(async () => {
        const setupRes = await fetch("/platform/account/2fa/setup", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        });
        const setupBody = await setupRes.json();
        return { status: setupRes.status, body: setupBody };
      });
      expect(setup.status).toBe(200);
      const secret = String((setup.body as { secret?: string }).secret ?? "");
      const backupCodes = (setup.body as { backupCodes?: string[] }).backupCodes ?? [];
      expect(secret.length).toBeGreaterThanOrEqual(16);
      expect(backupCodes.length).toBeGreaterThan(0);
      const verifyStatus = await setupPage.evaluate(async (code) => {
        const res = await fetch("/platform/account/2fa/verify", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        });
        return res.status;
      }, computeTotp(secret));
      expect(verifyStatus).toBe(200);
      await setupContext.close();

      await page.goto(`${MODAL_BASE}?autoOpen=1`);
      await modalSignIn(page, MODAL_MFA_EMAIL);
      const dialog = modalDialog(page);
      const twoFactor = dialog.locator('[data-idp-signin][data-step="two-factor"]');
      await expect(twoFactor).toBeVisible({ timeout: 15_000 });
      await twoFactor.getByLabel("6 位动态验证码").fill(computeTotp(secret));
      await twoFactor.getByRole("button", { name: "验证并继续" }).click();
      await waitModalSuccess(page);
      await waitAuthenticated(page);

      await page.evaluate(async () => {
        const modal = (window as unknown as { __modal: { signOut(): Promise<void> } }).__modal;
        await modal.signOut();
      });
      await expect.poll(async () => (await bffSession(page)).authenticated === false).toBe(true);
      await mainContext.clearCookies();

      await page.goto(`${MODAL_BASE}?autoOpen=1&view=sign-in`);
      await resetModalSuccess(page);
      await modalSignIn(page, MODAL_MFA_EMAIL);
      const secondFactor = modalDialog(page).locator('[data-idp-signin][data-step="two-factor"]');
      await expect(secondFactor).toBeVisible({ timeout: 15_000 });
      await secondFactor.getByRole("button", { name: "改用备份码" }).click();
      await secondFactor.getByLabel("恢复备份码").fill(backupCodes[0]!);
      await secondFactor.getByRole("button", { name: "验证并继续" }).click();
      await waitModalSuccess(page);
      await waitAuthenticated(page);
      expect(errors).toEqual([]);
    } finally {
      await setupContext.close().catch(() => undefined);
      await mainContext.close();
      await restoreDefaultPolicy();
    }
  });

  test("Web Modal 真实登录方式：Passkey 虚拟认证器注册与无密码登录", async ({ browser }) => {
    test.setTimeout(90_000);
    await setMultiLoginPolicy();
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors = trackErrors(page);
    try {
      await hostedSignIn(page, MODAL_PASSKEY_EMAIL);
      const registerStatuses: number[] = [];
      page.on("response", (res) => {
        if (res.url().includes("/passkey/verify-registration")) registerStatuses.push(res.status());
      });
      await page.goto(`${IDP_URL}/account`);
      const cdp = await context.newCDPSession(page);
      await cdp.send("WebAuthn.enable");
      const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
        options: {
          protocol: "ctap2",
          transport: "internal",
          hasResidentKey: true,
          hasUserVerification: true,
          isUserVerified: true,
          automaticPresenceSimulation: true,
        },
      });
      await page.getByRole("button", { name: "安全设置" }).click();
      const passkeyCard = page.locator("[data-band-auth-passkeys-card]");
      await expect(passkeyCard).toBeVisible({ timeout: 15_000 });
      await passkeyCard.getByPlaceholder("设备名称（可选）").fill("Modal E2E Passkey");
      await passkeyCard.getByRole("button", { name: "添加 Passkey" }).click();
      await expect(passkeyCard.getByText("Modal E2E Passkey")).toBeVisible({ timeout: 15_000 });
      await expect(passkeyCard.getByText("Passkey 通行密钥（1）")).toBeVisible();
      expect(registerStatuses).toContain(200);
      await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled: false });
      await context.clearCookies();

      const passkeyRequests: string[] = [];
      page.on("request", (req) => {
        if (req.url().includes("/passkey/verify-authentication")) passkeyRequests.push(req.url());
      });
      await page.goto(`${MODAL_BASE}?autoOpen=1`);
      const dialog = modalDialog(page);
      const passkeyButton = dialog.locator("[data-band-auth-passkey]");
      await expect(passkeyButton).toBeVisible({ timeout: 15_000 });
      await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled: true });
      await passkeyButton.click();
      await waitModalSuccess(page);
      await waitAuthenticated(page);
      expect(passkeyRequests.length).toBeGreaterThanOrEqual(1);
      await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
      expect(errors).toEqual([]);
    } finally {
      await context.close();
      await restoreDefaultPolicy();
    }
  });

  test("会话过期无损重验、换账号保护与草稿保留", async ({ browser }) => {
    test.setTimeout(90_000);
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors = trackErrors(page);
    try {
      await page.goto(`${MODAL_BASE}?autoOpen=1`);
      await modalSignIn(page, P4_USER_EMAIL);
      await waitModalSuccess(page);
      await waitAuthenticated(page);
      await page.locator("#draft").fill("重要草稿-会话过期后必须保留");

      await page.waitForTimeout(400);
      await context.clearCookies();
      expect((await bffSession(page)).authenticated).toBe(false);

      await page.evaluate(() => {
        (window as unknown as { __openSessionExpired(): void }).__openSessionExpired();
      });
      const expiredDialog = modalDialog(page);
      await expect(expiredDialog).toBeVisible({ timeout: 10_000 });
      await expect(expiredDialog.getByText("登录状态已过期，请重新验证以继续")).toBeVisible();
      await expect(page.locator("#draft")).toHaveValue("重要草稿-会话过期后必须保留");

      await expiredDialog.getByLabel("邮箱", { exact: true }).fill(P4_USER_EMAIL);
      await expiredDialog.locator('input[type="password"]').first().fill(PASSWORD);
      await expiredDialog.getByRole("button", { name: "登录", exact: true }).click();
      await expect
        .poll(async () => page.evaluate(() => (window as unknown as { __sessionRecoveredCount: number }).__sessionRecoveredCount))
        .toBeGreaterThanOrEqual(1);
      await expect(modalDialog(page)).toHaveCount(0);
      await waitAuthenticated(page);
      await expect(page.locator("#draft")).toHaveValue("重要草稿-会话过期后必须保留");

      await context.clearCookies();
      await page.evaluate(() => {
        (window as unknown as { __openSessionExpired(): void }).__openSessionExpired();
      });
      const secondDialog = modalDialog(page);
      await expect(secondDialog).toBeVisible({ timeout: 10_000 });
      await expect(secondDialog.getByText("登录状态已过期，请重新验证以继续")).toBeVisible();
      await secondDialog.getByLabel("邮箱", { exact: true }).fill(ALT_USER_EMAIL);
      await secondDialog.locator('input[type="password"]').first().fill(PASSWORD);
      await secondDialog.getByRole("button", { name: "登录", exact: true }).click();
      await expect(secondDialog.locator("[data-band-auth-account-changed]")).toBeVisible({ timeout: 25_000 });
      await expect(secondDialog).toBeVisible();
      const recoveredCount = await page.evaluate(
        () => (window as unknown as { __sessionRecoveredCount: number }).__sessionRecoveredCount,
      );
      expect(recoveredCount).toBe(1);
      await expect(page.locator("#draft")).toHaveValue("重要草稿-会话过期后必须保留");
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("1440px/390px 视口无溢出、键盘焦点陷阱、Escape/遮罩关闭、ARIA、滚动锁与 reduced-motion", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors = trackErrors(page);
    try {
      for (const viewport of [
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        await page.setViewportSize(viewport);
        await page.goto(`${MODAL_BASE}?autoOpen=1`);
        const dialog = modalDialog(page);
        await expect(dialog).toBeVisible({ timeout: 15_000 });
        await expect(dialog.getByLabel("邮箱", { exact: true })).toBeVisible({ timeout: 15_000 });
        const label = `${viewport.width}x${viewport.height}`;
        await assertNoHorizontalOverflow(page, label);

        const dialogLayout = await page.evaluate(() => {
          const el = document.querySelector("band-auth-signin-modal") as HTMLElement;
          const dlg = el?.shadowRoot?.querySelector("[role='dialog']") as HTMLElement | null;
          const rect = dlg?.getBoundingClientRect();
          const labelledBy = dlg?.getAttribute("aria-labelledby") ?? "";
          const labelEl = labelledBy ? el?.shadowRoot?.querySelector(`#${CSS.escape(labelledBy)}`) : null;
          let active: Element | null = document.activeElement;
          while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
          return {
            dialogOverflow: rect ? Math.max(0, rect.right - window.innerWidth) + Math.max(0, -rect.left) : 0,
            ariaModal: dlg?.getAttribute("aria-modal"),
            labelledBy,
            labelText: labelEl?.textContent?.trim() ?? "",
            activeTag: active?.tagName ?? "",
            activeIsInsideDialog: Boolean(dlg && active && dlg.contains(active)),
            bodyOverflow: document.body.style.overflow,
            tenantNeutral: Boolean(el?.shadowRoot?.querySelector("[data-tenant-neutral]")),
          };
        });
        expect(dialogLayout.dialogOverflow, `${label} 弹窗横向溢出`).toBeLessThanOrEqual(0);
        expect(dialogLayout.ariaModal).toBe("true");
        expect(dialogLayout.labelledBy.length).toBeGreaterThan(0);
        expect(dialogLayout.labelText.length).toBeGreaterThan(0);
        expect(dialogLayout.activeTag).toBe("INPUT");
        expect(dialogLayout.activeIsInsideDialog).toBe(true);
        expect(dialogLayout.bodyOverflow).toBe("hidden");
        expect(dialogLayout.tenantNeutral).toBe(true);

        for (let i = 0; i < 12; i++) {
          await page.keyboard.press(i % 2 === 0 ? "Tab" : "Shift+Tab");
        }
        const focusStillInside = await page.evaluate(() => {
          const el = document.querySelector("band-auth-signin-modal") as HTMLElement;
          const dlg = el?.shadowRoot?.querySelector("[role='dialog']") as HTMLElement | null;
          let active: Element | null = document.activeElement;
          while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
          return Boolean(dlg && active && dlg.contains(active));
        });
        expect(focusStillInside, `${label} 焦点逃出弹窗`).toBe(true);

        if (viewport.width === 1440) {
          await page.keyboard.press("Escape");
          await expect(dialog).toHaveCount(0);
          await expect(page.locator("band-auth-signin-modal").first()).not.toHaveAttribute("open", "");
          expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
        } else {
          const backdrop = modalHost(page).locator("[data-band-auth-modal-backdrop]");
          await backdrop.click({ position: { x: 4, y: 4 } });
          await expect(dialog).toHaveCount(0);
          expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
        }
      }

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`${MODAL_BASE}?autoOpen=1&closeOnBackdrop=0`);
      const lockedDialog = modalDialog(page);
      await expect(lockedDialog).toBeVisible({ timeout: 15_000 });
      const lockedBackdrop = modalHost(page).locator("[data-band-auth-modal-backdrop]");
      await lockedBackdrop.click({ position: { x: 4, y: 4 } });
      await expect(lockedDialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(lockedDialog).toHaveCount(0);

      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`${MODAL_BASE}?autoOpen=1`);
      await expect(modalDialog(page)).toBeVisible({ timeout: 15_000 });
      const reducedState = await page.evaluate(() => {
        const el = document.querySelector("band-auth-signin-modal") as HTMLElement;
        const sheet = el?.shadowRoot?.querySelector("[data-band-auth-modal-sheet]");
        const style = sheet ? getComputedStyle(sheet) : null;
        return {
          matches: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          animationDuration: style?.animationDuration ?? "",
          transitionDuration: style?.transitionDuration ?? "",
        };
      });
      expect(reducedState.matches).toBe(true);
      expect(parseFloat(reducedState.animationDuration)).toBeLessThanOrEqual(0.01);
      expect(parseFloat(reducedState.transitionDuration)).toBeLessThanOrEqual(0.01);
      await page.keyboard.press("Escape");
      await expect(modalDialog(page)).toHaveCount(0, { timeout: 250 });
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("多实例挂载、独立打开/关闭、事件来源与 destroy 清理", async ({ browser }) => {
    test.setTimeout(60_000);
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors = trackErrors(page);
    try {
      await page.goto(`${MODAL_BASE}?multi=1`);
      const hosts = page.locator("band-auth-signin-modal");
      await expect(hosts).toHaveCount(2);
      await page.locator("#open-btn").click();
      await expect(hosts.nth(0).locator("[role='dialog']")).toBeVisible({ timeout: 15_000 });
      await expect(hosts.nth(1).locator("[role='dialog']")).toHaveCount(0);
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");

      await page.evaluate(() => {
        document.getElementById("open-btn-2")?.click();
      });
      await expect(hosts.nth(1).locator("[role='dialog']")).toBeVisible({ timeout: 10_000 });
      await expect(hosts.nth(0).locator("[role='dialog']")).toBeVisible();

      await hosts.nth(1).locator("[role='dialog']").getByRole("button", { name: "关闭" }).click();
      await expect(hosts.nth(1).locator("[role='dialog']")).toHaveCount(0);
      await expect(hosts.nth(0).locator("[role='dialog']")).toBeVisible();
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("hidden");

      await hosts.nth(0).locator("[role='dialog']").getByRole("button", { name: "关闭" }).click();
      await expect(hosts.nth(0).locator("[role='dialog']")).toHaveCount(0);
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("");

      const events = await page.evaluate(
        () => (window as unknown as { __modalOpenChanges: Array<{ root: string; open: boolean }> }).__modalOpenChanges,
      );
      expect(events.some((e) => e.root === "primary" && e.open === true)).toBe(true);
      expect(events.some((e) => e.root === "secondary" && e.open === true)).toBe(true);
      expect(events.some((e) => e.root === "secondary" && e.open === false)).toBe(true);

      await page.evaluate(() => {
        (window as unknown as { __modals: { primary: { destroy(): void } } }).__modals.primary.destroy();
      });
      await expect(hosts).toHaveCount(1);
      const primaryCleared = await page.evaluate(() => ({
        primaryRootChildren: document.getElementById("auth-root")?.childElementCount ?? -1,
        secondaryHostPresent: Boolean(document.querySelector("#auth-root-2 band-auth-signin-modal")),
      }));
      expect(primaryCleared.primaryRootChildren).toBe(0);
      expect(primaryCleared.secondaryHostPresent).toBe(true);

      await page.evaluate(() => {
        document.getElementById("open-btn-2")?.click();
      });
      const secondaryDialog = page.locator("#auth-root-2").locator("[role='dialog']");
      await expect(secondaryDialog).toBeVisible({ timeout: 10_000 });
      await page.keyboard.press("Escape");
      await expect(secondaryDialog).toHaveCount(0);

      await page.evaluate(() => {
        (window as unknown as { __modals: { secondary: { destroy(): void } } }).__modals.secondary.destroy();
      });
      await expect(page.locator("band-auth-signin-modal")).toHaveCount(0);
      expect(await page.evaluate(() => document.body.style.overflow)).toBe("");
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test("hosted 降级完整路径、加载/错误态白标断言与默认 hidePlatformBrand", async ({ browser }) => {
    test.setTimeout(90_000);
    const context = await newContext(browser);
    const page = await context.newPage();
    const errors = trackErrors(page);
    const banned = /Band Auth|better-auth|Resend|Cloudflare/i;
    try {
      await page.route(/\/web-modal\/modal-bootstrap-.*\.js$/, (route) =>
        route.fulfill({ status: 503, contentType: "text/plain", body: "chunk unavailable" }),
      );
      await page.goto(`${MODAL_BASE}`);
      await page.locator("#open-btn").click();
      const host = modalHost(page);
      const errorCard = host.locator("[data-band-web-placeholder] [role='alertdialog']");
      await expect(errorCard).toBeVisible({ timeout: 10_000 });
      await expect(errorCard).toContainText("登录组件加载失败");
      const errorText = await errorCard.innerText();
      expect(errorText).not.toMatch(banned);
      const retry = errorCard.locator("[data-band-web-retry]");
      await expect(retry).toBeVisible();
      const fallback = errorCard.locator("[data-band-web-fallback]");
      await expect(fallback).toHaveAttribute("href", "/api/auth/start?return_to=%2Fweb-modal");

      await fallback.click();
      await page.waitForURL((u) => u.pathname === "/login", { timeout: 20_000 });
      await expect(page.getByLabel("邮箱", { exact: true })).toBeVisible();
      await page.getByLabel("邮箱", { exact: true }).fill(P4_USER_EMAIL);
      await page.locator('input[type="password"]').first().fill(PASSWORD);
      await page.getByRole("button", { name: "登录", exact: true }).click();
      await page.waitForURL((u) => u.origin === new URL(MODAL_BASE).origin && u.pathname === "/web-modal", {
        timeout: 25_000,
      });
      await waitAuthenticated(page);

      const fallbackErrors = errors.filter((e) => !/503|Failed to load resource/.test(e));
      expect(fallbackErrors).toEqual([]);

      await page.unroute(/\/web-modal\/modal-bootstrap-.*\.js$/);
      await context.clearCookies();
      const freshPage = await context.newPage();
      const freshErrors = trackErrors(freshPage);
      await freshPage.route(`${IDP_URL}/platform/branding*`, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 700));
        await route.continue();
      });
      await freshPage.route(`${IDP_URL}/platform/login-methods*`, async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 700));
        await route.continue();
      });
      await freshPage.goto(`${MODAL_BASE}?autoOpen=1`);
      await freshPage.waitForTimeout(300);
      const loading = await freshPage.evaluate(() => {
        const el = document.querySelector("band-auth-signin-modal") as HTMLElement;
        const root = el?.shadowRoot;
        return {
          loadingVisible: Boolean(root?.querySelector("[data-loading-preset], [data-band-auth-loading-delay]")),
          text: root?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          tenantNeutral: Boolean(root?.querySelector("[data-tenant-neutral]")),
        };
      });
      expect(loading.loadingVisible).toBe(true);
      expect(loading.text).not.toMatch(banned);
      expect(loading.tenantNeutral).toBe(true);

      const loadedDialog = modalDialog(freshPage);
      await expect(loadedDialog.getByLabel("邮箱", { exact: true })).toBeVisible({ timeout: 20_000 });
      await expect(loadedDialog.getByText(/参考 RP（协议验收站点）/).first()).toBeVisible();
      const loadedText = await freshPage.evaluate(() => {
        const el = document.querySelector("band-auth-signin-modal") as HTMLElement;
        const root = el?.shadowRoot;
        return {
          text: root?.querySelector("[role='dialog']")?.textContent?.replace(/\s+/g, " ").trim() ?? "",
          tenantNeutral: Boolean(root?.querySelector("[data-tenant-neutral]")),
        };
      });
      expect(loadedText.tenantNeutral).toBe(true);
      expect(loadedText.text).toContain("参考 RP（协议验收站点）");
      expect(loadedText.text).not.toMatch(banned);
      expect(freshErrors).toEqual([]);
      await freshPage.close();
    } finally {
      await context.close();
    }
  });
});

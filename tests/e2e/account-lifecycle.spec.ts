import { createHmac } from "node:crypto";
import { expect, test, type Frame, type Page } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const RP_URL = `http://127.0.0.1:${process.env.E2E_RP_PORT || 8788}`;
const ADMIN_EMAIL = process.env.E2E_P3_SUPER_EMAIL || "p3-super@example.com";
const P3_USER_EMAIL = process.env.E2E_P3_USER_EMAIL || "alice-p3@example.com";
const P3_BAN_TARGET_EMAIL = process.env.E2E_P3_BAN_TARGET_EMAIL || "target-p3@example.com";
const PASSWORD = process.env.E2E_USER_PASSWORD || "AdminPass#2026!";
const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || "test-results/ui-review";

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
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(`console.error: ${msg.text()}`);
    }
  });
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

async function signIn(page: Page, email: string, password = PASSWORD) {
  await expect(page.getByRole("heading", { name: "登录 Band Auth" })).toBeVisible();
  await page.getByLabel("邮箱").fill(email);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole("button", { name: "登录" }).click();
}

test.describe.serial("P3 账号生命周期、自助中心与后台用户/事件回执浏览器 E2E（TC-P3-24 ~ TC-P3-26）", () => {
  let registeredConflictEmail = "";

  test("TC-P3-24: /sign-up 保留域拦截、真实邮箱注册、重发验证邮件与邮件链接闭环激活", async ({ page, context }) => {
    const errors = trackPageErrors(page);
    await context.route(`${IDP_URL}/**`, async (route) => {
      const headers = { ...route.request().headers(), "cf-connecting-ip": "198.51.100.124" };
      await route.continue({ headers });
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto(`${IDP_URL}/sign-up`);
    await expect(page.getByRole("heading", { name: "注册 Band Auth 账号" })).toBeVisible();
    await assertNoHorizontalOverflow(page, "P3 注册页桌面端");

    // 1. 保留域 @no-reply.idp.internal 提交拦截提示
    await page.getByLabel("显示名称").fill("恶意测试");
    await page.getByLabel("邮箱").fill("fake@no-reply.idp.internal");
    await page.getByLabel(/密码（8–128 位）/).fill("ValidSignupPass#2026!");
    await page.getByLabel("确认密码").fill("ValidSignupPass#2026!");
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.getByText(/禁止使用平台保留合成邮箱域|保留域名|no-reply\.idp\.internal/)).toBeVisible();
    // 保留域前端拦截后会收到服务端预期返回的 400 BAD_REQUEST，此处消费该预期错误，保留对后续流程的严格零错校验
    const reservedDomain400Idx = errors.findIndex((msg) => msg.includes("400 (BAD_REQUEST)"));
    expect(reservedDomain400Idx).toBeGreaterThanOrEqual(0);
    errors.splice(reservedDomain400Idx, 1);

    // 2. 真实邮箱注册并触发本地 Mock Mail Sink 发信
    const newEmail = `signup-${Date.now()}@example.com`;
    registeredConflictEmail = newEmail;
    await page.getByLabel("显示名称").fill("新注册同学");
    await page.getByLabel("邮箱").fill(newEmail);
    await page.getByRole("button", { name: "创建账号" }).click();
    await expect(page.getByText(/已向.*发送邮箱验证链接/)).toBeVisible();

    // 3. 点击重发验证邮件按钮
    await page.getByRole("button", { name: "重新发送验证邮件" }).click();
    await expect(page.getByText(/验证邮件已重新发送/)).toBeVisible();

    // 4. 从本地 Mock Mail Sink 读取验证链接，打开完成激活并成功登录
    const mailRes = await page.request.get(`${RP_URL}/mock-mail/messages?to=${encodeURIComponent(newEmail)}`);
    expect(mailRes.ok()).toBe(true);
    const { messages } = (await mailRes.json()) as { messages: Array<{ text: string }> };
    expect(messages.length).toBeGreaterThanOrEqual(2);
    const urlMatch = messages[messages.length - 1]!.text.match(/https?:\/\/[^\s]+/);
    expect(urlMatch).not.toBeNull();

    await page.goto(urlMatch![0]);
    await expect(page.getByText(/邮箱验证成功/).first()).toBeVisible();
    await page.getByRole("button", { name: "返回登录" }).click();
    await signIn(page, newEmail, "ValidSignupPass#2026!");
    await page.waitForURL((u) => u.pathname === "/account");
    await expect(page.getByRole("heading", { name: "账号自助中心" })).toBeVisible();

    // 移动端 375x812 检查零横向溢出
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${IDP_URL}/verify-email`);
    await expect(page.getByRole("heading", { name: "邮箱验证" })).toBeVisible();
    await expect(page.getByText(/请从你邮箱收到的验证邮件链接打开此页面/)).toBeVisible();
    await assertNoHorizontalOverflow(page, "P3 验证页移动端");
    expect(errors).toEqual([]);
  });

  test("TC-P3-25b: 退出登录只触发一次登录页跳转且无导航竞态", async ({ page, context }) => {
    const errors = trackPageErrors(page);
    await context.route(`${IDP_URL}/**`, async (route) => {
      const headers = { ...route.request().headers(), "cf-connecting-ip": "198.51.100.127" };
      await route.continue({ headers });
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto(`${IDP_URL}/account`);
    await page.waitForURL((u) => u.pathname === "/login");
    await signIn(page, P3_USER_EMAIL);
    await page.waitForURL((u) => u.pathname === "/account");

    const loginHops: string[] = [];
    const onFrameNavigated = (frame: Frame) => {
      if (frame === page.mainFrame()) loginHops.push(frame.url());
    };
    page.on("framenavigated", onFrameNavigated);
    await page.getByRole("button", { name: "退出登录", exact: true }).click();
    await page.waitForURL((u) => u.pathname === "/login");
    page.off("framenavigated", onFrameNavigated);

    expect(loginHops.filter((u) => new URL(u).pathname === "/login")).toHaveLength(1);
    expect(new URL(page.url()).searchParams.get("return_to")).toBe("/account");
    expect(errors).toEqual([]);
  });

  test("TC-P3-25: /account 终端用户自助中心全流程（资料、改密、登录方式防锁死、设备与撤销授权、2FA、注销冷静期与撤销）", async ({
    page,
    context,
  }) => {
    const errors = trackPageErrors(page);
    await context.route(`${IDP_URL}/**`, async (route) => {
      const headers = { ...route.request().headers(), "cf-connecting-ip": "198.51.100.125" };
      await route.continue({ headers });
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    // 未登录访问 /account 自动跳转 /login?return_to=%2Faccount
    await page.goto(`${IDP_URL}/account`);
    await page.waitForURL((u) => u.pathname === "/login");
    await signIn(page, P3_USER_EMAIL);
    await page.waitForURL((u) => u.pathname === "/account");

    await expect(page.getByText("账号与安全中心").first()).toBeVisible();
    await assertNoHorizontalOverflow(page, "P3 自助中心桌面端");

    // 1. 修改显示名称
    await page.getByLabel("显示名称").fill("Alice 自助中心已改名");
    await page.getByRole("button", { name: "保存资料" }).click();
    await expect(page.getByText("个人资料已更新")).toBeVisible();

    // 1b. 改邮箱撞库保护 + 本人确认合并全流程（UI 端点击验收，不静默覆盖）
    expect(registeredConflictEmail).toBeTruthy();
    await page.getByPlaceholder("输入新邮箱地址").fill(registeredConflictEmail);
    await page.getByRole("button", { name: "发送换绑验证" }).click();
    await expect(page.getByText("检测到邮箱已被其他账号占用")).toBeVisible();

    const mergeMailRes = await page.request.get(
      `${RP_URL}/mock-mail/messages?to=${encodeURIComponent(registeredConflictEmail)}`,
    );
    expect(mergeMailRes.ok()).toBe(true);
    const mergeMails = (await mergeMailRes.json()) as { messages: Array<{ text: string }> };
    const tokenMatch = mergeMails.messages[mergeMails.messages.length - 1]!.text.match(/Token:\s*([^\s]+)/);
    expect(tokenMatch).not.toBeNull();

    await page.getByPlaceholder("输入邮箱收到的确认令牌").fill(tokenMatch![1]!);
    await page.getByRole("button", { name: "确认合并账号" }).click();
    await expect(page.getByText(registeredConflictEmail).first()).toBeVisible();

    // 2. 登录方式防锁死：仅剩邮箱+密码一种方式时点击解绑，验证服务端拒绝并返回防锁死提示
    await page.getByRole("button", { name: "安全设置" }).click();
    await expect(page.getByText(/唯一登录方式不可解绑/)).toBeVisible();

    // 3. 活跃设备与已授权站点撤销（撤销示范 Reference RP 授权）
    await page.getByRole("button", { name: "设备与授权" }).click();
    await expect(page.getByText(/活跃会话（[1-9]\d*）/).first()).toBeVisible();
    await expect(page.getByText("参考 RP（协议验收站点）")).toBeVisible();
    await page.getByRole("button", { name: "撤销授权" }).first().click();
    await expect(page.getByText("参考 RP（协议验收站点）")).toHaveCount(0);

    // 4. 密码与 2FA 启用
    await page.getByRole("button", { name: "安全设置" }).click();
    await expect(page.getByText("修改密码")).toBeVisible();
    await expect(page.getByText("双因素认证（TOTP 2FA）")).toBeVisible();
    const nextPassword = "AliceNewPass#2026!";
    await page.getByPlaceholder("当前密码").fill(PASSWORD);
    await page.getByPlaceholder("新密码（8–128 位）").fill(nextPassword);
    await page.getByPlaceholder("确认新密码").fill(nextPassword);
    await page.getByRole("button", { name: "更新密码" }).click();
    await expect(page.getByText(/密码修改成功/)).toBeVisible();

    await page.getByRole("button", { name: "启用 TOTP 2FA" }).click();
    const secretText = await page.getByText(/密钥：/).textContent();
    const secret = secretText?.match(/密钥：\s*([A-Z2-7=]+)/)?.[1] ?? "";
    expect(secret.length).toBeGreaterThanOrEqual(16);
    await page.getByPlaceholder("输入 6 位动态验证码激活").fill(computeTotp(secret));
    await page.getByRole("button", { name: "确认激活 2FA" }).click();
    await expect(page.getByText("已开启 TOTP 双因素认证")).toBeVisible();
    await expect(page.getByRole("heading", { name: "恢复备份码" })).toBeVisible();
    await page.getByRole("button", { name: "关闭", exact: true }).click();

    // 5. 注销冷静期申请与冷静期内撤销（开启 2FA 后需携带密码与 TOTP 码二次核验）
    await page.getByRole("button", { name: "账号注销" }).click();
    await page.getByPlaceholder("注销原因（可选）").fill("E2E 冷静期验收");
    await page.getByPlaceholder(/输入当前密码确认/).fill(nextPassword);
    await page.getByPlaceholder(/输入 6 位 TOTP 码/).fill(computeTotp(secret));
    await page.getByRole("button", { name: "申请注销账号" }).click();
    await expect(page.getByRole("button", { name: "撤销注销申请" })).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/p3-account-cooling-off.png`, fullPage: true });

    await page.getByRole("button", { name: "撤销注销申请" }).click();
    await expect(page.getByRole("button", { name: "申请注销账号" })).toBeVisible();

    // 移动端 375x812 零横向溢出
    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page, "P3 自助中心移动端");
    const unexpectedErrors = errors.filter((e) => !e.includes("status of 409 (Conflict)"));
    expect(unexpectedErrors).toEqual([]);
  });

  test("TC-P3-26: 后台「用户管理」（租户阻断/全局封禁二次确认 + 墓碑核验）与「会话与回执」（筛选 + 一键手动重投真实送达 RP）", async ({
    page,
    context,
  }) => {
    const errors = trackPageErrors(page);
    await context.route(`${IDP_URL}/**`, async (route) => {
      const headers = { ...route.request().headers(), "cf-connecting-ip": "198.51.100.126" };
      await route.continue({ headers });
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    // 先以种子 Super Admin 登录并绑定 2FA
    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((u) => u.pathname === "/login");
    await signIn(page, ADMIN_EMAIL);
    await page.waitForURL((u) => u.pathname.startsWith("/admin"));

    // 通过右上角个人安全设置直达 /account#security 绑定 TOTP 2FA，再返回管理台
    await page.getByLabel("管理员账号菜单").click();
    await page.getByRole("menuitem", { name: "个人安全设置" }).click();
    await page.waitForURL((u) => u.pathname === "/account" && u.hash === "#security");
    await page.getByRole("button", { name: "启用 TOTP 2FA" }).click();
    const secretText = await page.getByText(/密钥：/).textContent();
    const totpSecret = secretText?.match(/密钥：\s*([A-Z2-7=]+)/)?.[1] ?? "";
    expect(totpSecret.length).toBeGreaterThanOrEqual(16);
    await page.getByPlaceholder("输入 6 位动态验证码激活").fill(computeTotp(totpSecret));
    await page.getByRole("button", { name: "确认激活 2FA" }).click();
    await expect(page.getByText("已开启 TOTP 双因素认证")).toBeVisible();
    await page.getByRole("button", { name: "关闭", exact: true }).click();

    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((u) => u.pathname.startsWith("/admin"));

    // 1. 进入「用户管理」
    const desktopNav = page.locator("aside nav");
    await desktopNav.getByRole("button", { name: "用户管理" }).click();
    await expect(page.getByRole("heading", { name: "用户管理", exact: true, level: 1 })).toBeVisible();

    // 对 Target 用户在「租户访问阻断」Tab 先做「租户阻断」（现场完成 TOTP Step-Up 激活 5 分钟窗口），再验证「解除阻断」
    await page.getByRole("tab", { name: "租户访问阻断" }).click();
    await page.getByLabel("目标用户 ID").fill("e2e_p3_ban_target_001");
    await page.getByRole("button", { name: "租户阻断" }).click();
    await expect(page.getByRole("heading", { name: "确认租户阻断" })).toBeVisible();
    await page.getByLabel(/操作原因/).fill("E2E 租户阻断验收");
    await page.getByLabel(/TOTP 6 位验证码/).fill(computeTotp(totpSecret));
    await page.getByRole("button", { name: "确认租户阻断" }).click();
    await expect(page.getByText(/已阻断用户 e2e_p3_ban_target_001/)).toBeVisible();

    await page.getByRole("button", { name: "解除阻断" }).click();
    await expect(page.getByRole("heading", { name: "确认解除阻断" })).toBeVisible();
    await page.getByLabel(/操作原因/).fill("E2E 解除租户阻断验收");
    await page.getByRole("button", { name: "确认解除阻断" }).click();
    await expect(page.getByText(/已解除用户 e2e_p3_ban_target_001/)).toBeVisible();

    // 切回「全局与池用户管理」检索 Target 并执行「全局封禁」
    await page.getByRole("tab", { name: "全局与池用户管理" }).click();
    await page.getByPlaceholder("搜索邮箱、姓名、ID 或 sub…").fill(P3_BAN_TARGET_EMAIL);
    await expect(page.getByText(P3_BAN_TARGET_EMAIL).first()).toBeVisible();
    await page.getByRole("button", { name: "全局封禁" }).first().click();
    await expect(page.getByText(/已封禁该用户并撤销其活跃会话/)).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/p3-admin-users.png`, fullPage: true });

    // 切到「365 天多标识符墓碑」Tab 核验种子墓碑 deleted-seed@example.com
    await page.getByRole("tab", { name: /多标识符墓碑/ }).click();
    await page.getByLabel("待核验标识符").fill("deleted-seed@example.com");
    await page.getByRole("button", { name: "核验墓碑" }).click();
    await expect(page.getByTestId("tombstone-probe-result")).toContainText("命中有效墓碑");

    // 2. 进入「会话与回执」：按 dead_letter 筛选并一键手动重投，确认真实送达 Reference RP！
    await desktopNav.getByRole("button", { name: "会话与回执" }).click();
    await expect(page.getByRole("heading", { name: "会话与事件回执", exact: true })).toBeVisible();

    await page.getByLabel("按投递状态筛选").selectOption("dead_letter");
    await expect(page.getByText("evt_e2e_dead_letter_001")).toBeVisible();
    const deadRow = page.locator("tr", { hasText: "evt_e2e_dead_letter_001" });
    await deadRow.getByRole("button", { name: "手动重投" }).click();
    await expect(page.getByText(/手动重投完成：当前状态 delivered/)).toBeVisible();

    // 校验 Reference RP 真实收到了带 JWKS 签名的 logout_token
    const bclRes = await page.request.get(`${RP_URL}/backchannel-events`);
    expect(bclRes.ok()).toBe(true);
    const bclBody = (await bclRes.json()) as { events: Array<{ logoutToken: string }> };
    expect(bclBody.events.length).toBeGreaterThanOrEqual(1);
    expect(bclBody.events[0]!.logoutToken.split(".").length).toBe(3);

    await page.getByLabel("按投递状态筛选").selectOption("");
    await page.screenshot({ path: `${SCREENSHOT_DIR}/p3-admin-sessions-outbox.png`, fullPage: true });

    // 切到「活跃会话」Tab 确认可见活跃会话
    await page.getByRole("tab", { name: /活跃会话/ }).click();
    await expect(page.getByText(ADMIN_EMAIL).first()).toBeVisible();

    // 移动端 375x812 零横向溢出
    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page, "P3 后台会话与回执移动端");
    expect(errors).toEqual([]);
  });
});

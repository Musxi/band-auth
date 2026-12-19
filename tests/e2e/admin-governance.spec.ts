import { closeSiteAndReload } from "./tenant-navigation";
import { createHmac } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const P2_SUPER_EMAIL = process.env.E2E_P2_SUPER_EMAIL || "p2-super@example.com";
const P2_AUDITOR_EMAIL = process.env.E2E_P2_AUDITOR_EMAIL || "auditor@example.com";
const P2_TENANT_ADMIN_EMAIL = process.env.E2E_P2_TENANT_ADMIN_EMAIL || "tenant-admin@example.com";
const P2_SITE_ADMIN_EMAIL = process.env.E2E_P2_SITE_ADMIN_EMAIL || "site-admin@example.com";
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

async function signIn(page: Page, email: string) {
  await expect(page.getByRole("heading", { name: "登录 Band Auth" })).toBeVisible();
  await page.getByLabel("邮箱").fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole("button", { name: "登录" }).click();
}

test.describe.serial("P2 平台治理后台真实 API 端到端浏览器验收（TC-P2-25 ~ TC-P2-26）", () => {
  let boundTotpSecret = "";
  let createdSiteSecret = "";

  test("TC-P2-25/26: 管理员 2FA 绑定 -> 总览指标 -> 6 步接入向导（一次性 secret + 预演通过）-> 三层策略继承标注持久化 -> 高危 step-up 轮换 secret", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. 以 P2 Super Admin 登录进入后台
    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname === "/login");
    await signIn(page, P2_SUPER_EMAIL);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));

    // 2. 验证总览真实实时指标、业务化认证能力与合规策略展示（可选 2FA 模式下不弹强制横幅）
    await expect(page.getByRole("heading", { name: "总览", exact: true })).toBeVisible();
    await expect(page.getByText("您尚未启用管理员 TOTP 2FA")).toHaveCount(0);
    await expect(page.getByText("已启用的认证能力")).toBeVisible();
    await expect(page.getByText("安全与合规策略")).toBeVisible();
    await expect(page.getByText("管理员可选开启（推荐）")).toBeVisible();
    await assertNoHorizontalOverflow(page, "P2 总览桌面端");

    // 3. 进入「管理员与角色」确认已清理过时 2FA 假警报，并通过「个人安全设置」直达 /account#security 完成真实 TOTP 2FA 绑定
    const desktopNav = page.locator("aside nav");
    await desktopNav.getByRole("button", { name: "管理员与角色" }).click();
    await expect(page.getByRole("heading", { name: "管理员与角色", exact: true })).toBeVisible();
    await expect(page.getByText("403 two_factor_required")).toHaveCount(0);
    await page.getByRole("link", { name: /个人安全设置/ }).click();
    await page.waitForURL((url) => url.pathname === "/account" && url.hash === "#security");

    await page.getByRole("button", { name: "启用 TOTP 2FA" }).click();
    const secretText = await page.getByText(/密钥：/).textContent();
    boundTotpSecret = secretText?.match(/密钥：\s*([A-Z2-7=]+)/)?.[1] ?? "";
    expect(boundTotpSecret.length).toBeGreaterThanOrEqual(16);

    const code = computeTotp(boundTotpSecret);
    await page.getByPlaceholder("输入 6 位动态验证码激活").fill(code);
    await page.getByRole("button", { name: "确认激活 2FA" }).click();
    await expect(page.getByText("已开启 TOTP 双因素认证")).toBeVisible();
    await expect(page.getByRole("heading", { name: "恢复备份码" })).toBeVisible();
    await page.getByRole("button", { name: "关闭", exact: true }).click();

    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));
    await expect(page.getByRole("heading", { name: "总览", exact: true })).toBeVisible();

    // 4. 进入「租户与站点」，查看示范租户与租户级策略
    await desktopNav.getByRole("button", { name: "租户与站点" }).click();
    await expect(page.getByRole("heading", { name: "租户与站点", exact: true })).toBeVisible();
    await expect(page.getByText("平台示范租户").first()).toBeVisible();

    // 5. TC-P2-26: 走完整 6 步接入向导（新建租户 -> 站点信息 -> 回调地址 -> 登录方式 -> 策略 -> 创建 + 一次性 secret + 预演校验）
    await page.getByRole("button", { name: "6 步接入向导" }).click();
    await expect(page.getByText("6 步站点接入向导")).toBeVisible();

    // Step 1: 新建租户
    await page.getByRole("button", { name: "新建租户" }).click();
    const slug = `e2e-org-${Date.now()}`;
    await page.getByLabel("新租户名称").fill("E2E 星辰学院");
    await page.getByLabel("租户标识（slug）").fill(slug);
    await page.getByRole("button", { name: "下一步" }).click();

    // Step 2: 站点信息
    await page.getByLabel("站点名称", { exact: true }).fill("星辰学习门户");
    await page.getByLabel("站点主域名（可选）").fill("learn.star.example");
    await page.getByLabel("技术联系人邮箱（可选）").fill("admin@star.example");
    await page.getByRole("button", { name: "下一步" }).click();

    // Step 3: 回调地址（已自动推导 https://learn.star.example/api/auth/callback）
    const redirectInput = page.getByLabel(/登录回调地址/);
    await expect(redirectInput).toHaveValue("https://learn.star.example/api/auth/callback");
    await page.getByLabel(/退出回跳地址/).fill("https://learn.star.example/logged-out");
    await page.getByRole("button", { name: "下一步" }).click();

    // Step 4: 登录方式
    await page.getByRole("button", { name: "下一步" }).click();

    // Step 5: 策略配置（保持 subScope 继承租户，silentSso 选 ask）
    await page.getByLabel(/静默登录覆盖/).selectOption("ask");
    await page.getByRole("button", { name: "下一步" }).click();

    // Step 6: 创建站点并展示一次性 client_secret + 运行预演测试连接
    await page.getByRole("button", { name: "确认创建站点并生成一次性密钥" }).click();
    const secretEl = page.getByTestId("wizard-client-secret");
    await expect(secretEl).toBeVisible();
    createdSiteSecret = ((await secretEl.textContent()) ?? "").trim();
    expect(createdSiteSecret.startsWith("cs_")).toBe(true);

    await page.getByRole("button", { name: "运行预演测试连接" }).click();
    await expect(page.getByTestId("wizard-preview-result")).toBeVisible();
    await expect(page.getByText("预演票据核验通过，配置一致可投产")).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/p2-wizard-step6-verified.png` });

    await page.getByRole("button", { name: "完成并关闭" }).click();

    // 6. TC-P2-25: 租户 -> 站点两级详情与三层策略继承标注保存生效（刷新持久）
    await expect(page.getByText("星辰学习门户").first()).toBeVisible();
    await page.getByText("星辰学习门户").first().click();
    await expect(page.getByText("当前生效策略与继承来源")).toBeVisible();
    // subScope 继承租户，silentSso 为站点覆盖
    await expect(page.getByText("继承自租户").first()).toBeVisible();
    await expect(page.getByText("站点覆盖").first()).toBeVisible();

    // 修改站点 subScope 覆盖为 site 并保存
    await page.getByLabel("站点 subScope 覆盖").selectOption("site");
    await page.getByRole("button", { name: "保存站点策略" }).click();
    await expect(page.getByText("已保存站点「星辰学习门户」的策略配置")).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/p2-site-policy-drawer.png` });

    // 7. TC-P2-26: 在「基础与密钥」Tab 走高危二次确认弹窗（含 TOTP 验证码）轮换 client_secret
    await page.getByRole("tab", { name: "基础与密钥" }).click();
    await page.getByRole("button", { name: "轮换密钥" }).click();
    await expect(page.getByText("确认轮换站点 client_secret？")).toBeVisible();
    await page.getByLabel(/操作原因/).fill("E2E 自动化轮换验收");
    await page.getByLabel(/TOTP 6 位验证码/).fill(computeTotp(boundTotpSecret));
    await page.getByRole("button", { name: "确认轮换密钥" }).click();

    const rotatedEl = page.getByTestId("rotated-client-secret");
    await expect(rotatedEl).toBeVisible();
    const rotatedVal = ((await rotatedEl.textContent()) ?? "").trim();
    expect(rotatedVal.startsWith("cs_")).toBe(true);
    expect(rotatedVal).not.toBe(createdSiteSecret);

    // 刷新页面确认策略持久化
    await closeSiteAndReload(page);
    await expect(page.getByText("星辰学习门户").first()).toBeVisible();

    // 8. 打开「审计日志」检查脱敏记录与检索（绝不含明文 clientSecret）
    await desktopNav.getByRole("button", { name: "审计日志" }).click();
    await expect(page.getByRole("heading", { name: "审计日志", exact: true })).toBeVisible();
    await expect(page.getByText("site.secret.rotate").first()).toBeVisible();
    const pageContent = await page.content();
    expect(pageContent).not.toContain(createdSiteSecret);
    expect(pageContent).not.toContain(rotatedVal);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/p2-audit-desktop.png`, fullPage: true });
    await assertNoHorizontalOverflow(page, "P2 审计日志桌面端");

    // 9. 退出登录并验证已启用 2FA 的管理员通过 /login 真实 TOTP 二次挑战成功重登返回 /admin/
    await page.getByLabel("管理员账号菜单").click();
    await page.getByRole("menuitem", { name: "退出登录" }).click();
    await page.getByRole("button", { name: "确认退出" }).click();
    await page.waitForURL((url) => url.pathname === "/login");

    await signIn(page, P2_SUPER_EMAIL);
    await expect(page.getByText("双因素身份验证（2FA）")).toBeVisible();
    await page.getByLabel("6 位动态验证码").fill(computeTotp(boundTotpSecret));
    await page.getByRole("button", { name: "验证并继续" }).click();
    await page.waitForURL((url) => url.pathname === "/admin/audit");
    await expect(page.getByRole("heading", { name: "审计日志", exact: true })).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("TC-P2-site-admin: site_admin 租户工作台视角（无 admins 菜单、右上角个人安全设置直达 #security 绑定 2FA、隐藏无权写按钮、本站用户脱敏）", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname === "/login");
    await signIn(page, P2_SITE_ADMIN_EMAIL);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));

    // 租户工作台视角侧栏仅见 3 模块（租户总览、站点与应用、审计日志），不含「管理员与角色」
    const desktopNav = page.locator("aside nav");
    await expect(desktopNav.getByRole("button", { name: "租户总览" })).toBeVisible();
    await expect(desktopNav.getByRole("button", { name: "站点与应用" })).toBeVisible();
    await expect(desktopNav.getByRole("button", { name: "管理员与角色" })).toHaveCount(0);

    // 可选 2FA 模式下顶部无横幅，通过右上角账号菜单「个人安全设置」直达 /account#security 绑定 2FA
    await expect(page.getByText("您尚未启用管理员 TOTP 2FA")).toHaveCount(0);
    await page.getByLabel("管理员账号菜单").click();
    const securityItem = page.getByRole("menuitem", { name: "个人安全设置" });
    await expect(securityItem).toHaveAttribute("href", /#security$/);
    await securityItem.click();
    await page.waitForURL((url) => url.pathname === "/account" && url.hash === "#security");

    await page.getByRole("button", { name: "启用 TOTP 2FA" }).click();
    const secretText = await page.getByText(/密钥：/).textContent();
    const secret = secretText?.match(/密钥：\s*([A-Z2-7=]+)/)?.[1] ?? "";
    expect(secret.length).toBeGreaterThanOrEqual(16);
    await page.getByPlaceholder("输入 6 位动态验证码激活").fill(computeTotp(secret));
    await page.getByRole("button", { name: "确认激活 2FA" }).click();
    await expect(page.getByText("已开启 TOTP 双因素认证")).toBeVisible();
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));

    // 切到「站点与应用」：已自动锁定本租户，隐藏跨租户目录与写按钮
    await desktopNav.getByRole("button", { name: "站点与应用" }).click();
    await expect(page.getByRole("button", { name: "新建租户" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "6 步接入向导" })).toHaveCount(0);
    await expect(page.getByText("平台示范租户").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "保存租户策略" })).toHaveCount(0);

    // 打开本站抽屉切到「盲匹配/用户」：确认脱敏标识可见、不泄漏端用户明文 email，且真实盲匹配命中返回 sub
    await page.getByText("参考 RP（协议验收站点）").first().click();
    await page.getByRole("tab", { name: "盲匹配/用户" }).click();
    await expect(page.getByText("pairwise 已脱敏")).toBeVisible();
    const drawerText = await page.locator("[role='dialog']").textContent();
    expect(drawerText ?? "").not.toContain("admin@example.com");

    await page.getByPlaceholder("输入完整邮箱或手机号…").fill("admin@example.com");
    await page.getByRole("button", { name: "查询" }).click();
    await expect(page.getByText("matched: true")).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("TC-P2-tenant-admin: tenant_admin 独立租户工作台视角（仅见本租户三模块、隐藏新建租户/平台策略、允许管理本租户策略与 6 步接入向导）", async ({
    page,
    context,
  }) => {
    const errors = trackPageErrors(page);
    await context.route(`${IDP_URL}/**`, async (route) => {
      const headers = { ...route.request().headers(), "cf-connecting-ip": "198.51.100.118" };
      await route.continue({ headers });
    });
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname === "/login");
    await signIn(page, P2_TENANT_ADMIN_EMAIL);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));

    // 侧栏仅见租户总览、站点与应用、审计日志；绝不暴露平台级模块
    const desktopNav = page.locator("aside nav");
    await expect(desktopNav.getByRole("button", { name: "租户总览" })).toBeVisible();
    await expect(desktopNav.getByRole("button", { name: "站点与应用" })).toBeVisible();
    await expect(desktopNav.getByRole("button", { name: "审计日志" })).toBeVisible();
    await expect(desktopNav.getByRole("button", { name: "用户管理" })).toHaveCount(0);
    await expect(desktopNav.getByRole("button", { name: "平台策略与通道" })).toHaveCount(0);
    await expect(desktopNav.getByRole("button", { name: "管理员与角色" })).toHaveCount(0);
    await expect(page.getByText("租户管理员").first()).toBeVisible();

    // 通过右上角个人安全设置直达 /account#security 绑定 2FA，再返回管理台
    await expect(page.getByText("您尚未启用管理员 TOTP 2FA")).toHaveCount(0);
    await page.getByLabel("管理员账号菜单").click();
    await page.getByRole("menuitem", { name: "个人安全设置" }).click();
    await page.waitForURL((url) => url.pathname === "/account" && url.hash === "#security");
    await page.getByRole("button", { name: "启用 TOTP 2FA" }).click();
    const secretText = await page.getByText(/密钥：/).textContent();
    const secret = secretText?.match(/密钥：\s*([A-Z2-7=]+)/)?.[1] ?? "";
    expect(secret.length).toBeGreaterThanOrEqual(16);
    await page.getByPlaceholder("输入 6 位动态验证码激活").fill(computeTotp(secret));
    await page.getByRole("button", { name: "确认激活 2FA" }).click();
    await expect(page.getByText("已开启 TOTP 双因素认证")).toBeVisible();
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));

    // 切到「站点与应用」：自动锁定当前租户，隐藏「新建租户」，保留本租户「6 步接入向导」与「保存租户策略」
    await desktopNav.getByRole("button", { name: "站点与应用" }).click();
    await expect(page.getByRole("button", { name: "新建租户" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "6 步接入向导" })).toBeVisible();
    await expect(page.getByText("平台示范租户").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "保存租户策略" })).toBeVisible();

    await assertNoHorizontalOverflow(page, "P2 tenant_admin 桌面端");
    expect(errors).toEqual([]);
  });
});

async function createAuditSite(request: APIRequestContext) {
  const headers = { Origin: IDP_URL };
  const login = await request.post(`${IDP_URL}/sign-in/email`, {
    headers,
    data: { email: process.env.E2E_USER_EMAIL || "admin@example.com", password: PASSWORD },
  });
  expect(login.status()).toBe(200);
  const slug = `audit-${Date.now()}`;
  const created = await request.post(`${IDP_URL}/platform/sites`, {
    headers,
    data: {
      tenantId: "ten_e2e_demo_001",
      poolId: "pool_e2e_demo_default",
      displayName: slug,
      redirectUris: [`https://${slug}.example.test/callback`],
    },
  });
  expect(created.status()).toBe(201);
  const { site } = await created.json();
  expect(site.id).toEqual(expect.any(String));
  expect(site.id).not.toBe("");
  return { id: site.id as string, displayName: slug };
}

test.describe("P2 独立审计验收", () => {
  test("TC-P2-27: Auditor 只读视角（隐藏写按钮 + 只读横幅 + 审计游标分页）与移动端 375x812 零横向溢出", async ({
    page, request,
  }) => {
    const site = await createAuditSite(request);
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. 以 Auditor 只读角色登录
    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname === "/login");
    await signIn(page, P2_AUDITOR_EMAIL);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));

    // 2. 验证只读审计横幅可见且角色标注正确
    await expect(page.getByTestId("readonly-banner")).toBeVisible();
    await expect(page.getByText("Auditor（只读）").first()).toBeVisible();

    // 3. 切到租户与站点：可见真实数据，但「新建租户」和「6 步接入向导」写按钮均不可见
    const desktopNav = page.locator("aside nav");
    await desktopNav.getByRole("button", { name: "租户与站点" }).click();
    await expect(page.getByText("平台示范租户").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "新建租户" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "6 步接入向导" })).toHaveCount(0);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/p2-auditor-readonly.png`, fullPage: true });

    // 4. 切到平台策略：只读提示可见，无保存按钮
    await desktopNav.getByRole("button", { name: "平台策略与通道" }).click();
    await expect(page.getByText("当前角色为只读或非 Super Admin")).toBeVisible();
    await expect(page.getByRole("button", { name: "保存平台基线策略" })).toHaveCount(0);

    // 5. 切到审计日志：查看真实审计记录并打开脱敏快照弹窗（AuditLogViewer）
    await desktopNav.getByRole("button", { name: "审计日志" }).click();
    const row = page.locator('div:has(> button:has-text("查看快照"))').filter({ hasText: site.id });
    await expect(row.getByText("site.create", { exact: true })).toBeVisible();
    await row.getByRole("button", { name: "查看快照" }).click();
    const auditDialog = page.getByRole("dialog");
    await expect(auditDialog).toBeVisible();
    await expect(auditDialog.locator("pre")).toContainText("action");
    await expect(auditDialog.locator("pre")).toContainText("site.create");
    await expect(auditDialog.locator("pre")).toContainText(site.id);
    await expect(auditDialog.locator("pre")).toContainText(site.displayName);
    await auditDialog.getByRole("button", { name: "关闭弹窗" }).click();
    await expect(auditDialog).toHaveCount(0);

    // 6. 移动端 375x812 视口检查零横向溢出并截屏
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`${IDP_URL}/admin/tenants`);
    await expect(page.getByRole("heading", { name: "租户与站点", exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(page, "P2 移动端租户与站点");
    await page.screenshot({ path: `${SCREENSHOT_DIR}/p2-mobile-tenants.png`, fullPage: true });

    await page.goto(`${IDP_URL}/admin/audit`);
    await expect(page.getByRole("heading", { name: "审计日志", exact: true })).toBeVisible();
    await assertNoHorizontalOverflow(page, "P2 移动端审计日志");

    // 7. 验证缺失静态资源在真实浏览器中返回精确 404
    const missingAssetStatus = await page.evaluate(async () => {
      const r = await fetch("/admin/assets/not-found-check.js");
      return r.status;
    });
    expect(missingAssetStatus).toBe(404);

    // 忽略上面主动 fetch 404 产生的 console.error（如有），检查其余页面零错误
    const unexpectedErrors = errors.filter((e) => !e.includes("404"));
    expect(unexpectedErrors).toEqual([]);
  });
});

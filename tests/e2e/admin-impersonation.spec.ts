import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const P5_SUPER_EMAIL = process.env.E2E_P5_SUPER_EMAIL || "p5-super@example.com";
const P5_TARGET_EMAIL = process.env.E2E_P5_TARGET_EMAIL || "p5-target@example.com";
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

test.beforeEach(async ({ context }) => {
  await context.route(`${IDP_URL}/**`, async (route) => {
    const headers = { ...route.request().headers(), "cf-connecting-ip": "198.51.100.55" };
    await route.continue({ headers });
  });
});

test.describe("P5 受控冒充与前后台警示横幅 E2E（TC-P5-01/02）", () => {
  test("TC-P5-01/02: 2FA step-up 触发受控冒充 -> 用户端顶部横幅 & 移动端零溢出 -> 一键退出恢复管理员会话并留存审计", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. 超级管理员登录后台并完成 TOTP 2FA 绑定
    await page.goto(`${IDP_URL}/login?return_to=%2Fadmin%2Fusers`);
    await page.getByLabel("邮箱").fill(P5_SUPER_EMAIL);
    await page.locator('input[type="password"]').first().fill(PASSWORD);
    await page.getByRole("button", { name: "登录", exact: true }).click();
    await page.waitForURL((u) => u.pathname.startsWith("/admin"));

    const setup = await page.evaluate(async () => {
      const res = await fetch("/platform/admin/2fa/setup", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      return (await res.json()) as { secret: string };
    });
    const code1 = computeTotp(setup.secret);
    await page.evaluate(async (code) => {
      await fetch("/platform/admin/2fa/verify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
    }, code1);

    await page.reload();
    await expect(page.getByRole("heading", { name: "用户管理", level: 1 })).toBeVisible();

    // 2. 在用户列表中检索定位 P5_TARGET_EMAIL，点击「受控冒充」（2fa/verify 已开启 5 分钟 Step-Up 窗口）
    await page.getByPlaceholder("搜索邮箱、姓名、ID 或 sub…").fill(P5_TARGET_EMAIL);
    await expect(page.getByText(P5_TARGET_EMAIL).first()).toBeVisible();
    await page.getByRole("button", { name: "受控冒充" }).first().click();

    // 3. 切换会话后 /admin 立即触发 403 并渲染「退出冒充并恢复管理员会话」；前往 /account 校验警示横幅与移动端零溢出
    await expect(page.getByTestId("admin-impersonation-stop")).toBeVisible();
    await page.goto(`${IDP_URL}/account`);
    const banner = page.getByTestId("impersonation-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toContainText(P5_TARGET_EMAIL);
    await assertNoHorizontalOverflow(page, "P5 受控冒充 /account 桌面端");

    // 移动端 375x812 视口检查横幅与自助中心零溢出
    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page, "P5 受控冒充 /account 375px 移动端");

    // 4. 在冒充期间访问 /admin/ 会显示 403 卡片上的「退出冒充并恢复管理员会话」按钮；直接点击退出冒充恢复原超管
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${IDP_URL}/admin/users`);
    await expect(page.getByTestId("admin-impersonation-stop")).toBeVisible();
    await page.getByTestId("admin-impersonation-stop").click();

    // 恢复为原超管视图并可正常管理用户与查询审计日志
    await expect(page.getByRole("heading", { name: "用户管理", level: 1 })).toBeVisible();
    await expect(page.getByTestId("admin-impersonation-banner")).toHaveCount(0);

    const auditCheck = await page.evaluate(async () => {
      const res = await fetch("/platform/audit-logs?limit=20", { credentials: "include" });
      return (await res.json()) as { items: Array<{ action: string }> };
    });
    const actions = auditCheck.items.map((i) => i.action);
    expect(actions).toContain("admin.impersonate_started");
    expect(actions).toContain("admin.impersonate_stopped");
    expect(errors).toEqual([]);
  });
});

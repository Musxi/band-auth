import { closeSiteAndReload } from "./tenant-navigation";
import { expect, test, type Page } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const RP_URL = `http://127.0.0.1:${process.env.E2E_RP_PORT || 8788}`;
const RP_CLIENT_ID = process.env.RP_CLIENT_ID || "reference-rp";
const ADMIN_EMAIL = process.env.E2E_USER_EMAIL || "admin@example.com";
const ADMIN_PASSWORD = process.env.E2E_USER_PASSWORD || "AdminPass#2026!";

const SCREENSHOT_DIR = process.env.E2E_SCREENSHOT_DIR || "test-results/ui-review";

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

async function signInThroughLoginPage(page: Page) {
  await expect(page.getByRole("heading", { name: /^登录\s+/ })).toBeVisible();
  await page.getByLabel("邮箱").fill(ADMIN_EMAIL);
  await page.locator('input[type="password"]').first().fill(ADMIN_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
}

test.describe("P1 浏览器自动化验收（workerd + Static Assets + Reference RP）", () => {
  test("TC-P1-19: 未登录打开 /admin/tenants 跳转登录页，登录后回到原路径且支持确认退出", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto(`${IDP_URL}/admin/tenants`);
    await page.waitForURL((url) => url.pathname === "/login");
    expect(new URL(page.url()).searchParams.get("return_to")).toBe("/admin/tenants");
    await assertNoHorizontalOverflow(page, "登录页桌面端");

    await signInThroughLoginPage(page);

    await page.waitForURL((url) => url.pathname === "/admin/tenants");
    await expect(page.getByRole("heading", { name: "租户与站点", exact: true })).toBeVisible();
    await expect(page.getByText(ADMIN_EMAIL).first()).toBeVisible();

    // 切到总览截图
    await page.locator("aside nav").getByRole("button", { name: "总览" }).click();
    await expect(page.getByRole("heading", { name: "总览", exact: true })).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-desktop-overview.png`, fullPage: true });

    // 验证退出登录确认流程并确保平台会话确实失效
    await page.getByRole("button", { name: "管理员账号菜单" }).click();
    await page.getByRole("menuitem", { name: "退出登录" }).click();
    await expect(page.getByText("确认退出管理台？")).toBeVisible();
    await page.getByRole("button", { name: "确认退出" }).click();
    await page.waitForURL((url) => url.pathname === "/login");

    // 退出后再访问 /admin/ 必须重新被导向 /login
    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname === "/login");

    expect(errors).toEqual([]);
  });

  test("TC-P1-22 (桌面端): 7 模块切换、Sheet、ConfirmDialog、CommandMenu、ThemeSwitch 且无横向溢出", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname === "/login");
    await signInThroughLoginPage(page);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));

    const modules = [
      { label: "总览", heading: "总览" },
      { label: "租户与站点", heading: "租户与站点" },
      { label: "用户管理", heading: "用户管理" },
      { label: "会话与回执", heading: "会话与事件回执" },
      { label: "平台策略与通道", heading: "平台策略与通道" },
      { label: "审计日志", heading: "审计日志" },
      { label: "管理员与角色", heading: "管理员与角色" },
    ];

    const desktopNav = page.locator("aside nav");
    for (const mod of modules) {
      await desktopNav.getByRole("button", { name: mod.label }).click();
      await expect(page.getByRole("heading", { name: mod.heading, exact: true, level: 1 })).toBeVisible();
      await assertNoHorizontalOverflow(page, `桌面端模块-${mod.label}`);
    }

    // 测试 SPA 子路由直接刷新不 404
    await page.reload();
    await expect(page.getByRole("heading", { name: "管理员与角色", exact: true })).toBeVisible();

    // 测试租户与站点模块的 DataTable + Sheet 详情抽屉 + 6 步接入向导弹窗
    await desktopNav.getByRole("button", { name: "租户与站点" }).click();
    await page.getByRole("button", { name: "查看详情" }).first().click();
    await expect(page.getByText("当前生效策略与继承来源")).toBeVisible();
    await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-desktop-tenants-sheet.png` });
    await page.getByRole("button", { name: "关闭" }).last().click();

    await page.getByRole("button", { name: "6 步接入向导" }).click();
    await expect(page.getByText("6 步站点接入向导")).toBeVisible();
    await page.keyboard.press("Escape");

    // 测试 CommandMenu 快捷跳转
    await page.getByRole("button", { name: "打开快捷命令面板" }).click();
    const cmdInput = page.getByLabel("搜索命令或模块");
    await expect(cmdInput).toBeVisible();
    await cmdInput.fill("审计");
    await page.getByRole("button", { name: /审计日志/ }).last().click();
    await expect(page.getByRole("heading", { name: "审计日志", exact: true })).toBeVisible();

    // 测试 ThemeSwitch 深色模式切换（等待 CSS 颜色过渡完成后截图复检）
    await page.getByRole("button", { name: "切换主题" }).click();
    await page.getByRole("menuitem", { name: "深色模式" }).click();
    await expect(page.locator("html")).toHaveClass(/dark/);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-desktop-dark.png` });
    await page.getByRole("button", { name: "切换主题" }).click();
    await page.getByRole("menuitem", { name: "浅色模式" }).click();
    await expect(page.locator("html")).toHaveClass(/light/);

    expect(errors).toEqual([]);
  });

  test("TC-P1-22 (移动端 375x812): 抽屉开关、7 模块切换且零横向溢出", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 375, height: 812 });

    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname === "/login");
    await assertNoHorizontalOverflow(page, "移动端登录页");
    await page.screenshot({ path: `${SCREENSHOT_DIR}/auth-mobile-login.png`, fullPage: true });

    await signInThroughLoginPage(page);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));
    await expect(page.getByRole("heading", { name: "总览" })).toBeVisible();
    await assertNoHorizontalOverflow(page, "移动端管理台总览");
    await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-mobile-overview.png`, fullPage: true });

    // 打开移动端导航抽屉并遍历切换全部 7 个模块
    for (const [label, heading] of [
      ["租户与站点", "租户与站点"],
      ["用户管理", "用户管理"],
      ["会话与回执", "会话与事件回执"],
      ["平台策略与通道", "平台策略与通道"],
      ["审计日志", "审计日志"],
      ["管理员与角色", "管理员与角色"],
      ["总览", "总览"],
    ] as const) {
      await page.getByRole("button", { name: "打开导航菜单" }).click();
      const drawerNav = page.getByRole("dialog").locator("nav");
      await expect(drawerNav).toBeVisible();
      if (label === "租户与站点") {
        await page.screenshot({ path: `${SCREENSHOT_DIR}/admin-mobile-drawer.png` });
      }
      await drawerNav.getByRole("button", { name: label }).click();
      await expect(page.getByRole("heading", { name: heading, exact: true, level: 1 })).toBeVisible();
      await assertNoHorizontalOverflow(page, `移动端模块-${label}`);
    }

    expect(errors).toEqual([]);
  });

  test("OIDC 端到端浏览器验收（Reference RP -> IdP 登录 -> UserInfo pairwise sub -> RP 登出）", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // 1. 打开参考 RP 并点击登录
    await page.goto(RP_URL);
    await page.locator("#start-login").click();

    // 2. 跳转同源 IdP 登录页
    await page.waitForURL((url) => url.origin === IDP_URL && url.pathname === "/login");
    expect(new URL(page.url()).searchParams.get("client_id")).toBeTruthy();

    // 3. 登录并自动回调参考 RP
    await signInThroughLoginPage(page);
    await page.waitForURL((url) => url.origin === RP_URL && url.pathname === "/callback");

    await expect(page.getByRole("heading", { name: "OIDC 登录成功" })).toBeVisible();
    const sub = (await page.locator("#rp-sub").textContent())?.trim() ?? "";
    expect(sub.length).toBeGreaterThan(8);
    expect(sub).not.toBe("e2e_admin_user_001"); // pairwise sub
    expect((await page.locator("#rp-email").textContent())?.trim()).toBe(ADMIN_EMAIL);
    expect((await page.locator("#rp-has-rt").textContent())?.trim()).toBe("false");
    expect((await page.locator("#rp-has-uid").textContent())?.trim()).toBe("false");

    // 4. 发起 RP-initiated 退出登录
    await page.locator("#rp-logout").click();
    await page.waitForURL((url) => url.origin === RP_URL && url.pathname === "/logged-out");
    await expect(page.getByRole("heading", { name: "已安全退出" })).toBeVisible();

    // 5. 确认平台会话已清除：再打开 /admin/ 会被重定向回 /login
    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.origin === IDP_URL && url.pathname === "/login");

    expect(errors).toEqual([]);
  });

  test("TC-P1-21: 站点级账户中心（client_id）配置 siteUrl 后呈现「返回网站」按钮", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    // 平台登录后进入站点级账户中心：client_id 解析参考 RP 站点，其 siteUrl 驱动顶栏「返回网站」
    await page.goto(`${IDP_URL}/login`);
    await signInThroughLoginPage(page);
    await page.waitForURL((url) => url.pathname !== "/login");
    await page.goto(`${IDP_URL}/account?client_id=${RP_CLIENT_ID}`);
    await expect(page.getByRole("button", { name: "返回网站" })).toBeVisible();
    await assertNoHorizontalOverflow(page, "站点级账户中心桌面端");

    expect(errors).toEqual([]);
  });

  test("普通站点详情关闭后刷新仍可进入接入向导", async ({ page }) => {
    await page.goto(IDP_URL + "/admin/tenants");
    await page.waitForURL((url) => url.pathname === "/login");
    await signInThroughLoginPage(page);
    await page.getByRole("button", { name: "查看详情" }).first().click();
    await expect(page.getByText("当前生效策略与继承来源")).toBeVisible();
    await closeSiteAndReload(page);
    await expect(page.getByRole("button", { name: "查看详情" }).first()).toBeVisible();
    await page.getByRole("button", { name: "6 步接入向导" }).click();
    await expect(page.getByText("6 步站点接入向导")).toBeVisible();
    await page.keyboard.press("Escape");
  });

  test("TC-P1-23: 品牌白标编辑器 ThemeSpec v1（语义色/布局/深色色板）可视化编辑、保存与持久化", async ({ page }) => {
    const errors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    await page.goto(`${IDP_URL}/admin/`);
    await page.waitForURL((url) => url.pathname === "/login");
    await signInThroughLoginPage(page);
    await page.waitForURL((url) => url.pathname.startsWith("/admin"));

    // 租户与站点 -> 选中平台示范租户 -> 品牌白标 Tab -> 统一主题令牌
    await page.locator("aside nav").getByRole("button", { name: "租户与站点" }).click();
    await page.getByText("平台示范租户").first().click();
    await page.getByRole("tab", { name: "品牌白标" }).click();
    await expect(page.getByText("统一主题令牌（ThemeSpec v1）")).toBeVisible();

    // v1 字段渲染：警告语义色 + 布局令牌
    const warningColor = page.getByLabel("警告色", { exact: true });
    const controlHeight = page.getByLabel("控件高度");
    const maxWidth = page.getByLabel("卡片最大宽度");
    await expect(warningColor).toBeVisible();
    await expect(controlHeight).toBeVisible();
    await expect(maxWidth).toBeVisible();
    // 等待首次品牌加载回填完成（表单由禁用转为可用），避免加载重置覆盖抢先输入
    await expect(warningColor).toBeEnabled();

    await warningColor.fill("#B45309");
    await controlHeight.fill("40px");
    await maxWidth.fill("460px");

    // 展开深色独立色板并填写深色主色
    await page.locator("summary", { hasText: "深色模式独立色板" }).click();
    const darkPrimary = page.getByLabel("深色主色");
    await expect(darkPrimary).toBeVisible();
    await darkPrimary.fill("#38BDF8");
    await expect(warningColor).toHaveValue("#B45309");
    await assertNoHorizontalOverflow(page, "品牌编辑器 ThemeSpec v1 桌面端");

    // 保存（品牌写入无需 step-up TOTP）；成功提示同时出现在全局 status 吐司与面板内通知，取其一即可
    await page.getByRole("button", { name: "保存品牌配置" }).click();
    await expect(page.getByText("用户池品牌配置已保存").first()).toBeVisible();

    // 经 API 复核 ThemeSpec v1 令牌确实持久化
    const persisted = await page.evaluate(async () => {
      const res = await fetch("/platform/pools/pool_e2e_demo_default", { credentials: "include" });
      const data = await res.json();
      return data?.pool?.branding?.theme ?? null;
    });
    expect(persisted).toBeTruthy();
    expect(persisted.schemaVersion).toBe(1);
    expect(persisted.color?.warning).toBe("#B45309");
    expect(persisted.layout?.controlHeight).toBe("40px");
    expect(persisted.layout?.maxWidth).toBe("460px");
    expect(persisted.colorDark?.primary).toBe("#38BDF8");

    expect(errors).toEqual([]);
  });

  test("用户端页面布局与安全检查（桌面 + 移动零横向溢出）", async ({ page }) => {
    const errors = trackPageErrors(page);
    const paths = ["/", "/login", "/forgot-password", "/reset-password", "/verify-email"];

    for (const vp of [
      { name: "desktop", width: 1280, height: 800 },
      { name: "mobile", width: 375, height: 812 },
    ]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      for (const p of paths) {
        await page.goto(`${IDP_URL}${p}`);
        await page.waitForLoadState("networkidle");
        await assertNoHorizontalOverflow(page, `${vp.name} ${p}`);
      }
    }

    expect(errors).toEqual([]);
  });
});

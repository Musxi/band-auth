import { createHmac } from "node:crypto";
import { expect, test, type Browser, type Page } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const RP_URL = `http://127.0.0.1:${process.env.E2E_RP_PORT || 8788}`;
const P6_SUPER_A_EMAIL = process.env.E2E_P6_SUPER_A_EMAIL || "p6-super-a@example.com";
const P6_SUPER_B_EMAIL = process.env.E2E_P6_SUPER_B_EMAIL || "p6-super-b@example.com";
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

async function signInAdminAndEnsure2FA(browser: Browser, email: string) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });
  await context.route(`${IDP_URL}/**`, async (route) => {
    const headers = { ...route.request().headers(), "cf-connecting-ip": "198.51.100.66" };
    await route.continue({ headers });
  });
  const page = await context.newPage();
  const errors = trackPageErrors(page);

  await page.goto(`${IDP_URL}/login?return_to=${encodeURIComponent("/admin")}`, {
    waitUntil: "networkidle",
  });
  await page.getByLabel("邮箱").fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL((u) => u.pathname.startsWith("/admin"), { timeout: 15_000 });

  const meRes = await page.evaluate(async () => {
    const r = await fetch("/platform/me", { credentials: "include" });
    return r.json();
  });

  let totpSecret = "";
  if (!meRes?.security?.twoFactorEnabled) {
    const setupRes = await page.evaluate(async () => {
      const r = await fetch("/platform/admin/2fa/setup", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      return r.json();
    });
    totpSecret = setupRes.secret;
    const code = computeTotp(setupRes.secret);
    await page.evaluate(async (c: string) => {
      await fetch("/platform/admin/2fa/verify", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: c }),
      });
    }, code);
    await page.reload({ waitUntil: "networkidle" });
  }

  return { context, page, errors, totpSecret };
}

test.beforeEach(async ({ context }) => {
  await context.route(`${IDP_URL}/**`, async (route) => {
    const headers = { ...route.request().headers(), "cf-connecting-ip": "198.51.100.66" };
    await route.continue({ headers });
  });
});

test.describe("P6 管理后台系统升级控制台与双人审批 E2E（TC-P6-28）", () => {
  test("第 8 模块渲染、冷却期豁免触发、OIDC 同步 8 项校验、Schema Diff 确认与双人审批全链路", async ({
    browser,
    request,
  }) => {
    // 重置 Mock 状态
    const resetRes = await request.post(`${RP_URL}/mock-upgrade/reset`, { data: {} });
    expect(resetRes.ok()).toBe(true);

    // 1. 超级管理员 A 登录管理后台并进入「系统升级」模块
    const adminA = await signInAdminAndEnsure2FA(browser, P6_SUPER_A_EMAIL);
    try {
      await adminA.page.getByRole("button", { name: "系统升级" }).first().click();
      await expect(adminA.page.getByText("系统升级与自动校验控制台")).toBeVisible();
      await expect(adminA.page.getByText(/当前锁定核心版本：1\.7\.29/)).toBeVisible();
      await expect(adminA.page.getByText("关联 Renovate PR #88")).toBeVisible();
      await expect(adminA.page.getByText("全子包已对齐")).toBeVisible();
      await expect(adminA.page.getByText("Provenance 已签名")).toBeVisible();
      await expect(adminA.page.getByText(/带外应急回滚标准操作/)).toBeVisible();

      // 验证桌面端无横向溢出
      await assertNoHorizontalOverflow(adminA.page, "P6 upgrades desktop");

      // 冷却期未勾选豁免时按钮禁用
      const triggerBtn = adminA.page.getByRole("button", { name: "一键触发校验升级" });
      await expect(triggerBtn).toBeDisabled();

      // 勾选安全公告豁免并触发校验
      await adminA.page.getByText(/紧急安全公告豁免/).click();
      await expect(triggerBtn).toBeEnabled();
      await triggerBtn.click();

      await adminA.page.locator("#high-risk-reason").fill("E2E 应急升级至 1.7.30 演练");
      if (adminA.totpSecret) {
        const totpField = adminA.page.locator("#high-risk-totp");
        if (await totpField.isVisible()) {
          await totpField.fill(computeTotp(adminA.totpSecret));
        }
      }
      await adminA.page.getByRole("button", { name: "确认触发校验" }).click();

      await expect(adminA.page.getByText("任务详情：1.7.29 → 1.7.30")).toBeVisible();
      await expect(adminA.page.getByText("复用 Renovate PR")).toBeVisible();

      // 获取当前 runId 并用 mock-oidc 签发真实 RS256 JWT 上报 8 项通过 + 非空增量 SQL Diff
      const statusJson = (await adminA.page.evaluate(async () => {
        const r = await fetch("/platform/upgrades/status", { credentials: "include" });
        return r.json();
      })) as { activeRun?: { id: string } };
      const runId = statusJson.activeRun?.id;
      expect(runId).toBeTruthy();

      const signRes = await request.post(`${RP_URL}/mock-oidc/sign`, {
        data: {
          iss: `${RP_URL}/mock-oidc`,
          aud: IDP_URL,
          repository: "example-org/idp-platform",
          workflow_ref: "example-org/idp-platform/.github/workflows/upgrade-verify.yml@refs/heads/main",
          ref: "refs/heads/main",
          event_name: "workflow_dispatch",
          run_id: "e2e_wfr_1",
          sha: "e2e_sha_88",
          jti: `e2e_jti_${Date.now()}`,
          exp: Math.floor(Date.now() / 1000) + 300,
        },
      });
      expect(signRes.ok()).toBe(true);
      const { token } = (await signRes.json()) as { token: string };

      const syncRes = await request.post(`${IDP_URL}/platform/upgrades/${runId}/sync`, {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        data: {
          status: "awaiting_approval",
          prNumber: 88,
          checks: [
            { key: "guardrails", status: "passed", durationMs: 1100 },
            { key: "typecheck", status: "passed", durationMs: 2200 },
            { key: "migration", status: "passed", durationMs: 600 },
            { key: "bundle", status: "passed", durationMs: 1800 },
            { key: "vitest", status: "passed", durationMs: 4200 },
            { key: "coupling_regression", status: "passed", durationMs: 1500 },
            { key: "oidc_conformance", status: "passed", durationMs: 2400 },
            { key: "e2e", status: "passed", durationMs: 7300 },
          ],
          schemaDiffSql: 'alter table "cidTenant" add column "e2eDrillHint" text;',
        },
      });
      expect(syncRes.ok()).toBe(true);

      // 超管 A 刷新页面看到 8 项全部 passed、Schema Diff、且双人审批隔离阻止自批
      await adminA.page.getByRole("button", { name: "刷新版本检测" }).click();
      await expect(adminA.page.getByText("待双人审批发布").first()).toBeVisible();
      await expect(adminA.page.getByText('alter table "cidTenant" add column "e2eDrillHint" text;').first()).toBeVisible();
      await expect(adminA.page.getByText(/双人审批隔离规则生效/)).toBeVisible();
      await expect(adminA.page.getByRole("button", { name: "批准并触发灰度发布" })).toBeDisabled();

      // 移动端 375x812 适配无横向溢出检查
      await adminA.page.setViewportSize({ width: 375, height: 812 });
      await assertNoHorizontalOverflow(adminA.page, "P6 upgrades mobile 375px");
      expect(adminA.errors).toEqual([]);
    } finally {
      await adminA.context.close();
    }

    // 2. 切换至另一超级管理员 B 登录，审阅 Schema Diff 并执行双人审批发布
    const adminB = await signInAdminAndEnsure2FA(browser, P6_SUPER_B_EMAIL);
    try {
      await adminB.page.getByRole("button", { name: "系统升级" }).first().click();
      await expect(adminB.page.getByText("待双人审批发布").first()).toBeVisible();

      // 未勾选 Schema Diff 审阅复选框前，批准按钮必须保持禁用
      const approveBtn = adminB.page.getByRole("button", { name: "批准并触发灰度发布" });
      await expect(approveBtn).toBeDisabled();

      await adminB.page.getByText(/我已完整审阅上述增量迁移 SQL 与 Schema Diff/).click();
      await expect(approveBtn).toBeEnabled();
      await approveBtn.click();

      await adminB.page.locator("#high-risk-reason").fill("双人复核通过，批准灰度发布");
      if (adminB.totpSecret) {
        const totpField = adminB.page.locator("#high-risk-totp");
        if (await totpField.isVisible()) {
          await totpField.fill(computeTotp(adminB.totpSecret));
        }
      }
      await adminB.page.getByRole("button", { name: "确认执行" }).or(
        adminB.page.getByRole("button", { name: "批准发布" }),
      ).click();

      await expect(adminB.page.getByText("灰度发布中").first()).toBeVisible();

      // 验证 mock-github 确实收到了 upgrade-release.yml dispatch
      const stateRes = await request.get(`${RP_URL}/mock-upgrade/state`);
      const state = (await stateRes.json()) as { dispatches: Array<{ workflow: string }> };
      expect(state.dispatches.some((d) => d.workflow === "upgrade-release.yml")).toBe(true);

      // 进入「审计日志」检查升版动作已入账
      await adminB.page.getByRole("button", { name: "审计日志" }).first().click();
      await expect(adminB.page.getByText(/upgrade\.approve|upgrade\.trigger/).first()).toBeVisible();
      expect(adminB.errors).toEqual([]);
    } finally {
      await adminB.context.close();
    }
  });
});

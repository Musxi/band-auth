import { createHmac } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";

const IDP_URL = `http://localhost:${process.env.E2E_IDP_PORT || 8787}`;
const RP_URL = `http://127.0.0.1:${process.env.E2E_RP_PORT || 8788}`;
const SUPER_EMAIL = process.env.E2E_M6_SUPER_EMAIL || "m6-super@example.com";
const WIDGET_SUPER_EMAIL = process.env.E2E_M6_WIDGET_SUPER_EMAIL || "m6-widget-super@example.com";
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

async function signInAdminAndBind2fa(page: Page, email = SUPER_EMAIL): Promise<string> {
  await page.goto(`${IDP_URL}/login`);
  await page.getByLabel("邮箱").fill(email);
  await page.locator('input[type="password"]').first().fill(PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL((u) => u.pathname !== "/login");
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
  const status = await page.evaluate(async (code) => {
    const res = await fetch("/platform/admin/2fa/verify", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code }),
    });
    return res.status;
  }, computeTotp(secret));
  expect(status).toBe(200);
  await page.reload();
  return secret;
}

test.describe.serial("M4-M6 控制台升级、池能力与短信网关面板、Widget 嵌入安全边界与样式隔离 E2E", () => {
  let adminSecret = "";

  test("M6-E2E-05: 控制台新版用户管理全操作 + 租户池能力勾选保存 + 短信网关与 Webhook 面板", async ({
    page,
  }) => {
    const errors = trackPageErrors(page);
    await page.setExtraHTTPHeaders({ "cf-connecting-ip": "198.51.100.171" });
    await page.setViewportSize({ width: 1280, height: 800 });

    adminSecret = await signInAdminAndBind2fa(page);

    // 1. 进入「用户管理」，验证 @band-auth/react/admin <UsersManagement />、租户阻断与墓碑 Tab
    const desktopNav = page.locator("aside nav");
    await desktopNav.getByRole("button", { name: "用户管理" }).click();
    await expect(page.getByRole("heading", { name: "用户管理", level: 1 })).toBeVisible();
    await expect(page.getByRole("tab", { name: "全局与池用户管理" })).toBeVisible();
    await expect(page.getByRole("tab", { name: "租户访问阻断" })).toBeVisible();
    await expect(page.getByRole("tab", { name: /365 天多标识符墓碑/ })).toBeVisible();
    await expect(page.getByRole("button", { name: "创建用户" })).toBeVisible();
    await assertNoHorizontalOverflow(page, "M6 控制台用户管理桌面端");

    // 2. 通过新版 <UsersManagement /> 弹窗创建用户并检验列表呈现
    const createdEmail = `m6-console-${Date.now().toString(36)}@example.com`;
    await page.getByRole("button", { name: "创建用户" }).click();
    await page.getByLabel(/邮箱地址/).fill(createdEmail);
    await page.getByLabel(/显示名称/).fill("控制台新建用户");
    await page.getByLabel(/登录密码/).fill("ConsoleUser#2026!");
    await page.getByRole("dialog").locator('button[type="submit"]').click();
    await expect(page.getByText(createdEmail).first()).toBeVisible();

    // 3. 进入「租户与站点」-> 选中平台示范租户 -> 验证「池能力」「短信网关」「Webhooks」面板
    await desktopNav.getByRole("button", { name: "租户与站点" }).click();
    await expect(page.getByText("平台示范租户").first()).toBeVisible();
    await page.getByText("平台示范租户").first().click();

    // 3a. 池能力勾选面板
    await page.getByRole("tab", { name: "池能力" }).click();
    await expect(page.getByText("用户池能力裁剪开关")).toBeVisible();
    await expect(page.getByText("组织与团队协同（Organization）")).toBeVisible();
    await expect(page.getByText("设备码授权（RFC 8628）")).toBeVisible();

    await page.getByRole("button", { name: "保存池能力配置" }).click();
    await expect(page.getByText("确认保存用户池能力配置")).toBeVisible();
    const reasonInput = page.getByLabel(/操作原因/);
    await expect(reasonInput).toBeVisible();
    await reasonInput.fill("M6 E2E 池能力保存验证");
    const totpInput = page.getByLabel(/TOTP 6 位验证码/);
    await expect(totpInput).toBeVisible();
    expect(adminSecret).toBeTruthy();
    await totpInput.fill(computeTotp(adminSecret));
    await page.getByRole("button", { name: "确认保存" }).click();
    await expect(page.getByText(/能力开关配置已生效/)).toBeVisible();

    // 3b. 短信网关面板（验证 UI、私网 SSRF 拦截与合法 HTTPS 保存返 whsec_）
    await page.getByRole("tab", { name: "短信网关" }).click();
    await expect(page.getByText(/用户池自定义短信网关/)).toBeVisible();
    await expect(page.getByText(/未验证（phone_otp 受限）/)).toBeVisible();

    const smsGatewayApiCheck = await page.evaluate(
      async ({ code }) => {
        const headers = { "Content-Type": "application/json" };
        // 非 HTTPS 明文地址必须被 400 拒绝
        const badRes = await fetch("/platform/pools/pool_e2e_demo_default/sms-gateway", {
          method: "PUT",
          credentials: "include",
          headers,
          body: JSON.stringify({
            enabled: true,
            endpointUrl: "http://sms.example.com/sms-hook",
            ...(code ? { totpCode: code } : {}),
          }),
        });
        // 合法公网 HTTPS 地址可保存并签发 Standard Webhooks whsec_ 密钥
        const okRes = await fetch("/platform/pools/pool_e2e_demo_default/sms-gateway", {
          method: "PUT",
          credentials: "include",
          headers,
          body: JSON.stringify({
            enabled: true,
            endpointUrl: "https://sms.example.com/webhooks/band-auth",
            cooldownSeconds: 60,
            dailyLimit: 20,
            ...(code ? { totpCode: code } : {}),
          }),
        });
        const okBody = await okRes.json().catch(() => ({}));
        return {
          badStatus: badRes.status,
          okStatus: okRes.status,
          secret: typeof okBody?.secret === "string" ? okBody.secret : "",
          verified: Boolean(okBody?.gateway?.verified),
        };
      },
      { code: adminSecret ? computeTotp(adminSecret) : "" },
    );
    expect(smsGatewayApiCheck.badStatus).toBe(400);
    expect(smsGatewayApiCheck.okStatus).toBe(200);
    expect(smsGatewayApiCheck.secret.startsWith("whsec_")).toBe(true);
    expect(smsGatewayApiCheck.verified).toBe(false);

    // 3c. Webhooks 面板（验证组件渲染 + SSRF 拦截 + 合法订阅创建返 whsec_ 密钥）
    await page.getByRole("tab", { name: "Webhooks" }).click();
    await expect(page.getByText(/Webhook/).first()).toBeVisible();
    const webhookApiCheck = await page.evaluate(
      async ({ code }) => {
        const headers = { "Content-Type": "application/json" };
        const ssrfRes = await fetch("/platform/tenants/ten_e2e_demo_001/webhooks", {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            poolId: "pool_e2e_demo_default",
            url: "https://169.254.169.254/latest/meta-data",
            events: ["user.created"],
            ...(code ? { totpCode: code } : {}),
          }),
        });
        const createRes = await fetch("/platform/tenants/ten_e2e_demo_001/webhooks", {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            poolId: "pool_e2e_demo_default",
            url: "https://hooks.example.com/band-auth/events",
            events: ["user.created", "user.banned"],
            ...(code ? { totpCode: code } : {}),
          }),
        });
        const created = await createRes.json().catch(() => ({}));
        return {
          ssrfStatus: ssrfRes.status,
          createStatus: createRes.status,
          secret: typeof created?.secret === "string" ? created.secret : "",
        };
      },
      { code: adminSecret ? computeTotp(adminSecret) : "" },
    );
    expect(webhookApiCheck.ssrfStatus).toBe(400);
    expect(webhookApiCheck.createStatus).toBe(201);
    expect(webhookApiCheck.secret.startsWith("whsec_")).toBe(true);

    // 移动端 375x812 零横向溢出
    await page.setViewportSize({ width: 375, height: 812 });
    await assertNoHorizontalOverflow(page, "M6 租户扩展面板移动端");
    expect(errors).toEqual([]);
  });

  test("M6-E2E-06: Widget 嵌入安全矩阵（令牌续签、缺 scope 403、跨池 403、impersonate 禁显、.band-auth 样式隔离不污染宿主）", async ({
    page,
    browser,
    request,
  }) => {
    const errors = trackPageErrors(page);
    await page.setExtraHTTPHeaders({ "cf-connecting-ip": "198.51.100.172" });
    const adminSecret06 = await signInAdminAndBind2fa(page, WIDGET_SUPER_EMAIL);
    expect(adminSecret06).toBeTruthy();

    // 1. 以管理员准备两个隔离租户（租户 A 允许 RP_URL CORS 与 widgets:issue + users:read，租户 B 用于跨池拦截验证）
    const stamp = Date.now().toString(36);
    const slugA = `m6-wgt-a-${stamp}`;
    const slugB = `m6-wgt-b-${stamp}`;

    const envSetup = await page.evaluate(
      async ({ sA, sB, rpOrigin, totpCode }) => {
        const headers = { "Content-Type": "application/json" };
        const mk = async (name: string, slug: string) => {
          const tRes = await fetch("/platform/tenants", {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({ name, slug }),
          });
          const tData = await tRes.json();
          const sRes = await fetch("/platform/sites", {
            method: "POST",
            credentials: "include",
            headers,
            body: JSON.stringify({
              tenantId: tData.tenant.id,
              poolId: tData.defaultPool.id,
              displayName: `${name} App`,
              redirectUris: [`https://${slug}.example.test/callback`],
              allowedCorsOrigins: [rpOrigin],
              m2mScopes: ["users:read", "widgets:issue"],
            }),
          });
          const sData = await sRes.json();
          if (!sRes.ok) {
            throw new Error(`create site failed (${sRes.status}): ${JSON.stringify(sData)}`);
          }
          return { tenant: tData.tenant, pool: tData.defaultPool, site: sData.site, credentials: sData.credentials };
        };
        const a = await mk("Widget Host A", sA);
        const b = await mk("Widget Host B", sB);

        // 在池 A 创建站点管理员账号、授予 site_admin 权限并解析其在站点 A 的 pairwise actorSub
        const actorCreateRes = await fetch("/platform/users", {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            email: `wgt-admin-${sA}@example.com`,
            name: "Widget 池管理员",
            password: "WidgetAdmin#2026!",
            emailVerified: true,
            poolId: a.pool.id,
          }),
        });
        const actorCreated = await actorCreateRes.json();
        const actorUserId = String(actorCreated?.user?.id ?? "");
        if (!actorCreateRes.ok || !actorUserId) {
          throw new Error(`create pool actor failed (${actorCreateRes.status}): ${JSON.stringify(actorCreated)}`);
        }

        const grantRes = await fetch("/platform/admins", {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({
            userId: actorUserId,
            role: "site_admin",
            tenantId: a.tenant.id,
            siteId: a.site.id,
            ...(totpCode ? { totpCode } : {}),
          }),
        });
        if (!grantRes.ok) {
          throw new Error(`grant site_admin failed (${grantRes.status})`);
        }
        const subRes = await fetch(`/platform/sites/${a.site.id}/sub-resolve`, {
          method: "POST",
          credentials: "include",
          headers,
          body: JSON.stringify({ userId: actorUserId }),
        });
        const subData = await subRes.json();
        return { a, b, actorSub: String(subData?.sub ?? "") };
      },
      {
        sA: slugA,
        sB: slugB,
        rpOrigin: RP_URL,
        totpCode: adminSecret06 ? computeTotp(adminSecret06) : "",
      },
    );

    const basicA = `Basic ${Buffer.from(`${envSetup.a.credentials.clientId}:${envSetup.a.credentials.clientSecret}`).toString("base64")}`;
    const actorSub = envSetup.actorSub;
    expect(actorSub).toBeTruthy();

    // 触发池 A 按需生成 Ed25519 JWKS
    const jwksRes = await request.get(`${IDP_URL}/t/${slugA}/jwks`);
    expect(jwksRes.status()).toBe(200);

    // 验证越权申请未授权 scope (widgets:users:manage) 返回 403
    const overScopeRes = await request.post(`${IDP_URL}/t/${slugA}/platform/widgets/token`, {
      headers: { Authorization: basicA },
      data: { actorSub, scopes: ["widgets:users:manage"] },
    });
    expect(overScopeRes.status()).toBe(403);

    // 签发第一枚仅读 scope 的 15 分钟 Widget Token
    const issueToken = async () => {
      const res = await request.post(`${IDP_URL}/t/${slugA}/platform/widgets/token`, {
        headers: { Authorization: basicA },
        data: { actorSub, scopes: ["widgets:users:read"] },
      });
      expect(res.status()).toBe(200);
      const body = (await res.json()) as { token: string; tokenType: string; expiresIn: number };
      expect(body.tokenType).toBe("Bearer");
      expect(body.expiresIn).toBe(900);
      return body.token;
    };

    const token1 = await issueToken();
    const token2 = await issueToken();

    // 2. 打开第三方业务宿主页面 /widget-host（加载真实编译后的 @band-auth/react/admin 与 styles.css）
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const hostPage = await hostCtx.newPage();
    const hostErrors = trackPageErrors(hostPage);

    let firstExpiredIntercepted = false;
    await hostPage.route(`${IDP_URL}/t/${slugA}/platform/widgets/api/users*`, async (route) => {
      if (route.request().method() === "GET" && !firstExpiredIntercepted) {
        firstExpiredIntercepted = true;
        await route.fulfill({
          status: 401,
          headers: {
            "content-type": "application/json",
            "access-control-allow-origin": RP_URL,
            "access-control-allow-credentials": "true",
          },
          body: JSON.stringify({
            error: "widget_token_expired",
            code: "widget_token_expired",
            message: "Widget 访问令牌已过期，请续期",
          }),
        });
        return;
      }
      await route.fallback();
    });

    try {
      await hostPage.goto(`${RP_URL}/widget-host`);
      await expect(hostPage.locator("#host-sentinel")).toBeVisible();
      await hostPage.waitForFunction(
        () => typeof (window as { mountBandAuthWidget?: unknown }).mountBandAuthWidget === "function",
      );

      // 真实挂载 <BandAuthProvider transport={{ kind: "widget", baseUrl, getToken }}><UsersManagement /></BandAuthProvider>
      await hostPage.evaluate(
        ({ baseUrl, t1, t2 }) => {
          const w = window as unknown as {
            __widgetGetTokenCalls?: number;
            mountBandAuthWidget: (
              target: string,
              opts: { baseUrl: string; getToken: () => Promise<string> },
            ) => () => void;
          };
          w.__widgetGetTokenCalls = 0;
          w.mountBandAuthWidget("#widget-mount", {
            baseUrl,
            getToken: async () => {
              w.__widgetGetTokenCalls = (w.__widgetGetTokenCalls ?? 0) + 1;
              return w.__widgetGetTokenCalls === 1 ? t1 : t2;
            },
          });
        },
        { baseUrl: `${IDP_URL}/t/${slugA}`, t1: token1, t2: token2 },
      );

      // 2a. 在真实 <UsersManagement /> DOM 中断言列表渲染、自动续期重试与「模拟登录」严禁渲染
      const widgetRoot = hostPage.locator("[data-band-auth-users-management]");
      await expect(widgetRoot).toBeVisible();
      await expect(widgetRoot).toHaveAttribute("data-transport", "widget");
      await expect(hostPage.getByText(`wgt-admin-${slugA}@example.com`)).toBeVisible();
      await expect(hostPage.getByText("Widget 池管理员")).toBeVisible();
      expect(firstExpiredIntercepted).toBe(true);
      const tokenCalls = await hostPage.evaluate(
        () => (window as { __widgetGetTokenCalls?: number }).__widgetGetTokenCalls ?? 0,
      );
      expect(tokenCalls).toBeGreaterThanOrEqual(2);
      await expect(hostPage.locator("[data-admin-impersonate-btn]")).toHaveCount(0);
      await expect(hostPage.locator("#widget-mount")).not.toContainText("模拟登录");
      await expect(hostPage.locator("#widget-mount")).not.toContainText("受控冒充");

      // 2b. 断言 .band-auth 样式隔离：真实渲染组件后宿主样式零污染
      const isolationMetrics = await hostPage.evaluate(async () => {
        const cssRes = await fetch("/widget-assets/styles.css");
        const cssText = await cssRes.text();
        const bodyStyle = getComputedStyle(document.body);
        const sentinelStyle = getComputedStyle(document.getElementById("host-sentinel")!);
        return {
          cssHasBandAuthScope: cssText.includes(".band-auth"),
          bodyColor: bodyStyle.color,
          bodyFontSize: bodyStyle.fontSize,
          sentinelColor: sentinelStyle.color,
          sentinelPadding: sentinelStyle.padding,
          sentinelBorderColor: sentinelStyle.borderTopColor,
        };
      });

      expect(isolationMetrics.cssHasBandAuthScope).toBe(true);
      expect(isolationMetrics.bodyColor).toBe("rgb(220, 38, 38)");
      expect(isolationMetrics.bodyFontSize).toBe("19px");
      expect(isolationMetrics.sentinelColor).toBe("rgb(16, 185, 129)");
      expect(isolationMetrics.sentinelPadding).toBe("13px");
      expect(isolationMetrics.sentinelBorderColor).toBe("rgb(59, 130, 246)");

      // 2c. 浏览器真跨源 Widget API 越权矩阵：缺 scope 写操作 403 -> 跨池 403 -> 冒充精确拒绝
      const matrix = await hostPage.evaluate(
        async ({ idpUrl, sA, sB, renewedToken }) => {
          // 1) 缺 widgets:users:manage scope 执行 POST 创建用户 -> 403
          const missingScopeRes = await fetch(`${idpUrl}/t/${sA}/platform/widgets/api/users`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${renewedToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({ email: "no-scope@example.com", name: "Denied" }),
          });

          // 2) 跨池越权：持池 A Widget Token 调池 B Widget API -> 精确 403 pool_mismatch
          const crossPoolRes = await fetch(`${idpUrl}/t/${sB}/platform/widgets/api/me`, {
            headers: { Authorization: `Bearer ${renewedToken}` },
          });

          // 3) 持 Widget Token 跨源浏览器调 /admin/impersonate-user 与 /platform/admin/impersonate 均受 R1-14 平台 CORS 隔离阻断
          let impersonateCorsBlocked = false;
          try {
            await fetch(`${idpUrl}/t/${sA}/admin/impersonate-user`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${renewedToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ userId: "any-user-id" }),
            });
          } catch {
            impersonateCorsBlocked = true;
          }
          let platformCorsBlocked = false;
          try {
            await fetch(`${idpUrl}/t/${sA}/platform/admin/impersonate`, {
              method: "POST",
              headers: {
                Authorization: `Bearer ${renewedToken}`,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({ targetUserId: "any-user-id", reason: "widget_forbidden" }),
            });
          } catch {
            platformCorsBlocked = true;
          }

          return {
            missingScopeStatus: missingScopeRes.status,
            crossPoolStatus: crossPoolRes.status,
            impersonateCorsBlocked,
            platformCorsBlocked,
          };
        },
        { idpUrl: IDP_URL, sA: slugA, sB: slugB, renewedToken: token2 },
      );

      expect(matrix.missingScopeStatus).toBe(403);
      expect(matrix.crossPoolStatus).toBe(403);
      expect(matrix.impersonateCorsBlocked).toBe(true);
      expect(matrix.platformCorsBlocked).toBe(true);

      // 直连服务端验证 /admin/impersonate-user -> 精确 403，/platform/admin/impersonate -> 精确 401
      const impersonateDirectRes = await request.post(`${IDP_URL}/t/${slugA}/admin/impersonate-user`, {
        headers: { Authorization: `Bearer ${token2}`, Origin: IDP_URL },
        data: { userId: "any-user-id" },
      });
      expect(impersonateDirectRes.status()).toBe(403);
      const platformImpersonateRes = await request.post(`${IDP_URL}/t/${slugA}/platform/admin/impersonate`, {
        headers: { Authorization: `Bearer ${token2}`, Origin: IDP_URL },
        data: { targetUserId: "any-user-id", reason: "widget_forbidden" },
      });
      expect(platformImpersonateRes.status()).toBe(401);

      expect(hostErrors).toEqual([]);
    } finally {
      await hostCtx.close();
    }

    expect(errors).toEqual([]);
  });
});

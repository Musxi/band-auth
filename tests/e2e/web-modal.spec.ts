import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

const DIST = resolve("sdks/web/dist");

function fixtureHtml(options: Record<string, unknown>): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head><meta charset="utf-8" /><title>Band Auth Web Modal Fixture</title></head>
  <body style="margin:0;font-family:sans-serif;background:#e2e8f0">
    <main>
      <button id="open-btn" type="button">打开登录弹窗</button>
      <div id="auth-root"></div>
    </main>
    <script type="module">
      import { mountBandAuthModal } from "/index.js";
      const options = ${JSON.stringify(options)};
      const modal = mountBandAuthModal("#auth-root", {
        ...options,
        onSuccess(detail) { window.__modalSuccess = detail; },
        onError(detail) { window.__modalError = detail; },
      });
      window.__modal = modal;
      document.getElementById("open-btn").addEventListener("click", () => modal.open());
    </script>
  </body>
</html>`;
}

async function mountFixture(page: import("@playwright/test").Page, options: Record<string, unknown>) {
  const chunk = (await import("node:fs")).readdirSync(DIST).find((name) => /^modal-bootstrap-.*\.js$/.test(name));
  if (!chunk) throw new Error("modal chunk missing");
  const files = new Map<string, string>([
    ["/", fixtureHtml(options)],
    ["/index.js", readFileSync(resolve(DIST, "index.js"), "utf8")],
    [`/${chunk}`, readFileSync(resolve(DIST, chunk), "utf8")],
  ]);
  await page.route("https://web-modal.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (files.has(url.pathname)) {
      const body = files.get(url.pathname)!;
      const contentType = url.pathname.endsWith(".js") ? "text/javascript; charset=utf-8" : "text/html; charset=utf-8";
      await route.fulfill({ status: 200, contentType, body });
      return;
    }
    if (url.pathname === "/api/auth/band/platform/login-methods") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          clientId: "cs_live_demo",
          effectiveMethods: ["email_password"],
          socialProviders: [],
          turnstile: { enabled: false, siteKey: null },
        }),
      });
      return;
    }
    if (url.pathname === "/api/auth/band/platform/branding") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ mode: "tenant", branding: { brandName: "Acme", primaryColor: "#0F766E", theme: { preset: "minimal-saas" } } }),
      });
      return;
    }
    if (url.pathname === "/api/auth/band/account/session" || url.pathname === "/api/auth/session") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ authenticated: false, session: null, user: null }),
      });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "not_found" }) });
  });
  await page.goto("https://web-modal.test/");
}

test("Web Component 弹窗：Shadow DOM、主题变量、portal 挂载、open/close 状态与事件", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });
  await mountFixture(page, {
    bffBasePath: "/api/auth",
    clientId: "cs_live_demo",
    returnTo: "/dashboard",
    locale: "zh-CN",
    themeMode: "light",
    hidePlatformBrand: true,
    initialBranding: {
      mode: "tenant",
      branding: {
        brandName: "Acme",
        primaryColor: "#0F766E",
        darkMode: "light",
        theme: { preset: "minimal-saas", color: { primary: "#0F766E" }, radius: "10px" },
      },
    },
    initialSession: null,
  });

  // 自定义元素已升级并挂在 DOM 上
  const host = page.locator("band-auth-signin-modal");
  await expect(host).toHaveCount(1);

  // 打开弹窗：点击宿主按钮触发 modal.open()
  await page.locator("#open-btn").click();
  const portal = page.locator("band-auth-signin-modal").locator("[data-band-modal-portal]");
  await expect(portal).toContainText("登录 Acme");
  const modalDialog = portal.locator("[role='dialog'][aria-modal='true']");
  await expect(modalDialog).toBeVisible();
  await expect(modalDialog).toHaveAttribute("aria-labelledby", /_r_/);

  // Host 上写入统一主题 CSS 变量，且 data-ba-theme 生效
  const hostTheme = await page.evaluate(() => {
    const el = document.querySelector("band-auth-signin-modal") as HTMLElement;
    return {
      primary: el.style.getPropertyValue("--primary"),
      radius: el.style.getPropertyValue("--radius-md"),
      surface: el.style.getPropertyValue("--card"),
      theme: el.getAttribute("data-ba-theme"),
    };
  });
  expect(hostTheme.primary).toBe("#0F766E");
  expect(hostTheme.radius).toBe("8px");
  expect(hostTheme.surface).toBe("#FFFFFF");
  expect(hostTheme.theme).toBe("light");

  // portal 容器与 React root 同属 Shadow DOM 但彼此独立，避免 React portal 与 root 冲突
  const portalInfo = await page.evaluate(() => {
    const el = document.querySelector("band-auth-signin-modal") as HTMLElement;
    const sr = el.shadowRoot!;
    const portal = sr.querySelector("[data-band-modal-portal]");
    const root = sr.querySelector("[data-band-modal-root]");
    return {
      portalExists: Boolean(portal),
      portalInShadow: portal?.parentNode === sr,
      rootContainsPortal: root?.contains(portal as Node) ?? false,
      portalHasContent: Boolean(portal && portal.childElementCount > 0),
    };
  });
  expect(portalInfo.portalExists).toBe(true);
  expect(portalInfo.portalInShadow).toBe(true);
  expect(portalInfo.rootContainsPortal).toBe(false);

  // close() 应反射 open 属性并触发 open-change 事件
  const result = await page.evaluate(async () => {
    const el = document.querySelector("band-auth-signin-modal") as HTMLElement & { close(): void };
    const events: Array<{ open: boolean }> = [];
    el.addEventListener("open-change", (ev) => events.push((ev as CustomEvent).detail));
    el.close();
    await new Promise((r) => setTimeout(r, 50));
    return { openAttr: el.hasAttribute("open"), events };
  });
  expect(result.openAttr).toBe(false);
  expect(result.events.at(-1)?.open).toBe(false);
  await expect(modalDialog).toHaveCount(0);

  // 无 React 宿主依赖：页面未加载宿主 React，仅弹窗内部自包含
  expect(errors).toEqual([]);
});

test("Web Component 弹窗：chunk 加载失败展示内联错误态、重试与托管登录降级链接", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  await page.route("https://web-modal.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: fixtureHtml({
          bffBasePath: "/api/auth",
          clientId: "cs_live_demo",
          returnTo: "https://evil.example/steal",
          locale: "zh-CN",
        }),
      });
      return;
    }
    if (url.pathname === "/index.js") {
      await route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: readFileSync(resolve(DIST, "index.js"), "utf8") });
      return;
    }
    if (/^\/modal-bootstrap-.*\.js$/.test(url.pathname)) {
      await route.fulfill({ status: 503, contentType: "text/plain", body: "chunk unavailable" });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  await page.goto("https://web-modal.test/");
  const modalError = await page.evaluate(() => (window as unknown as { __modalError?: unknown }).__modalError);
  // autoOpen 未开启，手动打开触发动态加载
  await page.locator("#open-btn").click();
  const errorCard = page.locator("band-auth-signin-modal").locator("[data-band-web-placeholder] [role='alertdialog']");
  await expect(errorCard).toBeVisible();
  await expect(errorCard).toContainText("登录组件加载失败");
  await expect(errorCard.locator("[data-band-web-retry]")).toBeVisible();
  const fallbackHref = await errorCard.locator("[data-band-web-fallback]").getAttribute("href");
  // returnTo 已被净化，不会跳到外站
  expect(fallbackHref).toBe("/api/auth/start?return_to=%2F");
  expect(errors.filter((e) => !e.includes("503") && !e.includes("Failed to load"))).toEqual([]);
});

test("Web Component 弹窗：themeMode=light 覆盖 branding darkMode=dark，ThemeSpec v1 令牌生效且不再注入 customCss，copy 防原型污染，Shadow DOM 背景隔离不阻断交互", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  await mountFixture(page, {
    bffBasePath: "/api/auth",
    clientId: "cs_live_demo",
    returnTo: "/dashboard",
    locale: "zh-CN",
    themeMode: "light",
    hidePlatformBrand: true,
    copy: {
      "__proto__.polluted": "yes",
      "constructor.prototype.polluted2": "yes",
      "prototype.polluted3": "yes",
      "signIn.subtitle": "自定义安全副标题",
    },
    initialBranding: {
      mode: "tenant",
      branding: {
        brandName: "Acme",
        darkMode: "dark",
        theme: {
          schemaVersion: 1,
          preset: "minimal-saas",
          color: { primary: "#111827", warning: "#B45309" },
        },
        customCss: ":root{--probe: rgb(1, 2, 3)}",
      },
    },
    initialSession: null,
  });
  await page.locator("#open-btn").click();
  const portal = page.locator("band-auth-signin-modal").locator("[data-band-modal-portal]");
  await expect(portal).toContainText("自定义安全副标题");

  // 显式 themeMode=light 必须压过 branding.darkMode=dark，DOM 主题属性与令牌一致
  const themeSnapshot = await page.evaluate(() => {
    const host = document.querySelector("band-auth-signin-modal") as HTMLElement;
    const shadow = host.shadowRoot!;
    const customStyle = shadow.querySelector("[data-band-custom-css]");
    const scope = shadow.querySelector(".band-auth") as HTMLElement | null;
    const main = document.querySelector("main")!;
    return {
      theme: host.getAttribute("data-ba-theme"),
      primary: host.style.getPropertyValue("--primary"),
      card: host.style.getPropertyValue("--card"),
      warning: host.style.getPropertyValue("--status-warning"),
      customCssPresent: Boolean(customStyle),
      probe: scope ? getComputedStyle(scope).getPropertyValue("--probe").trim() : "",
      mainInert: main.hasAttribute("inert"),
      mainAriaHidden: main.getAttribute("aria-hidden"),
      polluted: ({} as Record<string, unknown>).polluted ?? null,
      polluted2: Object.prototype.polluted2 ?? null,
      polluted3: ({} as Record<string, unknown>).polluted3 ?? null,
    };
  });
  expect(themeSnapshot.theme).toBe("light");
  expect(themeSnapshot.primary).toBe("#111827");
  expect(themeSnapshot.card).toBe("#FFFFFF");
  expect(themeSnapshot.warning).toBe("#B45309");
  expect(themeSnapshot.customCssPresent).toBe(false);
  expect(themeSnapshot.probe).toBe("");
  expect(themeSnapshot.mainInert).toBe(false);
  expect(themeSnapshot.mainAriaHidden).toBeNull();
  expect(themeSnapshot.polluted).toBeNull();
  expect(themeSnapshot.polluted2).toBeNull();
  expect(themeSnapshot.polluted3).toBeNull();

  // 弹窗在 Shadow DOM 内仍可被无障碍角色查询并交互（背景隔离不得污染宿主祖先）
  await expect(portal.getByRole("button", { name: "登录", exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Web Component 弹窗：主题切换清理旧 CSS 变量，恶意 bffBasePath 不跨源且不输出降级链接", async ({ page }) => {
  const externalRequests: string[] = [];
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://web-modal.test") {
      externalRequests.push(url.toString());
      await route.abort();
      return;
    }
    await route.fallback();
  });
  await mountFixture(page, {
    bffBasePath: "/api/auth",
    clientId: "cs_live_demo",
    returnTo: "/dashboard",
    locale: "zh-CN",
    themeMode: "light",
    appearance: { variables: { primaryColor: "#123456", borderColor: "#654321" } },
    initialBranding: { mode: "tenant", branding: { brandName: "Acme" } },
    initialSession: null,
  });
  await page.locator("#open-btn").click();
  await expect(page.locator("band-auth-signin-modal").locator("[role='dialog']")).toBeVisible();
  const beforeClear = await page.evaluate(() => {
    const host = document.querySelector("band-auth-signin-modal") as HTMLElement;
    return { primary: host.style.getPropertyValue("--primary"), border: host.style.getPropertyValue("--border") };
  });
  expect(beforeClear.primary).toBe("#123456");
  expect(beforeClear.border).toBe("#654321");
  await page.evaluate(() => {
    const host = document.querySelector("band-auth-signin-modal") as HTMLElement & { appearance?: unknown };
    host.appearance = undefined;
  });
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const host = document.querySelector("band-auth-signin-modal") as HTMLElement;
        return host.style.getPropertyValue("--primary");
      }),
    )
    .toBe("");
  const afterClear = await page.evaluate(() => {
    const host = document.querySelector("band-auth-signin-modal") as HTMLElement;
    return { primary: host.style.getPropertyValue("--primary"), border: host.style.getPropertyValue("--border") };
  });
  expect(afterClear.primary).toBe("");
  expect(afterClear.border).toBe("");
  expect(externalRequests).toEqual([]);

  // 恶意协议相对 bffBasePath：chunk 加载失败时不得指向 //evil.example，也不产生跨源请求
  await page.unroute("https://web-modal.test/**");
  await page.route("https://web-modal.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/") {
      await route.fulfill({
        status: 200,
        contentType: "text/html; charset=utf-8",
        body: fixtureHtml({
          bffBasePath: "//evil.example/auth",
          clientId: "cs_live_demo",
          returnTo: "/dashboard",
          locale: "zh-CN",
        }),
      });
      return;
    }
    if (url.pathname === "/index.js") {
      await route.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", body: readFileSync(resolve(DIST, "index.js"), "utf8") });
      return;
    }
    if (/^\/modal-bootstrap-.*\.js$/.test(url.pathname)) {
      await route.fulfill({ status: 503, contentType: "text/plain", body: "chunk unavailable" });
      return;
    }
    await route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
  });
  await page.goto("https://web-modal.test/");
  await page.locator("#open-btn").click();
  const errorCard = page.locator("band-auth-signin-modal").locator("[data-band-web-placeholder] [role='alertdialog']");
  await expect(errorCard).toBeVisible();
  await expect(errorCard.locator("[data-band-web-fallback]")).toHaveCount(0);
  expect(externalRequests).toEqual([]);
});

test("Web Component 弹窗：390px 视口无横向溢出，Esc 关闭并解除背景隔离，destroy 清理宿主与 Shadow DOM", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mountFixture(page, {
    bffBasePath: "/api/auth",
    clientId: "cs_live_demo",
    returnTo: "/dashboard",
    locale: "zh-CN",
    themeMode: "light",
    initialBranding: { mode: "tenant", branding: { brandName: "Acme" } },
    initialSession: null,
  });
  await page.locator("#open-btn").click();
  const host = page.locator("band-auth-signin-modal");
  const dialog = host.locator("[role='dialog']");
  await expect(dialog).toBeVisible();
  const layout = await page.evaluate(() => {
    const el = document.querySelector("band-auth-signin-modal") as HTMLElement;
    const dlg = el.shadowRoot!.querySelector("[role='dialog']") as HTMLElement | null;
    const rect = dlg?.getBoundingClientRect();
    const main = document.querySelector("main")!;
    return {
      docOverflow: document.documentElement.scrollWidth - window.innerWidth,
      dialogOverflow: rect ? Math.max(0, rect.right - window.innerWidth) + Math.max(0, -rect.left) : 0,
      mainInert: main.hasAttribute("inert"),
      mainAriaHidden: main.getAttribute("aria-hidden"),
    };
  });
  expect(layout.docOverflow).toBeLessThanOrEqual(0);
  expect(layout.dialogOverflow).toBeLessThanOrEqual(0);
  expect(layout.mainInert).toBe(false);
  expect(layout.mainAriaHidden).toBeNull();

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(host).not.toHaveAttribute("open", "");
  const afterClose = await page.evaluate(() => {
    const main = document.querySelector("main")!;
    return { inert: main.hasAttribute("inert"), ariaHidden: main.getAttribute("aria-hidden") };
  });
  expect(afterClose).toEqual({ inert: false, ariaHidden: null });

  await page.evaluate(() => {
    (window as unknown as { __modal: { destroy(): void } }).__modal.destroy();
  });
  await expect(host).toHaveCount(0);
  const shadowCleared = await page.evaluate(() => {
    const root = document.getElementById("auth-root")!;
    const el = root.querySelector("band-auth-signin-modal") as HTMLElement | null;
    return { childCount: root.childElementCount, shadowGone: el === null || el.shadowRoot === null };
  });
  expect(shadowCleared.childCount).toBe(0);
  expect(shadowCleared.shadowGone).toBe(true);
});

test("真实运行时：Web Component + 真实 IdP + 真实 @band-auth/server BFF 完成登录与登出", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`);
  });

  await page.goto(`http://localhost:${process.env.E2E_RP_PORT || 8788}/web-modal`);
  await page.locator("#open-btn").click();
  const host = page.locator("band-auth-signin-modal");
  const dialog = host.locator("[role='dialog']");
  await expect(dialog).toBeVisible();

  await dialog.getByLabel("邮箱").fill("admin@example.com");
  await dialog.locator('input[type="password"]').first().fill("AdminPass#2026!");
  await dialog.getByRole("button", { name: "登录", exact: true }).click();

  await page.waitForFunction(() => Boolean((window as unknown as { __modalSuccess?: unknown }).__modalSuccess), null, {
    timeout: 20_000,
  });
  const outcome = await page.evaluate(async () => {
    const success = (window as unknown as {
      __modalSuccess: { user: Record<string, unknown> | null; returnTo: string | null };
    }).__modalSuccess;
    const sessionRes = await fetch("/api/auth/session", { credentials: "include" });
    const session = await sessionRes.json();
    return {
      email: success.user?.email,
      returnTo: success.returnTo,
      authenticated: session.authenticated,
      sessionUser: session.user,
      cookieVisible: document.cookie,
      hostOpen: document.querySelector("band-auth-signin-modal")?.hasAttribute("open") ?? null,
    };
  });
  expect(outcome.email).toBe("admin@example.com");
  expect(outcome.returnTo).toBe("/web-modal");
  expect(outcome.authenticated).toBe(true);
  expect(outcome.sessionUser?.sub).toBeTruthy();
  expect(outcome.cookieVisible).not.toContain("ba_session");
  expect(outcome.hostOpen).toBe(false);

  await page.evaluate(async () => {
    const modal = (window as unknown as { __modal: { signOut(): Promise<void> } }).__modal;
    await modal.signOut();
  });
  await page.waitForFunction(
    async () => {
      const res = await fetch("/api/auth/session", { credentials: "include" });
      const body = await res.json();
      return body.authenticated === false;
    },
    null,
    { timeout: 10_000 },
  );
  const afterLogout = await page.evaluate(async () => {
    const res = await fetch("/api/auth/session", { credentials: "include" });
    return res.json();
  });
  expect(afterLogout.authenticated).toBe(false);
  expect(errors).toEqual([]);
});

test("Web SDK 刷新后未打开弹窗也能退出，重复调用合并，失败可重试", async ({ page }) => {
  const rp = `http://localhost:${process.env.E2E_RP_PORT || 8788}`;
  await page.goto(rp + "/web-modal");
  await page.locator("#open-btn").click();
  const dialog = page.locator("band-auth-signin-modal").getByRole("dialog");
  await dialog.getByLabel("邮箱").fill(process.env.E2E_USER_EMAIL || "admin@example.com");
  await dialog.locator('input[type="password"]').first().fill(process.env.E2E_USER_PASSWORD || "AdminPass#2026!");
  await dialog.getByRole("button", { name: "登录", exact: true }).click();
  const status = page.locator("#session-status");
  await expect(status).toHaveText("已登录");
  await page.reload();
  await expect(status).toHaveText("已登录");
  let requests = 0;
  await page.route(rp + "/api/auth/logout", route => {
    requests++;
    return requests === 1 ? route.abort("failed") : route.continue();
  });
  await page.locator("#logout-btn").click();
  await expect(status).toHaveText("退出失败，请重试");
  expect(requests).toBe(1);
  await page.evaluate(async () => {
    const { __modal } = window as unknown as { __modal: { signOut(): Promise<void> } };
    await Promise.all([__modal.signOut(), __modal.signOut()]);
  });
  expect(requests).toBe(2);
  await page.reload();
  await expect(status).toHaveText("未登录");
});

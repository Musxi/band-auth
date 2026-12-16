// 最小运行态验收：静态构建产物 + 同源 /api/auth 反代到真实 BFF + 真实浏览器验证 View Transitions 后弹窗重复打开/关闭、事件与登录会话闭环。
// 需先构建：PUBLIC_AUTH_BASE_URL=http://localhost:8787 PUBLIC_OIDC_CLIENT_ID=reference-rp pnpm run build
// 运行前确保真实 E2E harness 已启动（reference-rp 监听 127.0.0.1:8788，种子用户可登录）。
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const here = resolve(fileURLToPath(new URL(".", import.meta.url)));
const distDir = resolve(here, "../dist");
const port = Number(process.env.ASTRO_STATIC_PORT || 8790);
const bffOrigin = (process.env.ASTRO_STATIC_BFF_ORIGIN || "http://127.0.0.1:8788").replace(/\/+$/u, "");
// 与 IdP（localhost:8787）保持同站：IdP 会话 Cookie 为 SameSite=Lax，跨站（如 127.0.0.1）冷启动弹窗登录会被浏览器拒存 Cookie
const origin = `http://localhost:${port}`;
const contentTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

if (!existsSync(join(distDir, "index.html"))) {
  console.error(`[astro-static-verify] 未找到静态构建产物：${join(distDir, "index.html")}`);
  process.exit(1);
}

function readRequestBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolveBody(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", origin);
  if (url.pathname === "/api/auth" || url.pathname.startsWith("/api/auth/")) {
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) {
        if (typeof value !== "string") continue;
        if (["host", "connection", "content-length", "accept-encoding"].includes(name)) continue;
        headers.set(name, value);
      }
      const init = { method: req.method, headers, redirect: "manual" };
      if (req.method && !["GET", "HEAD"].includes(req.method)) {
        init.body = await readRequestBody(req);
      }
      const upstream = await fetch(`${bffOrigin}${url.pathname}${url.search}`, init);
      const outHeaders = {};
      upstream.headers.forEach((value, key) => {
        if (key !== "set-cookie" && key !== "transfer-encoding") outHeaders[key] = value;
      });
      const setCookies = upstream.headers.getSetCookie?.() ?? [];
      if (setCookies.length > 0) outHeaders["set-cookie"] = setCookies;
      res.writeHead(upstream.status, outHeaders);
      res.end(Buffer.from(await upstream.arrayBuffer()));
    } catch (error) {
      res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "bff_proxy_failed", message: error instanceof Error ? error.message : String(error) }));
    }
    return;
  }

  let rel = decodeURIComponent(url.pathname);
  if (rel.endsWith("/")) rel += "index.html";
  let filePath = resolve(distDir, `.${rel}`);
  if (!filePath.startsWith(distDir)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  if (existsSync(filePath) && statSync(filePath).isDirectory()) filePath = join(filePath, "index.html");
  if (!existsSync(filePath)) {
    res.writeHead(404);
    res.end("Not Found");
    return;
  }
  res.writeHead(200, {
    "Content-Type": contentTypes[extname(filePath)] ?? "application/octet-stream",
    "Cache-Control": "no-store",
  });
  res.end(readFileSync(filePath));
});

await new Promise((resolveListen) => server.listen(port, "127.0.0.1", resolveListen));

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const consoleErrors = [];
const pageErrors = [];
page.on("console", (msg) => {
  if (msg.type() === "error") consoleErrors.push(msg.text());
});
page.on("pageerror", (error) => pageErrors.push(error.message));

const dialog = () => page.locator("band-auth-signin-modal").locator("[role='dialog']");
const events = () => page.evaluate(() => window.__astroModalEvents ?? []);

try {
  await page.goto(`${origin}/`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => Boolean(window.__astroAuthModal), null, { timeout: 15_000 });

  await page.locator("[data-open-login]").click();
  await dialog().waitFor({ state: "visible", timeout: 15_000 });
  await page.keyboard.press("Escape");
  await dialog().waitFor({ state: "hidden", timeout: 10_000 });

  await page.evaluate(() => {
    window.__navMarker = "kept";
  });
  await page.locator("header nav a[href='/about/']").click();
  await page.waitForURL("**/about/", { timeout: 15_000 });
  const navigation = await page.evaluate(() => ({
    marker: window.__navMarker ?? null,
    path: window.location.pathname,
    hasModal: Boolean(window.__astroAuthModal),
  }));
  if (navigation.marker !== "kept") throw new Error("View Transitions 未保持客户端导航（window 被整页刷新）");
  if (navigation.path !== "/about/" || !navigation.hasModal) throw new Error(`客户端导航后弹窗未重新挂载：${JSON.stringify(navigation)}`);

  await page.locator("[data-open-login]").click();
  await dialog().waitFor({ state: "visible", timeout: 15_000 });
  await page.locator("band-auth-signin-modal").locator("button.ba-modal-close").click();
  await dialog().waitFor({ state: "hidden", timeout: 10_000 });

  await page.locator("header nav a[href='/']").click();
  await page.waitForURL(`${origin}/`, { timeout: 15_000 });
  await page.locator("[data-open-login]").click();
  await dialog().waitFor({ state: "visible", timeout: 15_000 });
  await page.locator("band-auth-signin-modal").locator("[data-band-auth-modal-backdrop]").click({ position: { x: 4, y: 4 } });
  await dialog().waitFor({ state: "hidden", timeout: 10_000 });

  // 登录闭环：弹窗内提交种子用户 -> success 事件 -> BFF 会话建立 -> View Transitions 导航后会话保持
  const loginEmail = process.env.E2E_LOGIN_EMAIL || "modal-super@example.com";
  const loginPassword = process.env.E2E_USER_PASSWORD || "AdminPass#2026!";
  const fetchSession = () =>
    page.evaluate(async () => {
      const res = await fetch("/api/auth/session", { credentials: "include" });
      return res.json();
    });

  await page.locator("[data-open-login]").click();
  await dialog().waitFor({ state: "visible", timeout: 15_000 });
  await dialog().getByLabel("邮箱", { exact: true }).fill(loginEmail);
  await dialog().locator('input[type="password"]').first().fill(loginPassword);
  await dialog().getByRole("button", { name: "登录", exact: true }).click();
  try {
    await page.waitForFunction(
      () => (window.__astroModalEvents ?? []).some((event) => event.type === "success"),
      null,
      { timeout: 25_000 },
    );
  } catch {
    const eventsDump = await events();
    const dialogText = await dialog().textContent().catch(() => null);
    throw new Error(`登录未产生 success 事件：events=${JSON.stringify(eventsDump)} dialog=${JSON.stringify(dialogText)}`);
  }
  const successEvent = (await events()).find((event) => event.type === "success");
  if (!successEvent?.detail?.userId) throw new Error(`success 事件缺少 userId：${JSON.stringify(successEvent)}`);
  await page
    .locator("band-auth-signin-modal")
    .locator("[data-band-account-bar]")
    .waitFor({ state: "visible", timeout: 15_000 });

  const sessionAfterLogin = await fetchSession();
  if (sessionAfterLogin?.authenticated !== true || sessionAfterLogin?.user?.email !== loginEmail) {
    throw new Error(`登录后 BFF 会话未建立：${JSON.stringify(sessionAfterLogin)}`);
  }
  await page.keyboard.press("Escape");
  await dialog().waitFor({ state: "hidden", timeout: 10_000 });

  await page.locator("header nav a[href='/about/']").click();
  await page.waitForURL("**/about/", { timeout: 15_000 });
  const sessionAfterNav = await fetchSession();
  if (sessionAfterNav?.authenticated !== true || sessionAfterNav?.user?.email !== loginEmail) {
    throw new Error(`View Transitions 导航后会话丢失：${JSON.stringify(sessionAfterNav)}`);
  }

  const recorded = await events();
  const transitions = recorded.filter((event) => event.type === "open-change").map((event) => Boolean(event.detail?.open));
  const expected = [true, false, true, false, true, false, true, false];
  if (JSON.stringify(transitions) !== JSON.stringify(expected)) {
    throw new Error(`open-change 事件序列异常：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(transitions)}`);
  }
  const errors = recorded.filter((event) => event.type === "error");
  if (errors.length > 0) throw new Error(`弹窗记录了 error 事件：${JSON.stringify(errors)}`);
  if (pageErrors.length > 0) throw new Error(`pageerror: ${JSON.stringify(pageErrors)}`);
  if (consoleErrors.length > 0) throw new Error(`console.error: ${JSON.stringify(consoleErrors)}`);

  console.log(
    JSON.stringify(
      {
        ok: true,
        origin,
        openChanges: transitions,
        eventCount: recorded.length,
        navigation,
        login: { email: loginEmail, userId: successEvent.detail.userId, sessionKeptAfterNav: true },
        consoleErrors: consoleErrors.length,
      },
      null,
      2,
    ),
  );
} finally {
  await browser.close();
  server.close();
}

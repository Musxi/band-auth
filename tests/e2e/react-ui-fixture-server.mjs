// 仅测试用的 React SDK 弹窗夹具服务：提供最小本地 API、请求计数与浏览器验收页面。
// 不进入生产构建，不访问真实账号或生产密钥。
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(dirname(here));
const reactRoot = join(repoRoot, "sdks", "react");

async function resolveEsbuild() {
  const reactRequire = createRequire(join(reactRoot, "package.json"));
  const viteRequire = createRequire(reactRequire.resolve("vite"));
  return await import(viteRequire.resolve("esbuild"));
}

async function buildFixtureBundle() {
  const reactEntry = join(repoRoot, "sdks", "react", "dist", "index.js");
  const reactCss = join(repoRoot, "sdks", "react", "dist", "styles.css");
  if (!existsSync(reactEntry) || !existsSync(reactCss)) {
    throw new Error("缺少 @band-auth/react 构建产物，请先在 sdks/react 执行构建");
  }
  const esbuild = await resolveEsbuild();
  const result = await esbuild.build({
    entryPoints: [join(here, "react-ui-fixture-app.tsx")],
    bundle: true,
    write: false,
    outdir: "fixture-out",
    format: "esm",
    platform: "browser",
    target: "es2020",
    jsx: "automatic",
    absWorkingDir: reactRoot,
    nodePaths: [join(reactRoot, "node_modules"), join(repoRoot, "node_modules")],
    define: { "process.env.NODE_ENV": '"production"' },
    logLevel: "silent",
  });
  let js = "";
  let css = "";
  for (const file of result.outputFiles) {
    if (file.path.endsWith(".js")) js = file.text;
    else if (file.path.endsWith(".css")) css = file.text;
  }
  if (!js) throw new Error("夹具 JS 打包失败");
  return { js: Buffer.from(js), css: Buffer.from(css) };
}

function createInitialConfig() {
  return {
    brandingDelay: 0,
    brandingDelayRemaining: 0,
    recoveryDelay: 0,
    brandingFail: 0,
    turnstileSiteKey: null,
  };
}

let config = createInitialConfig();
let counters = {};
let requestLog = [];
let signedInSession = null;

function resetRuntime(next) {
  config = {
    brandingDelay: Math.max(0, Number(next?.brandingDelay) || 0),
    brandingDelayRemaining: Math.max(0, Number(next?.brandingDelay) || 0) > 0 ? 1 : 0,
    recoveryDelay: Math.max(0, Number(next?.recoveryDelay) || 0),
    brandingFail: next?.brandingFail ? 1 : 0,
    turnstileSiteKey: typeof next?.turnstileSiteKey === "string" && next.turnstileSiteKey ? next.turnstileSiteKey : null,
  };
  counters = {
    branding: 0,
    loginMethods: 0,
    session: 0,
    signIn: 0,
    signUp: 0,
    passwordReset: 0,
  };
  requestLog = [];
  signedInSession = null;
}

resetRuntime(undefined);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...extraHeaders,
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return { __raw: raw };
  }
}

function createFixtureSession(email = "fixture@example.com") {
  const now = new Date().toISOString();
  return {
    user: { id: "fixture_user_1", email, name: "Fixture User", emailVerified: true },
    session: {
      id: "fixture_session_1",
      token: "fixture-session-token",
      userId: "fixture_user_1",
      expiresAt: new Date(Date.now() + 3600_000).toISOString(),
      createdAt: now,
      updatedAt: now,
    },
  };
}

function brandingPayload() {
  return {
    mode: "custom_domain",
    tenantId: "fixture_tenant",
    tenantSlug: "fixture",
    poolId: "fixture_pool",
    poolSlug: "main",
    signupEnabled: true,
    loginUiMode: "embedded",
    ui: { mode: "embedded", customLoginUrl: null, customAccountUrl: null },
    client: { clientId: "cs_fixture_react_ui", siteId: "site_fixture", displayName: "Fixture Demo" },
    branding: {
      brandName: "Fixture Demo",
      darkMode: "light",
      hidePlatformBrand: true,
      primaryColor: "#2563eb",
      borderRadius: "10px",
      loading: { preset: "ring", message: "正在加载登录配置…" },
      legalLinks: {
        termsUrl: "https://example.com/terms",
        privacyUrl: "https://example.com/privacy",
      },
    },
  };
}

function loginMethodsPayload() {
  const siteKey = config.turnstileSiteKey;
  return {
    clientId: "cs_fixture_react_ui",
    siteName: "Fixture Demo",
    appName: "Fixture Demo",
    effectiveMethods: ["email_password", "email_otp", "magic_link"],
    anonymousEnabled: false,
    oneTapEnabled: false,
    lastLoginMethodEnabled: false,
    socialProviders: [],
    wechat: { configured: false, enabled: false, fallbackEnabled: false },
    turnstile: { enabled: Boolean(siteKey), siteKey },
    turnstileSiteKey: siteKey,
    otpExpiresInSec: 300,
    otpResendCooldownSec: 30,
  };
}

function fixtureHtml() {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>React SDK 弹窗验收夹具</title>
    <link rel="stylesheet" href="/fixtures/react-ui.css" />
    <script>
      (() => {
        const params = new URLSearchParams(location.search);
        if (params.get("reducedMotion") !== "1") return;
        const original = window.matchMedia.bind(window);
        window.matchMedia = (query) => {
          if (query.includes("prefers-reduced-motion")) {
            return {
              matches: true,
              media: query,
              onchange: null,
              addListener() {},
              removeListener() {},
              addEventListener() {},
              removeEventListener() {},
              dispatchEvent() { return false; },
            };
          }
          return original(query);
        };
      })();
    </script>
  </head>
  <body style="margin:0;background:#ffffff">
    <div id="root"></div>
    <script type="module" src="/fixtures/react-ui.js"></script>
  </body>
</html>`;
}

const port = Number(process.env.FIXTURE_PORT || 8791);
const host = "127.0.0.1";

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${host}:${port}`);
  const method = (req.method || "GET").toUpperCase();
  const pathname = url.pathname;

  if (pathname === "/health") {
    sendJson(res, 200, { ok: true, service: "react-ui-fixture" });
    return;
  }

  if (pathname === "/fixtures/react-ui.html" || pathname === "/") {
    const q = url.searchParams;
    resetRuntime({
      brandingDelay: Number(q.get("brandingDelay") || "0"),
      recoveryDelay: Number(q.get("recoveryDelay") || "0"),
      brandingFail: q.get("brandingFail") === "1",
      turnstileSiteKey: q.get("turnstileSiteKey") || null,
    });
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(fixtureHtml());
    return;
  }

  if (pathname === "/fixtures/react-ui.js") {
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" });
    res.end(bundle.js);
    return;
  }

  if (pathname === "/fixtures/react-ui.css") {
    res.writeHead(200, { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" });
    res.end(bundle.css);
    return;
  }

  if (pathname === "/__state" && method === "GET") {
    sendJson(res, 200, {
      config,
      counters,
      requests: requestLog,
      signedIn: Boolean(signedInSession),
    });
    return;
  }

  if (pathname === "/__config" && method === "POST") {
    const body = await readJsonBody(req);
    const keepCounters = body.keepCounters === true;
    const prevCounters = counters;
    const prevLog = requestLog;
    resetRuntime(body);
    if (keepCounters) {
      counters = prevCounters;
      requestLog = prevLog;
    }
    sendJson(res, 200, { ok: true, config, counters });
    return;
  }

  if (pathname === "/__recover" && method === "POST") {
    config.brandingDelay = 0;
    config.brandingDelayRemaining = 0;
    config.brandingFail = 0;
    sendJson(res, 200, { ok: true, config });
    return;
  }

  if (pathname.startsWith("/api/")) {
    const endpoint = pathname.slice("/api".length);
    const body = method === "GET" || method === "HEAD" ? {} : await readJsonBody(req);
    const record = {
      method,
      path: pathname,
      body,
      captchaToken: req.headers["x-captcha-response"] || null,
      at: Date.now(),
    };
    requestLog.push(record);

    if (endpoint === "/platform/branding" && method === "GET") {
      counters.branding += 1;
      const isRetryRequest = config.brandingDelayRemaining <= 0 && counters.branding > 1;
      const delay = config.brandingDelayRemaining > 0
        ? config.brandingDelay
        : isRetryRequest
          ? config.recoveryDelay
          : 0;
      if (config.brandingDelayRemaining > 0) config.brandingDelayRemaining -= 1;
      const started = Date.now();
      if (delay > 0) await sleep(delay);
      record.durationMs = Date.now() - started;
      if (config.brandingFail > 0) {
        config.brandingFail -= 1;
        record.status = 500;
        sendJson(res, 500, { message: "品牌配置加载失败（夹具注入）" });
        return;
      }
      record.status = 200;
      sendJson(res, 200, brandingPayload());
      return;
    }

    if (endpoint === "/platform/login-methods" && method === "GET") {
      counters.loginMethods += 1;
      record.status = 200;
      sendJson(res, 200, loginMethodsPayload());
      return;
    }

    if (endpoint === "/get-session" && method === "GET") {
      counters.session += 1;
      if (!signedInSession) {
        record.status = 401;
        sendJson(res, 401, { error: "unauthorized" });
        return;
      }
      record.status = 200;
      sendJson(res, 200, signedInSession);
      return;
    }

    if (endpoint === "/sign-in/email" && method === "POST") {
      counters.signIn += 1;
      if (config.turnstileSiteKey && !record.captchaToken) {
        record.status = 400;
        sendJson(res, 400, { message: "缺少人机验证令牌（夹具校验）" });
        return;
      }
      signedInSession = createFixtureSession(String(body.email || "fixture@example.com"));
      record.status = 200;
      sendJson(res, 200, signedInSession);
      return;
    }

    if (endpoint === "/sign-up/email" && method === "POST") {
      counters.signUp += 1;
      signedInSession = createFixtureSession(String(body.email || "fixture@example.com"));
      record.status = 200;
      sendJson(res, 200, signedInSession);
      return;
    }

    if (endpoint === "/request-password-reset" && method === "POST") {
      counters.passwordReset += 1;
      record.status = 200;
      sendJson(res, 200, { status: true });
      return;
    }

    if (endpoint === "/sign-out" && method === "POST") {
      signedInSession = null;
      record.status = 200;
      sendJson(res, 200, { success: true });
      return;
    }

    record.status = 404;
    sendJson(res, 404, { message: `未实现的夹具接口: ${method} ${endpoint}` });
    return;
  }

  sendJson(res, 404, { message: "not found" });
});

let bundle;
try {
  bundle = await buildFixtureBundle();
} catch (err) {
  console.error(String(err?.stack || err));
  process.exit(1);
}

server.listen(port, host, () => {
  console.log(`react-ui-fixture listening on http://${host}:${port}/fixtures/react-ui.html`);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}

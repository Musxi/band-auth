// 容器内测试用 OIDC Reference RP（PLAN v1.6 P1）。
// 用于在真实浏览器中端到端验证：
//   PKCE S256 授权请求 -> IdP 同域登录 -> 回调换票 -> UserInfo -> RP-initiated end-session
import { createHash, createSign, generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createBandAuthHandlers } from "../../sdks/server/dist/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(dirname(here));
const sdkStylesPath = join(repoRoot, "sdks/react/dist/styles.css");
let cachedWidgetBundleJs = null;

async function resolveEsbuild() {
  try {
    const reactRequire = createRequire(join(repoRoot, "sdks/react/package.json"));
    const viteRequire = createRequire(reactRequire.resolve("vite"));
    return await import(viteRequire.resolve("esbuild"));
  } catch {
    const adminRequire = createRequire(join(repoRoot, "apps/admin/package.json"));
    return await import(adminRequire.resolve("esbuild"));
  }
}

async function getWidgetBundleJs() {
  if (cachedWidgetBundleJs) return cachedWidgetBundleJs;
  const reactEntry = join(repoRoot, "sdks/react/dist/index.js");
  const adminEntry = join(repoRoot, "sdks/react/dist/admin/index.js");
  if (!existsSync(reactEntry) || !existsSync(adminEntry)) {
    throw new Error("@band-auth/react 编译产物缺失，请先执行构建后再启动 E2E");
  }
  const esbuild = await resolveEsbuild();
  const result = await esbuild.build({
    stdin: {
      contents: `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { BandAuthProvider } from "./dist/index.js";
        import { UsersManagement } from "./dist/admin/index.js";

        const mountedRoots = new WeakMap();

        export function mountBandAuthWidget(target, options) {
          const container = typeof target === "string" ? document.querySelector(target) : target;
          if (!container) {
            throw new Error("widget mount container not found");
          }
          const prev = mountedRoots.get(container);
          if (prev) prev.unmount();
          const root = createRoot(container);
          mountedRoots.set(container, root);
          root.render(
            React.createElement(
              BandAuthProvider,
              {
                transport: {
                  kind: "widget",
                  baseUrl: options.baseUrl,
                  getToken: options.getToken,
                },
              },
              React.createElement(UsersManagement, null),
            ),
          );
          return () => {
            root.unmount();
            mountedRoots.delete(container);
          };
        }

        if (typeof window !== "undefined") {
          window.mountBandAuthWidget = mountBandAuthWidget;
          window.dispatchEvent(new CustomEvent("band-widget-bundle-ready"));
        }
      `,
      resolveDir: join(repoRoot, "sdks/react"),
      loader: "js",
    },
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
    define: {
      "process.env.NODE_ENV": '"production"',
    },
  });
  cachedWidgetBundleJs = Buffer.from(result.outputFiles[0].contents).toString("utf8");
  return cachedWidgetBundleJs;
}

const PORT = Number(process.env.RP_PORT || 8788);
const IDP_URL = (process.env.IDP_URL || "http://localhost:8787").replace(/\/$/, "");
const RP_ORIGIN = (process.env.RP_ORIGIN || `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const BFF_ORIGIN = (process.env.BFF_ORIGIN || `http://localhost:${PORT}`).replace(/\/$/, "");
const CLIENT_ID = process.env.RP_CLIENT_ID || "reference-rp";
const CLIENT_SECRET = process.env.RP_CLIENT_SECRET || "reference-rp-secret-for-e2e-only";

const pendingFlows = new Map();
let lastSession = null;
const backchannelEvents = [];
const mockMails = [];
const mockSmsList = [];
const mockWebhookEvents = [];
const mockWechatCodes = new Map();
const bffHandlers = createBandAuthHandlers({
  issuer: IDP_URL,
  allowInsecureIssuer: true,
  clientId: CLIENT_ID,
  clientSecret: CLIENT_SECRET,
  redirectUri: `${BFF_ORIGIN}/api/auth/callback`,
  cookieSecret: "e2e-reference-rp-bff-cookie-secret-32chars!",
  cookieSecure: false,
  basePath: "/api/auth",
  postLogoutRedirectUri: `${BFF_ORIGIN}/web-modal`,
});

const oidcKeyPair = generateKeyPairSync("rsa", { modulusLength: 2048 });
const oidcPubJwk = {
  ...oidcKeyPair.publicKey.export({ format: "jwk" }),
  kid: "e2e-gh-oidc-1",
  alg: "RS256",
  use: "sig",
};

function createDefaultMockUpgradeState() {
  return {
    targetVersion: "1.7.30",
    publishedAgeDays: 1,
    remoteHeadSha: "e2e_sha_88",
    renovatePr: {
      number: 88,
      html_url: `${RP_ORIGIN}/mock-github/pull/88`,
      title: "chore(deps): update better-auth to 1.7.30",
      head: { ref: "renovate/better-auth-1.7.30", sha: "e2e_sha_88" },
      user: { login: "renovate[bot]" },
    },
    dispatches: [],
    closedPrs: [],
  };
}
let mockUpgradeState = createDefaultMockUpgradeState();

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function b64url(buf) {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function escapeHtml(str) {
  return String(str ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function sendHtml(res, status, title, body) {
  res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>${escapeHtml(title)}</title></head>
<body style="font-family:system-ui,sans-serif;max-width:680px;margin:40px auto;padding:0 16px;">
  <h1>${escapeHtml(title)}</h1>
  ${body}
</body>
</html>`);
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", RP_ORIGIN);

  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "reference-rp" }));
    return;
  }

  // 真实 @band-auth/server BFF 路由（与 Astro 示例相同的 JSON bridge + HttpOnly Cookie 契约）
  if (url.pathname === "/api/auth" || url.pathname.startsWith("/api/auth/")) {
    const method = (req.method || "GET").toUpperCase();
    const rawBody = method === "GET" || method === "HEAD" ? undefined : await readBody(req);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      headers.set(key, Array.isArray(value) ? value.join(", ") : value);
    }
    const requestOrigin = req.headers.host ? `http://${req.headers.host}` : BFF_ORIGIN;
    const request = new Request(new URL(req.url || "/", requestOrigin).toString(), {
      method,
      headers,
      body: rawBody,
    });
    const response = await bffHandlers.handler(request);
    const outHeaders = {};
    response.headers.forEach((value, key) => {
      if (key !== "set-cookie") outHeaders[key] = value;
    });
    const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    if (cookies.length > 0) outHeaders["set-cookie"] = cookies;
    res.writeHead(response.status, outHeaders);
    res.end(Buffer.from(await response.arrayBuffer()));
    return;
  }

  // 真实 @band-auth/web 弹窗宿主页（加载真实 dist chunk，真实 IdP + 真实 BFF，不走路由 mock）
  if (url.pathname === "/web-modal" || url.pathname === "/web-modal/") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
    res.end(`<!doctype html>
<html lang="zh-CN">
  <head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /><title>Real Web Modal E2E</title>
  <style>body{margin:0;font-family:sans-serif;background:#e2e8f0}main{padding:16px;display:flex;flex-direction:column;gap:12px;align-items:flex-start}textarea{width:min(360px,100%);min-height:72px}</style></head>
  <body>
    <main>
      <button id="open-btn" type="button">打开登录弹窗</button>
      <button id="logout-btn" type="button">退出登录</button>
      <output id="session-status"></output>
      <button id="open-btn-2" type="button" hidden>打开第二个弹窗</button>
      <textarea id="draft" aria-label="草稿"></textarea>
      <div id="auth-root"></div>
      <div id="auth-root-2"></div>
    </main>
    <script type="module">
      import { mountBandAuthModal } from "/web-modal/index.js";
      const qp = new URLSearchParams(location.search);
      const baseOptions = {
        baseUrl: qp.get("baseUrl") || ${JSON.stringify(IDP_URL)},
        bffBasePath: qp.has("bffBasePath") ? qp.get("bffBasePath") : "/api/auth",
        clientId: qp.get("clientId") ?? ${JSON.stringify(CLIENT_ID)},
        returnTo: qp.get("returnTo") || "/web-modal",
        locale: qp.get("locale") || "zh-CN",
        themeMode: qp.get("themeMode") || "light",
        ...(qp.has("hidePlatformBrand") ? { hidePlatformBrand: qp.get("hidePlatformBrand") !== "0" } : {}),
        ...(qp.has("closeOnBackdrop") ? { closeOnBackdrop: qp.get("closeOnBackdrop") !== "0" } : {}),
        ...(qp.get("view") ? { view: qp.get("view") } : {}),
        ...(qp.get("redirectTo") ? { redirectTo: qp.get("redirectTo") } : {}),
        ...(qp.get("token") ? { token: qp.get("token") } : {}),
        ...(qp.get("callbackURL") ? { callbackURL: qp.get("callbackURL") } : {}),
      };
      window.__modalEvents = [];
      window.__modalOpenChanges = [];
      window.__sessionRecoveredCount = 0;
      function buildOptions(rootKey) {
        return {
          ...baseOptions,
          onOpenChange(open) { window.__modalOpenChanges.push({ root: rootKey, open }); },
          onSuccess(detail) {
            void showSession();
            window.__modalSuccess = detail;
            window.__modalEvents.push({ type: "success", root: rootKey });
            document.body.dataset.modalSuccess = "1";
          },
          onError(detail) {
            window.__modalError = detail;
            window.__modalEvents.push({ type: "error", root: rootKey, message: String(detail?.message || "") });
          },
          onSessionRecovered() {
            window.__sessionRecoveredCount += 1;
            window.__modalEvents.push({ type: "session-recovered", root: rootKey });
          },
        };
      }
      const modal = mountBandAuthModal("#auth-root", buildOptions("primary"));
      const status = document.getElementById("session-status");
      async function showSession() {
        const response = await fetch("/api/auth/session", { cache: "no-store" });
        if (!response.ok) throw new Error("Session check failed");
        status.textContent = (await response.json()).authenticated ? "已登录" : "未登录";
      }
      document.getElementById("logout-btn").onclick = async () => {
        try {
          await modal.signOut();
          await showSession();
        } catch {
          status.textContent = "退出失败，请重试";
        }
      };
      void showSession();
      window.__modal = modal;
      window.__modals = { primary: modal };
      window.__openSessionExpired = () => modal.openSessionExpired();
      document.getElementById("open-btn").addEventListener("click", () => modal.open());
      if (qp.get("multi") === "1") {
        const second = mountBandAuthModal("#auth-root-2", buildOptions("secondary"));
        window.__modals.secondary = second;
        const btn2 = document.getElementById("open-btn-2");
        btn2.hidden = false;
        btn2.addEventListener("click", () => second.open());
      }
      if (qp.get("autoOpen") === "1") modal.open();
    </script>
  </body>
</html>`);
    return;
  }
  if (url.pathname.startsWith("/web-modal/")) {
    const assetName = decodeURIComponent(url.pathname.slice("/web-modal/".length));
    if (!/^[A-Za-z0-9._-]+$/.test(assetName)) {
      res.writeHead(400);
      res.end("Bad Request");
      return;
    }
    const assetPath = join(repoRoot, "sdks/web/dist", assetName);
    if (!existsSync(assetPath)) {
      res.writeHead(404);
      res.end("Not Found");
      return;
    }
    const contentType = assetName.endsWith(".js")
      ? "text/javascript; charset=utf-8"
      : assetName.endsWith(".css")
        ? "text/css; charset=utf-8"
        : "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType, "Cache-Control": "no-store" });
    res.end(readFileSync(assetPath));
    return;
  }

  // E2E 本地 Back-Channel Logout 接收端（TC-P3-26 手动重投实测）
  if (url.pathname === "/backchannel-logout" && req.method === "POST") {
    const raw = await readBody(req);
    const params = new URLSearchParams(raw);
    const logoutToken = params.get("logout_token") || "";
    backchannelEvents.push({
      receivedAt: new Date().toISOString(),
      logoutToken,
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, count: backchannelEvents.length }));
    return;
  }

  if (url.pathname === "/backchannel-events" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ events: backchannelEvents }));
    return;
  }

  // E2E 本地 Mock Resend 邮件接收端（TC-P3-24/25 真发信闭环，零外部依赖）
  if (url.pathname === "/mock-mail/emails" && req.method === "POST") {
    const raw = await readBody(req);
    let parsed = {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
    const id = `mock-mail-${mockMails.length + 1}`;
    mockMails.push({
      id,
      to: Array.isArray(parsed.to) ? parsed.to[0] : parsed.to,
      subject: parsed.subject || "",
      text: parsed.text || "",
      html: parsed.html || "",
      receivedAt: new Date().toISOString(),
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ id }));
    return;
  }

  if (url.pathname === "/mock-mail/messages" && req.method === "GET") {
    const to = url.searchParams.get("to");
    const list = to ? mockMails.filter((m) => m.to === to) : mockMails;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ messages: list }));
    return;
  }

  // E2E 本地 Mock SMS 接收端（TC-P4-08）
  if (url.pathname === "/mock-sms/send" && req.method === "POST") {
    const raw = await readBody(req);
    let parsed = {};
    try {
      parsed = JSON.parse(raw);
    } catch {
      parsed = {};
    }
    mockSmsList.push({
      phoneNumber: parsed.phoneNumber || "",
      code: parsed.code || "",
      receivedAt: new Date().toISOString(),
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === "/mock-sms/messages" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ messages: mockSmsList }));
    return;
  }

  // E2E 本地 Mock Standard Webhooks 接收端
  if (url.pathname === "/mock-webhook" && req.method === "POST") {
    const raw = await readBody(req);
    mockWebhookEvents.push({
      headers: {
        "webhook-id": req.headers["webhook-id"] || "",
        "webhook-timestamp": req.headers["webhook-timestamp"] || "",
        "webhook-signature": req.headers["webhook-signature"] || "",
      },
      body: raw,
      receivedAt: new Date().toISOString(),
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ received: true, count: mockWebhookEvents.length }));
    return;
  }

  if (url.pathname === "/mock-webhook/events" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ events: mockWebhookEvents }));
    return;
  }

  // E2E 嵌入式 Widget 宿主样式隔离实测静态 CSS、真实 React Widget Bundle 与页面
  if (url.pathname === "/widget-assets/styles.css" && req.method === "GET") {
    const css = existsSync(sdkStylesPath) ? readFileSync(sdkStylesPath, "utf8") : "";
    res.writeHead(200, { "Content-Type": "text/css; charset=utf-8" });
    res.end(css);
    return;
  }

  if (url.pathname === "/widget-host/widget-bundle.js" && req.method === "GET") {
    try {
      const bundleJs = await getWidgetBundleJs();
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(bundleJs);
    } catch (err) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
    }
    return;
  }

  if (url.pathname === "/widget-host" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <title>Band Auth Widget Host Sandbox</title>
  <style>
    body {
      margin: 24px;
      font-family: Georgia, serif;
      font-size: 19px;
      color: rgb(220, 38, 38);
      background-color: rgb(254, 249, 195);
    }
    .host-sentinel {
      color: rgb(16, 185, 129);
      padding: 13px;
      border: 2px solid rgb(59, 130, 246);
      font-size: 21px;
    }
  </style>
  <link rel="stylesheet" href="/widget-assets/styles.css">
</head>
<body>
  <h1 id="host-title">第三方业务宿主页面</h1>
  <div id="host-sentinel" class="host-sentinel">宿主样式哨兵（不应被 .band-auth 污染）</div>
  <section id="widget-mount" data-band-auth-widget="true" data-transport="widget"></section>
  <script type="module" src="/widget-host/widget-bundle.js"></script>
</body>
</html>`);
    return;
  }

  // E2E 本地 Mock 微信开放平台端点（TC-P4-05/06）
  if (url.pathname === "/mock-wechat/connect/qrconnect" && req.method === "GET") {
    const redirectUri = url.searchParams.get("redirect_uri") || `${IDP_URL}/callback/wechat`;
    const state = url.searchParams.get("state") || "";
    const code = `wx_e2e_${b64url(randomBytes(8))}`;
    mockWechatCodes.set(code, {
      openid: "wx_e2e_openid_001",
      unionid: "wx_e2e_unionid_001",
      nickname: "微信E2E用户",
    });
    const back = new URL(redirectUri);
    back.searchParams.set("code", code);
    if (state) back.searchParams.set("state", state);
    res.writeHead(302, { Location: back.toString() });
    res.end();
    return;
  }

  if (url.pathname === "/mock-wechat/sns/oauth2/access_token" && req.method === "GET") {
    const code = url.searchParams.get("code") || "";
    const rec = mockWechatCodes.get(code) || {
      openid: "wx_e2e_openid_001",
      unionid: "wx_e2e_unionid_001",
      nickname: "微信E2E用户",
    };
    mockWechatCodes.delete(code);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        access_token: `wx_acc_${code}`,
        expires_in: 7200,
        openid: rec.openid,
        unionid: rec.unionid,
        scope: "snsapi_login",
      }),
    );
    return;
  }

  if (url.pathname === "/mock-wechat/sns/userinfo" && req.method === "GET") {
    const openid = url.searchParams.get("openid") || "wx_e2e_openid_001";
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        openid,
        unionid: "wx_e2e_unionid_001",
        nickname: "微信E2E用户",
      }),
    );
    return;
  }

  if (url.pathname === "/") {
    sendHtml(
      res,
      200,
      "Band Auth Reference RP",
      `<p>测试用 OIDC Relying Party（仅授权码 + PKCE S256）。</p>
       <p><a id="start-login" href="/start-login">使用 Band Auth 登录</a></p>`,
    );
    return;
  }

  if (url.pathname === "/start-login") {
    const verifier = b64url(randomBytes(32));
    const challenge = b64url(createHash("sha256").update(verifier).digest());
    const state = b64url(randomBytes(16));
    const nonce = b64url(randomBytes(16));
    pendingFlows.set(state, { verifier, nonce });

    const params = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: `${RP_ORIGIN}/callback`,
      scope: "openid profile email",
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: "S256",
    });

    res.writeHead(302, { Location: `${IDP_URL}/oauth2/authorize?${params.toString()}` });
    res.end();
    return;
  }

  if (url.pathname === "/callback") {
    const error = url.searchParams.get("error");
    if (error) {
      sendHtml(res, 400, "OIDC 授权失败", `<pre id="error">${escapeHtml(error)}</pre>`);
      return;
    }

    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const flow = state ? pendingFlows.get(state) : null;
    if (!code || !flow) {
      sendHtml(res, 400, "回调参数无效", "<p>缺少 code 或 state 不匹配。</p>");
      return;
    }
    pendingFlows.delete(state);

    const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64");
    const tokenRes = await fetch(`${IDP_URL}/oauth2/token`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Authorization: `Basic ${basic}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: `${RP_ORIGIN}/callback`,
        code_verifier: flow.verifier,
      }).toString(),
    });
    const tokenData = await tokenRes.json().catch(() => ({}));
    if (!tokenRes.ok || !tokenData.access_token || !tokenData.id_token) {
      sendHtml(
        res,
        502,
        "换取令牌失败",
        `<pre id="token-error">${escapeHtml(JSON.stringify(tokenData))}</pre>`,
      );
      return;
    }

    const userInfoRes = await fetch(`${IDP_URL}/oauth2/userinfo`, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    const userInfo = await userInfoRes.json().catch(() => ({}));
    if (!userInfoRes.ok) {
      sendHtml(
        res,
        502,
        "拉取 UserInfo 失败",
        `<pre id="userinfo-error">${escapeHtml(JSON.stringify(userInfo))}</pre>`,
      );
      return;
    }

    lastSession = {
      idToken: tokenData.id_token,
      hasRefreshToken: Boolean(tokenData.refresh_token),
      userInfo,
    };

    sendHtml(
      res,
      200,
      "OIDC 登录成功",
      `<dl>
        <dt>sub</dt><dd id="rp-sub">${escapeHtml(userInfo.sub)}</dd>
        <dt>email</dt><dd id="rp-email">${escapeHtml(userInfo.email)}</dd>
        <dt>has_refresh_token</dt><dd id="rp-has-rt">${String(Boolean(tokenData.refresh_token))}</dd>
        <dt>has_user_id</dt><dd id="rp-has-uid">${String("user_id" in userInfo)}</dd>
      </dl>
      <p><a id="rp-logout" href="/logout">退出登录</a></p>`,
    );
    return;
  }

  if (url.pathname === "/logout") {
    const params = new URLSearchParams({
      post_logout_redirect_uri: `${RP_ORIGIN}/logged-out`,
      state: "rp-logout-e2e",
    });
    if (lastSession?.idToken) {
      params.set("id_token_hint", lastSession.idToken);
    }
    lastSession = null;
    res.writeHead(302, { Location: `${IDP_URL}/oauth2/end-session?${params.toString()}` });
    res.end();
    return;
  }

  if (url.pathname === "/logged-out") {
    sendHtml(
      res,
      200,
      "已安全退出",
      `<p id="logged-out-msg">会话已清除，state=${escapeHtml(url.searchParams.get("state") || "")}</p>
       <p><a href="/">返回 Reference RP 首页</a></p>`,
    );
    return;
  }

  // ---------- P6 管理后台一键升级与 OIDC 回调本地 Mock ----------
  if (url.pathname === "/mock-upgrade/reset" && req.method === "POST") {
    const raw = await readBody(req);
    mockUpgradeState = createDefaultMockUpgradeState();
    if (raw.trim()) {
      try {
        Object.assign(mockUpgradeState, JSON.parse(raw));
      } catch {
        // ignore invalid json
      }
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === "/mock-upgrade/state" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        dispatches: mockUpgradeState.dispatches,
        closedPrs: mockUpgradeState.closedPrs,
      }),
    );
    return;
  }

  if (url.pathname === "/mock-oidc/.well-known/jwks" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ keys: [oidcPubJwk] }));
    return;
  }

  if (url.pathname === "/mock-oidc/sign" && req.method === "POST") {
    const raw = await readBody(req);
    const claims = JSON.parse(raw || "{}");
    const hdrSeg = b64url(Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT", kid: oidcPubJwk.kid })));
    const paySeg = b64url(Buffer.from(JSON.stringify(claims)));
    const signer = createSign("RSA-SHA256");
    signer.update(`${hdrSeg}.${paySeg}`);
    const sigSeg = b64url(signer.sign(oidcKeyPair.privateKey));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ token: `${hdrSeg}.${paySeg}.${sigSeg}` }));
    return;
  }

  if (url.pathname.startsWith("/mock-npm/") && req.method === "GET") {
    const ver = mockUpgradeState.targetVersion;
    const pubIso = new Date(
      Date.now() - mockUpgradeState.publishedAgeDays * 24 * 60 * 60 * 1000,
    ).toISOString();
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        "dist-tags": { latest: ver },
        versions: {
          "1.7.29": {
            version: "1.7.29",
            dist: { attestations: { provenance: { predicateType: "https://slsa.dev/provenance/v1" } } },
          },
          [ver]: {
            version: ver,
            dist: { attestations: { provenance: { predicateType: "https://slsa.dev/provenance/v1" } } },
          },
        },
        time: { "1.7.29": "2026-01-01T00:00:00.000Z", [ver]: pubIso },
      }),
    );
    return;
  }

  if (url.pathname.startsWith("/mock-github/repos/")) {
    const rest = url.pathname.slice("/mock-github/repos/".length);
    if (rest.endsWith("/pulls") && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(mockUpgradeState.renovatePr ? [mockUpgradeState.renovatePr] : []));
      return;
    }
    const pullMatch = rest.match(/\/pulls\/(\d+)$/);
    if (pullMatch) {
      const prNumber = Number(pullMatch[1]);
      if (req.method === "PATCH") {
        mockUpgradeState.closedPrs.push(prNumber);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ number: prNumber, state: "closed" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          number: prNumber,
          state: "open",
          html_url: `${RP_ORIGIN}/mock-github/pull/${prNumber}`,
          head: { sha: mockUpgradeState.remoteHeadSha },
        }),
      );
      return;
    }
    if (rest.includes("/actions/workflows/") && rest.endsWith("/dispatches") && req.method === "POST") {
      const wf = rest.includes("upgrade-release.yml") ? "upgrade-release.yml" : "upgrade-verify.yml";
      const body = JSON.parse((await readBody(req)) || "{}");
      mockUpgradeState.dispatches.push({ workflow: wf, body });
      res.writeHead(201, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ workflow_run_id: `e2e_wfr_${mockUpgradeState.dispatches.length}` }));
      return;
    }
    if (rest.includes("/actions/runs/") && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ head_sha: mockUpgradeState.remoteHeadSha, status: "completed" }));
      return;
    }
    if (rest.includes("/check-runs") && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ check_runs: [] }));
      return;
    }
  }

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[reference-rp] listening on ${RP_ORIGIN} -> IdP ${IDP_URL}`);
});

// 容器内测试用 OIDC Reference RP（PLAN v1.6 P1）。
// 用于在真实浏览器中端到端验证：
//   PKCE S256 授权请求 -> IdP 同域登录 -> 回调换票 -> UserInfo -> RP-initiated end-session
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";

const PORT = Number(process.env.RP_PORT || 8788);
const IDP_URL = (process.env.IDP_URL || "http://localhost:8787").replace(/\/$/, "");
const RP_ORIGIN = (process.env.RP_ORIGIN || `http://127.0.0.1:${PORT}`).replace(/\/$/, "");
const CLIENT_ID = process.env.RP_CLIENT_ID || "reference-rp";
const CLIENT_SECRET = process.env.RP_CLIENT_SECRET || "reference-rp-secret-for-e2e-only";

const pendingFlows = new Map();
let lastSession = null;
const backchannelEvents = [];
const mockMails = [];
const mockSmsList = [];
const mockWechatCodes = new Map();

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

  res.writeHead(404);
  res.end("Not Found");
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`[reference-rp] listening on ${RP_ORIGIN} -> IdP ${IDP_URL}`);
});

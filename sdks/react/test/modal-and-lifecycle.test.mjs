import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = dirname(testDir);
const repoRoot = dirname(dirname(pkgRoot));

const portalRequire = createRequire(join(repoRoot, "apps", "portal", "package.json"));
const pkgRequire = createRequire(join(pkgRoot, "package.json"));
function loadReactDep(id) {
  try {
    return pkgRequire(id);
  } catch {
    return portalRequire(id);
  }
}

const React = loadReactDep("react");
const { renderToStaticMarkup } = loadReactDep("react-dom/server");
const sdk = await import("../dist/index.js");

const {
  AUTH_LIFECYCLE_CHANNEL_NAME,
  AppShellSkeleton,
  AuthHeaderSlot,
  AuthView,
  BandAuthProvider,
  SessionExpiredModal,
  SessionExpiredRecoveryBanner,
  SignIn,
  SignInModal,
  broadcastAuthLifecycleEvent,
  completeSilentOidcBridge,
  createBandAuthClient,
  evaluateIdentifierAction,
  executeSessionRecovery,
  getAuthLifecycleTabId,
  resolveIdentifierFieldDescriptor,
  resolveLegalLinksView,
  resolveOtpSubmitAction,
  resolveOtpTimingPolicy,
  summarizeSignInCapabilities,
  enUS,
  zhCN,
} = sdk;

function collectDistFiles(dirPath) {
  const results = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const full = join(dirPath, entry.name);
    if (entry.isDirectory()) results.push(...collectDistFiles(full));
    else if (entry.name.endsWith(".js") || entry.name.endsWith(".d.ts")) results.push(full);
  }
  return results;
}

test("TC-AUTO-04: 单账号框动态策略引擎遍历全策略组合且无误导文案/magic_link主Tab", () => {
  const t = zhCN.signIn;

  // 1. 仅开启 email_password + phone_otp：密码 Tab 绝不出现“手机号”，输入手机号返回跨 Tab 引导
  const summaryEpPo = summarizeSignInCapabilities(["email_password", "phone_otp", "magic_link"]);
  assert.deepEqual(summaryEpPo.primaryModes, ["password", "otp"]);
  assert.equal(summaryEpPo.showModeTabs, true);
  assert.ok(!summaryEpPo.primaryModes.includes("magic_link"));

  const pwDesc = resolveIdentifierFieldDescriptor({ mode: "password", summary: summaryEpPo, t });
  assert.equal(pwDesc.label, "邮箱");
  assert.ok(!pwDesc.label.includes("手机"));
  assert.equal(pwDesc.autoComplete, "username");

  const otpDesc = resolveIdentifierFieldDescriptor({ mode: "otp", summary: summaryEpPo, t });
  assert.equal(otpDesc.label, "手机号");
  assert.equal(otpDesc.otpLabel, "短信验证码");
  assert.ok(!otpDesc.label.includes("用户名"));

  const phoneInPwDecision = evaluateIdentifierAction({
    rawIdentifier: "13800138000",
    mode: "password",
    summary: summaryEpPo,
    t,
  });
  assert.equal(phoneInPwDecision.kind, "cross_tab_hint");
  assert.equal(phoneInPwDecision.targetMode, "otp");

  // 2. email_password + username_password + email_otp + phone_otp
  const summaryAll = summarizeSignInCapabilities([
    "email_password",
    "username_password",
    "email_otp",
    "phone_otp",
    "magic_link",
  ]);
  assert.deepEqual(summaryAll.primaryModes, ["password", "otp"]);
  const pwAllDesc = resolveIdentifierFieldDescriptor({ mode: "password", summary: summaryAll, t });
  assert.equal(pwAllDesc.label, "邮箱或用户名");
    const otpAllDesc = resolveIdentifierFieldDescriptor({ mode: "otp", summary: summaryAll, t });
    assert.equal(otpAllDesc.label, "邮箱或手机号");
    assert.equal(otpAllDesc.placeholder, "name@example.com 或手机号");
    assert.equal(otpAllDesc.otpLabel, "验证码");

  // 用户名输入验证码 Tab 引导切密码
  const usernameInOtp = evaluateIdentifierAction({
    rawIdentifier: "alice_dev",
    mode: "otp",
    summary: summaryAll,
    t,
  });
  assert.equal(usernameInOtp.kind, "cross_tab_hint");
  assert.equal(usernameInOtp.targetMode, "password");

  // 3. 仅开启 username_password + email_otp
  const summaryUo = summarizeSignInCapabilities(["username_password", "email_otp"]);
  assert.equal(
    resolveIdentifierFieldDescriptor({ mode: "password", summary: summaryUo, t }).label,
    "用户名",
  );
  assert.equal(
    resolveIdentifierFieldDescriptor({ mode: "otp", summary: summaryUo, t }).label,
    "邮箱",
  );

  // 4. 动态 OTP 时效解析（严禁前端硬编码）
  assert.deepEqual(resolveOtpTimingPolicy(null), {
    expiresInSec: 300,
    expiresMinutes: 5,
    resendCooldownSec: 60,
  });
  assert.deepEqual(
    resolveOtpTimingPolicy({ otpExpiresInSec: 600, otpResendCooldownSec: 90 }),
    { expiresInSec: 600, expiresMinutes: 10, resendCooldownSec: 90 },
  );

  // 5. OTP < 6 位本地提交拦截策略（防误发空请求）
  assert.deepEqual(resolveOtpSubmitAction({ otpSent: false, otpCode: "", t }), { kind: "send_code" });
  assert.deepEqual(resolveOtpSubmitAction({ otpSent: true, otpCode: "", t }), {
    kind: "incomplete_error",
    message: "请输入完整的 6 位验证码",
  });
  assert.deepEqual(resolveOtpSubmitAction({ otpSent: true, otpCode: "123", t }), {
    kind: "incomplete_error",
    message: "请输入完整的 6 位验证码",
  });
  assert.deepEqual(resolveOtpSubmitAction({ otpSent: false, otpCode: "12345", t }), {
    kind: "incomplete_error",
    message: "请输入完整的 6 位验证码",
  });
  assert.deepEqual(resolveOtpSubmitAction({ otpSent: true, otpCode: "123456", t }), { kind: "verify" });
});

test("TC-AUTO-06: completeSilentOidcBridge 无 iframe 三步换票并广播 AUTH_LOGIN", async () => {
  const postedMessages = [];
  const origBC = globalThis.BroadcastChannel;
  globalThis.BroadcastChannel = class MockBroadcastChannel {
    constructor(name) {
      this.name = name;
    }
    postMessage(msg) {
      postedMessages.push({ channel: this.name, msg });
    }
    close() {}
  };

  try {
    const calls = [];
    const mockFetch = async (url, init) => {
      calls.push({ url: String(url), method: init?.method ?? "GET", credentials: init?.credentials });
      const u = String(url);
      if (u.startsWith("/api/auth/start")) {
        return new Response(
          JSON.stringify({
            ok: true,
            authorizeUrl: "https://auth.example.com/oauth2/authorize?client_id=cid_1&state=st_1",
            oauthQuery: "client_id=cid_1&state=st_1",
            state: "st_1",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (u.startsWith("https://auth.example.com/oauth2/authorize")) {
        return new Response(
          JSON.stringify({
            redirect: true,
            url: "https://app.example.com/api/auth/callback?code=code_99&state=st_1",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (u.includes("/oauth2/continue")) {
        throw new Error("直达返回 code 时不应调 /oauth2/continue");
      }
      if (u.startsWith("/api/auth/callback")) {
        return new Response(
          JSON.stringify({
            ok: true,
            authenticated: true,
            returnTo: "/articles/1",
            user: { sub: "sub_user_1", name: "Alice" },
            session: { id: "sess_bff_1" },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("not found", { status: 404 });
    };

    const client = createBandAuthClient({
      baseUrl: "https://auth.example.com",
      clientId: "cid_1",
      fetch: mockFetch,
    });

    const res = await completeSilentOidcBridge({
      client,
      bffBasePath: "/api/auth",
      returnTo: "//evil.com",
      fetch: mockFetch,
    });

    assert.equal(res.ok, true);
    assert.equal(res.authenticated, true);
    assert.equal(res.user?.sub, "sub_user_1");
    assert.equal(calls.length, 3);
    assert.ok(calls[0].url.includes("/api/auth/start?format=json&return_to=%2F"));
    assert.equal(calls[0].credentials, "include");
    assert.ok(calls[1].url.startsWith("https://auth.example.com/oauth2/authorize?"));
    assert.equal(calls[1].credentials, "include");
    assert.ok(calls[2].url.includes("/api/auth/callback?code=code_99&state=st_1&format=json"));

    // 场景 B：当 start 不返回 authorizeUrl 且 GET /oauth2/authorize 返回带 sig= 的中间态时，才将签名 query 传给 /oauth2/continue
    const callsWithSig = [];
    const mockFetchWithSig = async (url, init) => {
      const u = String(url);
      callsWithSig.push({ url: u, method: init?.method ?? "GET", body: init?.body });
      if (u.startsWith("/api/auth/start")) {
        return new Response(JSON.stringify({ ok: true, oauthQuery: "client_id=cid_1&state=st_2" }), { status: 200 });
      }
      if (u === "https://auth.example.com/oauth2/authorize?client_id=cid_1&state=st_2") {
        return new Response(JSON.stringify({ redirect: true, url: "https://auth.example.com/consent?sig=signed_tok&state=st_2" }), { status: 200 });
      }
      if (u.includes("/oauth2/continue")) {
        assert.ok(String(init?.body ?? "").includes("sig=signed_tok"));
        return new Response(JSON.stringify({ url: "https://app.example.com/api/auth/callback?code=code_sig&state=st_2" }), { status: 200 });
      }
      if (u.startsWith("/api/auth/callback?code=code_sig&state=st_2")) {
        return new Response(JSON.stringify({ ok: true, authenticated: true, returnTo: "/news" }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };
    const clientWithSig = createBandAuthClient({ baseUrl: "https://auth.example.com", clientId: "cid_1", fetch: mockFetchWithSig });
    const resWithSig = await completeSilentOidcBridge({ client: clientWithSig, bffBasePath: "/api/auth", returnTo: "/news", fetch: mockFetchWithSig });
    assert.equal(resWithSig.returnTo, "/news");
    assert.equal(callsWithSig.length, 4);

    assert.equal(postedMessages.length, 2);
    assert.equal(postedMessages[0].channel, AUTH_LIFECYCLE_CHANNEL_NAME);
    assert.equal(postedMessages[0].channel, "band-auth-lifecycle");
    assert.equal(postedMessages[0].msg.type, "AUTH_LOGIN");
    assert.equal(postedMessages[0].msg.sub, "sub_user_1");
    assert.equal(postedMessages[0].msg.tabId, getAuthLifecycleTabId());
  } finally {
    globalThis.BroadcastChannel = origBC;
  }
});

test("TC-AUTO-06: BroadcastChannel 降级 storage 与 SignInModal / SessionExpiredModal / AuthHeaderSlot / AppShellSkeleton SSR", async () => {
  assert.equal(AUTH_LIFECYCLE_CHANNEL_NAME, "band-auth-lifecycle");
  const origBC = globalThis.BroadcastChannel;
  const origWindow = globalThis.window;
  const storageWrites = [];

  globalThis.BroadcastChannel = undefined;
  globalThis.window = {
    localStorage: {
      setItem: (k, v) => storageWrites.push({ k, v }),
    },
  };
  try {
    const evt = broadcastAuthLifecycleEvent({ type: "AUTH_LOGOUT" });
    assert.equal(evt.type, "AUTH_LOGOUT");
    assert.equal(storageWrites.length, 1);
    assert.equal(storageWrites[0].k, "band-auth-lifecycle");
    assert.equal(JSON.parse(storageWrites[0].v).type, "AUTH_LOGOUT");
  } finally {
    globalThis.BroadcastChannel = origBC;
    globalThis.window = origWindow;
  }

  const client = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_demo",
    fetch: async () => new Response("{}", { status: 200 }),
  });

  const ssrHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: {
          mode: "custom_domain",
          tenantId: "t1",
          tenantSlug: "demo",
          poolId: "p1",
          poolSlug: "main",
          signupEnabled: true,
          loginUiMode: "embedded",
          client: { clientId: "cid_demo", siteId: "s1", displayName: "Demo Site" },
          branding: {
            brandName: "Demo News",
            borderRadius: "2px",
            hidePlatformBrand: true,
            legalLinks: { termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" },
          },
        },
        initialLoginMethods: {
          clientId: "cid_demo",
          siteName: "Demo News",
          appName: "Demo News",
          effectiveMethods: ["email_password", "phone_otp", "magic_link"],
          anonymousEnabled: false,
          oneTapEnabled: false,
          lastLoginMethodEnabled: false,
          socialProviders: [],
          wechat: { configured: false, enabled: false, fallbackEnabled: false },
          turnstile: { enabled: false, siteKey: null },
          otpExpiresInSec: 300,
          otpResendCooldownSec: 60,
        },
        initialSession: null,
      },
      React.createElement(AuthHeaderSlot, { loading: true }),
      React.createElement(AppShellSkeleton, { delayMs: 0 }),
      React.createElement(SignInModal, { open: true, onOpenChange: () => {} }),
      React.createElement(SessionExpiredModal, { open: true, onOpenChange: () => {} }),
      React.createElement(SignIn),
    ),
  );

  assert.ok(ssrHtml.includes('data-slot="auth-header-slot"') && ssrHtml.includes('role="status"') && ssrHtml.includes('aria-live="polite"'));
  assert.ok(ssrHtml.includes('data-slot="app-shell-skeleton"'));
  assert.ok(ssrHtml.includes('role="dialog"') && ssrHtml.includes('aria-modal="true"'));
  assert.ok(ssrHtml.includes('data-band-auth-modal-legal=""'));
  assert.ok(ssrHtml.includes('data-band-auth-session-expired-modal=""'));
  assert.ok(ssrHtml.includes("登录状态已过期，请重新验证以继续"));
  assert.ok(!ssrHtml.includes("ba-session-banner"), "SessionExpiredModal 不得渲染脱离弹窗的 .ba-session-banner");
  assert.ok(ssrHtml.includes("ba-modal-banner"), "SessionExpiredModal 必须将提示条内嵌进 .ba-modal-banner");

  const expiredOnlyHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: {
          mode: "custom_domain", tenantId: "t1", tenantSlug: "demo", poolId: "p1", poolSlug: "main",
          signupEnabled: true, loginUiMode: "embedded",
          client: { clientId: "cid_demo", siteId: "s1", displayName: "Demo" },
          branding: { brandName: "Demo" },
        },
        initialLoginMethods: {
          clientId: "cid_demo", siteName: "Demo", appName: "Demo", effectiveMethods: ["email_password"],
          anonymousEnabled: false, oneTapEnabled: false, lastLoginMethodEnabled: false,
          socialProviders: [], wechat: { configured: false, enabled: false, fallbackEnabled: false },
          turnstile: { enabled: false, siteKey: null },
        },
        initialSession: null,
      },
      React.createElement(SessionExpiredModal, { open: true, onOpenChange: () => {} }),
    ),
  );
  const dialogIdx = expiredOnlyHtml.indexOf('role="dialog"');
  const bannerIdx = expiredOnlyHtml.indexOf('class="ba-modal-banner"');
  const formIdx = expiredOnlyHtml.indexOf('data-idp-signin=""');
  assert.ok(dialogIdx !== -1 && bannerIdx > dialogIdx && formIdx > bannerIdx, "ba-modal-banner 必须内嵌于 role=dialog 内部且位于表单上方");
  assert.ok(!expiredOnlyHtml.includes("ba-session-banner"));

  const customBannerModalHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: null,
        initialLoginMethods: null,
        initialSession: null,
      },
      React.createElement(SignInModal, {
        open: true,
        onOpenChange: () => {},
        banner: React.createElement("span", { "data-custom-banner": "1" }, "自定义提示"),
      }),
    ),
  );
  assert.ok(customBannerModalHtml.includes('data-custom-banner="1"') && customBannerModalHtml.includes("ba-modal-banner"));
  assert.ok(customBannerModalHtml.indexOf('class="ba-modal-banner"') > customBannerModalHtml.indexOf('role="dialog"'));
  assert.ok(ssrHtml.includes("密码登录") && ssrHtml.includes("验证码登录"));
  assert.ok(ssrHtml.includes('data-magic-link-secondary=""'));
  assert.ok(!ssrHtml.includes("免密链接") && !ssrHtml.includes("手机号"));
  assert.ok(ssrHtml.includes('aria-label="显示密码"'));
  assert.ok(ssrHtml.includes("--idp-radius:2px") || ssrHtml.includes("--idp-radius: 2px"));
  assert.ok(ssrHtml.includes("--radius-md:0px") || ssrHtml.includes("--radius-md: 0px"));
  assert.ok(ssrHtml.includes("--radius-sm:0px") || ssrHtml.includes("--radius-sm: 0px"));

  const otpSsrHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: null,
        initialLoginMethods: {
          clientId: "cid_demo", siteName: "Demo", appName: "Demo",
          effectiveMethods: ["phone_otp"], anonymousEnabled: false, oneTapEnabled: false,
          lastLoginMethodEnabled: false, socialProviders: [],
          wechat: { configured: false, enabled: false, fallbackEnabled: false },
          turnstile: { enabled: false, siteKey: null },
        },
        initialSession: null,
      },
      React.createElement(SignIn),
    ),
  );
  assert.ok(otpSsrHtml.includes('class="ba-otp-send-btn"') || otpSsrHtml.includes("ba-otp-send-btn"));
  assert.ok(otpSsrHtml.includes("var(--band-control-height, 40px)"));

  // TC-AUTO-01: Clerk 式协议栏（双配 / 单配 / 零配及不安全协议过滤）
  assert.deepEqual(
    resolveLegalLinksView({ termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" }),
    { termsHref: "https://example.com/terms", privacyHref: "https://example.com/privacy" },
  );
  assert.deepEqual(
    resolveLegalLinksView({ termsUrl: "https://example.com/terms", privacyUrl: null }),
    { termsHref: "https://example.com/terms", privacyHref: null },
  );
  assert.deepEqual(
    resolveLegalLinksView({ termsUrl: "javascript:alert(1)", privacyUrl: "/privacy" }),
    { termsHref: null, privacyHref: "/privacy" },
  );
  assert.equal(resolveLegalLinksView({}), null);
  assert.equal(resolveLegalLinksView(null), null);

  const renderWithLegal = (element, legalLinks) =>
    renderToStaticMarkup(
      React.createElement(
        BandAuthProvider,
        {
          client,
          autoLoad: false,
          initialBranding: {
            mode: "custom_domain", tenantId: "t1", tenantSlug: "demo", poolId: "p1", poolSlug: "main",
            signupEnabled: true, loginUiMode: "embedded",
            client: { clientId: "cid_demo", siteId: "s1", displayName: "Demo" },
            branding: { brandName: "Demo", legalLinks },
          },
          initialLoginMethods: {
            clientId: "cid_demo", siteName: "Demo", appName: "Demo", effectiveMethods: ["email_password"],
            anonymousEnabled: false, oneTapEnabled: false, lastLoginMethodEnabled: false,
            socialProviders: [], wechat: { configured: false, enabled: false, fallbackEnabled: false },
            turnstile: { enabled: false, siteKey: null },
          },
          initialSession: null,
        },
        element,
      ),
    );

  const modalEl = React.createElement(SignInModal, { open: true, onOpenChange: () => {} });
  const bothModal = renderWithLegal(modalEl, { termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" });
  assert.ok(bothModal.includes('data-band-auth-modal-legal=""') && !bothModal.includes("data-band-auth-legal"));

  const termsOnlyModal = renderWithLegal(modalEl, { termsUrl: "https://example.com/terms" });
  assert.ok(termsOnlyModal.includes('data-band-auth-modal-legal=""') && !termsOnlyModal.includes("data-band-auth-legal"));
  assert.ok(termsOnlyModal.includes("《服务协议》") && !termsOnlyModal.includes("《隐私政策》") && !termsOnlyModal.includes("《服务协议》与"));

  const noLegalModal = renderWithLegal(modalEl, {});
  assert.ok(!noLegalModal.includes("data-band-auth-modal-legal") && !noLegalModal.includes("data-band-auth-legal"));

  const bothSignIn = renderWithLegal(React.createElement(SignIn), { termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" });
  assert.ok(bothSignIn.includes('data-band-auth-legal=""') && bothSignIn.includes("《服务协议》</a>与<a") && bothSignIn.includes("《隐私政策》") && bothSignIn.includes('target="_blank"') && bothSignIn.includes('rel="noopener noreferrer"'));
  const privacyOnlySignIn = renderWithLegal(React.createElement(SignIn), { privacyUrl: "https://example.com/privacy" });
  assert.ok(privacyOnlySignIn.includes('data-band-auth-legal=""') && privacyOnlySignIn.includes("《隐私政策》") && !privacyOnlySignIn.includes("《服务协议》") && !privacyOnlySignIn.includes("与"));
  const termsOnlySignIn = renderWithLegal(React.createElement(SignIn), { termsUrl: "https://example.com/terms" });
  assert.ok(termsOnlySignIn.includes('data-band-auth-legal=""') && termsOnlySignIn.includes("《服务协议》") && !termsOnlySignIn.includes("《隐私政策》"));
  const noLegalSignIn = renderWithLegal(React.createElement(SignIn), {});
  assert.ok(!noLegalSignIn.includes("data-band-auth-legal") && !noLegalSignIn.includes("登录即表示同意"));
  const hiddenLegalSignIn = renderWithLegal(React.createElement(SignIn, { hideLegalLinks: true }), { termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" });
  assert.ok(!hiddenLegalSignIn.includes("data-band-auth-legal"));
  const hideHeaderSignIn = renderWithLegal(React.createElement(SignIn, { hideHeader: true }), { termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" });
  assert.ok(hideHeaderSignIn.includes('data-band-auth-legal=""'));
  const hideBothAuthView = renderWithLegal(React.createElement(AuthView, { view: "sign-in", hideHeader: true, hideLegalLinks: true }), { termsUrl: "https://example.com/terms", privacyUrl: "https://example.com/privacy" });
  assert.ok(!hideBothAuthView.includes("data-band-auth-legal"));

  // P2-4 & P3-B: enUS.common 超时恢复键纯英文与无多余跳转引导词断言
  for (const [k, expected] of [
    ["loadingTimeoutMessage", "Taking longer than expected to verify your session. Please retry or continue to sign in."],
    ["loadingOptionsTimeoutMessage", "Taking longer than expected to load sign-in options. Please retry."],
    ["loadingRetry", "Retry check"],
    ["loadingDirectLogin", "Go to sign in"],
  ]) {
    assert.equal(enUS.common[k], expected);
    assert.ok(!/[\u4e00-\u9fff]/.test(enUS.common[k]), `enUS.common.${k} 不得包含中文`);
  }
  assert.ok(!/continue to sign in|go to sign in/i.test(enUS.common.loadingOptionsTimeoutMessage));
  assert.ok(!enUS.common.loadingOptionsTimeoutMessage.includes("直接前往登录") && !zhCN.common.loadingOptionsTimeoutMessage.includes("直接前往登录"));

  // TC-AUTO-06: SessionExpiredModal 仅重放幂等读闭包 1 次、不重放非幂等写闭包（0 次），并激活绿色恢复状态条
  let modalOpen = true;
  let recoveredShown = false;
  let idempotentQueryCalls = 0;
  let nonIdempotentWriteCalls = 0;
  const _unregisteredDraftSubmit = () => {
    nonIdempotentWriteCalls += 1;
  };
  await executeSessionRecovery({
    closeModal: () => { modalOpen = false; },
    showRecoveryNotice: true,
    onShowRecoveryNotice: () => { recoveredShown = true; },
    retryIdempotentQuery: async () => { idempotentQueryCalls += 1; },
  });
  assert.equal(modalOpen, false);
  assert.equal(recoveredShown, true);
  assert.equal(idempotentQueryCalls, 1);
  assert.equal(nonIdempotentWriteCalls, 0);

  const recoveredBannerHtml = renderToStaticMarkup(
    React.createElement(SessionExpiredRecoveryBanner, {
      message: zhCN.auth.sessionRecoveredNotice,
      closeLabel: zhCN.common.close,
      onDismiss: () => {},
    }),
  );
  assert.ok(recoveredBannerHtml.includes('data-band-auth-session-recovered=""'));
  assert.ok(recoveredBannerHtml.includes('role="status"'));
  assert.ok(recoveredBannerHtml.includes("<svg"));
  assert.ok(recoveredBannerHtml.includes("身份已恢复，草稿完好保留，请再次点击提交保存"));
  assert.ok(recoveredBannerHtml.includes('aria-label="关闭"'));

  // 校验提示条字号行高与 dist/styles.css 视觉缺陷修复产物规则
  const stylesSrc = readFileSync(join(pkgRoot, "src", "styles.ts"), "utf8");
  assert.ok(stylesSrc.includes('fontSize: "0.75rem"') && stylesSrc.includes('lineHeight: "1.45"'));
  const distCss = readFileSync(join(pkgRoot, "dist", "styles.css"), "utf8");
  assert.ok(distCss.includes("idp-brand-spin"), "dist/styles.css 必须包含旋转关键帧 idp-brand-spin");
  assert.ok(distCss.includes("408px"), "dist/styles.css 必须包含 408px 骨架卡片规则");
  assert.ok(distCss.includes("ba-modal-banner") && !distCss.includes("ba-session-banner"));
  assert.ok(distCss.includes("ba-recovered-banner") && distCss.includes("1.5rem"));

  // dist/** 零 @idp/ 残留校验 & 模块顶层禁止随机数生成（模拟 workerd global scope 限制）
  const distFiles = collectDistFiles(join(pkgRoot, "dist"));
  assert.ok(distFiles.length > 0);
  for (const file of distFiles) {
    const text = readFileSync(file, "utf8");
    assert.ok(!/from\s+["']@idp\/|import\s*\(\s*["']@idp\//.test(text), `禁止 dist 残留 @idp/ 引用: ${file}`);
  }

  const origRand = Math.random;
  const origUuidDesc = globalThis.crypto ? Object.getOwnPropertyDescriptor(globalThis.crypto, "randomUUID") : undefined;
  Math.random = () => { throw new Error("Disallowed operation called within global scope"); };
  if (globalThis.crypto) {
    Object.defineProperty(globalThis.crypto, "randomUUID", {
      configurable: true,
      value: () => { throw new Error("Disallowed operation called within global scope"); },
    });
  }
  try {
    const mod = await import(`../dist/index.js?workerd_guard=${Date.now()}`);
    assert.equal(typeof mod.getAuthLifecycleTabId, "function");
  } finally {
    Math.random = origRand;
    if (globalThis.crypto) {
      if (origUuidDesc) Object.defineProperty(globalThis.crypto, "randomUUID", origUuidDesc);
      else delete globalThis.crypto.randomUUID;
    }
  }
});

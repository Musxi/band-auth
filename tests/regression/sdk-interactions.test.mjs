import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = dirname(dirname(testDir));
const reactPkgRequire = createRequire(join(repoRoot, "sdks", "react", "package.json"));

const React = reactPkgRequire("react");
const { renderToStaticMarkup } = reactPkgRequire("react-dom/server");
const jsSdk = await import("../../sdks/js/dist/index.js");
const reactSdk = await import("../../sdks/react/dist/index.js");

const {
  abortPendingPasskeyRequest,
  createBandAuthClient,
} = jsSdk;
const {
  AuthView,
  BandAuthProvider,
  SessionExpiredModal,
  SignInForm,
  SignInModal,
  broadcastAuthLifecycleEvent,
  canActivatePasskeyAutofill,
  fetchBffSessionSubject,
  isSameOriginPasskeyTarget,
  usePasskeyAutofill,
} = reactSdk;

/**
 * 轻量级 React 19 纯 Node Hook/函数组件运行器：
 * 支持 useState / useRef / useMemo / useCallback / useId / useEffect（含 cleanup）与 Context 读取。
 */
function mountHookHarness(renderFn, contextMap = new Map()) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  assert.ok(internals, "需要 React 19 internals 支持纯 Node Hook 交互测试");

  const slots = [];
  const pendingEffects = [];
  const activeCleanups = new Map();
  let hookIndex = 0;
  let idCounter = 0;
  let lastOutput;
  let unmounted = false;

  const flushEffects = async () => {
    while (pendingEffects.length > 0) {
      const task = pendingEffects.shift();
      const prevCleanup = activeCleanups.get(task.idx);
      if (typeof prevCleanup === "function") prevCleanup();
      const nextCleanup = task.create();
      activeCleanups.set(task.idx, nextCleanup);
    }
    await new Promise((r) => setTimeout(r, 0));
  };

  const dispatcher = {
    useState(init) {
      const idx = hookIndex++;
      if (!(idx in slots)) {
        slots[idx] = typeof init === "function" ? init() : init;
      }
      const setState = (updater) => {
        if (unmounted) return;
        const next = typeof updater === "function" ? updater(slots[idx]) : updater;
        if (Object.is(next, slots[idx])) return;
        slots[idx] = next;
        renderSync();
      };
      return [slots[idx], setState];
    },
    useRef(init) {
      const idx = hookIndex++;
      if (!(idx in slots)) slots[idx] = { current: init };
      return slots[idx];
    },
    useMemo(factory, deps) {
      const idx = hookIndex++;
      const prev = slots[idx];
      if (!prev || !deps || prev.deps.length !== deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]))) {
        slots[idx] = { value: factory(), deps: deps ?? [] };
      }
      return slots[idx].value;
    },
    useCallback(fn, deps) {
      return dispatcher.useMemo(() => fn, deps);
    },
    useId() {
      const idx = hookIndex++;
      if (!(idx in slots)) slots[idx] = `:r${idCounter++}:`;
      return slots[idx];
    },
    useEffect(create, deps) {
      const idx = hookIndex++;
      const prev = slots[idx];
      const changed =
        !prev || !deps || prev.deps.length !== deps.length || deps.some((d, i) => !Object.is(d, prev.deps[i]));
      if (changed) {
        slots[idx] = { deps: deps ?? [] };
        pendingEffects.push({ idx, create });
      }
    },
    useLayoutEffect(create, deps) {
      return dispatcher.useEffect(create, deps);
    },
    useContext(ctx) {
      return contextMap.get(ctx) ?? ctx._currentValue;
    },
    readContext(ctx) {
      return contextMap.get(ctx) ?? ctx._currentValue;
    },
  };

  function renderSync() {
    if (unmounted) return lastOutput;
    hookIndex = 0;
    const prevH = internals.H;
    internals.H = dispatcher;
    try {
      lastOutput = renderFn();
    } finally {
      internals.H = prevH;
    }
    return lastOutput;
  }

  renderSync();
  return {
    getOutput: () => lastOutput,
    rerender: async () => {
      renderSync();
      await flushEffects();
      return lastOutput;
    },
    flush: flushEffects,
    unmount: () => {
      unmounted = true;
      for (const cleanup of activeCleanups.values()) {
        if (typeof cleanup === "function") cleanup();
      }
      activeCleanups.clear();
    },
  };
}

function findElement(node, predicate) {
  if (!node || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findElement(item, predicate);
      if (hit) return hit;
    }
    return null;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) return node;
    for (const val of Object.values(node.props ?? {})) {
      if (val && typeof val === "object") {
        const hit = findElement(val, predicate);
        if (hit) return hit;
      }
    }
    return null;
  }
  return null;
}

function createBandAuthContextStub({
  client,
  user = null,
  session = null,
  refreshSession,
  isDarkTheme = false,
} = {}) {
  const effectiveClient =
    client ??
    createBandAuthClient({
      baseUrl: "https://auth.example.com",
      clientId: "cid_test",
      fetch: async () => new Response("{}", { status: 200 }),
    });
  return {
    client: effectiveClient,
    clientId: "cid_test",
    session: session ?? (user ? { user, session: { id: "s_1", userId: user.id, expiresAt: "2027-01-01T00:00:00Z" } } : null),
    user,
    sessionLoaded: true,
    branding: {
      mode: "custom_domain",
      tenantId: "t1",
      tenantSlug: "demo",
      poolId: "p1",
      poolSlug: "main",
      signupEnabled: true,
      loginUiMode: "embedded",
      client: { clientId: "cid_test", siteId: "s1", displayName: "Demo" },
      branding: { brandName: "Demo", darkMode: isDarkTheme ? "dark" : "light" },
    },
    brandingLoaded: true,
    loginMethods: {
      clientId: "cid_test",
      siteName: "Demo",
      appName: "Demo",
      effectiveMethods: ["email_password", "passkey"],
      anonymousEnabled: false,
      oneTapEnabled: false,
      lastLoginMethodEnabled: false,
      socialProviders: [],
      wechat: { configured: false, enabled: false, fallbackEnabled: false },
      turnstile: { enabled: false, siteKey: null },
    },
    loginMethodsLoaded: true,
    lastLoginMethod: null,
    isDarkTheme,
    locale: "zh-CN",
    localization: reactSdk.zhCN,
    refreshSession: refreshSession ?? (async () => null),
    refreshBranding: async () => null,
    refreshLoginMethods: async () => null,
    signOut: async () => {},
  };
}

function getBandAuthReactContext() {
  const h = mountHookHarness(() =>
    BandAuthProvider({
      client: createBandAuthClient({ baseUrl: "https://auth.example.com", fetch: async () => new Response("{}") }),
      autoLoad: false,
      children: null,
    }),
  );
  const ctx = h.getOutput().type;
  h.unmount();
  return ctx;
}

const BandAuthContextObj = getBandAuthReactContext();

test("SignInModal: closeOnSuccess 默认自动关窗、closeOnSuccess=false 保窗、Popup 广播仅触发 1 次 onSuccess 且 Portal 样式不重复", async () => {
  const origBC = globalThis.BroadcastChannel;
  const origFetch = globalThis.fetch;
  const channels = new Set();
  globalThis.BroadcastChannel = class MockBC {
    constructor(name) {
      this.name = name;
      this.onmessage = null;
      channels.add(this);
    }
    postMessage(data) {
      for (const ch of channels) {
        if (ch !== this && ch.name === this.name && ch.onmessage) {
          ch.onmessage({ data });
        }
      }
    }
    close() {
      channels.delete(this);
    }
  };

  try {
    // 1. 校验 Portal 样式净身：auth.classNames.root 仅在外层 .band-auth，内层 .ba-modal-backdrop 仅保留局部 classNames.root
    const stubClient = createBandAuthClient({
      baseUrl: "https://auth.example.com",
      clientId: "cid_portal",
      fetch: async () => new Response("{}", { status: 200 }),
    });
    const portalHtml = renderToStaticMarkup(
      React.createElement(
        BandAuthProvider,
        {
          client: stubClient,
          autoLoad: false,
          classNames: { root: "global-root-cls" },
          initialBranding: null,
          initialLoginMethods: null,
          initialSession: null,
        },
        React.createElement(SignInModal, {
          open: true,
          onOpenChange: () => {},
          classNames: { root: "local-modal-cls" },
        }),
      ),
    );
    const outerMatch = portalHtml.match(/data-band-auth-modal-portal=""[^>]*class="([^"]*)"/);
    const backdropMatch = portalHtml.match(/data-band-auth-modal=""[^>]*class="([^"]*)"/);
    assert.ok(outerMatch && outerMatch[1].includes("global-root-cls"));
    assert.ok(backdropMatch);
    assert.ok(backdropMatch[1].includes("local-modal-cls"));
    assert.ok(!backdropMatch[1].includes("global-root-cls"), "ba-modal-backdrop 不得重复拼接 auth.classNames.root");

    // 2. closeOnSuccess 默认 true：表单成功后自动调用 onOpenChange(false)
    let openCalls = [];
    let successPayloads = [];
    const ctxMap = new Map([
      [
        BandAuthContextObj,
        createBandAuthContextStub({
          refreshSession: async () => ({
            user: { id: "u_1", email: "a@example.com", name: "Alice" },
            session: { id: "s_1", userId: "u_1", expiresAt: "2027-01-01T00:00:00Z" },
          }),
        }),
      ],
    ]);

    const h1 = mountHookHarness(
      () =>
        SignInModal({
          open: true,
          bffBasePath: "",
          onOpenChange: (next) => openCalls.push(next),
          onSuccess: async (payload) => {
            successPayloads.push(payload);
          },
        }),
      ctxMap,
    );
    await h1.flush();
    const view1 = findElement(h1.getOutput(), (el) => el.type === AuthView);
    assert.ok(view1);
    await view1.props.onSuccess({ result: { user: { id: "u_1" } }, session: null });
    assert.equal(successPayloads.length, 1);
    assert.deepEqual(openCalls, [false]);
    h1.unmount();

    // 3. closeOnSuccess=false 时不自动关窗；且 onSuccess 抛错时不关窗
    openCalls = [];
    const h2 = mountHookHarness(
      () =>
        SignInModal({
          open: true,
          bffBasePath: "",
          closeOnSuccess: false,
          onOpenChange: (next) => openCalls.push(next),
          onSuccess: async () => {},
        }),
      ctxMap,
    );
    await h2.flush();
    const view2 = findElement(h2.getOutput(), (el) => el.type === AuthView);
    assert.ok(view2);
    await view2.props.onSuccess({ result: { user: { id: "u_1" } }, session: null });
    assert.deepEqual(openCalls, [], "closeOnSuccess=false 时不得自动关窗");
    h2.unmount();

    // 4. Popup AUTH_LOGIN（跨 tabId）在 BFF 模式下先拉 BFF /session 与 refreshSession，再触发 onSuccess 并关窗
    globalThis.fetch = async (url) => {
      if (String(url) === "/api/auth/session") {
        return new Response(
          JSON.stringify({ ok: true, authenticated: true, user: { sub: "sub_popup_1", name: "Popup User" }, session: { id: "bff_s1" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    };

    openCalls = [];
    successPayloads = [];
    const h3 = mountHookHarness(
      () =>
        SignInModal({
          open: true,
          bffBasePath: "/api/auth",
          onOpenChange: (next) => openCalls.push(next),
          onSuccess: async (payload) => {
            successPayloads.push(payload);
          },
        }),
      new Map([[BandAuthContextObj, createBandAuthContextStub({ refreshSession: async () => null })]]),
    );
    await h3.flush();

    // 模拟另一个标签页（Popup）广播 AUTH_LOGIN
    const popupCh = new BroadcastChannel("band-auth-lifecycle");
    popupCh.postMessage({ type: "AUTH_LOGIN", tabId: "popup-tab-1", ts: Date.now(), reason: "oauth_popup" });
    popupCh.close();
    await new Promise((r) => setTimeout(r, 20));

    assert.equal(successPayloads.length, 1);
    assert.equal(successPayloads[0].result.user.sub, "sub_popup_1");
    assert.deepEqual(openCalls, [false]);
    h3.unmount();

    // 5. 同标签 completeSilentOidcBridge 进行中（bridgingRef=true）收到 AUTH_LOGIN 不得重复触发 onSuccess
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.startsWith("/api/auth/start")) {
        return new Response(
          JSON.stringify({ ok: true, authorizeUrl: "https://auth.example.com/oauth2/authorize?state=s1" }),
          { status: 200 },
        );
      }
      if (u.startsWith("https://auth.example.com/oauth2/authorize")) {
        return new Response(
          JSON.stringify({ url: "https://app.example.com/api/auth/callback?code=c1&state=s1" }),
          { status: 200 },
        );
      }
      if (u.startsWith("/api/auth/callback")) {
        return new Response(
          JSON.stringify({ ok: true, authenticated: true, user: { sub: "sub_bridge_1" }, session: { id: "s_b1" } }),
          { status: 200 },
        );
      }
      return new Response("{}", { status: 200 });
    };
    const origUseAuthLifecycleChannel = reactSdk.useAuthLifecycleChannel;
    assert.equal(typeof origUseAuthLifecycleChannel, "function");

    let bridgeSuccessCount = 0;
    let bridgeOpenCalls = [];
    const h4 = mountHookHarness(
      () =>
        SignInModal({
          open: true,
          bffBasePath: "/api/auth",
          onOpenChange: (next) => bridgeOpenCalls.push(next),
          onSuccess: async () => {
            bridgeSuccessCount += 1;
          },
        }),
      new Map([
        [
          BandAuthContextObj,
          createBandAuthContextStub({
            client: createBandAuthClient({ baseUrl: "https://auth.example.com", fetch: globalThis.fetch }),
            refreshSession: async () => null,
          }),
        ],
      ]),
    );
    await h4.flush();
    const view4 = findElement(h4.getOutput(), (el) => el.type === AuthView);
    assert.ok(view4);
    await view4.props.onSuccess({ result: { user: { id: "u_bridge" } }, session: null });
    assert.equal(bridgeSuccessCount, 1, "completeSilentOidcBridge 内部广播 AUTH_LOGIN 时 onSuccess 仅应触发 1 次");
    assert.deepEqual(bridgeOpenCalls, [false]);
    h4.unmount();
  } finally {
    globalThis.BroadcastChannel = origBC;
    globalThis.fetch = origFetch;
  }
});

test("SessionExpiredModal: BFF sub 同坐标系核验（同号恢复 / 异号警告不关窗）、并发去重与纯第一方模式", async () => {
  const origFetch = globalThis.fetch;
  let h = null;
  let hFp = null;
  try {
    // 1. fetchBffSessionSubject 提取测试
    globalThis.fetch = async (url) => {
      if (String(url) === "/api/auth/session") {
        return new Response(JSON.stringify({ user: { sub: "sub_alice" }, session: { sub: "sub_fallback" } }), { status: 200 });
      }
      return new Response("{}", { status: 404 });
    };
    assert.equal(await fetchBffSessionSubject("/api/auth/"), "sub_alice");
    assert.equal(await fetchBffSessionSubject(""), null);

    // 2. BFF 模式：正常态预取 sub_alice -> 过期后异号登录 sub_bob 保留警告且不关窗 -> 换回 sub_alice 恢复关窗
    let currentBffSub = "sub_alice";
    globalThis.fetch = async (url) => {
      if (String(url) === "/api/auth/session") {
        return new Response(
          JSON.stringify({ user: { sub: currentBffSub }, session: { id: "bff_1" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("{}", { status: 404 });
    };

    let isOpen = false;
    let retryCount = 0;
    let recoveredCount = 0;
    const ctxMap = new Map([
      [
        BandAuthContextObj,
        createBandAuthContextStub({
          user: { id: "internal_uid_1", email: "alice@example.com", name: "Alice" },
          refreshSession: async () => null,
        }),
      ],
    ]);

    h = mountHookHarness(
      () =>
        SessionExpiredModal({
          open: isOpen,
          onOpenChange: (next) => {
            isOpen = next;
          },
          bffBasePath: "/api/auth",
          recoveryNoticeDurationMs: 0,
          retryIdempotentQuery: () => {
            retryCount += 1;
          },
          onRecovered: () => {
            recoveredCount += 1;
          },
        }),
      ctxMap,
    );
    await h.flush();
    await new Promise((r) => setTimeout(r, 10));

    // 触发会话过期（带一个不同格式的内部 id 不可干扰已快照的 pairwise sub_alice）
    broadcastAuthLifecycleEvent({ type: "AUTH_SESSION_EXPIRED" });
    await h.rerender();
    assert.equal(isOpen, true);

    const innerModal = findElement(h.getOutput(), (el) => el.type === SignInModal);
    assert.ok(innerModal);
    assert.equal(innerModal.props.closeOnSuccess, false, "SessionExpiredModal 必须显式传 closeOnSuccess=false");
    assert.equal(typeof innerModal.props.onLifecycleLogin, "function");

    // 异号登录（sub_bob）-> 不关窗、不重放、展示 role=alert 异账号提醒
    currentBffSub = "sub_bob";
    await innerModal.props.onSuccess({
      result: { user: { id: "internal_uid_2" } },
      session: null,
      bridgeResult: { ok: true, authenticated: true, returnTo: "/", user: { sub: "sub_bob" }, session: null },
    });
    await h.flush();
    assert.equal(isOpen, true, "异账号登录严禁关窗");
    assert.equal(retryCount, 0);
    const alertBox = findElement(h.getOutput(), (el) => el.props?.["data-band-auth-account-changed"] !== undefined);
    assert.ok(alertBox, "异账号必须渲染 data-band-auth-account-changed 提示");
    const alertContainer = findElement(h.getOutput(), (el) => el.props?.role === "alert");
    assert.ok(alertContainer, "异账号时 banner 容器 role 必须为 alert");

    // 并发触发 AUTH_LOGIN 与 AUTH_ACCOUNT_SWITCHED（恢复回 sub_alice）-> recoveringRef 互斥锁保证仅执行 1 次恢复
    currentBffSub = "sub_alice";
    const latestModal = findElement(h.getOutput(), (el) => el.type === SignInModal);
    await Promise.all([
      latestModal.props.onLifecycleLogin({ type: "AUTH_LOGIN", tabId: "popup-1", ts: Date.now() }),
      latestModal.props.onLifecycleLogin({ type: "AUTH_ACCOUNT_SWITCHED", tabId: "popup-1", ts: Date.now() }),
    ]);
    await h.rerender();
    assert.equal(isOpen, false, "同账号恢复后必须自动关窗");
    assert.equal(retryCount, 1, "并发生命周期恢复事件只能触发 1 次 retryIdempotentQuery");
    assert.equal(recoveredCount, 1);
    const recoveryBanner = findElement(h.getOutput(), (el) => el.type === reactSdk.SessionExpiredRecoveryBanner);
    assert.ok(recoveryBanner, "恢复后必须展示 SessionExpiredRecoveryBanner");
    assert.ok(renderToStaticMarkup(recoveryBanner).includes('data-band-auth-session-recovered=""'));
    h.unmount();

    // 3. 纯第一方模式（bffBasePath=""）：前后统一比对 user.id，不混比 sub
    let firstPartyOpen = false;
    let fpRetry = 0;
    let fpUser = { id: "usr_first_party_1", email: "fp@example.com", name: "FP" };
    const fpCtx = new Map([
      [
        BandAuthContextObj,
        createBandAuthContextStub({
          user: fpUser,
          refreshSession: async () => ({
            user: fpUser,
            session: { id: "s_fp", userId: fpUser.id, expiresAt: "2027-01-01T00:00:00Z" },
          }),
        }),
      ],
    ]);
    hFp = mountHookHarness(
      () =>
        SessionExpiredModal({
          open: firstPartyOpen,
          onOpenChange: (next) => {
            firstPartyOpen = next;
          },
          bffBasePath: "",
          recoveryNoticeDurationMs: 0,
          retryIdempotentQuery: () => {
            fpRetry += 1;
          },
        }),
      fpCtx,
    );
    await hFp.flush();
    broadcastAuthLifecycleEvent({ type: "AUTH_SESSION_EXPIRED", sub: "unrelated_sub" });
    await hFp.rerender();
    assert.equal(firstPartyOpen, true);

    const fpModal = findElement(hFp.getOutput(), (el) => el.type === SignInModal);
    await fpModal.props.onSuccess({
      result: { user: { id: "usr_first_party_1" } },
      session: { user: { id: "usr_first_party_1" }, session: { id: "s_fp2", userId: "usr_first_party_1", expiresAt: "2027-01-01T00:00:00Z" } },
    });
    await hFp.rerender();
    assert.equal(firstPartyOpen, false);
    assert.equal(fpRetry, 1);
    hFp.unmount();
  } finally {
    h?.unmount();
    hFp?.unmount();
    globalThis.fetch = origFetch;
  }
});

test("Passkey Conditional UI: 同源门控、单例中止控制、五重门控与 AbortError/NotAllowedError 静默退出", async () => {
  // 1. 严格同源门控纯函数校验
  assert.equal(isSameOriginPasskeyTarget("https://app.example.com/auth", "https://app.example.com"), true);
  assert.equal(isSameOriginPasskeyTarget("/api/auth", "https://app.example.com"), true);
  assert.equal(isSameOriginPasskeyTarget("https://auth.other.com", "https://app.example.com"), false);
  assert.equal(
    canActivatePasskeyAutofill({
      capabilityPasskey: true,
      policyLoading: false,
      canPasskey: true,
      twoFactorStep: false,
      activeMode: "password",
      clientBaseUrl: "https://app.example.com/auth",
      currentOrigin: "https://app.example.com",
    }),
    true,
  );
  assert.equal(
    canActivatePasskeyAutofill({
      capabilityPasskey: true,
      policyLoading: false,
      canPasskey: true,
      twoFactorStep: false,
      activeMode: "magic_link",
      clientBaseUrl: "https://app.example.com/auth",
      currentOrigin: "https://app.example.com",
    }),
    false,
  );

  // 2. @band-auth/js 单例中止与 mediation: "conditional"
  let getCalls = [];
  let abortedSignals = [];
  const mockCreds = {
    async get(opts) {
      getCalls.push(opts);
      return new Promise((_resolve, reject) => {
        opts.signal?.addEventListener("abort", () => {
          abortedSignals.push(true);
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    },
  };
  const client = createBandAuthClient({
    baseUrl: "https://app.example.com/auth",
    credentialsContainer: mockCreds,
    fetch: async (url) => {
      if (String(url).includes("/passkey/generate-authenticate-options")) {
        return new Response(JSON.stringify({ challenge: Buffer.from("ch").toString("base64url") }), { status: 200 });
      }
      return new Response("{}", { status: 200 });
    },
  });

  const pConditional = client.signInWithPasskey({ autoFill: true });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(getCalls.length, 1);
  assert.equal(getCalls[0].mediation, "conditional");
  assert.ok(getCalls[0].signal instanceof AbortSignal);

  abortPendingPasskeyRequest();
  await assert.rejects(pConditional, (err) => err.name === "AbortError");
  assert.equal(abortedSignals.length, 1);

  // 3. usePasskeyAutofill: 捕获 NotAllowedError / AbortError 时零红条静默退出，且卸载自动 abort
  const origWindow = globalThis.window;
  const origPk = globalThis.PublicKeyCredential;
  globalThis.window = { location: { origin: "https://app.example.com" } };
  globalThis.PublicKeyCredential = { isConditionalMediationAvailable: async () => true };

  try {
    let errorCalls = 0;
    let successCalls = 0;
    const rejectNotAllowedClient = createBandAuthClient({
      baseUrl: "https://app.example.com/auth",
      credentialsContainer: {
        async get() {
          const e = new Error("Not allowed");
          e.name = "NotAllowedError";
          throw e;
        },
      },
      fetch: async () =>
        new Response(JSON.stringify({ challenge: Buffer.from("ch").toString("base64url") }), { status: 200 }),
    });

    const hookHarness = mountHookHarness(() =>
      usePasskeyAutofill({
        client: rejectNotAllowedClient,
        capabilityPasskey: true,
        policyLoading: false,
        canPasskey: true,
        twoFactorStep: false,
        activeMode: "password",
        onSuccess: () => {
          successCalls += 1;
        },
        onError: () => {
          errorCalls += 1;
        },
      }),
    );
    await hookHarness.flush();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(errorCalls, 0, "NotAllowedError 必须静默退出且不触发 onError");
    assert.equal(successCalls, 0);
    hookHarness.unmount();

    // 4. SignInForm 接入 usePasskeyAutofill：激活态为主账号框追加 " webauthn"，切模式时中止挂起请求，OTP 框不加 webauthn
    let formCredAborted = 0;
    const formClient = createBandAuthClient({
      baseUrl: "https://app.example.com/auth",
      credentialsContainer: {
        async get(opts) {
          return new Promise((_resolve, reject) => {
            opts.signal?.addEventListener("abort", () => {
              formCredAborted += 1;
              const e = new Error("Aborted");
              e.name = "AbortError";
              reject(e);
            });
          });
        },
      },
      fetch: async (url) => {
        if (String(url).includes("/passkey/generate-authenticate-options")) {
          return new Response(JSON.stringify({ challenge: Buffer.from("ch2").toString("base64url") }), { status: 200 });
        }
        return new Response("{}", { status: 200 });
      },
    });
    const formCtx = createBandAuthContextStub({ client: formClient });
    formCtx.loginMethods.effectiveMethods = ["email_password", "email_otp", "passkey"];
    const formHarness = mountHookHarness(() => SignInForm({}), new Map([[BandAuthContextObj, formCtx]]));
    await formHarness.flush();
    await new Promise((r) => setTimeout(r, 20));

    const accountInput = findElement(
      formHarness.getOutput(),
      (el) => typeof el.props?.id === "string" && el.props.id.endsWith("-account"),
    );
    assert.ok(accountInput, "必须渲染主账号输入框");
    assert.equal(accountInput.props.autoComplete, "username webauthn");

    const otpTabBtn = findElement(
      formHarness.getOutput(),
      (el) => el.type === "button" && el.props?.role === "tab" && String(el.props?.children?.[0] ?? "").includes("验证码"),
    );
    assert.ok(otpTabBtn, "必须渲染验证码 Tab");
    otpTabBtn.props.onClick();
    await formHarness.flush();
    assert.equal(formCredAborted, 1, "切换登录模式时必须中止挂起的 Conditional Passkey 请求");
    const otpSection = findElement(formHarness.getOutput(), (el) => el.type === reactSdk.SignInOtpSection);
    assert.ok(otpSection, "切换到 OTP 模式应渲染 SignInOtpSection");
    assert.ok(!JSON.stringify(otpSection.props).includes("webauthn"), "OTP 框严禁包含 webauthn");
    formHarness.unmount();
  } finally {
    globalThis.window = origWindow;
    globalThis.PublicKeyCredential = origPk;
  }
});

test("嵌套 Modal Escape 栈、AST 边界与 Tailwind v4 变体词序静态验证", () => {
  const primitivesSrc = readFileSync(join(repoRoot, "packages/ui/src/primitives.tsx"), "utf8");
  assert.ok(primitivesSrc.includes("openModalStack"), "Modal 必须维护模块级 openModalStack");
  assert.ok(
    primitivesSrc.includes("openModalStack[openModalStack.length - 1] !== modalToken"),
    "Modal Escape 仅允许栈顶实例响应关闭",
  );

  const safelistCss = readFileSync(join(repoRoot, "sdks/react/src/styles/ui-safelist.css"), "utf8");
  assert.ok(safelistCss.includes("ba:lg:grid-cols-4"), "vite.config.ts 必须支持 BindingElement 默认参数提取");

  const distCss = readFileSync(join(repoRoot, "sdks/react/dist/styles.css"), "utf8");
  assert.ok(distCss.includes("ba\\:sm\\:flex-row") || distCss.includes("ba:sm:flex-row"));
});

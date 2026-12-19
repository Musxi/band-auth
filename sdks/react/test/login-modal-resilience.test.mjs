import assert from "node:assert/strict";
import { createRequire } from "node:module";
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
const sdk = await import("../dist/index.js");
const {
  AuthView,
  BandAuthProvider,
  ForgotPasswordForm,
  SignInForm,
  SignInModal,
  SignUpForm,
  TurnstileSlot,
  createBandAuthClient,
  useBranding,
} = sdk;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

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
      if (!(idx in slots)) slots[idx] = typeof init === "function" ? init() : init;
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

function getBandAuthReactContext() {
  const h = mountHookHarness(() =>
    BandAuthProvider({
      client: createBandAuthClient({ baseUrl: "https://auth.example.com", fetch: async () => jsonResponse({}) }),
      autoLoad: false,
      children: null,
    }),
    new Map(),
  );
  const ctx = h.getOutput().type;
  h.unmount();
  return ctx;
}

const BandAuthContextObj = getBandAuthReactContext();

const loginMethodsFixture = {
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
};

const initialBrandingFixture = {
  mode: "custom_domain",
  tenantId: "t1",
  tenantSlug: "demo",
  poolId: "p1",
  poolSlug: "main",
  signupEnabled: true,
  loginUiMode: "embedded",
  client: { clientId: "cid_test", siteId: "s1", displayName: "Demo Site" },
  branding: {
    brandName: "Demo Site",
    logoUrl: "/brand/logo-light.svg",
    darkLogoUrl: "/brand/logo-dark.svg",
    faviconUrl: "/favicon.svg?v=2",
    primaryColor: "#123456",
    borderRadius: "12px",
    darkMode: "auto",
    hidePlatformBrand: true,
  },
};

const serverBrandingFixture = {
  ...initialBrandingFixture,
  loginUiMode: "hosted",
  branding: {
    ...initialBrandingFixture.branding,
    brandName: "Server Demo",
    logoUrl: null,
    darkLogoUrl: null,
    faviconUrl: null,
  },
};

function createBandAuthContextStub(overrides = {}) {
  const effectiveClient =
    overrides.client ??
    createBandAuthClient({
      baseUrl: "https://auth.example.com",
      clientId: "cid_test",
      fetch: async () => jsonResponse({}),
    });
  const branding =
    overrides.branding === undefined
      ? {
          mode: "custom_domain",
          tenantId: "t1",
          tenantSlug: "demo",
          poolId: "p1",
          poolSlug: "main",
          signupEnabled: true,
          loginUiMode: "embedded",
          client: { clientId: "cid_test", siteId: "s1", displayName: "Demo" },
          branding: { brandName: "Demo", darkMode: "light" },
        }
      : overrides.branding;
  const loginMethods =
    overrides.loginMethods === undefined ? loginMethodsFixture : overrides.loginMethods;
  return {
    client: effectiveClient,
    clientId: "cid_test",
    session: null,
    user: null,
    sessionLoaded: true,
    branding,
    brandingLoaded: true,
    loginMethods,
    loginMethodsLoaded: true,
    error: null,
    lastLoginMethod: null,
    isDarkTheme: false,
    locale: "zh-CN",
    localization: sdk.zhCN,
    refreshSession: async () => null,
    refreshBranding: async () => null,
    refreshLoginMethods: async () => null,
    signOut: async () => {},
    ...overrides,
  };
}

test("useBranding: 相对品牌资源按页面 origin 解析，SSR 保留相对路径，危险协议一律拦截", () => {
  const renderLogo = (logoUrl) => {
    const ctx = createBandAuthContextStub({
      branding: {
        ...initialBrandingFixture,
        branding: { ...initialBrandingFixture.branding, logoUrl },
      },
    });
    const h = mountHookHarness(() => useBranding(), new Map([[BandAuthContextObj, ctx]]));
    try {
      return h.getOutput().logoUrl;
    } finally {
      h.unmount();
    }
  };

  // SSR / 无 origin 时保留合法相对路径，避免服务端渲染丢失品牌 logo
  assert.equal(renderLogo("/brand/logo-light.svg"), "/brand/logo-light.svg");
  assert.equal(renderLogo("https://cdn.example.com/logo.svg"), "https://cdn.example.com/logo.svg");
  for (const bad of [
    "",
    "   ",
    null,
    undefined,
    "javascript:alert(1)",
    "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=",
    "vbscript:msgbox(1)",
    "//evil.example/logo.svg",
    "/\\evil.example/logo.svg",
    "/brand/\u0000logo.svg",
  ]) {
    assert.equal(renderLogo(bad), null, `should reject ${String(bad)}`);
  }

  const prevWindow = globalThis.window;
  globalThis.window = { location: { origin: "https://host.example.com" } };
  try {
    assert.equal(renderLogo("/brand/logo-light.svg"), "https://host.example.com/brand/logo-light.svg");
    assert.equal(renderLogo("brand/logo.svg"), "https://host.example.com/brand/logo.svg");
    assert.equal(renderLogo("/favicon.svg?v=2"), "https://host.example.com/favicon.svg?v=2");
    assert.equal(renderLogo("https://cdn.example.com/logo.svg"), "https://cdn.example.com/logo.svg");
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test("有效初始配置在会话自动加载时不重复请求", async () => {
  let calls = 0;
  const client = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_test",
    fetch: async (url) => {
      if (String(url).includes("/platform/login-methods")) calls++;
      return jsonResponse(null);
    },
  });
  const h = mountHookHarness(() => BandAuthProvider({
    client, autoLoad: true, initialBranding: initialBrandingFixture,
    initialLoginMethods: loginMethodsFixture, children: null,
  }), new Map());
  try {
    await h.flush();
    assert.equal(h.getOutput().props.value.loginMethods, loginMethodsFixture);
    assert.equal(calls, 0);
  } finally {
    h.unmount();
  }
});

test("BandAuthProvider: 资源加载失败显式暴露错误并可重试加载；refreshBranding 保留 initialBranding 兜底资源", async () => {
  let brandingMode = "fail";
  let loginMode = "fail";
  let resolveDeferredBranding = null;
  let brandingCalls = 0;
  let loginCalls = 0;
  const client = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_test",
    fetch: async (url) => {
      const target = String(url);
      if (target.includes("/platform/branding")) {
        brandingCalls += 1;
        if (brandingMode === "fail") return jsonResponse({ error: "server_error" }, 500);
        if (brandingMode === "defer") {
          return new Promise((resolve) => {
            resolveDeferredBranding = () => resolve(jsonResponse(serverBrandingFixture));
          });
        }
        return jsonResponse(serverBrandingFixture);
      }
      if (target.includes("/platform/login-methods")) {
        loginCalls += 1;
        if (loginMode === "fail") return jsonResponse({ error: "server_error" }, 500);
        return jsonResponse(loginMethodsFixture);
      }
      if (target.includes("/get-session")) return jsonResponse(null);
      return jsonResponse({});
    },
  });

  const h = mountHookHarness(
    () =>
      BandAuthProvider({
        client,
        autoLoad: true,
        initialSession: null,
        children: null,
      }),
    new Map(),
  );
  try {
    await h.flush();
    await new Promise((r) => setTimeout(r, 10));

    let ctx = h.getOutput().props.value;
    assert.equal(brandingCalls, 1);
    assert.equal(loginCalls, 1);
    assert.equal(ctx.brandingLoaded, true, "失败后也必须结束 loading 态，不能无限加载");
    assert.equal(ctx.loginMethodsLoaded, true);
    assert.equal(ctx.branding, null);
    assert.equal(ctx.loginMethods, null);
    assert.ok(ctx.error instanceof Error);

    brandingMode = "defer";
    const pendingBranding = ctx.refreshBranding();
    ctx = h.getOutput().props.value;
    assert.equal(ctx.brandingLoaded, false, "重试期间切回 loading 态");
    assert.equal(typeof resolveDeferredBranding, "function");
    resolveDeferredBranding();
    await pendingBranding;
    ctx = h.getOutput().props.value;
    assert.equal(ctx.brandingLoaded, true);
    assert.equal(ctx.branding.branding.brandName, "Server Demo");

    loginMode = "success";
    await ctx.refreshLoginMethods();
    ctx = h.getOutput().props.value;
    assert.equal(ctx.loginMethodsLoaded, true);
    assert.deepEqual(ctx.loginMethods.effectiveMethods, ["email_password", "passkey"]);
    assert.equal(ctx.error, null);

    // 带 initialBranding 的 provider：服务端 branding 返回 logoUrl:null 时保留宿主初始品牌资源
    const client2 = createBandAuthClient({
      baseUrl: "https://auth.example.com",
      clientId: "cid_test",
      fetch: async (url) => {
        if (String(url).includes("/platform/branding")) return jsonResponse(serverBrandingFixture);
        return jsonResponse(loginMethodsFixture);
      },
    });
    const h2 = mountHookHarness(
      () =>
        BandAuthProvider({
          client: client2,
          autoLoad: false,
          initialBranding: initialBrandingFixture,
          initialLoginMethods: loginMethodsFixture,
          initialSession: null,
          children: null,
        }),
      new Map(),
    );
    try {
      await h2.flush();
      let ctx2 = h2.getOutput().props.value;
      assert.equal(ctx2.branding.branding.logoUrl, "/brand/logo-light.svg");
      await ctx2.refreshBranding();
      ctx2 = h2.getOutput().props.value;
      assert.equal(ctx2.branding.branding.brandName, "Server Demo");
      assert.equal(ctx2.branding.branding.logoUrl, "/brand/logo-light.svg", "服务端 null 不得覆盖初始 logoUrl");
      assert.equal(ctx2.branding.branding.darkLogoUrl, "/brand/logo-dark.svg");
      assert.equal(ctx2.branding.branding.faviconUrl, "/favicon.svg?v=2");
      assert.equal(ctx2.branding.branding.primaryColor, "#123456");
      assert.equal(ctx2.branding.branding.borderRadius, "12px");
      assert.equal(ctx2.branding.branding.hidePlatformBrand, true);
      assert.equal(ctx2.branding.signupEnabled, true);

      const ub = mountHookHarness(() => useBranding(), new Map([[BandAuthContextObj, ctx2]]));
      try {
        const brandingView = ub.getOutput();
        assert.equal(brandingView.brandName, "Server Demo");
        assert.equal(brandingView.logoUrl, "/brand/logo-light.svg");
      } finally {
        ub.unmount();
      }
    } finally {
      h2.unmount();
    }
  } finally {
    h.unmount();
  }
});

test("SignInModal: 委托 AuthView 提供内置注册/找回密码入口、外部回调优先、关闭复位与资源失败重试", async () => {
  let open = true;
  const ctxMap = new Map([[BandAuthContextObj, createBandAuthContextStub()]]);
  const h = mountHookHarness(
    () =>
      SignInModal({
        open,
        bffBasePath: "",
        onOpenChange: () => {},
        onSuccess: async () => {},
      }),
    ctxMap,
  );
  try {
    await h.flush();
    let authView = findElement(h.getOutput(), (el) => el.type === AuthView);
    assert.ok(authView, "弹窗内部渲染 AuthView");
    assert.equal(authView.props.hideLegalLinks, true);
    assert.equal(authView.props.redirectTo, undefined, "未传 redirectTo 时不得硬编码 /reset-password");
    assert.equal(authView.props.forgotPasswordUrl, undefined, "未传外链时交由 AuthView 切换内置视图");
    assert.equal(authView.props.signUpUrl, undefined);

    const hv = mountHookHarness(() => AuthView(authView.props), ctxMap);
    try {
      await hv.flush();
      let form = findElement(hv.getOutput(), (el) => el.type === SignInForm);
      assert.ok(form, "默认渲染登录表单");
      assert.equal(typeof form.props.onForgotPasswordClick, "function", "未传外链时默认提供找回密码入口");
      assert.equal(typeof form.props.onSignUpClick, "function", "未传外链时默认提供注册入口");

      form.props.onForgotPasswordClick();
      await hv.flush();
      const forgot = findElement(hv.getOutput(), (el) => el.type === ForgotPasswordForm);
      assert.ok(forgot, "点击找回密码应切换到内置找回密码表单");
      assert.equal(forgot.props.redirectTo, undefined, "未配置时重置回跳保持为空，由调用方或 SDK 配置决定");
      assert.equal(typeof forgot.props.onBackToSignIn, "function");
      forgot.props.onBackToSignIn();
      await hv.flush();
      form = findElement(hv.getOutput(), (el) => el.type === SignInForm);
      assert.ok(form, "找回密码表单可返回登录");

      form.props.onSignUpClick();
      await hv.flush();
      const signUp = findElement(hv.getOutput(), (el) => el.type === SignUpForm);
      assert.ok(signUp, "点击注册应切换到内置注册表单");
      assert.equal(typeof signUp.props.onSignInClick, "function");
      signUp.props.onSignInClick();
      await hv.flush();
      assert.ok(findElement(hv.getOutput(), (el) => el.type === SignInForm), "注册表单可返回登录");
    } finally {
      hv.unmount();
    }

    // 关闭弹窗后先进入 closed 状态播放退场动画，animationend 后卸载并复位视图
    open = false;
    await h.rerender();
    const closingSheet = findElement(h.getOutput(), (el) => el.props?.["data-band-auth-modal-sheet"] === "");
    assert.ok(closingSheet, "关闭动画期间应保留弹窗 DOM");
    assert.equal(closingSheet.props["data-state"], "closed");
    closingSheet.props.onAnimationEnd({
      target: closingSheet,
      currentTarget: closingSheet,
      animationName: "ba-modal-sheet-fade-scale-out",
    });
    await h.flush();
    assert.equal(h.getOutput(), null);
    open = true;
    await h.rerender();
    authView = findElement(h.getOutput(), (el) => el.type === AuthView);
    assert.ok(authView);
    const hReset = mountHookHarness(() => AuthView(authView.props), ctxMap);
    try {
      await hReset.flush();
      assert.ok(findElement(hReset.getOutput(), (el) => el.type === SignInForm));
    } finally {
      hReset.unmount();
    }
  } finally {
    h.unmount();
  }

  // 外部回调/URL 优先，危险 URL 不直接下发；合法外链保留
  let externalForgotClicks = 0;
  const flowPayloads = [];
  const h2 = mountHookHarness(
    () =>
      SignInModal({
        open: true,
        bffBasePath: "",
        onOpenChange: () => {},
        redirectTo: "https://auth.example.com/custom/reset",
        onFlowSuccess: async (payload) => {
          flowPayloads.push(payload);
        },
        forgotPasswordUrl: "https://auth.example.com/forgot-password",
        onForgotPasswordClick: () => {
          externalForgotClicks += 1;
        },
        signUpUrl: "javascript:alert(1)",
        classNames: undefined,
      }),
    ctxMap,
  );
  try {
    await h2.flush();
    const av2 = findElement(h2.getOutput(), (el) => el.type === AuthView);
    assert.ok(av2);
    assert.equal(av2.props.forgotPasswordUrl, "https://auth.example.com/forgot-password");
    assert.equal(av2.props.signUpUrl, undefined, "危险 URL 不得下发");
    assert.equal(av2.props.redirectTo, "https://auth.example.com/custom/reset", "显式配置的重置回跳应透传");
    const verifyPayload = { verified: true };
    await av2.props.onSuccess(verifyPayload);
    assert.deepEqual(flowPayloads, [verifyPayload], "非会话流程回调应转交 onFlowSuccess 且不被吞掉");
    const h2v = mountHookHarness(() => AuthView(av2.props), ctxMap);
    try {
      await h2v.flush();
      const externalForm = findElement(h2v.getOutput(), (el) => el.type === SignInForm);
      assert.ok(externalForm);
      assert.equal(externalForm.props.forgotPasswordUrl, "https://auth.example.com/forgot-password");
      assert.equal(typeof externalForm.props.onForgotPasswordClick, "function");
      externalForm.props.onForgotPasswordClick();
      assert.equal(externalForgotClicks, 1, "外部回调应透传并优先生效");
      assert.equal(externalForm.props.signUpUrl, undefined);
      assert.equal(typeof externalForm.props.onSignUpClick, "function");
      externalForm.props.onSignUpClick();
      await h2v.flush();
      assert.ok(findElement(h2v.getOutput(), (el) => el.type === SignUpForm), "危险注册 URL 应回退到内置注册视图");
    } finally {
      h2v.unmount();
    }
  } finally {
    h2.unmount();
  }

  // 资源加载失败且无兜底数据：登录表单就地展示可见错误与重试按钮
  let refreshBrandingCalls = 0;
  let refreshLoginMethodsCalls = 0;
  const errorCtx = createBandAuthContextStub({
    branding: null,
    brandingLoaded: true,
    loginMethods: null,
    loginMethodsLoaded: true,
    error: new Error("resource load failed"),
    refreshBranding: async () => {
      refreshBrandingCalls += 1;
      return null;
    },
    refreshLoginMethods: async () => {
      refreshLoginMethodsCalls += 1;
      return null;
    },
  });
  const h3 = mountHookHarness(
    () => SignInModal({ open: true, bffBasePath: "", onOpenChange: () => {} }),
    new Map([[BandAuthContextObj, errorCtx]]),
  );
  try {
    await h3.flush();
    assert.equal(findElement(h3.getOutput(), (el) => el.type === AuthView), null);
    const recovery = findElement(h3.getOutput(), (el) => el.props?.message === sdk.zhCN.common.loginOptionsFailed);
    assert.ok(recovery, "策略不可用时应显示配置错误并阻止默认表单");
    for (let click = 0; click < 10; click++) recovery.props.onRetry();
    assert.equal(refreshBrandingCalls, 1);
    assert.equal(refreshLoginMethodsCalls, 1);
  } finally {
    h3.unmount();
  }
});

function createFakeDocument() {
  const elementsById = new Map();
  const headChildren = [];
  const makeElement = (tag) => {
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(),
      id: "",
      src: "",
      async: false,
      defer: false,
      dataset: {},
      attributes: {},
      removed: false,
      setAttribute(name, value) {
        this.attributes[name] = String(value);
        if (name.startsWith("data-")) {
          const camel = name
            .slice(5)
            .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
          this.dataset[camel] = String(value);
        }
      },
      getAttribute(name) {
        return this.attributes[name] ?? null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      dispatch(type) {
        for (const fn of [...(listeners.get(type) ?? [])]) fn({ type, target: el });
        const prop = this[`on${type}`];
        if (typeof prop === "function") prop({ type, target: el });
      },
      remove() {
        this.removed = true;
        if (this.id) elementsById.delete(this.id);
        const idx = headChildren.indexOf(this);
        if (idx >= 0) headChildren.splice(idx, 1);
      },
      listenerCount(type) {
        return listeners.get(type)?.size ?? 0;
      },
    };
    return el;
  };
  const doc = {
    head: {
      appendChild(el) {
        headChildren.push(el);
        if (el.id) elementsById.set(el.id, el);
        return el;
      },
    },
    createElement(tag) {
      return makeElement(tag);
    },
    getElementById(id) {
      return elementsById.get(id) ?? null;
    },
  };
  return { doc, elementsById, headChildren };
}

test("TurnstileSlot: 脚本加载失败/超时展示错误与重试，成功渲染后回调 token 并正确 reset/remove", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;

  const fakeWindow = {};
  const { doc } = createFakeDocument();
  globalThis.window = fakeWindow;
  globalThis.document = doc;

  const pendingTimeouts = new Map();
  let timeoutSeq = 1;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 12000) {
      const id = { fakeTimeoutId: timeoutSeq++ };
      pendingTimeouts.set(id, fn);
      return id;
    }
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = (id) => {
    if (id && typeof id === "object" && pendingTimeouts.delete(id)) return;
    if (pendingTimeouts.delete(id)) return;
    origClearTimeout(id);
  };

  const fireNextTimeout = () => {
    const entries = [...pendingTimeouts.entries()];
    assert.ok(entries.length > 0, "应存在 Turnstile 加载超时定时器");
    const [id, fn] = entries[entries.length - 1];
    pendingTimeouts.delete(id);
    fn({});
  };

  const fakeContainer = { id: "fake-turnstile-container" };
  const localCtx = createBandAuthContextStub({
    loginMethods: {
      ...loginMethodsFixture,
      turnstile: { enabled: true, siteKey: "site-key-demo" },
    },
  });
  const ctxMap = new Map([[BandAuthContextObj, localCtx]]);

  const tokens = [];
  let expires = 0;
  let resetSignal = 0;
  let h = null;
  try {
    h = mountHookHarness(
      () =>
        TurnstileSlot({
          onToken: (token) => tokens.push(token),
          onExpire: () => {
            expires += 1;
          },
          resetSignal,
        }),
      ctxMap,
    );
    const refSlot = findElement(h.getOutput(), (el) => el.props?.ref && typeof el.props.ref === "object");
    assert.ok(refSlot, "应渲染 Turnstile 容器引用");
    refSlot.props.ref.current = fakeContainer;

    await h.flush();
    assert.equal(h.getOutput().props["data-band-auth-turnstile"], "");
    assert.equal(findElement(h.getOutput(), (el) => el.props?.role === "alert"), null, "加载中不应提前展示错误");
    const firstScript = doc.getElementById("band-auth-turnstile-script");
    assert.ok(firstScript, "应注入 Turnstile 脚本");
    assert.equal(
      firstScript.src,
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
    );
    assert.equal(pendingTimeouts.size, 1);

    // 1. 脚本加载失败 -> 可见错误提示 + 重试按钮，不放行提交
    firstScript.dispatch("error");
    await h.flush();
    assert.equal(expires, 1, "加载失败应通知 onExpire 清理旧 token");
    assert.equal(pendingTimeouts.size, 0, "失败后必须清理超时定时器");
    assert.equal(doc.getElementById("band-auth-turnstile-script"), null);
    let errorBox = findElement(
      h.getOutput(),
      (el) => el.props?.role === "alert" && el.props?.className === "ba-alert-stack",
    );
    assert.ok(errorBox);
    assert.ok(
      findElement(errorBox, (el) => el.props?.children === sdk.zhCN.auth.turnstileFailed),
      "应展示加载失败文案",
    );
    let retryBtn = findElement(
      h.getOutput(),
      (el) => el.type === "button" && el.props?.children === sdk.zhCN.common.retry,
    );
    assert.ok(retryBtn, "应展示重新加载验证按钮");

    // 2. 重试后脚本加载成功 -> 渲染 widget；成功回调 token 后清理定时器
    const renderCalls = [];
    const resetIds = [];
    const removedIds = [];
    let widgetOptions = null;
    fakeWindow.turnstile = {
      render(container, options) {
        renderCalls.push({ container, options });
        widgetOptions = options;
        return "widget-1";
      },
      reset(id) {
        resetIds.push(id);
      },
      remove(id) {
        removedIds.push(id);
      },
    };
    retryBtn.props.onClick();
    await h.flush();
    assert.equal(findElement(h.getOutput(), (el) => el.props?.role === "alert"), null, "重试成功后应清除错误提示");
    assert.equal(renderCalls.length, 1);
    assert.equal(renderCalls[0].container, fakeContainer);
    assert.equal(widgetOptions.sitekey, "site-key-demo");
    assert.equal(typeof widgetOptions.callback, "function");
    assert.equal(typeof widgetOptions["error-callback"], "function");
    assert.equal(typeof widgetOptions["expired-callback"], "function");
    assert.equal(typeof widgetOptions["timeout-callback"], "function");
    assert.equal(typeof widgetOptions["unsupported-callback"], "function");
    assert.equal(widgetOptions.size, "flexible");
    assert.equal(widgetOptions.retry, "auto");
    assert.equal(widgetOptions["retry-interval"], 8000);
    assert.equal(widgetOptions["refresh-expired"], "auto");
    assert.equal(widgetOptions["refresh-timeout"], "auto");
    assert.equal(pendingTimeouts.size, 0, "widget 渲染成功后不应继续保留加载超时定时器");

    widgetOptions.callback("token-abc");
    assert.deepEqual(tokens, ["token-abc"]);
    assert.equal(findElement(h.getOutput(), (el) => el.props?.role === "alert"), null);

    // resetSignal 递增触发 widget reset
    resetSignal = 1;
    await h.rerender();
    assert.deepEqual(resetIds, ["widget-1"]);

    // widget 内部错误回调 -> 展示错误态，允许再次重试
    widgetOptions["error-callback"]();
    errorBox = findElement(
      h.getOutput(),
      (el) => el.props?.role === "alert" && el.props?.className === "ba-alert-stack",
    );
    assert.ok(errorBox);

    // 卸载后移除 widget 与脚本监听，且不再残留定时器
    h.unmount();
    h = null;
    assert.deepEqual(removedIds, ["widget-1"]);
    assert.equal(pendingTimeouts.size, 0);
  } finally {
    h?.unmount();
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("TurnstileSlot: 脚本加载超时展示超时错误与重试入口", async () => {
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;

  const fakeWindow = {};
  const { doc } = createFakeDocument();
  globalThis.window = fakeWindow;
  globalThis.document = doc;

  const pendingTimeouts = new Map();
  let timeoutSeq = 1;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms === 12000) {
      const id = { fakeTimeoutId: timeoutSeq++ };
      pendingTimeouts.set(id, fn);
      return id;
    }
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = (id) => {
    if (id && typeof id === "object" && pendingTimeouts.delete(id)) return;
    if (pendingTimeouts.delete(id)) return;
    origClearTimeout(id);
  };

  const localCtx = createBandAuthContextStub({
    loginMethods: {
      ...loginMethodsFixture,
      turnstile: { enabled: true, siteKey: "site-key-demo" },
    },
  });
  let h = null;
  try {
    h = mountHookHarness(
      () => TurnstileSlot({ onToken: () => {}, onExpire: () => {} }),
      new Map([[BandAuthContextObj, localCtx]]),
    );
    const refSlot = findElement(h.getOutput(), (el) => el.props?.ref && typeof el.props.ref === "object");
    refSlot.props.ref.current = { id: "fake-turnstile-container" };
    await h.flush();
    assert.equal(pendingTimeouts.size, 1);
    const [[, timeoutFn]] = [...pendingTimeouts.entries()];
    pendingTimeouts.clear();
    timeoutFn({});
    const errorBox = findElement(
      h.getOutput(),
      (el) => el.props?.role === "alert" && el.props?.className === "ba-alert-stack",
    );
    assert.ok(errorBox);
    assert.ok(
      findElement(errorBox, (el) => el.props?.children === sdk.zhCN.auth.turnstileTimeout),
      "超时应展示超时文案与重试入口",
    );
    assert.ok(
      findElement(
        h.getOutput(),
        (el) => el.type === "button" && el.props?.children === sdk.zhCN.common.retry,
      ),
    );
  } finally {
    h?.unmount();
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("login, switch and logout discard stale policy and initial data", async () => {
  const next = { ...loginMethodsFixture, effectiveMethods: ["email_otp"] };
  const reads = [];
  let invalidations = 0;
  const client = {
    clientId: "cid_test",
    getLoginMethods: () => new Promise((resolve) => reads.push(resolve)),
    getSession: async () => null,
    signOut: async () => ({}),
    invalidateLoginMethods: () => { invalidations++; },
  };
  let seed = loginMethodsFixture;
  const h = mountHookHarness(() => BandAuthProvider({
    client, initialLoginMethods: seed, initialSession: null, initialBranding: initialBrandingFixture, children: null,
  }));
  const context = () => h.getOutput().props.value;
  try {
    await h.flush();
    assert.equal(reads.length, 0);
    sdk.broadcastAuthLifecycleEvent({ type: "AUTH_LOGIN" });
    sdk.broadcastAuthLifecycleEvent({ type: "AUTH_ACCOUNT_SWITCHED" });
    assert.equal(invalidations, 2);
    assert.equal(reads.length, 2);
    reads[1](next);
    await new Promise((resolve) => setImmediate(resolve));
    reads[0](loginMethodsFixture);
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(context().loginMethods, next);
    await context().signOut();
    assert.equal(invalidations, 3);
    assert.equal(context().loginMethods, null);
    reads[2](next);
    await new Promise((resolve) => setImmediate(resolve));
    seed = undefined;
    await h.rerender();
    seed = loginMethodsFixture;
    await h.rerender();
    assert.equal(context().loginMethods, null);
    for (const finish of reads.slice(3)) finish(next);
  } finally {
    h.unmount();
  }
});

test("a seed consumed on one issuer is not reused after a client change", async () => {
  let client = { clientId: "cid_test", baseUrl: "https://auth.example.test/t/a" };
  const h = mountHookHarness(() => BandAuthProvider({
    client, initialLoginMethods: loginMethodsFixture, initialSession: null,
    initialBranding: initialBrandingFixture, autoLoad: false, children: null,
  }));
  try {
    await h.flush();
    assert.equal(h.getOutput().props.value.loginMethods, loginMethodsFixture);
    client = { ...client, baseUrl: "https://auth.example.test/t/b" };
    await h.rerender();
    assert.equal(h.getOutput().props.value.loginMethods, null);
  } finally {
    h.unmount();
  }
});

test("custom client timeouts release the form twice and ignore late results", async () => {
  const timers = new Set();
  const schedule = globalThis.setTimeout;
  const cancel = globalThis.clearTimeout;
  const late = [];
  const client = {
    clientId: "cid_test",
    getLoginMethods: () => new Promise((resolve) => late.push(resolve)),
    getBranding: () => new Promise(() => {}),
  };
  let h;
  try {
    globalThis.setTimeout = (fn, ms, ...args) => {
      if (ms !== 5000) return schedule(fn, ms, ...args);
      timers.add(fn);
      return fn;
    };
    globalThis.clearTimeout = (id) => { if (!timers.delete(id)) cancel(id); };
    h = mountHookHarness(() => BandAuthProvider({ client, initialSession: null, children: null }));
    const context = () => h.getOutput().props.value;
    await h.flush();
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.equal(timers.size, 2);
      for (const expire of [...timers]) expire();
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(context().loginMethodsLoaded, true);
      assert.equal(context().brandingLoaded, true);
      assert.equal(context().loginMethods, null);
      if (attempt === 0) {
        void context().refreshBranding();
        void context().refreshLoginMethods();
      }
    }
    const success = context().refreshLoginMethods();
    late[2](loginMethodsFixture);
    await success;
    for (const resolve of late.slice(0, 2)) resolve({ ...loginMethodsFixture, effectiveMethods: ["email_otp"] });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(context().loginMethods, loginMethodsFixture);
    assert.equal(context().branding, null);
    assert.equal(timers.size, 0);
  } finally {
    h?.unmount();
    globalThis.setTimeout = schedule;
    globalThis.clearTimeout = cancel;
  }
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const { renderToStaticMarkup } = loadReactDep("react-dom/server");
const sdk = await import("../dist/index.js");
const { acquireBackgroundIsolation } = await import("../src/auth/background-isolation.ts");
const { usePolicyResourcesRetry } = await import("../src/auth/use-policy-resources-retry.ts");
const motionUtils = await import("../src/auth/use-modal-presence.ts");
const turnstileGuard = await import("../src/auth/turnstile-guard.ts");

const {
  BandAuthProvider,
  ForgotPasswordForm,
  SignInForm,
  SignInModal,
  SignUpForm,
  TurnstileSlot,
  createBandAuthClient,
  zhCN,
  enUS,
} = sdk;

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    await new Promise((resolve) => setTimeout(resolve, 0));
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

function findAllElements(node, predicate, out = []) {
  if (!node || typeof node !== "object") return out;
  if (Array.isArray(node)) {
    for (const item of node) findAllElements(item, predicate, out);
    return out;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) out.push(node);
    for (const val of Object.values(node.props ?? {})) {
      if (val && typeof val === "object") findAllElements(val, predicate, out);
    }
  }
  return out;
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
  effectiveMethods: ["email_password"],
  anonymousEnabled: false,
  oneTapEnabled: false,
  lastLoginMethodEnabled: false,
  socialProviders: [],
  wechat: { configured: false, enabled: false, fallbackEnabled: false },
  turnstile: { enabled: false, siteKey: null },
};

const brandingFixture = {
  mode: "custom_domain",
  tenantId: "t1",
  tenantSlug: "demo",
  poolId: "p1",
  poolSlug: "main",
  signupEnabled: true,
  loginUiMode: "embedded",
  client: { clientId: "cid_test", siteId: "s1", displayName: "Demo" },
  branding: {
    brandName: "Demo",
    logoUrl: null,
    darkLogoUrl: null,
    darkMode: "light",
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
  return {
    client: effectiveClient,
    clientId: "cid_test",
    session: null,
    user: null,
    sessionLoaded: true,
    branding: overrides.branding === undefined ? brandingFixture : overrides.branding,
    brandingLoaded: true,
    loginMethods: overrides.loginMethods === undefined ? loginMethodsFixture : overrides.loginMethods,
    loginMethodsLoaded: true,
    error: null,
    lastLoginMethod: null,
    isDarkTheme: false,
    locale: "zh-CN",
    localization: zhCN,
    refreshSession: async () => null,
    refreshBranding: async () => null,
    refreshLoginMethods: async () => null,
    signOut: async () => {},
    ...overrides,
  };
}

test("动效预设映射、退场 fallback 与构建 CSS 关键帧只使用 opacity/transform", () => {
  assert.equal(motionUtils.resolveModalMotionPreset("auto", true), "slide-up");
  assert.equal(motionUtils.resolveModalMotionPreset("auto", false), "fade-scale");
  for (const preset of ["fade-scale", "slide-up", "spring-scale", "fade", "none"]) {
    assert.equal(motionUtils.resolveModalMotionPreset(preset, true), preset);
    assert.equal(motionUtils.resolveModalMotionPreset(preset, false), preset);
  }
  assert.equal(motionUtils.resolveModalExitFallbackMs("fade-scale", false), 260);
  assert.equal(motionUtils.resolveModalExitFallbackMs("slide-up", false), 280);
  assert.equal(motionUtils.resolveModalExitFallbackMs("spring-scale", false), 260);
  assert.equal(motionUtils.resolveModalExitFallbackMs("fade", false), 260);
  assert.equal(motionUtils.resolveModalExitFallbackMs("none", false), 0);
  assert.equal(motionUtils.resolveModalExitFallbackMs("auto", true), 280);
  assert.equal(motionUtils.resolveModalExitFallbackMs("auto", false), 260);

  const distCss = readFileSync(join(pkgRoot, "dist", "styles.css"), "utf8");
  const keyframes = [
    "ba-modal-backdrop-in",
    "ba-modal-backdrop-out",
    "ba-modal-sheet-fade-scale-in",
    "ba-modal-sheet-fade-scale-out",
    "ba-modal-sheet-slide-up-in",
    "ba-modal-sheet-slide-up-out",
    "ba-modal-sheet-spring-scale-in",
    "ba-modal-sheet-spring-scale-out",
    "ba-modal-sheet-fade-in",
    "ba-modal-sheet-fade-out",
  ];
  for (const name of keyframes) {
    const start = distCss.indexOf(`@keyframes ${name}{`);
    assert.ok(start >= 0, `dist/styles.css 必须包含 @keyframes ${name}`);
    let depth = 0;
    let end = start;
    for (let i = distCss.indexOf("{", start); i < distCss.length; i += 1) {
      if (distCss[i] === "{") depth += 1;
      else if (distCss[i] === "}") {
        depth -= 1;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    const block = distCss.slice(start, end);
    assert.ok(/opacity:/.test(block), `${name} 必须只使用 opacity/transform，当前缺少 opacity`);
    const declarations = block.match(/[a-z-]+:/g) ?? [];
    for (const prop of declarations) {
      assert.ok(
        prop === "opacity:" || prop === "transform:",
        `${name} 禁止动画非合成属性: ${prop}`,
      );
    }
  }
  assert.match(distCss, /\[data-band-auth-motion=slide-up\]/);
  assert.match(distCss, /\[data-band-auth-motion=spring-scale\]/);
  assert.match(distCss, /\[data-band-auth-motion=fade\]/);
  assert.match(distCss, /\[data-band-auth-motion=none\][^{]*\{[^}]*animation:\s*none/);
  assert.match(distCss, /\[data-band-auth-motion=auto\][^{]*\{[^}]*ba-modal-sheet-slide-up-in/);
  assert.match(distCss, /@media\s*\(max-width:640px\)\s*\{[^@]*\[data-band-auth-motion=auto\]/);
  assert.match(distCss, /ba-modal-loading-pad\{min-height:22rem\}/);
  assert.match(distCss, /ba-turnstile-slot\{[^}]*min-height:65px/);
  assert.match(distCss, /prefers-reduced-motion:\s*reduce/);

  assert.equal(typeof enUS.auth.turnstileRequired, "string");
  assert.equal(typeof zhCN.auth.turnstileRequired, "string");
  assert.equal(typeof enUS.common.loadingRetrying, "string");
  assert.equal(typeof zhCN.common.loadingRetrying, "string");
});

test("useModalPresence 退场动画保留、快速重开取消定时器、none/reduced-motion 立即卸载", async () => {
  let open = true;
  let reducedMotion = false;
  let exitFallbackMs = 20;
  const h = mountHookHarness(() =>
    motionUtils.useModalPresence({ open, reducedMotion, exitFallbackMs }),
  );
  try {
    await h.flush();
    assert.equal(h.getOutput().present, true);
    assert.equal(h.getOutput().state, "open");

    open = false;
    await h.rerender();
    assert.equal(h.getOutput().present, true, "关闭后应保留 present 播放退场动画");
    assert.equal(h.getOutput().state, "closed");

    // 快速重开必须取消退场定时器，不得闪断
    open = true;
    await h.rerender();
    assert.equal(h.getOutput().present, true);
    assert.equal(h.getOutput().state, "open");
    await wait(40);
    assert.equal(h.getOutput().present, true);
    assert.equal(h.getOutput().state, "open");

    open = false;
    await h.rerender();
    await wait(45);
    assert.equal(h.getOutput().present, false, "退场 fallback 到期后必须卸载");
    assert.equal(h.getOutput().state, "closed");

    // 再次打开后主动调用 finishExit
    open = true;
    await h.rerender();
    assert.equal(h.getOutput().present, true);
    open = false;
    await h.rerender();
    h.getOutput().finishExit();
    await h.flush();
    assert.equal(h.getOutput().present, false);

    // reducedMotion 立即卸载
    open = true;
    reducedMotion = false;
    await h.rerender();
    reducedMotion = true;
    open = false;
    await h.rerender();
    assert.equal(h.getOutput().present, false, "reducedMotion 下应立即卸载");

    // exitFallbackMs = 0（motion=none）立即卸载
    reducedMotion = false;
    exitFallbackMs = 0;
    open = true;
    await h.rerender();
    open = false;
    await h.rerender();
    assert.equal(h.getOutput().present, false, "motion=none 应立即卸载");
  } finally {
    h.unmount();
  }
});

test("SignInModal 数据属性、退场 animationend、关闭单飞与 reduced-motion 立即关闭", async () => {
  const { createBandAuthClient: createClient } = sdk;
  const client = createClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_test",
    fetch: async () => jsonResponse({}),
  });
  const ssrHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: { ...brandingFixture, signupEnabled: true },
        initialLoginMethods: loginMethodsFixture,
        initialSession: null,
      },
      React.createElement(SignInModal, { open: true, motion: "slide-up", onOpenChange: () => {} }),
    ),
  );
  assert.ok(ssrHtml.includes('data-band-auth-motion="slide-up"'));
  assert.ok(ssrHtml.includes('data-band-auth-modal-state="open"'));
  assert.ok(ssrHtml.includes('data-band-auth-modal-sheet=""'));
  assert.ok(ssrHtml.includes('data-state="open"'));
  const defaultHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: brandingFixture,
        initialLoginMethods: loginMethodsFixture,
        initialSession: null,
      },
      React.createElement(SignInModal, { open: true, onOpenChange: () => {} }),
    ),
  );
  assert.ok(defaultHtml.includes('data-band-auth-motion="fade-scale"'), "默认动效应为 fade-scale");

  let open = true;
  let closeCalls = 0;
  let mode = "fade-scale";
  const ctxMap = new Map([[BandAuthContextObj, createBandAuthContextStub()]]);
  const h = mountHookHarness(
    () =>
      SignInModal({
        open,
        motion: mode,
        bffBasePath: "",
        onOpenChange: (next) => {
          closeCalls += 1;
          open = next;
        },
      }),
    ctxMap,
  );
  try {
    await h.flush();
    const closeBtn = findElement(
      h.getOutput(),
      (el) => el.type === "button" && el.props?.className?.includes("ba-modal-close"),
    );
    assert.ok(closeBtn);
    closeBtn.props.onClick();
    assert.equal(closeCalls, 1);
    assert.equal(open, false);
    await h.rerender();
    const closingSheet = findElement(h.getOutput(), (el) => el.props?.["data-band-auth-modal-sheet"] === "");
    assert.ok(closingSheet);
    assert.equal(closingSheet.props["data-state"], "closed");
    // 关闭态重复点击关闭按钮不得再次触发 onOpenChange
    const closeBtnAgain = findElement(
      h.getOutput(),
      (el) => el.type === "button" && el.props?.className?.includes("ba-modal-close"),
    );
    closeBtnAgain.props.onClick();
    assert.equal(closeCalls, 1, "关闭态重复关闭必须单飞");

    // 非 ba-modal-* 动画或子元素冒泡不得提前卸载
    closingSheet.props.onAnimationEnd({
      target: {},
      currentTarget: closingSheet,
      animationName: "ba-modal-sheet-fade-scale-out",
    });
    await h.flush();
    assert.ok(findElement(h.getOutput(), (el) => el.props?.["data-band-auth-modal-sheet"] === ""));
    closingSheet.props.onAnimationEnd({
      target: closingSheet,
      currentTarget: closingSheet,
      animationName: "unrelated-animation",
    });
    await h.flush();
    assert.ok(findElement(h.getOutput(), (el) => el.props?.["data-band-auth-modal-sheet"] === ""));
    closingSheet.props.onAnimationEnd({
      target: closingSheet,
      currentTarget: closingSheet,
      animationName: "ba-modal-sheet-fade-scale-out",
    });
    await h.flush();
    assert.equal(h.getOutput(), null, "退场 animationend 后应卸载弹窗");

    // 快速重开恢复 open 态
    open = true;
    mode = "none";
    await h.rerender();
    let sheet = findElement(h.getOutput(), (el) => el.props?.["data-band-auth-modal-sheet"] === "");
    assert.ok(sheet);
    assert.equal(sheet.props["data-state"], "open");
    const root = findElement(h.getOutput(), (el) => el.props?.["data-band-auth-motion"] === "none");
    assert.ok(root, "motion=none 必须写入 data-band-auth-motion");
    // motion=none 关闭时同步卸载
    open = false;
    await h.rerender();
    assert.equal(h.getOutput(), null, "motion=none 关闭应立即卸载");

    // reduced-motion 下即使默认动效也立即卸载
    const prevWindow = globalThis.window;
    const listeners = new Set();
    globalThis.window = {
      matchMedia(query) {
        return {
          matches: query.includes("prefers-reduced-motion"),
          addEventListener(_type, fn) {
            listeners.add(fn);
          },
          removeEventListener(_type, fn) {
            listeners.delete(fn);
          },
        };
      },
    };
    let open2 = true;
    const h2 = mountHookHarness(
      () => SignInModal({ open: open2, motion: "fade-scale", bffBasePath: "", onOpenChange: () => {} }),
      ctxMap,
    );
    try {
      await h2.flush();
      open2 = false;
      await h2.rerender();
      assert.equal(h2.getOutput(), null, "prefers-reduced-motion 下关闭应立即卸载");
    } finally {
      h2.unmount();
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
    }
  } finally {
    h.unmount();
  }
});

test("背景 inert/aria-hidden 隔离引用计数与幂等恢复原值", () => {
  const makeElement = (name, attrs = {}) => {
    const map = new Map(Object.entries(attrs));
    return {
      name,
      children: [],
      contains(target) {
        return this === target || this.children.some((child) => child.contains?.(target));
      },
      getAttribute(key) {
        return map.has(key) ? map.get(key) : null;
      },
      setAttribute(key, value) {
        map.set(key, String(value));
      },
      removeAttribute(key) {
        map.delete(key);
      },
    };
  };
  const app = makeElement("app", { "aria-hidden": "false" });
  const other = makeElement("other", { "aria-hidden": "true", inert: "true" });
  const dialog = makeElement("dialog");
  const wrapper = makeElement("wrapper");
  wrapper.children.push(dialog);
  const body = { children: [app, other, wrapper, dialog] };
  const doc = { body };

  const releaseA = acquireBackgroundIsolation(dialog, doc);
  assert.equal(app.getAttribute("aria-hidden"), "true");
  assert.equal(app.getAttribute("inert"), "");
  assert.equal(other.getAttribute("aria-hidden"), "true");
  assert.equal(other.getAttribute("inert"), "");
  assert.equal(wrapper.getAttribute("aria-hidden"), null, "包含弹窗根节点的祖先不得被隔离");
  assert.equal(dialog.getAttribute("aria-hidden"), null, "弹窗根节点自身不得被隔离");

  const releaseB = acquireBackgroundIsolation(dialog, doc);
  releaseA();
  assert.equal(app.getAttribute("aria-hidden"), "true", "嵌套弹窗释放其一不得提前解除背景隔离");
  releaseA();
  assert.equal(app.getAttribute("aria-hidden"), "true", "重复释放必须幂等");
  releaseB();
  assert.equal(app.getAttribute("aria-hidden"), "false", "应恢复原 aria-hidden 值");
  assert.equal(app.getAttribute("inert"), null, "原先无 inert 时应移除属性");
  assert.equal(other.getAttribute("aria-hidden"), "true", "应恢复原有 aria-hidden=true");
  assert.equal(other.getAttribute("inert"), "true", "应恢复原有 inert=true");
});

test("背景 inert/aria-hidden 隔离兼容 Shadow DOM：不得隔离弹窗所在宿主及其祖先", () => {
  const makeElement = (name, attrs = {}) => {
    const map = new Map(Object.entries(attrs));
    return {
      name,
      children: [],
      contains(target) {
        return this === target || this.children.some((child) => child.contains?.(target));
      },
      getAttribute(key) {
        return map.has(key) ? map.get(key) : null;
      },
      setAttribute(key, value) {
        map.set(key, String(value));
      },
      removeAttribute(key) {
        map.delete(key);
      },
    };
  };
  const app = makeElement("app");
  const host = makeElement("band-auth-signin-modal");
  host.getRootNode = () => ({});
  const wrapper = makeElement("wrapper");
  wrapper.children.push(host);
  wrapper.getRootNode = () => ({});
  const body = { children: [app, wrapper, host] };
  const dialog = makeElement("dialog-in-shadow");
  const shadowRoot = {};
  dialog.getRootNode = () => shadowRoot;
  shadowRoot.host = host;
  const doc = { body };

  const release = acquireBackgroundIsolation(dialog, doc);
  assert.equal(app.getAttribute("aria-hidden"), "true", "弹窗宿主之外的真背景节点仍应隔离");
  assert.equal(app.getAttribute("inert"), "");
  assert.equal(host.getAttribute("aria-hidden"), null, "Shadow DOM 宿主自身不得被隔离");
  assert.equal(host.getAttribute("inert"), null);
  assert.equal(wrapper.getAttribute("aria-hidden"), null, "包含 Shadow DOM 宿主的祖先不得被隔离");
  assert.equal(wrapper.getAttribute("inert"), null);
  release();
  assert.equal(app.getAttribute("aria-hidden"), null, "释放后应恢复背景节点");
  assert.equal(app.getAttribute("inert"), null);
});

test("SignInModal 先解除背景 inert/aria-hidden 再恢复焦点，保证关闭后宿主焦点可恢复", () => {
  const source = readFileSync(join(pkgRoot, "src/auth/sign-in-modal.tsx"), "utf8");
  const isolationAt = source.indexOf("acquireBackgroundIsolation(root");
  const focusEffectAt = source.indexOf("acquireBodyScrollLock()");
  assert.ok(isolationAt > 0 && focusEffectAt > 0);
  assert.ok(isolationAt < focusEffectAt, "背景隔离 effect 必须位于焦点/锁滚 effect 之前，卸载时才不会在 inert 根节点内恢复焦点");
});

test("usePolicyResourcesRetry 单飞并递增 restartKey，结束后释放 busy", async () => {
  let brandingCalls = 0;
  let loginCalls = 0;
  const pending = [];
  const h = mountHookHarness(() =>
    usePolicyResourcesRetry({
      refreshBranding: () => {
        brandingCalls += 1;
        return new Promise((resolve) => pending.push(resolve));
      },
      refreshLoginMethods: () => {
        loginCalls += 1;
        return new Promise((resolve) => pending.push(resolve));
      },
    }),
  );
  try {
    assert.equal(h.getOutput().retrying, false);
    assert.equal(h.getOutput().restartKey, 0);
    h.getOutput().retry();
    h.getOutput().retry();
    assert.equal(brandingCalls, 1, "重试期间重复触发不得重复请求");
    assert.equal(loginCalls, 1);
    assert.equal(h.getOutput().retrying, true);
    assert.equal(h.getOutput().restartKey, 1);
    for (const resolve of pending) resolve(null);
    await h.flush();
    assert.equal(h.getOutput().retrying, false);
    h.getOutput().retry();
    assert.equal(h.getOutput().restartKey, 2);
    for (const resolve of pending) resolve(null);
    await h.flush();
  } finally {
    h.unmount();
  }
});

test("auth-context 请求序号：过期成功/失败不覆盖最新数据，signOut 使在途 refreshSession 失效", async () => {
  const deferredBranding = [];
  const deferredLogin = [];
  const deferredSession = [];
  const client = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_test",
    fetch: async (url) => {
      const target = String(url);
      if (target.includes("/platform/branding")) {
        return new Promise((resolve) => deferredBranding.push(resolve));
      }
      if (target.includes("/platform/login-methods")) {
        return new Promise((resolve) => deferredLogin.push(resolve));
      }
      if (target.includes("/get-session")) {
        return new Promise((resolve) => deferredSession.push(resolve));
      }
      if (target.includes("/sign-out")) return jsonResponse({ success: true });
      return jsonResponse({});
    },
  });
  const bridge = (name) => ({
    ...brandingFixture,
    branding: { ...brandingFixture.branding, brandName: name },
  });
  const h = mountHookHarness(
    () =>
      BandAuthProvider({
        client,
        autoLoad: false,
        initialBranding: brandingFixture,
        initialLoginMethods: loginMethodsFixture,
        initialSession: null,
        children: null,
      }),
    new Map(),
  );
  try {
    await h.flush();
    let ctx = h.getOutput().props.value;

    // 品牌请求：旧请求晚到成功不得覆盖新请求结果
    const staleBranding = ctx.refreshBranding();
    const latestBranding = ctx.refreshBranding();
    assert.equal(deferredBranding.length, 2);
    deferredBranding[1](jsonResponse(bridge("Latest Brand")));
    const latestResult = await latestBranding;
    assert.equal(latestResult.branding.brandName, "Latest Brand");
    ctx = h.getOutput().props.value;
    assert.equal(ctx.branding.branding.brandName, "Latest Brand");
    assert.equal(ctx.brandingLoaded, true);

    deferredBranding[0](jsonResponse(bridge("Stale Brand")));
    const staleResult = await staleBranding;
    assert.equal(staleResult, null, "过期请求应返回 null");
    ctx = h.getOutput().props.value;
    assert.equal(ctx.branding.branding.brandName, "Latest Brand", "过期成功响应不得覆盖最新品牌");
    assert.equal(ctx.brandingLoaded, true);

    // 品牌请求：旧请求晚到失败不得写入 error
    const staleFail = ctx.refreshBranding();
    const freshOk = ctx.refreshBranding();
    assert.equal(deferredBranding.length, 4);
    deferredBranding[3](jsonResponse(bridge("Freshest Brand")));
    await freshOk;
    deferredBranding[2](jsonResponse({ error: "server_error" }, 500));
    assert.equal(await staleFail, null);
    ctx = h.getOutput().props.value;
    assert.equal(ctx.error, null, "过期失败响应不得写入 error");
    assert.equal(ctx.branding.branding.brandName, "Freshest Brand");
    assert.equal(ctx.brandingLoaded, true);

    // 登录方式请求：旧成功不得覆盖新结果
    const staleLogin = ctx.refreshLoginMethods();
    client.invalidateLoginMethods();
    const freshLogin = ctx.refreshLoginMethods();
    assert.equal(deferredLogin.length, 2);
    const newMethods = { ...loginMethodsFixture, effectiveMethods: ["email_password", "email_otp"] };
    deferredLogin[1](jsonResponse(newMethods));
    await freshLogin;
    deferredLogin[0](jsonResponse({ ...loginMethodsFixture, effectiveMethods: ["passkey"] }));
    assert.equal(await staleLogin, null);
    ctx = h.getOutput().props.value;
    assert.deepEqual(ctx.loginMethods.effectiveMethods, ["email_password", "email_otp"]);
    assert.equal(ctx.loginMethodsLoaded, true);

    // signOut 后未完成 refreshSession 不得复活旧会话
    const pendingSession = ctx.refreshSession();
    assert.equal(deferredSession.length, 1);
    await ctx.signOut();
    ctx = h.getOutput().props.value;
    assert.equal(ctx.session, null);
    assert.equal(ctx.sessionLoaded, true);
    deferredSession[0](jsonResponse({ user: { id: "u_stale" }, session: { id: "s_stale" } }));
    assert.equal(await pendingSession, null);
    ctx = h.getOutput().props.value;
    assert.equal(ctx.session, null, "signOut 后在途 refreshSession 必须失效");
    assert.equal(ctx.sessionLoaded, true);
  } finally {
    h.unmount();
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
          const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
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

function withTurnstileEnv(run) {
  return async () => {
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
    try {
      await run({ fakeWindow, doc, pendingTimeouts });
    } finally {
      if (prevWindow === undefined) delete globalThis.window;
      else globalThis.window = prevWindow;
      if (prevDocument === undefined) delete globalThis.document;
      else globalThis.document = prevDocument;
      globalThis.setTimeout = origSetTimeout;
      globalThis.clearTimeout = origClearTimeout;
    }
  };
}

test(
  "TurnstileSlot: action/theme/language 透传、错误分级、挑战保留 widget/脚本、reset 异常与恢复清除错误",
  withTurnstileEnv(async ({ fakeWindow, doc }) => {
    const resetCalls = [];
    const removedCalls = [];
    const renderCalls = [];
    let widgetOptions = null;
    fakeWindow.turnstile = {
      render(container, options) {
        renderCalls.push({ container, options });
        widgetOptions = options;
        return "widget-adv";
      },
      ready(cb) {
        cb();
      },
      reset(id) {
        resetCalls.push(id);
      },
      remove(id) {
        removedCalls.push(id);
      },
    };
    let resetShouldThrow = false;
    fakeWindow.turnstile.reset = (id) => {
      resetCalls.push(id);
      if (resetShouldThrow) throw new Error("reset failed");
    };

    const localCtx = createBandAuthContextStub({
      loginMethods: {
        ...loginMethodsFixture,
        turnstile: { enabled: true, siteKey: "site-adv" },
      },
    });
    const tokens = [];
    let expires = 0;
    const errors = [];
    let resetSignal = 0;
    const h = mountHookHarness(
      () =>
        TurnstileSlot({
          onToken: (token) => tokens.push(token),
          onExpire: () => {
            expires += 1;
          },
          onError: (failure) => errors.push(failure),
          resetSignal,
          action: "sign_in",
          theme: "dark",
          language: "en",
        }),
      new Map([[BandAuthContextObj, localCtx]]),
    );
    try {
      const refSlot = findElement(h.getOutput(), (el) => el.props?.ref && typeof el.props.ref === "object");
      refSlot.props.ref.current = { id: "container-adv" };
      await h.flush();
      assert.equal(renderCalls.length, 1);
      assert.equal(widgetOptions.action, "sign_in");
      assert.equal(widgetOptions.theme, "dark");
      assert.equal(widgetOptions.language, "en");
      assert.equal(widgetOptions.size, "flexible");
      const scriptAfterRender = doc.getElementById("band-auth-turnstile-script");

      // 挑战级错误：展示失败文案，但保留 widget 与脚本，不主动移除
      widgetOptions["error-callback"]("106010");
      assert.equal(errors.at(-1).kind, "challenge");
      assert.equal(errors.at(-1).code, "106010");
      assert.equal(expires, 1, "挑战失败应通知清理旧 token");
      assert.equal(removedCalls.length, 0, "挑战级错误不得移除 widget");
      assert.equal(doc.getElementById("band-auth-turnstile-script"), scriptAfterRender);
      assert.ok(findElement(h.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileFailed));
      const container = findElement(h.getOutput(), (el) => el.props?.hidden !== undefined);
      assert.equal(container.props.hidden, false, "挑战级错误且有 widget 时应继续显示 widget");

      // 成功回调清除错误并恢复 ready
      widgetOptions.callback("token-1");
      assert.deepEqual(tokens, ["token-1"]);
      assert.equal(findElement(h.getOutput(), (el) => el.props?.role === "alert"), null);

      // timeout-callback 与 unsupported-callback 分级
      widgetOptions["timeout-callback"]("timeout-code");
      assert.equal(errors.at(-1).kind, "timeout");
      assert.equal(errors.at(-1).code, "timeout-code");
      assert.ok(findElement(h.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileTimeout));

      widgetOptions.callback("token-2");
      widgetOptions["unsupported-callback"]();
      assert.equal(errors.at(-1).kind, "unsupported");
      assert.ok(findElement(h.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileUnsupported));
      assert.equal(
        findElement(h.getOutput(), (el) => el.type === "button" && el.props?.children === zhCN.common.retry),
        null,
        "unsupported 不提供重试按钮",
      );

      // 恢复后 resetSignal 抛错 -> reset 失败分级
      widgetOptions.callback("token-3");
      resetShouldThrow = true;
      resetSignal = 1;
      await h.rerender();
      assert.equal(errors.at(-1).kind, "reset");
      assert.equal(errors.at(-1).message, "reset failed");
      assert.ok(findElement(h.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileFailed));

      // 重新渲染卸载后清理 widget
      h.unmount();
      assert.deepEqual(removedCalls, ["widget-adv"]);
    } finally {
      h.unmount();
    }
  }),
);

test(
  "TurnstileSlot: 加载超时后迟到脚本 resolve 不得挂载 widget 或覆盖超时态",
  withTurnstileEnv(async ({ fakeWindow, doc, pendingTimeouts }) => {
    const renderCalls = [];
    let resolveLoad = null;
    const localCtx = createBandAuthContextStub({
      loginMethods: {
        ...loginMethodsFixture,
        turnstile: { enabled: true, siteKey: "site-timeout-late" },
      },
    });
    const errors = [];
    let h = null;
    try {
      h = mountHookHarness(
        () => TurnstileSlot({ onToken: () => {}, onError: (failure) => errors.push(failure) }),
        new Map([[BandAuthContextObj, localCtx]]),
      );
      const refSlot = findElement(h.getOutput(), (el) => el.props?.ref && typeof el.props.ref === "object");
      refSlot.props.ref.current = { id: "container-late" };
      await h.flush();
      const script = doc.getElementById("band-auth-turnstile-script");
      assert.ok(script);
      // 脚本加载事件回调捕获 pending ready；这里用 ready 挂起模拟网络慢响应
      fakeWindow.turnstile = {
        render() {
          renderCalls.push("rendered");
          return "late-widget";
        },
        ready(cb) {
          resolveLoad = cb;
        },
      };
      script.dispatch("load");
      const [[, timeoutFn]] = [...pendingTimeouts.entries()];
      pendingTimeouts.clear();
      timeoutFn({});
      assert.equal(errors.at(-1).kind, "timeout");
      assert.equal(doc.getElementById("band-auth-turnstile-script"), null, "超时应移除脚本允许下次重试");
      if (resolveLoad) resolveLoad();
      await h.flush();
      assert.equal(renderCalls.length, 0, "超时后迟到脚本就绪不得再挂载 widget");
      assert.equal(errors.at(-1).kind, "timeout");
      assert.ok(findElement(h.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileTimeout));
    } finally {
      h?.unmount();
    }
  }),
);

test(
  "TurnstileSlot: async/defer 脚本 load 后直接渲染，不调用会抛错的 turnstile.ready()",
  withTurnstileEnv(async ({ fakeWindow, doc }) => {
    const renderCalls = [];
    const errors = [];
    let readyCalls = 0;
    const localCtx = createBandAuthContextStub({
      loginMethods: {
        ...loginMethodsFixture,
        turnstile: { enabled: true, siteKey: "site-direct-load" },
      },
    });
    let h = null;
    try {
      h = mountHookHarness(
        () => TurnstileSlot({ onToken: () => {}, onError: (failure) => errors.push(failure) }),
        new Map([[BandAuthContextObj, localCtx]]),
      );
      const refSlot = findElement(h.getOutput(), (el) => el.props?.ref && typeof el.props.ref === "object");
      refSlot.props.ref.current = { id: "container-direct" };
      await h.flush();
      const script = doc.getElementById("band-auth-turnstile-script");
      assert.ok(script);
      fakeWindow.turnstile = {
        render() {
          renderCalls.push("rendered");
          return "direct-widget";
        },
        ready() {
          readyCalls += 1;
          throw new Error("Remove async/defer from the Turnstile api.js script tag before using turnstile.ready().");
        },
      };
      script.dispatch("load");
      await h.flush();
      assert.equal(readyCalls, 0, "async/defer 脚本加载完成后不得调用 turnstile.ready()");
      assert.equal(renderCalls.length, 1);
      assert.equal(errors.length, 0);
      assert.equal(doc.getElementById("band-auth-turnstile-script"), script);
    } finally {
      h?.unmount();
    }
  }),
);

test("SignInForm 人机校验前置拦截：缺 token 不调用 client、提示并聚焦验证区，token 到达后解除并透传", async () => {
  const requests = [];
  const client = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_test",
    fetch: async (url) => {
      requests.push(String(url));
      return jsonResponse({ user: { id: "u1" }, session: { id: "s1" } });
    },
  });
  const ctx = createBandAuthContextStub({
    client,
    loginMethods: {
      ...loginMethodsFixture,
      turnstile: { enabled: true, siteKey: "site-guard" },
    },
  });
  const h = mountHookHarness(
    () => SignInForm({ onSuccess: async () => {} }),
    new Map([[BandAuthContextObj, ctx]]),
  );
  try {
    await h.flush();
    const emailInput = findElement(
      h.getOutput(),
      (el) => typeof el.props?.id === "string" && el.props.id.endsWith("-account") && typeof el.props.onChange === "function",
    );
    const passwordInput = findElement(
      h.getOutput(),
      (el) => el.props?.type === "password" && typeof el.props.onChange === "function",
    );
    assert.ok(emailInput && passwordInput);
    emailInput.props.onChange({ target: { value: "user@example.com" } });
    passwordInput.props.onChange({ target: { value: "Passw0rd!" } });
    const form = findElement(h.getOutput(), (el) => el.type === "form");
    assert.ok(form);
    await form.props.onSubmit({ preventDefault() {} });
    assert.equal(requests.length, 0, "缺少 Turnstile token 时不得发起登录请求");
    assert.ok(
      findElement(h.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileRequired),
      "应展示请先完成人机验证文案",
    );
    const slot = findElement(h.getOutput(), (el) => el.type === TurnstileSlot);
    assert.ok(slot);
    assert.equal(slot.props.action, "sign_in");
    slot.props.onToken("captcha-token-1");
    await h.flush();
    assert.equal(
      findElement(h.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileRequired),
      null,
      "Turnstile token 到达后应清除提示",
    );
    const formAgain = findElement(h.getOutput(), (el) => el.type === "form");
    await formAgain.props.onSubmit({ preventDefault() {} });
    assert.ok(requests.length > 0, "取得 token 后应正常发起登录请求");
    assert.ok(requests.some((url) => url.includes("sign-in")), "应调用登录接口");
  } finally {
    h.unmount();
  }
});

test("SignUpForm / ForgotPasswordForm 人机校验前置拦截与 Turnstile action 透传", async () => {
  const signupRequests = [];
  const signupClient = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_test",
    fetch: async (url) => {
      signupRequests.push(String(url));
      return jsonResponse({ user: { id: "u1" } });
    },
  });
  const signupCtx = createBandAuthContextStub({
    client: signupClient,
    loginMethods: {
      ...loginMethodsFixture,
      turnstile: { enabled: true, siteKey: "site-guard" },
    },
  });
  const h = mountHookHarness(
    () => SignUpForm({ signInUrl: "/signin", onSuccess: async () => {} }),
    new Map([[BandAuthContextObj, signupCtx]]),
  );
  try {
    await h.flush();
    const inputs = findAllElements(
      h.getOutput(),
      (el) => typeof el.props?.onChange === "function" && (el.props?.type === "text" || el.props?.type === "email" || el.props?.type === "password"),
    );
    const nameInput = inputs.find((el) => el.props.type === "text");
    const emailInput = inputs.find((el) => el.props.type === "email");
    const passwordInputs = inputs.filter((el) => el.props.type === "password");
    assert.ok(nameInput && emailInput && passwordInputs.length >= 2);
    nameInput.props.onChange({ target: { value: "Alice" } });
    emailInput.props.onChange({ target: { value: "alice@example.com" } });
    passwordInputs[0].props.onChange({ target: { value: "Passw0rd!" } });
    passwordInputs[1].props.onChange({ target: { value: "Passw0rd!" } });
    const form = findElement(h.getOutput(), (el) => el.type === "form");
    await form.props.onSubmit({ preventDefault() {} });
    assert.equal(signupRequests.length, 0, "注册缺少人机 token 时不得请求");
    assert.ok(findElement(h.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileRequired));
    const slot = findElement(h.getOutput(), (el) => el.type === TurnstileSlot);
    assert.ok(slot);
    assert.equal(slot.props.action, "sign_up");
    slot.props.onToken("signup-captcha");
    await h.flush();
    const formAgain = findElement(h.getOutput(), (el) => el.type === "form");
    await formAgain.props.onSubmit({ preventDefault() {} });
    assert.ok(signupRequests.length > 0, "取得 token 后注册请求应发起");
  } finally {
    h.unmount();
  }

  const resetRequests = [];
  const resetClient = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_test",
    fetch: async (url) => {
      resetRequests.push(String(url));
      return jsonResponse({ success: true });
    },
  });
  const resetCtx = createBandAuthContextStub({
    client: resetClient,
    loginMethods: {
      ...loginMethodsFixture,
      turnstile: { enabled: true, siteKey: "site-guard" },
    },
  });
  const h2 = mountHookHarness(
    () => ForgotPasswordForm({ redirectTo: "https://auth.example.com/reset-password" }),
    new Map([[BandAuthContextObj, resetCtx]]),
  );
  try {
    await h2.flush();
    const emailInput = findElement(
      h2.getOutput(),
      (el) => el.props?.type === "email" && typeof el.props.onChange === "function",
    );
    assert.ok(emailInput);
    emailInput.props.onChange({ target: { value: "alice@example.com" } });
    const form = findElement(h2.getOutput(), (el) => el.type === "form");
    await form.props.onSubmit({ preventDefault() {} });
    assert.equal(resetRequests.length, 0, "找回密码缺少人机 token 时不得请求");
    assert.ok(findElement(h2.getOutput(), (el) => el.props?.children === zhCN.auth.turnstileRequired));
    const slot = findElement(h2.getOutput(), (el) => el.type === TurnstileSlot);
    assert.ok(slot);
    assert.equal(slot.props.action, "password_reset");
    slot.props.onToken("reset-captcha");
    await h2.flush();
    const formAgain = findElement(h2.getOutput(), (el) => el.type === "form");
    await formAgain.props.onSubmit({ preventDefault() {} });
    assert.ok(resetRequests.length > 0, "取得 token 后找回密码请求应发起");
  } finally {
    h2.unmount();
  }
});

test("SignUpForm 验证邮件重发成功后进入 60 秒冷却并禁用重发按钮", async () => {
  const requests = [];
  const client = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_test",
    fetch: async (url) => {
      requests.push(String(url));
      return jsonResponse({ success: true });
    },
  });
  const ctx = createBandAuthContextStub({
    client,
    loginMethods: { ...loginMethodsFixture, turnstile: { enabled: false } },
  });
  const h = mountHookHarness(
    () => SignUpForm({ signInUrl: "/signin", onSuccess: async () => {} }),
    new Map([[BandAuthContextObj, ctx]]),
  );
  try {
    await h.flush();
    const inputs = findAllElements(
      h.getOutput(),
      (el) => typeof el.props?.onChange === "function" && (el.props?.type === "text" || el.props?.type === "email" || el.props?.type === "password"),
    );
    inputs.find((el) => el.props.type === "text").props.onChange({ target: { value: "Alice" } });
    inputs.find((el) => el.props.type === "email").props.onChange({ target: { value: "alice@example.com" } });
    const passwords = inputs.filter((el) => el.props.type === "password");
    passwords[0].props.onChange({ target: { value: "Passw0rd!" } });
    passwords[1].props.onChange({ target: { value: "Passw0rd!" } });
    const form = findElement(h.getOutput(), (el) => el.type === "form");
    await form.props.onSubmit({ preventDefault() {} });
    await h.flush();
    assert.ok(requests.some((url) => url.includes("sign-up")), "注册请求应成功");

    const resendButton = () =>
      findElement(
        h.getOutput(),
        (el) => typeof el.props?.onClick === "function" && el.props?.children === zhCN.signUp.resendButton,
      );
    const resend = resendButton();
    assert.ok(resend, "注册成功后应展示重发按钮");
    await resend.props.onClick();
    await h.flush();
    assert.equal(requests.filter((url) => url.includes("send-verification-email")).length, 1);
    const cooling = findElement(
      h.getOutput(),
      (el) => typeof el.props?.onClick === "function" && typeof el.props?.children === "string" && el.props.children.includes("秒后可重新发送"),
    );
    assert.ok(cooling, "重发成功后按钮应显示冷却倒计时");
    assert.equal(cooling.props.disabled, true, "冷却期间重发按钮应禁用");
    assert.match(cooling.props.children, /60 秒后可重新发送/);
  } finally {
    h.unmount();
  }
});

test("SignInForm 慢网超时恢复卡：restartKey 重置计时、重试单飞 busy 文案与恢复", async () => {
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const scheduled = new Map();
  let seq = 1;
  const trackedDurations = new Set([150, 300, 5000]);
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (trackedDurations.has(ms)) {
      const id = { fakeId: seq++ };
      scheduled.set(id, { fn, ms });
      return id;
    }
    return origSetTimeout(fn, ms, ...args);
  };
  globalThis.clearTimeout = (id) => {
    if (id && typeof id === "object" && scheduled.delete(id)) return;
    if (scheduled.delete(id)) return;
    origClearTimeout(id);
  };
  const fireByMs = (ms) => {
    const entry = [...scheduled.entries()].find(([, timer]) => timer.ms === ms);
    assert.ok(entry, `应存在 ${ms}ms 定时器`);
    scheduled.delete(entry[0]);
    entry[1].fn();
  };
  const retryResolvers = [];
  let brandingCalls = 0;
  let loginCalls = 0;
  const ctx = createBandAuthContextStub({
    branding: null,
    brandingLoaded: false,
    loginMethods: null,
    loginMethodsLoaded: false,
    refreshBranding: () => {
      brandingCalls += 1;
      return new Promise((resolve) => retryResolvers.push(resolve));
    },
    refreshLoginMethods: () => {
      loginCalls += 1;
      return new Promise((resolve) => retryResolvers.push(resolve));
    },
  });
  const h = mountHookHarness(
    () => SignInForm({ onSuccess: async () => {} }),
    new Map([[BandAuthContextObj, ctx]]),
  );
  try {
    await h.flush();
    assert.ok(scheduled.size >= 2, "加载态应注册延迟与超时定时器");
    fireByMs(5000);
    let card = findElement(
      h.getOutput(),
      (el) => typeof el.props?.onRetry === "function" && typeof el.props?.retrying === "boolean",
    );
    assert.ok(card, "5s 后应渲染超时恢复卡");
    let cardTree = card.type(card.props);
    assert.equal(cardTree.props.role, "status");
    assert.equal(cardTree.props["aria-busy"], undefined);
    let retryBtn = findElement(cardTree, (el) => el.type === "button" && el.props?.children === zhCN.common.loadingRetry);
    assert.ok(retryBtn);
    assert.equal(retryBtn.props.disabled, false);

    retryBtn.props.onClick();
    // 点击后同步处于 retrying 态（effect 尚未 flush）
    const retryingCard = findElement(
      h.getOutput(),
      (el) => typeof el.props?.onRetry === "function" && typeof el.props?.retrying === "boolean",
    );
    if (retryingCard) {
      const retryingTree = retryingCard.type(retryingCard.props);
      assert.equal(retryingTree.props.role, "status");
      assert.equal(retryingTree.props["aria-busy"], true);
      const busyBtn = findElement(
        retryingTree,
        (el) => el.type === "button" && el.props?.children === zhCN.common.loadingRetrying,
      );
      assert.ok(busyBtn, "重试期间按钮文案应切换为 loadingRetrying");
      assert.equal(busyBtn.props.disabled, true);
      assert.equal(busyBtn.props["aria-busy"], true);
    } else {
      assert.fail("重试期间应保留超时恢复卡");
    }
    // 单飞：重复触发不会发起第二组请求
    retryBtn.props.onClick();
    assert.equal(brandingCalls, 1);
    assert.equal(loginCalls, 1);
    await h.flush();
    // restartKey 生效：旧定时器被清理并重新注册延迟/超时定时器
    assert.ok(scheduled.size >= 2, "restartKey 应重新启动进度护栏定时器");
    const pendingCard = findElement(
      h.getOutput(),
      (el) => typeof el.props?.onRetry === "function" && typeof el.props?.retrying === "boolean",
    );
    assert.ok(pendingCard, "restartKey 重置后仍保留重试中的恢复卡");
    assert.equal(pendingCard.props.retrying, true);
    assert.equal(pendingCard.props.retryLabel, zhCN.common.loadingRetrying);
    for (const resolve of retryResolvers) resolve(null);
    await h.flush();
    const hiddenPhase = findElement(
      h.getOutput(),
      (el) => el.props?.["data-loading-phase"] === "hidden",
    );
    assert.ok(hiddenPhase, "重试结束仍未加载成功时回到 hidden 占位态");
    assert.equal(hiddenPhase.props["aria-busy"], "true");
    assert.equal(hiddenPhase.props.style.minHeight, "22rem");
  } finally {
    h.unmount();
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
  }
});

test("turnstile-guard 能力判定与聚焦验证区 helper", () => {
  assert.equal(turnstileGuard.isTurnstileRequired({ captcha: true, turnstileSiteKey: "key" }), true);
  assert.equal(turnstileGuard.isTurnstileRequired({ captcha: false, turnstileSiteKey: "key" }), false);
  assert.equal(turnstileGuard.isTurnstileRequired({ captcha: true, turnstileSiteKey: null }), false);
  assert.equal(turnstileGuard.isTurnstileRequired({ captcha: true, turnstileSiteKey: "" }), false);

  const prevDocument = globalThis.document;
  const calls = [];
  const region = {
    scrollIntoView(options) {
      calls.push(["scroll", options]);
    },
    focus(options) {
      calls.push(["focus", options]);
    },
  };
  globalThis.document = {
    querySelector(selector) {
      calls.push(["query", selector]);
      return selector === "[data-band-auth-turnstile]" ? region : null;
    },
  };
  try {
    turnstileGuard.focusTurnstileRegion();
    assert.deepEqual(calls, [
      ["query", "[data-band-auth-turnstile]"],
      ["scroll", { block: "center" }],
      ["focus", { preventScroll: true }],
    ]);
  } finally {
    if (prevDocument === undefined) delete globalThis.document;
    else globalThis.document = prevDocument;
  }
});

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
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
const uiUtils = await import("../../../packages/ui/src/utils.ts");

const {
  AppShellSkeleton,
  BandAuthProvider,
  SignIn,
  buildPopupOAuthCallbackUrl,
  completeOAuthPopupIfPresent,
  createBandAuthClient,
  hasAccountChanged,
  resolveBaThemeAttribute,
  resolveEffectiveDarkTheme,
} = sdk;

test("P0-3: @idp/ui 源码保持无前缀且构建产物实现 ba: 双联动、响应式骨架与零 :host 逃逸", () => {
  const skeletonSrc = readFileSync(join(repoRoot, "packages", "ui", "src", "auth-loading-presets.tsx"), "utf8");
  assert.ok(!skeletonSrc.includes("ba:grid"), "packages/ui 磁盘源码严禁改写成 ba:* 前缀");
  assert.ok(skeletonSrc.includes("grid grid-cols-1 gap-4 sm:grid-cols-3"), "AppShellSkeleton 必须为窄屏单列响应式");

  const safelistPath = join(pkgRoot, "src", "styles", "ui-safelist.css");
  assert.ok(existsSync(safelistPath), "构建期必须生成 ui-safelist.css");
  const safelistCss = readFileSync(safelistPath, "utf8");
  assert.ok(safelistCss.includes('@source inline("') && safelistCss.includes("ba:inline-flex"));
  assert.ok(safelistCss.includes("ba:sm:grid-cols-3") && safelistCss.includes("ba:grid-cols-1"));

  const distCss = readFileSync(join(pkgRoot, "dist", "styles.css"), "utf8");
  for (const selector of [
    ".band-auth .ba\\:inline-flex",
    ".band-auth .ba\\:hover\\:bg-accent:hover",
    ".band-auth .ba\\:focus-visible\\:ring-\\[3px\\]:focus-visible",
    ".band-auth .ba\\:grid-cols-1",
    ".band-auth .ba\\:sm\\:grid-cols-3",
    ".ba\\:dark\\:block:where(",
  ]) {
    assert.ok(distCss.includes(selector), `dist/styles.css 必须原生编译出 ${selector}`);
  }

  // 严禁任何未限定在 .band-auth 内的 :host 规则逃逸
  const rawHostMatches = distCss.match(/[^}{]*:host[^}{]*\{/g) ?? [];
  for (const sel of rawHostMatches) {
    for (const part of sel.slice(0, -1).split(",")) {
      const trimmed = part.trim();
      if (trimmed.includes(":host")) {
        assert.ok(trimmed.includes(".band-auth"), `禁止未隔离 :host 规则逃逸: ${trimmed}`);
      }
    }
  }

  // 模态滚动、热区与主题变量规则校验
  assert.ok(distCss.includes("max-height:calc(100dvh - 2rem)") || distCss.includes("max-height: calc(100dvh - 2rem)"));
  assert.ok(distCss.includes("overscroll-behavior:contain") || distCss.includes("overscroll-behavior: contain"));
  assert.ok(distCss.includes(".ba-pw-toggle") && distCss.includes("min-width:24px") && distCss.includes("min-height:24px"));
  assert.ok(distCss.includes('.band-auth[data-ba-theme=dark]') || distCss.includes('.band-auth[data-ba-theme="dark"]'));
  assert.ok(distCss.includes('.band-auth[data-ba-theme=light]') || distCss.includes('.band-auth[data-ba-theme="light"]'));
  assert.ok(distCss.includes(":not([data-ba-theme=light]") || distCss.includes(':not([data-ba-theme="light"]'));

  // 渲染 HTML 中的 @idp/ui 类名必须全部带 ba: 前缀且与 dist/styles.css 字节一致
  const client = createBandAuthClient({
    baseUrl: "https://auth.example.com",
    clientId: "cid_ui",
    fetch: async () => new Response("{}", { status: 200 }),
  });
  const html = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: {
          mode: "custom_domain", tenantId: "t1", tenantSlug: "demo", poolId: "p1", poolSlug: "main",
          signupEnabled: true, loginUiMode: "embedded",
          client: { clientId: "cid_ui", siteId: "s1", displayName: "Demo" },
          branding: { brandName: "Demo", darkMode: "dark" },
        },
        initialLoginMethods: {
          clientId: "cid_ui", siteName: "Demo", appName: "Demo",
          effectiveMethods: ["email_password"], anonymousEnabled: false, oneTapEnabled: false,
          lastLoginMethodEnabled: false, socialProviders: [],
          wechat: { configured: false, enabled: false, fallbackEnabled: false },
          turnstile: { enabled: false, siteKey: null },
        },
        initialSession: null,
      },
      React.createElement(AppShellSkeleton, { delayMs: 0 }),
      React.createElement(SignIn),
    ),
  );
  assert.ok(html.includes("ba:grid-cols-1") && html.includes("ba:sm:grid-cols-3"));
  assert.ok(html.includes("ba:inline-flex") && html.includes("ba:hover:bg-primary/90"));
  assert.ok(html.includes('data-ba-theme="dark"'), "darkMode=dark 应挂载私有属性 data-ba-theme=dark");
  const rootClassMatch = html.match(/<div[^>]*data-band-auth-provider=""[^>]*class="([^"]*)"/);
  assert.ok(rootClassMatch, "必须渲染 BandAuthProvider 根容器");
  assert.ok(!rootClassMatch[1].split(/\s+/).includes("dark"), "BandAuthProvider 严禁向包裹 children 的根容器挂通用 .dark 类");
});

test("P0-4: Popup OAuth callback 构造、拦截降级、COOP 隔离轮询与 URL 参数清理广播", () => {
  const origWindow = globalThis.window;
  const origBC = globalThis.BroadcastChannel;
  const posted = [];
  const replacedStates = [];
  let closeCalled = 0;

  globalThis.BroadcastChannel = class MockBC {
    constructor(name) { this.name = name; }
    postMessage(msg) { posted.push(msg); }
    close() {}
  };

  globalThis.window = {
    location: {
      origin: "https://app.example.com",
      href: "https://app.example.com/editor/draft?id=9",
    },
    history: {
      replaceState: (_s, _t, u) => replacedStates.push(u),
    },
    close: () => { closeCalled += 1; },
  };

  try {
    // 1. 配有 bffBasePath 时优先走同源 /start?return_to=... 顶层种 Cookie
    const bffCb = buildPopupOAuthCallbackUrl({ bffBasePath: "/api/auth/" });
    assert.equal(
      bffCb,
      "https://app.example.com/api/auth/start?return_to=%2Feditor%2Fdraft%3Fid%3D9%26ba_popup%3D1",
    );

    // 2. 未配 bffBasePath 时回退同源 ?ba_popup=1
    const directCb = buildPopupOAuthCallbackUrl({});
    assert.equal(directCb, "https://app.example.com/editor/draft?id=9&ba_popup=1");

    // 3. 检测到 ba_popup=1 时纯外链脚本广播 AUTH_LOGIN、移除参数并尝试关窗
    globalThis.window.location.href = "https://app.example.com/editor/draft?id=9&ba_popup=1";
    assert.equal(completeOAuthPopupIfPresent(), true);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].type, "AUTH_LOGIN");
    assert.equal(posted[0].reason, "oauth_popup");
    assert.deepEqual(replacedStates, ["/editor/draft?id=9"]);
    assert.equal(closeCalled, 1);

    globalThis.window.location.href = "https://app.example.com/editor/draft?id=9";
    assert.equal(completeOAuthPopupIfPresent(), false, "非弹窗回跳页面不应误广播");

    // 4. 源码确认同步 window.open("about:blank") 拦截抛错与 COOP try/catch 轮询
    const popupSrc = readFileSync(join(pkgRoot, "src", "auth", "oauth-popup.ts"), "utf8");
    assert.ok(popupSrc.includes('window.open("about:blank"'));
    assert.ok(popupSrc.includes("popup.location.replace(safeUrl)"));
    assert.ok(popupSrc.includes("Boolean(popup.closed)") && popupSrc.includes("catch {"));
  } finally {
    globalThis.window = origWindow;
    globalThis.BroadcastChannel = origBC;
  }
});

test("P0-6 + P1-7 + P1-8: acquireBodyScrollLock 引用计数、零污染主题真相源与切号校验", () => {
  // 1. 引用计数锁滚（无 document 环境安全返回空函数，有 document 时精准计数释放）
  const origDocument = globalThis.document;
  const fakeBody = { style: { overflow: "auto" } };
  globalThis.document = { body: fakeBody };
  try {
    const releaseA = uiUtils.acquireBodyScrollLock();
    assert.equal(fakeBody.style.overflow, "hidden");
    const releaseB = uiUtils.acquireBodyScrollLock();
    assert.equal(fakeBody.style.overflow, "hidden");
    releaseA();
    assert.equal(fakeBody.style.overflow, "hidden", "嵌套弹窗关闭外层之一时不得提前解锁 body 滚动");
    releaseA();
    assert.equal(fakeBody.style.overflow, "hidden", "重复释放同一锁柄必须幂等");
    releaseB();
    assert.equal(fakeBody.style.overflow, "auto", "全部锁释放后必须还原原 body.style.overflow");
  } finally {
    globalThis.document = origDocument;
  }

  // 2. 主题真相源：auto 仅随宿主/容器 class-driven，不单独因系统暗色判暗
  assert.equal(resolveBaThemeAttribute("dark"), "dark");
  assert.equal(resolveBaThemeAttribute("light"), "light");
  assert.equal(resolveBaThemeAttribute("auto"), undefined);
  assert.equal(resolveEffectiveDarkTheme({ darkMode: "dark" }), true);
  assert.equal(resolveEffectiveDarkTheme({ darkMode: "light", classTokens: ["dark"] }), false);
  assert.equal(resolveEffectiveDarkTheme({ darkMode: "auto", classTokens: [] }), false);
  assert.equal(resolveEffectiveDarkTheme({ darkMode: "auto", classTokens: ["dark"] }), true);

  // 3. 切号校验与 SignInModal / TurnstileSlot 源码加固检查
  assert.equal(hasAccountChanged("user_1", "user_2"), true);
  assert.equal(hasAccountChanged("user_1", "user_1"), false);
  assert.equal(hasAccountChanged(null, "user_2"), false);
  assert.equal(hasAccountChanged("user_1", null), false);

  const modalSrc = readFileSync(join(pkgRoot, "src", "auth", "sign-in-modal.tsx"), "utf8");
  assert.ok(modalSrc.includes("createPortal(scopedModal, portalContainer ?? document.body)"));
  assert.ok(modalSrc.includes("onPointerDown"));
  assert.ok(modalSrc.includes("}, [present]);"), "SignInModal 锁滚与焦点陷阱 useEffect 依赖弹窗存在态 [present]");
  assert.ok(modalSrc.includes("acquireBackgroundIsolation"), "SignInModal 必须对背景节点应用 inert/aria-hidden 隔离");

  const turnstileSrc = readFileSync(join(pkgRoot, "src", "auth", "turnstile-slot.tsx"), "utf8");
  assert.ok(
    turnstileSrc.includes("loadTurnstileScript") &&
      turnstileSrc.includes("resetTurnstileScriptLoader") &&
      turnstileSrc.includes("api?.remove"),
    "TurnstileSlot 卸载 cleanup 必须移除 widget，并由脚本加载器统一管理脚本生命周期",
  );
  assert.ok(
    turnstileSrc.includes('"timeout-callback"') && turnstileSrc.includes('"unsupported-callback"'),
    "TurnstileSlot 必须接入完整官方回调",
  );
  assert.ok(
    !turnstileSrc.includes('resetTurnstileScriptLoader();\n      } catch'),
    "挑战级错误不得主动移除 Turnstile 脚本",
  );
});

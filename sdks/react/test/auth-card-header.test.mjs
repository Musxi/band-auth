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

const { AuthView, BandAuthProvider, ProviderButtons, SignIn, SignInModal, SignUp, createBandAuthClient } = sdk;

const client = createBandAuthClient({
  baseUrl: "https://auth.example.com",
  clientId: "cid_brand_demo",
  fetch: async () => new Response("{}", { status: 200 }),
});

const baseMethods = {
  clientId: "cid_brand_demo",
  siteName: "Demo Site",
  appName: "Demo Site",
  effectiveMethods: ["email_password", "email_otp"],
  anonymousEnabled: false,
  oneTapEnabled: false,
  lastLoginMethodEnabled: false,
  socialProviders: [],
  wechat: { configured: false, enabled: false, fallbackEnabled: false },
  turnstile: { enabled: false, siteKey: null },
};

function makeBranding(overrides = {}, signupEnabled = true) {
  return {
    mode: "custom_domain",
    tenantId: "t_demo",
    tenantSlug: "demo",
    poolId: "p_demo",
    poolSlug: "main",
    signupEnabled,
    loginUiMode: "embedded",
    client: { clientId: "cid_brand_demo", siteId: "s_demo", displayName: "Demo Site" },
    branding: {
      brandName: "Atlas Studio",
      hidePlatformBrand: true,
      ...overrides,
    },
  };
}

function renderInProvider(
  element,
  {
    branding,
    appearance,
    classNames,
    signupEnabled = true,
    loginMethods = baseMethods,
    locale,
    capabilities,
  } = {},
) {
  return renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        locale,
        appearance,
        classNames,
        capabilities,
        initialBranding: makeBranding(branding, signupEnabled),
        initialLoginMethods: loginMethods,
        initialSession: null,
      },
      element,
    ),
  );
}

test("SignIn / SignInModal / SignUp 渲染 logoUrl、darkLogoUrl 与无 logoUrl 首字母徽章兜底", () => {
  const lightLogo = "https://cdn.example.com/brand-light.svg";
  const darkLogo = "https://cdn.example.com/brand-dark.svg";

  // 1. SignIn：亮色 logoUrl
  const signInLight = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "Atlas Studio", logoUrl: lightLogo, darkLogoUrl: darkLogo },
  });
  assert.ok(signInLight.includes("ba-card-head"));
  assert.ok(signInLight.includes('class="ba-card-brand"') && signInLight.includes('data-band-auth-card-brand=""'));
  assert.ok(signInLight.includes(`src="${lightLogo}"`) && signInLight.includes('class="ba-card-logo"'));
  assert.ok(!signInLight.includes(darkLogo), "亮色模式不应渲染 darkLogoUrl");
  assert.ok(!signInLight.includes("ba-card-monogram"), "有 logoUrl 时不应渲染首字母徽章");
  assert.ok(signInLight.includes("ba-card-title") && signInLight.includes("ba-card-desc"));

  // 2. SignIn：暗黑模式（darkMode=dark）优先使用 darkLogoUrl，缺省时退回 logoUrl
  const signInDark = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "Atlas Studio", logoUrl: lightLogo, darkLogoUrl: darkLogo, darkMode: "dark" },
  });
  assert.ok(signInDark.includes(`src="${darkLogo}"`), "暗黑模式应优先使用 darkLogoUrl");
  assert.ok(!signInDark.includes(lightLogo), "暗黑模式有 darkLogoUrl 时不应同时输出 logoUrl");

  const signInDarkByClass = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "Atlas Studio", logoUrl: lightLogo, darkLogoUrl: darkLogo },
    appearance: { className: "dark" },
  });
  assert.ok(signInDarkByClass.includes(`src="${darkLogo}"`), "appearance.className=dark 时应选用 darkLogoUrl");

  const signInDarkFallback = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "Atlas Studio", logoUrl: lightLogo, darkLogoUrl: null, darkMode: "dark" },
  });
  assert.ok(signInDarkFallback.includes(`src="${lightLogo}"`), "暗黑模式未配置 darkLogoUrl 时应退回 logoUrl");

  // 3. SignIn：无 logoUrl 零配置保底 -> 44px 首字母几何徽章（含中文与 Unicode 代理对安全提取）
  const signInMonogram = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "acme cloud", logoUrl: null, darkLogoUrl: null, hidePlatformBrand: true },
  });
  assert.ok(signInMonogram.includes('data-tenant-neutral=""'), "白标租户容器必须输出 data-tenant-neutral 防回退平台绿");
  assert.ok(signInMonogram.includes('class="ba-card-monogram"'));
  assert.ok(signInMonogram.includes('role="img"') && signInMonogram.includes('aria-label="acme cloud"'));
  assert.ok(signInMonogram.includes('data-brand-monogram="A"'));
  assert.ok(!signInMonogram.includes("ba-card-logo"));

  const platformSignIn = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "Band Auth", logoUrl: null, hidePlatformBrand: false },
  });
  assert.ok(!platformSignIn.includes("data-tenant-neutral"), "非白标平台入口不应启用 data-tenant-neutral");

  const signInCjkMonogram = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "星河云", logoUrl: null, hidePlatformBrand: true },
  });
  assert.ok(signInCjkMonogram.includes('data-brand-monogram="星"'));

  const signInUnicodeMonogram = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "🚀Rocket", logoUrl: null, hidePlatformBrand: true },
  });
  assert.ok(signInUnicodeMonogram.includes('data-brand-monogram="🚀"'), "应安全提取完整 Unicode 首字符");

  const signInUnsafeUrl = renderInProvider(React.createElement(SignIn), {
    branding: { brandName: "Safe Corp", logoUrl: "javascript:alert(1)", hidePlatformBrand: true },
  });
  assert.ok(!signInUnsafeUrl.includes("javascript:"), "危险协议 logoUrl 必须被拦截");
  assert.ok(signInUnsafeUrl.includes('data-brand-monogram="S"'), "非法 logoUrl 应降级为首字母徽章");

  const signInHidden = renderInProvider(React.createElement(SignIn, { hideHeader: true }), {
    branding: { brandName: "Atlas Studio", logoUrl: lightLogo },
  });
  assert.ok(!signInHidden.includes("ba-card-head") && !signInHidden.includes("ba-card-brand"));

  // 4. SignInModal：有 logoUrl / darkLogoUrl / 无 logoUrl 零配置保底
  const modalWithLogo = renderInProvider(
    React.createElement(SignInModal, { open: true, onOpenChange: () => {} }),
    { branding: { brandName: "Atlas Studio", logoUrl: lightLogo, darkLogoUrl: darkLogo } },
  );
  assert.ok(modalWithLogo.includes('role="dialog"') && modalWithLogo.includes("ba-card-head"));
  assert.ok(modalWithLogo.includes(`src="${lightLogo}"`) && modalWithLogo.includes('class="ba-card-logo"'));

  const modalDark = renderInProvider(
    React.createElement(SignInModal, { open: true, onOpenChange: () => {} }),
    {
      branding: { brandName: "Atlas Studio", logoUrl: lightLogo, darkLogoUrl: darkLogo },
      appearance: { className: "dark" },
    },
  );
  assert.ok(modalDark.includes(`src="${darkLogo}"`));

  const modalZeroConfig = renderInProvider(
    React.createElement(SignInModal, { open: true, onOpenChange: () => {} }),
    { branding: { brandName: "Acme Cloud", logoUrl: null, darkLogoUrl: null, hidePlatformBrand: true } },
  );
  assert.ok(modalZeroConfig.includes('class="ba-card-monogram"') && modalZeroConfig.includes('data-brand-monogram="A"'));

  // 5. SignUp：正常注册态与关闭注册态
  const signUpLogo = renderInProvider(React.createElement(SignUp, { signInUrl: "/signin" }), {
    branding: { brandName: "Atlas Studio", logoUrl: lightLogo, darkLogoUrl: darkLogo },
  });
  assert.ok(signUpLogo.includes("ba-card-head") && signUpLogo.includes(`src="${lightLogo}"`));

  const signUpDark = renderInProvider(React.createElement(SignUp, { signInUrl: "/signin" }), {
    branding: { brandName: "Atlas Studio", logoUrl: lightLogo, darkLogoUrl: darkLogo, darkMode: "dark" },
  });
  assert.ok(signUpDark.includes(`src="${darkLogo}"`));

  const signUpMonogram = renderInProvider(React.createElement(SignUp, { signInUrl: "/signin" }), {
    branding: { brandName: "Acme Cloud", logoUrl: null, hidePlatformBrand: true },
  });
  assert.ok(signUpMonogram.includes('class="ba-card-monogram"') && signUpMonogram.includes('data-brand-monogram="A"'));

  const signUpDisabled = renderInProvider(React.createElement(SignUp, { signInUrl: "/signin" }), {
    branding: { brandName: "Acme Cloud", logoUrl: null, hidePlatformBrand: true },
    signupEnabled: false,
  });
  assert.ok(signUpDisabled.includes("ba-card-head") && signUpDisabled.includes('data-brand-monogram="A"'));
  assert.ok(signUpDisabled.includes("暂未开放自主注册"));
});

test("找回密码 / 重置密码 / 2FA 视图统一渲染居中 AuthCardHeader 与构建 CSS 规则校验", () => {
  const logoUrl = "/brand-square.svg";
  for (const view of ["forgot-password", "reset-password", "two-factor"]) {
    const html = renderInProvider(React.createElement(AuthView, { view }), {
      branding: { brandName: "Atlas Studio", logoUrl },
    });
    assert.ok(html.includes("ba-card-head"), `${view} 应渲染居中头部 ba-card-head`);
    assert.ok(html.includes('class="ba-card-brand"'), `${view} 应渲染品牌容器 ba-card-brand`);
    assert.ok(html.includes(`src="${logoUrl}"`), `${view} 应渲染品牌 Logo`);
    assert.ok(html.includes("ba-card-title") && html.includes("ba-card-desc"), `${view} 应包含标准标题与副标题类名`);
  }

  const distCss = readFileSync(join(pkgRoot, "dist", "styles.css"), "utf8");
  assert.ok(distCss.includes(".ba-card-head"), "dist/styles.css 必须包含 .ba-card-head");
  assert.ok(distCss.includes("align-items:center") || distCss.includes("align-items: center"));
  assert.ok(distCss.includes(".ba-card-brand"), "dist/styles.css 必须包含 .ba-card-brand");
  assert.ok(distCss.includes(".ba-card-logo"), "dist/styles.css 必须包含 .ba-card-logo");
  assert.ok(distCss.includes(".ba-card-monogram"), "dist/styles.css 必须包含 .ba-card-monogram");
  assert.ok(distCss.includes("2.75rem") && distCss.includes("11rem"), "应包含 44px(2.75rem) 与 max-width 11rem 规则");
  assert.ok(distCss.includes("#1e293b") || distCss.includes("#1E293B"), "首字母徽章应使用 #1E293B 炭蓝保底");
  assert.ok(distCss.includes(".band-auth[data-tenant-neutral]"), "dist/styles.css 必须包含白标中性保底主色规则");
  assert.ok(
    distCss.includes(".dark .band-auth[data-tenant-neutral]") &&
      (distCss.includes("#e2e8f0") || distCss.includes("#E2E8F0")),
    "dist/styles.css 必须包含暗黑模式下白标中性保底主色 #E2E8F0 规则",
  );
});

test("暗色激活分段 Tab 层次提亮 CSS 与 ProviderButtons 品牌 SVG 图标及智能双列排版", () => {
  const distCss = readFileSync(join(pkgRoot, "dist", "styles.css"), "utf8");

  // 1. 断言暗色激活 Tab 滑块层次提亮（color-mix + --input 26% 混合 --card + 42% 边框提亮，且不使用 --primary 实心色）
  assert.match(
    distCss,
    /\.ba-tab-btn\{[^}]*border:\s*1px solid(?:\s+transparent|\s+#0000)/i,
    ".ba-tab-btn 应声明 1px 透明基线边框",
  );
  assert.match(
    distCss,
    /\.dark\s+\.band-auth\s+\.ba-tab-btn\[aria-selected=["']?true["']?\][^{]*\{[^}]*color-mix\(in srgb,\s*var\(--input,\s*#64748b\)\s*26%,\s*var\(--card,\s*#0e1525\)\)/i,
    "暗色模式激活 Tab 必须使用 color-mix(in srgb, var(--input) 26%, var(--card)) 提亮背景层次",
  );
  assert.match(
    distCss,
    /\.dark\s+\.band-auth\s+\.ba-tab-btn\[aria-selected=["']?true["']?\][^{]*\{[^}]*border-color:\s*color-mix\(in srgb,\s*var\(--input,\s*#64748b\)\s*42%,\s*(?:transparent|#0000)\)/i,
    "暗色模式激活 Tab 必须包含 42% --input 提亮边框",
  );
  assert.ok(distCss.includes(".ba-providers-grid"), "dist/styles.css 必须包含 .ba-providers-grid 双列网格样式");
  assert.match(distCss, /340px/, "dist/styles.css 必须包含 <=340px 超窄屏单列回退媒体查询");
  assert.ok(distCss.includes(".ba-secondary-divider"), "dist/styles.css 必须包含 .ba-secondary-divider 居中分割线样式");

  // 2. 单个社交 Provider：保持单列 data-cols="1" 且渲染对应 SVG 图标
  const singleGoogleMethods = {
    ...baseMethods,
    effectiveMethods: ["email_password", "email_otp", "social_google"],
    socialProviders: [
      { id: "google", label: "Google", methodKey: "social_google", configured: true, enabled: true },
    ],
  };
  const singleHtml = renderInProvider(React.createElement(SignIn), {
    loginMethods: singleGoogleMethods,
  });
  assert.ok(singleHtml.includes('data-band-auth-providers=""'), "必须保留 data-band-auth-providers 属性");
  assert.ok(singleHtml.includes('data-cols="1"'), "单个社交按钮必须保持单列 data-cols=1");
  assert.ok(singleHtml.includes('data-provider-icon="google"') && singleHtml.includes("<svg"), "应渲染 Google 内联 SVG 图标");
  assert.ok(singleHtml.includes("使用 Google 登录"));

  // 3. 2 个社交 Provider（Google + GitHub，无 lastUsedBadge）：启用双列 data-cols="2"（含中英文与暗色 SignInModal）
  const dualSocialMethods = {
    ...baseMethods,
    effectiveMethods: ["email_password", "email_otp", "social_google", "social_github"],
    socialProviders: [
      { id: "google", label: "Google", methodKey: "social_google", configured: true, enabled: true },
      { id: "github", label: "GitHub", methodKey: "social_github", configured: true, enabled: true },
    ],
  };
  const dualDarkModalHtml = renderInProvider(
    React.createElement(SignInModal, { open: true, onOpenChange: () => {} }),
    {
      branding: { brandName: "Atlas Studio", darkMode: "dark" },
      appearance: { className: "dark" },
      loginMethods: dualSocialMethods,
    },
  );
  assert.ok(dualDarkModalHtml.includes('data-band-auth-providers=""'));
  assert.ok(dualDarkModalHtml.includes('data-cols="2"'), "2 个社交按钮无角标挤压时应采用 data-cols=2 双列并排");
  assert.ok(dualDarkModalHtml.includes('data-provider-icon="google"'), "应渲染 Google 品牌 SVG 图标");
  assert.ok(dualDarkModalHtml.includes('data-provider-icon="github"'), "应渲染 GitHub 品牌 SVG 图标");
  assert.ok(dualDarkModalHtml.includes('width="16"') && dualDarkModalHtml.includes('height="16"') && dualDarkModalHtml.includes('aria-hidden="true"'));
  assert.ok(dualDarkModalHtml.includes("使用 Google 登录") && dualDarkModalHtml.includes("使用 GitHub 登录"));
  assert.ok(dualDarkModalHtml.includes('data-band-auth-divider=""'), "次要登录区应渲染居中细横线分割标题");

  const dualEnHtml = renderInProvider(React.createElement(SignIn), {
    locale: "en-US",
    loginMethods: dualSocialMethods,
  });
  assert.ok(dualEnHtml.includes('data-cols="2"'));
  assert.ok(dualEnHtml.includes("Continue with Google") && dualEnHtml.includes("Continue with GitHub"));

  // 4. 存在 lastUsedBadge 时自动回退单列 data-cols="1"，防止角标挤压按钮文字
  const dualWithBadgeHtml = renderInProvider(
    React.createElement(ProviderButtons, { lastUsedProvider: "github" }),
    {
      loginMethods: { ...dualSocialMethods, lastLoginMethodEnabled: true },
    },
  );
  assert.ok(dualWithBadgeHtml.includes('data-cols="1"'), "存在上次使用角标时应自动回退单列防挤压");
  assert.ok(dualWithBadgeHtml.includes("上次使用"));

  // 5. 多品牌图标全覆盖（含微信、X/Twitter 与未知 provider 通用图标兜底）
  const allIconsHtml = renderInProvider(React.createElement(ProviderButtons), {
    capabilities: { wechatQr: true },
    loginMethods: {
      ...baseMethods,
      effectiveMethods: ["wechat_qr", "social_microsoft", "social_discord", "social_twitter",
        "social_facebook", "social_twitch", "social_paypal", "social_vercel", "social_google"],
      wechat: { configured: true, enabled: true, fallbackEnabled: false },
      socialProviders: [
        { id: "microsoft", label: "Microsoft", methodKey: "social_microsoft", configured: true, enabled: true },
        { id: "discord", label: "Discord", methodKey: "social_discord", configured: true, enabled: true },
        { id: "twitter", label: "X", methodKey: "social_twitter", configured: true, enabled: true },
        { id: "facebook", label: "Facebook", methodKey: "social_facebook", configured: true, enabled: true },
        { id: "twitch", label: "Twitch", methodKey: "social_twitch", configured: true, enabled: true },
        { id: "paypal", label: "PayPal", methodKey: "social_paypal", configured: true, enabled: true },
        { id: "vercel", label: "Vercel", methodKey: "social_vercel", configured: true, enabled: true },
        { id: "google", label: "Google", methodKey: "social_google", configured: true, enabled: true },
      ],
    },
  });
  assert.ok(allIconsHtml.includes('data-cols="2"'), "9 个按钮（无角标）应启用双列网格且末尾奇数项满宽");
  for (const iconKey of ["wechat", "microsoft", "discord", "twitter", "facebook", "twitch", "paypal", "vercel", "google"]) {
    assert.ok(
      allIconsHtml.includes(`data-provider-icon="${iconKey}"`),
      `应渲染 ${iconKey} 对应的轻量内联 SVG 图标`,
    );
  }
});

test("SignInModal 打开时优先聚焦主输入框而非关闭按钮，且屏蔽非键盘关闭按钮焦点环", () => {
  const modalSrc = readFileSync(join(pkgRoot, "src", "auth", "sign-in-modal.tsx"), "utf8");
  assert.ok(
    modalSrc.includes('PRIMARY_INPUT = \'input:not([type="hidden"]):enabled\''),
    "SignInModal 必须定义主输入框选择器 PRIMARY_INPUT",
  );
  assert.ok(
    modalSrc.includes("box?.querySelector<HTMLElement>(PRIMARY_INPUT) ?? box?.querySelector<HTMLElement>(FOCUSABLE)"),
    "SignInModal 初始聚焦必须优先选择主输入框而非关闭按钮",
  );
  assert.ok(
    modalSrc.includes("}, [present, policyLoading]);") && modalSrc.includes("ba-modal-close"),
    "SignInModal 在策略加载完成后若焦点停留在关闭按钮或弹窗容器，应自动移至主输入框",
  );

  const distCss = readFileSync(join(pkgRoot, "dist", "styles.css"), "utf8");
  const closeFocusMatch = distCss.match(/\.ba-modal-close:focus:not\(:focus-visible\)\s*\{([^}]+)\}/);
  assert.ok(
    closeFocusMatch,
    "dist/styles.css 必须屏蔽 .ba-modal-close 的非键盘焦点轮廓并保留 :focus-visible",
  );
  assert.match(closeFocusMatch[1], /\boutline:\s*(?:none|0)\b/);
  assert.match(closeFocusMatch[1], /\bbox-shadow:\s*none\b/);
});

test("Provider icon fallback and legacy X alias are presentation only", () => {
  const ts = pkgRequire("typescript");
  const source = readFileSync(join(pkgRoot, "src/auth/provider-icons.tsx"), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const icons = {};
  new Function("exports", "require", output.outputText)(icons, pkgRequire);
  for (const [id, key] of [["custom_oidc", "generic"], ["x", "twitter"]]) {
    assert.equal(icons.renderProviderIcon(id).props["data-provider-icon"], key);
  }
});

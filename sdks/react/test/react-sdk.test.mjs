import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = dirname(testDir);
const repoRoot = dirname(dirname(pkgRoot));
const distEntry = join(pkgRoot, "dist", "index.js");
const distAdminEntry = join(pkgRoot, "dist", "admin", "index.js");
const distCssEntry = join(pkgRoot, "dist", "styles.css");

if (!existsSync(distEntry) || !existsSync(distAdminEntry) || !existsSync(distCssEntry)) {
  const pnpmBin = join(repoRoot, "node_modules", ".bin", "pnpm");
  if (existsSync(pnpmBin)) {
    execFileSync(pnpmBin, ["run", "build"], { cwd: pkgRoot, stdio: "inherit" });
  }
}

// 兼容 workspace 未单独 link 时的依赖解析（优先 package 本地，回退到 apps/portal）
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
const adminSdk = await import("../dist/admin/index.js");

const {
  AccountSwitcher,
  AccountView,
  AuthView,
  BandAuthProvider,
  DeviceApproval,
  IdpAuthProvider,
  OrganizationSwitcher,
  OrganizationView,
  OtpCodeInput,
  RedirectToSignIn,
  SignIn,
  SignUp,
  SignedIn,
  SignedOut,
  UserButton,
  UserProfile,
  createIdpClient,
  detectIdentifierKind,
  mergeClassNames,
  pickContrastForeground,
  resolveLocalization,
  resolveMethodsForIdentifier,
  resolveSlotClassName,
  resolveThemeCssVariables,
  useBandAuth,
  useBranding,
  useCapabilities,
  useIdpAuth,
  useLocalization,
  useSession,
  zhCN,
  enUS,
} = sdk;

const mockFetch = async () =>
  new Response(JSON.stringify({}), { status: 200, headers: { "content-type": "application/json" } });

const sampleBranding = {
  mode: "custom_domain",
  tenantId: "t_acme",
  tenantSlug: "acme",
  poolId: "p_main",
  poolSlug: "main",
  signupEnabled: true,
  loginUiMode: "embedded",
  customLoginUrl: "https://app.acme.test/login",
  customAccountUrl: "https://app.acme.test/account",
  client: { clientId: "cid_acme", siteId: "site_1", displayName: "Acme App" },
  branding: {
    brandName: "Acme Cloud",
    primaryColor: "#2563eb",
    borderRadius: "12px",
    hidePlatformBrand: true,
    copy: { loginTitle: "欢迎回到 Acme", signUpTitle: "加入 Acme" },
  },
};

const sampleMethods = {
  clientId: "cid_acme",
  siteName: "Acme App",
  appName: "Acme Cloud",
  effectiveMethods: ["email_password", "email_otp", "passkey", "social_github"],
  anonymousEnabled: true,
  oneTapEnabled: false,
  lastLoginMethodEnabled: true,
  ssoDomains: [{ providerId: "sso_corp", domain: "acme.test", displayName: "Acme Corp SSO" }],
  socialProviders: [
    { id: "github", label: "GitHub", methodKey: "social_github", configured: true, enabled: true },
  ],
  wechat: { configured: false, enabled: false, fallbackEnabled: false },
  turnstile: { enabled: false, siteKey: null },
};

const sampleSession = {
  session: { id: "sess_1", userId: "usr_1", expiresAt: "2027-01-01T00:00:00Z" },
  user: {
    id: "usr_1",
    name: "Alice",
    email: "alice@acme.test",
    twoFactorEnabled: false,
  },
};

test("导出完整且 resolveThemeCssVariables 正确应用品牌与 appearance 覆盖", () => {
  for (const name of [
    "BandAuthProvider",
    "IdpAuthProvider",
    "useBandAuth",
    "useIdpAuth",
    "useSession",
    "useBranding",
    "useCapabilities",
    "useLocalization",
    "AuthView",
    "AccountView",
    "AccountSwitcher",
    "SignedIn",
    "SignedOut",
    "RedirectToSignIn",
    "SignIn",
    "SignUp",
    "UserButton",
    "UserProfile",
    "OrganizationSwitcher",
    "OrganizationView",
    "DeviceApproval",
    "createBandAuthClient",
    "createIdpClient",
    "createAuthClient",
    "BandAuthError",
    "BandAuthErrorCode",
    "IdpError",
    "resolveLocalization",
    "resolveSlotClassName",
    "mergeClassNames",
    "pickContrastForeground",
  ]) {
    assert.ok(sdk[name], `缺少导出 ${name}`);
  }
  assert.ok(adminSdk.BandAuthAdminConsole, "admin 子路径应导出 BandAuthAdminConsole");

  assert.deepEqual(
    resolveThemeCssVariables(null),
    {},
    "未配置 branding 与 appearance 时应返回空对象，禁止注入默认浅色变量",
  );
  assert.deepEqual(
    resolveThemeCssVariables({ ...sampleBranding, branding: { brandName: "Plain" } }),
    {},
    "仅配置品牌名而未配置配色/圆角时应返回空对象",
  );

  assert.equal(pickContrastForeground("#FACC15"), "#0B1120");
  assert.equal(pickContrastForeground("#14B8A6"), "#0B1120");
  assert.equal(pickContrastForeground("#FFFFFF"), "#0B1120");
  assert.equal(pickContrastForeground("#0F766E"), "#FFFFFF");
  assert.equal(pickContrastForeground("#1D4ED8"), "#FFFFFF");
  assert.equal(pickContrastForeground("#0f172a"), "#FFFFFF");

  const fromBranding = resolveThemeCssVariables(sampleBranding);
  assert.equal(fromBranding["--idp-primary"], "#2563eb");
  assert.equal(fromBranding["--idp-primary-foreground"], "#FFFFFF");
  assert.equal(fromBranding["--idp-radius"], "12px");
  assert.equal(fromBranding["--idp-bg"], undefined, "未显式配置 background 时不应输出 --idp-bg");
  assert.equal(fromBranding["--idp-border"], undefined, "未显式配置 borderColor 时不应输出 --idp-border");
  assert.equal(fromBranding["--idp-muted"], undefined, "未显式配置 mutedColor 时不应输出 --idp-muted");

  const lightPrimary = resolveThemeCssVariables(null, {
    variables: { primaryColor: "#FACC15" },
  });
  assert.equal(lightPrimary["--idp-primary"], "#FACC15");
  assert.equal(lightPrimary["--idp-primary-foreground"], "#0B1120");

  const darkPrimary = resolveThemeCssVariables(null, {
    variables: { primaryColor: "#0F766E" },
  });
  assert.equal(darkPrimary["--idp-primary"], "#0F766E");
  assert.equal(darkPrimary["--idp-primary-foreground"], "#FFFFFF");

  const explicitForeground = resolveThemeCssVariables(null, {
    variables: { primaryColor: "#FACC15", primaryForeground: "#1E293B" },
  });
  assert.equal(explicitForeground["--idp-primary-foreground"], "#1E293B");

  const overridden = resolveThemeCssVariables(sampleBranding, {
    variables: { primaryColor: "#0f172a", borderRadius: "4px" },
  });
  assert.equal(overridden["--idp-primary"], "#0f172a");
  assert.equal(overridden["--idp-primary-foreground"], "#FFFFFF");
  assert.equal(overridden["--idp-radius"], "4px");
});

test("useIdpAuth / useBandAuth 在 Provider 外部调用时抛出明确错误", () => {
  function OrphanConsumer() {
    useIdpAuth();
    return null;
  }
  assert.throws(
    () => renderToStaticMarkup(React.createElement(OrphanConsumer)),
    /IdpAuthProvider/,
  );

  function OrphanBandConsumer() {
    useBandAuth();
    return null;
  }
  assert.throws(
    () => renderToStaticMarkup(React.createElement(OrphanBandConsumer)),
    /BandAuthProvider/,
  );
});

test("BandAuthProvider + Hooks + AuthView + AccountView + OrganizationView + DeviceApproval SSR 渲染正常", () => {
  const client = createIdpClient({
    baseUrl: "https://auth.acme.test",
    clientId: "cid_acme",
    fetch: mockFetch,
  });

  function HookProbe() {
    const auth = useBandAuth();
    const sess = useSession();
    const brand = useBranding();
    const caps = useCapabilities();
    const loc = useLocalization();
    return React.createElement(
      "div",
      { "data-probe": "ok" },
      `${auth.clientId}|${sess.isAuthenticated}|${sess.user?.name}|${brand.brandName}|${brand.signupEnabled}|${caps.passkey}|${caps.sso}|${loc.locale}`,
    );
  }

  const html = renderToStaticMarkup(
    React.createElement(
      IdpAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: sampleBranding,
        initialLoginMethods: sampleMethods,
        initialSession: sampleSession,
        appearance: { variables: { primaryColor: "#7c3aed", borderRadius: "10px" } },
      },
      React.createElement(HookProbe),
      React.createElement(SignedIn, null, React.createElement("span", null, "SIGNED_IN_MARKER")),
      React.createElement(SignedOut, null, React.createElement("span", null, "SIGNED_OUT_MARKER")),
      React.createElement(SignIn, { oauthQuery: "client_id=cid_acme", signUpUrl: "/signup" }),
      React.createElement(SignUp, { signInUrl: "/signin" }),
      React.createElement(AuthView, { view: "forgot-password" }),
      React.createElement(UserButton, { accountUrl: "/account" }),
      React.createElement(AccountSwitcher, { addAccountUrl: "/login" }),
      React.createElement(UserProfile),
      React.createElement(AccountView, { view: "security" }),
      React.createElement(OrganizationSwitcher),
      React.createElement(OrganizationView),
      React.createElement(DeviceApproval),
      React.createElement(adminSdk.BandAuthAdminConsole),
    ),
  );

  assert.ok(html.includes('class="band-auth"'), "根容器应包裹 className=band-auth");
  assert.ok(html.includes("--idp-primary:#7c3aed"), "应注入 --idp-primary CSS 变量");
  assert.ok(html.includes("--idp-radius:10px"), "应注入 --idp-radius CSS 变量");
  assert.ok(!html.includes("--idp-bg:"), "未显式配置 background 时不应泄漏 --idp-bg 内联变量");

  const unstyledHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: null,
        initialLoginMethods: sampleMethods,
        initialSession: null,
      },
      React.createElement("span", null, "PLAIN_ROOT"),
    ),
  );
  assert.ok(unstyledHtml.includes('class="band-auth"'));
  assert.ok(!unstyledHtml.includes("--idp-"), "无白标覆盖时 .band-auth 容器不得注入任何 --idp-* 内联变量");
  assert.ok(html.includes("cid_acme|true|Alice|Acme Cloud|true|true|true|zh-CN"), "hooks 返回值应完整匹配");
  assert.ok(html.includes("SIGNED_IN_MARKER"), "SignedIn 应渲染");
  assert.ok(!html.includes("SIGNED_OUT_MARKER"), "已登录时 SignedOut 不应渲染");
  assert.ok(html.includes("欢迎回到 Acme"), "SignIn 应渲染自定义品牌登录标题");
  assert.ok(html.includes("使用 Passkey 通行密钥登录"), "SignIn 应渲染 Passkey 按钮");
  assert.ok(html.includes("使用 GitHub 登录"), "SignIn 应渲染社交登录按钮");
  assert.ok(html.includes("企业单点登录（SSO）"), "开启 sso 时应渲染 SSO 发现");
  assert.ok(html.includes("免注册匿名试用"), "开启 anonymous 时应渲染匿名试用按钮");
  assert.ok(html.includes("找回密码"), "AuthView forgot-password 应渲染找回密码标题");
  assert.ok(html.includes("加入 Acme"), "SignUp 应渲染注册表单");
  assert.ok(html.includes("Alice"), "UserButton 应渲染当前用户名");
  assert.ok(html.includes("账号与安全中心"), "UserProfile/AccountView 应渲染个人中心界面");
  assert.ok(html.includes("嵌入管理控制台"), "admin 占位组件应正常渲染");
});

test("能力开关控制 AccountView 标签与 SignUp 关闭态、SignedOut 与 RedirectToSignIn", () => {
  const client = createIdpClient({
    baseUrl: "https://auth.acme.test",
    fetch: mockFetch,
  });

  const closedBranding = { ...sampleBranding, signupEnabled: false };
  const html = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        capabilities: { apiKey: false, passkey: false, phoneNumber: false },
        initialBranding: closedBranding,
        initialLoginMethods: sampleMethods,
        initialSession: null,
      },
      React.createElement(SignedOut, null, React.createElement("span", null, "OUT_OK")),
      React.createElement(RedirectToSignIn, { signInUrl: "/login" }),
      React.createElement(SignUp, { signInUrl: "/signin" }),
      React.createElement(UserButton, { signInUrl: "/signin" }),
      React.createElement(UserProfile),
      React.createElement(AccountView, { view: "profile" }),
    ),
  );

  assert.ok(html.includes("OUT_OK"));
  assert.ok(html.includes("暂未开放自主注册"));
  assert.ok(html.includes('data-authenticated="false"'));
  assert.ok(html.includes("请先登录后再管理个人资料与账号安全"));
  assert.ok(!html.includes("API Keys"), "禁用 apiKey 能力时应隐藏 API Keys 导航");
});

test("i18n 词典支持 en-US 切换与 localization 深度覆盖，classNames 支持插槽合并", () => {
  const mergedLoc = resolveLocalization("en-US", {
    signIn: { signInButton: "Custom Sign In" },
  });
  assert.equal(mergedLoc.signIn.signInButton, "Custom Sign In");
  assert.equal(mergedLoc.signIn.passkeyButton, "Sign in with Passkey");

  const mergedSlots = mergeClassNames(
    { card: "p-4", button: "px-2" },
    { card: "p-6", input: "border-2" },
  );
  assert.equal(mergedSlots.card, "p-6");
  assert.equal(mergedSlots.input, "border-2");
  assert.equal(resolveSlotClassName("header", "mb-2", { header: "mb-4" }), "mb-4");

  const html = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        transport: { kind: "widget", baseUrl: "https://auth.acme.test", getToken: async () => "tok" },
        autoLoad: false,
        locale: "en-US",
        localization: { signIn: { continueButton: "Custom Continue", signInButton: "Custom Sign In" } },
        classNames: {
          card: "slot-card-global",
          header: "slot-header-global",
          title: "slot-title-global",
          description: "slot-desc-global",
          content: "slot-content-global",
          input: "slot-input-global",
          primaryButton: "slot-btn-global",
        },
        initialBranding: { ...sampleBranding, branding: { ...sampleBranding.branding, copy: {} } },
        initialLoginMethods: sampleMethods,
        initialSession: null,
      },
      React.createElement(SignIn, { signUpUrl: "/signup", classNames: { footer: "slot-footer-local" } }),
    ),
  );

  assert.ok(html.includes("Sign in to Acme Cloud"));
  assert.ok(html.includes("Custom Sign In"));
  assert.ok(html.includes("slot-card-global"));
  assert.ok(html.includes("slot-header-global"));
  assert.ok(html.includes("slot-title-global"));
  assert.ok(html.includes("slot-desc-global"));
  assert.ok(html.includes("slot-content-global"));
  assert.ok(html.includes("slot-input-global"));
  assert.ok(html.includes("slot-btn-global"));
  assert.ok(html.includes("slot-footer-local"));

  const singleHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        transport: { kind: "widget", baseUrl: "https://auth.acme.test", getToken: async () => "tok" },
        autoLoad: false,
        locale: "en-US",
        localization: { signIn: { signInButton: "Custom Sign In" } },
        initialBranding: { ...sampleBranding, branding: { ...sampleBranding.branding, copy: {} } },
        initialLoginMethods: { ...sampleMethods, socialProviders: [], effectiveMethods: ["email_password"] },
        initialSession: null,
      },
      React.createElement(SignIn, { signUpUrl: "/signup" }),
    ),
  );
  assert.ok(singleHtml.includes("Custom Sign In"));
});

test("detectIdentifierKind / resolveMethodsForIdentifier 与双模式 SignIn / OtpCodeInput / AccountView workspace 渲染正确", () => {
  assert.equal(detectIdentifierKind(""), "empty");
  assert.equal(detectIdentifierKind("   "), "empty");
  assert.equal(detectIdentifierKind("alice@example.com"), "email");
  assert.equal(detectIdentifierKind("+8613800138000"), "phone");
  assert.equal(detectIdentifierKind("138-0013-8000"), "phone");
  assert.equal(detectIdentifierKind("123456"), "username");
  assert.equal(detectIdentifierKind("123----"), "username");
  assert.equal(detectIdentifierKind("alice_dev"), "username");

  const enabled = ["email_password", "username_password", "email_otp", "phone_otp", "magic_link"];
  assert.deepEqual(resolveMethodsForIdentifier("email", enabled), ["email_password", "email_otp", "magic_link"]);
  assert.deepEqual(resolveMethodsForIdentifier("phone", enabled), ["phone_otp"]);
  assert.deepEqual(resolveMethodsForIdentifier("username", enabled), ["username_password"]);

  const client = createIdpClient({
    baseUrl: "https://auth.acme.test",
    clientId: "cid_acme",
    fetch: mockFetch,
  });

  // 多策略池一屏直达：默认直接展示账号 + 密码 + 登录按钮 + 方式切换 Tab（取消两步继续）
  const multiHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: sampleBranding,
        initialLoginMethods: sampleMethods,
        initialSession: null,
      },
      React.createElement(SignIn, { signUpUrl: "/signup" }),
    ),
  );
  assert.ok(multiHtml.includes('data-signin-step="single"'));
  assert.ok(multiHtml.includes("邮箱"));
  assert.ok(multiHtml.includes('type="password"'));
  assert.ok(multiHtml.includes('role="tablist"'));
  assert.ok(multiHtml.includes("密码登录"));
  assert.ok(multiHtml.includes("验证码登录"));
  assert.ok(!multiHtml.includes('data-signin-step="identifier"'));
  assert.ok(multiHtml.includes("使用 Passkey 通行密钥登录"));

  const multiWithUsernameHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: sampleBranding,
        initialLoginMethods: {
          ...sampleMethods,
          socialProviders: [],
          effectiveMethods: ["email_password", "username_password", "email_otp", "magic_link"],
        },
        initialSession: null,
      },
      React.createElement(SignIn, { signUpUrl: "/signup" }),
    ),
  );
  assert.ok(multiWithUsernameHtml.includes("邮箱或用户名"));
  assert.ok(multiWithUsernameHtml.includes('type="password"'));
  assert.ok(multiWithUsernameHtml.includes("通过邮件一次性登录链接登录"));
  assert.ok(multiWithUsernameHtml.includes('data-magic-link-secondary=""'));

  // 单策略池退化为一步式直达（且首屏直出 6 格验证码槽与获取验证码按钮 + 验证并登录）
  const singleOtpHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: sampleBranding,
        initialLoginMethods: { ...sampleMethods, socialProviders: [], effectiveMethods: ["email_otp", "passkey"] },
        initialSession: null,
      },
      React.createElement(SignIn),
    ),
  );
  assert.ok(singleOtpHtml.includes('data-signin-step="single"'));
  assert.ok(singleOtpHtml.includes("获取验证码"));
  assert.ok(singleOtpHtml.includes("验证并登录"));
  assert.ok(singleOtpHtml.includes('data-band-auth-otp-section=""'));
  assert.ok(!singleOtpHtml.includes('data-signin-step="identifier"'));
  assert.ok(multiHtml.includes('placeholder="请输入登录密码"'));

  // 双 OTP 组合（email_otp + phone_otp）使用标准 placeholder；慢网未就绪时（<150ms）保持隐形占位
  const dualOtpHtml = renderToStaticMarkup(
    React.createElement(BandAuthProvider, {
      client, autoLoad: false, initialBranding: sampleBranding, initialSession: null,
      initialLoginMethods: { ...sampleMethods, socialProviders: [], effectiveMethods: ["email_otp", "phone_otp"] },
    }, React.createElement(SignIn)),
  );
  assert.ok(dualOtpHtml.includes('placeholder="name@example.com 或手机号"'));

  const pendingHtml = renderToStaticMarkup(
    React.createElement(BandAuthProvider, { client, autoLoad: false, initialSession: null }, React.createElement(SignIn)),
  );
  assert.ok(pendingHtml.includes('data-loading-phase="hidden"') && !pendingHtml.includes('data-signin-step="single"'));

  // OtpCodeInput 底层必须是单个 one-time-code input + 真实 label 绑定
  const otpHtml = renderToStaticMarkup(
    React.createElement(OtpCodeInput, { id: "test-otp-input", label: "6 位验证码", value: "123", onChange: () => {} }),
  );
  assert.ok(otpHtml.includes("<label") && otpHtml.includes('for="test-otp-input"'));
  assert.ok(otpHtml.includes('id="test-otp-input"'));
  assert.ok(otpHtml.includes('autoComplete="one-time-code"') || otpHtml.includes('autocomplete="one-time-code"'));
  assert.ok(otpHtml.includes('inputMode="numeric"') || otpHtml.includes('inputmode="numeric"'));
  assert.ok(otpHtml.includes('maxLength="6"') || otpHtml.includes('maxlength="6"'));

  // AccountView layout="workspace" hideNav 宽屏双栏无内置标题与导航渲染
  const workspaceHtml = renderToStaticMarkup(
    React.createElement(BandAuthProvider, {
      client, autoLoad: false, initialBranding: sampleBranding, initialLoginMethods: sampleMethods, initialSession: sampleSession,
    }, React.createElement(AccountView, { view: "security", layout: "workspace", hideNav: true })),
  );
  assert.ok(workspaceHtml.includes('data-layout="workspace"'));
  assert.ok(workspaceHtml.includes("ba:xl:grid-cols-2"));
  assert.ok(!workspaceHtml.includes("<nav"));
  assert.ok(!workspaceHtml.includes("账号与安全中心"));
  assert.ok(workspaceHtml.includes("修改密码"));
  assert.ok(workspaceHtml.includes("双因素认证（TOTP 2FA）"));
});

test("AccountView hiddenCards 按卡片隐藏并联动导航；Provider capabilities 覆盖可隐藏内嵌 Passkey 入口", () => {
  const client = createIdpClient({
    baseUrl: "https://auth.acme.test",
    clientId: "cid_acme",
    fetch: mockFetch,
  });

  const noPasskeySecurityHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: sampleBranding,
        initialLoginMethods: sampleMethods,
        initialSession: sampleSession,
      },
      React.createElement(AccountView, {
        view: "security",
        layout: "workspace",
        hideNav: true,
        hiddenCards: ["passkeys"],
      }),
    ),
  );
  assert.ok(noPasskeySecurityHtml.includes("修改密码"));
  assert.ok(noPasskeySecurityHtml.includes("双因素认证（TOTP 2FA）"));
  assert.ok(!noPasskeySecurityHtml.includes("Passkey 通行密钥"), "hiddenCards=[passkeys] 时不应渲染 PasskeysCard");

  const hiddenNavHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: sampleBranding,
        initialLoginMethods: sampleMethods,
        initialSession: sampleSession,
        capabilities: { apiKey: true },
      },
      React.createElement(AccountView, {
        view: "profile",
        hiddenCards: ["apiKeys", "deleteAccount", "phone", "avatar"],
      }),
    ),
  );
  assert.ok(!hiddenNavHtml.includes("API Keys"), "隐藏 apiKeys 卡片时应同步隐藏对应导航");
  assert.ok(!hiddenNavHtml.includes("账号注销"), "隐藏 deleteAccount 卡片时应同步隐藏危险区导航");
  assert.ok(!hiddenNavHtml.includes("手机号"), "隐藏 phone 卡片时不应渲染 PhoneCard");
  assert.ok(hiddenNavHtml.includes("个人资料"));

  const compactAuthHtml = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: sampleBranding,
        initialLoginMethods: sampleMethods,
        initialSession: null,
        capabilities: { passkey: false },
      },
      React.createElement(AuthView, { view: "sign-in" }),
    ),
  );
  assert.ok(!compactAuthHtml.includes("使用 Passkey 通行密钥登录"), "capabilities.passkey=false 应同时隐藏登录页 Passkey 入口");
});

test("TC-AUTO-02: 中英文词典标准成熟文案与 RSC \"use client\" 构建产物校验", () => {
  const signInDictCases = [
    ["emailPlaceholder", "name@example.com", "name@example.com"],
    ["identifierPlaceholder", "name@example.com 或用户名", "name@example.com or username"],
    ["phonePlaceholder", "138 0013 8000", "+1 415 555 0132"],
    ["emailOrPhonePlaceholder", "name@example.com 或手机号", "name@example.com or phone"],
    ["passwordPlaceholder", "请输入登录密码", "Enter your password"],
    ["getCode", "获取验证码", "Get code"],
    ["resendInSeconds", "{seconds}s 后重新获取", "Resend in {seconds}s"],
    ["otpSentWithExpiry", "验证码已发送至 {target}（{minutes} 分钟内有效）", "Verification code sent to {target} (valid for {minutes} min)"],
    ["incompleteOtpError", "请输入完整的 6 位验证码", "Please enter the 6-digit verification code"],
    ["signingIn", "正在登录…", "Signing in…"],
    ["verifyAndSignInButton", "验证并登录", "Verify and sign in"],
    ["crossTabPhoneHint", "手机号请使用短信验证码登录 →", "Use SMS verification code for phone numbers →"],
    ["crossTabEmailHint", "该邮箱请使用邮箱验证码登录 →", "Use email verification code →"],
    ["crossTabPasswordHint", "用户名请切换至密码登录 →", "Switch to password sign-in for usernames →"],
    ["invalidEmailError", "请输入有效的邮箱地址", "Please enter a valid email address"],
    ["invalidPhoneError", "请输入有效的手机号码", "Please enter a valid phone number"],
    ["invalidEmailOrPhoneError", "请输入有效的邮箱地址或手机号码", "Please enter a valid email or phone number"],
    ["unsupportedIdentifierError", "当前应用未启用该账号类型的登录方式", "This account type is not enabled for this app"],
    ["termsConsentPrefix", "登录即表示同意", "By signing in, you agree to the "],
    ["termsOfService", "《服务协议》", "Terms of Service"],
    ["termsConsentAnd", "与", " and "],
    ["privacyPolicy", "《隐私政策》", "Privacy Policy"],
  ];
  for (const [key, zh, en] of signInDictCases) {
    assert.equal(zhCN.signIn[key], zh);
    assert.equal(enUS.signIn[key], en);
  }
  assert.equal(zhCN.auth.sessionExpiredSubtitle, "当前页面填写的草稿已安全保留，验证后即可继续操作");
  assert.equal(zhCN.auth.sessionRecoveredNotice, "身份已恢复，草稿完好保留，请再次点击提交保存");
  assert.equal(enUS.auth.sessionExpiredSubtitle, "Your unsaved changes are preserved on this page.");
  assert.equal(enUS.auth.sessionRecoveredNotice, "Session restored. Your draft is intact — please submit again.");
});

test("构建产物多入口文件与 dist/styles.css 存在且启用 .band-auth 作用域隔离及 RSC 指令", () => {
  assert.ok(existsSync(distEntry), "应产出 dist/index.js");
  assert.ok(existsSync(join(pkgRoot, "dist", "index.d.ts")), "应产出 dist/index.d.ts");
  assert.ok(existsSync(distAdminEntry), "应产出 dist/admin/index.js");
  assert.ok(existsSync(join(pkgRoot, "dist", "admin", "index.d.ts")), "应产出 dist/admin/index.d.ts");
  assert.ok(existsSync(distCssEntry), "应产出 dist/styles.css");

  const distIndexCode = readFileSync(distEntry, "utf8");
  const distAdminCode = readFileSync(distAdminEntry, "utf8");
  assert.ok(distIndexCode.startsWith('"use client";\n'), 'dist/index.js 首行必须包含 "use client";');
  assert.ok(distAdminCode.startsWith('"use client";\n'), 'dist/admin/index.js 首行必须包含 "use client";');

  const cssContent = readFileSync(distCssEntry, "utf8");
  assert.ok(cssContent.includes(".band-auth"), "dist/styles.css 必须包含 .band-auth 作用域");
  assert.ok(!/^\s*body\s*\{/m.test(cssContent), "dist/styles.css 不得存在未隔离的全局 body 规则");
  assert.ok(!/^\s*\*\s*[,{]/m.test(cssContent), "dist/styles.css 不得存在未隔离的全局通配符规则");
});

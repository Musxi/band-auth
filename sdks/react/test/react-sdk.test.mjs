import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const testDir = dirname(fileURLToPath(import.meta.url));
const pkgRoot = dirname(testDir);
const repoRoot = dirname(dirname(pkgRoot));
const distEntry = join(pkgRoot, "dist", "index.js");

if (!existsSync(distEntry)) {
  const tscBin = join(repoRoot, "node_modules", ".bin", "tsc");
  execFileSync(existsSync(tscBin) ? tscBin : "tsc", ["-p", join(pkgRoot, "tsconfig.build.json")], {
    cwd: pkgRoot,
    stdio: "inherit",
  });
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

const {
  IdpAuthProvider,
  SignIn,
  SignUp,
  UserButton,
  UserProfile,
  createIdpClient,
  resolveThemeCssVariables,
  useBranding,
  useIdpAuth,
  useSession,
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
  anonymousEnabled: false,
  oneTapEnabled: false,
  lastLoginMethodEnabled: true,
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
    "IdpAuthProvider",
    "useIdpAuth",
    "useSession",
    "useBranding",
    "SignIn",
    "SignUp",
    "UserButton",
    "UserProfile",
    "createIdpClient",
    "createAuthClient",
    "IdpError",
  ]) {
    assert.ok(sdk[name], `缺少导出 ${name}`);
  }

  const fromBranding = resolveThemeCssVariables(sampleBranding);
  assert.equal(fromBranding["--idp-primary"], "#2563eb");
  assert.equal(fromBranding["--idp-radius"], "12px");

  const overridden = resolveThemeCssVariables(sampleBranding, {
    variables: { primaryColor: "#0f172a", borderRadius: "4px" },
  });
  assert.equal(overridden["--idp-primary"], "#0f172a");
  assert.equal(overridden["--idp-radius"], "4px");
});

test("useIdpAuth 在 Provider 外部调用时抛出明确错误", () => {
  function OrphanConsumer() {
    useIdpAuth();
    return null;
  }
  assert.throws(
    () => renderToStaticMarkup(React.createElement(OrphanConsumer)),
    /IdpAuthProvider/,
  );
});

test("IdpAuthProvider + Hooks + SignIn + SignUp + UserButton + UserProfile SSR 渲染正常", () => {
  const client = createIdpClient({
    baseUrl: "https://auth.acme.test",
    clientId: "cid_acme",
    fetch: mockFetch,
  });

  function HookProbe() {
    const auth = useIdpAuth();
    const sess = useSession();
    const brand = useBranding();
    return React.createElement(
      "div",
      { "data-probe": "ok" },
      `${auth.clientId}|${sess.isAuthenticated}|${sess.user?.name}|${brand.brandName}|${brand.signupEnabled}`,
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
      React.createElement(SignIn, { oauthQuery: "client_id=cid_acme", signUpUrl: "/signup" }),
      React.createElement(SignUp, { signInUrl: "/signin" }),
      React.createElement(UserButton, { accountUrl: "/account" }),
      React.createElement(UserProfile),
    ),
  );

  assert.ok(html.includes("--idp-primary:#7c3aed"), "应注入 --idp-primary CSS 变量");
  assert.ok(html.includes("--idp-radius:10px"), "应注入 --idp-radius CSS 变量");
  assert.ok(html.includes("cid_acme|true|Alice|Acme Cloud|true"), "hooks 返回值应完整匹配");
  assert.ok(html.includes("欢迎回到 Acme"), "SignIn 应渲染自定义品牌登录标题");
  assert.ok(html.includes("使用 Passkey 通行密钥登录"), "SignIn 应渲染 Passkey 按钮");
  assert.ok(html.includes("使用 GitHub 登录"), "SignIn 应渲染社交登录按钮");
  assert.ok(html.includes("加入 Acme"), "SignUp 应渲染注册表单");
  assert.ok(html.includes("Alice"), "UserButton 应渲染当前用户名");
  assert.ok(html.includes("账号与安全中心"), "UserProfile 应渲染个人中心界面");
});

test("SignUp 在 branding.signupEnabled=false 时提示未开放自主注册，UserButton 未登录展示登录入口", () => {
  const client = createIdpClient({
    baseUrl: "https://auth.acme.test",
    fetch: mockFetch,
  });

  const closedBranding = { ...sampleBranding, signupEnabled: false };
  const html = renderToStaticMarkup(
    React.createElement(
      IdpAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: closedBranding,
        initialLoginMethods: sampleMethods,
        initialSession: null,
      },
      React.createElement(SignUp, { signInUrl: "/signin" }),
      React.createElement(UserButton, { signInUrl: "/signin" }),
      React.createElement(UserProfile),
    ),
  );

  assert.ok(html.includes("暂未开放自主注册"));
  assert.ok(html.includes('data-authenticated="false"'));
  assert.ok(html.includes("请先登录后再管理个人资料与账号安全"));
});

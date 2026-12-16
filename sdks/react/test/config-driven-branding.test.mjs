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
const { renderToStaticMarkup } = loadReactDep("react-dom/server");
const sdk = await import("../dist/index.js");

const {
  BandAuthProvider,
  SignIn,
  createBandAuthClient,
  resolveLocalization,
  resolveLocalizedError,
  resolveProviderLabel,
  useBranding,
} = sdk;

const client = createBandAuthClient({
  baseUrl: "https://auth.example.com",
  clientId: "cid_host_theme",
  fetch: async () => new Response("{}", { status: 200 }),
});

const baseMethods = {
  clientId: "cid_host_theme",
  siteName: "Server Site",
  appName: "Server App",
  effectiveMethods: ["email_password", "social_github"],
  anonymousEnabled: false,
  oneTapEnabled: false,
  lastLoginMethodEnabled: false,
  socialProviders: [
    { id: "github", label: "GitHub", methodKey: "social_github", configured: true, enabled: true },
  ],
  wechat: { configured: false, enabled: false, fallbackEnabled: false },
  turnstile: { enabled: false, siteKey: null },
};

const serverBranding = {
  mode: "custom_domain",
  tenantId: "t_host",
  tenantSlug: "host",
  poolId: "p_main",
  poolSlug: "main",
  signupEnabled: true,
  loginUiMode: "embedded",
  client: { clientId: "cid_host_theme", siteId: "s_1", displayName: "Server App" },
  branding: {
    brandName: "Server Brand",
    hidePlatformBrand: false,
    primaryColor: "#111111",
    copy: { loginTitle: "Server Login", loginSubtitle: "Server Subtitle", footerText: "Server Footer" },
  },
};

const hostOverride = {
  brandName: "Host Brand",
  logoUrl: "/brand/host.svg",
  hidePlatformBrand: true,
  darkMode: "dark",
  copy: { loginTitle: "Host Login", loginSubtitle: "Host Subtitle" },
  theme: {
    schemaVersion: 1,
    color: { primary: "#123456", background: "#F0F1F2", foreground: "#101010", border: "#C0C0C0" },
    colorDark: { primary: "#ABCDEF", background: "#010203", foreground: "#FEFEFE", warning: "#FACC15" },
    font: "rounded",
    density: "compact",
    shadow: "elevated",
    layout: { controlHeight: "42px", fontSize: "14px", spacing: "0.75rem", maxWidth: "30rem" },
  },
};

function HookProbe() {
  const brand = useBranding();
  return React.createElement(
    "div",
    { "data-probe": brand.brandName },
    `${brand.brandName}|${brand.logoUrl}|${brand.hidePlatformBrand}|${brand.copy?.loginTitle ?? ""}`,
  );
}

test("brandingOverride 覆盖服务端品牌、主题与文案，并支持无 initialBranding 场景", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: serverBranding,
        initialLoginMethods: baseMethods,
        initialSession: null,
        brandingOverride: hostOverride,
        locale: "zh-CN",
        localization: {
          providers: { github: "企业邮箱" },
          signIn: { socialButton: "使用 {provider} 继续" },
        },
      },
      React.createElement(HookProbe),
      React.createElement(SignIn),
    ),
  );

  assert.ok(html.includes('data-probe="Host Brand"'), "useBranding 应返回宿主覆写后的品牌名");
  assert.ok(html.includes("Host Brand|/brand/host.svg|true|Host Login"), "品牌名/logo/白标/文案应来自 brandingOverride");
  assert.ok(html.includes("Host Login") && html.includes("Host Subtitle"), "宿主文案应覆盖服务端 copy");
  assert.ok(!html.includes("Server Brand") && !html.includes("Server Login"), "服务端旧品牌文案不应泄漏");
  assert.ok(!html.includes("Server Footer"), "未在 override 中出现的 copy 字段应保留服务端默认而非输出为空");
  assert.ok(html.includes('data-tenant-neutral=""'), "brandingOverride.hidePlatformBrand 应驱动租户中性容器属性");
  assert.ok(!html.includes("Band Auth"), "隐藏平台品牌后组件内不应出现平台名称");

  assert.ok(html.includes("--idp-primary:#ABCDEF"), "暗色模式下应使用 theme.colorDark 的主色");
  assert.ok(html.includes("--idp-bg:#010203"), "暗色模式下应使用 theme.colorDark 背景");
  assert.ok(html.includes("--status-warning:#FACC15"), "应输出 theme.colorDark.warning 语义色");
  assert.ok(html.includes("--band-font-sans:ui-rounded"), "应注入 theme.font 枚举对应的字体栈");
  assert.ok(html.includes("--band-control-height:42px"), "应注入 layout.controlHeight");
  assert.ok(html.includes("--band-control-font-size:14px"), "应注入 layout.fontSize");
  assert.ok(html.includes("--band-spacing:0.75rem"), "应注入 layout.spacing");
  assert.ok(html.includes("--band-auth-max-width:30rem"), "应注入 layout.maxWidth");
  assert.ok(html.includes("--band-shadow-md:"), "应注入 theme.shadow");
  assert.ok(html.includes("使用 企业邮箱 继续"), "localization.providers 应遮蔽第三方服务商名称");

  const rejectedOverride = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: serverBranding,
        initialLoginMethods: baseMethods,
        initialSession: null,
        brandingOverride: {
          theme: { schemaVersion: 2, color: { primary: "#FF0000" }, fontFamily: "Inter" },
        },
      },
      React.createElement(HookProbe),
    ),
  );
  assert.ok(!rejectedOverride.includes("#FF0000"), "非法 ThemeSpec v1 覆写应被拒绝，不应写入任何样式变量");

  const noInitial = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: null,
        initialLoginMethods: baseMethods,
        initialSession: null,
        brandingOverride: { brandName: "Override First", theme: { schemaVersion: 1, color: { primary: "#224466" } } },
      },
      React.createElement(HookProbe),
    ),
  );
  assert.ok(noInitial.includes('data-probe="Override First"'), "服务端 branding 尚未加载时也应立即应用 brandingOverride");
  assert.ok(noInitial.includes("--idp-primary:#224466"), "无 initialBranding 时也应注入覆写主题变量");
});

test("appearance.variables 优先级高于 brandingOverride.theme，且刷新后仍由宿主覆写兜底", () => {
  const html = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: serverBranding,
        initialLoginMethods: baseMethods,
        initialSession: null,
        brandingOverride: hostOverride,
        appearance: { variables: { primaryColor: "#00AA55", borderRadius: "2px" } },
      },
      React.createElement(HookProbe),
    ),
  );
  assert.ok(html.includes("--idp-primary:#00AA55"), "appearance.variables.primaryColor 应最高优先");
  assert.ok(html.includes("--idp-radius:2px"), "appearance.variables.borderRadius 应最高优先");
  assert.ok(!html.includes("--idp-primary:#ABCDEF"), "被 appearance 覆盖的主色不应同时输出");

  // 使用非零初始值模拟服务端刷新后的新响应：overlay 仍以 override 为准
  const refreshed = renderToStaticMarkup(
    React.createElement(
      BandAuthProvider,
      {
        client,
        autoLoad: false,
        initialBranding: {
          ...serverBranding,
          branding: { ...serverBranding.branding, brandName: "Refreshed Server", theme: { color: { primary: "#999999" } } },
        },
        initialLoginMethods: baseMethods,
        initialSession: null,
        brandingOverride: hostOverride,
      },
      React.createElement(HookProbe),
    ),
  );
  assert.ok(refreshed.includes('data-probe="Host Brand"'), "服务端刷新后仍应保留宿主品牌覆写");
  assert.ok(refreshed.includes("--idp-primary:#ABCDEF"), "服务端刷新后仍应保留宿主主题覆写");
  assert.ok(!refreshed.includes("#999999"), "服务端刷新值不应覆盖宿主覆写");
});

test("localization.errors 与 localization.providers 支持错误码和第三方服务商映射", () => {
  const loc = resolveLocalization("zh-CN", {
    errors: {
      invalid_credentials: "账号或密码不正确",
      rate_limited: "操作过于频繁，请稍后再试",
    },
    providers: {
      google: "企业账号",
      github: "代码托管",
    },
  });

  assert.equal(
    resolveLocalizedError({ code: "invalid_credentials", message: "Invalid credentials" }, loc),
    "账号或密码不正确",
    "应按 error.code 命中 errors 覆盖",
  );
  assert.equal(
    resolveLocalizedError({ error: "rate_limited", message: "Too many requests" }, loc),
    "操作过于频繁，请稍后再试",
    "应按 error.error 命中 errors 覆盖",
  );
  assert.equal(
    resolveLocalizedError({ code: "unknown_code", message: "Server message" }, loc),
    "Server message",
    "未配置映射时保留服务端原始 message",
  );
  assert.equal(
    resolveLocalizedError("raw failure", loc, "本地兜底"),
    "本地兜底",
    "非 Error 且无 message 时应回退本地化兜底文案",
  );
  assert.equal(resolveLocalizedError(null, loc), loc.common.unknownError);

  assert.equal(resolveProviderLabel(loc, "google", "Google"), "企业账号");
  assert.equal(resolveProviderLabel(loc, "github", "GitHub"), "代码托管");
  assert.equal(resolveProviderLabel(loc, "microsoft", "Microsoft"), "Microsoft");
  assert.equal(resolveProviderLabel(loc, "unknown", null), "unknown");
});

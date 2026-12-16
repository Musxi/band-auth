import assert from "node:assert/strict";
import { test } from "node:test";

const auth = await import("../dist/auth/index.js");
const theme = await import("../dist/theme/index.js");

test("auth core: safe-url 拦截开放重定向与危险协议", () => {
  const { sanitizeNavigationUrl, resolveSafeReturnTo, resolvePublicAssetUrl, extractSafeOrigin, normalizeBffBasePath } = auth;
  assert.equal(normalizeBffBasePath("/api/auth/"), "/api/auth");
  assert.equal(normalizeBffBasePath("api/auth"), "/api/auth");
  assert.equal(normalizeBffBasePath(""), "");
  for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example/api", "/api\nauth", "/api\\auth"]) {
    assert.equal(normalizeBffBasePath(bad), "", `expected rejected bffBasePath: ${JSON.stringify(bad)}`);
  }
  assert.equal(sanitizeNavigationUrl("javascript:alert(1)"), null);
  assert.equal(sanitizeNavigationUrl("data:text/html,hi"), null);
  assert.equal(sanitizeNavigationUrl("//evil.example/path"), null);
  assert.equal(sanitizeNavigationUrl("/\\evil.example/path"), null);
  assert.equal(sanitizeNavigationUrl("https://evil.example/path"), null);
  assert.equal(sanitizeNavigationUrl("https://trusted.example/path", { allowedOrigins: ["https://trusted.example"] }), "https://trusted.example/path");
  assert.equal(sanitizeNavigationUrl("/dashboard?tab=1#sec"), "/dashboard?tab=1#sec");
  assert.equal(sanitizeNavigationUrl("/\tevil"), null);

  assert.equal(resolveSafeReturnTo("/settings"), "/settings");
  assert.equal(resolveSafeReturnTo("https://evil.example"), "/");
  assert.equal(resolveSafeReturnTo("//evil.example"), "/");
  assert.equal(resolveSafeReturnTo(undefined, "/home"), "/home");

  assert.equal(resolvePublicAssetUrl("/brand/logo.svg"), "/brand/logo.svg");
  assert.equal(resolvePublicAssetUrl("javascript:alert(1)"), null);
  assert.equal(extractSafeOrigin("https://auth.example.test/foo"), "https://auth.example.test");
  assert.equal(extractSafeOrigin("ftp://auth.example.test"), null);
});

test("auth core: collectTrustedSiteOrigins 与 resolveAccountLandingUrl 路由优先级", () => {
  const { collectTrustedSiteOrigins, resolveAccountLandingUrl } = auth;
  const origins = collectTrustedSiteOrigins({
    baseUrl: "https://auth.example.test",
    customLoginUrl: "https://app.example.test/login",
    customAccountUrl: "https://app.example.test/account",
    siteUrl: "https://app.example.test",
  });
  assert.deepEqual(origins.sort(), ["https://app.example.test", "https://auth.example.test"]);
  // 危险协议与非法输入被剔除
  assert.deepEqual(
    collectTrustedSiteOrigins({ baseUrl: "javascript:alert(1)", siteUrl: "//evil.example" }),
    [],
  );

  const allowedOrigins = ["https://auth.example.test", "https://app.example.test"];
  // 1. 显式 accountUrl 覆盖优先
  assert.equal(
    resolveAccountLandingUrl({
      accountUrl: "https://app.example.test/custom",
      accountUiMode: "custom",
      customAccountUrl: "https://app.example.test/account",
      hostedAccountUrl: "https://auth.example.test/account",
      allowedOrigins,
    }),
    "https://app.example.test/custom",
  );
  // 2. custom 模式落 customAccountUrl
  assert.equal(
    resolveAccountLandingUrl({
      accountUiMode: "custom",
      customAccountUrl: "https://app.example.test/account",
      hostedAccountUrl: "https://auth.example.test/account",
      allowedOrigins,
    }),
    "https://app.example.test/account",
  );
  // 3. hosted 模式落托管页
  assert.equal(
    resolveAccountLandingUrl({
      accountUiMode: "hosted",
      customAccountUrl: "https://app.example.test/account",
      hostedAccountUrl: "https://auth.example.test/account",
      allowedOrigins,
    }),
    "https://auth.example.test/account",
  );
  // 未受信任 origin 的 customAccountUrl 被拒绝，回退托管页
  assert.equal(
    resolveAccountLandingUrl({
      accountUiMode: "custom",
      customAccountUrl: "https://evil.example/account",
      hostedAccountUrl: "https://auth.example.test/account",
      allowedOrigins,
    }),
    "https://auth.example.test/account",
  );
});

test("auth core: normalizeAuthError 分类与可重试标记", () => {
  const { normalizeAuthError, toAuthFlowError } = auth;
  const rate = normalizeAuthError({ status: 429, code: "RATE_LIMITED", message: "too many" });
  assert.equal(rate.category, "rate_limited");
  assert.equal(rate.retryable, true);

  const mismatch = normalizeAuthError({ status: 400, code: "state_mismatch", message: "bad state" });
  assert.equal(mismatch.category, "oauth_state_expired");
  assert.equal(mismatch.retryable, true);

  const disabled = normalizeAuthError({ status: 403, code: "account_disabled", message: "disabled" });
  assert.equal(disabled.category, "account_disabled");
  assert.equal(disabled.retryable, false);

  const denied = normalizeAuthError({ code: "access_denied", message: "denied" });
  assert.equal(denied.category, "oauth_denied");

  const server = normalizeAuthError(new Error("boom"), { status: 502, message: "upstream down" });
  assert.equal(server.category, "server");
  assert.equal(server.retryable, true);

  const network = normalizeAuthError(new TypeError("Failed to fetch"));
  assert.equal(network.category, "network");
  assert.equal(network.retryable, true);

  const flow = toAuthFlowError(new Error("x"), { status: 401 });
  assert.equal(flow.name, "AuthFlowError");
  assert.equal(flow.category, "invalid_credentials");
  assert.equal(flow.code, "http_401");
});

test("auth core: createAuthSessionState 切换状态并支持登出", async () => {
  const { createAuthSessionState } = auth;
  const events = [];
  let mode = "auth";
  const fetchImpl = async (url, init = {}) => {
    events.push({ url: String(url), method: init.method });
    if (String(url).endsWith("/session")) {
      if (mode === "anon") return new Response(null, { status: 401 });
      if (mode === "forbidden") return new Response(JSON.stringify({ code: "forbidden", message: "forbidden" }), { status: 403 });
      if (mode === "expired") {
        return new Response(JSON.stringify({
          session: { id: "s1", userId: "u1", expiresAt: "2020-01-01T00:00:00.000Z" },
          user: { id: "u1", email: "a@example.test" },
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (mode === "error") return new Response("{}", { status: 500 });
      return new Response(JSON.stringify({
        session: { id: "s1", userId: "u1", expiresAt: "2099-01-01T00:00:00.000Z" },
        user: { id: "u1", email: "a@example.test" },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (String(url).endsWith("/logout")) return new Response(null, { status: 204 });
    return new Response("not found", { status: 404 });
  };
  const state = createAuthSessionState({
    client: { getSession: async () => null, signOut: async () => {} },
    bffBasePath: "/api/auth/",
    fetch: fetchImpl,
    subscribeLifecycle: false,
  });
  assert.equal(state.getSnapshot().status, "loading");
  const ok = await state.refresh();
  assert.equal(ok.status, "authenticated");
  assert.equal(ok.user.email, "a@example.test");
  assert.equal(events.at(-1).url, "/api/auth/session");

  mode = "expired";
  const expired = await state.refresh();
  assert.equal(expired.status, "expired");

  mode = "anon";
  const anon = await state.refresh();
  assert.equal(anon.status, "anonymous");
  assert.equal(anon.user, null);

  mode = "error";
  const errored = await state.refresh();
  assert.equal(errored.status, "error");
  assert.equal(errored.error.category, "server");

  mode = "forbidden";
  const forbidden = await state.refresh();
  assert.equal(forbidden.status, "error");
  assert.equal(forbidden.error.status, 403);
  assert.equal(forbidden.error.code, "http_403");
  assert.notEqual(forbidden.status, "anonymous");

  mode = "auth";
  await state.refresh();
  await state.signOut();
  assert.equal(state.getSnapshot().status, "anonymous");
  assert.equal(events.at(-1).then, undefined);
  assert.equal(events.at(-1).url, "/api/auth/logout");
  assert.equal(events.at(-1).method, "POST");
  state.dispose();

  const maliciousCalls = [];
  const malicious = createAuthSessionState({
    client: { getSession: async () => null, signOut: async () => {} },
    bffBasePath: "//evil.example",
    fetch: async (url) => {
      maliciousCalls.push(String(url));
      return new Response(null, { status: 401 });
    },
    subscribeLifecycle: false,
  });
  const safeSnapshot = await malicious.refresh();
  assert.equal(safeSnapshot.status, "anonymous");
  assert.equal(maliciousCalls.length, 0, "protocol-relative bffBasePath must not trigger cross-origin fetch");
  malicious.dispose();
});

test("auth core: completeSilentOidcBridge 走通 JSON start/authorize/callback 并净化 returnTo", async () => {
  const { completeSilentOidcBridge } = auth;
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(String(url));
    const u = String(url);
    if (u.includes("/api/auth/start")) {
      return new Response(JSON.stringify({
        oauthQuery: "response_type=code&client_id=c1&state=st1",
        authorizeUrl: "https://auth.example.test/oauth2/authorize?response_type=code&client_id=c1&state=st1",
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    if (u.includes("/oauth2/authorize")) {
      return new Response(JSON.stringify({ url: "/login?response_type=code&client_id=c1&state=st1" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (u.includes("/api/auth/callback")) {
      return new Response(JSON.stringify({
        ok: true,
        authenticated: true,
        returnTo: "/dashboard",
        user: { sub: "u1", email: "a@example.test" },
        session: { id: "s1", expiresIn: 3600 },
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
    return new Response("{}", { status: 404 });
  };
  const client = {
    baseUrl: "https://auth.example.test",
    continueOAuthAuthorization: async (query) => ({ url: `/login?code=code1&state=st1&${query}` }),
  };
  const res = await completeSilentOidcBridge({ client, bffBasePath: "/api/auth", returnTo: "/dashboard", fetch: fetchImpl });
  assert.equal(res.ok, true);
  assert.equal(res.authenticated, true);
  assert.equal(res.returnTo, "/dashboard");
  assert.equal(res.user.email, "a@example.test");
  assert.match(calls[0], /\/api\/auth\/start\?format=json&return_to=%2Fdashboard/);
  assert.match(calls.at(-1), /\/api\/auth\/callback\?code=code1&state=st1&format=json/);

  const unsafe = await completeSilentOidcBridge({ client, bffBasePath: "/api/auth", returnTo: "https://evil.example", fetch: fetchImpl });
  assert.equal(unsafe.returnTo, "/dashboard");

  const evilCalls = [];
  const evilFetch = async (url) => {
    evilCalls.push(String(url));
    return new Response("{}", { status: 404 });
  };
  await assert.rejects(() => completeSilentOidcBridge({ client, bffBasePath: "//evil.example", returnTo: "/dashboard", fetch: evilFetch }));
  assert.ok(evilCalls.length > 0);
  assert.ok(evilCalls.every((url) => url.startsWith("/start?")), `unexpected cross-origin calls: ${evilCalls.join(", ")}`);
});

test("theme: 预设/令牌/遗留字段优先级与 CSS 变量输出", () => {
  const {
    resolveThemeTokens,
    resolveThemeCssVariables,
    resolveTheme,
    normalizeTenantThemeTokens,
    isTenantThemePreset,
    sanitizeThemeColor,
    sanitizeThemeRadius,
    pickContrastForeground,
    computeContrastRatio,
    validateThemeContrast,
    THEME_PRESETS,
    THEME_PRESET_NAMES,
    DEFAULT_THEME_TOKENS,
  } = theme;

  assert.equal(THEME_PRESET_NAMES.length, 4);
  assert.equal(isTenantThemePreset("minimal-saas"), true);
  assert.equal(isTenantThemePreset("nope"), false);
  for (const name of THEME_PRESET_NAMES) {
    const preset = THEME_PRESETS[name];
    assert.equal(typeof preset.color.primary, "string");
    assert.equal(typeof preset.radius, "string");
  }
  assert.equal(DEFAULT_THEME_TOKENS.font, "system");

  // 无显式主题时 CSS 变量为空 map
  assert.deepEqual(resolveThemeCssVariables({ branding: null }), {});
  assert.deepEqual(resolveThemeCssVariables(null), {});

  // 优先级：appearance.variables > theme tokens > legacy > preset
  const resolved = resolveThemeTokens({
    branding: {
      primaryColor: "#111111",
      borderRadius: "4px",
      darkMode: "dark",
      theme: { preset: "minimal-saas", color: { primary: "#123456" }, radius: "12px" },
    },
    appearance: { variables: { primaryColor: "#22AA44", borderRadius: "6px" } },
    isDark: true,
  });
  assert.equal(resolved.isDark, true);
  assert.equal(resolved.colors.primary, "#22AA44");
  assert.equal(resolved.radius, "6px");
  // 未覆盖的背景色仍来自 preset
  assert.equal(resolved.colors.background, THEME_PRESETS["minimal-saas"].color.background);
  assert.equal(resolved.preset, "minimal-saas");
  assert.equal(resolved.font, THEME_PRESETS["minimal-saas"].font);

  const explicitLight = resolveThemeTokens({
    branding: { primaryColor: "#0B1120", darkMode: "dark", theme: { preset: "minimal-saas" } },
    isDark: false,
  });
  assert.equal(explicitLight.isDark, false, "显式浅色必须覆盖 branding.darkMode");
  assert.equal(explicitLight.colors.primary, "#0B1120");

  const legacyImplicit = resolveThemeCssVariables({
    mode: "tenant",
    branding: { primaryColor: "#0B1120", darkMode: "dark", theme: { preset: "minimal-saas" } },
  });
  assert.notEqual(legacyImplicit["--primary"], "#0B1120", "旧签名未传 isDark 时应沿用 branding.darkMode");
  const legacyExplicitLight = resolveThemeCssVariables(
    { mode: "tenant", branding: { primaryColor: "#0B1120", darkMode: "dark", theme: { preset: "minimal-saas" } } },
    null,
    false,
  );
  assert.equal(legacyExplicitLight["--primary"], "#0B1120", "旧签名显式 isDark=false 必须覆盖 branding.darkMode");

  const tokenWins = resolveThemeTokens({
    branding: { primaryColor: "#111111", theme: { color: { primary: "#123456" } } },
  });
  assert.equal(tokenWins.colors.primary, "#123456");

  const legacyWins = resolveThemeTokens({
    branding: { primaryColor: "#111111", theme: { preset: "minimal-saas" } },
  });
  assert.equal(legacyWins.colors.primary, "#111111");

  // 规范化拒绝非法值
  assert.equal(sanitizeThemeColor("#abc"), "#abc");
  assert.equal(sanitizeThemeColor("red; background:url(x)"), null);
  assert.equal(sanitizeThemeRadius("12px"), "12px");
  assert.equal(sanitizeThemeRadius("12px; position:fixed"), null);
  assert.equal(normalizeTenantThemeTokens({ preset: "bad", color: { primary: "url(x)" } }).preset, undefined);
  assert.equal(normalizeTenantThemeTokens(null).color.primary, null);

  const vars = resolveThemeCssVariables({
    branding: { theme: { preset: "minimal-saas", color: { primary: "#0F766E" }, radius: "10px", font: "serif", density: "compact", shadow: "none" } },
    isDark: false,
  });
  assert.equal(vars["--primary"], "#0F766E");
  assert.equal(vars["--idp-primary"], "#0F766E");
  assert.equal(vars["--radius"], "10px");
  assert.equal(vars["--radius-md"], "8px");
  assert.equal(vars["--radius-sm"], "6px");
  assert.equal(vars["--card"], "#FFFFFF");
  assert.equal(vars["--background"], "#F8FAFC");
  assert.match(vars["--font-sans"], /Georgia/);
  assert.equal(vars["--band-control-height"], "38px");
  assert.equal(vars["--band-shadow-sm"], "none");
  assert.equal(vars["--primary-foreground"], "#FFFFFF");

  // 暗色自适应提亮与前景对比选择
  const darkVars = resolveThemeCssVariables({ branding: { theme: { color: { primary: "#0B1120" } } }, isDark: true });
  assert.notEqual(darkVars["--primary"], "#0B1120");
  assert.equal(pickContrastForeground("#FFFFFF"), "#0B1120");
  assert.equal(pickContrastForeground("#0F766E"), "#FFFFFF");
  const ratio = computeContrastRatio("#FFFFFF", "#0F766E");
  assert.ok(ratio > 4.5);

  const full = resolveTheme({ branding: { theme: { preset: "dark-terminal" } }, isDark: true });
  assert.equal(full.colors.primary, "#38BDF8");
  assert.equal(full.cssVariables["--primary"], "#38BDF8");
  assert.equal(validateThemeContrast(full).primaryForeground, "ok");
});

test("ThemeSpec v1: 深色色板/布局令牌/严格归一化与旧字段淘汰", () => {
  const {
    resolveThemeTokens,
    resolveThemeCssVariables,
    normalizeThemeSpecTokens,
    normalizeThemeSpecV1,
    deriveThemeRadii,
    sanitizeThemeLength,
    THEME_PRESETS,
    THEME_PRESET_NAMES,
  } = theme;

  // 四套内置预设全部补齐 warning
  for (const name of THEME_PRESET_NAMES) {
    assert.match(THEME_PRESETS[name].color.warning, /^#[0-9A-F]{6}$/i);
  }

  // colorDark 在暗色下优先，亮色沿用 color
  const dark = resolveThemeTokens({
    branding: { theme: { color: { primary: "#0F766E", background: "#F8FAFC" }, colorDark: { primary: "#38BDF8", background: "#0B1120" } } },
    isDark: true,
  });
  assert.equal(dark.colors.primary, "#38BDF8");
  assert.equal(dark.colors.background, "#0B1120");
  const light = resolveThemeTokens({
    branding: { theme: { color: { primary: "#0F766E", background: "#F8FAFC" }, colorDark: { primary: "#38BDF8", background: "#0B1120" } } },
    isDark: false,
  });
  assert.equal(light.colors.primary, "#0F766E");
  assert.equal(light.colors.background, "#F8FAFC");

  // 旧 fontFamily / cssVars 不再生效，font 枚举与布局令牌决定输出
  const fontVars = resolveThemeCssVariables({
    branding: { theme: { font: "serif", fontFamily: 'Inter, "PingFang SC", sans-serif', cssVars: { "--idp-radius": "16px" } } },
    isDark: false,
  });
  assert.match(fontVars["--font-sans"], /Georgia/);
  assert.equal(fontVars["--idp-radius"], "8px");
  assert.equal(fontVars["--band-auth-max-width"], undefined);

  // 布局令牌覆盖密度默认值
  const layoutVars = resolveThemeCssVariables({
    branding: { theme: { density: "comfortable", layout: { controlHeight: "40px", fontSize: "15px", spacing: "10px", maxWidth: "460px" } } },
  });
  assert.equal(layoutVars["--band-control-height"], "40px");
  assert.equal(layoutVars["--band-control-font-size"], "15px");
  assert.equal(layoutVars["--band-spacing"], "10px");
  assert.equal(layoutVars["--band-auth-max-width"], "460px");

  // 严格 ThemeSpec v1 归一化
  assert.deepEqual(
    normalizeThemeSpecTokens({
      schemaVersion: 1,
      mode: "light",
      preset: "custom",
      color: { primary: "rgb(1,2,3)", warning: " #854D0E " },
      fontFamily: "Inter",
    }),
    { schemaVersion: 1, mode: "light", color: { warning: "#854D0E" } },
  );
  assert.equal(normalizeThemeSpecTokens({ schemaVersion: 2 }), null);
  assert.equal(normalizeThemeSpecTokens({ preset: "minimal-saas" }), null);
  assert.equal(normalizeThemeSpecTokens({ schemaVersion: 1, preset: "minimal-saas" }).preset, "minimal-saas");
  assert.equal(normalizeThemeSpecV1({ schemaVersion: 1, preset: "minimal-saas" }).preset, "minimal-saas");
  assert.equal(normalizeThemeSpecV1({ preset: "minimal-saas" }), null);
  assert.equal(normalizeThemeSpecTokens({ schemaVersion: 1, padding: "x".repeat(4096) }), null);

  // warning 令牌进入语义变量
  const warningVars = resolveThemeCssVariables({
    branding: { theme: { color: { warning: "#B45309" } } },
  });
  assert.equal(warningVars["--status-warning"], "#B45309");
  assert.equal(warningVars["--warning"], "#B45309");

  // 对比度不达标整组回退
  const fallback = resolveThemeTokens({
    branding: { theme: { color: { primary: "#123456", foreground: "#FFFFFF", background: "#FFFFFF", surface: "#FFFFFF" } } },
  });
  assert.equal(fallback.colors.foreground, "#0F172A");
  assert.equal(fallback.colors.primary, "#0F766E");

  // 圆角派生
  assert.deepEqual(deriveThemeRadii("10px"), { panel: "10px", control: "8px", badge: "6px" });
  assert.deepEqual(deriveThemeRadii("2px"), { panel: "2px", control: "0px", badge: "0px" });
  assert.deepEqual(deriveThemeRadii("0"), { panel: "0", control: "0", badge: "0" });

  // 长度清洗规则与服务端 governance 对齐
  assert.equal(sanitizeThemeLength("40px"), "40px");
  assert.equal(sanitizeThemeLength("calc(100% - 10px)"), null);
});

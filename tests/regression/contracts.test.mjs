// 平台自有纯函数回归（D3 / 可靠性层）。
// Node 22 可直接 import TypeScript（类型剥离），无需额外 loader。
import test from "node:test";
import assert from "node:assert/strict";
import {
  AppError,
  isAppError,
  assertPreviewRequestedBy,
  resolveActorUserId,
} from "../../packages/contracts/src/index.ts";
import {
  BACKCHANNEL_LOGOUT_EVENT_URI,
  LOGOUT_TOKEN_TYP,
  buildLogoutTokenPayload,
  computeOutboxMetrics,
  computeRetryTransition,
  deliverBackchannelLogout,
  logoutTokenPolicy,
  nextRetryDelay,
  validateLogoutTokenClaims,
} from "../../packages/events/src/index.ts";
import {
  DEFAULT_PLATFORM_POLICY,
  isPrivateOrReservedHost,
  resolveEffectivePolicy,
  sanitizeAuditSnapshot,
  validateOptionalHttpsUrl,
  validateRedirectUris,
} from "../../packages/governance/src/index.ts";
import { sanitizeThemePatch, mergeThemeLayers } from "../../packages/governance/src/domains/branding-theme.ts";
import { sanitizeBrandingPatch } from "../../packages/governance/src/domains/branding.ts";

// ---------------------------------------------------------------------------
// pairwise 反查（P0-1）
// ---------------------------------------------------------------------------
const deriver = { derive: (userId, sector) => `sub:${sector}.${userId}` };

test("TC-CONTRACT-sub-lookup: 命中返回 user_id（支持 tenant 与 site sector）", () => {
  assert.equal(
    resolveActorUserId("sub:site-a.example.u1", [
      { userId: "u0", sector: "site-a.example" },
      { userId: "u1", sector: "site-a.example" },
    ], deriver),
    "u1",
  );
  assert.equal(
    resolveActorUserId("sub:tenant-alpha.u2", [
      { userId: "u1", sector: "tenant-alpha" },
      { userId: "u2", sector: "tenant-alpha" },
    ], deriver),
    "u2",
  );
});

test("TC-CONTRACT-sub-lookup: 未命中 / 超上限返回 null", () => {
  assert.equal(resolveActorUserId("sub:site-a.example.missing", [{ userId: "u1", sector: "site-a.example" }], deriver), null);
  const tooMany = Array.from({ length: 11 }, (_, i) => ({ userId: `u${i}`, sector: "site-a.example" }));
  assert.equal(resolveActorUserId("sub:site-a.example.u0", tooMany, deriver), null);
});

// ---------------------------------------------------------------------------
// outbox 重试与 logout token 语义（FR-B42/B43）
// ---------------------------------------------------------------------------
test("TC-CONTRACT-outbox: 重试退避节奏", () => {
  assert.deepEqual([0, 1, 2, 3, 4].map(nextRetryDelay), [0, 60_000, 300_000, 1_500_000, null]);
});

test("TC-CONTRACT-backchannel: 只有会话级撤销带 sid", () => {
  assert.deepEqual(logoutTokenPolicy("session_revoked"), {
    scope: "single_session",
    includeSid: true,
  });
  for (const type of ["account_deleted", "account_banned", "session_revoked", "tenant_blocked", "authorization_revoked"]) {
    const policy = logoutTokenPolicy(type);
    assert.equal(policy.includeSid, type === "session_revoked");
  }
});

// ---------------------------------------------------------------------------
// 错误与预演身份守卫（P2）
// ---------------------------------------------------------------------------
test("TC-CONTRACT-error: isAppError 跨包实例可识别", () => {
  const real = new AppError("forbidden", "no access");
  assert.equal(isAppError(real), true);
  // 模拟另一份打包产物：instanceof 会失败，但结构守卫仍能识别
  const foreign = Object.assign(new Error("no access"), {
    name: "AppError",
    code: "forbidden",
    toBody: () => ({ error: "forbidden", errorDescription: "no access" }),
  });
  assert.equal(foreign instanceof AppError, false);
  assert.equal(isAppError(foreign), true);
  assert.equal(isAppError(new Error("plain")), false);
  assert.equal(isAppError(null), false);
});

test("TC-CONTRACT-preview: requestedBy 与 actorSub 必须一致", () => {
  const ticket = {
    id: "t1",
    issuer: "https://auth.api.band",
    clientId: "site-a",
    redirectUri: "https://site-a.example/cb",
    requestedBy: "admin-1",
    status: "pending",
    createdAt: "2026-11-30T00:00:00.000Z",
  };
  assert.doesNotThrow(() => assertPreviewRequestedBy(ticket, "admin-1"));
  assert.throws(() => assertPreviewRequestedBy(ticket, "admin-2"), AppError);
  assert.throws(() => assertPreviewRequestedBy(ticket, ""), AppError);
  const legacy = { ...ticket, requestedBy: undefined };
  assert.doesNotThrow(() => assertPreviewRequestedBy(legacy, "admin-2"));
});

// ---------------------------------------------------------------------------
// P2 三层策略合并、Redirect URI 校验与审计脱敏纯函数回归
// ---------------------------------------------------------------------------
test("TC-P2-09-unit: 三层策略合并按 site > tenant > platform 优先级并标注来源", () => {
  const effective = resolveEffectivePolicy({
    platform: {
      ...DEFAULT_PLATFORM_POLICY,
      loginMethods: ["email_password", "username_password"],
      sessionTtl: 900,
      silentSso: "off",
      subScope: "tenant",
    },
    tenant: {
      silentSso: "on",
      subScope: "site",
      sessionTtl: 600,
    },
    site: {
      silentSso: "ask",
      loginMethods: ["email_password"],
    },
  });
  assert.deepEqual(effective.loginMethods, ["email_password"]);
  assert.equal(effective.silentSso, "ask");
  assert.equal(effective.subScope, "site");
  assert.equal(effective.sessionTtl, 600);
  assert.equal(effective.sources.loginMethods, "site");
  assert.equal(effective.sources.silentSso, "site");
  assert.equal(effective.sources.subScope, "tenant");
  assert.equal(effective.sources.sessionTtl, "tenant");
  assert.equal(effective.sources.requireRealEmail, "platform");
});

test("TC-P2-06-unit: Redirect URI 校验拒绝非 https、通配符、fragment 与 pairwise 跨 host", () => {
  const ok = validateRedirectUris(
    ["https://app.example.com/cb1", "https://app.example.com/cb2"],
    { allowHttpLocalhost: false, requireSameHost: true },
  );
  assert.deepEqual(ok.hosts, ["app.example.com"]);

  for (const bad of [
    ["http://app.example.com/cb"],
    ["https://*.example.com/cb"],
    ["https://app.example.com/cb#hash"],
    ["https://a.example.com/cb", "https://b.example.com/cb"],
    ["https://localhost/cb"],
    ["https://127.0.0.1/cb"],
    ["https://[::1]/cb"],
    ["https://[::ffff:127.0.0.1]/cb"],
    ["https://169.254.169.254/cb"],
    ["https://10.0.0.1/cb"],
  ]) {
    assert.throws(
      () => validateRedirectUris(bad, { allowHttpLocalhost: false, requireSameHost: true }),
      AppError,
    );
  }

  // dev 放行 localhost，但依然拦截云元数据与非回环内网地址
  assert.equal(
    validateRedirectUris(["http://127.0.0.1:3000/cb"], {
      allowHttpLocalhost: true,
      requireSameHost: true,
    }).uris[0],
    "http://127.0.0.1:3000/cb",
  );
  assert.throws(
    () =>
      validateOptionalHttpsUrl("https://169.254.169.254/latest/meta-data", {
        allowHttpLocalhost: false,
        fieldLabel: "backchannelLogoutUri",
      }),
    AppError,
  );
  assert.throws(
    () =>
      validateOptionalHttpsUrl("https://[::ffff:169.254.169.254]/hook", {
        allowHttpLocalhost: true,
        fieldLabel: "backchannelLogoutUri",
      }),
    AppError,
  );
  assert.throws(
    () =>
      validateOptionalHttpsUrl("https://portal.example.com/hook*", {
        allowHttpLocalhost: false,
        fieldLabel: "backchannelLogoutUri",
      }),
    AppError,
  );
  assert.equal(isPrivateOrReservedHost("::ffff:7f00:1"), true);
  assert.equal(isPrivateOrReservedHost("172.16.0.5"), true);
  assert.equal(isPrivateOrReservedHost("192.168.1.1"), true);
  assert.equal(isPrivateOrReservedHost("app.example.com"), false);
});

test("TC-P2-22-unit: 审计快照自动脱敏 clientSecret、Basic/Bearer 凭据、camelCase 邮箱与数组裸邮箱", async () => {
  const json = await sanitizeAuditSnapshot({
    clientSecret: "cs_plain_secret_value",
    leakedValue: "cs_0123456789abcdef0123456789abcdef0123456789a",
    inlineLeaked: "upstream rejected cs_abcdef0123456789abcdef0123456789abcdef0123 for site",
    inlineTrailingHyphen: "upstream rejected cs_0123456789abcdef0123456789abcdef0123456789- for site",
    inlineExact24Hyphen: "token=cs_0123456789abcdefghijklm- done",
    inlineMultiHyphen: "raw=cs_0123456789abcdef0123456789---",
    docId: "docs_fedcba9876543210fedcba9876543210fedcba98",
    slug: "cs_portal",
    teamCode: "CS_Team",
    email: "alice@example.com",
    userEmail: "camel@corp.example",
    value: "raw@corp.example",
    note: "contact bob@corp.example please",
    emails: ["arr@corp.example"],
    authHeader: "Basic dXNlcjpzZWNyZXQ=",
    phone: "+8613800138000",
    displayName: "Acme Portal",
  });
  assert.ok(json);
  const parsed = JSON.parse(json);
  assert.equal(parsed.clientSecret, "[REDACTED]");
  assert.equal(parsed.leakedValue, "[REDACTED]");
  assert.equal(parsed.inlineLeaked, "upstream rejected [REDACTED] for site");
  assert.equal(parsed.inlineTrailingHyphen, "upstream rejected [REDACTED] for site");
  assert.equal(parsed.inlineExact24Hyphen, "token=[REDACTED] done");
  assert.equal(parsed.inlineMultiHyphen, "raw=[REDACTED]");
  assert.equal(parsed.docId, "docs_fedcba9876543210fedcba9876543210fedcba98");
  assert.equal(json.includes("cs_plain_secret_value"), false);
  assert.equal(json.includes("cs_0123456789abcdef0123456789abcdef0123456789a"), false);
  assert.equal(json.includes("cs_abcdef0123456789abcdef0123456789abcdef0123"), false);
  assert.equal(json.includes("cs_0123456789abcdefghijklm-"), false);
  assert.equal(json.includes("cs_portal"), true);
  assert.equal(json.includes("CS_Team"), true);
  assert.equal(json.includes("alice@example.com"), false);
  assert.equal(json.includes("camel@corp.example"), false);
  assert.equal(json.includes("raw@corp.example"), false);
  assert.equal(json.includes("bob@corp.example"), false);
  assert.equal(json.includes("arr@corp.example"), false);
  assert.equal(json.includes("dXNlcjpzZWNyZXQ="), false);
  assert.equal(json.includes("13800138000"), false);
  assert.equal(json.includes("Acme Portal"), true);
});

// ---------------------------------------------------------------------------
// P3 Outbox 重试节奏、Logout Token 规范与 SSRF 302 拦截回归（TC-P3-17/18/20）
// ---------------------------------------------------------------------------
test("TC-P3-17-unit: logout_token 严格不含 nonce，仅 session_revoked 带 sid", () => {
  const single = buildLogoutTokenPayload({
    issuer: "https://auth.api.band/",
    audience: "client_a",
    subject: "sub_pairwise_1",
    eventType: "session_revoked",
    sid: "sess_123",
    nowSec: 1_700_000_000,
  });
  assert.equal(single.iss, "https://auth.api.band");
  assert.equal(single.aud, "client_a");
  assert.equal(single.sub, "sub_pairwise_1");
  assert.equal(single.sid, "sess_123");
  assert.equal("nonce" in single, false);
  assert.ok(BACKCHANNEL_LOGOUT_EVENT_URI in single.events);
  assert.deepEqual(validateLogoutTokenClaims({ typ: LOGOUT_TOKEN_TYP }, single), { ok: true });

  for (const globalEvt of ["account_banned", "account_deleted", "password_changed", "tenant_blocked"]) {
    const p = buildLogoutTokenPayload({
      issuer: "https://auth.api.band",
      audience: "client_a",
      subject: "sub_pairwise_1",
      eventType: globalEvt,
      sid: "sess_should_be_omitted",
    });
    assert.equal("sid" in p, false, `${globalEvt} must omit sid`);
    assert.equal("nonce" in p, false);
  }

  assert.equal(
    validateLogoutTokenClaims({ typ: LOGOUT_TOKEN_TYP }, { ...single, nonce: "bad" }).ok,
    false,
  );
  assert.equal(validateLogoutTokenClaims({ typ: "JWT" }, single).ok, false);
});

test("TC-P3-18-unit: 退避重试严格按 0 → 1m → 5m → 25m → dead_letter 推进", () => {
  const base = 1_700_000_000_000;
  const t1 = computeRetryTransition(0, base);
  assert.equal(t1.attempts, 1);
  assert.equal(t1.status, "pending");
  assert.equal(t1.delayMs, 60_000);
  assert.equal(t1.nextAttemptAt.getTime(), base + 60_000);

  const t2 = computeRetryTransition(1, base);
  assert.equal(t2.attempts, 2);
  assert.equal(t2.status, "pending");
  assert.equal(t2.delayMs, 300_000);

  const t3 = computeRetryTransition(2, base);
  assert.equal(t3.attempts, 3);
  assert.equal(t3.status, "pending");
  assert.equal(t3.delayMs, 1_500_000);

  const t4 = computeRetryTransition(3, base);
  assert.equal(t4.attempts, 4);
  assert.equal(t4.status, "dead_letter");
  assert.equal(t4.delayMs, null);
});

test("TC-P3-20-unit: Outbox 出站强制 url-guard 与 redirect: manual 拦截 302 跳转私网 SSRF", async () => {
  let fetchCalled = 0;
  // 1. 直接指向私网/元数据 IP：不发起任何 fetch
  for (const unsafeUrl of [
    "http://rp.example.com/logout",
    "https://127.0.0.1/logout",
    "https://169.254.169.254/latest/meta-data",
    "https://[::ffff:10.0.0.1]/logout",
  ]) {
    const res = await deliverBackchannelLogout(unsafeUrl, "jwt.token.value", {
      fetchImpl: async () => {
        fetchCalled++;
        return new Response("ok", { status: 200 });
      },
    });
    assert.equal(res.ok, false);
    assert.equal(res.status, "blocked_ssrf");
  }
  assert.equal(fetchCalled, 0);

  // 2. 合法公网 HTTPS 但上游返回 302 到私网：强制 redirect: "manual" 且绝不跟随
  let capturedRedirect = "";
  const redirectRes = await deliverBackchannelLogout("https://rp.example.com/backchannel-logout", "jwt.tok", {
    fetchImpl: async (_url, init) => {
      capturedRedirect = String(init?.redirect ?? "");
      return new Response(null, {
        status: 302,
        headers: { Location: "http://169.254.169.254/latest/meta-data" },
      });
    },
  });
  assert.equal(capturedRedirect, "manual");
  assert.equal(redirectRes.ok, false);
  assert.equal(redirectRes.status, "blocked_ssrf_redirect");

  // 3. M1/M2 指标计算
  const metrics = computeOutboxMetrics([
    { status: "delivered", latencyMs: 20 },
    { status: "delivered", latencyMs: 120 },
    { status: "http_500", latencyMs: 500 },
    { status: "delivered", latencyMs: 80 },
  ]);
  assert.equal(metrics.deliveredCount, 3);
  assert.equal(metrics.totalCount, 4);
  assert.equal(metrics.successRate, 0.75);
  assert.equal(metrics.p95LatencyMs, 120);
});

// ---------------------------------------------------------------------------
// ThemeSpec v1 服务端保存校验与继承合并
// ---------------------------------------------------------------------------
test("TC-THEME-V1: sanitizeThemePatch 接受 ThemeSpec v1 白名单与 #RRGGBB", () => {
  const patch = sanitizeThemePatch({
    schemaVersion: 1,
    mode: "dark",
    preset: "minimal-saas",
    color: { primary: "#0F766E", warning: "#854D0E" },
    colorDark: { primary: " #38BDF8 ", background: "#0B1120", danger: "" },
    radius: "12px",
    font: "serif",
    density: "compact",
    shadow: "soft",
    layout: { controlHeight: "40px", fontSize: "0.875rem", spacing: "8px", maxWidth: "420px" },
  });
  assert.equal(patch.schemaVersion, 1);
  assert.equal(patch.mode, "dark");
  assert.equal(patch.preset, "minimal-saas");
  assert.equal(patch.color.primary, "#0F766E");
  assert.equal(patch.color.warning, "#854D0E");
  assert.equal(patch.colorDark.primary, "#38BDF8");
  assert.equal(patch.colorDark.background, "#0B1120");
  assert.equal(patch.colorDark.danger, null);
  assert.equal(patch.radius, "12px");
  assert.equal(patch.font, "serif");
  assert.equal(patch.layout.controlHeight, "40px");
  assert.equal(patch.layout.maxWidth, "420px");

  // 空字符串归一为 null；缺省字段不出现
  const cleared = sanitizeThemePatch({ schemaVersion: 1, colorDark: null, radius: "", layout: null });
  assert.equal(cleared.schemaVersion, 1);
  assert.equal(cleared.colorDark, null);
  assert.equal(cleared.radius, null);
  assert.equal(cleared.layout, null);
  assert.equal(sanitizeThemePatch(undefined), undefined);
  assert.equal(sanitizeThemePatch(null), null);

  // 读取历史配置时容忍旧字段/旧颜色格式/preset custom，字段级剥离但不丢失有效令牌
  const legacy = sanitizeThemePatch(
    {
      preset: "custom",
      mode: "dark",
      color: {
        primary: "rgb(1, 2, 3)",
        background: "#fff",
        foreground: "bad; background:url(x)",
        warning: " #854D0E ",
      },
      colorDark: { danger: "hsl(350, 80%, 45%)" },
      radius: "10px",
      layout: { controlHeight: "40px", maxWidth: "calc(100% - 10px)" },
      fontFamily: "Inter",
      fontFamilyMono: "Menlo",
      cssVars: { "--band-x": "1px" },
    },
    { tolerateLegacy: true },
  );
  assert.equal(legacy.schemaVersion, undefined);
  assert.equal(legacy.preset, undefined);
  assert.equal(legacy.mode, "dark");
  assert.equal(legacy.color.primary, "rgb(1, 2, 3)");
  assert.equal(legacy.color.background, "#fff");
  assert.equal(legacy.color.foreground, undefined);
  assert.equal(legacy.color.warning, "#854D0E");
  assert.equal(legacy.colorDark.danger, "hsl(350, 80%, 45%)");
  assert.equal(legacy.radius, "10px");
  assert.equal(legacy.layout.controlHeight, "40px");
  assert.equal(legacy.layout.maxWidth, undefined);
  assert.equal(legacy.fontFamily, undefined);
  assert.equal(legacy.cssVars, undefined);

  // 旧品牌层读取：旧 primaryColor 格式保留，customCss 忽略，不因单个旧字段整层回退
  const legacyBranding = sanitizeBrandingPatch(
    {
      brandName: "Legacy Co",
      primaryColor: "rgb(15, 118, 110)",
      borderRadius: "12px",
      customCss: ".auth-card { color: red; }",
      theme: { preset: "custom", color: { primary: "rgba(15, 118, 110, 1)" } },
    },
    false,
    { tolerateLegacy: true },
  );
  assert.equal(legacyBranding.brandName, "Legacy Co");
  assert.equal(legacyBranding.primaryColor, "rgb(15, 118, 110)");
  assert.equal(legacyBranding.borderRadius, "12px");
  assert.equal(legacyBranding.customCss, undefined);
  assert.equal(legacyBranding.theme.preset, undefined);
  assert.equal(legacyBranding.theme.color.primary, "rgba(15, 118, 110, 1)");
});

test("TC-THEME-V1: sanitizeThemePatch 拒绝已下线字段/非 #RRGGBB/注入语法/超限", () => {
  const rejects = [
    {},
    { preset: "minimal-saas" },
    { preset: "custom" },
    { schemaVersion: 2 },
    { mode: "system" },
    { font: "comic" },
    { density: "dense" },
    { shadow: "hard" },
    { fontFamily: "Inter" },
    { fontFamilyMono: "Menlo" },
    { cssVars: { "--idp-radius": "10px" } },
    { customCss: ".x{}" },
    { unknownField: true },
    { color: { primary: "rgb(1,2,3)" } },
    { color: { primary: "#fff" } },
    { color: { primary: "#0F766E; background:url(x)" } },
    { color: { warning: "oklch(0.5 0.1 20)" } },
    { colorDark: { danger: "red" } },
    { radius: "calc(1px)" },
    { layout: { controlHeight: "40px; position:fixed" } },
    { layout: { maxWidth: "calc(100% - 10px)" } },
    { layout: { extra: "8px" } },
    { color: { primary: "#0F766E" }, padding: "x".repeat(4096) },
  ];
  for (const bad of rejects) {
    const label = `应拒绝 ${JSON.stringify(bad).slice(0, 120)}`;
    assert.throws(() => sanitizeThemePatch(bad), (error) => {
      assert.ok(error instanceof AppError, label);
      assert.equal(error.code, "invalid_request", label);
      return true;
    });
  }
});

test("TC-THEME-V1: mergeThemeLayers 逐键合并 color/colorDark/layout（站点继承用户池）", () => {
  const base = {
    color: { primary: "#0F766E", background: "#F8FAFC" },
    colorDark: { primary: "#38BDF8", background: "#0B1120" },
    layout: { controlHeight: "44px", maxWidth: "420px" },
  };
  const over = {
    colorDark: { primary: "#F59E0B" },
    layout: { maxWidth: "460px" },
  };
  const merged = mergeThemeLayers(base, over);
  assert.equal(merged.color.primary, "#0F766E");
  assert.equal(merged.colorDark.primary, "#F59E0B");
  assert.equal(merged.colorDark.background, "#0B1120", "未覆盖的深色背景应继承用户池");
  assert.equal(merged.layout.controlHeight, "44px");
  assert.equal(merged.layout.maxWidth, "460px");
  assert.equal(merged.cssVars, undefined);
  assert.equal(mergeThemeLayers(base, undefined), base);
  assert.equal(mergeThemeLayers(base, null), null);
});

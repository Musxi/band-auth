import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_UI_ROUTES,
  isPublicSuffixDomain,
  isTrustedSameSiteSubdomain,
  resolveAdminTargetUrl,
  resolveClientUiRoutes,
  resolveCrossSubDomainCookieDomain,
  resolvePortalOriginInput,
  resolvePortalTargetUrl,
  resolveTrustedOriginsList,
  resolveUiHostingMode,
  resolveUiRoutes,
  sanitizePostLoginReturnTarget,
} from "../../packages/contracts/src/deployment.ts";
import { sanitizeReturnTo } from "../../packages/contracts/src/url-guard.ts";
import {
  applyCorsHeaders,
  handleCorsPreflight,
  matchAllowedCorsOrigin,
} from "../../apps/idp/src/cors.ts";
import { handleUiHostingRequest } from "../../apps/idp/src/ui-hosting.ts";
import { validateWriteOrigin } from "../../packages/governance/src/security.ts";

test("resolveUiHostingMode defaults to embedded and accepts external", () => {
  assert.equal(resolveUiHostingMode({}), "embedded");
  assert.equal(resolveUiHostingMode({ UI_HOSTING_MODE: "embedded" }), "embedded");
  assert.equal(resolveUiHostingMode({ UI_HOSTING_MODE: "external" }), "external");
  assert.equal(resolveUiHostingMode({ UI_HOSTING_MODE: "EXTERNAL" }), "external");
  assert.equal(resolveUiHostingMode({ UI_HOSTING_MODE: "unknown" }), "embedded");
});

test("resolveUiRoutes and resolveClientUiRoutes allow custom relative paths and reject unsafe overrides", () => {
  const routes = resolveUiRoutes({
    UI_LOGIN_PATH: "/auth/sign-in/",
    UI_CONSENT_PATH: "//evil.example/consent",
    UI_ACCOUNT_PATH: "https://evil.example/account",
  });
  assert.equal(routes.login, "/auth/sign-in");
  assert.equal(routes.consent, DEFAULT_UI_ROUTES.consent);
  assert.equal(routes.account, DEFAULT_UI_ROUTES.account);

  const clientRoutes = resolveClientUiRoutes({
    VITE_UI_LOGIN_PATH: "/portal/sign-in/",
    VITE_UI_ACCOUNT_PATH: "/portal/profile/",
    VITE_UI_SIGN_UP_PATH: "javascript:alert(1)",
  });
  assert.equal(clientRoutes.login, "/portal/sign-in");
  assert.equal(clientRoutes.account, "/portal/profile");
  assert.equal(clientRoutes.signUp, DEFAULT_UI_ROUTES.signUp);
});

test("PORTAL_ORIGIN takes precedence over legacy AUTH_UI_ORIGIN and resolvePortalTargetUrl supports split subdomain", () => {
  assert.equal(
    resolvePortalOriginInput({
      PORTAL_ORIGIN: "https://portal.example.com",
      AUTH_UI_ORIGIN: "https://legacy-login.example.com",
    }),
    "https://portal.example.com",
  );
  assert.equal(
    resolvePortalOriginInput({
      AUTH_UI_ORIGIN: "https://legacy-login.example.com",
    }),
    "https://legacy-login.example.com",
  );
  assert.equal(
    resolvePortalTargetUrl("/portal/account", { portalOrigin: "https://portal.example.com/" }),
    "https://portal.example.com/portal/account",
  );
  assert.equal(
    resolvePortalTargetUrl("/account", {}),
    "/account",
  );
  assert.equal(
    resolvePortalTargetUrl("/account", {
      portalOrigin: "https://portal.example.com",
      currentOrigin: "https://portal.example.com",
    }),
    "/account",
  );
});

test("resolveCrossSubDomainCookieDomain validates parent domain ownership and HTTPS", () => {
  assert.equal(
    resolveCrossSubDomainCookieDomain({
      BETTER_AUTH_URL: "https://auth.example.com",
      COOKIE_DOMAIN: ".example.com",
    }),
    ".example.com",
  );
  assert.equal(
    resolveCrossSubDomainCookieDomain({
      BETTER_AUTH_URL: "https://auth.example.com",
      COOKIE_DOMAIN: "example.com",
    }),
    ".example.com",
  );
  assert.equal(
    resolveCrossSubDomainCookieDomain({
      BETTER_AUTH_URL: "http://auth.example.com",
      COOKIE_DOMAIN: ".example.com",
    }),
    null,
  );
  assert.equal(
    resolveCrossSubDomainCookieDomain({
      BETTER_AUTH_URL: "https://auth.example.com",
      COOKIE_DOMAIN: ".other.com",
    }),
    null,
  );
  assert.equal(
    resolveCrossSubDomainCookieDomain({
      BETTER_AUTH_URL: "https://auth.example.com",
      COOKIE_DOMAIN: ".com",
    }),
    null,
  );
});

test("isTrustedSameSiteSubdomain allows sibling subdomains under shared parent domain and enforces protocol", () => {
  assert.equal(
    isTrustedSameSiteSubdomain("https://login.example.com", "https://auth.example.com", ".example.com"),
    true,
  );
  assert.equal(
    isTrustedSameSiteSubdomain("https://admin.example.com", "https://auth.example.com", ".example.com"),
    true,
  );
  assert.equal(
    isTrustedSameSiteSubdomain("https://evil.other.com", "https://auth.example.com", ".example.com"),
    false,
  );
  assert.equal(
    isTrustedSameSiteSubdomain("http://login.example.com", "https://auth.example.com", ".example.com"),
    false,
  );
});

test("CORS preflight and response headers echo allowlisted origin, never wildcard, and reject untrusted", () => {
  const env = {
    ENVIRONMENT: "prod",
    BETTER_AUTH_URL: "https://auth.example.com",
    AUTH_UI_ORIGIN: "https://login.example.com",
    ADMIN_UI_ORIGIN: "https://admin.example.com",
  };
  const trustedOrigins = resolveTrustedOriginsList(env);
  assert.deepEqual(trustedOrigins.sort(), [
    "https://admin.example.com",
    "https://auth.example.com",
    "https://login.example.com",
  ]);

  const allowedPreflight = handleCorsPreflight(
    new Request("https://auth.example.com/platform/me", {
      method: "OPTIONS",
      headers: {
        Origin: "https://admin.example.com",
        "Access-Control-Request-Method": "POST",
      },
    }),
    env,
    "https://auth.example.com",
  );
  assert.ok(allowedPreflight);
  assert.equal(allowedPreflight.status, 204);
  assert.equal(allowedPreflight.headers.get("Access-Control-Allow-Origin"), "https://admin.example.com");
  assert.equal(allowedPreflight.headers.get("Access-Control-Allow-Credentials"), "true");
  assert.match(allowedPreflight.headers.get("Vary") ?? "", /Origin/);

  const deniedPreflight = handleCorsPreflight(
    new Request("https://auth.example.com/platform/me", {
      method: "OPTIONS",
      headers: {
        Origin: "https://evil.attacker.com",
        "Access-Control-Request-Method": "POST",
      },
    }),
    env,
    "https://auth.example.com",
  );
  assert.ok(deniedPreflight);
  assert.equal(deniedPreflight.status, 403);
  assert.equal(deniedPreflight.headers.get("Access-Control-Allow-Origin"), null);

  const matchedOrigin = matchAllowedCorsOrigin(
    new Request("https://auth.example.com/platform/me", {
      headers: { Origin: "https://login.example.com" },
    }),
    env,
    "https://auth.example.com",
  );
  assert.equal(matchedOrigin, "https://login.example.com");

  const res = applyCorsHeaders(
    new Response(JSON.stringify({ ok: true }), { status: 200 }),
    matchedOrigin,
  );
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://login.example.com");
  assert.equal(res.headers.get("Access-Control-Allow-Credentials"), "true");
  assert.notEqual(res.headers.get("Access-Control-Allow-Origin"), "*");
});

test("validateWriteOrigin permits trusted same-site subdomain and blocks cross-site/untrusted", () => {
  const options = {
    environment: "prod",
    baseUrl: "https://auth.example.com",
    trustedOrigins: [
      "https://auth.example.com",
      "https://login.example.com",
      "https://admin.example.com",
    ],
    cookieDomain: ".example.com",
  };

  const allowedHeaders = new Headers({
    Origin: "https://admin.example.com",
    "Sec-Fetch-Site": "same-site",
  });
  assert.deepEqual(validateWriteOrigin(allowedHeaders, options), { ok: true });

  const crossSiteHeaders = new Headers({
    Origin: "https://admin.example.com",
    "Sec-Fetch-Site": "cross-site",
  });
  const crossSiteRes = validateWriteOrigin(crossSiteHeaders, options);
  assert.equal(crossSiteRes.ok, false);

  const untrustedSubdomainHeaders = new Headers({
    Origin: "https://rogue.example.com",
    "Sec-Fetch-Site": "same-site",
  });
  const untrustedRes = validateWriteOrigin(untrustedSubdomainHeaders, options);
  assert.equal(untrustedRes.ok, false);
});

test("UI_HOSTING_MODE=external redirects UI routes to allowlisted external origin and fails closed if unset", async () => {
  const externalEnv = {
    ENVIRONMENT: "prod",
    UI_HOSTING_MODE: "external",
    BETTER_AUTH_URL: "https://auth.example.com",
    AUTH_UI_ORIGIN: "https://login.example.com",
    ADMIN_UI_ORIGIN: "https://admin.example.com",
  };

  const loginUrl = new URL("https://auth.example.com/login?client_id=c1&return_to=%2Fapp");
  const loginRes = await handleUiHostingRequest(
    new Request(loginUrl),
    loginUrl,
    externalEnv,
  );
  assert.ok(loginRes);
  assert.equal(loginRes.response.status, 302);
  assert.equal(
    loginRes.response.headers.get("Location"),
    "https://login.example.com/login?client_id=c1&return_to=%2Fapp",
  );

  const adminUrl = new URL("https://auth.example.com/admin/tenants");
  const adminRes = await handleUiHostingRequest(
    new Request(adminUrl),
    adminUrl,
    externalEnv,
  );
  assert.ok(adminRes);
  assert.equal(adminRes.response.status, 302);
  assert.equal(
    adminRes.response.headers.get("Location"),
    "https://admin.example.com/admin/tenants",
  );

  const unsetUrl = new URL("https://auth.example.com/login");
  const unsetRes = await handleUiHostingRequest(
    new Request(unsetUrl),
    unsetUrl,
    { ENVIRONMENT: "prod", UI_HOSTING_MODE: "external", BETTER_AUTH_URL: "https://auth.example.com" },
  );
  assert.ok(unsetRes);
  assert.equal(unsetRes.response.status, 404);
});

test("sanitizeReturnTo blocks dot-segment normalization open redirect bypasses", () => {
  assert.equal(sanitizeReturnTo("/admin/tenants?tab=1", "/fallback"), "/admin/tenants?tab=1");
  for (const payload of [
    "//evil.com",
    "/\\evil.com",
    "/.//evil.com",
    "/..//evil.com",
    "/a/..//evil.com",
    "/%2e//evil.com",
    "/.%2f/evil.com",
    "/%5cevil.com",
  ]) {
    assert.equal(sanitizeReturnTo(payload, "/fallback"), "/fallback", `should block ${payload}`);
  }
});

test("normalizeUiRoutePath blocks reserved protocol prefixes and root slash", () => {
  const routes = resolveUiRoutes({
    UI_ADMIN_BASE_PATH: "/oauth2",
    UI_LOGIN_PATH: "/.well-known/openid-configuration",
    UI_CONSENT_PATH: "/",
    UI_SIGN_UP_PATH: "/sign-up/email",
    UI_ACCOUNT_PATH: "/platform/me",
  });
  assert.equal(routes.adminBase, DEFAULT_UI_ROUTES.adminBase);
  assert.equal(routes.login, DEFAULT_UI_ROUTES.login);
  assert.equal(routes.consent, DEFAULT_UI_ROUTES.consent);
  assert.equal(routes.signUp, DEFAULT_UI_ROUTES.signUp);
  assert.equal(routes.account, DEFAULT_UI_ROUTES.account);
});

test("PSL guard blocks shared hosting and multi-label public suffixes in cookieDomain and same-site check", () => {
  assert.equal(isPublicSuffixDomain("workers.dev"), true);
  assert.equal(isPublicSuffixDomain("co.uk"), true);
  assert.equal(isPublicSuffixDomain("example.com"), false);
  assert.equal(
    resolveCrossSubDomainCookieDomain({
      BETTER_AUTH_URL: "https://idp.workers.dev",
      COOKIE_DOMAIN: ".workers.dev",
    }),
    null,
  );
  assert.equal(
    resolveCrossSubDomainCookieDomain({
      BETTER_AUTH_URL: "https://auth.example.co.uk",
      COOKIE_DOMAIN: ".co.uk",
    }),
    null,
  );
  assert.equal(
    isTrustedSameSiteSubdomain("https://tenant-a.workers.dev", "https://tenant-b.workers.dev", null),
    false,
  );
  assert.equal(
    isTrustedSameSiteSubdomain("https://a.org1.co.uk", "https://b.org2.co.uk", null),
    false,
  );
  assert.equal(
    isTrustedSameSiteSubdomain("https://portal.org1.co.uk", "https://auth.org1.co.uk", null),
    true,
  );
});

test("sanitizePostLoginReturnTarget and resolveAdminTargetUrl support split-subdomain allowlist", () => {
  assert.equal(
    sanitizePostLoginReturnTarget("/account?tab=security", {
      currentOrigin: "https://portal.example.com",
      loginPath: "/login",
    }),
    "/account?tab=security",
  );
  assert.equal(
    sanitizePostLoginReturnTarget("/login?next=1", {
      currentOrigin: "https://portal.example.com",
      loginPath: "/login",
    }),
    "/",
  );
  assert.equal(
    sanitizePostLoginReturnTarget("https://admin.example.com/tenants?q=1", {
      currentOrigin: "https://portal.example.com",
      trustedOrigins: ["https://admin.example.com"],
      loginPath: "/login",
    }),
    "https://admin.example.com/tenants?q=1",
  );
  assert.equal(
    sanitizePostLoginReturnTarget("https://rogue.example.com/tenants", {
      currentOrigin: "https://portal.example.com",
      trustedOrigins: ["https://admin.example.com"],
      loginPath: "/login",
    }),
    "/",
  );
  assert.equal(
    resolveAdminTargetUrl("/users", {
      adminUiOrigin: "https://admin.example.com",
      currentOrigin: "https://portal.example.com",
    }),
    "https://admin.example.com/users",
  );
  assert.equal(
    resolveAdminTargetUrl("/users", {
      adminBase: "/console",
      currentOrigin: "https://auth.example.com",
    }),
    "/console/users",
  );
});

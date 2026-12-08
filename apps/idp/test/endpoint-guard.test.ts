import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { ALL_CAPABILITIES_ENABLED, buildAuthOptions } from "@idp/auth";
import { registerVerifyAndSignIn, workerFetch } from "./helpers";

describe("P1 Endpoint Guard, /admin/* Headers and Capabilities (workerd + D1)", () => {
  it("TC-P1-16: client management endpoints return 403 even when authenticated", async () => {
    const user = await registerVerifyAndSignIn(env, {
      email: "guard-user@example.com",
      password: "StrongPassword#2026!",
      name: "Guard User",
    });

    const forbiddenEndpoints: readonly [string, string][] = [
      ["POST", "/oauth2/create-client"],
      ["POST", "/oauth2/register"],
      ["POST", "/oauth2/update-client"],
      ["POST", "/oauth2/delete-client"],
      ["GET", "/oauth2/get-client"],
      ["GET", "/oauth2/get-clients"],
      ["POST", "/oauth2/client/rotate-secret"],
      ["POST", "/admin/oauth2/create-client"],
      ["GET", "/admin/oauth2/resources"],
      // 编码、大小写与双斜杠绕过变体同样必须返回 403
      ["GET", "/admin//oauth2/create-client"],
      ["GET", "/admin/OAUTH2/create-client"],
      ["GET", "/admin/oauth2%2fcreate-client"],
      ["GET", "/admin/%6fauth2/create-client"],
      ["POST", "/admin//oauth2/create-client"],
      ["POST", "/oauth2//create-client"],
      ["POST", "/OAUTH2/create-client"],
      ["POST", "/%6fauth2/create-client"],
      ["POST", "/oauth2/create-client%2f"],
    ];

    for (const [method, path] of forbiddenEndpoints) {
      const res = await workerFetch(
        env,
        path,
        {
          method,
          ...(method === "POST"
            ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }
            : {}),
        },
        user.jar,
      );
      expect(res.status, `expected 403 for ${method} ${path}`).toBe(403);
    }
  });

  it("TC-P1-17: non-allowlisted built-in and unknown paths return 404", async () => {
    const deniedPaths: readonly [string, string][] = [
      ["GET", "/ok"],
      // GET/HEAD /error 已由门户托管错误页承接返回 200 HTML，POST /error 仍由 endpoint guard 拦截为 404
      ["POST", "/error"],
      ["GET", "/token"],
      ["POST", "/delete-user"],
      ["POST", "/refresh-token"],
      ["POST", "/link-social"],
      ["POST", "/admin/arbitrary-write"],
      ["GET", "/definitely-not-allowed"],
      ["GET", "/oauth2/%E0%A4%A"],
      ["GET", "//.well-known/openid-configuration"],
    ];

    for (const [method, path] of deniedPaths) {
      const res = await workerFetch(env, path, { method });
      expect(res.status, `expected 404 for ${method} ${path}`).toBe(404);
    }
  });

  it("TC-P1-18: /admin/ and SPA routes return 200 HTML with clickjacking headers", async () => {
    for (const path of [
      "/admin",
      "/admin/",
      "/admin/tenants",
      "/admin/audit",
      "/admin/users/alice.js",
      "/admin/sites/demo.json",
    ]) {
      const res = await workerFetch(env, path, { method: "GET" });
      expect(res.status, `expected 200 for ${path}`).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("content-security-policy")).toBe("frame-ancestors 'none'");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");

      const html = await res.text();
      expect(html).toContain("Band Auth 管理平台");
    }
  });

  it("TC-P1-20: disabling multiSession returns 404 while full migration mode stays unchanged", async () => {
    const disabledEnv = { ...env, DISABLED_CAPABILITIES: "multiSession" };
    const res = await workerFetch(disabledEnv, "/multi-session/list-device-sessions", {
      method: "GET",
    });
    expect(res.status).toBe(404);

    // 默认开启时多会话插件存在，关闭时未注册；全开模式永远包含全部插件
    const partialOpts = buildAuthOptions(disabledEnv);
    const fullOpts = buildAuthOptions(disabledEnv, { capabilities: ALL_CAPABILITIES_ENABLED });
    expect((partialOpts.plugins ?? []).map((p) => p.id)).not.toContain("multi-session");
    expect((fullOpts.plugins ?? []).map((p) => p.id)).toContain("multi-session");
  });
});

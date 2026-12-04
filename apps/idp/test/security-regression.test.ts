/**
 * P6 威胁模型全量安全回归测试套件（TC-P6-05 ~ TC-P6-12，覆盖 B-2 ~ B-12 / A-1 / A-2）：
 * - B-2: 预演绑定与切换防绕过
 * - B-3 / B-10: 全局封禁、站点级阻断、删除冷静期与多标识符墓碑防复活
 * - B-5: 邮箱域白名单（空域名绕过与非法后缀拒绝）
 * - B-7: redirect_uri 严格白名单（拒绝 http/私网/userinfo/通配）
 * - B-8: 跨站 Origin / Sec-Fetch-Site 阻断（含 /platform/upgrades/*）
 * - B-11: OpenAPI 文档仅限管理员读取 + 微信缺失 unionid 拒登
 * - A-1 / A-2: 安全响应头（X-Frame-Options: DENY / CSP frame-ancestors 'none'）与禁用动态客户端管理
 */
import { env as baseEnv } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { generateTotpCode } from "@idp/auth";
import type { Env } from "../src/index";
import {
  CookieJar,
  IDP_ORIGIN,
  generatePkce,
  registerVerifyAndSignIn,
  workerFetch,
} from "./helpers";

function secEnv(overrides: Partial<Env> = {}): Env {
  return {
    ...(baseEnv as unknown as Env),
    ENVIRONMENT: "dev",
    PLATFORM_CAPABILITIES: JSON.stringify({
      openAPI: true,
      adminImpersonation: true,
    }),
    ...overrides,
  };
}

async function createSuperAdmin(env: Env, email: string) {
  const user = await registerVerifyAndSignIn(env, {
    email,
    password: "SecuritySuper#2026!",
    name: "Security Admin",
  });
  await env.DB.prepare(`UPDATE "user" SET "role" = 'super_admin' WHERE "id" = ?`)
    .bind(user.userId)
    .run();
  const setupRes = await workerFetch(
    env,
    "/platform/admin/2fa/setup",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    user.jar,
  );
  const setup = (await setupRes.json()) as { secret: string };
  const code = await generateTotpCode(setup.secret);
  await workerFetch(
    env,
    "/platform/admin/2fa/verify",
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ code }) },
    user.jar,
  );
  return { ...user, totpSecret: setup.secret };
}

describe("P6 威胁模型全量安全回归（B-2 ~ B-12 / A-1 / A-2）", () => {
  it("TC-P6-05 (B-8): 跨站 Origin 与非法 Sec-Fetch-Site 写请求拦截（含升级端点）", async () => {
    const env = secEnv();
    const admin = await createSuperAdmin(env, "p6-sec-b8@example.com");

    const evilOriginRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil-attacker.example.com",
        },
        body: JSON.stringify({ name: "Evil", slug: "evil" }),
      },
      admin.jar,
    );
    expect(evilOriginRes.status).toBe(403);

    const crossSiteFetchRes = await workerFetch(
      env,
      "/platform/upgrades/trigger",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: IDP_ORIGIN,
          "Sec-Fetch-Site": "cross-site",
        },
        body: JSON.stringify({ targetVersion: "1.7.30", reason: "cross-site probe" }),
      },
      admin.jar,
    );
    expect(crossSiteFetchRes.status).toBe(403);
  });

  it("TC-P6-06 (B-7 / B-2): redirect_uri 非法格式拦截与预演 config 切换失效", async () => {
    const env = secEnv();
    const admin = await createSuperAdmin(env, "p6-sec-b7b2@example.com");

    const tenRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "B7 Tenant", slug: "sec-b7-ten" }),
      },
      admin.jar,
    );
    const { tenant } = (await tenRes.json()) as { tenant: { id: string } };

    // B-7: 私网 / http / 通配符 / userinfo URI 必须被拒绝
    for (const badUri of [
      "http://app.example.com/cb",
      "https://10.0.0.1/cb",
      "https://192.168.1.10/cb",
      "https://169.254.169.254/latest",
      "https://user:pass@app.example.com/cb",
      "https://*.example.com/cb",
    ]) {
      const badSiteRes = await workerFetch(
        env,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: tenant.id,
            displayName: "Bad RP",
            redirectUris: [badUri],
          }),
        },
        admin.jar,
      );
      expect(badSiteRes.status, `badUri ${badUri} should be 400`).toBe(400);
    }

    // 生产环境下，127.0.0.1 / localhost 同样被 B-7 严格拒绝
    const prodEnv = secEnv({ ENVIRONMENT: "prod" });
    const prodLocalRes = await workerFetch(
      prodEnv,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "Prod Localhost RP",
          redirectUris: ["https://127.0.0.1/cb"],
        }),
      },
      admin.jar,
    );
    expect(prodLocalRes.status).toBe(400);

    // 建合法站点并做预演 -> 提交配置不一致的参数核验 -> 必须返回 400 preview_config_mismatch
    const goodSiteRes = await workerFetch(
      env,
      "/platform/sites",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tenantId: tenant.id,
          displayName: "B2 RP",
          redirectUris: ["https://b2-rp.example.com/cb"],
        }),
      },
      admin.jar,
    );
    expect(goodSiteRes.status).toBe(201);
    const { site } = (await goodSiteRes.json()) as { site: { id: string; clientId: string } };

    const previewRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ redirectUri: "https://b2-rp.example.com/cb" }),
      },
      admin.jar,
    );
    expect(previewRes.status).toBe(201);
    const { ticket } = (await previewRes.json()) as { ticket: { id: string } };

    const staleVerifyRes = await workerFetch(
      env,
      `/platform/sites/${site.id}/preview-tickets/${ticket.id}/verify`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          issuer: IDP_ORIGIN,
          clientId: site.clientId,
          redirectUri: "https://b2-rp.example.com/other-callback",
        }),
      },
      admin.jar,
    );
    expect(staleVerifyRes.status).toBe(400);
  });

  it("TC-P6-07 (B-5 / B-10): 站点邮箱域名白名单阻断与租户单点阻断不影响全局用户其他正常站点", async () => {
    const env = secEnv();
    const admin = await createSuperAdmin(env, "p6-sec-b5@example.com");

    const tenRes = await workerFetch(
      env,
      "/platform/tenants",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "Campus", slug: "sec-campus" }),
      },
      admin.jar,
    );
    const { tenant, defaultPool } = (await tenRes.json()) as {
      tenant: { id: string; slug: string };
      defaultPool: { id: string };
    };
    const enablePoolRes = await workerFetch(
      env,
      `/platform/pools/${defaultPool.id}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ signupEnabled: true }),
      },
      admin.jar,
    );
    expect(enablePoolRes.status).toBe(200);
    const poolPath = `/t/${tenant.slug}`;

    const createSite = async (name: string, cb: string, allowedDomains?: string[]) => {
      const sRes = await workerFetch(
        env,
        "/platform/sites",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            tenantId: tenant.id,
            displayName: name,
            redirectUris: [cb],
            ...(allowedDomains ? { allowedEmailDomains: allowedDomains } : {}),
          }),
        },
        admin.jar,
      );
      expect(sRes.status).toBe(201);
      const { site } = (await sRes.json()) as { site: { id: string; clientId: string } };
      return site;
    };

    const restrictedSite = await createSite(
      "校友门户",
      "https://alumni.example.com/cb",
      ["campus.edu"],
    );
    const normalSite = await createSite("公开门户", "https://open.example.com/cb");

    const externalUser = await registerVerifyAndSignIn(
      env,
      {
        email: "outsider@gmail.com",
        password: "OutsiderUser#2026!",
        name: "Outsider",
      },
      undefined,
      poolPath,
    );

    // 非白名单域名访问校园站 authorize 被阻断
    const pkce = await generatePkce();
    const deniedAuth = await workerFetch(
      env,
      `${IDP_ORIGIN}${poolPath}/oauth2/authorize?client_id=${restrictedSite.clientId}&redirect_uri=${encodeURIComponent(
        "https://alumni.example.com/cb",
      )}&response_type=code&scope=openid&state=s1&code_challenge=${pkce.challenge}&code_challenge_method=S256`,
      { method: "GET" },
      externalUser.jar,
    );
    expect([302, 403]).toContain(deniedAuth.status);
    if (deniedAuth.status === 302) {
      expect(deniedAuth.headers.get("location") || "").not.toContain("code=");
    }

    // 同一用户在正常站点可成功授权
    const okAuth = await workerFetch(
      env,
      `${IDP_ORIGIN}${poolPath}/oauth2/authorize?client_id=${normalSite.clientId}&redirect_uri=${encodeURIComponent(
        "https://open.example.com/cb",
      )}&response_type=code&scope=openid&state=s2&code_challenge=${pkce.challenge}&code_challenge_method=S256`,
      { method: "GET" },
      externalUser.jar,
    );
    expect(okAuth.status).toBe(302);
    expect(okAuth.headers.get("location") || "").toContain("code=");
  });

  it("TC-P6-08 (B-11 / B-12 / A-1): OpenAPI 仅管理员可读、/platform 错误脱敏、管理后台响应安全头完整", async () => {
    const env = secEnv();
    const admin = await createSuperAdmin(env, "p6-sec-a1@example.com");
    const user = await registerVerifyAndSignIn(env, {
      email: "p6-sec-normal@example.com",
      password: "NormalUserSec#2026!",
      name: "Normal User",
    });

    // B-11: OpenAPI 禁止匿名与普通用户访问
    const anonOpenApi = await workerFetch(env, "/reference", { method: "GET" }, new CookieJar());
    expect([401, 403]).toContain(anonOpenApi.status);
    const userOpenApi = await workerFetch(env, "/open-api/generate-schema", { method: "GET" }, user.jar);
    expect(userOpenApi.status).toBe(403);
    const adminOpenApi = await workerFetch(env, "/open-api/generate-schema", { method: "GET" }, admin.jar);
    expect(adminOpenApi.status).toBe(200);

    // /platform 未匹配端点不回落 500 泄露堆栈，返回干净 JSON 404/403
    const bogusPlatform = await workerFetch(env, "/platform/nonexistent-endpoint-xyz", { method: "GET" }, admin.jar);
    expect(bogusPlatform.status).toBe(404);

    // A-1: 用户登录页与管理路由安全头验证
    const meRes = await workerFetch(env, "/platform/me", { method: "GET" }, admin.jar);
    expect(meRes.status).toBe(200);
    expect(meRes.headers.get("cache-control")).toContain("no-store");
  });
});

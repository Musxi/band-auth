/**
 * Zeph Auth IdP — 唯一对外部署单元（P0-2）
 *
 * 暴露：
 *   /sign-in/*  /sign-up/*            Better Auth 认证端点（登录、注册、2FA、session）
 *   /oauth2/*                        OAuth 2.1 / OIDC 授权服务器（官方 oauth-provider）
 *   /.well-known/openid-configuration 等 discovery 端点
 *   /zeph/*                          自有插件治理端点（后续接入）
 *
 * 登录页与同意页是独立静态站点（apps/auth-ui），本 Worker 只做跳转，
 * 不把 React 构建产物塞进 Worker。
 */
import { createAuth, type ZephAuthEnv } from "@zeph/auth";

export interface Env extends ZephAuthEnv {
  ENVIRONMENT: "dev" | "staging" | "prod";
}

function uiBase(env: Env): string {
  return (env.AUTH_UI_ORIGIN ?? env.BETTER_AUTH_URL).replace(/\/$/, "");
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "zeph-auth-idp", env: env.ENVIRONMENT ?? "dev" });
    }

    // 登录页/同意页/账号选择页在独立站点；保留 OAuth 查询参数，选号后可继续原授权流程
    if (["/login", "/consent", "/select-account"].includes(url.pathname)) {
      return Response.redirect(`${uiBase(env)}${url.pathname}${url.search}`, 302);
    }

    if (url.pathname === "/") {
      return Response.redirect(`${uiBase(env)}/login`, 302);
    }

    // Better Auth 统一分发认证端点、/oauth2/* 与 discovery
    const auth = createAuth(env);
    return auth.handler(request);
  },
};

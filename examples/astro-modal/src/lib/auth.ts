import { createBandAuthHandlers, d1SessionStore, type BandAuthHandlers } from "@band-auth/server";
import type { AppEnv } from "./app-env.js";

const handlersByEnv = new WeakMap<AppEnv, BandAuthHandlers>();

function requireEnv(env: AppEnv, name: "APP_ORIGIN" | "OIDC_ISSUER" | "OIDC_CLIENT_ID" | "OIDC_CLIENT_SECRET" | "COOKIE_SECRET"): string {
  const value = env[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

/**
 * 每个 Worker 环境复用同一份处理器：会话持久化到 D1（`sessionStore`），
 * 不依赖内存状态，因此跨请求、跨实例与首次请求均安全。缺少 D1 绑定时直接报错，不静默降级到内存存储。
 */
export function getBandAuth(env: AppEnv): BandAuthHandlers {
  const cached = handlersByEnv.get(env);
  if (cached) return cached;
  if (!env.DB) {
    throw new Error("Missing required Cloudflare D1 binding: DB (run `wrangler d1 execute` with sdks/server/sql/session-store.sql)");
  }
  const appOrigin = requireEnv(env, "APP_ORIGIN").replace(/\/+$/u, "");
  const handlers = createBandAuthHandlers({
    issuer: requireEnv(env, "OIDC_ISSUER"),
    clientId: requireEnv(env, "OIDC_CLIENT_ID"),
    clientSecret: requireEnv(env, "OIDC_CLIENT_SECRET"),
    redirectUri: `${appOrigin}/api/auth/callback`,
    postLogoutRedirectUri: `${appOrigin}/`,
    cookieSecret: requireEnv(env, "COOKIE_SECRET"),
    basePath: "/api/auth",
    appendLoggedOutParam: true,
    slidingSession: { enabled: true },
    sessionStore: d1SessionStore(env.DB),
  });
  handlersByEnv.set(env, handlers);
  return handlers;
}

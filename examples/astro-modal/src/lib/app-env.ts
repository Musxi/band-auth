import type { D1DatabaseLike } from "@band-auth/server";

/** Cloudflare Workers 运行时绑定；生产密钥通过 `wrangler secret put` 注入，不写入配置文件。 */
export interface AppEnv {
  DB?: D1DatabaseLike;
  APP_ORIGIN?: string;
  AUTH_BASE_URL?: string;
  OIDC_ISSUER?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
  COOKIE_SECRET?: string;
}

export interface CloudflareLocals {
  runtime?: { env?: AppEnv };
  authSession?: import("@band-auth/server").ServerSessionRecord | null;
  [key: string]: unknown;
}

export interface AstroContextLike {
  request: Request;
  locals: CloudflareLocals;
  /** Astro 构建期预渲染页面没有 Workers 运行时绑定 */
  isPrerendered?: boolean;
}

function requireEnv(env: AppEnv, name: keyof AppEnv): string {
  const value = env[name];
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Missing required environment variable: ${String(name)}`);
  }
  return value.trim();
}

export function requireRuntimeEnv(context: AstroContextLike): AppEnv {
  const env = context.locals.runtime?.env;
  if (!env) {
    throw new Error("Cloudflare runtime env is unavailable; deploy with @astrojs/cloudflare or enable platformProxy in dev");
  }
  return env;
}

export function readPublicAuthEnv(env: AppEnv): { authBaseUrl: string; clientId: string; appOrigin: string } {
  return {
    authBaseUrl: requireEnv(env, "AUTH_BASE_URL").replace(/\/+$/u, ""),
    clientId: requireEnv(env, "OIDC_CLIENT_ID"),
    appOrigin: requireEnv(env, "APP_ORIGIN").replace(/\/+$/u, ""),
  };
}

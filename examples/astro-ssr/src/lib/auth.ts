import { createBandAuthHandlers, type BandAuthServerConfig } from "@band-auth/server";

function getEnv(name: string, fallback: string): string {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[name]?.trim() || fallback;
}

const appOrigin = getEnv("APP_ORIGIN", "https://app.example.com").replace(/\/+$/u, "");

export const bandAuthConfig: BandAuthServerConfig = {
  issuer: getEnv("OIDC_ISSUER", "https://auth.example.com"),
  clientId: getEnv("OIDC_CLIENT_ID", "cs_live_app_demo"),
  clientSecret: getEnv("OIDC_CLIENT_SECRET", "replace_with_client_secret"),
  redirectUri: `${appOrigin}/api/auth/callback`,
  postLogoutRedirectUri: `${appOrigin}/`,
  cookieSecret: getEnv("COOKIE_SECRET", "replace_with_32_char_hmac_secret_key"),
  basePath: "/api/auth",
  appendLoggedOutParam: true,
  slidingSession: { enabled: true },
};

/** 跨中间件与 API Route 共享的认证处理器单例，避免内存会话存储双份隔离 */
export const bandAuth = createBandAuthHandlers(bandAuthConfig);

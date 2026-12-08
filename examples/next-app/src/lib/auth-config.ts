import type { BandAuthServerConfig } from "@band-auth/server";

function readEnv(key: string, fallback: string): string {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.[key]?.trim() || fallback;
}

export function getCookieSecret(): string {
  return readEnv("COOKIE_SECRET", "replace_with_32_char_hmac_secret_key");
}

export function getAuthTargetUrl(): string {
  return readEnv("OIDC_ISSUER", "https://auth.example.com");
}

export function getBandAuthConfig(): BandAuthServerConfig {
  const origin = readEnv("APP_ORIGIN", "https://app.example.com").replace(/\/+$/u, "");
  return {
    issuer: getAuthTargetUrl(),
    clientId: readEnv("OIDC_CLIENT_ID", "cs_live_app_demo"),
    clientSecret: readEnv("OIDC_CLIENT_SECRET", "replace_with_client_secret"),
    redirectUri: `${origin}/api/auth/callback`,
    postLogoutRedirectUri: `${origin}/`,
    cookieSecret: getCookieSecret(),
    basePath: "/api/auth",
    appendLoggedOutParam: true,
    slidingSession: { enabled: true },
  };
}

export interface PublicAuthConfig {
  authBaseUrl: string;
  clientId: string;
  bffBasePath: string;
}

/** 静态站点在构建期读取公开认证配置；不含任何密钥。 */
export function readPublicAuthConfig(env: Record<string, string | undefined>): PublicAuthConfig {
  return {
    authBaseUrl: (env.PUBLIC_AUTH_BASE_URL ?? "").trim().replace(/\/+$/u, ""),
    clientId: (env.PUBLIC_OIDC_CLIENT_ID ?? "").trim(),
    bffBasePath: (env.PUBLIC_BFF_BASE_PATH ?? "/api/auth").trim() || "/api/auth",
  };
}

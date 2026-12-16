/**
 * @band-auth/oidc-client — TypeScript 类型声明。
 */

export interface OidcClientConfig {
  issuer: string;
  /** 仅本地开发/测试：允许 http://localhost / 127.0.0.1 / [::1] issuer，默认 false */
  allowInsecureIssuer?: boolean;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  scope?: string;
  fetch?: typeof fetch;
}

export interface IdTokenClaims {
  iss: string;
  aud: string | string[];
  azp?: string;
  sub: string;
  sid?: string;
  nonce?: string;
  exp: number;
  iat: number;
  email?: string;
  email_verified?: boolean;
  name?: string;
  picture?: string;
  [key: string]: unknown;
}

export interface LogoutTokenClaims {
  iss: string;
  aud: string | string[];
  sub?: string;
  sid?: string;
  jti: string;
  iat: number;
  exp: number;
  events: Record<string, unknown>;
  [key: string]: unknown;
}

export class OidcClientError extends Error {
  readonly code: string;
  constructor(code: string, message: string);
}

export function randomToken(bytes?: number): string;
export function createCodeChallenge(verifier: string): Promise<string>;
export function createPkcePair(): Promise<{ verifier: string; challenge: string }>;

export function buildAuthorizationUrl(
  config: OidcClientConfig,
  options: {
    state: string;
    nonce: string;
    codeChallenge: string;
    prompt?: string;
    loginHint?: string;
    acrValues?: string;
  },
): string;

export function buildEndSessionUrl(
  config: OidcClientConfig,
  options?: {
    idTokenHint?: string;
    postLogoutRedirectUri?: string;
    state?: string;
  },
): string;

export function discover(config: OidcClientConfig): Promise<Record<string, unknown>>;

/**
 * 用授权码换票。
 * 注意：`claims` 仅为 `id_token` Payload 的未验签解码结果，使用前必须调用 `verifyIdToken()` 验证签名与声明。
 */
export function exchangeCode(
  config: OidcClientConfig,
  options: { code: string; codeVerifier: string },
): Promise<{
  accessToken: string;
  idToken: string;
  tokenType: string;
  expiresIn?: number;
  scope?: string;
  /** 未验签解码的 ID Token 载荷（使用前务必调用 verifyIdToken 完成验签与防重放校验） */
  claims: IdTokenClaims;
}>;

/** 用 access_token 拉取 UserInfo 端点，返回标准 OIDC profile claims（email/name/picture 等）。 */
export function fetchUserInfo(
  config: OidcClientConfig,
  accessToken: string,
): Promise<Record<string, unknown> & { sub: string }>;

export class JwksCache {
  constructor(options?: {
    ttlMs?: number;
    refreshCooldownMs?: number;
    maxKeys?: number;
    fetchImpl?: typeof fetch;
  });
  get(issuer: string, options?: { force?: boolean }): Promise<{ keys: JsonWebKey[] }>;
  findKey(issuer: string, kid: string, expectedAlg: string): Promise<CryptoKey>;
}

export function verifyIdToken(
  token: string,
  options: {
    issuer: string;
    allowInsecureIssuer?: boolean;
    clientId: string;
    nonce?: string;
    jwks?: { keys: JsonWebKey[] } | JwksCache;
    clockToleranceSec?: number;
  },
): Promise<IdTokenClaims>;

export function verifyLogoutToken(
  token: string,
  options: {
    issuer: string;
    allowInsecureIssuer?: boolean;
    clientId: string;
    jwks?: { keys: JsonWebKey[] } | JwksCache;
    clockToleranceSec?: number;
    maxAgeSec?: number;
  },
): Promise<LogoutTokenClaims>;

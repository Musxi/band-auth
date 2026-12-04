/**
 * @band-auth/oidc-client — TypeScript 类型声明。
 */

export interface OidcClientConfig {
  issuer: string;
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

export function exchangeCode(
  config: OidcClientConfig,
  options: { code: string; codeVerifier: string },
): Promise<{
  accessToken: string;
  idToken: string;
  tokenType: string;
  expiresIn?: number;
  scope?: string;
  claims: IdTokenClaims;
}>;

export class JwksCache {
  constructor(options?: {
    ttlMs?: number;
    refreshCooldownMs?: number;
    fetchImpl?: typeof fetch;
  });
  get(issuer: string, options?: { force?: boolean }): Promise<{ keys: JsonWebKey[] }>;
  findKey(issuer: string, kid: string, expectedAlg: string): Promise<CryptoKey>;
}

export function verifyIdToken(
  token: string,
  options: {
    issuer: string;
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
    clientId: string;
    jwks?: { keys: JsonWebKey[] } | JwksCache;
    clockToleranceSec?: number;
    maxAgeSec?: number;
  },
): Promise<LogoutTokenClaims>;

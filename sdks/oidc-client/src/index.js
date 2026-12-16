/**
 * @band-auth/oidc-client — 标准轻量 OIDC 客户端开发包。
 *
 * 设计约束（与平台实现一致，见 docs/TENANT-INTEGRATION-v1.md）：
 * - 授权码 + PKCE(S256)，不处理 refresh_token（平台不签发）
 * - confidential client，token 端点用 client_secret_basic（RFC 6749 §2.3.1 URL 编码）
 * - ID Token 与 Logout Token 支持平台默认 EdDSA(Ed25519) 及 RS256 / ES256，严格绑定 JWK kty/crv/alg，拒绝 alg=none
 * - JWKS 强制刷新带冷却窗口（默认 30s），防止伪造随机 kid 触发出站放大（B-9）
 * - Back-Channel Logout 令牌：typ=logout+jwt、必含 events、不得含 nonce、必须带 jti、exp-iat 受限
 *
 * 零运行时依赖；WebCrypto 与 fetch 由运行环境提供（Node 18+、现代浏览器、Workers）。
 */

const DEFAULT_SCOPE = "openid profile email";
const CLOCK_TOLERANCE_SEC = 60;
const DEFAULT_LOGOUT_MAX_AGE_SEC = 120;
const DEFAULT_JWKS_REFRESH_COOLDOWN_MS = 30_000;
const BACKCHANNEL_EVENT = "http://schemas.openid.net/event/backchannel-logout";
const SUPPORTED_ALGS = new Set(["EdDSA", "RS256", "ES256"]);

/** SDK 统一错误类型，code 用于区分失败原因。 */
export class OidcClientError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "OidcClientError";
    this.code = code;
  }
}

// ---------------------------------------------------------------- 编码工具

function toBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

function fromBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/u.test(value)) {
    throw new OidcClientError("invalid_signature", "Base64URL 编码格式无效");
  }
  try {
    const padded = value.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(padded.padEnd(padded.length + ((4 - (padded.length % 4)) % 4), "="));
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    throw new OidcClientError("invalid_signature", "Base64URL 解码失败");
  }
}

function decodeJsonSegment(segment, label) {
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64Url(segment)));
  } catch {
    throw new OidcClientError("invalid_token", `${label} 不是合法的 Base64URL JSON`);
  }
}

function encodeBasicCredentials(clientId, clientSecret) {
  return btoa(`${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`);
}

function isRedirectStatus(status) {
  return status >= 300 && status < 400;
}

/** 生成 URL 安全的随机串，默认 32 字节（43 字符）。 */
export function randomToken(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return toBase64Url(buffer);
}

/** 计算 PKCE code_challenge = BASE64URL(SHA256(ascii(verifier)))。 */
export async function createCodeChallenge(verifier) {
  if (typeof verifier !== "string" || verifier.length < 43 || verifier.length > 128) {
    throw new OidcClientError("invalid_pkce", "code_verifier 长度需在 43~128 之间");
  }
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return toBase64Url(new Uint8Array(digest));
}

/** 生成 verifier / challenge 对，verifier 用后即弃，不要落库。 */
export async function createPkcePair() {
  const verifier = randomToken(32);
  return { verifier, challenge: await createCodeChallenge(verifier) };
}

function isLoopbackHttpIssuer(issuer) {
  if (typeof issuer !== "string" || !/^http:\/\//u.test(issuer)) return false;
  try {
    const url = new URL(issuer);
    return (
      url.protocol === "http:" &&
      (url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]")
    );
  } catch {
    return false;
  }
}

function normalizeIssuer(issuer, allowInsecureIssuer = false) {
  const httpsOk = typeof issuer === "string" && /^https:\/\//u.test(issuer);
  if (!httpsOk && !(allowInsecureIssuer === true && isLoopbackHttpIssuer(issuer))) {
    throw new OidcClientError("invalid_config", "issuer 必须是 https 绝对地址");
  }
  return issuer.replace(/\/+$/u, "");
}

function requireConfig(config) {
  if (!config || typeof config !== "object") {
    throw new OidcClientError("invalid_config", "缺少配置对象");
  }
  const issuer = normalizeIssuer(config.issuer, config.allowInsecureIssuer === true);
  if (!config.clientId) throw new OidcClientError("invalid_config", "缺少 clientId");
  let redirect;
  try {
    redirect = new URL(config.redirectUri);
  } catch {
    throw new OidcClientError("invalid_config", "redirectUri 不是合法 URL");
  }
  if (redirect.hash) throw new OidcClientError("invalid_config", "redirectUri 不能带 fragment");
  return {
    issuer,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: redirect.href,
    scope: config.scope || DEFAULT_SCOPE,
    fetchImpl: config.fetch || globalThis.fetch,
    allowInsecureIssuer: config.allowInsecureIssuer === true,
  };
}

// ---------------------------------------------------------------- 授权

/**
 * 拼接授权地址。state / nonce 由调用方生成并自行保存（建议进一次性会话表）。
 * @returns {string}
 */
export function buildAuthorizationUrl(config, options = {}) {
  const cfg = requireConfig(config);
  const { state, nonce, codeChallenge, prompt, loginHint, acrValues } = options;
  if (!state) throw new OidcClientError("invalid_request", "缺少 state");
  if (!nonce) throw new OidcClientError("invalid_request", "缺少 nonce");
  if (!codeChallenge) throw new OidcClientError("invalid_request", "缺少 codeChallenge");

  const url = new URL(`${cfg.issuer}/oauth2/authorize`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("scope", cfg.scope);
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  if (prompt) url.searchParams.set("prompt", prompt);
  if (loginHint) url.searchParams.set("login_hint", loginHint);
  if (acrValues) url.searchParams.set("acr_values", acrValues);
  return url.toString();
}

/** 结束会话地址（RP-initiated logout）。 */
export function buildEndSessionUrl(config, options = {}) {
  const cfg = requireConfig(config);
  const url = new URL(`${cfg.issuer}/oauth2/end-session`);
  if (options.idTokenHint) url.searchParams.set("id_token_hint", options.idTokenHint);
  if (options.postLogoutRedirectUri) {
    url.searchParams.set("post_logout_redirect_uri", options.postLogoutRedirectUri);
  }
  if (options.state) url.searchParams.set("state", options.state);
  return url.toString();
}

/** 读取 discovery 文档（禁止跟随 3xx 重定向）。 */
export async function discover(config) {
  const cfg = requireConfig(config);
  const response = await cfg.fetchImpl(`${cfg.issuer}/.well-known/openid-configuration`, {
    headers: { accept: "application/json" },
    redirect: "manual",
  });
  if (isRedirectStatus(response.status) || !response.ok) {
    throw new OidcClientError("discovery_failed", `discovery 返回 ${response.status}`);
  }
  const document = await response.json();
  if (normalizeIssuer(document.issuer, cfg.allowInsecureIssuer) !== cfg.issuer) {
    throw new OidcClientError("discovery_failed", "discovery 的 issuer 与配置不一致");
  }
  return document;
}

/**
 * 用授权码换票。返回 { accessToken, idToken, tokenType, expiresIn, claims }。
 * 注意：返回的 claims 仅做 Base64URL 解码尚未验签，业务使用前必须调用 verifyIdToken()。
 * 平台不签发 refresh_token，因此这里不会返回 refreshToken。
 */
export async function exchangeCode(config, options = {}) {
  const cfg = requireConfig(config);
  const { code, codeVerifier } = options;
  if (!code) throw new OidcClientError("invalid_request", "缺少 code");
  if (!codeVerifier) throw new OidcClientError("invalid_request", "缺少 codeVerifier");
  if (!cfg.clientSecret) {
    throw new OidcClientError("invalid_config", "confidential client 需要 clientSecret");
  }

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: cfg.redirectUri,
    code_verifier: codeVerifier,
    client_id: cfg.clientId,
  });

  const response = await cfg.fetchImpl(`${cfg.issuer}/oauth2/token`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      authorization: `Basic ${encodeBasicCredentials(cfg.clientId, cfg.clientSecret)}`,
    },
    body: body.toString(),
  });

  if (isRedirectStatus(response.status)) {
    throw new OidcClientError("token_request_failed", `token 端点异常重定向 (${response.status})`);
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new OidcClientError(
      payload.error || "token_request_failed",
      payload.error_description || `token 端点返回 ${response.status}`,
    );
  }
  if (!payload.id_token) {
    throw new OidcClientError("token_request_failed", "响应缺少 id_token");
  }
  return {
    accessToken: payload.access_token,
    idToken: payload.id_token,
    tokenType: payload.token_type || "Bearer",
    expiresIn: payload.expires_in,
    scope: payload.scope,
    claims: decodeJsonSegment(payload.id_token.split(".")[1] || "", "id_token"),
  };
}

// ---------------------------------------------------------------- UserInfo

/**
 * 用 access_token 拉取 UserInfo 端点，返回标准 OIDC profile claims。
 * 平台 ID token 仅含 sub/sid/nonce 等认证声明，email/name/picture 由此端点补充。
 */
export async function fetchUserInfo(config, accessToken) {
  const cfg = requireConfig(config);
  if (!accessToken) throw new OidcClientError("invalid_request", "缺少 accessToken");
  const response = await cfg.fetchImpl(`${cfg.issuer}/oauth2/userinfo`, {
    headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
    redirect: "manual",
  });
  if (isRedirectStatus(response.status) || !response.ok) {
    throw new OidcClientError("userinfo_failed", `UserInfo 端点返回 ${response.status}`);
  }
  const payload = await response.json();
  if (!payload || typeof payload !== "object" || typeof payload.sub !== "string") {
    throw new OidcClientError("userinfo_failed", "UserInfo 响应缺少 sub");
  }
  return payload;
}

// ---------------------------------------------------------------- JWKS

function resolveVerifyParams(alg) {
  if (alg === "EdDSA") return { name: "Ed25519" };
  if (alg === "RS256") return "RSASSA-PKCS1-v1_5";
  if (alg === "ES256") return { name: "ECDSA", hash: "SHA-256" };
  throw new OidcClientError("unsupported_alg", `仅支持 EdDSA/RS256/ES256，收到 ${alg}`);
}

async function importVerifyKey(jwk, expectedAlg) {
  if (!jwk || typeof jwk !== "object") {
    throw new OidcClientError("invalid_jwk", "JWK 格式无效");
  }
  if (jwk.alg !== undefined && jwk.alg !== expectedAlg) {
    throw new OidcClientError(
      "alg_mismatch",
      `JWT alg=${expectedAlg} 与 JWK alg=${jwk.alg} 不一致`,
    );
  }

  if (expectedAlg === "EdDSA") {
    if (jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string") {
      throw new OidcClientError("alg_mismatch", "EdDSA 要求 JWK 为 OKP/Ed25519");
    }
    return crypto.subtle.importKey(
      "jwk",
      { kty: "OKP", crv: "Ed25519", x: jwk.x, ext: true },
      { name: "Ed25519" },
      false,
      ["verify"],
    );
  }

  if (expectedAlg === "RS256") {
    if (jwk.kty !== "RSA" || typeof jwk.n !== "string" || typeof jwk.e !== "string") {
      throw new OidcClientError("alg_mismatch", "RS256 要求 JWK 为 RSA 公钥");
    }
    return crypto.subtle.importKey(
      "jwk",
      { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
  }

  if (expectedAlg === "ES256") {
    if (
      jwk.kty !== "EC" ||
      jwk.crv !== "P-256" ||
      typeof jwk.x !== "string" ||
      typeof jwk.y !== "string"
    ) {
      throw new OidcClientError("alg_mismatch", "ES256 要求 JWK 为 EC/P-256 公钥");
    }
    return crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y, ext: true },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
  }

  throw new OidcClientError("unsupported_alg", `仅支持 EdDSA/RS256/ES256，收到 ${expectedAlg}`);
}

const MAX_CACHED_KEYS = 64;

/**
 * 按 issuer 缓存 JWKS，kid 未命中时在冷却窗口外强制刷新一次（应对密钥轮换，同时防御随机 kid 放大攻击）。
 */
export class JwksCache {
  constructor({
    ttlMs = 300_000,
    refreshCooldownMs = DEFAULT_JWKS_REFRESH_COOLDOWN_MS,
    maxKeys = MAX_CACHED_KEYS,
    fetchImpl,
  } = {}) {
    this.ttlMs = ttlMs;
    this.refreshCooldownMs = refreshCooldownMs;
    this.maxKeys = maxKeys;
    this.fetchImpl = fetchImpl || globalThis.fetch;
    this.entries = new Map();
    this.keys = new Map();
  }

  async get(issuer, { force = false } = {}) {
    const now = Date.now();
    const cached = this.entries.get(issuer);
    if (!force && cached && cached.expiresAt > now) return cached.jwks;
    if (
      force &&
      cached &&
      this.refreshCooldownMs > 0 &&
      now - cached.fetchedAt < this.refreshCooldownMs
    ) {
      return cached.jwks;
    }

    const response = await this.fetchImpl(`${issuer}/jwks`, {
      headers: { accept: "application/json" },
      redirect: "manual",
    });
    if (isRedirectStatus(response.status) || !response.ok) {
      throw new OidcClientError("jwks_failed", `JWKS 返回 ${response.status}`);
    }
    const jwks = await response.json();
    const fetchedAt = Date.now();
    this.entries.set(issuer, { jwks, fetchedAt, expiresAt: fetchedAt + this.ttlMs });
    // 刷新 JWKS 时清理该 issuer 对应的旧公钥缓存，防止滞留失效密钥
    const keyPrefix = `${issuer}#`;
    for (const k of this.keys.keys()) {
      if (k.startsWith(keyPrefix)) this.keys.delete(k);
    }
    return jwks;
  }

  async findKey(issuer, kid, expectedAlg) {
    const pick = (jwks) =>
      jwks.keys?.find((key) => key.kid === kid && (key.use === undefined || key.use === "sig"));
    const now = Date.now();
    const cachedEntry = this.entries.get(issuer);
    const hadFreshCache = Boolean(cachedEntry && cachedEntry.expiresAt > now);
    let jwk = pick(await this.get(issuer));
    if (!jwk && hadFreshCache) {
      jwk = pick(await this.get(issuer, { force: true }));
    }
    if (!jwk) throw new OidcClientError("unknown_kid", `JWKS 中找不到 kid=${kid}`);
    const cacheKey = `${issuer}#${kid}#${expectedAlg}`;
    const cachedKey = this.keys.get(cacheKey);
    if (cachedKey && cachedKey.expiresAt > now) {
      return cachedKey.key;
    }
    const imported = await importVerifyKey(jwk, expectedAlg);
    // 清理过期与超容条目，防止 keys Map 无限增长
    for (const [k, v] of this.keys) {
      if (v.expiresAt <= now) this.keys.delete(k);
    }
    if (this.keys.size >= this.maxKeys) {
      const oldest = this.keys.keys().next().value;
      if (oldest !== undefined) this.keys.delete(oldest);
    }
    this.keys.set(cacheKey, { key: imported, expiresAt: now + this.ttlMs });
    return imported;
  }
}

async function resolveVerifyKey(issuer, kid, expectedAlg, jwksOrCache) {
  if (jwksOrCache instanceof JwksCache) {
    return jwksOrCache.findKey(issuer, kid, expectedAlg);
  }
  const jwk = jwksOrCache?.keys?.find(
    (key) => key.kid === kid && (key.use === undefined || key.use === "sig"),
  );
  if (!jwk) throw new OidcClientError("unknown_kid", `JWKS 中找不到 kid=${kid}`);
  return importVerifyKey(jwk, expectedAlg);
}

async function verifySignature(token, issuer, jwksOrCache) {
  if (typeof token !== "string") {
    throw new OidcClientError("invalid_token", "JWT 必须是字符串");
  }
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new OidcClientError("invalid_token", "JWT 结构不完整");
  }
  const [headerSegment, payloadSegment, signatureSegment] = parts;
  const header = decodeJsonSegment(headerSegment, "JWT header");
  if (typeof header.alg !== "string" || !SUPPORTED_ALGS.has(header.alg)) {
    throw new OidcClientError(
      "unsupported_alg",
      `仅支持 EdDSA/RS256/ES256，收到 ${String(header.alg)}`,
    );
  }
  if (!header.kid) throw new OidcClientError("invalid_token", "JWT header 缺少 kid");

  const signatureBytes = fromBase64Url(signatureSegment);
  if (header.alg === "ES256" && signatureBytes.byteLength !== 64) {
    throw new OidcClientError("invalid_signature", "ES256 签名长度必须为 64 字节");
  }

  const key = await resolveVerifyKey(issuer, header.kid, header.alg, jwksOrCache);
  const valid = await crypto.subtle.verify(
    resolveVerifyParams(header.alg),
    key,
    signatureBytes,
    new TextEncoder().encode(`${headerSegment}.${payloadSegment}`),
  );
  if (!valid) throw new OidcClientError("invalid_signature", "JWT 签名校验失败");
  return { header, payload: decodeJsonSegment(payloadSegment, "JWT payload") };
}

function audienceMatches(aud, clientId) {
  if (Array.isArray(aud)) return aud.includes(clientId);
  return aud === clientId;
}

/**
 * 校验 ID Token。
 * @param {string} token
 * @param {{issuer: string, clientId: string, nonce?: string, jwks?: object|JwksCache, clockToleranceSec?: number}} options
 */
export async function verifyIdToken(token, options = {}) {
  const allowInsecureIssuer = options.allowInsecureIssuer === true;
  const issuer = normalizeIssuer(options.issuer, allowInsecureIssuer);
  const tolerance = options.clockToleranceSec ?? CLOCK_TOLERANCE_SEC;
  if (!options.clientId) throw new OidcClientError("invalid_config", "缺少 clientId");
  const { payload } = await verifySignature(token, issuer, options.jwks);

  if (
    typeof payload.iss !== "string" ||
    (!/^https:\/\//u.test(payload.iss) && !(allowInsecureIssuer && isLoopbackHttpIssuer(payload.iss))) ||
    normalizeIssuer(payload.iss, allowInsecureIssuer) !== issuer
  ) {
    throw new OidcClientError("invalid_issuer", "ID Token 的 iss 与配置不一致");
  }
  if (!audienceMatches(payload.aud, options.clientId)) {
    throw new OidcClientError("invalid_audience", "ID Token 的 aud 不包含当前 client");
  }
  if (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== options.clientId) {
    throw new OidcClientError("invalid_azp", "多 aud 时 azp 必须等于当前 client");
  }
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp + tolerance < now) {
    throw new OidcClientError("token_expired", "ID Token 已过期");
  }
  if (typeof payload.iat !== "number" || payload.iat - tolerance > now) {
    throw new OidcClientError("invalid_iat", "ID Token 的 iat 在未来");
  }
  if (options.nonce !== undefined && payload.nonce !== options.nonce) {
    throw new OidcClientError("invalid_nonce", "ID Token 的 nonce 不匹配");
  }
  if (!payload.sub) throw new OidcClientError("invalid_subject", "ID Token 缺少 sub");
  return payload;
}

/**
 * 校验 Back-Channel Logout 令牌（OIDC Back-Channel Logout 1.0）。
 * 校验通过后调用方应按 sid（仅该会话）或 sub（全部会话）删除本地会话。
 */
export async function verifyLogoutToken(token, options = {}) {
  const allowInsecureIssuer = options.allowInsecureIssuer === true;
  const issuer = normalizeIssuer(options.issuer, allowInsecureIssuer);
  const tolerance = options.clockToleranceSec ?? CLOCK_TOLERANCE_SEC;
  const maxAgeSec = options.maxAgeSec ?? DEFAULT_LOGOUT_MAX_AGE_SEC;
  if (!options.clientId) throw new OidcClientError("invalid_config", "缺少 clientId");
  if (typeof token !== "string") {
    throw new OidcClientError("invalid_token", "logout_token 必须是字符串");
  }

  const [headerSegment] = token.split(".");
  const header = decodeJsonSegment(headerSegment || "", "logout token header");
  if (header.typ !== "logout+jwt") {
    throw new OidcClientError("invalid_logout_token", "typ 必须为 logout+jwt");
  }
  const { payload } = await verifySignature(token, issuer, options.jwks);

  if (
    typeof payload.iss !== "string" ||
    (!/^https:\/\//u.test(payload.iss) && !(allowInsecureIssuer && isLoopbackHttpIssuer(payload.iss))) ||
    normalizeIssuer(payload.iss, allowInsecureIssuer) !== issuer
  ) {
    throw new OidcClientError("invalid_issuer", "logout_token 的 iss 不匹配");
  }
  if (!audienceMatches(payload.aud, options.clientId)) {
    throw new OidcClientError("invalid_audience", "logout_token 的 aud 不匹配");
  }
  if (!payload.events || typeof payload.events[BACKCHANNEL_EVENT] !== "object" || payload.events[BACKCHANNEL_EVENT] === null) {
    throw new OidcClientError("invalid_logout_token", "events 缺少 backchannel-logout");
  }
  if (payload.nonce !== undefined) {
    throw new OidcClientError("invalid_logout_token", "logout_token 不得包含 nonce");
  }
  if (typeof payload.jti !== "string" || !payload.jti) {
    throw new OidcClientError("invalid_logout_token", "logout_token 缺少 jti");
  }
  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp + tolerance < now) {
    throw new OidcClientError("token_expired", "logout_token 已过期");
  }
  if (typeof payload.iat !== "number" || payload.iat - tolerance > now) {
    throw new OidcClientError("invalid_iat", "logout_token 的 iat 在未来");
  }
  if (payload.exp < payload.iat || payload.exp - payload.iat > maxAgeSec + tolerance) {
    throw new OidcClientError(
      "invalid_logout_token",
      `logout_token 有效期异常（exp - iat 不得超过 ${maxAgeSec} 秒）`,
    );
  }
  if (!payload.sub && !payload.sid) {
    throw new OidcClientError("invalid_logout_token", "logout_token 必须带 sub 或 sid");
  }
  return payload;
}

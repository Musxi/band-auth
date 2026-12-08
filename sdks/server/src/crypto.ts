/** @band-auth/server — 编码、Cookie 签名/加密、代理安全与错误工具 */

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/u;
const MIN_COOKIE_SECRET_LENGTH = 32;

export class BandAuthServerError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status = 400) {
    super(message);
    this.name = "BandAuthServerError";
    this.code = code;
    this.status = status;
  }
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function fromBase64(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/u, "");
}

export function fromBase64Url(input: string): Uint8Array<ArrayBuffer> {
  const b64 = input.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64.padEnd(b64.length + ((4 - (b64.length % 4)) % 4), "=");
  return fromBase64(padded);
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/** 校验 cookieSecret 至少 32 字符 */
export function assertCookieSecret(secret: string): void {
  if (!secret || secret.length < MIN_COOKIE_SECRET_LENGTH) {
    throw new BandAuthServerError("invalid_config", "cookieSecret 至少需要 32 个字符", 500);
  }
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  assertCookieSecret(secret);
  return crypto.subtle.importKey(
    "raw",
    textEncoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function deriveAesGcmKey(secret: string, purpose: string): Promise<CryptoKey> {
  assertCookieSecret(secret);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    textEncoder.encode(`band-auth:aes-256-gcm:${purpose}:${secret}`),
  );
  return crypto.subtle.importKey("raw", digest, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
}

/** 签名载荷（带用途域分离） */
export async function signCookiePayload(
  payload: string,
  secret: string,
  purpose = "session",
): Promise<string> {
  const key = await importHmacKey(secret);
  const payloadB64 = toBase64Url(textEncoder.encode(payload));
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, textEncoder.encode(`${purpose}:${payloadB64}`)),
  );
  return `${payloadB64}.${toBase64Url(sig)}`;
}

/** 验签并还原载荷 */
export async function verifyCookiePayload(
  signed: string,
  secret: string,
  purpose = "session",
): Promise<string | null> {
  const parts = signed.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64 || !BASE64URL_RE.test(payloadB64) || !BASE64URL_RE.test(sigB64)) {
    return null;
  }

  try {
    const key = await importHmacKey(secret);
    const expectedSig = new Uint8Array(
      await crypto.subtle.sign("HMAC", key, textEncoder.encode(`${purpose}:${payloadB64}`)),
    );
    const actualSig = fromBase64Url(sigB64);
    if (!constantTimeEqualBytes(expectedSig, actualSig)) {
      return null;
    }
    return textDecoder.decode(fromBase64Url(payloadB64));
  } catch {
    return null;
  }
}

/** AES-256-GCM 加密敏感 Cookie 载荷 */
export async function encryptCookiePayload(
  plaintext: string,
  secret: string,
  purpose = "pending",
): Promise<string> {
  const key = await deriveAesGcmKey(secret, purpose);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: textEncoder.encode(purpose) },
      key,
      textEncoder.encode(plaintext),
    ),
  );
  return `v1.${toBase64Url(iv)}.${toBase64Url(encrypted)}`;
}

/** 解密并校验 AES-256-GCM 载荷 */
export async function decryptCookiePayload(
  token: string,
  secret: string,
  purpose = "pending",
): Promise<string | null> {
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return null;
  const [, ivB64, cipherB64] = parts;
  if (!ivB64 || !cipherB64 || !BASE64URL_RE.test(ivB64) || !BASE64URL_RE.test(cipherB64)) {
    return null;
  }

  try {
    const iv = fromBase64Url(ivB64);
    if (iv.byteLength !== 12) return null;
    const key = await deriveAesGcmKey(secret, purpose);
    const decrypted = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv, additionalData: textEncoder.encode(purpose) },
      key,
      fromBase64Url(cipherB64),
    );
    return textDecoder.decode(new Uint8Array(decrypted));
  } catch {
    return null;
  }
}

/** 序列化带 exp 的会话载荷 */
export function serializeSessionCookiePayload(sessionId: string, expiresAtMs: number): string {
  return JSON.stringify({ sid: sessionId, exp: expiresAtMs });
}

/** 解析带 exp 的会话载荷 */
export function parseSessionCookiePayload(raw: string): { sid: string; exp: number } | null {
  try {
    const parsed = JSON.parse(raw) as { sid?: unknown; exp?: unknown };
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.sid === "string" &&
      parsed.sid.length > 0 &&
      typeof parsed.exp === "number" &&
      Number.isFinite(parsed.exp)
    ) {
      return { sid: parsed.sid, exp: parsed.exp };
    }
    return null;
  } catch {
    return null;
  }
}

export function parseCookies(cookieHeader: string | null | undefined): Map<string, string> {
  const map = new Map<string, string>();
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const name = part.slice(0, eq).trim();
    const rawVal = part.slice(eq + 1).trim();
    if (!name) continue;
    try {
      map.set(name, decodeURIComponent(rawVal));
    } catch {
      map.set(name, rawVal);
    }
  }
  return map;
}

export interface CookieOptions {
  maxAge?: number;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "Lax" | "Strict" | "None";
}

export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const sameSite = options.sameSite ?? "Lax";
  const secure = Boolean(options.secure) || sameSite === "None";
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path ?? "/"}`);
  if (options.maxAge !== undefined) {
    parts.push(`Max-Age=${Math.max(0, Math.floor(options.maxAge))}`);
  }
  if (options.httpOnly !== false) {
    parts.push("HttpOnly");
  }
  if (secure) {
    parts.push("Secure");
  }
  parts.push(`SameSite=${sameSite}`);
  return parts.join("; ");
}

/** 编码 RFC 6749 §2.3.1 Basic Auth 头 */
export function encodeBasicAuthHeader(clientId: string, clientSecret: string): string {
  const raw = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
  return `Basic ${toBase64(textEncoder.encode(raw))}`;
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/u, "");
}

export function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      ...extraHeaders,
    },
  });
}

export interface SafeProxyTargetOptions {
  /** 本地挂载前缀（如 `/api/auth`），匹配时自动剥离该前缀 */
  prefix?: string;
  /** 允许转发的相对路径前缀白名单（剥离 prefix 后匹配） */
  allowedPathPrefixes?: readonly string[];
}

export interface ProxyRequestHeadersOptions {
  /** 是否重写 Origin 头为指定目标源 */
  rewriteOrigin?: string;
  /** 由服务端无条件覆盖的额外请求头 */
  extraHeaders?: Record<string, string>;
  /** 仅用于本地非 HTTPS Loopback 开发还原 `__Secure-` / `__Host-` 前缀，默认 false */
  allowInsecureLocalhostPrefixRewrite?: boolean;
}

export interface RewriteSetCookieOptions {
  /** 归一化后的 Cookie Path，默认 `/` */
  cookiePath?: string;
  /** 当前请求 Host（用于校验是否确属 Loopback） */
  host?: string;
  /** 仅在明确开启且 Host 确属 Loopback 且 `!isHttps` 时重写 `__Secure-` / `__Host-` 前缀，默认 false */
  allowInsecureLocalhostPrefixRewrite?: boolean;
}

const COOKIE_PREFIX_MAP = [
  ["__Secure-", "__ba_dev_sec_"],
  ["__Host-", "__ba_dev_host_"],
] as const;

const isLoopbackHost = (h?: string) =>
  /^(?:localhost|127\.0\.0\.1|\[::1\]|::1)(?::\d+)?$/i.test(h?.trim() ?? "");

const hasProtectedPrefix = (n: string) =>
  n.startsWith("__Secure-") || n.startsWith("__Host-");

const HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "te",
  "upgrade",
  "proxy-authorization",
  "proxy-connection",
  "trailer",
  "host",
  "content-length",
  "x-real-ip",
  "cf-connecting-ip",
  "true-client-ip",
  "forwarded",
]);

const UNSAFE_PATH_RE = /\.\.|\\|%2e|%5c|%2f|%25|[\x00-\x1f\x7f]/iu;
const CTRL_RE = /[\x00-\x1f\x7f]/u;

function matchPathPrefix(path: string, prefixes: readonly string[]): boolean {
  for (const raw of prefixes) {
    const clean = raw.trim();
    if (!clean) continue;
    const prefix = clean.startsWith("/") ? clean : `/${clean}`;
    if (prefix === "/") return true;
    const noTrail = prefix.replace(/\/+$/u, "");
    if (path === noTrail || path.startsWith(`${noTrail}/`)) return true;
  }
  return false;
}

/** 校验代理目标与路径，防穿越与跨池逃逸 */
export function buildSafeProxyTarget(
  targetBaseUrl: string,
  forwardPath: string,
  search = "",
  options: SafeProxyTargetOptions = {},
): URL {
  let base: URL;
  try {
    base = new URL(targetBaseUrl.trim());
  } catch {
    throw new BandAuthServerError("invalid_proxy_target", "代理目标地址格式无效", 400);
  }
  if ((base.protocol !== "http:" && base.protocol !== "https:") || base.username || base.password) {
    throw new BandAuthServerError("invalid_proxy_target", "代理目标地址无效", 400);
  }
  if (UNSAFE_PATH_RE.test(forwardPath) || CTRL_RE.test(search)) {
    throw new BandAuthServerError("invalid_proxy_path", "代理路径含非法字符", 400);
  }

  const trimmedPrefix = options.prefix?.trim().replace(/^\/+|\/+$/gu, "");
  const cleanPrefix = trimmedPrefix ? `/${trimmedPrefix}` : "";
  let subPath = forwardPath || "/";
  if (cleanPrefix) {
    if (subPath !== cleanPrefix && !subPath.startsWith(`${cleanPrefix}/`)) {
      throw new BandAuthServerError("invalid_proxy_path", "代理请求路径未匹配挂载前缀", 400);
    }
    subPath = subPath.slice(cleanPrefix.length) || "/";
  }
  if (/^\/{2,}/u.test(subPath) || UNSAFE_PATH_RE.test(subPath)) {
    throw new BandAuthServerError("invalid_proxy_path", "代理子路径含非法穿越向量", 400);
  }

  const normSub = subPath.startsWith("/") ? subPath : `/${subPath}`;
  if (options.allowedPathPrefixes?.length && !matchPathPrefix(normSub, options.allowedPathPrefixes)) {
    throw new BandAuthServerError("proxy_path_not_allowed", "代理路径不在白名单内", 403);
  }

  const basePath = base.pathname.replace(/\/+$/u, "");
  let resolved: URL;
  try {
    resolved = new URL(`${basePath}${normSub}${search}`, base.origin);
  } catch {
    throw new BandAuthServerError("invalid_proxy_path", "代理路径解析失败", 400);
  }

  if (
    resolved.origin !== base.origin ||
    (basePath && resolved.pathname !== basePath && !resolved.pathname.startsWith(`${basePath}/`))
  ) {
    throw new BandAuthServerError("invalid_proxy_path", "代理路径越界", 400);
  }
  return resolved;
}

/** 剥离 hop-by-hop 与伪造转发头，写入可信转发头 */
export function buildProxyRequestHeaders(
  reqHeaders: HeadersInit,
  reqUrl: URL,
  options: ProxyRequestHeadersOptions = {},
): Headers {
  const headers = new Headers(reqHeaders);
  const conn = headers.get("connection");
  if (conn) {
    for (const token of conn.split(",")) {
      const name = token.trim().toLowerCase();
      if (name) headers.delete(name);
    }
  }
  for (const name of [...headers.keys()]) {
    const lower = name.toLowerCase();
    if (HOP_HEADERS.has(lower) || lower.startsWith("x-forwarded-")) {
      headers.delete(name);
    }
  }
  headers.set("x-forwarded-host", reqUrl.host);
  headers.set("x-forwarded-proto", reqUrl.protocol.replace(/:$/u, ""));
  if (options.rewriteOrigin) headers.set("origin", options.rewriteOrigin);
  if (options.extraHeaders) {
    for (const [k, v] of Object.entries(options.extraHeaders)) headers.set(k, v);
  }
  const rawCookie =
    reqUrl.protocol !== "https:" && options.allowInsecureLocalhostPrefixRewrite && isLoopbackHost(reqUrl.hostname)
      ? headers.get("cookie")
      : null;
  if (rawCookie) {
    const remapped = rawCookie
      .split(";")
      .map((part) => {
        const eq = part.indexOf("=");
        if (eq <= 0) return part.trim();
        const name = part.slice(0, eq).trim();
        const val = part.slice(eq + 1).trim();
        for (const [orig, dev] of COOKIE_PREFIX_MAP) {
          if (name.startsWith(dev)) return `${orig}${name.slice(dev.length)}=${val}`;
        }
        return `${name}=${val}`;
      })
      .filter(Boolean)
      .join("; ");
    if (remapped) headers.set("cookie", remapped);
  }
  return headers;
}

export const buildUpstreamProxyHeaders = buildProxyRequestHeaders;

/** 归一化 Set-Cookie：剥离 Domain/Path 并按协议调整 Secure/SameSite；默认保留 `__Secure-`/`__Host-` 前缀 */
export function rewriteUpstreamSetCookie(
  upstreamHeaders: Headers,
  isHttps: boolean,
  options: RewriteSetCookieOptions = {},
): Headers {
  const resHeaders = new Headers(upstreamHeaders);
  const typed = upstreamHeaders as Headers & { getSetCookie?: () => string[] };
  const setCookies =
    typeof typed.getSetCookie === "function"
      ? typed.getSetCookie()
      : upstreamHeaders.get("set-cookie")
        ? [upstreamHeaders.get("set-cookie")!]
        : [];
  if (setCookies.length === 0) return resHeaders;

  const cookiePath = options.cookiePath?.trim() || "/";
  const allowRewrite = !isHttps && Boolean(options.allowInsecureLocalhostPrefixRewrite) && isLoopbackHost(options.host);
  resHeaders.delete("set-cookie");
  for (const rawCookie of setCookies) {
    const parts = rawCookie.split(";").map((p) => p.trim()).filter(Boolean);
    if (parts.length === 0) continue;
    const [rawNV, ...attrs] = parts;
    const eq = rawNV!.indexOf("=");
    let nameValue = rawNV!;
    let protectedPrefix = eq > 0 && hasProtectedPrefix(rawNV!.slice(0, eq).trim());
    if (eq > 0 && allowRewrite) {
      const cName = rawNV!.slice(0, eq).trim();
      for (const [orig, dev] of COOKIE_PREFIX_MAP) {
        if (cName.startsWith(orig)) {
          nameValue = `${dev}${cName.slice(orig.length)}=${rawNV!.slice(eq + 1)}`;
          protectedPrefix = false;
          break;
        }
      }
    }
    const nextAttrs: string[] = [];
    for (const attr of attrs) {
      const lower = attr.toLowerCase();
      if (lower.startsWith("domain=") || lower.startsWith("path=")) continue;
      if (!isHttps && !protectedPrefix && lower === "secure") continue;
      if (!isHttps && lower === "samesite=none") {
        nextAttrs.push("SameSite=Lax");
        continue;
      }
      nextAttrs.push(attr);
    }
    nextAttrs.push(`Path=${cookiePath}`);
    resHeaders.append("set-cookie", [nameValue, ...nextAttrs].join("; "));
  }
  return resHeaders;
}

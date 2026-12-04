/**
 * 平台治理插件密码学工具（纯 WebCrypto，兼容 Cloudflare Workers 与 Node 22）。
 *
 * 约定：
 * - client_secret 哈希与 Better Auth oauth-provider 1.7.29 defaultHasher 字节一致（SHA-256 base64url 无填充）；
 * - pairwise sub 算法与 Better Auth oauth-provider 1.7.29 makeSignature 字节一致（HMAC-SHA256 标准 base64）；
 * - client_secret 非破坏性重叠窗口编码格式：v1:dual:<newHash>|<oldHash>|<oldExpiresAtMs>；
 * - TOTP 遵循 RFC 6238（HMAC-SHA1，6 位，30 秒步长）。
 */

import { normalizeSubScope, type SubScope } from "@idp/contracts";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const DUAL_SECRET_PREFIX = "v1:dual:";
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function toBase64Url(bytes: Uint8Array): string {
  return toBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function sha256Base64Url(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(value));
  return toBase64Url(new Uint8Array(digest));
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", textEncoder.encode(value));
  return toHex(new Uint8Array(digest));
}

export function generateRandomId(prefix: string, byteLength = 12): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return `${prefix}_${toBase64Url(buf)}`;
}

export function generateHighEntropySecret(prefix = "cs", byteLength = 32): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return `${prefix}_${toBase64Url(buf)}`;
}

export interface DualSecretRecord {
  newHash: string;
  oldHash: string;
  oldExpiresAtMs: number;
}

/** 编码 client_secret 重叠窗口存储串（FR-B21） */
export function encodeDualSecret(newHash: string, oldHash: string, oldExpiresAtMs: number): string {
  return `${DUAL_SECRET_PREFIX}${newHash}|${oldHash}|${Math.floor(oldExpiresAtMs)}`;
}

export function parseDualSecret(stored: string): DualSecretRecord | null {
  if (!stored.startsWith(DUAL_SECRET_PREFIX)) return null;
  const parts = stored.slice(DUAL_SECRET_PREFIX.length).split("|");
  if (parts.length !== 3) return null;
  const [newHash, oldHash, rawExp] = parts;
  const oldExpiresAtMs = Number(rawExp);
  if (!newHash || !oldHash || !Number.isFinite(oldExpiresAtMs)) return null;
  return { newHash, oldHash, oldExpiresAtMs };
}

/** 提取当前主密钥哈希（用于连续多次轮换时将当前主哈希降级为旧哈希） */
export function extractPrimarySecretHash(stored: string): string {
  const parsed = parseDualSecret(stored);
  return parsed ? parsed.newHash : stored;
}

/**
 * 校验明文 client_secret 是否匹配存储值（同时支持单哈希与重叠窗口双哈希）。
 * 始终对新旧哈希进行常量时间比较。
 */
export async function verifyStoredClientSecretValue(
  plainSecret: string,
  storedSecret: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!plainSecret || !storedSecret) return false;
  const hashed = await sha256Base64Url(plainSecret);
  const dual = parseDualSecret(storedSecret);
  if (!dual) {
    return constantTimeEqual(hashed, storedSecret);
  }
  const matchesNew = constantTimeEqual(hashed, dual.newHash);
  const matchesOld = constantTimeEqual(hashed, dual.oldHash);
  return matchesNew || (matchesOld && nowMs < dual.oldExpiresAtMs);
}

/**
 * 派生 pairwise sub：与 Better Auth oauth-provider 1.7.29 makeSignature(`${sector}.${userId}`, secret) 字节一致。
 */
export async function derivePairwiseSub(
  userId: string,
  sector: string,
  pairwiseSecret: string,
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(pairwiseSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, textEncoder.encode(`${sector}.${userId}`));
  return toBase64(new Uint8Array(sig));
}

/**
 * 根据 subScope 计算站点用于 pairwise 派生的 sector：
 * - subScope 为 "pool" / "tenant" 时，组合租户与池标识（`pool:${tenantSlug}:${poolSlug}`），
 *   确保同用户池内多应用共享同一 sub，同时防止不同租户同名默认池（如 main）发生跨租户碰撞；
 * - subScope 为 "app" / "site" 时，使用第一个 redirectUri 的 host（每应用独立 sub）。
 */
export function resolveSectorIdentifier(params: {
  poolSlug?: string | null;
  tenantSlug?: string | null;
  redirectUri: string;
  subScope: SubScope;
}): string {
  if (normalizeSubScope(params.subScope) === "pool") {
    const tenantSlug = params.tenantSlug?.trim();
    const poolSlug = params.poolSlug?.trim();
    if (tenantSlug && poolSlug) {
      return `pool:${tenantSlug}:${poolSlug}`;
    }
    return `pool:${poolSlug || tenantSlug || "main"}`;
  }
  return new URL(params.redirectUri).host;
}

export const SYNTHETIC_EMAIL_DOMAIN = "@no-reply.idp.internal";

/** 判定邮箱是否属于平台保留合成邮箱域（不区分大小写与前后空白） */
export function isSyntheticEmailAddress(email: unknown): boolean {
  if (typeof email !== "string") return false;
  return email.trim().toLowerCase().endsWith(SYNTHETIC_EMAIL_DOMAIN);
}

/** 规范化多标识符值（供墓碑 HMAC 计算，保证大小写/空白一致） */
export function normalizeTombstoneIdentifier(
  identifierType: "email" | "phone" | "unionid",
  rawValue: string,
): string {
  const trimmed = rawValue.trim();
  if (identifierType === "email") return trimmed.toLowerCase();
  if (identifierType === "phone") return trimmed.replace(/[\s()-]+/g, "");
  return trimmed;
}

/** 计算多标识符墓碑单向 HMAC-SHA256 摘要（FR-B09：绝不存明文 PII） */
export async function computeTombstoneHmac(
  identifierType: "email" | "phone" | "unionid",
  rawValue: string,
  secret: string,
): Promise<string> {
  const normalized = normalizeTombstoneIdentifier(identifierType, rawValue);
  const key = await crypto.subtle.importKey(
    "raw",
    textEncoder.encode(`idp-tombstone:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    textEncoder.encode(`${identifierType}:${normalized}`),
  );
  return toHex(new Uint8Array(sig));
}

// ---------------------------------------------------------------------------
// RFC 6238 TOTP（HMAC-SHA1，6 位，30 秒）与 AES-GCM 存储保护
// ---------------------------------------------------------------------------

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (let i = 0; i < bytes.length; i++) {
    value = (value << 8) | bytes[i]!;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31]!;
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31]!;
  }
  return output;
}

export function base32Decode(input: string): Uint8Array<ArrayBuffer> {
  const cleaned = input.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]!);
    if (idx === -1) {
      throw new Error("Invalid base32 character");
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const buf = new Uint8Array(new ArrayBuffer(out.length));
  buf.set(out);
  return buf;
}

export function generateTotpSecret(byteLength = 20): string {
  const buf = new Uint8Array(byteLength);
  crypto.getRandomValues(buf);
  return base32Encode(buf);
}

export function generateBackupCodes(count = 8): string[] {
  const codes: string[] = [];
  for (let i = 0; i < count; i++) {
    const buf = new Uint8Array(5);
    crypto.getRandomValues(buf);
    const hex = toHex(buf).toUpperCase();
    codes.push(`${hex.slice(0, 5)}-${hex.slice(5, 10)}`);
  }
  return codes;
}

export function buildTotpUri(params: {
  issuer: string;
  accountName: string;
  secret: string;
}): string {
  const label = encodeURIComponent(`${params.issuer}:${params.accountName}`);
  const issuer = encodeURIComponent(params.issuer);
  return `otpauth://totp/${label}?secret=${params.secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

export async function generateTotpCode(
  secret: string | Uint8Array,
  timeMs = Date.now(),
  periodSec = 30,
): Promise<string> {
  const keyBytes =
    typeof secret === "string"
      ? base32Decode(secret)
      : new Uint8Array(secret.buffer.slice(secret.byteOffset, secret.byteOffset + secret.byteLength) as ArrayBuffer);
  const counter = Math.floor(timeMs / 1000 / periodSec);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  view.setUint32(4, counter >>> 0, false);

  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"],
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBuf));
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  return String(binary % 1_000_000).padStart(6, "0");
}

export async function verifyTotpCode(
  secret: string | Uint8Array,
  code: string,
  timeMs = Date.now(),
  windowSteps = 1,
): Promise<boolean> {
  const normalized = code.replace(/\s+/g, "");
  if (!/^\d{6}$/.test(normalized)) return false;
  let matched = false;
  for (let step = -windowSteps; step <= windowSteps; step++) {
    const candidate = await generateTotpCode(secret, timeMs + step * 30_000);
    if (constantTimeEqual(candidate, normalized)) {
      matched = true;
    }
  }
  return matched;
}

const TOTP_CIPHER_PREFIX = "idp-aes:";
const BETTER_AUTH_BASE32_PREFIX = "base32:";

export interface TwoFactorCryptoProvider {
  encrypt(data: string): Promise<string>;
  decrypt(data: string): Promise<string>;
}

/**
 * 解析解密后的 Better Auth twoFactor.secret 字符串：
 * - 若带 `base32:<secret>` 前缀（与 Better Auth 1.7.29 `decryptTOTPSecret` 一致），返回 Base32 解码后的密钥字节；
 * - 若为标准 Base32 字符串且由兼容路径生成，按 Base32 解码；
 * - 否则按 UTF-8 字节（与 Better Auth 原生 `generateRandomString(32)` 默认存储一致）。
 */
export function decodeTwoFactorSecretMaterial(decrypted: string): Uint8Array<ArrayBuffer> {
  const trimmed = decrypted.trim();
  if (trimmed.startsWith(BETTER_AUTH_BASE32_PREFIX)) {
    return base32Decode(trimmed.slice(BETTER_AUTH_BASE32_PREFIX.length));
  }
  return new Uint8Array(textEncoder.encode(trimmed));
}

export function formatBase32TwoFactorSecret(plainBase32Secret: string): string {
  return `${BETTER_AUTH_BASE32_PREFIX}${plainBase32Secret.toUpperCase()}`;
}

async function deriveAesKey(masterSecret: string): Promise<CryptoKey> {
  const hash = await crypto.subtle.digest("SHA-256", textEncoder.encode(`idp-totp:${masterSecret}`));
  return crypto.subtle.importKey("raw", hash, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

export async function encryptTotpSecret(plainSecret: string, masterSecret: string): Promise<string> {
  const key = await deriveAesKey(masterSecret);
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    textEncoder.encode(plainSecret),
  );
  return `${TOTP_CIPHER_PREFIX}${toBase64Url(iv)}.${toBase64Url(new Uint8Array(encrypted))}`;
}

export async function decryptTotpSecret(stored: string, masterSecret: string): Promise<string | null> {
  if (!stored) return null;
  if (stored.startsWith(TOTP_CIPHER_PREFIX)) {
    const payload = stored.slice(TOTP_CIPHER_PREFIX.length);
    const dot = payload.indexOf(".");
    if (dot <= 0) return null;
    try {
      const ivB64 = payload.slice(0, dot).replace(/-/g, "+").replace(/_/g, "/");
      const ctB64 = payload.slice(dot + 1).replace(/-/g, "+").replace(/_/g, "/");
      const pad = (s: string) => s + "=".repeat((4 - (s.length % 4)) % 4);
      const iv = fromBase64(pad(ivB64));
      const ct = fromBase64(pad(ctB64));
      const key = await deriveAesKey(masterSecret);
      const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct);
      return textDecoder.decode(plain);
    } catch {
      return null;
    }
  }
  // 兼容测试/引导种子直接写入的 Base32 TOTP 密钥
  if (/^[A-Z2-7]{16,64}$/i.test(stored.trim())) {
    return stored.trim().toUpperCase();
  }
  return null;
}

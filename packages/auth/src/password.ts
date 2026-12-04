/**
 * 双格式兼容密码哈希引擎（Cloudflare Workers Free 10 ms 兼容 + Paid scrypt 平滑回退）。
 *
 * 设计说明：
 * - 默认 `"pbkdf2"`：采用 Web Crypto API 原生 C++ 加速的 `PBKDF2-SHA256`（100,000 次迭代 + 16 字节随机盐 + 恒定时间比对），
 *   严格控制在 Cloudflare Workers 免费档 10 ms CPU 限制内（实测 ~2–3 ms），不触发 `Error 1102`；
 * - 升级/回退 `"scrypt"`：设 `PASSWORD_HASH_ALGO=scrypt` 即切换回 Better Auth 官方默认 `@noble/hashes/scrypt`；
 * - **双向零迁移兼容**：验密按前缀自动识别（`pbkdf2$` 走 PBKDF2，否则走 Better Auth 原生 scrypt），切档零停机。
 */
import {
  hashPassword as scryptHashPassword,
  verifyPassword as scryptVerifyPassword,
} from "better-auth/crypto";

export const PBKDF2_PREFIX = "pbkdf2" as const;
export const PBKDF2_DIGEST = "sha256" as const;
/** Cloudflare Workers Web Crypto PBKDF2 最大允许迭代次数为 100,000 */
export const PBKDF2_ITERATIONS = 100_000 as const;
export const PBKDF2_MIN_ITERATIONS = 100_000 as const;
export const PBKDF2_SALT_BYTES = 16 as const;
export const PBKDF2_KEY_BITS = 256 as const;

export type PasswordHashAlgo = "pbkdf2" | "scrypt";

const HEX_RE = /^[0-9a-f]+$/i;
const SCRYPT_HASH_RE = /^[0-9a-f]{32}:[0-9a-f]{128}$/i;

function encodeHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, "0");
  }
  return out;
}

function decodeHex(hex: string): Uint8Array | null {
  if (!hex || hex.length % 2 !== 0 || !HEX_RE.test(hex)) {
    return null;
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i]! ^ b[i]!;
  }
  return diff === 0;
}

/** 解析当前环境使用的密码哈希算法；默认 `"pbkdf2"`，仅允许 `"pbkdf2"` 或 `"scrypt"`，非法值 Fail-Closed 抛错。 */
export function resolvePasswordHashAlgo(env?: { PASSWORD_HASH_ALGO?: string }): PasswordHashAlgo {
  const raw = env?.PASSWORD_HASH_ALGO?.trim().toLowerCase();
  if (!raw || raw === "pbkdf2") {
    return "pbkdf2";
  }
  if (raw === "scrypt") {
    return "scrypt";
  }
  throw new Error(
    `非法 PASSWORD_HASH_ALGO 配置: "${env?.PASSWORD_HASH_ALGO}"，仅允许 "pbkdf2" 或 "scrypt"`,
  );
}

/** 使用 Web Crypto PBKDF2-SHA256 (100k) 生成带随机盐的密码哈希串。 */
export async function hashPasswordPbkdf2(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(PBKDF2_SALT_BYTES));
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as unknown as BufferSource,
      iterations: PBKDF2_ITERATIONS,
    },
    keyMaterial,
    PBKDF2_KEY_BITS,
  );
  return `${PBKDF2_PREFIX}$${PBKDF2_DIGEST}$${PBKDF2_ITERATIONS}$${encodeHex(salt)}$${encodeHex(new Uint8Array(bits))}`;
}

/** 验证 `pbkdf2$sha256$<iterations>$<saltHex>$<hashHex>` 格式密码（恒定时间比对）。 */
export async function verifyPasswordPbkdf2(storedHash: string, password: string): Promise<boolean> {
  if (typeof storedHash !== "string" || typeof password !== "string") return false;
  const parts = storedHash.split("$");
  if (parts.length !== 5) return false;

  const [prefix, digest, iterRaw, saltHex, expectedHex] = parts as [
    string,
    string,
    string,
    string,
    string,
  ];
  if (prefix !== PBKDF2_PREFIX || digest !== PBKDF2_DIGEST) return false;
  if (!/^\d+$/.test(iterRaw)) return false;

  const iterations = Number.parseInt(iterRaw, 10);
  if (
    !Number.isSafeInteger(iterations) ||
    iterations < PBKDF2_MIN_ITERATIONS ||
    iterations > PBKDF2_ITERATIONS
  ) {
    return false;
  }

  const salt = decodeHex(saltHex);
  const expected = decodeHex(expectedHex);
  if (!salt || !expected) return false;
  if (salt.length !== PBKDF2_SALT_BYTES || expected.length !== PBKDF2_KEY_BITS / 8) {
    return false;
  }

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: salt as unknown as BufferSource,
      iterations,
    },
    keyMaterial,
    PBKDF2_KEY_BITS,
  );
  return constantTimeEqual(new Uint8Array(bits), expected);
}

/** 构建供 Better Auth `emailAndPassword.password` 使用的双向兼容处理器。 */
export function createPasswordHandler(algo: PasswordHashAlgo) {
  return {
    hash: (password: string): Promise<string> =>
      algo === "scrypt" ? scryptHashPassword(password) : hashPasswordPbkdf2(password),
    verify: async ({ hash, password }: { hash: string; password: string }): Promise<boolean> => {
      if (typeof hash !== "string" || typeof password !== "string" || !hash) {
        return false;
      }
      if (hash.startsWith(`${PBKDF2_PREFIX}$`)) {
        return verifyPasswordPbkdf2(hash, password);
      }
      if (!SCRYPT_HASH_RE.test(hash)) {
        return false;
      }
      try {
        return await scryptVerifyPassword({ hash, password });
      } catch {
        return false;
      }
    },
  };
}

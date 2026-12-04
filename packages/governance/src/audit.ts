/**
 * 审计日志脱敏、写入与游标分页工具（FR-B29 / FR-B63）。
 *
 * 铁律：
 * - 所有管理写操作（成功、拒绝或错误）必须落入 cidAuditLog；
 * - 审计快照严禁出现明文 clientSecret、password、token、totpCode、backupCodes 或明文 email/phone；
 * - 任何角色均无删除/修改审计日志入口。
 */
import { sha256Hex, toBase64Url } from "./crypto.ts";

const REDACTED_KEY_RE =
  /(secret|password|passwd|token|totp|backupcode|backup_code|authorization|cookie|privatekey|private_key)/i;
const EMAIL_KEY_RE = /email/i;
const PHONE_KEY_RE = /phone|mobile/i;
const STANDALONE_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const INLINE_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const HIGH_ENTROPY_SECRET_RE = /^cs_[A-Za-z0-9_-]{24,}$/;
const INLINE_HIGH_ENTROPY_SECRET_RE = /(?<![A-Za-z0-9_])cs_[A-Za-z0-9_-]{24,}(?![A-Za-z0-9_-])/g;
const AUTH_HEADER_PREFIX_RE = /^(?:Bearer|Basic)\s+/i;

export async function maskEmail(email: string): Promise<string> {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.indexOf("@");
  const digest = (await sha256Hex(trimmed)).slice(0, 12);
  if (at <= 0) return `***#${digest}`;
  const local = trimmed.slice(0, at);
  const domain = trimmed.slice(at + 1);
  const prefix = local.slice(0, Math.min(2, local.length));
  return `${prefix}***@${domain}#${digest}`;
}

export async function maskPhone(phone: string): Promise<string> {
  const digits = phone.replace(/\s+/g, "");
  const digest = (await sha256Hex(digits)).slice(0, 12);
  if (digits.length <= 4) return `***#${digest}`;
  return `${digits.slice(0, 3)}****${digits.slice(-2)}#${digest}`;
}

async function sanitizeValue(value: unknown, keyHint = "", depth = 0): Promise<unknown> {
  if (depth > 5) return "[truncated]";
  if (value === null || value === undefined) return value;

  if (keyHint && REDACTED_KEY_RE.test(keyHint)) {
    return "[REDACTED]";
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (HIGH_ENTROPY_SECRET_RE.test(trimmed) || AUTH_HEADER_PREFIX_RE.test(trimmed)) {
      return "[REDACTED]";
    }
    if (keyHint && EMAIL_KEY_RE.test(keyHint)) {
      return maskEmail(trimmed);
    }
    if (keyHint && PHONE_KEY_RE.test(keyHint)) {
      return maskPhone(trimmed);
    }
    // 兜底识别标准邮箱格式（即使字段名不含 email，或嵌套在数组/句子中）
    if (STANDALONE_EMAIL_RE.test(trimmed)) {
      return maskEmail(trimmed);
    }
    let out = value.replace(INLINE_HIGH_ENTROPY_SECRET_RE, "[REDACTED]");
    if (INLINE_EMAIL_RE.test(out)) {
      INLINE_EMAIL_RE.lastIndex = 0;
      const matches = [...out.matchAll(INLINE_EMAIL_RE)];
      for (const m of matches) {
        const raw = m[0];
        const masked = await maskEmail(raw);
        out = out.replace(raw, masked);
      }
    }
    return out.length > 512 ? `${out.slice(0, 512)}…` : out;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const item of value.slice(0, 50)) {
      out.push(await sanitizeValue(item, "", depth + 1));
    }
    return out;
  }

  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = await sanitizeValue(v, k, depth + 1);
    }
    return out;
  }

  return String(value);
}

export async function sanitizeAuditSnapshot(
  snapshot: Record<string, unknown> | undefined | null,
): Promise<string | null> {
  if (!snapshot) return null;
  const cleaned = await sanitizeValue(snapshot);
  return JSON.stringify(cleaned);
}

export interface AuditAdapterLike {
  create(args: { model: string; data: Record<string, unknown> }): Promise<unknown>;
}

export interface WriteAuditInput {
  actorId?: string | null;
  actorRole?: string | null;
  action: string;
  tenantId?: string | null;
  poolId?: string | null;
  siteId?: string | null;
  targetType: string;
  targetId?: string | null;
  result: "success" | "denied" | "error";
  reason?: string | null;
  snapshot?: Record<string, unknown> | null;
  ipAddress?: string | null;
}

export async function writeAuditLog(
  adapter: AuditAdapterLike,
  input: WriteAuditInput,
): Promise<string> {
  const targetSnapshotJson = await sanitizeAuditSnapshot(input.snapshot);
  const ipHash = input.ipAddress ? (await sha256Hex(input.ipAddress)).slice(0, 16) : null;

  const created = (await adapter.create({
    model: "cidAuditLog",
    data: {
      actorId: input.actorId ?? null,
      actorRole: input.actorRole ?? null,
      action: input.action,
      tenantId: input.tenantId ?? null,
      poolId: input.poolId ?? null,
      siteId: input.siteId ?? null,
      targetType: input.targetType,
      targetId: input.targetId ?? null,
      result: input.result,
      reason: input.reason ?? null,
      targetSnapshotJson,
      ipHash,
      createdAt: new Date(),
    },
  })) as { id?: string } | null;

  return created?.id ?? "";
}

export function encodeAuditCursor(createdAtMs: number, id: string, createdAtIso?: string): string {
  const iso = createdAtIso || new Date(createdAtMs).toISOString();
  const raw = JSON.stringify({ t: createdAtMs, s: iso, i: id });
  return toBase64Url(new TextEncoder().encode(raw));
}

export function decodeAuditCursor(
  cursor: string,
): { createdAtMs: number; createdAtIso: string; id: string } | null {
  try {
    const b64 = cursor.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
      t?: unknown;
      s?: unknown;
      i?: unknown;
    };
    if (
      typeof parsed.t === "number" &&
      Number.isFinite(parsed.t) &&
      typeof parsed.i === "string" &&
      parsed.i
    ) {
      const createdAtIso =
        typeof parsed.s === "string" && parsed.s.trim()
          ? parsed.s.trim()
          : new Date(parsed.t).toISOString();
      return { createdAtMs: parsed.t, createdAtIso, id: parsed.i };
    }
    return null;
  } catch {
    return null;
  }
}

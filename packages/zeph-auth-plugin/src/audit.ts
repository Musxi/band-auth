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
const EMAIL_KEY_RE = /(^|_)email$|contactemail/i;
const PHONE_KEY_RE = /(^|_)phone|mobile/i;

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
    if (keyHint && EMAIL_KEY_RE.test(keyHint)) {
      return maskEmail(value);
    }
    if (keyHint && PHONE_KEY_RE.test(keyHint)) {
      return maskPhone(value);
    }
    // 兜底识别形如 zcs_ 的明文客户端密钥或标准邮箱格式
    if (value.startsWith("zcs_") || value.startsWith("Bearer ")) {
      return "[REDACTED]";
    }
    return value.length > 512 ? `${value.slice(0, 512)}…` : value;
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

export function encodeAuditCursor(createdAtMs: number, id: string): string {
  const raw = JSON.stringify({ t: createdAtMs, i: id });
  return toBase64Url(new TextEncoder().encode(raw));
}

export function decodeAuditCursor(cursor: string): { createdAtMs: number; id: string } | null {
  try {
    const b64 = cursor.replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const parsed = JSON.parse(new TextDecoder().decode(bytes)) as { t?: unknown; i?: unknown };
    if (typeof parsed.t === "number" && Number.isFinite(parsed.t) && typeof parsed.i === "string" && parsed.i) {
      return { createdAtMs: parsed.t, id: parsed.i };
    }
    return null;
  } catch {
    return null;
  }
}

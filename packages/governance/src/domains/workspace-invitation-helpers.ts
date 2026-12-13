import { AppError } from "@idp/contracts";
import { sanitizeAuditSnapshot, type WriteAuditInput } from "../audit.ts";
import { generateRandomId, sha256Hex } from "../crypto.ts";
import { toEpochMs, type GovernancePluginOptions } from "../security.ts";

export interface WorkspaceInvitationRow {
  id: string;
  tenantId: string;
  email: string;
  role: string;
  accountPoolId: string;
  tokenHash: string;
  activeKey?: string | null;
  lastMutationId?: string | null;
  status: "pending" | "accepted" | "revoked" | "expired" | string;
  expiresAt: Date | string | number;
  inviterId: string;
  invitedUserId?: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  acceptedAt?: Date | string | null;
  revokedAt?: Date | string | null;
  acceptanceId?: string | null;
}

export type InvitationListRow = Pick<WorkspaceInvitationRow,
  "id" | "tenantId" | "email" | "role" | "status" | "expiresAt" | "inviterId" |
  "createdAt" | "updatedAt" | "acceptedAt" | "revokedAt"
>;

// 重新邀请会复用记录 ID。即使同毫秒内连续写入，版本也必须前进；有效期仍按实际时间计算。
export function nextUpdatedAt(previous: Date | string, now = new Date()): Date {
  return new Date(Math.max(now.getTime(), toEpochMs(previous) + 1));
}

export function checkInvitationVersion(expected: unknown, current: Date | string): void {
  if (expected === undefined) {
    throw new AppError("invalid_request", "请刷新邀请列表后重新确认操作。");
  }
  const ms = typeof expected === "string" ? Date.parse(expected) : NaN;
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== expected) {
    throw new AppError("invalid_request", "邀请版本无效，请刷新后重新确认。");
  }
  if (ms !== toEpochMs(current)) {
    throw new AppError("conflict", "邀请已更新，请刷新后重新确认。");
  }
}

export function isExpired(invitation: InvitationListRow, now: number): boolean {
  return invitation.status === "expired" ||
    (invitation.status === "pending" && toEpochMs(invitation.expiresAt) <= now);
}

export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

export async function prepareInvitationAudit(
  options: GovernancePluginOptions,
  invitationId: string,
  mutationId: string,
  input: WriteAuditInput,
) {
  if (!options.db?.prepare) {
    throw new AppError("internal_error", "当前数据库不支持安全写入邀请审计，操作已拒绝");
  }
  const targetSnapshotJson = await sanitizeAuditSnapshot(input.snapshot);
  const ipHash = input.ipAddress ? (await sha256Hex(input.ipAddress)).slice(0, 16) : null;
  return options.db
    .prepare(
      `INSERT INTO "cidAuditLog"
         ("id", "actorId", "actorRole", "action", "tenantId", "poolId", "siteId",
          "targetType", "targetId", "result", "reason", "targetSnapshotJson", "ipHash", "createdAt")
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM "cidTenantAdminInvitation"
         WHERE "id" = ? AND "lastMutationId" = ?
       )`,
    )
    .bind(
      generateRandomId("aud", 16),
      input.actorId ?? null,
      input.actorRole ?? null,
      input.action,
      input.tenantId ?? null,
      input.poolId ?? null,
      input.siteId ?? null,
      input.targetType,
      invitationId,
      input.result,
      input.reason ?? null,
      targetSnapshotJson,
      ipHash,
      new Date().toISOString(),
      invitationId,
      mutationId,
    );
}

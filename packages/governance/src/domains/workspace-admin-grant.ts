import { AppError, PLATFORM_POOL_ID } from "@idp/contracts";
import { sanitizeAuditSnapshot } from "../audit.ts";
import { generateRandomId, sha256Hex } from "../crypto.ts";
import type { ActorAccess, GovernancePluginOptions } from "../security.ts";
import { normalizeEmail } from "./workspace-invitation-helpers.ts";

// 与邀请创建使用对称的条件写入；只有本次新增的授权才能生成成功审计。
export async function grantWorkspaceAdmin({
  db, tenantId, actor, targetUser, reason, requestIp,
}: {
  db: GovernancePluginOptions["db"];
  tenantId: string;
  actor: ActorAccess;
  targetUser: { id: string; email: string; poolId?: string | null };
  reason: string | null;
  requestIp: string | null;
}): Promise<string> {
  if (!db?.prepare || !db.batch) {
    throw new AppError("internal_error", "当前数据库不支持原子授予工作空间管理员，操作已拒绝");
  }

  const grantId = generateRandomId("tadm", 16);
  const nowIso = new Date().toISOString();
  const snapshot = await sanitizeAuditSnapshot({
    targetUserId: targetUser.id,
    role: "tenant_admin",
    tenantId,
    siteId: null,
  });
  const ipHash = requestIp ? (await sha256Hex(requestIp)).slice(0, 16) : null;
  const result = await db.batch([
    db
      .prepare(
        `INSERT INTO "cidTenantAdmin"
           ("id", "tenantId", "siteId", "userId", "role", "grantedBy", "revokedAt", "createdAt")
         SELECT ?, ?, NULL, ?, 'tenant_admin', ?, NULL, ?
         WHERE NOT EXISTS (
           SELECT 1 FROM "cidTenantAdmin"
           WHERE "tenantId" = ? AND "userId" = ?
             AND "siteId" IS NULL AND "role" = 'tenant_admin'
             AND "revokedAt" IS NULL
         )
           AND NOT EXISTS (
             SELECT 1 FROM "cidTenantAdminInvitation"
             WHERE "tenantId" = ? AND "email" = ? AND "accountPoolId" = ?
               AND "status" = 'pending' AND "expiresAt" > ?
           )`,
      )
      .bind(
        grantId,
        tenantId,
        targetUser.id,
        actor.userId,
        nowIso,
        tenantId,
        targetUser.id,
        tenantId,
        normalizeEmail(targetUser.email),
        targetUser.poolId?.trim() || PLATFORM_POOL_ID,
        nowIso,
      ),
    db
      .prepare(
        `INSERT INTO "cidAuditLog"
           ("id", "actorId", "actorRole", "action", "tenantId", "poolId", "siteId",
            "targetType", "targetId", "result", "reason", "targetSnapshotJson", "ipHash", "createdAt")
         SELECT ?, ?, ?, 'admin.role.grant', ?, NULL, NULL,
                'tenant_admin', ?, 'success', ?, ?, ?, ?
         WHERE EXISTS (
           SELECT 1 FROM "cidTenantAdmin"
           WHERE "id" = ? AND "tenantId" = ? AND "userId" = ?
             AND "siteId" IS NULL AND "role" = 'tenant_admin'
             AND "revokedAt" IS NULL
         )`,
      )
      .bind(
        generateRandomId("aud", 16),
        actor.userId,
        actor.effectiveRole,
        tenantId,
        grantId,
        reason,
        snapshot,
        ipHash,
        nowIso,
        grantId,
        tenantId,
        targetUser.id,
      ),
  ]);
  if (result[0]?.meta?.changes !== 1 || result[1]?.meta?.changes !== 1) {
    throw new AppError("conflict", "该账号已是此工作空间的管理员，或已有待处理的邀请");
  }
  return grantId;
}

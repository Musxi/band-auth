import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError } from "@idp/contracts";
import { sanitizeAuditSnapshot } from "../audit.ts";
import { generateRandomId, sha256Hex, sha256Base64Url } from "../crypto.ts";
import {
  canAccessTenant,
  getClientIp,
  toIsoString,
  resolveAuthenticatedSession,
  type GovernancePluginOptions,
} from "../security.ts";
import {
  errorResponse,
  getAdapter,
  getRequestHeaders,
  guardWriteRequest,
  jsonResponse,
  readJsonBody,
  readParam,
  readQueryParam,
  requireSessionAndActor,
  type TenantRow,
} from "./shared.ts";
import { buildWorkspaceInvitationDeliveryEndpoints } from "./workspace-invitation-delivery.ts";
import {
  checkInvitationVersion,
  isExpired,
  nextUpdatedAt,
  normalizeEmail,
  prepareInvitationAudit,
  type InvitationListRow,
  type WorkspaceInvitationRow,
} from "./workspace-invitation-helpers.ts";

const MAX_PAGE_SIZE = 200;
const EXPIRED_MESSAGE = "邀请链接已过期，请联系管理员重新邀请。";

function readPageInteger(value: string | null, fallback: number, minimum: number): number {
  if (value === null) return fallback;
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < minimum) {
    throw new AppError("invalid_request", "邀请分页参数无效，请使用正整数 limit 和非负整数 offset");
  }
  return parsed;
}

export function buildWorkspaceInvitationEndpoints(options: GovernancePluginOptions = {}) {
  return {
    listWorkspaceInvitations: createAuthEndpoint(
      "/platform/tenants/:tenantId/invitations",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const { actor } = await requireSessionAndActor(ctx);
          if (!canAccessTenant(actor, tenantId, "read")) {
            throw new AppError("forbidden", "无权查看该工作空间的邀请");
          }

          const limit = Math.min(MAX_PAGE_SIZE, readPageInteger(readQueryParam(ctx, "limit"), MAX_PAGE_SIZE, 1));
          const offset = readPageInteger(readQueryParam(ctx, "offset"), 0, 0);
          const now = Date.now();
          // 通用适配器只能按单列排序。D1 优先展示未过期的待接受邀请，同一毫秒内按 ID 稳定分页。
          let rows: InvitationListRow[];
          if (options.db) {
            const result = await options.db.prepare(
              `SELECT "id", "tenantId", "email", "role", "status", "expiresAt",
                      "inviterId", "createdAt", "updatedAt", "acceptedAt", "revokedAt"
               FROM "cidTenantAdminInvitation"
               WHERE "tenantId" = ?
               ORDER BY ("status" = 'pending' AND "expiresAt" > ?) DESC, "updatedAt" DESC, "id" DESC
               LIMIT ? OFFSET ?`,
            ).bind(tenantId, new Date(now).toISOString(), limit + 1, offset).all<InvitationListRow>();
            rows = result.results ?? [];
          } else {
            rows = await getAdapter(ctx).findMany<InvitationListRow>({
              model: "cidTenantAdminInvitation",
              where: [{ field: "tenantId", value: tenantId }],
              limit: limit + 1,
              offset,
              sortBy: { field: "updatedAt", direction: "desc" },
            });
          }

          return jsonResponse({
            limit,
            offset,
            hasMore: rows.length > limit,
            invitations: rows.slice(0, limit).map((invitation) => ({
              id: invitation.id,
              tenantId: invitation.tenantId,
              email: invitation.email,
              role: invitation.role,
              status: isExpired(invitation, now) ? "expired" : invitation.status,
              expiresAt: toIsoString(invitation.expiresAt),
              inviterId: invitation.inviterId,
              createdAt: toIsoString(invitation.createdAt),
              updatedAt: new Date(invitation.updatedAt).toISOString(),
              acceptedAt: invitation.acceptedAt ? toIsoString(invitation.acceptedAt) : null,
              revokedAt: invitation.revokedAt ? toIsoString(invitation.revokedAt) : null,
            })),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    ...buildWorkspaceInvitationDeliveryEndpoints(options),

    revokeWorkspaceInvitation: createAuthEndpoint(
      "/platform/tenants/:tenantId/invitations/:invitationId",
      { method: "DELETE", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const invitationId = readParam(ctx, "invitationId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.invitation.revoke",
            targetType: "tenant_admin_invitation",
            targetId: invitationId,
            tenantId,
            requireStepUp: false,
            checkRole: (currentActor) => canAccessTenant(currentActor, tenantId, "manage"),
          });
          const adapter = getAdapter(ctx);
          const invitation = await adapter.findOne<WorkspaceInvitationRow>({
            model: "cidTenantAdminInvitation",
            where: [
              { field: "id", value: invitationId },
              { field: "tenantId", value: tenantId },
            ],
          });
          if (!invitation) throw new AppError("not_found", "邀请记录不存在");
          checkInvitationVersion(body.expectedUpdatedAt, invitation.updatedAt);
          if (invitation.status !== "pending") {
            throw new AppError("conflict", "只有尚未处理的邀请可以撤销");
          }
          if (isExpired(invitation, Date.now())) {
            throw new AppError("conflict", "邀请已过期，请重新邀请。");
          }

          const now = new Date();
          const updatedAt = nextUpdatedAt(invitation.updatedAt, now);
          const mutationId = generateRandomId("wsm", 16);
          if (!options.db?.prepare || !options.db.batch) {
            throw new AppError("internal_error", "当前数据库不支持安全撤销工作空间邀请，操作已拒绝");
          }
          const revokeAudit = await prepareInvitationAudit(
            options,
            invitationId,
            mutationId,
            {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "tenant.invitation.revoke",
              tenantId,
              targetType: "tenant_admin_invitation",
              targetId: invitationId,
              result: "success",
              reason: typeof body.reason === "string" ? body.reason : null,
              snapshot: { email: invitation.email },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            },
          );
          const revokeInvitation = options.db
            .prepare(
              `UPDATE "cidTenantAdminInvitation"
               SET "status" = 'revoked', "activeKey" = NULL, "revokedAt" = ?,
                   "updatedAt" = ?, "lastMutationId" = ?
               WHERE "id" = ? AND "tenantId" = ? AND "status" = 'pending'
                 AND "tokenHash" = ? AND "updatedAt" = ? AND "expiresAt" > ?`,
            )
            .bind(
              now.toISOString(),
              updatedAt.toISOString(),
              mutationId,
              invitationId,
              tenantId,
              invitation.tokenHash,
              toIsoString(invitation.updatedAt),
              now.toISOString(),
            );
          const result = await options.db.batch([revokeInvitation, revokeAudit]);
          if (
            (result[0]?.meta?.changes ?? 0) !== 1 ||
            (result[1]?.meta?.changes ?? 0) !== 1
          ) {
            throw new AppError("conflict", "该邀请刚刚被其他操作处理，请刷新后重试");
          }

          return jsonResponse({ revoked: true, invitationId });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    acceptWorkspaceInvitation: createAuthEndpoint(
      "/platform/workspace-invitations/accept",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await resolveAuthenticatedSession(ctx);
          if (!authCtx) throw new AppError("unauthorized", "请先登录再接受工作空间邀请");
          if (!authCtx.user.emailVerified) {
            throw new AppError("forbidden", "请先验证邮箱，再接受工作空间邀请");
          }
          const body = await readJsonBody(ctx);
          const token = typeof body.token === "string" ? body.token.trim() : "";
          if (!token || token.length > 256) {
            throw new AppError("invalid_request", "邀请链接无效或已过期");
          }

          const adapter = getAdapter(ctx);
          const tokenHash = await sha256Base64Url(token);
          const invitation = await adapter.findOne<WorkspaceInvitationRow>({
            model: "cidTenantAdminInvitation",
            where: [{ field: "tokenHash", value: tokenHash }],
          });
          if (!invitation) throw new AppError("not_found", "邀请链接无效或已过期");
          if (invitation.status === "expired") throw new AppError("conflict", EXPIRED_MESSAGE);
          if (invitation.status !== "pending") {
            throw new AppError("conflict", "邀请已处理或已撤销");
          }
          if (isExpired(invitation, Date.now())) {
            await adapter.updateMany({
              model: "cidTenantAdminInvitation",
              where: [
                { field: "id", value: invitation.id },
                { field: "status", value: "pending" },
                { field: "tokenHash", value: tokenHash },
              ],
              update: {
                status: "expired",
                activeKey: null,
                updatedAt: nextUpdatedAt(invitation.updatedAt),
              },
            });
            throw new AppError("conflict", EXPIRED_MESSAGE);
          }
          if (invitation.accountPoolId !== (options.poolContext?.poolId || "platform")) {
            throw new AppError("forbidden", "请使用收到邀请时对应的账号入口登录");
          }
          if (normalizeEmail(authCtx.user.email) !== invitation.email) {
            throw new AppError("forbidden", "当前登录邮箱与受邀邮箱不一致，请切换到受邀账号");
          }

          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: invitation.tenantId }],
          });
          if (!tenant || tenant.status !== "active") {
            throw new AppError("conflict", "工作空间当前不可用，无法接受邀请");
          }

          if (!options.db?.batch) {
            throw new AppError("internal_error", "当前数据库不支持原子接受邀请，操作已拒绝");
          }
          const now = new Date();
          const acceptanceId = generateRandomId("wsa", 16);
          const grantId = generateRandomId("tadm", 16);
          const auditId = generateRandomId("aud", 16);
          const auditSnapshot = await sanitizeAuditSnapshot({
            role: "tenant_admin",
            acceptanceId,
          });
          const requestIp = getClientIp(getRequestHeaders(ctx));
          const ipHash = requestIp ? (await sha256Hex(requestIp)).slice(0, 16) : null;
          const acceptedAt = now.toISOString();
          const updatedAt = nextUpdatedAt(invitation.updatedAt, now).toISOString();
          const batchResult = await options.db.batch([
            options.db
              .prepare(
                `UPDATE "cidTenantAdminInvitation"
                 SET "status" = 'accepted', "activeKey" = NULL, "invitedUserId" = ?,
                     "acceptedAt" = ?, "updatedAt" = ?, "acceptanceId" = ?,
                     "lastMutationId" = ?
                 WHERE "id" = ? AND "tenantId" = ? AND "status" = 'pending'
                   AND "tokenHash" = ? AND "expiresAt" > ?
                   AND EXISTS (
                     SELECT 1 FROM "cidTenant"
                     WHERE "id" = ? AND "status" = 'active'
                   )
                   AND NOT EXISTS (
                     SELECT 1 FROM "cidTenantAdmin"
                     WHERE "tenantId" = ? AND "userId" = ?
                       AND "siteId" IS NULL AND "role" = 'tenant_admin'
                       AND "revokedAt" IS NULL
                   )`,
              )
              .bind(
                authCtx.user.id,
                acceptedAt,
                updatedAt,
                acceptanceId,
                acceptanceId,
                invitation.id,
                invitation.tenantId,
                tokenHash,
                now.toISOString(),
                invitation.tenantId,
                invitation.tenantId,
                authCtx.user.id,
              ),
            options.db
              .prepare(
                `INSERT INTO "cidTenantAdmin"
                   ("id", "tenantId", "siteId", "userId", "role", "grantedBy", "revokedAt", "createdAt")
                 SELECT ?, ?, NULL, ?, 'tenant_admin', ?, NULL, ?
                 WHERE EXISTS (
                   SELECT 1 FROM "cidTenantAdminInvitation"
                   WHERE "id" = ? AND "status" = 'accepted' AND "acceptanceId" = ?
                 )`,
              )
              .bind(
                grantId,
                invitation.tenantId,
                authCtx.user.id,
                invitation.inviterId,
                now.toISOString(),
                invitation.id,
                acceptanceId,
              ),
            options.db
              .prepare(
                `INSERT INTO "cidAuditLog"
                   ("id", "actorId", "actorRole", "action", "tenantId", "poolId", "siteId",
                    "targetType", "targetId", "result", "reason", "targetSnapshotJson", "ipHash", "createdAt")
                 SELECT ?, ?, 'tenant_admin', 'tenant.invitation.accept', ?, NULL, NULL,
                        'tenant_admin_invitation', ?, 'success', NULL, ?, ?, ?
                 WHERE EXISTS (
                   SELECT 1 FROM "cidTenantAdminInvitation"
                   WHERE "id" = ? AND "status" = 'accepted' AND "acceptanceId" = ?
                 )
                   AND EXISTS (
                     SELECT 1 FROM "cidTenantAdmin"
                     WHERE "id" = ? AND "tenantId" = ? AND "userId" = ?
                       AND "role" = 'tenant_admin' AND "siteId" IS NULL
                   )`,
              )
              .bind(
                auditId,
                authCtx.user.id,
                invitation.tenantId,
                invitation.id,
                auditSnapshot,
                ipHash,
                acceptedAt,
                invitation.id,
                acceptanceId,
                grantId,
                invitation.tenantId,
                authCtx.user.id,
              ),
          ]);
          if (batchResult.some((result) => (result.meta?.changes ?? 0) !== 1)) {
            throw new AppError("conflict", "邀请已失效或已被其他操作处理");
          }

          return jsonResponse({
            accepted: true,
            tenant: { id: tenant.id, name: tenant.name, slug: tenant.slug },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

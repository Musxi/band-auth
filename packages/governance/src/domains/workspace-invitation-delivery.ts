import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError, isAppError, PLATFORM_POOL_ID } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { generateHighEntropySecret, generateRandomId, sha256Base64Url } from "../crypto.ts";
import {
  canAccessTenant,
  getClientIp,
  toEpochMs,
  toIsoString,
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
  type TenantRow,
} from "./shared.ts";
import {
  checkInvitationVersion,
  isExpired,
  nextUpdatedAt,
  normalizeEmail,
  prepareInvitationAudit,
  type WorkspaceInvitationRow,
} from "./workspace-invitation-helpers.ts";

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

function requirePlatformInvitationSender({ poolContext }: GovernancePluginOptions): void {
  if (poolContext?.mode !== "platform" || poolContext.poolId !== PLATFORM_POOL_ID) {
    throw new AppError("forbidden", "请从平台管理台发送或重发工作空间管理员邀请。");
  }
}

function createInvitationToken(): string {
  return generateHighEntropySecret("wsi", 32);
}

function makeInvitationUrl(baseUrl: string, token: string): string {
  const url = new URL(baseUrl);
  url.hash = new URLSearchParams({ token }).toString();
  return url.toString();
}

async function sendWorkspaceInvitation(
  options: GovernancePluginOptions,
  invitation: WorkspaceInvitationRow,
  workspaceName: string,
  token: string,
): Promise<void> {
  if (!options.mailer || options.mailerConfigured !== true) {
    throw new AppError("internal_error", "邮件服务尚未配置，无法发送工作空间邀请");
  }
  if (!options.workspaceInviteBaseUrl) {
    throw new AppError("internal_error", "工作空间邀请入口尚未配置");
  }

  const result = await options.mailer.send({
    to: invitation.email,
    template: "workspace_admin_invite",
    data: {
      url: makeInvitationUrl(options.workspaceInviteBaseUrl, token),
      tenantName: workspaceName,
      userName: invitation.email,
      expiresMinutes: Math.max(
        1,
        Math.round((toEpochMs(invitation.expiresAt) - Date.now()) / 60_000),
      ),
    },
    idempotencyKey: `workspace-invite:${invitation.id}:${invitation.tokenHash}`,
  });
  if (!result.ok) {
    throw new AppError("invalid_request", "该邮箱不能接收工作空间邀请");
  }
}

async function invalidateUndeliveredInvitation(
  adapter: ReturnType<typeof getAdapter>,
  invitation: Pick<WorkspaceInvitationRow, "id" | "tokenHash" | "updatedAt">,
): Promise<number> {
  const now = new Date();
  return adapter.updateMany({
    model: "cidTenantAdminInvitation",
    where: [
      { field: "id", value: invitation.id },
      { field: "status", value: "pending" },
      { field: "tokenHash", value: invitation.tokenHash },
    ],
    update: {
      status: "revoked",
      activeKey: null,
      revokedAt: now,
      updatedAt: nextUpdatedAt(invitation.updatedAt, now),
    },
  });
}

export function buildWorkspaceInvitationDeliveryEndpoints(options: GovernancePluginOptions) {
  return {
    createWorkspaceInvitation: createAuthEndpoint(
      "/platform/tenants/:tenantId/invitations",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.invitation.create",
            targetType: "tenant_admin_invitation",
            targetId: tenantId,
            tenantId,
            requireStepUp: false,
            checkRole: (currentActor) => canAccessTenant(currentActor, tenantId, "manage"),
          });
          requirePlatformInvitationSender(options);
          if (!options.mailer || options.mailerConfigured !== true) {
            throw new AppError("internal_error", "邮件服务尚未配置，无法发送工作空间邀请");
          }
          if (!options.workspaceInviteBaseUrl) {
            throw new AppError("internal_error", "工作空间邀请入口尚未配置");
          }
          const email =
            typeof body.email === "string" ? normalizeEmail(body.email) : "";
          if (
            email.length > 254 ||
            !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ||
            email.endsWith("@no-reply.idp.internal")
          ) {
            throw new AppError("invalid_request", "请输入可接收邮件的有效邮箱地址");
          }

          const adapter = getAdapter(ctx);
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant || tenant.status !== "active") {
            throw new AppError("not_found", "工作空间不存在或当前不可用");
          }

          const existingUser = await adapter.findOne<{
            id: string;
            email: string;
            emailVerified: boolean | number;
          }>({
            model: "user",
            where: [{ field: "email", value: email }],
          });
          if (!existingUser) {
            throw new AppError("invalid_request", "请先注册并验证平台账号，再发送工作空间邀请。");
          }
          if (!Boolean(existingUser.emailVerified)) {
            throw new AppError("invalid_request", "受邀人须先注册并验证平台账号，再发送工作空间邀请。");
          }
          const grants = await adapter.findMany<{
            userId: string;
            revokedAt?: Date | string | null;
            role: string;
            siteId?: string | null;
          }>({
            model: "cidTenantAdmin",
            where: [
              { field: "tenantId", value: tenantId },
              { field: "userId", value: existingUser.id },
            ],
            limit: 50,
          });
          if (grants.some((grant) => !grant.revokedAt && grant.role === "tenant_admin" && !grant.siteId)) {
            throw new AppError("conflict", "该邮箱已经是此工作空间的管理员");
          }

          const prior = await adapter.findOne<WorkspaceInvitationRow>({
            model: "cidTenantAdminInvitation",
            where: [
              { field: "tenantId", value: tenantId },
              { field: "email", value: email },
            ],
          });
          const now = new Date();
          if (
            prior?.status === "pending" &&
            toEpochMs(prior.expiresAt) > now.getTime()
          ) {
            throw new AppError("conflict", "该邮箱已有尚未处理的邀请");
          }

          const rawToken = createInvitationToken();
          const tokenHash = await sha256Base64Url(rawToken);
          const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
          const accountPoolId = PLATFORM_POOL_ID;
          const activeKey = `${tenantId}:${email}`;
          const mutationId = generateRandomId("wsm", 16);
          let invitationId = prior?.id ?? generateRandomId("wsi", 16);
          const invitationFields = {
            tenantId,
            email,
            role: "tenant_admin",
            accountPoolId,
            tokenHash,
            activeKey,
            lastMutationId: mutationId,
            status: "pending",
            expiresAt,
            inviterId: actor.userId,
            createdAt: prior?.createdAt ?? now,
            updatedAt: prior ? nextUpdatedAt(prior.updatedAt, now) : now,
            acceptedAt: null,
            revokedAt: null,
            invitedUserId: null,
            acceptanceId: null,
          };

          if (!options.db?.prepare || !options.db.batch) {
            throw new AppError("internal_error", "当前数据库不支持安全创建工作空间邀请，操作已拒绝");
          }
          const createAudit = await prepareInvitationAudit(
            options,
            invitationId,
            mutationId,
            {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "tenant.invitation.create",
              tenantId,
              targetType: "tenant_admin_invitation",
              targetId: invitationId,
              result: "success",
              snapshot: { email, role: invitationFields.role, expiresAt: expiresAt.toISOString() },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            },
          );
          if (prior) {
            const updateInvitation = options.db
              .prepare(
                `UPDATE "cidTenantAdminInvitation"
                 SET "role" = ?, "accountPoolId" = ?, "tokenHash" = ?, "activeKey" = ?,
                     "lastMutationId" = ?, "status" = 'pending', "expiresAt" = ?, "inviterId" = ?,
                     "invitedUserId" = NULL, "acceptedAt" = NULL, "revokedAt" = NULL,
                     "acceptanceId" = NULL, "updatedAt" = ?
                 WHERE "id" = ? AND "tokenHash" = ? AND "status" = ?
                   AND NOT EXISTS (
                     SELECT 1 FROM "cidTenantAdmin"
                     WHERE "tenantId" = ? AND "userId" = ?
                       AND "siteId" IS NULL AND "role" = 'tenant_admin'
                       AND "revokedAt" IS NULL
                   )`,
              )
              .bind(
                invitationFields.role,
                accountPoolId,
                tokenHash,
                activeKey,
                mutationId,
                expiresAt.toISOString(),
                actor.userId,
                invitationFields.updatedAt.toISOString(),
                prior.id,
                prior.tokenHash,
                prior.status,
                tenantId,
                existingUser.id,
              );
            const result = await options.db.batch([updateInvitation, createAudit]);
            if (
              (result[0]?.meta?.changes ?? 0) !== 1 ||
              (result[1]?.meta?.changes ?? 0) !== 1
            ) {
              throw new AppError("conflict", "该邀请刚刚被其他操作更新，请刷新后重试");
            }
          } else {
            try {
              const insertInvitation = options.db
                .prepare(
                  `INSERT INTO "cidTenantAdminInvitation"
                     ("id", "tenantId", "email", "role", "accountPoolId", "tokenHash", "activeKey",
                      "lastMutationId", "status", "expiresAt", "inviterId", "invitedUserId", "createdAt", "updatedAt",
                      "acceptedAt", "revokedAt", "acceptanceId")
                   SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL, NULL, NULL
                   WHERE NOT EXISTS (
                     SELECT 1 FROM "cidTenantAdmin"
                     WHERE "tenantId" = ? AND "userId" = ?
                       AND "siteId" IS NULL AND "role" = 'tenant_admin'
                       AND "revokedAt" IS NULL
                   )`,
                )
                .bind(
                  invitationId,
                  tenantId,
                  email,
                  invitationFields.role,
                  accountPoolId,
                  tokenHash,
                  activeKey,
                  mutationId,
                  invitationFields.status,
                  expiresAt.toISOString(),
                  actor.userId,
                  now.toISOString(),
                  invitationFields.updatedAt.toISOString(),
                  tenantId,
                  existingUser.id,
                );
              const result = await options.db.batch([insertInvitation, createAudit]);
              if (
                (result[0]?.meta?.changes ?? 0) !== 1 ||
                (result[1]?.meta?.changes ?? 0) !== 1
              ) {
                throw new AppError("conflict", "该邮箱已是此工作空间的管理员，不能重复邀请");
              }
            } catch (err) {
              if (isAppError(err)) throw err;
              const raced = await adapter.findOne<WorkspaceInvitationRow>({
                model: "cidTenantAdminInvitation",
                where: [
                  { field: "tenantId", value: tenantId },
                  { field: "email", value: email },
                ],
              });
              if (raced?.status === "pending" && toEpochMs(raced.expiresAt) > Date.now()) {
                throw new AppError("conflict", "该邮箱已有尚未处理的邀请");
              }
              throw err;
            }
          }

          const invitation: WorkspaceInvitationRow = {
            id: invitationId,
            ...invitationFields,
          };

          try {
            await sendWorkspaceInvitation(options, invitation, tenant.name, rawToken);
          } catch (err) {
            const invalidated = await invalidateUndeliveredInvitation(adapter, invitation);
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "tenant.invitation.create",
              tenantId,
              targetType: "tenant_admin_invitation",
              targetId: invitationId,
              result: "error",
              reason: isAppError(err) ? err.code : "mail_delivery_failed",
              snapshot: { email },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            if (invalidated !== 1) {
              throw new AppError("conflict", "邀请邮件发送失败，邀请状态已变更，请刷新后确认。");
            }
            throw new AppError(
              isAppError(err) ? err.code : "internal_error",
              "邀请邮件发送失败，本次邀请链接已失效。请检查邮件服务和收件地址后重新邀请。",
            );
          }

          const deliveredState = await adapter.findOne<WorkspaceInvitationRow>({
            model: "cidTenantAdminInvitation",
            where: [{ field: "id", value: invitationId }],
          });
          if (
            !deliveredState ||
            deliveredState.status !== "pending" ||
            deliveredState.tokenHash !== tokenHash ||
            isExpired(deliveredState, Date.now())
          ) {
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "tenant.invitation.create",
              tenantId,
              targetType: "tenant_admin_invitation",
              targetId: invitationId,
              result: "error",
              reason: "invitation_changed_after_delivery",
              snapshot: { email, delivery: "sent" },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            throw new AppError("conflict", "邀请邮件已发送，但邀请状态刚刚变化，请刷新列表确认。");
          }

          return jsonResponse(
            {
              invitation: {
                id: invitationId,
                email,
                role: invitation.role,
                status: "pending",
                expiresAt: toIsoString(deliveredState.expiresAt),
                updatedAt: new Date(deliveredState.updatedAt).toISOString(),
              },
            },
            prior ? 200 : 201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    resendWorkspaceInvitation: createAuthEndpoint(
      "/platform/tenants/:tenantId/invitations/:invitationId/resend",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const tenantId = readParam(ctx, "tenantId");
          const invitationId = readParam(ctx, "invitationId");
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "tenant.invitation.resend",
            targetType: "tenant_admin_invitation",
            targetId: invitationId,
            tenantId,
            requireStepUp: false,
            checkRole: (currentActor) => canAccessTenant(currentActor, tenantId, "manage"),
          });
          requirePlatformInvitationSender(options);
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
          const now = new Date();
          if (isExpired(invitation, now.getTime())) {
            throw new AppError("conflict", "邀请已过期，无法重发。请重新邀请。");
          }
          if (invitation.status !== "pending") {
            throw new AppError("conflict", "邀请已处理或已撤销，无法重发。");
          }
          if (invitation.accountPoolId !== PLATFORM_POOL_ID) {
            throw new AppError("conflict", "该邀请属于其他账号入口，无法重发。如需改用平台账号，请撤销后重新邀请。");
          }
          const recipient = await adapter.findOne<{
            id: string;
            emailVerified: boolean | number;
          }>({
            model: "user",
            where: [{ field: "email", value: invitation.email }],
          });
          if (!recipient || !Boolean(recipient.emailVerified)) {
            throw new AppError("conflict", "受邀人须使用已验证的平台账号；该账号当前无法接收邀请，请核对账号后重新邀请。");
          }
          const tenant = await adapter.findOne<TenantRow>({
            model: "cidTenant",
            where: [{ field: "id", value: tenantId }],
          });
          if (!tenant || tenant.status !== "active") {
            throw new AppError("conflict", "工作空间当前不可用，无法重发邀请");
          }

          const rawToken = createInvitationToken();
          const tokenHash = await sha256Base64Url(rawToken);
          const updatedAt = nextUpdatedAt(invitation.updatedAt, now);
          const expiresAt = new Date(now.getTime() + INVITATION_TTL_MS);
          const mutationId = generateRandomId("wsm", 16);
          if (!options.db?.prepare || !options.db.batch) {
            throw new AppError("internal_error", "当前数据库不支持安全重发工作空间邀请，操作已拒绝");
          }
          const resendAudit = await prepareInvitationAudit(
            options,
            invitationId,
            mutationId,
            {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "tenant.invitation.resend",
              tenantId,
              targetType: "tenant_admin_invitation",
              targetId: invitationId,
              result: "success",
              snapshot: { email: invitation.email, expiresAt: expiresAt.toISOString() },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            },
          );
          const updateInvitation = options.db
            .prepare(
              `UPDATE "cidTenantAdminInvitation"
               SET "tokenHash" = ?, "lastMutationId" = ?, "expiresAt" = ?, "updatedAt" = ?
               WHERE "id" = ? AND "tenantId" = ? AND "status" = 'pending'
                 AND "accountPoolId" = ? AND "tokenHash" = ? AND "updatedAt" = ?
                 AND "expiresAt" > ?
                 AND EXISTS (
                   SELECT 1 FROM "cidTenant"
                   WHERE "id" = ? AND "status" = 'active'
                 )`,
            )
            .bind(
              tokenHash,
              mutationId,
              expiresAt.toISOString(),
              updatedAt.toISOString(),
              invitationId,
              tenantId,
              PLATFORM_POOL_ID,
              invitation.tokenHash,
              toIsoString(invitation.updatedAt),
              now.toISOString(),
              tenantId,
            );
          const result = await options.db.batch([updateInvitation, resendAudit]);
          if (
            (result[0]?.meta?.changes ?? 0) !== 1 ||
            (result[1]?.meta?.changes ?? 0) !== 1
          ) {
            throw new AppError("conflict", "该邀请刚刚被其他操作更新，请刷新后重试");
          }

          const updated = { ...invitation, tokenHash, expiresAt, updatedAt };
          try {
            await sendWorkspaceInvitation(options, updated, tenant.name, rawToken);
          } catch (err) {
            const invalidated = await invalidateUndeliveredInvitation(adapter, updated);
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "tenant.invitation.resend",
              tenantId,
              targetType: "tenant_admin_invitation",
              targetId: invitationId,
              result: "error",
              reason: isAppError(err) ? err.code : "mail_delivery_failed",
              snapshot: { email: invitation.email },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            if (invalidated !== 1) {
              throw new AppError("conflict", "重发失败，原链接已失效。邀请状态已变更，请刷新后确认。");
            }
            throw new AppError(
              isAppError(err) ? err.code : "internal_error",
              "重发失败，原链接已失效。请检查邮件服务和收件地址后重新邀请。",
            );
          }
          const deliveredState = await adapter.findOne<WorkspaceInvitationRow>({
            model: "cidTenantAdminInvitation",
            where: [
              { field: "id", value: invitationId },
              { field: "tenantId", value: tenantId },
            ],
          });
          if (
            !deliveredState ||
            deliveredState.status !== "pending" ||
            deliveredState.tokenHash !== tokenHash ||
            isExpired(deliveredState, Date.now())
          ) {
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "tenant.invitation.resend",
              tenantId,
              targetType: "tenant_admin_invitation",
              targetId: invitationId,
              result: "error",
              reason: "invitation_changed_after_delivery",
              snapshot: { email: invitation.email, delivery: "sent" },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            throw new AppError("conflict", "重发邮件已发送，但邀请状态刚刚变化，请刷新列表确认。");
          }

          return jsonResponse({
            invitation: {
              id: invitationId,
              email: invitation.email,
              status: "pending",
              expiresAt: toIsoString(deliveredState.expiresAt),
              updatedAt: new Date(deliveredState.updatedAt).toISOString(),
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

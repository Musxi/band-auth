import { createAuthEndpoint } from "@better-auth/core/api";
import {
AppError
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
generateHighEntropySecret,isSyntheticEmailAddress,
sha256Base64Url
} from "../crypto.ts";
import {
activatePendingMemberships,enqueueUserSecurityEvents,
getTombstoneSecret,
isIdentifierTombstoned,
revokeUserAccessTokens,
revokeUserSessionsInD1
} from "../lifecycle.ts";
import {
getClientIp,toEpochMs,type GovernancePluginOptions
} from "../security.ts";
import {
assertConflictAccountMergeable,
EMAIL_FORMAT_RE,
errorResponse,
getAdapter,
getAppSecret,
getBaseUrl,
getPairwiseSecret,
getRequestHeaders,jsonResponse,readJsonBody,requireUserSession,
type AccountRow
} from "./shared.ts";

export function buildAccountEmailEndpoints(options: GovernancePluginOptions = {}) {
  return {
    requestAccountEmailChange: createAuthEndpoint(
      "/platform/account/email/request-change",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const rawNewEmail = typeof body.newEmail === "string" ? body.newEmail.trim().toLowerCase() : "";

          if (!rawNewEmail || !EMAIL_FORMAT_RE.test(rawNewEmail)) {
            throw new AppError("invalid_request", "请输入有效的新邮箱地址");
          }
          if (isSyntheticEmailAddress(rawNewEmail)) {
            throw new AppError(
              "reserved_email_domain",
              "不允许使用平台保留合成邮箱域（@no-reply.idp.internal）",
            );
          }
          if (rawNewEmail === authCtx.user.email.trim().toLowerCase()) {
            throw new AppError("invalid_request", "新邮箱不能与当前邮箱相同");
          }

          // 墓碑防复活检查
          const tombstoneSecret = getTombstoneSecret(options, getAppSecret(ctx, options));
          const tomb = await isIdentifierTombstoned(adapter, {
            identifierType: "email",
            rawValue: rawNewEmail,
            secret: tombstoneSecret,
          });
          if (tomb.tombstoned) {
            throw new AppError("identity_tombstoned", "该邮箱处于 365 天注销墓碑保护期，暂不可使用");
          }

          const existingOwner = await adapter.findOne<{
            id: string;
            email: string;
            name: string;
            role?: string | null;
            banned?: boolean | number | null;
          }>({
            model: "user",
            where: [{ field: "email", value: rawNewEmail }],
          });

          const plainToken = generateHighEntropySecret("emc", 24);
          const tokenHash = await sha256Base64Url(plainToken);
          const now = new Date();
          const expiresAt = new Date(now.getTime() + 30 * 60 * 1000);
          const baseUrl = getBaseUrl(ctx, options);

          if (existingOwner && existingOwner.id !== authCtx.user.id) {
            // 撞库不静默覆盖！必须进入本人确认合并流程（FR-B37a / FR-B62），且严禁合并封禁/管理员/冷静期账号
            await assertConflictAccountMergeable(
              adapter,
              existingOwner,
              authCtx.user.id,
              getClientIp(getRequestHeaders(ctx)),
            );
            const reqRow = await adapter.create<{ id: string }>({
              model: "cidEmailChangeRequest",
              data: {
                userId: authCtx.user.id,
                currentEmail: authCtx.user.email,
                newEmail: rawNewEmail,
                conflictUserId: existingOwner.id,
                tokenHash,
                status: "conflict_pending",
                expiresAt,
                createdAt: now,
                confirmedAt: null,
              },
            });

            if (options.mailer) {
              await options.mailer.send({
                to: rawNewEmail,
                template: "email_change_verify",
                data: {
                  userName: existingOwner.name || authCtx.user.name,
                  newEmail: rawNewEmail,
                  code: plainToken,
                  url: `${baseUrl}/account?merge_token=${encodeURIComponent(plainToken)}`,
                  conflictMerge: true,
                  expiresMinutes: 30,
                },
              });
            }

            await writeAuditLog(adapter, {
              actorId: authCtx.user.id,
              actorRole: "user",
              action: "account.email.change_conflict",
              targetType: "user",
              targetId: authCtx.user.id,
              result: "denied",
              reason: "email_conflict_requires_confirmation",
              snapshot: { requestId: reqRow.id, conflictUserId: existingOwner.id },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });

            return jsonResponse(
              {
                error: "email_conflict_requires_confirmation",
                errorDescription:
                  "目标邮箱已被其他账号使用，平台不会静默覆盖。已向目标邮箱发送本人确认合并口令，请完成本人确认合并流程。",
                requestId: reqRow.id,
                requiresMergeConfirmation: true,
                expiresAt: expiresAt.toISOString(),
              },
              409,
            );
          }

          // 正常改邮箱流程：发送验证邮件到新邮箱
          const reqRow = await adapter.create<{ id: string }>({
            model: "cidEmailChangeRequest",
            data: {
              userId: authCtx.user.id,
              currentEmail: authCtx.user.email,
              newEmail: rawNewEmail,
              conflictUserId: null,
              tokenHash,
              status: "pending",
              expiresAt,
              createdAt: now,
              confirmedAt: null,
            },
          });

          if (options.mailer) {
            await options.mailer.send({
              to: rawNewEmail,
              template: "email_change_verify",
              data: {
                userName: authCtx.user.name,
                newEmail: rawNewEmail,
                code: plainToken,
                url: `${baseUrl}/account?email_change_token=${encodeURIComponent(plainToken)}`,
                conflictMerge: false,
                expiresMinutes: 30,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.email.change_request",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { requestId: reqRow.id },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            status: "pending",
            requestId: reqRow.id,
            expiresAt: expiresAt.toISOString(),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    confirmAccountEmailChange: createAuthEndpoint(
      "/platform/account/email/confirm-change",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const token = typeof body.token === "string" ? body.token.trim() : "";
          if (!token) {
            throw new AppError("invalid_request", "请提供邮箱更改确认令牌");
          }

          const tokenHash = await sha256Base64Url(token);
          const reqRow = await adapter.findOne<{
            id: string;
            userId: string;
            currentEmail: string;
            newEmail: string;
            status: string;
            expiresAt: Date | string;
          }>({
            model: "cidEmailChangeRequest",
            where: [{ field: "tokenHash", value: tokenHash }],
          });

          if (!reqRow || reqRow.userId !== authCtx.user.id) {
            throw new AppError("not_found", "邮箱更改确认令牌无效");
          }
          if (reqRow.status === "conflict_pending") {
            throw new AppError(
              "email_conflict_requires_confirmation",
              "该邮箱存在撞库冲突，请走本人确认合并接口（confirm-merge）",
            );
          }
          if (reqRow.status !== "pending") {
            throw new AppError("conflict", "该邮箱更改请求已处理或已取消");
          }
          if (toEpochMs(reqRow.expiresAt) <= Date.now()) {
            await adapter.update({
              model: "cidEmailChangeRequest",
              where: [{ field: "id", value: reqRow.id }],
              update: { status: "expired" },
            });
            throw new AppError("invalid_request", "确认令牌已过期，请重新发起改邮箱申请");
          }

          // 二次防并发撞库校验
          const conflictNow = await adapter.findOne<{ id: string }>({
            model: "user",
            where: [{ field: "email", value: reqRow.newEmail }],
          });
          if (conflictNow && conflictNow.id !== authCtx.user.id) {
            throw new AppError(
              "email_conflict_requires_confirmation",
              "目标邮箱已被其他账号占用，请重新走本人确认合并流程",
            );
          }

          const now = new Date();
          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { email: reqRow.newEmail, emailVerified: true, updatedAt: now },
          });
          await activatePendingMemberships(adapter, authCtx.user.id);
          await adapter.update({
            model: "cidEmailChangeRequest",
            where: [{ field: "id", value: reqRow.id }],
            update: { status: "confirmed", confirmedAt: now },
          });

          if (options.mailer && !isSyntheticEmailAddress(reqRow.currentEmail)) {
            await options.mailer.send({
              to: reqRow.currentEmail,
              template: "email_changed_notice",
              data: { userName: authCtx.user.name, newEmail: reqRow.newEmail },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.email.changed",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { requestId: reqRow.id },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            changed: true,
            email: reqRow.newEmail,
            emailVerified: true,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    confirmAccountEmailMerge: createAuthEndpoint(
      "/platform/account/email/confirm-merge",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const token = typeof body.token === "string" ? body.token.trim() : "";
          const confirmMerge = body.confirmMerge;

          if (confirmMerge === false) {
            if (token) {
              const tokenHash = await sha256Base64Url(token);
              const reqRow = await adapter.findOne<{
                id: string;
                userId: string;
                status: string;
              }>({
                model: "cidEmailChangeRequest",
                where: [{ field: "tokenHash", value: tokenHash }],
              });
              if (!reqRow || reqRow.userId !== authCtx.user.id || reqRow.status !== "conflict_pending") {
                throw new AppError("not_found", "待合并的邮箱更改请求不存在或已失效");
              }
              await adapter.update({
                model: "cidEmailChangeRequest",
                where: [{ field: "id", value: reqRow.id }],
                update: { status: "cancelled" },
              });
              await writeAuditLog(adapter, {
                actorId: authCtx.user.id,
                actorRole: "user",
                action: "account.email.merge_cancelled",
                targetType: "user",
                targetId: authCtx.user.id,
                result: "success",
                snapshot: { requestId: reqRow.id },
                ipAddress: getClientIp(getRequestHeaders(ctx)),
              });
              return jsonResponse({ cancelled: true, merged: false, requestId: reqRow.id });
            }

            const pendingRows = await adapter.findMany<{ id: string; status: string }>({
              model: "cidEmailChangeRequest",
              where: [{ field: "userId", value: authCtx.user.id }],
              limit: 20,
            });
            const conflictRows = pendingRows.filter((r) => r.status === "conflict_pending");
            for (const row of conflictRows) {
              await adapter.update({
                model: "cidEmailChangeRequest",
                where: [{ field: "id", value: row.id }],
                update: { status: "cancelled" },
              });
            }
            if (conflictRows.length > 0) {
              await writeAuditLog(adapter, {
                actorId: authCtx.user.id,
                actorRole: "user",
                action: "account.email.merge_cancelled",
                targetType: "user",
                targetId: authCtx.user.id,
                result: "success",
                snapshot: { cancelledCount: conflictRows.length },
                ipAddress: getClientIp(getRequestHeaders(ctx)),
              });
            }
            return jsonResponse({
              cancelled: true,
              merged: false,
              cancelledCount: conflictRows.length,
            });
          }

          if (!token || confirmMerge !== true) {
            throw new AppError("invalid_request", "本人确认合并必须提供有效令牌并显式勾选确认（confirmMerge=true）");
          }

          const tokenHash = await sha256Base64Url(token);
          const reqRow = await adapter.findOne<{
            id: string;
            userId: string;
            currentEmail: string;
            newEmail: string;
            conflictUserId?: string | null;
            status: string;
            expiresAt: Date | string;
          }>({
            model: "cidEmailChangeRequest",
            where: [{ field: "tokenHash", value: tokenHash }],
          });

          if (!reqRow || reqRow.userId !== authCtx.user.id || reqRow.status !== "conflict_pending") {
            throw new AppError("not_found", "本人合并确认令牌无效或已失效");
          }
          if (toEpochMs(reqRow.expiresAt) <= Date.now()) {
            await adapter.update({
              model: "cidEmailChangeRequest",
              where: [{ field: "id", value: reqRow.id }],
              update: { status: "expired" },
            });
            throw new AppError("invalid_request", "合并确认令牌已过期");
          }

          const conflictUserId = reqRow.conflictUserId;
          if (!conflictUserId) {
            throw new AppError("invalid_request", "缺少冲突目标账号信息");
          }

          const conflictUser = await adapter.findOne<{
            id: string;
            email: string;
            role?: string | null;
            banned?: boolean | number | null;
          }>({
            model: "user",
            where: [{ field: "id", value: conflictUserId }],
          });
          if (conflictUser) {
            // TOCTOU 防护：合并执行瞬间再次复核封禁、管理员与注销冷静期状态
            await assertConflictAccountMergeable(
              adapter,
              conflictUser,
              authCtx.user.id,
              getClientIp(getRequestHeaders(ctx)),
            );
          }

          // 二次检查目标邮箱当前归属，防止并发改邮箱导致第三方冲突或数据库唯一约束 500
          const currentEmailOwner = await adapter.findOne<{ id: string }>({
            model: "user",
            where: [{ field: "email", value: reqRow.newEmail }],
          });
          if (
            currentEmailOwner &&
            currentEmailOwner.id !== authCtx.user.id &&
            currentEmailOwner.id !== conflictUser?.id
          ) {
            throw new AppError("conflict", "目标邮箱归属已发生变化，请重新发起更改邮箱申请");
          }

          const now = new Date();
          if (conflictUser) {
            // 将冲突账号上的非重复第三方登录方式迁移到当前主账号，再释放冲突账号邮箱
            const [primaryAccounts, secondaryAccounts] = await Promise.all([
              adapter.findMany<AccountRow>({
                model: "account",
                where: [{ field: "userId", value: authCtx.user.id }],
                limit: 50,
              }),
              adapter.findMany<AccountRow>({
                model: "account",
                where: [{ field: "userId", value: conflictUser.id }],
                limit: 50,
              }),
            ]);
            const existingProviders = new Set(primaryAccounts.map((a) => a.providerId));
            for (const sec of secondaryAccounts) {
              if (!existingProviders.has(sec.providerId)) {
                await adapter.update({
                  model: "account",
                  where: [{ field: "id", value: sec.id }],
                  update: { userId: authCtx.user.id, updatedAt: now },
                });
                existingProviders.add(sec.providerId);
              }
            }

            // 迁移租户成员关系：若被合并账号在某租户为 suspended，严格继承阻断状态防止合并洗白！
            const secondaryMemberships = await adapter.findMany<{
              id: string;
              tenantId: string;
              status: string;
              joinedAt?: Date | string | null;
              removedAt?: Date | string | null;
            }>({
              model: "cidTenantMembership",
              where: [{ field: "userId", value: conflictUser.id }],
              limit: 100,
            });
            for (const m of secondaryMemberships) {
              const primaryMem = await adapter.findOne<{ id: string; status: string }>({
                model: "cidTenantMembership",
                where: [
                  { field: "tenantId", value: m.tenantId },
                  { field: "userId", value: authCtx.user.id },
                ],
              });
              if (!primaryMem) {
                await adapter.create({
                  model: "cidTenantMembership",
                  data: {
                    tenantId: m.tenantId,
                    userId: authCtx.user.id,
                    status: m.status,
                    joinedAt: m.joinedAt ?? now,
                    removedAt: m.status === "suspended" ? (m.removedAt ?? now) : null,
                  },
                });
              } else if (m.status === "suspended" && primaryMem.status !== "suspended") {
                await adapter.update({
                  model: "cidTenantMembership",
                  where: [{ field: "id", value: primaryMem.id }],
                  update: { status: "suspended", removedAt: m.removedAt ?? now },
                });
              }
            }

            // 迁移被合并账号上生效中的站点级阻断（cidClientUserBlock），防止合并洗白站点阻断
            const secondaryBlocks = await adapter.findMany<{
              clientId: string;
              blockedBy: string;
              reason?: string | null;
              revokedAt?: Date | string | null;
            }>({
              model: "cidClientUserBlock",
              where: [{ field: "userId", value: conflictUser.id }],
              limit: 100,
            });
            for (const blk of secondaryBlocks) {
              if (blk.revokedAt) continue;
              const existingPrimaryBlock = await adapter.findOne<{ id: string }>({
                model: "cidClientUserBlock",
                where: [
                  { field: "clientId", value: blk.clientId },
                  { field: "userId", value: authCtx.user.id },
                ],
              });
              if (existingPrimaryBlock) {
                await adapter.update({
                  model: "cidClientUserBlock",
                  where: [{ field: "id", value: existingPrimaryBlock.id }],
                  update: { blockedBy: blk.blockedBy, reason: blk.reason ?? "merged_account_block", revokedAt: null },
                });
              } else {
                await adapter.create({
                  model: "cidClientUserBlock",
                  data: {
                    clientId: blk.clientId,
                    userId: authCtx.user.id,
                    blockedBy: blk.blockedBy,
                    reason: blk.reason ?? "merged_account_block",
                    createdAt: now,
                    revokedAt: null,
                  },
                });
              }
            }

            // 先向被合并账号关联站点入队 account_deleted 安全登出事件（省略 sid），再清理会话与旧壳账号
            await enqueueUserSecurityEvents(adapter, {
              userId: conflictUser.id,
              eventType: "account_deleted",
              pairwiseSecret: getPairwiseSecret(options),
              reason: "account_merged_by_owner",
            });
            await revokeUserSessionsInD1(adapter, conflictUser.id);
            await revokeUserAccessTokens(adapter, conflictUser.id);
            await adapter.delete({
              model: "user",
              where: [{ field: "id", value: conflictUser.id }],
            });
          }

          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { email: reqRow.newEmail, emailVerified: true, updatedAt: now },
          });
          await activatePendingMemberships(adapter, authCtx.user.id);
          await adapter.update({
            model: "cidEmailChangeRequest",
            where: [{ field: "id", value: reqRow.id }],
            update: { status: "confirmed", confirmedAt: now },
          });

          if (options.mailer && !isSyntheticEmailAddress(reqRow.currentEmail)) {
            await options.mailer.send({
              to: reqRow.currentEmail,
              template: "email_changed_notice",
              data: { userName: authCtx.user.name, newEmail: reqRow.newEmail },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.email.merge_confirmed",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { requestId: reqRow.id, mergedUserId: conflictUserId },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            merged: true,
            email: reqRow.newEmail,
            emailVerified: true,
            mergedUserId: conflictUserId,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

  };
}

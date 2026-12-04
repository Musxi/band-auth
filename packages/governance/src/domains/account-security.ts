import { createAuthEndpoint } from "@better-auth/core/api";
import {
normalizeAppName,
AppError
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
buildTotpUri,encryptTotpSecret,
formatBase32TwoFactorSecret,
generateBackupCodes,generateTotpSecret,
isSyntheticEmailAddress
} from "../crypto.ts";
import {
DEFAULT_DELETION_COOLING_OFF_DAYS,
enqueueUserSecurityEvents,revokeUserAccessTokens
} from "../lifecycle.ts";
import {
getClientIp,
recordStepUp,
resolveActorAccess,verifyUserTotp,
type GovernancePluginOptions
} from "../security.ts";
import {
errorResponse,
getAdapter,
getAppSecret,
getBaseUrl,
getPairwiseSecret,
getRequestHeaders,
isUsableLoginMethod,
jsonResponse,readJsonBody,
readParam,requireUserSession,
type AccountRow
} from "./shared.ts";

export function buildAccountSecurityEndpoints(options: GovernancePluginOptions = {}) {
  const coolingOffDays = options.deletionCoolingOffDays ?? DEFAULT_DELETION_COOLING_OFF_DAYS;
  return {
    unlinkAccountMethod: createAuthEndpoint(
      "/platform/account/methods/unlink",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const targetAccountId = typeof body.accountId === "string" ? body.accountId.trim() : "";
          const targetProviderId = typeof body.providerId === "string" ? body.providerId.trim() : "";

          if (!targetAccountId && !targetProviderId) {
            throw new AppError("invalid_request", "请指定要解绑的登录方式（accountId 或 providerId）");
          }

          const accounts = await adapter.findMany<AccountRow>({
            model: "account",
            where: [{ field: "userId", value: authCtx.user.id }],
            limit: 50,
          });
          const usable = accounts.filter(isUsableLoginMethod);
          const target = usable.find(
            (a) =>
              (targetAccountId && a.id === targetAccountId) ||
              (targetProviderId && a.providerId === targetProviderId),
          );

          if (!target) {
            throw new AppError("not_found", "未找到对应的已绑定登录方式");
          }

          // FR-B37a / FR-B62：解绑防锁死
          if (usable.length <= 1) {
            await writeAuditLog(adapter, {
              actorId: authCtx.user.id,
              actorRole: "user",
              action: "account.method.unlink",
              targetType: "account",
              targetId: target.id,
              result: "denied",
              reason: "last_login_method_cannot_unlink",
              snapshot: { providerId: target.providerId },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            throw new AppError(
              "last_login_method_cannot_unlink",
              "至少必须保留一种可用登录方式，不能解绑最后一种登录方式",
            );
          }

          await adapter.delete({
            model: "account",
            where: [{ field: "id", value: target.id }],
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.method.unlink",
            targetType: "account",
            targetId: target.id,
            result: "success",
            snapshot: { providerId: target.providerId, remainingMethods: usable.length - 1 },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            unlinked: true,
            providerId: target.providerId,
            remainingMethods: usable.length - 1,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    revokeAccountSession: createAuthEndpoint(
      "/platform/account/sessions/:sessionId/revoke",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const sessionId = readParam(ctx, "sessionId");

          const target = await adapter.findOne<{ id: string; userId: string }>({
            model: "session",
            where: [{ field: "id", value: sessionId }],
          });
          if (!target || target.userId !== authCtx.user.id) {
            throw new AppError("not_found", "会话不存在或无权操作");
          }

          await adapter.delete({
            model: "session",
            where: [{ field: "id", value: sessionId }],
          });

          // 单会话撤销：带 sid 写 outbox（FR-B42）
          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId: authCtx.user.id,
            eventType: "session_revoked",
            pairwiseSecret: getPairwiseSecret(options),
            sid: sessionId,
            reason: "user_session_revoked",
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.session.revoke",
            targetType: "session",
            targetId: sessionId,
            result: "success",
            snapshot: { outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            revoked: true,
            sessionId,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    revokeAccountGrant: createAuthEndpoint(
      "/platform/account/grants/:siteId/revoke",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const siteIdOrClientId = readParam(ctx, "siteId");

          let site = await adapter.findOne<{ id: string; tenantId: string; clientId: string; displayName: string }>({
            model: "cidTenantSite",
            where: [{ field: "id", value: siteIdOrClientId }],
          });
          if (!site) {
            site = await adapter.findOne<{ id: string; tenantId: string; clientId: string; displayName: string }>({
              model: "cidTenantSite",
              where: [{ field: "clientId", value: siteIdOrClientId }],
            });
          }
          if (!site) {
            throw new AppError("not_found", "目标站点不存在");
          }

          const now = new Date();
          const grant = await adapter.findOne<{ id: string }>({
            model: "cidSiteGrant",
            where: [
              { field: "siteId", value: site.id },
              { field: "userId", value: authCtx.user.id },
            ],
          });
          if (grant) {
            await adapter.update({
              model: "cidSiteGrant",
              where: [{ field: "id", value: grant.id }],
              update: { status: "revoked", revokedAt: now },
            });
          }

          const consents = await adapter.findMany<{ id: string }>({
            model: "oauthConsent",
            where: [
              { field: "clientId", value: site.clientId },
              { field: "userId", value: authCtx.user.id },
            ],
            limit: 20,
          });
          for (const c of consents) {
            await adapter.delete({ model: "oauthConsent", where: [{ field: "id", value: c.id }] });
          }

          await revokeUserAccessTokens(adapter, authCtx.user.id, site.clientId);

          const outboxIds = await enqueueUserSecurityEvents(adapter, {
            userId: authCtx.user.id,
            eventType: "authorization_revoked",
            pairwiseSecret: getPairwiseSecret(options),
            clientId: site.clientId,
            reason: "user_revoked_site_grant",
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.grant.revoke",
            tenantId: site.tenantId,
            siteId: site.id,
            targetType: "site",
            targetId: site.id,
            result: "success",
            snapshot: { clientId: site.clientId, outboxEventsEnqueued: outboxIds.length },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            revoked: true,
            siteId: site.id,
            clientId: site.clientId,
            outboxEventsEnqueued: outboxIds.length,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    requestAccountDeletion: createAuthEndpoint(
      "/platform/account/deletion/request",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 200) : "";
          const password = typeof body.password === "string" ? body.password : "";
          const totpCode = typeof body.totpCode === "string" ? body.totpCode.trim() : "";

          // R2-6：高危注销申请强制二次验证（含口令账号校验密码；开启 2FA 账号校验 TOTP）
          const credAccount = await adapter.findOne<AccountRow>({
            model: "account",
            where: [
              { field: "userId", value: authCtx.user.id },
              { field: "providerId", value: "credential" },
            ],
          });
          if (credAccount?.password) {
            if (!password) {
              throw new AppError("forbidden", "申请注销账号必须先验证当前登录密码");
            }
            const passwordHelper = ctx.context.password as {
              verify: (args: { hash: string; password: string }) => Promise<boolean>;
            };
            const pwdMatched = await passwordHelper.verify({
              hash: credAccount.password,
              password,
            });
            if (!pwdMatched) {
              throw new AppError("forbidden", "当前密码验证失败，已拒绝账号注销申请");
            }
          }
          if (authCtx.user.twoFactorEnabled) {
            if (!totpCode) {
              throw new AppError("step_up_required", "已开启双因素认证的账号申请注销必须验证 TOTP 动态码");
            }
            const totpOk = await verifyUserTotp(
              adapter,
              authCtx.user.id,
              totpCode,
              getAppSecret(ctx, options),
              {
                requireVerified: true,
                twoFactorCrypto: options.twoFactorCrypto,
              },
            );
            if (!totpOk) {
              throw new AppError("forbidden", "TOTP 动态码无效，已拒绝账号注销申请");
            }
          }

          const existing = await adapter.findOne<{
            id: string;
            status: string;
            scheduledDeleteAt: Date | string;
          }>({
            model: "cidAccountDeletionRequest",
            where: [{ field: "userId", value: authCtx.user.id }],
          });

          if (existing && existing.status === "cooling_down") {
            throw new AppError("account_deleting", "该账号已处于注销冷静期中");
          }

          const now = new Date();
          const scheduledDeleteAt = new Date(now.getTime() + coolingOffDays * 24 * 60 * 60 * 1000);

          let reqId = existing?.id ?? "";
          if (existing) {
            await adapter.update({
              model: "cidAccountDeletionRequest",
              where: [{ field: "id", value: existing.id }],
              update: {
                status: "cooling_down",
                reason: reason || null,
                requestedAt: now,
                scheduledDeleteAt,
                cancelledAt: null,
                completedAt: null,
              },
            });
          } else {
            const created = await adapter.create<{ id: string }>({
              model: "cidAccountDeletionRequest",
              data: {
                userId: authCtx.user.id,
                status: "cooling_down",
                reason: reason || null,
                requestedAt: now,
                scheduledDeleteAt,
                cancelledAt: null,
                completedAt: null,
              },
            });
            reqId = created.id;
          }

          const baseUrl = getBaseUrl(ctx, options);
          if (options.mailer && !isSyntheticEmailAddress(authCtx.user.email)) {
            await options.mailer.send({
              to: authCtx.user.email,
              template: "account_deletion_requested",
              data: {
                userName: authCtx.user.name,
                scheduledDeleteAt: scheduledDeleteAt.toISOString(),
                cancelUrl: `${baseUrl}/account#deletion`,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.deletion.request",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            reason: reason || "user_requested",
            snapshot: {
              requestId: reqId,
              coolingOffDays,
              scheduledDeleteAt: scheduledDeleteAt.toISOString(),
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            status: "cooling_down",
            requestId: reqId,
            requestedAt: now.toISOString(),
            scheduledDeleteAt: scheduledDeleteAt.toISOString(),
            coolingOffDays,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    cancelAccountDeletion: createAuthEndpoint(
      "/platform/account/deletion/cancel",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);

          const existing = await adapter.findOne<{ id: string; status: string }>({
            model: "cidAccountDeletionRequest",
            where: [{ field: "userId", value: authCtx.user.id }],
          });
          if (!existing || existing.status !== "cooling_down") {
            throw new AppError("not_found", "当前没有可撤销的注销冷静期申请");
          }

          const now = new Date();
          await adapter.update({
            model: "cidAccountDeletionRequest",
            where: [{ field: "id", value: existing.id }],
            update: { status: "cancelled", cancelledAt: now },
          });

          if (options.mailer && !isSyntheticEmailAddress(authCtx.user.email)) {
            await options.mailer.send({
              to: authCtx.user.email,
              template: "account_deletion_cancelled",
              data: { userName: authCtx.user.name },
            });
          }

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.deletion.cancel",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            snapshot: { requestId: existing.id },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            status: "cancelled",
            cancelledAt: now.toISOString(),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    setupAccount2fa: createAuthEndpoint(
      "/platform/account/2fa/setup",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);

          if (authCtx.user.twoFactorEnabled) {
            const code = typeof body.totpCode === "string" ? body.totpCode.trim() : "";
            const valid =
              code &&
              (await verifyUserTotp(adapter, authCtx.user.id, code, getAppSecret(ctx, options), {
                requireVerified: true,
                twoFactorCrypto: options.twoFactorCrypto,
              }));
            if (!valid) {
              throw new AppError("step_up_required", "重置 2FA 密钥前请先验证当前 6 位 TOTP 动态码");
            }
          }

          const plainSecret = generateTotpSecret();
          const backupCodes = generateBackupCodes(8);
          const appSecret = getAppSecret(ctx, options);
          const encryptedSecret = options.twoFactorCrypto
            ? await options.twoFactorCrypto.encrypt(formatBase32TwoFactorSecret(plainSecret))
            : await encryptTotpSecret(plainSecret, appSecret);
          const encryptedBackupCodes = options.twoFactorCrypto
            ? await options.twoFactorCrypto.encrypt(JSON.stringify(backupCodes))
            : await encryptTotpSecret(JSON.stringify(backupCodes), appSecret);

          const existing = await adapter.findOne<{ id: string }>({
            model: "twoFactor",
            where: [{ field: "userId", value: authCtx.user.id }],
          });
          if (existing) {
            await adapter.update({
              model: "twoFactor",
              where: [{ field: "id", value: existing.id }],
              update: {
                secret: encryptedSecret,
                backupCodes: encryptedBackupCodes,
                verified: false,
                failedVerificationCount: 0,
                lockedUntil: null,
              },
            });
          } else {
            await adapter.create({
              model: "twoFactor",
              data: {
                userId: authCtx.user.id,
                secret: encryptedSecret,
                backupCodes: encryptedBackupCodes,
                verified: false,
                failedVerificationCount: 0,
                lockedUntil: null,
              },
            });
          }

          return jsonResponse({
            secret: plainSecret,
            otpauthUri: buildTotpUri({
              issuer: normalizeAppName(options.appName),
              accountName: isSyntheticEmailAddress(authCtx.user.email)
                ? authCtx.user.name || authCtx.user.id
                : authCtx.user.email,
              secret: plainSecret,
            }),
            backupCodes,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    verifyAccount2fa: createAuthEndpoint(
      "/platform/account/2fa/verify",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);
          const code = typeof body.code === "string" ? body.code.trim() : "";

          const ok = await verifyUserTotp(adapter, authCtx.user.id, code, getAppSecret(ctx, options), {
            requireVerified: false,
            twoFactorCrypto: options.twoFactorCrypto,
          });
          if (!ok) {
            throw new AppError("invalid_request", "6 位 TOTP 验证码不正确或已过期");
          }

          await adapter.update({
            model: "twoFactor",
            where: [{ field: "userId", value: authCtx.user.id }],
            update: { verified: true, failedVerificationCount: 0, lockedUntil: null },
          });
          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { twoFactorEnabled: true, updatedAt: new Date() },
          });
          await recordStepUp(adapter, authCtx.session.id, authCtx.user.id);

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.2fa.enable",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ twoFactorEnabled: true });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    disableAccount2fa: createAuthEndpoint(
      "/platform/account/2fa/disable",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const authCtx = await requireUserSession(ctx, options, true);
          const adapter = getAdapter(ctx);
          const actor = await resolveActorAccess(adapter, authCtx.user);
          if (actor.isAnyAdmin && options.requireAdmin2FA !== false) {
            throw new AppError("forbidden", "管理员账号受强制 2FA 策略保护，不能关闭双因素认证");
          }
          const body = await readJsonBody(ctx);
          const code = typeof body.code === "string" ? body.code.trim() : "";
          const valid = await verifyUserTotp(adapter, authCtx.user.id, code, getAppSecret(ctx, options), {
            requireVerified: true,
            twoFactorCrypto: options.twoFactorCrypto,
          });
          if (!valid) {
            throw new AppError("forbidden", "请输入当前有效的 6 位 TOTP 验证码以关闭 2FA");
          }

          await adapter.delete({
            model: "twoFactor",
            where: [{ field: "userId", value: authCtx.user.id }],
          });
          await adapter.update({
            model: "user",
            where: [{ field: "id", value: authCtx.user.id }],
            update: { twoFactorEnabled: false, updatedAt: new Date() },
          });

          await writeAuditLog(adapter, {
            actorId: authCtx.user.id,
            actorRole: "user",
            action: "account.2fa.disable",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ twoFactorEnabled: false });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // B. 管理员用户管理：全局用户池、全局封禁、租户阻断、墓碑查询（FR-B28 / FR-B47 / FR-B09）
    // =========================================================================

  };
}

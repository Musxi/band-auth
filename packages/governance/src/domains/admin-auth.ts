import { createAuthEndpoint } from "@better-auth/core/api";
import {
isAppError,
normalizeAppName,AppError
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
buildTotpUri,encryptTotpSecret,formatBase32TwoFactorSecret,
generateBackupCodes,generateTotpSecret
} from "../crypto.ts";
import {
assertAdminWriteSecurity,
canAccessSite,
canAccessTenant,
getActiveStepUp,
getClientIp,recordStepUp,toEpochMs,validateWriteOrigin,
verifyUserTotp,
type GovernancePluginOptions
} from "../security.ts";
import {
formatJwksKeySummary
} from "../policy-enforcement.ts";
import {
errorResponse,getAdapter,
getAppSecret,getRequestHeaders,
guardWriteRequest,
jsonResponse,
loadPlatformPolicy,readJsonBody,requireSessionAndActor,type SiteRow,type TenantRow
} from "./shared.ts";

export function buildAdminAuthEndpoints(options: GovernancePluginOptions = {}) {
  return {
    getMe: createAuthEndpoint(
      "/platform/me",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { authCtx, actor } = await requireSessionAndActor(ctx);
          const adapter = getAdapter(ctx);
          const stepUp = await getActiveStepUp(adapter, authCtx.session.id);

          const visibleModules: string[] = [];
          if (actor.isPlatformAdmin) {
            visibleModules.push(
              "overview",
              "tenants",
              "users",
              "sessions",
              "policies",
              "audit",
              "admins",
              "upgrades",
            );
          } else if (actor.effectiveRole === "tenant_admin" || actor.effectiveRole === "site_admin") {
            visibleModules.push("overview", "tenants", "audit");
          }

          return jsonResponse({
            user: {
              id: authCtx.user.id,
              email: authCtx.user.email,
              name: authCtx.user.name,
              emailVerified: Boolean(authCtx.user.emailVerified),
              role: authCtx.user.role ?? "user",
              twoFactorEnabled: Boolean(authCtx.user.twoFactorEnabled),
            },
            access: {
              effectiveRole: actor.effectiveRole,
              platformRole: actor.platformRole,
              isAnyAdmin: actor.isAnyAdmin,
              isPlatformAdmin: actor.isPlatformAdmin,
              isReadOnly: actor.isReadOnly,
              tenantGrants: actor.tenantGrants,
              clientGrants: actor.clientGrants,
              visibleModules,
              canWriteTenants: actor.platformRole === "super_admin",
              canManageTenantPolicy:
                actor.platformRole === "super_admin" ||
                actor.tenantGrants.some((g) => g.role === "tenant_admin" && g.siteId === null),
              canCreateSites:
                actor.platformRole === "super_admin" ||
                actor.tenantGrants.some((g) => g.role === "tenant_admin" && g.siteId === null),
              canWriteSites:
                actor.platformRole === "super_admin" ||
                actor.platformRole === "operator" ||
                actor.effectiveRole === "tenant_admin" ||
                actor.effectiveRole === "site_admin",
              canRotateSecret:
                actor.platformRole === "super_admin" || actor.effectiveRole === "tenant_admin",
              canManagePlatformPolicy: actor.platformRole === "super_admin",
              canManageAdmins: actor.platformRole === "super_admin",
            },
            security: {
              requireAdmin2FA: options.requireAdmin2FA !== false,
              twoFactorEnabled: Boolean(authCtx.user.twoFactorEnabled),
              stepUpActive: Boolean(stepUp),
              stepUpExpiresAt: stepUp?.expiresAt ?? null,
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 2. 管理员 2FA 绑定与 5 分钟 Step-Up（FR-B31 / FR-B33）
    // =========================================================================
    setupAdmin2fa: createAuthEndpoint(
      "/platform/admin/2fa/setup",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const headers = getRequestHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", "写请求来源不被信任");
          }
          const { authCtx, actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "仅管理员可初始化后台 2FA");
          }

          const adapter = getAdapter(ctx);
          const body = await readJsonBody(ctx);

          // 安全防护：若管理员已启用 2FA，严禁未完成 step-up 就重置或覆写 TOTP 密钥
          if (authCtx.user.twoFactorEnabled) {
            try {
              await assertAdminWriteSecurity({
                adapter,
                authCtx,
                options,
                requireStepUp: true,
                totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
                appSecret: getAppSecret(ctx, options),
              });
            } catch (err) {
              await writeAuditLog(adapter, {
                actorId: actor.userId,
                actorRole: actor.effectiveRole,
                action: "admin.2fa.setup",
                targetType: "user",
                targetId: authCtx.user.id,
                result: "denied",
                reason: isAppError(err) ? err.code : "step_up_required",
                ipAddress: getClientIp(headers),
              });
              throw err;
            }
          }

          const plainSecret = generateTotpSecret();
          const backupCodes = generateBackupCodes(8);
          const appSecret = getAppSecret(ctx, options);

          // 使用 Better Auth 官方 symmetricEncrypt 加密存储（base32:<secret> 与加密 backupCodes），
          // 确保与官方 /two-factor/verify-totp 及 /two-factor/verify-backup-code 100% 互通。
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

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "admin.2fa.setup",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            ipAddress: getClientIp(headers),
          });

          return jsonResponse({
            secret: plainSecret,
            otpauthUri: buildTotpUri({
              issuer: normalizeAppName(options.appName),
              accountName: authCtx.user.email,
              secret: plainSecret,
            }),
            backupCodes,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    verifyAdmin2fa: createAuthEndpoint(
      "/platform/admin/2fa/verify",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const headers = getRequestHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", "写请求来源不被信任");
          }
          const { authCtx, actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "仅管理员可完成后台 2FA 绑定");
          }

          const body = await readJsonBody(ctx);
          const code = typeof body.code === "string" ? body.code.trim() : "";
          if (!/^\d{6}$/.test(code)) {
            throw new AppError("invalid_request", "请输入 6 位 TOTP 验证码");
          }

          const adapter = getAdapter(ctx);
          const ok = await verifyUserTotp(adapter, authCtx.user.id, code, getAppSecret(ctx, options), {
            requireVerified: false,
            twoFactorCrypto: options.twoFactorCrypto,
          });
          if (!ok) {
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "admin.2fa.verify",
              targetType: "user",
              targetId: authCtx.user.id,
              result: "denied",
              reason: "invalid_totp",
              ipAddress: getClientIp(headers),
            });
            throw new AppError("invalid_request", "TOTP 验证码错误或已过期");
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
          const stepUp = await recordStepUp(adapter, authCtx.session.id, authCtx.user.id);

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "admin.2fa.verify",
            targetType: "user",
            targetId: authCtx.user.id,
            result: "success",
            ipAddress: getClientIp(headers),
          });

          return jsonResponse({
            twoFactorEnabled: true,
            stepUpExpiresAt: stepUp.expiresAt,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    verifyAdminStepUp: createAuthEndpoint(
      "/platform/admin/step-up",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const headers = getRequestHeaders(ctx);
          const originCheck = validateWriteOrigin(headers, options, ctx.request?.url);
          if (!originCheck.ok) {
            throw new AppError("invalid_origin", "写请求来源不被信任");
          }
          const { authCtx, actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "仅管理员可执行 step-up 验证");
          }
          if (!authCtx.user.twoFactorEnabled) {
            throw new AppError("two_factor_required", "请先启用 2FA 后再执行 step-up 验证");
          }

          const body = await readJsonBody(ctx);
          const code = typeof body.code === "string" ? body.code.trim() : "";
          const adapter = getAdapter(ctx);
          const valid = await verifyUserTotp(
            adapter,
            authCtx.user.id,
            code,
            getAppSecret(ctx, options),
            {
              requireVerified: true,
              twoFactorCrypto: options.twoFactorCrypto,
            },
          );
          if (!valid) {
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "admin.step_up",
              targetType: "session",
              targetId: authCtx.session.id,
              result: "denied",
              reason: "invalid_totp",
              ipAddress: getClientIp(headers),
            });
            throw new AppError("step_up_required", "TOTP 验证码错误或已过期");
          }

          const stepUp = await recordStepUp(adapter, authCtx.session.id, authCtx.user.id);
          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "admin.step_up",
            targetType: "session",
            targetId: authCtx.session.id,
            result: "success",
            ipAddress: getClientIp(headers),
          });

          return jsonResponse({
            stepUpActive: true,
            verifiedAt: stepUp.verifiedAt,
            expiresAt: stepUp.expiresAt,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 3. 总览指标（GET /platform/overview，FR-B27）
    // =========================================================================
    getOverview: createAuthEndpoint(
      "/platform/overview",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看管理总览");
          }
          const adapter = getAdapter(ctx);

          const [tenants, sites, platformPolicy] = await Promise.all([
            adapter.findMany<TenantRow>({ model: "cidTenant", limit: 500 }),
            adapter.findMany<SiteRow>({ model: "cidTenantSite", limit: 1000 }),
            loadPlatformPolicy(adapter),
          ]);

          const visibleTenants = actor.isPlatformAdmin
            ? tenants
            : tenants.filter((t) => canAccessTenant(actor, t.id, "read"));
          const visibleSites = actor.isPlatformAdmin
            ? sites
            : sites.filter((s) =>
                canAccessSite(
                  actor,
                  { tenantId: s.tenantId, siteId: s.id, clientId: s.clientId },
                  "read",
                ),
              );

          let totalUsers = 0;
          let allSessions: Array<{ createdAt: Date | string }> = [];
          if (actor.isPlatformAdmin) {
            if (options.db) {
              const [uCnt, sRows] = await Promise.all([
                options.db
                  .prepare(`SELECT COUNT(*) AS "cnt" FROM "user"`)
                  .bind()
                  .all<{ cnt: number }>(),
                options.db
                  .prepare(`SELECT "createdAt" FROM "session" ORDER BY "createdAt" DESC LIMIT 500`)
                  .bind()
                  .all<{ createdAt: Date | string }>(),
              ]);
              totalUsers = Number(uCnt.results?.[0]?.cnt ?? 0);
              allSessions = sRows.results ?? [];
            } else {
              totalUsers = await adapter.count({ model: "user" });
              allSessions = await adapter.findMany<{ createdAt: Date | string }>({
                model: "session",
                limit: 500,
              });
            }
          }
          const startOfToday = new Date();
          startOfToday.setUTCHours(0, 0, 0, 0);
          const todaySessions = allSessions.filter(
            (s) => toEpochMs(s.createdAt) >= startOfToday.getTime(),
          ).length;

          const [outboxRows, receiptRows] = actor.isPlatformAdmin
            ? await Promise.all([
                adapter.findMany<{ status: string }>({ model: "cidEventOutbox", limit: 500 }),
                adapter.findMany<{ status: string; latencyMs?: number | null }>({
                  model: "cidEventReceipt",
                  limit: 1000,
                }),
              ])
            : [[], []];
          const pendingOutboxEvents = outboxRows.filter((r) => r.status === "pending").length;
          const failedOutboxEvents = outboxRows.filter((r) => r.status === "failed").length;
          const deadLetterOutboxEvents = outboxRows.filter((r) => r.status === "dead_letter").length;
          const deliveredOutboxEvents = outboxRows.filter((r) => r.status === "delivered").length;

          const deliveredReceipts = receiptRows.filter((r) => r.status === "delivered");
          const latencies = deliveredReceipts
            .map((r) => r.latencyMs)
            .filter((v): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0)
            .sort((a, b) => a - b);
          const outboxP95LatencyMs =
            latencies.length > 0
              ? latencies[
                  Math.min(latencies.length - 1, Math.max(0, Math.ceil(latencies.length * 0.95) - 1))
                ]!
              : null;
          const outboxSuccessRate =
            receiptRows.length > 0
              ? Number((deliveredReceipts.length / receiptRows.length).toFixed(4))
              : null;

          const recentAuditCount = await adapter.count({ model: "cidAuditLog" });

          return jsonResponse({
            scope: actor.isPlatformAdmin ? "platform" : actor.effectiveRole,
            metrics: {
              totalUsers,
              activeTenants: visibleTenants.filter((t) => t.status === "active").length,
              totalTenants: visibleTenants.length,
              activeSites: visibleSites.filter((s) => s.status === "active" && !s.deletedAt).length,
              totalSites: visibleSites.filter((s) => !s.deletedAt).length,
              todaySessions,
              pendingOutboxEvents,
              failedOutboxEvents,
              deadLetterOutboxEvents,
              deliveredOutboxEvents,
              outboxP95LatencyMs,
              outboxSuccessRate,
              recentAuditCount,
            },
            platformPolicy,
            capabilities: options.capabilities ?? {},
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 4. 平台级基线策略（GET/PUT /platform/policy）
    getJwksStatus: createAuthEndpoint(
      "/platform/jwks/status",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isAnyAdmin) {
            throw new AppError("forbidden", "无权查看 JWKS 密钥状态");
          }
          const adapter = getAdapter(ctx);
          const rows = await adapter.findMany<{
            id: string;
            alg?: string | null;
            crv?: string | null;
            createdAt: Date | string;
            expiresAt?: Date | string | null;
          }>({
            model: "jwks",
            limit: 100,
            sortBy: { field: "createdAt", direction: "desc" },
          });
          return jsonResponse({
            keys: rows.map((row) => formatJwksKeySummary(row)),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    rotateJwks: createAuthEndpoint(
      "/platform/jwks/rotate",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "platform.jwks.rotate",
            targetType: "jwks",
            targetId: "default",
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });
          if (typeof options.rotateJwkKey !== "function") {
            throw new AppError("forbidden", "当前运行态未启用 JWT/JWKS 轮换能力");
          }

          const adapter = getAdapter(ctx);
          const existingRows = await adapter.findMany<{
            id: string;
            expiresAt?: Date | string | null;
          }>({
            model: "jwks",
            limit: 100,
            sortBy: { field: "createdAt", direction: "desc" },
          });

          const nowDate = new Date();
          // 将旧的尚未标记过期的 active key 设为立即进入 30 天 gracePeriod（旧 token 在过渡期内仍可被 /jwks 验签）
          for (const oldRow of existingRows) {
            if (!oldRow.expiresAt) {
              await adapter.update({
                model: "jwks",
                where: [{ field: "id", value: oldRow.id }],
                update: { expiresAt: nowDate },
              });
            }
          }

          const created = await options.rotateJwkKey({
            adapter,
            secret: getAppSecret(ctx, options),
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "platform.jwks.rotate",
            targetType: "jwks",
            targetId: created.id,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              newKid: created.id,
              alg: created.alg,
              rotatedPreviousCount: existingRows.filter((r) => !r.expiresAt).length,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({ rotated: true, newKey: created });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

  };
}

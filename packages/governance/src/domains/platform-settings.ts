/**
 * 平台全局配置管理域（ADR-004）：
 * - GET/PUT /platform/settings 读写 tenantSelfSignup 等全局开户开关（默认 false）。
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { getClientIp, toIsoString, type GovernancePluginOptions } from "../security.ts";
import {
  errorResponse,
  getAdapter,
  getRequestHeaders,
  guardWriteRequest,
  jsonResponse,
  readJsonBody,
  requireSessionAndActor,
} from "./shared.ts";

interface PlatformSettingsRow {
  id: string;
  key: string;
  tenantSelfSignup: boolean | number;
  updatedBy?: string | null;
  updatedAt: Date | string;
}

export function buildPlatformSettingsEndpoints(options: GovernancePluginOptions = {}) {
  return {
    getPlatformSettings: createAuthEndpoint(
      "/platform/settings",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const { actor } = await requireSessionAndActor(ctx);
          if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "仅平台级管理员可查看平台全局设置");
          }

          const adapter = getAdapter(ctx);
          const row = await adapter.findOne<PlatformSettingsRow>({
            model: "cidPlatformSettings",
            where: [{ field: "key", value: "default" }],
          });

          return jsonResponse({
            settings: {
              key: "default",
              tenantSelfSignup: Boolean(row?.tenantSelfSignup ?? false),
              updatedBy: row?.updatedBy ?? null,
              updatedAt: row?.updatedAt ? toIsoString(row.updatedAt) : null,
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    updatePlatformSettings: createAuthEndpoint(
      "/platform/settings",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "platform.settings.update",
            targetType: "platform_settings",
            targetId: "default",
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => a.platformRole === "super_admin",
          });

          if (typeof body.tenantSelfSignup !== "boolean") {
            throw new AppError("invalid_request", "tenantSelfSignup 必须为布尔值");
          }

          const adapter = getAdapter(ctx);
          const existing = await adapter.findOne<PlatformSettingsRow>({
            model: "cidPlatformSettings",
            where: [{ field: "key", value: "default" }],
          });
          const now = new Date();
          if (existing) {
            await adapter.update({
              model: "cidPlatformSettings",
              where: [{ field: "id", value: existing.id }],
              update: {
                tenantSelfSignup: body.tenantSelfSignup,
                updatedBy: actor.userId,
                updatedAt: now,
              },
            });
          } else {
            await adapter.create({
              model: "cidPlatformSettings",
              data: {
                key: "default",
                tenantSelfSignup: body.tenantSelfSignup,
                updatedBy: actor.userId,
                updatedAt: now,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "platform.settings.update",
            poolId: options.poolContext?.poolId ?? null,
            targetType: "platform_settings",
            targetId: "default",
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: { tenantSelfSignup: body.tenantSelfSignup },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            settings: {
              key: "default",
              tenantSelfSignup: body.tenantSelfSignup,
              updatedBy: actor.userId,
              updatedAt: now.toISOString(),
            },
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

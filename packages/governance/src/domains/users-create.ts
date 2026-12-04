/**
 * 控制台管理员直接创建 / 邀请用户端点（ADR-005 / M2）：
 * - POST /platform/users（独立拆分以避免 users.ts 超 800 行限制）
 * - 支持指定 poolId / tenantId、设置初始临时密码与发送邀请提示，严格 Step-Up 核验与审计记录。
 */
import { createAuthEndpoint } from "@better-auth/core/api";
import { AppError, PLATFORM_POOL_ID } from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import { canAccessTenant, getClientIp, toIsoString, type GovernancePluginOptions } from "../security.ts";
import { createPoolUserAccount } from "./m2m-auth.ts";
import { ensureTenantDefaultPool } from "./pools.ts";
import {
  errorResponse,
  getAdapter,
  getRequestHeaders,
  guardWriteRequest,
  jsonResponse,
  readJsonBody,
  resolveTargetPoolAdapter,
  type PoolRow,
  type TenantRow,
} from "./shared.ts";

export function buildUserCreateEndpoint(options: GovernancePluginOptions = {}) {
  return {
    adminCreatePoolUser: createAuthEndpoint(
      "/platform/users",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const requestedPoolId = typeof body.poolId === "string" ? body.poolId.trim() : "";
          const requestedTenantId = typeof body.tenantId === "string" ? body.tenantId.trim() : "";

          // R1-1：在查询 cidUserPool 或 ensureTenantDefaultPool 写库之前，先完成 Origin、会话、RBAC 与 Step-Up 守卫
          const preCheckTenantId =
            requestedTenantId ||
            (options.poolContext && options.poolContext.tenantId !== "platform"
              ? options.poolContext.tenantId
              : null);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "user.admin.create",
            targetType: "user",
            tenantId: preCheckTenantId,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) => {
              if (a.platformRole === "super_admin" || a.platformRole === "operator") return true;
              if (preCheckTenantId) return canAccessTenant(a, preCheckTenantId, "manage");
              return a.tenantGrants.some((g) => g.role === "tenant_admin" && g.siteId === null);
            },
          });

          let targetTenantId: string | null = preCheckTenantId;
          let targetPoolId = requestedPoolId || options.poolContext?.poolId || PLATFORM_POOL_ID;

          if (requestedPoolId && requestedPoolId !== PLATFORM_POOL_ID) {
            const pool = await adapter.findOne<PoolRow>({
              model: "cidUserPool",
              where: [{ field: "id", value: requestedPoolId }],
            });
            // 未命中或跨租户越权时统一拒绝，绝不向非平台管理员泄露池存在性
            if (!pool) {
              if (actor.isPlatformAdmin) {
                throw new AppError("not_found", "指定的用户池不存在");
              }
              throw new AppError("forbidden", "无权在目标用户池创建用户");
            }
            if (!actor.isPlatformAdmin && !canAccessTenant(actor, pool.tenantId, "manage")) {
              throw new AppError("forbidden", "无权在目标用户池创建用户");
            }
            if (requestedTenantId && pool.tenantId !== requestedTenantId) {
              throw new AppError("pool_mismatch", "指定的用户池不属于目标租户");
            }
            targetTenantId = pool.tenantId;
            targetPoolId = pool.id;
          } else if (requestedTenantId) {
            const tenant = await adapter.findOne<TenantRow>({
              model: "cidTenant",
              where: [{ field: "id", value: requestedTenantId }],
            });
            if (!tenant) {
              throw new AppError("not_found", "目标租户不存在");
            }
            const defaultPool = await ensureTenantDefaultPool(adapter, requestedTenantId);
            targetPoolId = defaultPool.id;
          } else if (options.poolContext && options.poolContext.tenantId !== "platform") {
            targetTenantId = options.poolContext.tenantId;
            targetPoolId = options.poolContext.poolId;
          } else if (!actor.isPlatformAdmin) {
            throw new AppError("forbidden", "缺少目标租户或用户池权限范围");
          }

          if (
            options.poolContext &&
            options.poolContext.mode !== "platform" &&
            targetPoolId !== options.poolContext.poolId
          ) {
            throw new AppError("pool_mismatch", "禁止跨用户池创建用户");
          }

          const email = typeof body.email === "string" ? body.email : "";
          const name = typeof body.name === "string" ? body.name : "";
          const password = typeof body.password === "string" ? body.password : null;
          const poolAdapter = resolveTargetPoolAdapter(options, adapter, targetPoolId);

          const { user } = await createPoolUserAccount({
            ctx,
            options,
            adapter,
            poolAdapter,
            poolId: targetPoolId,
            email,
            name,
            password,
            emailVerified: typeof body.emailVerified === "boolean" ? body.emailVerified : true,
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "user.admin.create",
            tenantId: targetTenantId,
            poolId: targetPoolId,
            targetType: "user",
            targetId: user.id,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              poolId: targetPoolId,
              hasPassword: Boolean(password),
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              user: {
                id: user.id,
                email: user.email,
                name: user.name,
                poolId: targetPoolId,
                emailVerified: Boolean(user.emailVerified),
                createdAt: toIsoString(user.createdAt),
              },
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),
  };
}

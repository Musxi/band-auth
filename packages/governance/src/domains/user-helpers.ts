import type { GenericAdapter, GovernancePluginOptions } from "../security.ts";
import type { PoolRow } from "./shared.ts";

/** 查找目标用户（池适配器未命中且允许时回退 D1 直查） */
export async function findTargetUserRow(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  userId: string,
  includeDbFallback: boolean,
): Promise<{ id: string; role?: string | null; poolId?: string | null } | null> {
  const fromAdapter = await adapter.findOne<{
    id: string;
    role?: string | null;
    poolId?: string | null;
  }>({
    model: "user",
    where: [{ field: "id", value: userId }],
  });
  if (fromAdapter || !includeDbFallback || !options.db) return fromAdapter;
  const res = await options.db
    .prepare(`SELECT "id", "role", "poolId" FROM "user" WHERE "id" = ? LIMIT 1`)
    .bind(userId)
    .all<{ id: string; role?: string | null; poolId?: string | null }>();
  return res.results?.[0] ?? null;
}

/** 判断是否处于“无跨池适配器工厂但持有 D1 直连”的跨池管理场景 */
export function isCrossPoolWithoutFactory(
  options: GovernancePluginOptions,
  targetPoolId?: string | null,
): boolean {
  return Boolean(
    !options.getPoolAdapter &&
      options.db &&
      targetPoolId &&
      options.poolContext &&
      targetPoolId !== options.poolContext.poolId,
  );
}

/** 解析目标用户池对应的租户 ID */
export async function resolvePoolTenantId(
  adapter: GenericAdapter,
  options: GovernancePluginOptions,
  poolId?: string | null,
): Promise<string | null> {
  if (options.poolContext?.tenantId && options.poolContext.tenantId !== "platform") {
    return options.poolContext.tenantId;
  }
  if (!poolId || poolId === "platform") return null;
  const pool = await adapter
    .findOne<PoolRow>({ model: "cidUserPool", where: [{ field: "id", value: poolId }] })
    .catch(() => null);
  return pool?.tenantId ?? null;
}

/** 更新用户在目标池的封禁/解封状态，并返回是否走了跨池 D1 直连分支 */
export async function applyUserBanState(
  options: GovernancePluginOptions,
  poolAdapter: GenericAdapter,
  targetUserId: string,
  targetPoolId: string | null | undefined,
  state: { banned: boolean; reason: string | null; banExpires: Date | null; now: Date },
): Promise<boolean> {
  const crossPoolNoFactory = isCrossPoolWithoutFactory(options, targetPoolId);
  if (crossPoolNoFactory && options.db) {
    await options.db
      .prepare(
        `UPDATE "user" SET "banned" = ?, "banReason" = ?, "banExpires" = ?, "updatedAt" = ? WHERE "id" = ?`,
      )
      .bind(
        state.banned ? 1 : 0,
        state.reason,
        state.banExpires ? state.banExpires.toISOString() : null,
        state.now.toISOString(),
        targetUserId,
      )
      .run?.();
    return true;
  }
  await poolAdapter.update({
    model: "user",
    where: [{ field: "id", value: targetUserId }],
    update: {
      banned: state.banned,
      banReason: state.reason,
      banExpires: state.banExpires,
      updatedAt: state.now,
    },
  });
  return false;
}

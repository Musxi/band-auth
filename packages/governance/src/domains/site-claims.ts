import { createAuthEndpoint } from "@better-auth/core/api";
import {
  AppError,
  OIDC_RESERVED_CLAIMS,
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
constantTimeEqual,verifyStoredClientSecretValue
} from "../crypto.ts";
import {
canAccessSite,
canAccessTenant,getClientIp,
parseBasicCredentials,safeParseJsonArray,type GovernancePluginOptions
} from "../security.ts";
import {
computeSubForSite,
errorResponse,getAdapter,getPairwiseSecret,
getRequestHeaders,
guardWriteRequest,
jsonResponse,loadSiteBundle,readJsonBody,
readParam,
readQueryParam,
requireSessionAndActor,
resolveTargetPoolAdapter,
} from "./shared.ts";

export function buildSiteClaimsEndpoints(options: GovernancePluginOptions = {}) {
  return {
    defineSiteClaim: createAuthEndpoint(
      "/platform/sites/:siteId/claims",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.claim_definition.upsert",
            targetType: "claim_definition",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            checkRole: (a) =>
              a.platformRole === "super_admin" ||
              canAccessTenant(a, bundle.site.tenantId, "manage"),
          });

          const claimName = typeof body.claimName === "string" ? body.claimName.trim() : "";
          if (!/^[a-z][a-z0-9_]{1,48}$/.test(claimName)) {
            throw new AppError("invalid_request", "claimName 必须为小写字母开头的字母/数字/下划线（2~49 字符）");
          }
          if (OIDC_RESERVED_CLAIMS.has(claimName)) {
            throw new AppError("invalid_request", `claimName "${claimName}" 为协议保留字段`);
          }

          const valueType =
            body.valueType === "boolean" ||
            body.valueType === "number" ||
            body.valueType === "string[]"
              ? body.valueType
              : "string";
          const maxLength =
            typeof body.maxLength === "number" && body.maxLength >= 1 && body.maxLength <= 1024
              ? Math.floor(body.maxLength)
              : 1024;
          const tenantWritable = Boolean(body.tenantWritable);

          const existing = await adapter.findOne<{ id: string }>({
            model: "cidClaimDefinition",
            where: [
              { field: "clientId", value: bundle.site.clientId },
              { field: "claimName", value: claimName },
            ],
          });
          const now = new Date();
          let defId = existing?.id ?? "";
          if (existing) {
            await adapter.update({
              model: "cidClaimDefinition",
              where: [{ field: "id", value: existing.id }],
              update: { valueType, maxLength, tenantWritable },
            });
          } else {
            const createdDef = await adapter.create<{ id: string }>({
              model: "cidClaimDefinition",
              data: {
                clientId: bundle.site.clientId,
                claimName,
                valueType,
                maxLength,
                tenantWritable,
                createdAt: now,
              },
            });
            defId = createdDef.id;
          }

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.claim_definition.upsert",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "claim_definition",
            targetId: defId,
            result: "success",
            snapshot: { claimName, valueType, maxLength, tenantWritable },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              definition: {
                id: defId,
                clientId: bundle.site.clientId,
                claimName,
                valueType,
                maxLength,
                tenantWritable,
              },
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    readSiteClaims: createAuthEndpoint(
      "/platform/sites/:siteId/claims",
      { method: "GET", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);
          const headers = getRequestHeaders(ctx);
          const basic = parseBasicCredentials(headers);

          if (basic) {
            if (basic.clientId !== bundle.site.clientId) {
              throw new AppError("forbidden", "跨 client 访问 claim 被拒绝");
            }
            const ok = await verifyStoredClientSecretValue(
              basic.clientSecret,
              bundle.client.clientSecret ?? "",
            );
            if (!ok || bundle.client.disabled) {
              throw new AppError("unauthorized", "客户端凭据无效或站点已停用");
            }
          } else {
            const { actor } = await requireSessionAndActor(ctx);
            if (
              !canAccessSite(
                actor,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "read",
              )
            ) {
              throw new AppError("forbidden", "无权读取该站点 claim");
            }
          }

          const targetSub = readQueryParam(ctx, "sub")?.trim() || null;
          const defs = await adapter.findMany<{
            id: string;
            claimName: string;
            valueType: string;
            maxLength: number;
            tenantWritable: boolean | number;
          }>({
            model: "cidClaimDefinition",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            limit: 100,
          });

          if (!targetSub) {
            return jsonResponse({
              clientId: bundle.site.clientId,
              definitions: defs.map((d) => ({
                ...d,
                tenantWritable: Boolean(d.tenantWritable),
              })),
            });
          }

          // 通过本站有效授权用户集合定位 sub 对应 userId（排除已撤销的 cidSiteGrant，常量时间全量扫描）
          const grants = await adapter.findMany<{
            userId: string;
            status: string;
            revokedAt?: Date | string | null;
          }>({
            model: "cidSiteGrant",
            where: [{ field: "siteId", value: bundle.site.id }],
            limit: 500,
          });
          const poolAdapter = resolveTargetPoolAdapter(options, adapter, bundle.site.poolId);
          const consents = await poolAdapter.findMany<{ userId?: string | null }>({
            model: "oauthConsent",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            limit: 500,
          });
          const candidateIds = new Set<string>();
          for (const g of grants) {
            if (g.status === "active" && !g.revokedAt) candidateIds.add(g.userId);
          }
          for (const c of consents) if (c.userId) candidateIds.add(c.userId);

          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
          let matchedUserId: string | null = null;
          for (const uid of candidateIds) {
            const { sub } = await computeSubForSite({
              userId: uid,
              tenantSlug: bundle.tenant.slug,
              poolSlug: bundle.pool?.slug ?? null,
              redirectUris,
              subStrategy: bundle.site.subStrategy,
              subScope: bundle.effectivePolicy.subScope,
              pairwiseSecret: getPairwiseSecret(options),
            });
            if (constantTimeEqual(sub, targetSub) && matchedUserId === null) {
              matchedUserId = uid;
            }
          }

          if (!matchedUserId) {
            return jsonResponse({ clientId: bundle.site.clientId, sub: targetSub, claims: {} });
          }

          const rows = await adapter.findMany<{
            claimName: string;
            valueJson: string;
            source: string;
            updatedAt: Date | string;
          }>({
            model: "cidUserSiteClaim",
            where: [
              { field: "clientId", value: bundle.site.clientId },
              { field: "userId", value: matchedUserId },
            ],
            limit: 100,
          });
          const claims: Record<string, unknown> = {};
          for (const r of rows) {
            try {
              claims[r.claimName] = JSON.parse(r.valueJson);
            } catch {
              claims[r.claimName] = r.valueJson;
            }
          }

          return jsonResponse({
            clientId: bundle.site.clientId,
            sub: targetSub,
            claims,
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    writeSiteClaims: createAuthEndpoint(
      "/platform/sites/:siteId/claims",
      { method: "PUT", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);
          const headers = getRequestHeaders(ctx);
          const basic = parseBasicCredentials(headers);

          let source: "tenant" | "platform" = "tenant";
          let actorId: string | null = null;
          let actorRole = "tenant_client";

          if (basic) {
            if (basic.clientId !== bundle.site.clientId) {
              await writeAuditLog(adapter, {
                actorId: `client:${basic.clientId}`,
                actorRole: "tenant_client",
                action: "site.claim.write",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "user_site_claim",
                targetId: bundle.site.clientId,
                result: "denied",
                reason: "cross_client_basic_auth",
                ipAddress: getClientIp(headers),
              });
              throw new AppError("forbidden", "跨 client 写入 claim 被拒绝");
            }
            const ok = await verifyStoredClientSecretValue(
              basic.clientSecret,
              bundle.client.clientSecret ?? "",
            );
            if (!ok || bundle.client.disabled) {
              await writeAuditLog(adapter, {
                actorId: `client:${bundle.site.clientId}`,
                actorRole: "tenant_client",
                action: "site.claim.write",
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                targetType: "user_site_claim",
                targetId: bundle.site.clientId,
                result: "denied",
                reason: bundle.client.disabled ? "client_disabled" : "invalid_client_secret",
                ipAddress: getClientIp(headers),
              });
              throw new AppError("unauthorized", "客户端凭据无效或站点已停用");
            }
            source = "tenant";
            actorId = `client:${bundle.site.clientId}`;
          } else {
            const { actor } = await guardWriteRequest({
              ctx,
              options,
              action: "site.claim.write",
              targetType: "user_site_claim",
              tenantId: bundle.site.tenantId,
              siteId: bundle.site.id,
              checkRole: (a) =>
                a.platformRole === "super_admin" ||
                canAccessSite(
                  a,
                  {
                    tenantId: bundle.site.tenantId,
                    siteId: bundle.site.id,
                    clientId: bundle.site.clientId,
                  },
                  "write",
                ),
            });
            source = actor.platformRole === "super_admin" ? "platform" : "tenant";
            actorId = actor.userId;
            actorRole = actor.effectiveRole;
          }

          const targetSub = typeof body.sub === "string" ? body.sub.trim() : "";
          const claimName = typeof body.claimName === "string" ? body.claimName.trim() : "";
          if (!targetSub || !claimName) {
            throw new AppError("invalid_request", "缺少 sub 或 claimName");
          }
          if (OIDC_RESERVED_CLAIMS.has(claimName)) {
            throw new AppError("invalid_request", `claimName "${claimName}" 为协议保留字段`);
          }

          const def = await adapter.findOne<{
            id: string;
            valueType: string;
            maxLength: number;
            tenantWritable: boolean | number;
          }>({
            model: "cidClaimDefinition",
            where: [
              { field: "clientId", value: bundle.site.clientId },
              { field: "claimName", value: claimName },
            ],
          });
          if (!def) {
            throw new AppError("forbidden", `claim "${claimName}" 未在该站点登记`);
          }
          if (source === "tenant" && !def.tenantWritable) {
            throw new AppError("forbidden", `claim "${claimName}" 未开放 tenant_writable 权限`);
          }

          // 校验值类型与大小限制（FR-B44：单值 <= 1KB，数组 <= 20 项）
          const val = body.value;
          if (def.valueType === "string") {
            if (typeof val !== "string" || new TextEncoder().encode(val).length > def.maxLength) {
              throw new AppError("invalid_request", `claim "${claimName}" 必须为字符串且不超过 ${def.maxLength} 字节`);
            }
          } else if (def.valueType === "boolean") {
            if (typeof val !== "boolean") {
              throw new AppError("invalid_request", `claim "${claimName}" 必须为布尔值`);
            }
          } else if (def.valueType === "number") {
            if (typeof val !== "number" || !Number.isFinite(val)) {
              throw new AppError("invalid_request", `claim "${claimName}" 必须为有效数字`);
            }
          } else if (def.valueType === "string[]") {
            if (!Array.isArray(val) || val.length > 20 || val.some((x) => typeof x !== "string")) {
              throw new AppError("invalid_request", `claim "${claimName}" 必须为不超过 20 项的字符串数组`);
            }
            if (new TextEncoder().encode(JSON.stringify(val)).length > def.maxLength) {
              throw new AppError("invalid_request", `claim "${claimName}" 总大小超过 ${def.maxLength} 字节`);
            }
          }

          // 定位 sub 对应的有效授权 userId（排除已撤销的 cidSiteGrant，常量时间全量扫描）
          const grants = await adapter.findMany<{
            userId: string;
            status: string;
            revokedAt?: Date | string | null;
          }>({
            model: "cidSiteGrant",
            where: [{ field: "siteId", value: bundle.site.id }],
            limit: 500,
          });
          const poolAdapter = resolveTargetPoolAdapter(options, adapter, bundle.site.poolId);
          const consents = await poolAdapter.findMany<{ userId?: string | null }>({
            model: "oauthConsent",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            limit: 500,
          });
          const candidateIds = new Set<string>();
          for (const g of grants) {
            if (g.status === "active" && !g.revokedAt) candidateIds.add(g.userId);
          }
          for (const c of consents) if (c.userId) candidateIds.add(c.userId);

          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
          let matchedUserId: string | null = null;
          for (const uid of candidateIds) {
            const { sub } = await computeSubForSite({
              userId: uid,
              tenantSlug: bundle.tenant.slug,
              poolSlug: bundle.pool?.slug ?? null,
              redirectUris,
              subStrategy: bundle.site.subStrategy,
              subScope: bundle.effectivePolicy.subScope,
              pairwiseSecret: getPairwiseSecret(options),
            });
            if (constantTimeEqual(sub, targetSub) && matchedUserId === null) {
              matchedUserId = uid;
            }
          }
          if (!matchedUserId) {
            throw new AppError("not_found", "未找到该 sub 对应的本站授权用户");
          }

          const now = new Date();
          const existing = await adapter.findOne<{ id: string }>({
            model: "cidUserSiteClaim",
            where: [
              { field: "clientId", value: bundle.site.clientId },
              { field: "userId", value: matchedUserId },
              { field: "claimName", value: claimName },
            ],
          });
          const valueJson = JSON.stringify(val);
          if (existing) {
            await adapter.update({
              model: "cidUserSiteClaim",
              where: [{ field: "id", value: existing.id }],
              update: { valueJson, source, updatedBy: actorId, updatedAt: now },
            });
          } else {
            await adapter.create({
              model: "cidUserSiteClaim",
              data: {
                clientId: bundle.site.clientId,
                userId: matchedUserId,
                claimName,
                valueJson,
                source,
                updatedBy: actorId,
                updatedAt: now,
              },
            });
          }

          await writeAuditLog(adapter, {
            actorId,
            actorRole,
            action: "site.claim.write",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "user_site_claim",
            targetId: `${bundle.site.clientId}:${claimName}`,
            result: "success",
            snapshot: { claimName, source, sub: targetSub },
            ipAddress: getClientIp(headers),
          });

          return jsonResponse({
            clientId: bundle.site.clientId,
            sub: targetSub,
            claimName,
            value: val,
            source,
            updatedAt: now.toISOString(),
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

  };
}

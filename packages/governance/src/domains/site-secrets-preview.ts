import { createAuthEndpoint } from "@better-auth/core/api";
import {
assertPreviewRequestedBy,AppError,type PreviewTicket
} from "@idp/contracts";
import { writeAuditLog } from "../audit.ts";
import {
encodeDualSecret,extractPrimarySecretHash,generateHighEntropySecret,sha256Base64Url
} from "../crypto.ts";
import {
normalizePreviewConfig
} from "../policy.ts";
import {
canAccessSite,getClientIp,safeParseJsonArray,toEpochMs,
toIsoString,type GovernancePluginOptions
} from "../security.ts";
import {
errorResponse,getAdapter,getBaseUrl,getRequestHeaders,
guardWriteRequest,
jsonResponse,loadSiteBundle,readJsonBody,
readParam,
resolveTargetPoolAdapter,
} from "./shared.ts";

export function buildSiteSecretsAndPreviewEndpoints(options: GovernancePluginOptions = {}) {
  const defaultOverlapHours = options.defaultSecretOverlapHours ?? 24;
  return {
    rotateSiteSecret: createAuthEndpoint(
      "/platform/sites/:siteId/rotate-secret",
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
            action: "site.secret.rotate",
            targetType: "oauth_client",
            targetId: bundle.site.clientId,
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            requireStepUp: true,
            totpCode: typeof body.totpCode === "string" ? body.totpCode : undefined,
            checkRole: (a) =>
              canAccessSite(
                a,
                {
                  tenantId: bundle.site.tenantId,
                  siteId: bundle.site.id,
                  clientId: bundle.site.clientId,
                },
                "rotate_secret",
              ),
          });

          // 支持 overlapHours（默认 24h）与 overlapSeconds（方便精准控制短窗口测试）
          let overlapMs = defaultOverlapHours * 3600_000;
          if (typeof body.overlapSeconds === "number" && Number.isFinite(body.overlapSeconds)) {
            if (body.overlapSeconds < 0 || body.overlapSeconds > 168 * 3600) {
              throw new AppError("invalid_request", "overlapSeconds 必须在 0~604800 秒之间");
            }
            overlapMs = Math.floor(body.overlapSeconds * 1000);
          } else if (typeof body.overlapHours === "number" && Number.isFinite(body.overlapHours)) {
            if (body.overlapHours < 0 || body.overlapHours > 168) {
              throw new AppError("invalid_request", "overlapHours 必须在 0~168 小时之间");
            }
            overlapMs = Math.floor(body.overlapHours * 3600_000);
          }

          const newPlainSecret = generateHighEntropySecret("cs", 32);
          const newHash = await sha256Base64Url(newPlainSecret);
          const now = new Date();

          let storedValue = newHash;
          let overlapExpiresAt: Date | null = null;
          if (overlapMs > 0 && bundle.client.clientSecret) {
            const oldPrimaryHash = extractPrimarySecretHash(bundle.client.clientSecret);
            overlapExpiresAt = new Date(now.getTime() + overlapMs);
            storedValue = encodeDualSecret(newHash, oldPrimaryHash, overlapExpiresAt.getTime());
          }

          const clientPoolAdapter = resolveTargetPoolAdapter(options, adapter, bundle.site.poolId);
          await clientPoolAdapter.update({
            model: "oauthClient",
            where: [{ field: "clientId", value: bundle.site.clientId }],
            update: { clientSecret: storedValue, updatedAt: now },
          });
          await adapter.update({
            model: "cidTenantSite",
            where: [{ field: "id", value: bundle.site.id }],
            update: { secretOverlapExpiresAt: overlapExpiresAt, updatedAt: now },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.secret.rotate",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "oauth_client",
            targetId: bundle.site.clientId,
            result: "success",
            reason: typeof body.reason === "string" ? body.reason : null,
            snapshot: {
              clientId: bundle.site.clientId,
              overlapMs,
              overlapExpiresAt: overlapExpiresAt?.toISOString() ?? null,
            },
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              clientId: bundle.site.clientId,
              clientSecret: newPlainSecret,
              shownOnce: true,
              overlapExpiresAt: overlapExpiresAt?.toISOString() ?? null,
            },
            200,
            true,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    // =========================================================================
    // 8. 6 步接入向导预演 Ticket 落 D1 与配置一致性守卫（FR-C11）
    // =========================================================================
    createPreviewTicket: createAuthEndpoint(
      "/platform/sites/:siteId/preview-tickets",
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
            action: "site.preview_ticket.create",
            targetType: "preview_ticket",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            checkRole: (a) =>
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

          const redirectUris = safeParseJsonArray(bundle.client.redirectUris);
          const requestedRedirectUri =
            typeof body.redirectUri === "string" && body.redirectUri.trim()
              ? body.redirectUri.trim()
              : redirectUris[0] ?? "";
          if (!redirectUris.includes(requestedRedirectUri)) {
            throw new AppError("invalid_redirect_uri", "预演 redirectUri 必须在站点已登记的 redirectUris 列表中");
          }

          const issuer = getBaseUrl(ctx, options);
          const normalized = normalizePreviewConfig({
            issuer,
            clientId: bundle.site.clientId,
            redirectUri: requestedRedirectUri,
          });

          const now = new Date();
          const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

          const createdTicket = await adapter.create<{ id: string }>({
            model: "cidPreviewTicket",
            data: {
              tenantId: bundle.site.tenantId,
              siteId: bundle.site.id,
              clientId: normalized.clientId,
              issuer: normalized.issuer,
              redirectUri: normalized.redirectUri,
              requestedBy: actor.userId,
              status: "pending",
              verifiedAt: null,
              expiresAt,
              createdAt: now,
            },
          });
          const ticketId = createdTicket.id;

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.preview_ticket.create",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "preview_ticket",
            targetId: ticketId,
            result: "success",
            snapshot: normalized,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse(
            {
              ticket: {
                id: ticketId,
                tenantId: bundle.site.tenantId,
                siteId: bundle.site.id,
                issuer: normalized.issuer,
                clientId: normalized.clientId,
                redirectUri: normalized.redirectUri,
                requestedBy: actor.userId,
                status: "pending",
                expiresAt: expiresAt.toISOString(),
                createdAt: now.toISOString(),
              },
            },
            201,
          );
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

    verifyPreviewTicket: createAuthEndpoint(
      "/platform/sites/:siteId/preview-tickets/:ticketId/verify",
      { method: "POST", metadata: { noStore: true } },
      async (ctx) => {
        try {
          const siteId = readParam(ctx, "siteId");
          const ticketId = readParam(ctx, "ticketId");
          const body = await readJsonBody(ctx);
          const adapter = getAdapter(ctx);
          const bundle = await loadSiteBundle(adapter, siteId, options);

          const { actor } = await guardWriteRequest({
            ctx,
            options,
            action: "site.preview_ticket.verify",
            targetType: "preview_ticket",
            targetId: ticketId,
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            checkRole: (a) =>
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

          const row = await adapter.findOne<{
            id: string;
            tenantId: string;
            siteId: string;
            clientId: string;
            issuer: string;
            redirectUri: string;
            requestedBy: string;
            status: string;
            expiresAt: Date | string;
            createdAt: Date | string;
          }>({
            model: "cidPreviewTicket",
            where: [{ field: "id", value: ticketId }],
          });
          if (!row || row.siteId !== bundle.site.id) {
            throw new AppError("not_found", "预演票据不存在");
          }

          const ticket: PreviewTicket = {
            id: row.id,
            issuer: row.issuer,
            clientId: row.clientId,
            redirectUri: row.redirectUri,
            requestedBy: row.requestedBy,
            status: row.status as PreviewTicket["status"],
            createdAt: toIsoString(row.createdAt),
          };
          // 强制核对票据归属发起者（FR-C11）
          assertPreviewRequestedBy(ticket, actor.userId);

          if (toEpochMs(row.expiresAt) <= Date.now()) {
            await adapter.update({
              model: "cidPreviewTicket",
              where: [{ field: "id", value: ticketId }],
              update: { status: "failed" },
            });
            throw new AppError("preview_not_verified", "预演票据已过期，请重新生成");
          }

          const actualRaw =
            body.actualConfig && typeof body.actualConfig === "object"
              ? (body.actualConfig as Record<string, unknown>)
              : body;

          const actual = normalizePreviewConfig({
            issuer: String(actualRaw.issuer ?? ""),
            clientId: String(actualRaw.clientId ?? ""),
            redirectUri: String(actualRaw.redirectUri ?? ""),
          });

          const expected = normalizePreviewConfig({
            issuer: row.issuer,
            clientId: row.clientId,
            redirectUri: row.redirectUri,
          });

          const mismatches: string[] = [];
          if (actual.issuer !== expected.issuer) mismatches.push("issuer");
          if (actual.clientId !== expected.clientId) mismatches.push("clientId");
          if (actual.redirectUri !== expected.redirectUri) mismatches.push("redirectUri");

          if (mismatches.length > 0) {
            await adapter.update({
              model: "cidPreviewTicket",
              where: [{ field: "id", value: ticketId }],
              update: { status: "failed" },
            });
            await writeAuditLog(adapter, {
              actorId: actor.userId,
              actorRole: actor.effectiveRole,
              action: "site.preview_ticket.verify",
              tenantId: bundle.site.tenantId,
              siteId: bundle.site.id,
              targetType: "preview_ticket",
              targetId: ticketId,
              result: "denied",
              reason: `mismatch:${mismatches.join(",")}`,
              snapshot: { mismatches, expected, actual },
              ipAddress: getClientIp(getRequestHeaders(ctx)),
            });
            throw new AppError(
              "preview_config_mismatch",
              `预演配置与落盘生效配置不一致：${mismatches.join(", ")}`,
            );
          }

          const now = new Date();
          await adapter.update({
            model: "cidPreviewTicket",
            where: [{ field: "id", value: ticketId }],
            update: { status: "verified", verifiedAt: now },
          });

          await writeAuditLog(adapter, {
            actorId: actor.userId,
            actorRole: actor.effectiveRole,
            action: "site.preview_ticket.verify",
            tenantId: bundle.site.tenantId,
            siteId: bundle.site.id,
            targetType: "preview_ticket",
            targetId: ticketId,
            result: "success",
            snapshot: expected,
            ipAddress: getClientIp(getRequestHeaders(ctx)),
          });

          return jsonResponse({
            verified: true,
            ticket: {
              ...ticket,
              status: "verified",
              verifiedAt: now.toISOString(),
            },
            checks: [
              { name: "issuer 一致性", passed: true, value: expected.issuer },
              { name: "clientId 一致性", passed: true, value: expected.clientId },
              { name: "redirectUri 精确匹配", passed: true, value: expected.redirectUri },
              { name: "PKCE S256 强制开启", passed: Boolean(bundle.client.requirePKCE), value: "S256" },
              { name: "Subject 策略", passed: true, value: `${bundle.site.subStrategy} (${bundle.effectivePolicy.subScope})` },
            ],
          });
        } catch (err) {
          return errorResponse(err);
        }
      },
    ),

  };
}

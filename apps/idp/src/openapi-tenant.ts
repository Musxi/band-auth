/**
 * 租户开放接口 OpenAPI Schema 严格过滤器（GET /platform/openapi/tenant.json）：
 * - 仅保留 Experience（认证体验、OIDC 与已开启插件）、Account（自助账户）、M2M 与 Widget 端点；
 * - 严格剔除全部平台治理、多租户管理、管理员与内置文档端点。
 */
import type { PoolContext } from "@idp/contracts";
import { evaluateEndpointGuard, type PlatformCapabilities } from "@idp/auth";

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);

function isAllowedTenantPlatformPath(pathKey: string): boolean {
  if (
    pathKey === "/platform/branding" ||
    pathKey === "/platform/login-methods" ||
    pathKey === "/platform/sso/discover" ||
    pathKey === "/platform/widgets/token"
  ) {
    return true;
  }
  return (
    pathKey.startsWith("/platform/account/") ||
    pathKey.startsWith("/platform/m2m/") ||
    pathKey.startsWith("/platform/widgets/api/")
  );
}

function toGuardCheckPath(openApiPath: string): string {
  return openApiPath.replace(/\{[^}]+\}/g, "placeholder");
}

export function filterTenantOpenApiDocument(
  rawDoc: Record<string, unknown>,
  capabilities: PlatformCapabilities,
  poolContext: PoolContext,
): Record<string, unknown> {
  const rawPaths =
    rawDoc.paths && typeof rawDoc.paths === "object" && !Array.isArray(rawDoc.paths)
      ? (rawDoc.paths as Record<string, Record<string, unknown>>)
      : {};

  const filteredPaths: Record<string, Record<string, unknown>> = {};

  for (const [pathKey, spec] of Object.entries(rawPaths)) {
    if (!spec || typeof spec !== "object" || Array.isArray(spec)) continue;
    if (
      pathKey === "/reference" ||
      pathKey === "/open-api/generate-schema" ||
      pathKey.startsWith("/open-api/") ||
      pathKey === "/admin" ||
      pathKey.startsWith("/admin/")
    ) {
      continue;
    }

    if (pathKey.startsWith("/platform/") || pathKey === "/platform") {
      if (!isAllowedTenantPlatformPath(pathKey)) {
        continue;
      }
      filteredPaths[pathKey] = spec;
      continue;
    }

    const guardPath = toGuardCheckPath(pathKey);
    const allowedMethods: Record<string, unknown> = {};
    let hasMethod = false;
    for (const [key, op] of Object.entries(spec)) {
      if (HTTP_METHODS.has(key.toLowerCase())) {
        if (evaluateEndpointGuard(key.toUpperCase(), guardPath, capabilities).allowed) {
          allowedMethods[key] = op;
          hasMethod = true;
        }
      } else {
        allowedMethods[key] = op;
      }
    }
    if (hasMethod) {
      filteredPaths[pathKey] = allowedMethods;
    }
  }

  const rawInfo =
    rawDoc.info && typeof rawDoc.info === "object" && !Array.isArray(rawDoc.info)
      ? (rawDoc.info as Record<string, unknown>)
      : {};

  return {
    ...rawDoc,
    info: {
      ...rawInfo,
      title: poolContext.brandName?.trim()
        ? `${poolContext.brandName.trim()} Tenant API`
        : "Tenant Auth & Experience API",
    },
    servers: [{ url: poolContext.issuer }],
    paths: filteredPaths,
  };
}

/**
 * 租户开放接口 OpenAPI Schema 严格过滤器（GET /platform/openapi/tenant.json）：
 * - 仅保留 Experience（认证体验、OIDC 与已开启插件）、Account（自助账户）、M2M 与 Widget 端点；
 * - 严格剔除全部平台治理、多租户管理、管理员与内置文档端点。
 */
import type { PoolContext } from "@idp/contracts";
import { evaluateEndpointGuard, type PlatformCapabilities } from "@idp/auth";

const HTTP_METHODS = new Set(["get", "post", "put", "patch", "delete"]);
const SCHEMA_REF_PREFIX = "#/components/schemas/";
const ADMIN_TAG_NAMES = new Set(["admin", "governance", "platform"]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function decodeJsonPointerToken(token: string): string {
  return token.replace(/~1/g, "/").replace(/~0/g, "~");
}

function extractSchemaRefs(value: unknown, targetRefs: Set<string>): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) {
      extractSchemaRefs(item, targetRefs);
    }
    return;
  }
  const obj = value as Record<string, unknown>;
  if (typeof obj.$ref === "string" && obj.$ref.startsWith(SCHEMA_REF_PREFIX)) {
    const rawName = obj.$ref.slice(SCHEMA_REF_PREFIX.length);
    if (rawName && !rawName.includes("/")) {
      targetRefs.add(decodeJsonPointerToken(rawName));
    } else if (rawName) {
      const topName = rawName.split("/")[0];
      if (topName) targetRefs.add(decodeJsonPointerToken(topName));
    }
  }
  for (const child of Object.values(obj)) {
    extractSchemaRefs(child, targetRefs);
  }
}

function collectReferencedSchemas(
  filteredPaths: Record<string, Record<string, unknown>>,
  rawSchemas: Record<string, unknown>,
): Record<string, unknown> {
  const initialRefs = new Set<string>();
  extractSchemaRefs(filteredPaths, initialRefs);

  const queue = Array.from(initialRefs);
  const visited = new Set<string>();
  const filteredSchemas: Record<string, unknown> = {};

  while (queue.length > 0) {
    const schemaName = queue.shift()!;
    if (visited.has(schemaName)) continue;
    visited.add(schemaName);

    if (!Object.prototype.hasOwnProperty.call(rawSchemas, schemaName)) continue;
    const schemaDef = rawSchemas[schemaName];
    filteredSchemas[schemaName] = schemaDef;

    const nestedRefs = new Set<string>();
    extractSchemaRefs(schemaDef, nestedRefs);
    for (const nested of nestedRefs) {
      if (!visited.has(nested)) {
        queue.push(nested);
      }
    }
  }

  return filteredSchemas;
}

function isAdminTagName(tagName: string): boolean {
  return ADMIN_TAG_NAMES.has(tagName.trim().toLowerCase());
}

function collectUsedOperationTags(
  filteredPaths: Record<string, Record<string, unknown>>,
): Set<string> {
  const usedTags = new Set<string>();
  for (const pathSpec of Object.values(filteredPaths)) {
    for (const [key, op] of Object.entries(pathSpec)) {
      if (!HTTP_METHODS.has(key.toLowerCase()) || !isPlainRecord(op)) continue;
      if (!Array.isArray(op.tags)) continue;
      const safeTags = op.tags.filter(
        (tag): tag is string => typeof tag === "string" && !isAdminTagName(tag),
      );
      if (safeTags.length !== op.tags.length) {
        op.tags = safeTags;
      }
      for (const tag of safeTags) {
        usedTags.add(tag);
      }
    }
  }
  return usedTags;
}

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
  const rawPaths = isPlainRecord(rawDoc.paths)
    ? (rawDoc.paths as Record<string, Record<string, unknown>>)
    : {};

  const filteredPaths: Record<string, Record<string, unknown>> = {};

  for (const [pathKey, spec] of Object.entries(rawPaths)) {
    if (!isPlainRecord(spec)) continue;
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
      filteredPaths[pathKey] = { ...spec };
      continue;
    }

    const guardPath = toGuardCheckPath(pathKey);
    const allowedMethods: Record<string, unknown> = {};
    let hasMethod = false;
    for (const [key, op] of Object.entries(spec)) {
      if (HTTP_METHODS.has(key.toLowerCase())) {
        if (evaluateEndpointGuard(key.toUpperCase(), guardPath, capabilities).allowed) {
          allowedMethods[key] = isPlainRecord(op) ? { ...op } : op;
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

  const rawInfo = isPlainRecord(rawDoc.info) ? rawDoc.info : {};
  const usedTags = collectUsedOperationTags(filteredPaths);

  const filteredComponents = isPlainRecord(rawDoc.components)
    ? {
        ...rawDoc.components,
        ...(isPlainRecord(rawDoc.components.schemas)
          ? {
              schemas: collectReferencedSchemas(
                filteredPaths,
                rawDoc.components.schemas,
              ),
            }
          : {}),
      }
    : undefined;

  const filteredTags = Array.isArray(rawDoc.tags)
    ? rawDoc.tags.filter(
        (tag): tag is Record<string, unknown> =>
          isPlainRecord(tag) &&
          typeof tag.name === "string" &&
          !isAdminTagName(tag.name) &&
          usedTags.has(tag.name),
      )
    : undefined;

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
    ...(filteredComponents !== undefined ? { components: filteredComponents } : {}),
    ...(filteredTags !== undefined ? { tags: filteredTags } : {}),
  };
}

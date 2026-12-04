/**
 * 严格白名单跨域策略（CORS）模块：
 * - 仅当请求 Origin 精确命中受信任白名单（环境变量受信任来源 + 当前用户池/应用登记的 allowedCorsOriginsJson）时，
 *   回显该精确 Origin 并附带 Access-Control-Allow-Credentials: true 与 Vary: Origin。
 * - 绝不使用通配符 `*`。
 */
import {
  normalizeTrustedOrigin,
  resolveTrustedOriginsList,
  type DeploymentEnvLike,
} from "@idp/contracts";

const ALLOWED_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOWED_HEADERS =
  "Accept, Content-Type, Authorization, X-Requested-With, X-Idp-Client-Id, X-Step-Up-Code, X-Turnstile-Token, X-Captcha-Response";

export function matchAllowedCorsOrigin(
  request: Request,
  env: DeploymentEnvLike,
  requestOrigin: string,
  extraAllowedOrigins?: readonly string[],
  options?: { poolOnly?: boolean },
): string | null {
  const originHeader = request.headers.get("origin")?.trim();
  if (!originHeader) return null;
  let normalized: string;
  try {
    normalized = new URL(originHeader).origin;
  } catch {
    return null;
  }
  if (normalized === requestOrigin) return null;
  const environment = env.ENVIRONMENT ?? "prod";
  const trusted = new Set(options?.poolOnly ? [] : resolveTrustedOriginsList(env));
  for (const extra of extraAllowedOrigins ?? []) {
    const valid = normalizeTrustedOrigin(extra, environment);
    if (valid) trusted.add(valid);
  }
  return trusted.has(normalized) ? normalized : null;
}

export function applyCorsHeaders(
  response: Response,
  allowedOrigin: string | null,
): Response {
  if (!allowedOrigin) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", allowedOrigin);
  headers.set("Access-Control-Allow-Credentials", "true");
  headers.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
  headers.set("Access-Control-Allow-Headers", ALLOWED_HEADERS);
  const existingVary = headers.get("Vary");
  if (!existingVary) {
    headers.set("Vary", "Origin");
  } else if (!existingVary.toLowerCase().includes("origin")) {
    headers.set("Vary", `${existingVary}, Origin`);
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function handleCorsPreflight(
  request: Request,
  env: DeploymentEnvLike,
  requestOrigin: string,
  extraAllowedOrigins?: readonly string[],
  options?: { poolOnly?: boolean },
): Response | null {
  if (request.method !== "OPTIONS") return null;
  const allowedOrigin = matchAllowedCorsOrigin(
    request,
    env,
    requestOrigin,
    extraAllowedOrigins,
    options,
  );
  if (!allowedOrigin) {
    return new Response(null, { status: 403 });
  }
  const headers = new Headers({
    "Access-Control-Allow-Origin": allowedOrigin,
    "Access-Control-Allow-Credentials": "true",
    "Access-Control-Allow-Methods": ALLOWED_METHODS,
    "Access-Control-Allow-Headers": ALLOWED_HEADERS,
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  });
  return new Response(null, { status: 204, headers });
}

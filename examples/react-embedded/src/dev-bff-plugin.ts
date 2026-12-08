import {
  createBandAuthHandlers,
  memorySessionStore,
  type BandAuthHandlers,
  type ServerSessionStore,
} from "@band-auth/server";
import type { Connect, Plugin } from "vite";

const DEFAULT_COOKIE_SECRET = "dev-only-band-auth-bff-cookie-secret-32chars";
const DEFAULT_CLIENT_SECRET = "dev-only-client-secret";
const MAX_BODY_BYTES = 1024 * 1024;

const DEMO_SQUARE_LOGO_LIGHT_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44" fill="none">
  <rect x="1" y="1" width="42" height="42" rx="6" fill="#0F172A" stroke="#D99B26" stroke-width="2"/>
  <path d="M13 30V15.5L22 11L31 15.5V30" stroke="#F5C451" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M18 30V21.5H26V30" stroke="#F5C451" stroke-width="2" stroke-linejoin="round"/>
  <path d="M11 30H33" stroke="#D99B26" stroke-width="2" stroke-linecap="round"/>
</svg>`;

const DEMO_SQUARE_LOGO_DARK_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 44 44" fill="none">
  <rect x="1" y="1" width="42" height="42" rx="6" fill="#1E293B" stroke="#F5C451" stroke-width="2"/>
  <path d="M13 30V15.5L22 11L31 15.5V30" stroke="#FDE68A" stroke-width="2.2" stroke-linejoin="round"/>
  <path d="M18 30V21.5H26V30" stroke="#FDE68A" stroke-width="2" stroke-linejoin="round"/>
  <path d="M11 30H33" stroke="#F5C451" stroke-width="2" stroke-linecap="round"/>
</svg>`;

interface NodeResponseLike {
  statusCode: number;
  setHeader(name: string, value: string | string[]): void;
  end(chunk?: unknown): void;
}

export interface DevBffEnv {
  VITE_IDP_BASE_URL?: string;
  OIDC_ISSUER?: string;
  VITE_IDP_CLIENT_ID?: string;
  OIDC_CLIENT_ID?: string;
  OIDC_CLIENT_SECRET?: string;
  APP_ORIGIN?: string;
  COOKIE_SECRET?: string;
  CALLBACK_PATH?: string;
}

export interface DraftRecord {
  content: string;
  savedAt: string;
}

export interface DevBffController {
  plugin: Plugin;
  sessionStore: ServerSessionStore;
  invalidateSessions: (sub?: string) => Promise<number>;
  getHandlersForOrigin: (origin: string) => BandAuthHandlers;
}

function createManagedMemoryStore(): {
  store: ServerSessionStore;
  invalidateSessions: (sub?: string) => Promise<number>;
} {
  const base = memorySessionStore();
  const activeIds = new Set<string>();

  const store: ServerSessionStore = {
    get: (id) => base.get(id),
    async set(session) {
      activeIds.add(session.id);
      await base.set(session);
    },
    async delete(id) {
      activeIds.delete(id);
      await base.delete(id);
    },
    revokeBySid: (sid, expectedSub) => base.revokeBySid(sid, expectedSub),
    revokeBySub: (sub) => base.revokeBySub(sub),
    isJtiSeen: (jti) => (base.isJtiSeen ? base.isJtiSeen(jti) : Promise.resolve(false)),
    markJtiSeen: (jti, exp) => (base.markJtiSeen ? base.markJtiSeen(jti, exp) : Promise.resolve()),
    pruneExpired: (now) => (base.pruneExpired ? base.pruneExpired(now) : Promise.resolve({ sessions: 0, jtis: 0 })),
  };

  async function invalidateSessions(sub?: string): Promise<number> {
    if (sub) return base.revokeBySub(sub);
    let cleared = 0;
    for (const id of Array.from(activeIds)) {
      const exists = await base.get(id);
      if (exists) cleared += 1;
      await base.delete(id);
    }
    activeIds.clear();
    return cleared;
  }

  return { store, invalidateSessions };
}

function normalizeCallbackPath(raw?: string): string {
  const trimmed = (raw ?? "/api/auth/callback").trim();
  if (!trimmed) return "/api/auth/callback";
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

function resolveRequestOrigin(req: Connect.IncomingMessage, configuredOrigin: string): string {
  if (configuredOrigin) return configuredOrigin.replace(/\/+$/u, "");
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto = (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader)?.split(",")[0]?.trim() || "http";
  const hostHeader = req.headers["x-forwarded-host"] ?? req.headers.host;
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader)?.trim() || "127.0.0.1:5173";
  return `${proto}://${host}`;
}

async function toWebRequest(req: Connect.IncomingMessage, origin: string): Promise<Request> {
  const method = (req.method ?? "GET").toUpperCase();
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) headers.append(key, item);
    } else {
      headers.set(key, value);
    }
  }

  const targetUrl = new URL(req.url ?? "/", origin).toString();
  if (method === "GET" || method === "HEAD") {
    return new Request(targetUrl, { method, headers });
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  for await (const chunk of req as AsyncIterable<Uint8Array>) {
    total += chunk.byteLength;
    if (total > MAX_BODY_BYTES) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Request(targetUrl, { method, headers, body });
}

async function sendWebResponse(webRes: Response, res: NodeResponseLike): Promise<void> {
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => {
    if (key.toLowerCase() !== "set-cookie") res.setHeader(key, value);
  });

  const getSetCookie = (webRes.headers as Headers & { getSetCookie?: () => string[] }).getSetCookie;
  const setCookies = typeof getSetCookie === "function" ? getSetCookie.call(webRes.headers) : [];
  if (setCookies.length > 0) {
    res.setHeader("set-cookie", setCookies);
  } else {
    const fallbackCookie = webRes.headers.get("set-cookie");
    if (fallbackCookie) res.setHeader("set-cookie", fallbackCookie);
  }

  const payload = new Uint8Array(await webRes.arrayBuffer());
  res.end(payload);
}

function jsonResponse(data: unknown, status = 200, setCookie?: string | null): Response {
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  if (setCookie) headers.append("set-cookie", setCookie);
  return new Response(JSON.stringify(data), { status, headers });
}

/** 创建内置 `@band-auth/server` 5 路由 BFF 与演示草稿接口控制器。 */
export function createDevBffController(env: DevBffEnv = {}): DevBffController {
  const readEnv = (key: keyof DevBffEnv): string | undefined => process.env[key] ?? env[key];
  const issuer = (readEnv("OIDC_ISSUER") || readEnv("VITE_IDP_BASE_URL") || "https://auth.example.com").replace(/\/+$/u, "");
  const clientId = readEnv("OIDC_CLIENT_ID") || readEnv("VITE_IDP_CLIENT_ID") || "cs_live_app_demo";
  const clientSecret = readEnv("OIDC_CLIENT_SECRET") || DEFAULT_CLIENT_SECRET;
  const configuredOrigin = (readEnv("APP_ORIGIN") ?? "").trim();
  const rawSecret = (readEnv("COOKIE_SECRET") ?? "").trim();
  const cookieSecret = rawSecret.length >= 32 ? rawSecret : DEFAULT_COOKIE_SECRET;
  const callbackPath = normalizeCallbackPath(readEnv("CALLBACK_PATH"));

  const { store: sessionStore, invalidateSessions } = createManagedMemoryStore();
  const handlersByOrigin = new Map<string, BandAuthHandlers>();
  const draftsBySub = new Map<string, DraftRecord>();

  const getHandlersForOrigin = (origin: string): BandAuthHandlers => {
    const normalized = origin.replace(/\/+$/u, "");
    const existing = handlersByOrigin.get(normalized);
    if (existing) return existing;
    const created = createBandAuthHandlers({
      issuer,
      clientId,
      clientSecret,
      redirectUri: `${normalized}${callbackPath}`,
      postLogoutRedirectUri: `${normalized}/`,
      cookieSecret,
      basePath: "/api/auth",
      sessionStore,
      slidingSession: { enabled: true },
      appendLoggedOutParam: true,
    });
    handlersByOrigin.set(normalized, created);
    return created;
  };

  async function handleDemoRoutes(pathname: string, webReq: Request, auth: BandAuthHandlers): Promise<Response | null> {
    if (pathname === "/api/demo/brand-logo.svg" || pathname === "/api/demo/brand-logo-dark.svg") {
      const svg = pathname.endsWith("-dark.svg") ? DEMO_SQUARE_LOGO_DARK_SVG : DEMO_SQUARE_LOGO_LIGHT_SVG;
      return new Response(svg, {
        status: 200,
        headers: { "content-type": "image/svg+xml; charset=utf-8", "cache-control": "no-store" },
      });
    }

    if (pathname === "/api/demo/draft") {
      const { session, setCookie } = await auth.resolveSession(webReq);
      if (!session) {
        return jsonResponse(
          { ok: false, error: "session_expired", message: "BFF 会话未登录或已过期，请重新验证" },
          401,
        );
      }

      if (webReq.method === "GET") {
        return jsonResponse(
          {
            ok: true,
            user: { sub: session.sub, email: session.claims.email ?? null, name: session.claims.name ?? null },
            session: { id: session.id, expiresAt: session.expiresAt },
            draft: draftsBySub.get(session.sub) ?? null,
          },
          200,
          setCookie,
        );
      }

      if (webReq.method === "POST") {
        const body = (await webReq.json().catch(() => null)) as { content?: unknown } | null;
        if (!body || typeof body.content !== "string") {
          return jsonResponse({ ok: false, error: "invalid_request", message: "缺少草稿 content 字段" }, 400, setCookie);
        }
        const saved: DraftRecord = { content: body.content, savedAt: new Date().toISOString() };
        draftsBySub.set(session.sub, saved);
        return jsonResponse({ ok: true, savedAt: saved.savedAt, content: saved.content }, 200, setCookie);
      }

      return jsonResponse({ ok: false, error: "method_not_allowed", message: "仅支持 GET/POST" }, 405, setCookie);
    }

    if (pathname === "/api/demo/expire-session") {
      if (webReq.method !== "POST") {
        return jsonResponse({ ok: false, error: "method_not_allowed", message: "POST required" }, 405);
      }
      const session = await auth.getSession(webReq);
      if (session) {
        const cleared = await invalidateSessions(session.sub);
        await sessionStore.delete(session.id);
        return jsonResponse({ ok: true, cleared: Math.max(1, cleared), sub: session.sub });
      }
      const reqUrl = new URL(webReq.url);
      const clearAll = reqUrl.searchParams.get("all") === "1";
      const cleared = clearAll ? await invalidateSessions() : 0;
      return jsonResponse({ ok: true, cleared, sub: null });
    }

    return null;
  }

  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const rawUrl = req.url ?? "/";
    const pathname = rawUrl.split("?")[0] || "/";
    const isAuthRoute = pathname === "/api/auth" || pathname.startsWith("/api/auth/") || pathname === callbackPath;
    const isDemoRoute = pathname.startsWith("/api/demo/");
    if (!isAuthRoute && !isDemoRoute) {
      next();
      return;
    }

    void (async () => {
      try {
        const origin = resolveRequestOrigin(req, configuredOrigin);
        const auth = getHandlersForOrigin(origin);
        const webReq = await toWebRequest(req, origin);

        let webRes: Response;
        if (isDemoRoute) {
          webRes = (await handleDemoRoutes(pathname, webReq, auth)) ?? jsonResponse({ ok: false, error: "not_found" }, 404);
        } else if (pathname === callbackPath && callbackPath !== "/api/auth/callback") {
          webRes = await auth.callback(webReq);
        } else {
          webRes = await auth.handler(webReq);
        }
        await sendWebResponse(webRes, res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "BFF handler failed";
        await sendWebResponse(jsonResponse({ ok: false, error: "bff_internal_error", message: msg }, 500), res);
      }
    })();
  };

  const plugin: Plugin = {
    name: "band-auth-dev-bff",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };

  return { plugin, sessionStore, invalidateSessions, getHandlersForOrigin };
}

/** Vite 研发/预览期内置 `@band-auth/server` 联调 BFF 插件。 */
export function devBffPlugin(env: DevBffEnv = {}): Plugin {
  return createDevBffController(env).plugin;
}

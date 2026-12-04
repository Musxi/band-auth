/**
 * @band-auth/server — Web 标准 OIDC 5 路由处理器与统一路由分发器。
 * 基于 @band-auth/oidc-client，支持 start / callback / logout / backchannel / session。
 */

import {
  JwksCache,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  createPkcePair,
  exchangeCode,
  randomToken,
  verifyIdToken,
  verifyLogoutToken,
  type IdTokenClaims,
} from "@band-auth/oidc-client";
import {
  BandAuthServerError,
  constantTimeEqual,
  jsonResponse,
  parseCookies,
  serializeCookie,
  signCookiePayload,
  verifyCookiePayload,
} from "./crypto.js";
import {
  memorySessionStore,
  type ServerSessionRecord,
  type ServerSessionStore,
} from "./session-store.js";

export interface BandAuthServerConfig {
  issuer: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Cookie HMAC 签名密钥（至少 16 字符） */
  cookieSecret: string;
  scope?: string;
  sessionStore?: ServerSessionStore;
  jwks?: JwksCache | { keys: JsonWebKey[] };
  fetch?: typeof fetch;
  /** 会话有效期（秒），默认 7 天 */
  sessionTtlSec?: number;
  /** 认证路由挂载前缀，默认 `/api/auth` */
  basePath?: string;
  cookieName?: string;
  pendingCookieName?: string;
  cookieSecure?: boolean;
  sameSite?: "Lax" | "Strict" | "None";
  postLogoutRedirectUri?: string;
  defaultReturnTo?: string;
  /** 可选自定义会话校验钩子（用于同步校验远端 sid 是否已吊销） */
  validateSession?: (session: ServerSessionRecord, req: Request) => Promise<boolean>;
}

export interface BandAuthSessionView {
  authenticated: boolean;
  session: {
    id: string;
    sub: string;
    sid: string | null;
    expiresAt: number;
  } | null;
  user: IdTokenClaims | null;
}

export interface BandAuthHandlers {
  start(req: Request): Promise<Response>;
  callback(req: Request): Promise<Response>;
  logout(req: Request): Promise<Response>;
  backchannel(req: Request): Promise<Response>;
  session(req: Request): Promise<Response>;
  getSession(req: Request): Promise<ServerSessionRecord | null>;
  handler(req: Request): Promise<Response>;
}

interface PendingAuthPayload {
  state: string;
  nonce: string;
  verifier: string;
  returnTo: string;
  exp: number;
}

const DEFAULT_SESSION_TTL_SEC = 7 * 24 * 3600;
const PENDING_TTL_SEC = 600;

function sanitizeReturnTo(raw: string | null, fallback: string): string {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//") || trimmed.startsWith("/\\")) {
    return fallback;
  }
  if (/[\x00-\x1f\x7f]/.test(trimmed)) return fallback;
  return trimmed;
}

function redirectResponse(location: string, cookies: string[] = []): Response {
  const headers = new Headers({
    location,
    "cache-control": "no-store",
  });
  for (const cookie of cookies) {
    headers.append("set-cookie", cookie);
  }
  return new Response(null, { status: 302, headers });
}

function normalizePathPrefix(raw?: string): string {
  const trimmed = (raw ?? "/api/auth").trim().replace(/\/+$/u, "");
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

/** 创建基于 Web 标准 Request / Response 的 5 路由认证处理器集合。 */
export function createBandAuthHandlers(config: BandAuthServerConfig): BandAuthHandlers {
  const store = config.sessionStore ?? memorySessionStore();
  const jwks = config.jwks ?? new JwksCache({ fetchImpl: config.fetch });
  const sessionCookieName = config.cookieName ?? "ba_session";
  const pendingCookieName = config.pendingCookieName ?? "ba_oidc_pending";
  const sessionTtlSec = config.sessionTtlSec ?? DEFAULT_SESSION_TTL_SEC;
  const sameSite = config.sameSite ?? "Lax";
  const defaultReturnTo = sanitizeReturnTo(config.defaultReturnTo ?? "/", "/");
  const basePath = normalizePathPrefix(config.basePath);

  const oidcConfig = {
    issuer: config.issuer,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    scope: config.scope,
    fetch: config.fetch,
  };

  const isSecureCookie = (req: Request): boolean => {
    if (config.cookieSecure !== undefined) return config.cookieSecure;
    if (config.redirectUri.startsWith("https://")) return true;
    try {
      return new URL(req.url).protocol === "https:";
    } catch {
      return false;
    }
  };

  const readSessionRecord = async (req: Request): Promise<ServerSessionRecord | null> => {
    const cookies = parseCookies(req.headers.get("cookie"));
    const signed = cookies.get(sessionCookieName);
    if (!signed) return null;
    const sessionId = await verifyCookiePayload(signed, config.cookieSecret);
    if (!sessionId) return null;
    const record = await store.get(sessionId);
    if (!record) return null;
    if (record.expiresAt <= Date.now()) {
      await store.delete(sessionId);
      return null;
    }
    if (config.validateSession) {
      const ok = await config.validateSession(record, req).catch(() => false);
      if (!ok) {
        await store.delete(sessionId);
        return null;
      }
    }
    return record;
  };

  const start = async (req: Request): Promise<Response> => {
    const reqUrl = new URL(req.url);
    const returnTo = sanitizeReturnTo(reqUrl.searchParams.get("return_to"), defaultReturnTo);
    const prompt = reqUrl.searchParams.get("prompt") ?? undefined;
    const loginHint = reqUrl.searchParams.get("login_hint") ?? undefined;

    const { verifier, challenge } = await createPkcePair();
    const state = randomToken(24);
    const nonce = randomToken(24);

    const pending: PendingAuthPayload = {
      state,
      nonce,
      verifier,
      returnTo,
      exp: Date.now() + PENDING_TTL_SEC * 1000,
    };
    const signedPending = await signCookiePayload(JSON.stringify(pending), config.cookieSecret);
    const pendingCookie = serializeCookie(pendingCookieName, signedPending, {
      maxAge: PENDING_TTL_SEC,
      httpOnly: true,
      secure: isSecureCookie(req),
      sameSite,
    });

    const authUrl = buildAuthorizationUrl(oidcConfig, {
      state,
      nonce,
      codeChallenge: challenge,
      ...(prompt ? { prompt } : {}),
      ...(loginHint ? { loginHint } : {}),
    });

    return redirectResponse(authUrl, [pendingCookie]);
  };

  const callback = async (req: Request): Promise<Response> => {
    const reqUrl = new URL(req.url);
    const clearPendingCookie = serializeCookie(pendingCookieName, "", {
      maxAge: 0,
      httpOnly: true,
      secure: isSecureCookie(req),
      sameSite,
    });

    const oauthError = reqUrl.searchParams.get("error");
    if (oauthError) {
      return jsonResponse(
        {
          error: oauthError,
          errorDescription: reqUrl.searchParams.get("error_description") ?? "授权登录失败",
        },
        401,
        { "set-cookie": clearPendingCookie },
      );
    }

    const code = reqUrl.searchParams.get("code") ?? "";
    const state = reqUrl.searchParams.get("state") ?? "";
    if (!code || !state) {
      return jsonResponse({ error: "invalid_request", message: "回调缺少 code 或 state" }, 400, {
        "set-cookie": clearPendingCookie,
      });
    }

    const cookies = parseCookies(req.headers.get("cookie"));
    const signedPending = cookies.get(pendingCookieName);
    const rawPending = signedPending
      ? await verifyCookiePayload(signedPending, config.cookieSecret)
      : null;

    let pending: PendingAuthPayload | null = null;
    if (rawPending) {
      try {
        pending = JSON.parse(rawPending) as PendingAuthPayload;
      } catch {
        pending = null;
      }
    }

    if (
      !pending ||
      pending.exp <= Date.now() ||
      !constantTimeEqual(pending.state, state)
    ) {
      return jsonResponse({ error: "invalid_state", message: "OAuth state 无效或已过期" }, 400, {
        "set-cookie": clearPendingCookie,
      });
    }

    const tokens = await exchangeCode(oidcConfig, {
      code,
      codeVerifier: pending.verifier,
    });

    const claims = await verifyIdToken(tokens.idToken, {
      issuer: config.issuer,
      clientId: config.clientId,
      nonce: pending.nonce,
      jwks,
    });

    const now = Date.now();
    const sessionId = randomToken(32);
    const record: ServerSessionRecord = {
      id: sessionId,
      sub: claims.sub,
      sid: typeof claims.sid === "string" && claims.sid ? claims.sid : null,
      idToken: tokens.idToken,
      claims,
      createdAt: now,
      expiresAt: now + sessionTtlSec * 1000,
    };
    await store.set(record);

    const signedSession = await signCookiePayload(sessionId, config.cookieSecret);
    const sessionCookie = serializeCookie(sessionCookieName, signedSession, {
      maxAge: sessionTtlSec,
      httpOnly: true,
      secure: isSecureCookie(req),
      sameSite,
    });

    return redirectResponse(sanitizeReturnTo(pending.returnTo, defaultReturnTo), [
      clearPendingCookie,
      sessionCookie,
    ]);
  };

  const logout = async (req: Request): Promise<Response> => {
    const reqUrl = new URL(req.url);
    const existing = await readSessionRecord(req);
    if (existing) {
      await store.delete(existing.id);
    }

    const clearSessionCookie = serializeCookie(sessionCookieName, "", {
      maxAge: 0,
      httpOnly: true,
      secure: isSecureCookie(req),
      sameSite,
    });

    const postLogoutRedirectUri =
      reqUrl.searchParams.get("post_logout_redirect_uri") ?? config.postLogoutRedirectUri;
    const endSessionUrl = buildEndSessionUrl(oidcConfig, {
      ...(existing?.idToken ? { idTokenHint: existing.idToken } : {}),
      ...(postLogoutRedirectUri ? { postLogoutRedirectUri } : {}),
    });

    return redirectResponse(endSessionUrl, [clearSessionCookie]);
  };

  const backchannel = async (req: Request): Promise<Response> => {
    if (req.method.toUpperCase() !== "POST") {
      return jsonResponse({ error: "method_not_allowed", message: "仅支持 POST" }, 405);
    }

    const rawBody = await req.text();
    let logoutToken = "";
    const contentType = req.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      try {
        const parsed = JSON.parse(rawBody) as { logout_token?: string };
        logoutToken = typeof parsed.logout_token === "string" ? parsed.logout_token : "";
      } catch {
        logoutToken = "";
      }
    } else {
      logoutToken = new URLSearchParams(rawBody).get("logout_token") ?? "";
    }

    if (!logoutToken) {
      return jsonResponse({ error: "invalid_request", message: "缺少 logout_token" }, 400);
    }

    let claims;
    try {
      claims = await verifyLogoutToken(logoutToken, {
        issuer: config.issuer,
        clientId: config.clientId,
        jwks,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "logout_token 校验失败";
      return jsonResponse({ error: "invalid_logout_token", message: msg }, 400);
    }

    if (store.isJtiSeen && (await store.isJtiSeen(claims.jti))) {
      return jsonResponse({ ok: true, idempotent: true, revoked: 0 }, 200);
    }
    if (store.markJtiSeen) {
      await store.markJtiSeen(claims.jti, Math.max(Date.now() + 60_000, claims.exp * 1000));
    }

    const revoked = claims.sid
      ? await store.revokeBySid(claims.sid)
      : claims.sub
        ? await store.revokeBySub(claims.sub)
        : 0;

    return jsonResponse({ ok: true, revoked }, 200);
  };

  const session = async (req: Request): Promise<Response> => {
    const record = await readSessionRecord(req);
    if (!record) {
      const empty: BandAuthSessionView = {
        authenticated: false,
        session: null,
        user: null,
      };
      return jsonResponse(empty, 200);
    }

    const payload: BandAuthSessionView = {
      authenticated: true,
      session: {
        id: record.id,
        sub: record.sub,
        sid: record.sid ?? null,
        expiresAt: record.expiresAt,
      },
      user: record.claims,
    };
    return jsonResponse(payload, 200);
  };

  const handler = async (req: Request): Promise<Response> => {
    try {
      const pathname = new URL(req.url).pathname.replace(/\/+$/u, "") || "/";
      const subPath = pathname.startsWith(basePath)
        ? pathname.slice(basePath.length) || "/"
        : pathname;

      if (subPath === "/start" || subPath === "/login") return await start(req);
      if (subPath === "/callback") return await callback(req);
      if (subPath === "/logout") return await logout(req);
      if (subPath === "/backchannel") return await backchannel(req);
      if (subPath === "/session") return await session(req);

      return jsonResponse({ error: "not_found", message: `未找到认证路由: ${pathname}` }, 404);
    } catch (err) {
      if (err instanceof BandAuthServerError) {
        return jsonResponse({ error: err.code, message: err.message }, err.status);
      }
      const message = err instanceof Error ? err.message : "认证处理失败";
      return jsonResponse({ error: "auth_handler_error", message }, 400);
    }
  };

  return {
    start,
    callback,
    logout,
    backchannel,
    session,
    getSession: readSessionRecord,
    handler,
  };
}

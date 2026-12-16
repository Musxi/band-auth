import {
  JwksCache,
  buildAuthorizationUrl,
  buildEndSessionUrl,
  createPkcePair,
  exchangeCode,
  fetchUserInfo,
  randomToken,
  verifyIdToken,
  verifyLogoutToken,
  type IdTokenClaims,
} from "@band-auth/oidc-client";
import {
  BandAuthServerError,
  assertCookieSecret,
  constantTimeEqual,
  decryptCookiePayload,
  encryptCookiePayload,
  parseCookies,
  parseSessionCookiePayload,
  serializeCookie,
  serializeSessionCookiePayload,
  signCookiePayload,
  verifyCookiePayload,
} from "./crypto.js";
import {
  memorySessionStore,
  type ServerSessionRecord,
  type ServerSessionStore,
  type SlidingSessionConfig,
} from "./session-store.js";

export interface BandAuthServerConfig {
  issuer: string;
  /** 仅本地开发/测试：允许 http://localhost / 127.0.0.1 / [::1] issuer，默认 false */
  allowInsecureIssuer?: boolean;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  /** Cookie HMAC 签名与加密主密钥（至少 32 字符） */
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
  /** 允许的登出回跳绝对地址白名单 */
  allowedPostLogoutRedirectUris?: readonly string[];
  /** 是否在登出回跳地址上自动附加 `logged_out=1` 防立即反弹（默认 `false`） */
  appendLoggedOutParam?: boolean;
  /** 是否兼容允许 `GET /logout`（默认 `false`，仅允许 `POST /logout` 防 CSRF） */
  allowGetLogout?: boolean;
  defaultReturnTo?: string;
  /** 浏览器直达 `/callback` 失败时的 302 错误页地址（附加 `?auth_error=<code>`） */
  errorRedirectUri?: string;
  /** BFF 服务端会话滑动续期配置 */
  slidingSession?: SlidingSessionConfig;
  /** 可选自定义会话校验钩子 */
  validateSession?: (session: ServerSessionRecord, req: Request) => Promise<boolean>;
  /** 可选时钟源 */
  now?: () => number;
  /** 换票后是否拉取 UserInfo 补充 email/name 等 profile claims（默认 true） */
  fetchUserInfo?: boolean;
}

export interface BandAuthSessionView {
  authenticated: boolean;
  session: {
    id: string;
    sub: string;
    sid: string | null;
    expiresAt: number;
    absoluteExpiresAt?: number;
  } | null;
  user: IdTokenClaims | null;
}

export interface ResolvedServerSession {
  session: ServerSessionRecord | null;
  /** 若本次读取触发滑动续期，返回需透传的 `Set-Cookie` 头值 */
  setCookie: string | null;
}

export interface BandAuthHandlers {
  /** 规范化后的认证路由挂载前缀（如 `/api/auth`，根路径时为 `""`） */
  basePath: string;
  start(req: Request): Promise<Response>;
  callback(req: Request): Promise<Response>;
  logout(req: Request): Promise<Response>;
  backchannel(req: Request): Promise<Response>;
  session(req: Request): Promise<Response>;
  getSession(req: Request): Promise<ServerSessionRecord | null>;
  resolveSession(req: Request): Promise<ResolvedServerSession>;
  hasSessionCookie(req: Request): boolean;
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

interface FlightState {
  inFlight: Map<string, Promise<ServerSessionRecord>>;
  lastWriteAt: Map<string, number>;
}
const flightByStore = new WeakMap<ServerSessionStore, FlightState>();
const posNum = (v: unknown, fb: number) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : fb);

function sanitizeReturnTo(raw: string | null, fallback: string): string {
  const s = raw?.trim();
  if (!s || !s.startsWith("/") || s.startsWith("//") || s.startsWith("/\\") || /[\x00-\x1f\x7f]/.test(s)) {
    return fallback;
  }
  try {
    const u = new URL(s, "https://app.invalid");
    return u.origin === "https://app.invalid" ? `${u.pathname}${u.search}${u.hash}` : fallback;
  } catch {
    return fallback;
  }
}

function withCookies(status: number, init: Record<string, string>, cookies: string[] = [], body?: string): Response {
  const headers = new Headers({ "cache-control": "no-store", ...init });
  for (const c of cookies) headers.append("set-cookie", c);
  return new Response(body ?? null, { status, headers });
}

const redirRes = (location: string, cookies?: string[]) => withCookies(302, { location }, cookies);
const jsonRes = (data: unknown, status = 200, cookies?: string[]) =>
  withCookies(status, { "content-type": "application/json; charset=utf-8" }, cookies, JSON.stringify(data));
const errRes = (error: string, message: string, status = 400, cookies?: string[], extra?: Record<string, unknown>) =>
  jsonRes({ ok: false, error, message, ...extra }, status, cookies);

function wantsJson(req: Request, reqUrl: URL): boolean {
  const fmt = reqUrl.searchParams.get("format")?.trim().toLowerCase();
  if (fmt) return fmt === "json";
  const accept = req.headers.get("accept")?.toLowerCase() ?? "";
  return accept.includes("application/json") && !accept.includes("text/html");
}

function applyLoggedOutParam(rawUri: string | undefined, enabled: boolean): string | undefined {
  if (!rawUri || !enabled) return rawUri;
  try {
    const u = new URL(rawUri);
    if (!u.searchParams.has("logged_out")) u.searchParams.set("logged_out", "1");
    return u.toString();
  } catch {
    return rawUri;
  }
}

export function hasSessionCookie(req: Request, cookieName = "ba_session"): boolean {
  const v = parseCookies(req.headers.get("cookie")).get(cookieName);
  return typeof v === "string" && v.trim().length > 0;
}

function normPrefix(raw?: string): string {
  const s = (raw ?? "/api/auth").trim().replace(/\/+$/u, "");
  return !s ? "" : s.startsWith("/") ? s : `/${s}`;
}

function resolveErrorRedirectBase(raw: string | undefined, fallbackRel: string, origin: string): string {
  const trimmed = raw?.trim();
  if (trimmed) {
    if (trimmed.startsWith("/")) {
      const safeRel = sanitizeReturnTo(trimmed, "");
      if (safeRel) return `${origin}${safeRel}`;
    } else {
      try {
        const u = new URL(trimmed);
        if ((u.protocol === "https:" || u.protocol === "http:") && !u.username && !u.password) {
          return u.toString();
        }
      } catch {
        /* 无效 errorRedirectUri 格式时降级回站内安全路径 */
      }
    }
  }
  return `${origin}${fallbackRel}`;
}

export function createBandAuthHandlers(config: BandAuthServerConfig): BandAuthHandlers {
  assertCookieSecret(config.cookieSecret);
  const nowFn = config.now ?? Date.now;
  const store = config.sessionStore ?? memorySessionStore(nowFn);
  const jwks = config.jwks ?? new JwksCache({ fetchImpl: config.fetch });
  const sName = config.cookieName ?? "ba_session";
  const pName = config.pendingCookieName ?? "ba_oidc_pending";
  const ttlSec = config.sessionTtlSec ?? DEFAULT_SESSION_TTL_SEC;
  const sameSite = config.sameSite ?? "Lax";
  const defReturn = sanitizeReturnTo(config.defaultReturnTo ?? "/", "/");
  const basePath = normPrefix(config.basePath);
  const sc = config.slidingSession;
  const slideOn = sc?.enabled !== false;
  const idleMs = Math.max(1, posNum(sc?.idleTtlSec, ttlSec)) * 1000;
  const absMs = Math.max(1, posNum(sc?.absoluteTtlSec, Math.max(30 * 24 * 3600, idleMs / 1000))) * 1000;
  const renewRatio = Math.min(1, posNum(sc?.renewThresholdRatio, 0.5));
  const minGapMs =
    typeof sc?.minWriteIntervalSec === "number" && Number.isFinite(sc.minWriteIntervalSec) && sc.minWriteIntervalSec >= 0
      ? sc.minWriteIntervalSec * 1000
      : 60_000;
  let flightState = flightByStore.get(store);
  if (!flightState) {
    flightState = { inFlight: new Map(), lastWriteAt: new Map() };
    flightByStore.set(store, flightState);
  }
  const fs = flightState;
  const oidc = {
    issuer: config.issuer,
    allowInsecureIssuer: config.allowInsecureIssuer,
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    redirectUri: config.redirectUri,
    scope: config.scope,
    fetch: config.fetch,
  };
  const isSec = (req: Request): boolean => {
    if (config.cookieSecure !== undefined) return config.cookieSecure;
    if (config.redirectUri.startsWith("https://")) return true;
    try { return new URL(req.url).protocol === "https:"; } catch { return false; }
  };
  const cOpts = (req: Request, maxAge: number) => ({ maxAge, httpOnly: true, secure: isSec(req), sameSite });
  const issueCookie = async (req: Request, sid: string, exp: number, now: number) =>
    serializeCookie(
      sName,
      await signCookiePayload(serializeSessionCookiePayload(sid, exp), config.cookieSecret, "session"),
      cOpts(req, Math.max(1, Math.ceil((exp - now) / 1000))),
    );
  const drop = async (sid: string) => {
    await store.delete(sid);
    fs.lastWriteAt.delete(sid);
  };
  const resolveInternal = async (req: Request, slide: boolean): Promise<ResolvedServerSession> => {
    const now = nowFn();
    const signed = parseCookies(req.headers.get("cookie")).get(sName);
    const verified = signed ? await verifyCookiePayload(signed, config.cookieSecret, "session") : null;
    const parsed = verified ? parseSessionCookiePayload(verified) : null;
    if (!parsed || parsed.exp <= now) return { session: null, setCookie: null };
    const rec = await store.get(parsed.sid);
    if (!rec) return { session: null, setCookie: null };
    const recAbs = typeof rec.absoluteExpiresAt === "number" ? rec.absoluteExpiresAt : rec.createdAt + absMs;
    const expired =
      rec.expiresAt <= now ||
      (typeof rec.absoluteExpiresAt === "number" && rec.absoluteExpiresAt <= now) ||
      (slideOn && rec.createdAt + absMs <= now);
    if (expired || (config.validateSession && !(await config.validateSession(rec, req).catch(() => false)))) {
      await drop(parsed.sid);
      return { session: null, setCookie: null };
    }
    if (!slide || !slideOn || rec.expiresAt - now >= idleMs * renewRatio) return { session: rec, setCookie: null };
    const nextExp = Math.min(now + idleMs, recAbs);
    if (nextExp <= rec.expiresAt) return { session: rec, setCookie: null };
    const running = fs.inFlight.get(rec.id);
    if (running) {
      const merged = await running;
      return { session: merged, setCookie: await issueCookie(req, merged.id, merged.expiresAt, now) };
    }
    const prev = fs.lastWriteAt.get(rec.id);
    if (minGapMs > 0 && prev !== undefined && now - prev < minGapMs) return { session: rec, setCookie: null };
    const updated: ServerSessionRecord = { ...rec, expiresAt: nextExp, absoluteExpiresAt: recAbs };
    const flight = (async () => {
      await store.set(updated);
      fs.lastWriteAt.set(rec.id, now);
      if (fs.lastWriteAt.size > 4096) {
        const cut = now - Math.max(minGapMs, 60_000);
        for (const [k, ts] of fs.lastWriteAt) if (ts <= cut) fs.lastWriteAt.delete(k);
      }
      return updated;
    })().finally(() => {
      if (fs.inFlight.get(rec.id) === flight) fs.inFlight.delete(rec.id);
    });
    fs.inFlight.set(rec.id, flight);
    const saved = await flight;
    return { session: saved, setCookie: await issueCookie(req, saved.id, saved.expiresAt, now) };
  };
  const resolveSession = (req: Request) => resolveInternal(req, true);
  const getSession = async (req: Request) => (await resolveSession(req)).session;

  const start = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const { verifier, challenge } = await createPkcePair();
    const state = randomToken(24);
    const nonce = randomToken(24);
    const pending: PendingAuthPayload = {
      state,
      nonce,
      verifier,
      returnTo: sanitizeReturnTo(url.searchParams.get("return_to"), defReturn),
      exp: nowFn() + PENDING_TTL_SEC * 1000,
    };
    const pCookie = serializeCookie(
      pName,
      await encryptCookiePayload(JSON.stringify(pending), config.cookieSecret, "pending"),
      cOpts(req, PENDING_TTL_SEC),
    );
    const prompt = url.searchParams.get("prompt") ?? undefined;
    const loginHint = url.searchParams.get("login_hint") ?? undefined;
    const authUrl = buildAuthorizationUrl(oidc, {
      state,
      nonce,
      codeChallenge: challenge,
      ...(prompt ? { prompt } : {}),
      ...(loginHint ? { loginHint } : {}),
    });
    return wantsJson(req, url)
      ? jsonRes({ ok: true, authorizeUrl: authUrl, oauthQuery: new URL(authUrl).search.slice(1), state }, 200, [pCookie])
      : redirRes(authUrl, [pCookie]);
  };

  const callbackError = (
    req: Request,
    url: URL,
    code: string,
    message: string,
    status: number,
    clearP: string,
    extra?: Record<string, unknown>,
    pendingReturnTo?: string | null,
  ): Response => {
    const accept = req.headers.get("accept")?.toLowerCase() ?? "";
    if (!wantsJson(req, url) && (Boolean(config.errorRedirectUri) || accept.includes("text/html"))) {
      const fallbackRel = pendingReturnTo ? sanitizeReturnTo(pendingReturnTo, defReturn) : defReturn;
      const target = new URL(resolveErrorRedirectBase(config.errorRedirectUri, fallbackRel, url.origin));
      target.searchParams.set("auth_error", code);
      const location = target.origin === url.origin
        ? `${target.pathname}${target.search}${target.hash}`
        : target.toString();
      return redirRes(location, [clearP]);
    }
    return errRes(code, message, status, [clearP], extra);
  };

  const callback = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const clearP = serializeCookie(pName, "", cOpts(req, 0));
    const oauthErr = url.searchParams.get("error");
    if (oauthErr) {
      const desc = url.searchParams.get("error_description") ?? "OAuth failed";
      return callbackError(req, url, oauthErr, desc, 401, clearP, { errorDescription: desc });
    }
    const code = url.searchParams.get("code") ?? "";
    const state = url.searchParams.get("state") ?? "";
    if (!code || !state) return callbackError(req, url, "invalid_request", "Missing code or state", 400, clearP);

    const enc = parseCookies(req.headers.get("cookie")).get(pName);
    const raw = enc ? await decryptCookiePayload(enc, config.cookieSecret, "pending") : null;
    let pending: PendingAuthPayload | null = null;
    if (raw) {
      try { pending = JSON.parse(raw) as PendingAuthPayload; } catch { pending = null; }
    }
    const now = nowFn();
    if (!pending || pending.exp <= now || !constantTimeEqual(pending.state, state)) {
      return callbackError(req, url, "invalid_state", "Invalid or expired state", 400, clearP, undefined, pending?.returnTo);
    }

    let tokens;
    let claims;
    try {
      tokens = await exchangeCode(oidc, { code, codeVerifier: pending.verifier });
      claims = await verifyIdToken(tokens.idToken, {
        issuer: config.issuer,
        allowInsecureIssuer: config.allowInsecureIssuer,
        clientId: config.clientId,
        nonce: pending.nonce,
        jwks,
      });
      if (config.fetchUserInfo !== false && tokens.accessToken) {
        const profile = await fetchUserInfo(oidc, tokens.accessToken);
        if (profile.sub === claims.sub) {
          claims = { ...claims, ...profile };
        }
      }
    } catch (e) {
      const eCode = e && typeof e === "object" && "code" in e && typeof e.code === "string" ? e.code : "callback_failed";
      return callbackError(req, url, eCode, e instanceof Error ? e.message : "Callback failed", 400, clearP, undefined, pending.returnTo);
    }

    const id = randomToken(32);
    const absExp = now + absMs;
    const exp = slideOn ? Math.min(now + idleMs, absExp) : now + ttlSec * 1000;
    const rec: ServerSessionRecord = {
      id,
      sub: claims.sub,
      sid: typeof claims.sid === "string" && claims.sid ? claims.sid : null,
      idToken: tokens.idToken,
      claims,
      createdAt: now,
      expiresAt: exp,
      absoluteExpiresAt: absExp,
    };
    await store.set(rec);
    const sCookie = await issueCookie(req, id, exp, now);
    const ret = sanitizeReturnTo(pending.returnTo, defReturn);
    return wantsJson(req, url)
      ? jsonRes(
          {
            ok: true,
            authenticated: true,
            returnTo: ret,
            user: claims,
            session: { id, sub: rec.sub, sid: rec.sid ?? null, expiresAt: exp, absoluteExpiresAt: absExp },
          },
          200,
          [clearP, sCookie],
        )
      : redirRes(ret, [clearP, sCookie]);
  };

  const logout = async (req: Request): Promise<Response> => {
    const m = req.method.toUpperCase();
    if (m !== "POST" && !(config.allowGetLogout && m === "GET")) {
      return errRes("method_not_allowed", "POST required", 405);
    }
    const url = new URL(req.url);
    const sfs = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
    if (sfs && sfs !== "same-origin" && sfs !== "none") return errRes("csrf_forbidden", "Cross-site forbidden", 403);
    const origin = req.headers.get("origin")?.trim();
    if (origin && origin !== url.origin) return errRes("csrf_forbidden", "Origin mismatch", 403);

    const rawRedir = url.searchParams.get("post_logout_redirect_uri")?.trim();
    let postUri = config.postLogoutRedirectUri;
    if (rawRedir) {
      const rel = sanitizeReturnTo(rawRedir, "");
      if (rel) postUri = `${url.origin}${rel}`;
      else if (rawRedir === config.postLogoutRedirectUri || config.allowedPostLogoutRedirectUris?.includes(rawRedir)) {
        postUri = rawRedir;
      } else return errRes("invalid_redirect_uri", "Invalid post_logout_redirect_uri", 400);
    }

    const { session: existing } = await resolveInternal(req, false);
    if (existing) await drop(existing.id);

    const clearS = serializeCookie(sName, "", cOpts(req, 0));
    const finalUri = applyLoggedOutParam(postUri, Boolean(config.appendLoggedOutParam));
    const endSessionUrl = buildEndSessionUrl(oidc, {
      ...(existing?.idToken ? { idTokenHint: existing.idToken } : {}),
      ...(finalUri ? { postLogoutRedirectUri: finalUri } : {}),
    });
    return wantsJson(req, url)
      ? jsonRes({ ok: true, endSessionUrl }, 200, [clearS])
      : redirRes(endSessionUrl, [clearS]);
  };

  const backchannel = async (req: Request): Promise<Response> => {
    if (req.method.toUpperCase() !== "POST") return errRes("method_not_allowed", "POST required", 405);
    const body = await req.text();
    let tok = "";
    if ((req.headers.get("content-type") ?? "").includes("application/json")) {
      try {
        const p = JSON.parse(body) as { logout_token?: string };
        tok = typeof p.logout_token === "string" ? p.logout_token : "";
      } catch { tok = ""; }
    } else {
      tok = new URLSearchParams(body).get("logout_token") ?? "";
    }
    if (!tok) return errRes("invalid_request", "Missing logout_token", 400);

    let claims;
    try {
      claims = await verifyLogoutToken(tok, {
        issuer: config.issuer,
        allowInsecureIssuer: config.allowInsecureIssuer,
        clientId: config.clientId,
        jwks,
      });
    } catch (e) {
      return errRes("invalid_logout_token", e instanceof Error ? e.message : "Invalid logout_token", 400);
    }
    if (store.isJtiSeen) {
      try {
        if (await store.isJtiSeen(claims.jti)) {
          return jsonRes({ ok: true, idempotent: true, revoked: 0 });
        }
      } catch {
        /* jti 去重查询异常时降级放行，确保后续会话吊销仍能执行 */
      }
    }
    let revoked = 0;
    try {
      revoked = claims.sid
        ? await store.revokeBySid(claims.sid, claims.sub)
        : claims.sub
          ? await store.revokeBySub(claims.sub)
          : 0;
    } catch (e) {
      return errRes("session_revoke_failed", e instanceof Error ? e.message : "Revoke failed", 500);
    }
    if (store.markJtiSeen) {
      try {
        await store.markJtiSeen(claims.jti, Math.max(nowFn() + 120_000, (claims.exp + 60) * 1000));
      } catch {
        /* jti 去重写入异常时降级放行，避免掩盖已完成的会话吊销结果 */
      }
    }
    return jsonRes({ ok: true, revoked });
  };

  const session = async (req: Request): Promise<Response> => {
    const { session: rec, setCookie } = await resolveSession(req);
    if (!rec) return jsonRes({ authenticated: false, session: null, user: null } satisfies BandAuthSessionView);
    const payload: BandAuthSessionView = {
      authenticated: true,
      session: {
        id: rec.id,
        sub: rec.sub,
        sid: rec.sid ?? null,
        expiresAt: rec.expiresAt,
        ...(rec.absoluteExpiresAt !== undefined ? { absoluteExpiresAt: rec.absoluteExpiresAt } : {}),
      },
      user: rec.claims,
    };
    return jsonRes(payload, 200, setCookie ? [setCookie] : []);
  };

  const handler = async (req: Request): Promise<Response> => {
    try {
      const path = new URL(req.url).pathname.replace(/\/+$/u, "") || "/";
      const sub = !basePath
        ? path
        : path === basePath
          ? "/"
          : path.startsWith(`${basePath}/`)
            ? path.slice(basePath.length)
            : path;
      if (sub === "/start" || sub === "/login") return await start(req);
      if (sub === "/callback") return await callback(req);
      if (sub === "/logout") return await logout(req);
      if (sub === "/backchannel") return await backchannel(req);
      if (sub === "/session") return await session(req);
      return errRes("not_found", `Route not found: ${path}`, 404);
    } catch (e) {
      if (e instanceof BandAuthServerError) return errRes(e.code, e.message, e.status);
      return errRes("auth_handler_error", e instanceof Error ? e.message : "Auth failed", 500);
    }
  };

  return {
    basePath,
    start,
    callback,
    logout,
    backchannel,
    session,
    getSession,
    resolveSession,
    hasSessionCookie: (req: Request) => hasSessionCookie(req, sName),
    handler,
  };
}

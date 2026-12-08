/**
 * 档位 ①（托管登录页）标准 OIDC 服务端处理器示例（兼容 Node / Cloudflare Workers）。
 * 依赖零运行时依赖的 @band-auth/oidc-client，完整覆盖授权发起、PKCE 换票、ID Token 验签、
 * RP-initiated 登出与 Back-Channel Logout。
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
  type LogoutTokenClaims,
} from "@band-auth/oidc-client";

export interface HostedOidcEnv {
  OIDC_ISSUER: string;
  OIDC_CLIENT_ID: string;
  OIDC_CLIENT_SECRET: string;
  APP_ORIGIN: string;
}

export interface SessionStore {
  savePendingAuth(state: string, record: { verifier: string; nonce: string }): Promise<void>;
  takePendingAuth(state: string): Promise<{ verifier: string; nonce: string } | null>;
  createUserSession(input: { sub: string; sid?: string; idToken: string }): Promise<string>;
  deleteSessionsBySid(sid: string): Promise<void>;
  deleteSessionsBySub(sub: string): Promise<void>;
  hasSeenLogoutJti(jti: string): Promise<boolean>;
  markLogoutJtiSeen(jti: string): Promise<void>;
}

const jwksCache = new JwksCache();

function buildConfig(env: HostedOidcEnv) {
  const origin = env.APP_ORIGIN.replace(/\/$/, "");
  return {
    issuer: env.OIDC_ISSUER.replace(/\/$/, ""),
    clientId: env.OIDC_CLIENT_ID,
    clientSecret: env.OIDC_CLIENT_SECRET,
    redirectUri: `${origin}/api/auth/oidc/callback`,
    postLogoutRedirectUri: `${origin}/`,
  };
}

export async function handleOidcRequest(
  request: Request,
  env: HostedOidcEnv,
  store: SessionStore,
): Promise<Response> {
  const url = new URL(request.url);
  const config = buildConfig(env);

  // 1. 发起登录跳转（托管页会完成登录、2FA 与授权确认）
  if (request.method === "GET" && url.pathname === "/api/auth/oidc/start") {
    const { verifier, challenge } = await createPkcePair();
    const state = randomToken();
    const nonce = randomToken();
    await store.savePendingAuth(state, { verifier, nonce });

    const authUrl = buildAuthorizationUrl(config, {
      state,
      nonce,
      codeChallenge: challenge,
    });
    return Response.redirect(authUrl, 302);
  }

  // 2. OIDC 回调换票与 ID Token 验签
  if (request.method === "GET" && url.pathname === "/api/auth/oidc/callback") {
    const err = url.searchParams.get("error");
    if (err) {
      return Response.json({ error: "access_denied" }, { status: 401 });
    }
    const state = url.searchParams.get("state") ?? "";
    const code = url.searchParams.get("code") ?? "";
    const pending = state ? await store.takePendingAuth(state) : null;
    if (!pending || !code) {
      return Response.json({ error: "invalid_state" }, { status: 400 });
    }

    const tokens = await exchangeCode(config, {
      code,
      codeVerifier: pending.verifier,
    });

    const claims = await verifyIdToken(tokens.idToken, {
      issuer: config.issuer,
      clientId: config.clientId,
      nonce: pending.nonce,
      jwks: jwksCache,
    });

    // 必须使用 pairwise sub 作为本地用户主键，不要用 email
    const sessionCookie = await store.createUserSession({
      sub: claims.sub,
      sid: typeof claims.sid === "string" ? claims.sid : undefined,
      idToken: tokens.idToken,
    });

    return new Response(null, {
      status: 302,
      headers: {
        Location: "/",
        "Set-Cookie": sessionCookie,
      },
    });
  }

  // 3. RP-initiated 登出（仅接受 POST 并校验同源，防御 GET/跨站 CSRF 强制登出）
  if (url.pathname === "/api/auth/oidc/logout") {
    if (request.method.toUpperCase() !== "POST") {
      return Response.json(
        { error: "method_not_allowed", message: "POST required" },
        { status: 405, headers: { Allow: "POST" } },
      );
    }

    const secFetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
    if (secFetchSite && secFetchSite !== "same-origin" && secFetchSite !== "none") {
      return Response.json(
        { error: "csrf_forbidden", message: "Cross-site logout forbidden" },
        { status: 403 },
      );
    }

    const originHeader = request.headers.get("origin")?.trim();
    const allowedOrigins = new Set<string>([url.origin]);
    try {
      allowedOrigins.add(new URL(config.postLogoutRedirectUri).origin);
    } catch {
      // ignore invalid postLogoutRedirectUri
    }
    if (originHeader && !allowedOrigins.has(originHeader)) {
      return Response.json(
        { error: "csrf_forbidden", message: "Origin mismatch" },
        { status: 403 },
      );
    }

    let idTokenHint: string | undefined;
    const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
    const bodyText = await request.text();
    if (bodyText) {
      if (contentType.includes("application/json")) {
        try {
          const parsed = JSON.parse(bodyText) as { id_token_hint?: unknown };
          if (typeof parsed.id_token_hint === "string" && parsed.id_token_hint.trim()) {
            idTokenHint = parsed.id_token_hint.trim();
          }
        } catch {
          // ignore malformed JSON body and fall back to query param
        }
      } else if (!contentType || contentType.includes("application/x-www-form-urlencoded")) {
        idTokenHint = new URLSearchParams(bodyText).get("id_token_hint")?.trim() || undefined;
      }
    }
    if (!idTokenHint) {
      idTokenHint = url.searchParams.get("id_token_hint")?.trim() || undefined;
    }

    const endSessionUrl = buildEndSessionUrl(config, {
      idTokenHint,
      postLogoutRedirectUri: config.postLogoutRedirectUri,
      state: randomToken(),
    });
    return Response.redirect(endSessionUrl, 302);
  }

  // 4. Back-Channel Logout（平台主动撤销站点会话）
  if (request.method === "POST" && url.pathname === "/api/auth/oidc/backchannel") {
    const bodyText = await request.text();
    const logoutToken = new URLSearchParams(bodyText).get("logout_token");
    if (!logoutToken) {
      return new Response(null, { status: 400 });
    }

    let claims: LogoutTokenClaims;
    try {
      claims = await verifyLogoutToken(logoutToken, {
        issuer: config.issuer,
        clientId: config.clientId,
        jwks: jwksCache,
      });
    } catch {
      return new Response(null, { status: 400 });
    }

    if (await store.hasSeenLogoutJti(claims.jti)) {
      return new Response(null, { status: 200 });
    }
    await store.markLogoutJtiSeen(claims.jti);

    if (claims.sid) {
      await store.deleteSessionsBySid(claims.sid);
    } else if (claims.sub) {
      await store.deleteSessionsBySub(claims.sub);
    }
    return new Response(null, { status: 200 });
  }

  return new Response("Not Found", { status: 404 });
}

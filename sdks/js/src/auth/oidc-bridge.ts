import type { BandAuthClient } from "../types.js";
import { AuthFlowError, createAuthFlowErrorFromResponse, normalizeAuthError } from "./errors.js";
import { broadcastAuthLifecycleEvent } from "./lifecycle.js";
import { resolveSafeReturnTo } from "./safe-url.js";

export interface CompleteSilentOidcBridgeOptions {
  client: BandAuthClient;
  bffBasePath?: string;
  returnTo?: string;
  fetch?: typeof fetch;
}

export interface CompleteSilentOidcBridgeResult {
  ok: true;
  authenticated: boolean;
  returnTo: string;
  user: Record<string, unknown> | null;
  session: Record<string, unknown> | null;
}

const spOf = (u: string) => new URL(u, "https://app.invalid").searchParams;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);

async function fetchJson(fetchImpl: typeof fetch, url: string, tag: string): Promise<Record<string, unknown>> {
  let res: Response;
  try {
    res = await fetchImpl(url, { method: "GET", credentials: "include", headers: { Accept: "application/json" } });
  } catch (error) {
    throw normalizeAuthError(error, { fallbackTag: tag });
  }
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || data?.ok === false) {
    throw createAuthFlowErrorFromResponse(res.status, data ?? {}, tag);
  }
  return data ?? {};
}

function oauthError(sp: URLSearchParams, fallbackTag: string): ReturnType<typeof normalizeAuthError> | null {
  const code = sp.get("error");
  if (!code) return null;
  const description = sp.get("error_description") || code;
  return normalizeAuthError(
    new AuthFlowError({
      message: description,
      code,
      category: code === "access_denied" ? "oauth_denied" : "oauth_state_expired",
      retryable: code !== "access_denied",
      i18nKey: code === "access_denied" ? "errors.oauth_denied" : "errors.oauth_state_expired",
    }),
    { fallbackTag },
  );
}

/** 无 iframe 三步 JSON OIDC 换票桥接 */
export async function completeSilentOidcBridge(options: CompleteSilentOidcBridgeOptions): Promise<CompleteSilentOidcBridgeResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw normalizeAuthError(
      new AuthFlowError({ message: "No fetch implementation available", code: "no_fetch", category: "network", retryable: true }),
    );
  }
  const rawBase = (options.bffBasePath ?? "/api/auth").trim().replace(/\/+$/, "");
  const base = !rawBase ? "" : rawBase[0] === "/" ? rawBase : `/${rawBase}`;
  const loc = typeof window !== "undefined" ? window.location.pathname + window.location.search + window.location.hash : "/";
  const returnTo = resolveSafeReturnTo(options.returnTo ?? loc);

  const startData = await fetchJson(fetchImpl, `${base}/start?format=json&return_to=${encodeURIComponent(returnTo)}`, "start");
  const q = str(startData.oauthQuery).replace(/^\?/, "");
  const authorizeUrl = str(startData.authorizeUrl) || (q ? `${options.client.baseUrl.replace(/\/+$/, "")}/oauth2/authorize?${q}` : "");
  if (!authorizeUrl) {
    throw normalizeAuthError(
      new AuthFlowError({ message: "Missing authorizeUrl in start response", code: "invalid_start_response", category: "unknown" }),
    );
  }

  const authData = await fetchJson(fetchImpl, authorizeUrl, "authorize");
  const authUrl = str(authData.url) || str(authData.uri);
  let sp = spOf(authUrl);
  const initialOAuthErr = oauthError(sp, "authorize");
  if (initialOAuthErr) throw initialOAuthErr;
  if (!sp.get("code") && authUrl) {
    const continued = await options.client.continueOAuthAuthorization(sp.toString());
    sp = spOf(continued.url ?? continued.uri ?? "");
  }
  const error = oauthError(sp, "authorize");
  if (error) throw error;
  const [code, state] = [sp.get("code") ?? "", sp.get("state") ?? ""];
  if (!code || !state) {
    throw normalizeAuthError(
      new AuthFlowError({ message: "Missing code/state in authorize response", code: "invalid_callback", category: "oauth_state_expired", retryable: true }),
    );
  }

  const cbData = await fetchJson(
    fetchImpl,
    `${base}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}&format=json`,
    "callback",
  );
  const [user, session] = [obj(cbData.user), obj(cbData.session)];
  broadcastAuthLifecycleEvent({ type: "AUTH_LOGIN", sub: str(user?.sub) || undefined });

  return {
    ok: true,
    authenticated: cbData.authenticated !== false,
    returnTo: resolveSafeReturnTo(str(cbData.returnTo) || returnTo),
    user,
    session,
  };
}

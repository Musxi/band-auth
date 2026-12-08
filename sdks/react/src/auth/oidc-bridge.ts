import type { BandAuthClient } from "@band-auth/js";
import { broadcastAuthLifecycleEvent } from "../lifecycle-channel.js";
import { sanitizeNavigationUrl } from "../safe-url.js";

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
const safeRel = (raw?: string | null) => {
  const s = raw?.trim();
  return s?.[0] === "/" ? (sanitizeNavigationUrl(s, { allowHash: false, allowedOrigins: [] }) ?? "/") : "/";
};

async function fetchJson(fetchImpl: typeof fetch, url: string, tag: string): Promise<Record<string, unknown>> {
  const res = await fetchImpl(url, { method: "GET", credentials: "include", headers: { Accept: "application/json" } });
  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || data?.ok === false) throw new Error(str(data?.message) || `${tag} (${res.status})`);
  return data ?? {};
}

/** 无 iframe 三步 JSON OIDC 换票桥接 */
export async function completeSilentOidcBridge(options: CompleteSilentOidcBridgeOptions): Promise<CompleteSilentOidcBridgeResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("No fetch");
  const rawBase = (options.bffBasePath ?? "/api/auth").trim().replace(/\/+$/, "");
  const base = !rawBase ? "" : rawBase[0] === "/" ? rawBase : `/${rawBase}`;
  const loc = typeof window !== "undefined" ? window.location.pathname + window.location.search + window.location.hash : "/";
  const returnTo = safeRel(options.returnTo ?? loc);

  const startData = await fetchJson(fetchImpl, `${base}/start?format=json&return_to=${encodeURIComponent(returnTo)}`, "start");
  const q = str(startData.oauthQuery).replace(/^\?/, "");
  const authorizeUrl = str(startData.authorizeUrl) || (q ? `${options.client.baseUrl.replace(/\/+$/, "")}/oauth2/authorize?${q}` : "");
  if (!authorizeUrl) throw new Error("No authorizeUrl");

  const authData = await fetchJson(fetchImpl, authorizeUrl, "authorize");
  const authUrl = str(authData.url) || str(authData.uri);
  let sp = spOf(authUrl);
  if (!sp.get("code") && !sp.get("error") && authUrl) {
    const continued = await options.client.continueOAuthAuthorization(sp.toString());
    sp = spOf(continued.url ?? continued.uri ?? "");
  }
  const oauthErr = sp.get("error");
  if (oauthErr) throw new Error(sp.get("error_description") || oauthErr);
  const [code, state] = [sp.get("code") ?? "", sp.get("state") ?? ""];
  if (!code || !state) throw new Error("No code/state");

  const cbData = await fetchJson(fetchImpl, `${base}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}&format=json`, "callback");
  const obj = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);
  const [user, session] = [obj(cbData.user), obj(cbData.session)];
  broadcastAuthLifecycleEvent({ type: "AUTH_LOGIN", sub: str(user?.sub) || undefined });

  return {
    ok: true, authenticated: cbData.authenticated !== false,
    returnTo: safeRel(str(cbData.returnTo) || returnTo),
    user, session,
  };
}

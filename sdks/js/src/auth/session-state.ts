import type { BandAuthClient, SessionPayload, SessionRecord, SessionUser } from "../types.js";
import { normalizeAuthError, type NormalizedAuthError } from "./errors.js";
import { broadcastAuthLifecycleEvent, subscribeAuthLifecycle } from "./lifecycle.js";

export type AuthSessionStatus = "loading" | "authenticated" | "anonymous" | "expired" | "error";

export interface AuthSessionSnapshot {
  status: AuthSessionStatus;
  user: SessionUser | null;
  session: SessionRecord | null;
  error: NormalizedAuthError | null;
  updatedAt: number;
}

export interface AuthSessionStateOptions {
  client: Pick<BandAuthClient, "getSession" | "signOut">;
  bffBasePath?: string;
  fetch?: typeof fetch;
  subscribeLifecycle?: boolean;
  now?: () => number;
}

export interface AuthSessionState {
  getSnapshot(): AuthSessionSnapshot;
  subscribe(listener: (snapshot: AuthSessionSnapshot) => void): () => void;
  refresh(): Promise<AuthSessionSnapshot>;
  signOut(): Promise<void>;
  markExpired(reason?: string): void;
  dispose(): void;
}

function normalizeBffBase(raw?: string): string {
  const trimmed = (raw ?? "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  return trimmed[0] === "/" ? trimmed : `/${trimmed}`;
}

function isExpired(record: SessionRecord | null | undefined, now: number): boolean {
  if (!record?.expiresAt) return false;
  const ts = Date.parse(record.expiresAt);
  return Number.isFinite(ts) && ts <= now;
}

/** 创建会话状态控制器：统一客户端 SDK / BFF `/session`、登出与跨标签生命周期同步，无框架依赖。 */
export function createAuthSessionState(options: AuthSessionStateOptions): AuthSessionState {
  const fetchImpl = options.fetch ?? (typeof fetch === "function" ? fetch : undefined);
  const bffBase = normalizeBffBase(options.bffBasePath);
  const now = options.now ?? (() => Date.now());
  const listeners = new Set<(snapshot: AuthSessionSnapshot) => void>();

  let snapshot: AuthSessionSnapshot = {
    status: "loading",
    user: null,
    session: null,
    error: null,
    updatedAt: now(),
  };
  let disposed = false;
  let refreshSeq = 0;
  let unsubscribeLifecycle: (() => void) | null = null;

  const emit = (next: Partial<AuthSessionSnapshot>) => {
    snapshot = { ...snapshot, ...next, updatedAt: now() };
    for (const listener of listeners) {
      try {
        listener(snapshot);
      } catch {
        // 单个 UI 订阅者异常不得影响会话状态机与其他订阅者
      }
    }
  };

  async function fetchBffSession(): Promise<SessionPayload | null> {
    if (!fetchImpl) throw new TypeError("fetch is unavailable");
    const res = await fetchImpl(`${bffBase}/session`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) {
      throw Object.assign(new Error(`session request failed (${res.status})`), { status: res.status, code: `http_${res.status}` });
    }
    const data = (await res.json().catch(() => null)) as Partial<SessionPayload> | null;
    if (!data?.session || !data?.user) return null;
    return { session: data.session, user: data.user, extensions: data.extensions };
  }

  async function refresh(): Promise<AuthSessionSnapshot> {
    if (disposed) return snapshot;
    const seq = ++refreshSeq;
    emit({ status: "loading", error: null });
    try {
      const payload = bffBase ? await fetchBffSession() : await options.client.getSession();
      if (disposed || seq !== refreshSeq) return snapshot;
      if (!payload?.session || !payload?.user) {
        emit({ status: "anonymous", user: null, session: null, error: null });
        return snapshot;
      }
      if (isExpired(payload.session, now())) {
        emit({ status: "expired", user: payload.user, session: payload.session, error: null });
        return snapshot;
      }
      emit({ status: "authenticated", user: payload.user, session: payload.session, error: null });
      return snapshot;
    } catch (error) {
      if (disposed || seq !== refreshSeq) return snapshot;
      emit({ status: "error", error: normalizeAuthError(error, { fallbackTag: "session" }) });
      return snapshot;
    }
  }

  async function signOut(): Promise<void> {
    if (disposed) return;
    const prevUser = snapshot.user;
    const prevSession = snapshot.session;
    try {
      if (bffBase) {
        if (!fetchImpl) throw new TypeError("fetch is unavailable");
        const res = await fetchImpl(`${bffBase}/logout`, {
          method: "POST",
          credentials: "include",
          headers: { Accept: "application/json" },
        });
        if (!res.ok && res.status !== 401) {
          throw Object.assign(new Error(`logout failed (${res.status})`), { status: res.status, code: `http_${res.status}` });
        }
      } else {
        await options.client.signOut();
      }
    } catch (error) {
      emit({ error: normalizeAuthError(error, { fallbackTag: "logout" }) });
      throw error;
    }
    if (disposed) return;
    emit({ status: "anonymous", user: null, session: null, error: null });
    broadcastAuthLifecycleEvent({
      type: "AUTH_LOGOUT",
      sub: prevUser ? prevUser.id || undefined : undefined,
      reason: prevSession ? "user_sign_out" : undefined,
    });
  }

  function markExpired(reason?: string): void {
    if (disposed) return;
    emit({ status: "expired", error: null });
    broadcastAuthLifecycleEvent({ type: "AUTH_SESSION_EXPIRED", sub: snapshot.user?.id || undefined, reason });
  }

  if (options.subscribeLifecycle !== false) {
    unsubscribeLifecycle = subscribeAuthLifecycle({
      onLogin: () => {
        void refresh();
      },
      onAccountSwitched: () => {
        void refresh();
      },
      onLogout: () => {
        if (disposed) return;
        emit({ status: "anonymous", user: null, session: null, error: null });
      },
      onSessionExpired: () => {
        if (disposed) return;
        emit({ status: "expired", error: null });
      },
    });
  }

  return {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      listeners.add(listener);
      try {
        listener(snapshot);
      } catch {
        // 订阅时立即回调异常不应阻断注册
      }
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    signOut,
    markExpired,
    dispose() {
      if (disposed) return;
      disposed = true;
      refreshSeq += 1;
      unsubscribeLifecycle?.();
      unsubscribeLifecycle = null;
      listeners.clear();
    },
  };
}

import { useEffect, useRef } from "react";

export const AUTH_LIFECYCLE_CHANNEL_NAME = "band-auth-lifecycle";

export type AuthLifecycleEventType =
  | "AUTH_LOGIN"
  | "AUTH_LOGOUT"
  | "AUTH_SESSION_EXPIRED"
  | "AUTH_ACCOUNT_SWITCHED";

export interface AuthLifecycleEvent {
  type: AuthLifecycleEventType;
  tabId: string;
  ts: number;
  sub?: string;
  reason?: string;
}

export interface BroadcastAuthLifecycleInput {
  type: AuthLifecycleEventType;
  sub?: string;
  reason?: string;
}

export interface UseAuthLifecycleChannelOptions {
  includeSelf?: boolean;
  onLogin?: (event: AuthLifecycleEvent) => void;
  onLogout?: (event: AuthLifecycleEvent) => void;
  onSessionExpired?: (event: AuthLifecycleEvent) => void;
  onAccountSwitched?: (event: AuthLifecycleEvent) => void;
  onEvent?: (event: AuthLifecycleEvent) => void;
}

let tabId = "";
const localListeners = new Set<(event: AuthLifecycleEvent) => void>();

/** 惰性生成并缓存当前标签页标识（兼容 workerd SSR 全局求值限制） */
export function getAuthLifecycleTabId(): string {
  return (tabId ||= typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `t-${Math.random().toString(36).slice(2)}`);
}

const HANDLERS: Record<AuthLifecycleEventType, keyof UseAuthLifecycleChannelOptions> = {
  AUTH_LOGIN: "onLogin", AUTH_LOGOUT: "onLogout", AUTH_SESSION_EXPIRED: "onSessionExpired", AUTH_ACCOUNT_SWITCHED: "onAccountSwitched",
};

const optStr = (v: unknown) => (typeof v === "string" && v ? v : undefined);

function parseEvent(raw: unknown): AuthLifecycleEvent | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const tabId = optStr(o?.tabId);
  if (!o || !(String(o.type) in HANDLERS) || !tabId) return null;
  return {
    type: o.type as AuthLifecycleEventType,
    tabId,
    ts: typeof o.ts === "number" && Number.isFinite(o.ts) ? o.ts : Date.now(),
    sub: optStr(o.sub),
    reason: optStr(o.reason),
  };
}

/** 广播跨标签生命周期信号（优先 BroadcastChannel，不支持时回退 storage 事件） */
export function broadcastAuthLifecycleEvent(input: BroadcastAuthLifecycleInput | AuthLifecycleEventType): AuthLifecycleEvent {
  const n = typeof input === "string" ? { type: input } : input;
  const payload: AuthLifecycleEvent = { type: n.type, tabId: getAuthLifecycleTabId(), ts: Date.now(), sub: optStr(n.sub), reason: optStr(n.reason) };
  localListeners.forEach((fn) => { try { fn(payload); } catch {} });
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(AUTH_LIFECYCLE_CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
      return payload;
    }
  } catch {}
  try { window?.localStorage.setItem(AUTH_LIFECYCLE_CHANNEL_NAME, JSON.stringify(payload)); } catch {}
  return payload;
}

/** 订阅跨标签页认证生命周期频道（含 tabId 自过滤防回环） */
export function useAuthLifecycleChannel(options: UseAuthLifecycleChannelOptions): void {
  const ref = useRef(options);
  ref.current = options;

  useEffect(() => {
    const dispatch = (raw: unknown) => {
      const evt = parseEvent(raw);
      const o = ref.current;
      if (!evt || (!o.includeSelf && evt.tabId === getAuthLifecycleTabId())) return;
      o.onEvent?.(evt);
      (o[HANDLERS[evt.type]] as ((e: AuthLifecycleEvent) => void) | undefined)?.(evt);
    };
    localListeners.add(dispatch);

    let ch: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== "undefined") {
        ch = new BroadcastChannel(AUTH_LIFECYCLE_CHANNEL_NAME);
        ch.onmessage = (m) => dispatch(m.data);
      }
    } catch { ch = null; }
    const onStorage = (e: StorageEvent) => {
      if (e.key === AUTH_LIFECYCLE_CHANNEL_NAME && e.newValue) try { dispatch(JSON.parse(e.newValue)); } catch {}
    };
    const hasWin = typeof window !== "undefined";
    if (!ch && hasWin) window.addEventListener("storage", onStorage);
    return () => {
      localListeners.delete(dispatch);
      if (ch) ch.close();
      else if (hasWin) window.removeEventListener("storage", onStorage);
    };
  }, []);
}

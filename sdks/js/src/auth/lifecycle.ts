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

export interface SubscribeAuthLifecycleOptions {
  includeSelf?: boolean;
  onLogin?: (event: AuthLifecycleEvent) => void;
  onLogout?: (event: AuthLifecycleEvent) => void;
  onSessionExpired?: (event: AuthLifecycleEvent) => void;
  onAccountSwitched?: (event: AuthLifecycleEvent) => void;
  onEvent?: (event: AuthLifecycleEvent) => void;
}

export type UseAuthLifecycleChannelOptions = SubscribeAuthLifecycleOptions;

let tabId = "";
const localListeners = new Set<(event: AuthLifecycleEvent) => void>();

/** 惰性生成并缓存当前标签页标识（兼容 workerd SSR 全局求值限制） */
export function getAuthLifecycleTabId(): string {
  return (tabId ||= typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : `t-${Math.random().toString(36).slice(2)}`);
}

const HANDLERS: Record<AuthLifecycleEventType, keyof SubscribeAuthLifecycleOptions> = {
  AUTH_LOGIN: "onLogin",
  AUTH_LOGOUT: "onLogout",
  AUTH_SESSION_EXPIRED: "onSessionExpired",
  AUTH_ACCOUNT_SWITCHED: "onAccountSwitched",
};

const optStr = (v: unknown) => (typeof v === "string" && v ? v : undefined);

function parseEvent(raw: unknown): AuthLifecycleEvent | null {
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : null;
  const eventTabId = optStr(o?.tabId);
  if (!o || !(String(o.type) in HANDLERS) || !eventTabId) return null;
  return {
    type: o.type as AuthLifecycleEventType,
    tabId: eventTabId,
    ts: typeof o.ts === "number" && Number.isFinite(o.ts) ? o.ts : Date.now(),
    sub: optStr(o.sub),
    reason: optStr(o.reason),
  };
}

/** 广播跨标签生命周期信号（优先 BroadcastChannel，不支持时回退 storage 事件） */
export function broadcastAuthLifecycleEvent(input: BroadcastAuthLifecycleInput | AuthLifecycleEventType): AuthLifecycleEvent {
  const n = typeof input === "string" ? { type: input } : input;
  const payload: AuthLifecycleEvent = {
    type: n.type,
    tabId: getAuthLifecycleTabId(),
    ts: Date.now(),
    sub: optStr(n.sub),
    reason: optStr(n.reason),
  };
  localListeners.forEach((fn) => {
    try {
      fn(payload);
    } catch {
      // 单个本地监听器异常不得阻断其余订阅者与跨标签广播
    }
  });
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const ch = new BroadcastChannel(AUTH_LIFECYCLE_CHANNEL_NAME);
      ch.postMessage(payload);
      ch.close();
      return payload;
    }
  } catch {
    // BroadcastChannel 在受限上下文抛错时降级至 localStorage storage 事件
  }
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(AUTH_LIFECYCLE_CHANNEL_NAME, JSON.stringify(payload));
    }
  } catch {
    // 隐私模式或禁用 localStorage 时跳过持久化广播，本地监听器仍已收到事件
  }
  return payload;
}

/** 订阅跨标签/同标签认证生命周期（无 React 依赖，返回清理函数） */
export function subscribeAuthLifecycle(options: SubscribeAuthLifecycleOptions): () => void {
  const dispatch = (raw: unknown) => {
    const evt = parseEvent(raw);
    if (!evt || (!options.includeSelf && evt.tabId === getAuthLifecycleTabId())) return;
    options.onEvent?.(evt);
    const handler = options[HANDLERS[evt.type]];
    if (typeof handler === "function") {
      try {
        handler(evt);
      } catch {
        // 单个订阅回调异常不得影响其他回调与频道生命周期
      }
    }
  };
  localListeners.add(dispatch);

  let ch: BroadcastChannel | null = null;
  try {
    if (typeof BroadcastChannel !== "undefined") {
      ch = new BroadcastChannel(AUTH_LIFECYCLE_CHANNEL_NAME);
      // The current tab already delivered its events through localListeners.
      ch.onmessage = (m) => {
        if (m.data?.tabId !== getAuthLifecycleTabId()) dispatch(m.data);
      };
    }
  } catch {
    ch = null;
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key !== AUTH_LIFECYCLE_CHANNEL_NAME || !e.newValue) return;
    try {
      dispatch(JSON.parse(e.newValue));
    } catch {
      // 忽略格式损坏的跨标签 storage 载荷
    }
  };
  const hasWin = typeof window !== "undefined";
  if (!ch && hasWin) window.addEventListener("storage", onStorage);
  return () => {
    localListeners.delete(dispatch);
    if (ch) ch.close();
    else if (hasWin) window.removeEventListener("storage", onStorage);
  };
}

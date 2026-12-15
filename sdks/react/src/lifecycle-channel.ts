import { useEffect, useRef } from "react";
import {
  AUTH_LIFECYCLE_CHANNEL_NAME,
  broadcastAuthLifecycleEvent,
  getAuthLifecycleTabId,
  subscribeAuthLifecycle,
  type AuthLifecycleEvent,
  type AuthLifecycleEventType,
  type BroadcastAuthLifecycleInput,
  type UseAuthLifecycleChannelOptions,
} from "@band-auth/js/auth";

export {
  AUTH_LIFECYCLE_CHANNEL_NAME,
  broadcastAuthLifecycleEvent,
  getAuthLifecycleTabId,
  subscribeAuthLifecycle,
};
export type {
  AuthLifecycleEvent,
  AuthLifecycleEventType,
  BroadcastAuthLifecycleInput,
  UseAuthLifecycleChannelOptions,
};

/** 订阅跨标签页认证生命周期频道（含 tabId 自过滤防回环） */
export function useAuthLifecycleChannel(options: UseAuthLifecycleChannelOptions): void {
  const ref = useRef(options);
  ref.current = options;

  useEffect(() => {
    return subscribeAuthLifecycle({
      includeSelf: ref.current.includeSelf,
      onEvent: (evt) => ref.current.onEvent?.(evt),
      onLogin: (evt) => ref.current.onLogin?.(evt),
      onLogout: (evt) => ref.current.onLogout?.(evt),
      onSessionExpired: (evt) => ref.current.onSessionExpired?.(evt),
      onAccountSwitched: (evt) => ref.current.onAccountSwitched?.(evt),
    });
  }, []);
}

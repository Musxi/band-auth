import { useRef, useState } from "react";

export interface PolicyResourcesTarget {
  branding?: unknown;
  loginMethods?: unknown;
  refreshBranding: () => Promise<unknown>;
  refreshLoginMethods: () => Promise<unknown>;
}

export interface PolicyResourcesRetryResult {
  retrying: boolean;
  restartKey: number;
  retry: () => void;
}

/**
 * 策略资源重试单飞控制：重试期间忽略重复点击，并递增 restartKey 让进度护栏重新计时。
 */
export function usePolicyResourcesRetry({ branding, loginMethods, refreshBranding, refreshLoginMethods }: PolicyResourcesTarget): PolicyResourcesRetryResult {
  const retryingRef = useRef(false);
  const [retrying, setRetrying] = useState(false);
  const [restartKey, setRestartKey] = useState(0);

  const retry = () => {
    if (retryingRef.current) return;
    retryingRef.current = true;
    setRetrying(true);
    setRestartKey((key) => key + 1);
    void Promise.allSettled([
      branding ? null : refreshBranding(),
      loginMethods ? null : refreshLoginMethods(),
    ]).finally(() => {
      retryingRef.current = false;
      setRetrying(false);
    });
  };

  return { retrying, restartKey, retry };
}

import { useEffect, useRef, useState } from "react";
import { abortPendingPasskeyRequest, type AuthSessionResult, type BandAuthClient } from "@band-auth/js";

/** 校验当前页面与认证服务端是否严格同源（Conditional WebAuthn 仅限同源触发） */
export function isSameOriginPasskeyTarget(
  baseUrl: string,
  currentOrigin: string | undefined = typeof window !== "undefined" ? window.location.origin : undefined,
): boolean {
  if (!currentOrigin || !baseUrl) return false;
  try {
    return currentOrigin === new URL(baseUrl, currentOrigin).origin;
  } catch {
    return false;
  }
}

/** 判定 Passkey 异常是否属于取消/中止类静默错误 */
export function isSilentPasskeyAbortError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const name = (err as { name?: unknown }).name;
  return name === "AbortError" || name === "NotAllowedError";
}

/** 五重门控前四重同步判定（能力、策略加载、步骤/模式与严格同源） */
export function canActivatePasskeyAutofill(params: {
  capabilityPasskey: boolean;
  policyLoading: boolean;
  canPasskey: boolean;
  twoFactorStep: boolean;
  activeMode: string;
  clientBaseUrl: string;
  currentOrigin?: string;
}): boolean {
  return (
    params.capabilityPasskey &&
    !params.policyLoading &&
    params.canPasskey &&
    !params.twoFactorStep &&
    params.activeMode !== "magic_link" &&
    isSameOriginPasskeyTarget(params.clientBaseUrl, params.currentOrigin)
  );
}

export interface UsePasskeyAutofillOptions {
  client: BandAuthClient;
  capabilityPasskey: boolean;
  policyLoading: boolean;
  canPasskey: boolean;
  twoFactorStep: boolean;
  activeMode: string;
  onSuccess: (result: AuthSessionResult) => void | Promise<void>;
  onError?: (error: Error) => void;
}

/**
 * Passkey Conditional UI（浏览器自动填充凭证）生命周期 Hook：
 * 满足五重门控后静默挂起 `mediation: "conditional"` 请求，取消或中止时零红条静默退出。
 */
export function usePasskeyAutofill({
  client,
  capabilityPasskey,
  policyLoading,
  canPasskey,
  twoFactorStep,
  activeMode,
  onSuccess,
  onError,
}: UsePasskeyAutofillOptions): boolean {
  const [active, setActive] = useState(false);
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const eligible = canActivatePasskeyAutofill({
    capabilityPasskey,
    policyLoading,
    canPasskey,
    twoFactorStep,
    activeMode,
    clientBaseUrl: client.baseUrl,
  });

  useEffect(() => {
    if (!eligible || typeof window === "undefined") {
      setActive(false);
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    void (async () => {
      try {
        const pk =
          typeof PublicKeyCredential !== "undefined"
            ? PublicKeyCredential
            : (window as unknown as { PublicKeyCredential?: typeof PublicKeyCredential }).PublicKeyCredential;
        const available = await pk?.isConditionalMediationAvailable?.();
        if (cancelled || !available) {
          setActive(false);
          return;
        }
        setActive(true);
        const res = await client.signInWithPasskey({ autoFill: true, signal: controller.signal });
        if (cancelled) return;
        await onSuccessRef.current(res);
      } catch (err) {
        if (cancelled || controller.signal.aborted || isSilentPasskeyAbortError(err)) {
          return;
        }
        onErrorRef.current?.(err instanceof Error ? err : new Error(String(err)));
      } finally {
        if (!cancelled) setActive(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
      abortPendingPasskeyRequest();
      setActive(false);
    };
  }, [eligible, client]);

  return active;
}

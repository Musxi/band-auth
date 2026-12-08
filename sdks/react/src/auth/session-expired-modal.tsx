import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { CheckCircle2, X } from "lucide-react";
import { useBandAuth } from "../auth-context.js";
import type { BandAuthClassNames } from "../class-names.js";
import { getAuthLifecycleTabId, useAuthLifecycleChannel, type AuthLifecycleEvent } from "../lifecycle-channel.js";
import { SignInModal, type SignInModalSuccessPayload } from "./sign-in-modal.js";

/** 校验重登或跨标签恢复后的用户 ID 是否已变更为其他账号 */
export function hasAccountChanged(
  prevUserId?: string | null,
  nextUserId?: string | null,
): boolean {
  return Boolean(prevUserId && nextUserId && prevUserId !== nextUserId);
}

export interface SessionExpiredModalProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  bffBasePath?: string;
  returnTo?: string;
  retryIdempotentQuery?: () => Promise<void> | void;
  onRecovered?: () => void | Promise<void>;
  onError?: (error: Error) => void;
  loadingFallback?: ReactNode;
  showRecoveryNotice?: boolean;
  recoveryNoticeDurationMs?: number;
  className?: string;
  classNames?: BandAuthClassNames;
}

/** 重验成功后关闭弹窗、仅重放显式注册的幂等查询并激活非阻塞恢复状态条 */
export async function executeSessionRecovery({
  closeModal,
  showRecoveryNotice = true,
  onShowRecoveryNotice,
  retryIdempotentQuery,
  onRecovered,
}: {
  closeModal: () => void;
  showRecoveryNotice?: boolean;
  onShowRecoveryNotice?: () => void;
  retryIdempotentQuery?: () => Promise<void> | void;
  onRecovered?: () => void | Promise<void>;
}): Promise<void> {
  closeModal();
  if (showRecoveryNotice) onShowRecoveryNotice?.();
  await retryIdempotentQuery?.();
  await onRecovered?.();
}

export function SessionExpiredRecoveryBanner({
  message,
  closeLabel,
  onDismiss,
}: {
  message: string;
  closeLabel: string;
  onDismiss: () => void;
}): JSX.Element {
  return (
    <div
      data-band-auth-session-recovered=""
      role="status"
      aria-live="polite"
      className="ba-recovered-banner"
    >
      <CheckCircle2 aria-hidden="true" className="ba-alert-icon" />
      <span>{message}</span>
      <button type="button" aria-label={closeLabel} onClick={onDismiss} className="ba-recovered-close">
        <X aria-hidden="true" />
      </button>
    </div>
  );
}

/** 编辑态 401 无损重验弹窗：冻结表单保草稿，仅重放显式注册的幂等查询 */
export function SessionExpiredModal({
  open: controlledOpen,
  onOpenChange,
  retryIdempotentQuery,
  onRecovered,
  showRecoveryNotice = true,
  recoveryNoticeDurationMs = 8000,
  ...modalProps
}: SessionExpiredModalProps): JSX.Element | null {
  const { user, refreshSession, localization } = useBandAuth();
  const [internalOpen, setInternalOpen] = useState(false);
  const [recoveredVisible, setRecoveredVisible] = useState(false);
  const [accountChangedNotice, setAccountChangedNotice] = useState("");
  const isControlled = controlledOpen !== undefined;
  const open = isControlled ? controlledOpen : internalOpen;
  const openRef = useRef(open);
  openRef.current = open;
  const prevUserIdRef = useRef<string | null>(null);

  if (!open && !accountChangedNotice && user?.id) {
    prevUserIdRef.current = user.id;
  } else if (open && prevUserIdRef.current === null && user?.id) {
    prevUserIdRef.current = user.id;
  }

  const setOpen = (next: boolean) => {
    if (!next) setAccountChangedNotice("");
    if (!isControlled) setInternalOpen(next);
    onOpenChange?.(next);
  };

  useEffect(() => {
    if (open) {
      setRecoveredVisible(false);
    } else {
      setAccountChangedNotice("");
    }
  }, [open]);

  useEffect(() => {
    if (!recoveredVisible || recoveryNoticeDurationMs <= 0 || typeof window === "undefined") return;
    const timer = window.setTimeout(() => setRecoveredVisible(false), recoveryNoticeDurationMs);
    return () => window.clearTimeout(timer);
  }, [recoveredVisible, recoveryNoticeDurationMs]);

  async function verifyAndRecover(nextUserId: string | null) {
    if (hasAccountChanged(prevUserIdRef.current, nextUserId)) {
      setRecoveredVisible(false);
      setAccountChangedNotice(localization.auth.sessionAccountChangedNotice);
      return;
    }
    setAccountChangedNotice("");
    await executeSessionRecovery({
      closeModal: () => setOpen(false),
      showRecoveryNotice,
      onShowRecoveryNotice: () => setRecoveredVisible(true),
      retryIdempotentQuery,
      onRecovered,
    });
  }

  async function handleCrossTabRecovery(evt: AuthLifecycleEvent) {
    if (!openRef.current) return;
    const refreshed = await refreshSession();
    const nextUserId = refreshed?.user?.id ?? evt.sub ?? null;
    await verifyAndRecover(nextUserId);
  }

  useAuthLifecycleChannel({
    includeSelf: true,
    onSessionExpired: () => {
      if (user?.id && !accountChangedNotice) prevUserIdRef.current = user.id;
      setAccountChangedNotice("");
      setRecoveredVisible(false);
      setOpen(true);
    },
    onLogin: (evt) => {
      if (openRef.current && evt.tabId !== getAuthLifecycleTabId()) {
        void handleCrossTabRecovery(evt);
        return;
      }
      setOpen(false);
    },
    onAccountSwitched: (evt) => {
      if (openRef.current) {
        void handleCrossTabRecovery(evt);
      }
    },
  });

  if (!open && !recoveredVisible) return null;

  return (
    <>
      {open && (
        <div data-band-auth-session-expired-modal="">
          <SignInModal
            {...modalProps}
            open={open}
            onOpenChange={setOpen}
            oauthPopup={true}
            onLifecycleLogin={handleCrossTabRecovery}
            banner={
              <div role={accountChangedNotice ? "alert" : "status"} aria-live="polite">
                <div className="ba-session-title">{localization.auth.sessionExpiredTitle}</div>
                <div className="ba-session-sub">{localization.auth.sessionExpiredSubtitle}</div>
                {accountChangedNotice && (
                  <div data-band-auth-account-changed="" className="ba-modal-err" style={{ margin: "0.5rem 0 0" }}>
                    {accountChangedNotice}
                  </div>
                )}
              </div>
            }
            onSuccess={async (payload: SignInModalSuccessPayload) => {
              const nextUserId =
                payload.session?.user?.id ??
                (typeof payload.bridgeResult?.user?.sub === "string" ? payload.bridgeResult.user.sub : null) ??
                user?.id ??
                null;
              await verifyAndRecover(nextUserId);
            }}
          />
        </div>
      )}
      {!open && recoveredVisible && !accountChangedNotice && (
        <SessionExpiredRecoveryBanner
          message={localization.auth.sessionRecoveredNotice}
          closeLabel={localization.common.close}
          onDismiss={() => setRecoveredVisible(false)}
        />
      )}
    </>
  );
}

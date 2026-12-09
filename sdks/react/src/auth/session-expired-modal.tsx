import { useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import { CheckCircle2, X } from "lucide-react";
import { useBandAuth } from "../auth-context.js";
import type { BandAuthClassNames } from "../class-names.js";
import { useAuthLifecycleChannel, type AuthLifecycleEvent } from "../lifecycle-channel.js";
import { SignInModal, type SignInModalSuccessPayload } from "./sign-in-modal.js";

/** 从同源 BFF `/session` 提取当前站点 pairwise `sub`（与 OIDC 坐标系严格对齐） */
export async function fetchBffSessionSubject(
  bffBasePath: string,
  fetchImpl: typeof fetch | undefined = typeof globalThis.fetch === "function" ? globalThis.fetch : undefined,
): Promise<string | null> {
  const rawBase = bffBasePath?.trim().replace(/\/+$/, "") || "";
  const normalized = !rawBase ? "" : rawBase.startsWith("/") ? rawBase : `/${rawBase}`;
  if (!normalized || typeof fetchImpl !== "function") return null;
  try {
    const res = await fetchImpl(`${normalized}/session`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return null;
    const data = (await res.json().catch(() => null)) as {
      user?: { sub?: unknown } | null;
      session?: { sub?: unknown } | null;
    } | null;
    const sub = data?.user?.sub ?? data?.session?.sub ?? null;
    return typeof sub === "string" && sub.trim() ? sub.trim() : null;
  } catch {
    return null;
  }
}

/** 校验重登或跨标签恢复后的用户标识是否已变更为其他账号 */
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
  bffBasePath = "/api/auth",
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
  const prevSubjectRef = useRef<string | null>(null);
  const recoveringRef = useRef(false);

  const rawBff = bffBasePath?.trim().replace(/\/+$/, "") || "";
  const trimmedBff = !rawBff ? "" : rawBff.startsWith("/") ? rawBff : `/${rawBff}`;

  if (!trimmedBff) {
    if (!open && !accountChangedNotice && user?.id) {
      prevSubjectRef.current = user.id;
    } else if (open && prevSubjectRef.current === null && user?.id) {
      prevSubjectRef.current = user.id;
    }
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
    if (open || accountChangedNotice || !trimmedBff) return;
    let active = true;
    void fetchBffSessionSubject(trimmedBff).then((sub) => {
      if (active && sub && !openRef.current) {
        prevSubjectRef.current = sub;
      }
    });
    return () => {
      active = false;
    };
  }, [open, accountChangedNotice, trimmedBff, user?.id]);

  useEffect(() => {
    if (!recoveredVisible || recoveryNoticeDurationMs <= 0 || typeof window === "undefined") return;
    const timer = window.setTimeout(() => setRecoveredVisible(false), recoveryNoticeDurationMs);
    return () => window.clearTimeout(timer);
  }, [recoveredVisible, recoveryNoticeDurationMs]);

  async function verifyAndRecover(nextSubject: string | null) {
    if (hasAccountChanged(prevSubjectRef.current, nextSubject)) {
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

  async function handleLifecycleRecovery(evt: AuthLifecycleEvent) {
    if (!openRef.current || recoveringRef.current) return;
    recoveringRef.current = true;
    try {
      if (trimmedBff) {
        const [, bffSub] = await Promise.all([
          refreshSession(),
          fetchBffSessionSubject(trimmedBff),
        ]);
        await verifyAndRecover(bffSub ?? evt.sub ?? null);
      } else {
        const refreshed = await refreshSession();
        await verifyAndRecover(refreshed?.user?.id ?? null);
      }
    } finally {
      recoveringRef.current = false;
    }
  }

  useAuthLifecycleChannel({
    includeSelf: true,
    onSessionExpired: (evt) => {
      if (!trimmedBff) {
        if (user?.id && !accountChangedNotice) prevSubjectRef.current = user.id;
      } else if (prevSubjectRef.current === null && evt.sub) {
        prevSubjectRef.current = evt.sub;
      }
      setAccountChangedNotice("");
      setRecoveredVisible(false);
      setOpen(true);
    },
  });

  if (!open && !recoveredVisible) return null;

  return (
    <>
      {open && (
        <div data-band-auth-session-expired-modal="">
          <SignInModal
            {...modalProps}
            bffBasePath={trimmedBff}
            open={open}
            onOpenChange={setOpen}
            closeOnSuccess={false}
            oauthPopup={true}
            onLifecycleLogin={handleLifecycleRecovery}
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
              if (recoveringRef.current) return;
              recoveringRef.current = true;
              try {
                let nextSubject: string | null = null;
                if (trimmedBff) {
                  const bridgeSub =
                    typeof payload.bridgeResult?.user?.sub === "string"
                      ? payload.bridgeResult.user.sub
                      : null;
                  nextSubject = bridgeSub ?? (await fetchBffSessionSubject(trimmedBff));
                } else {
                  nextSubject = payload.session?.user?.id ?? payload.result?.user?.id ?? null;
                }
                await verifyAndRecover(nextSubject);
              } finally {
                recoveringRef.current = false;
              }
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

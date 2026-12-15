import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type JSX, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AppShellSkeleton as UiAppShellSkeleton,
  AuthHeaderSlot as UiAuthHeaderSlot,
  AuthTimeoutRecoveryCard,
  useProgressiveLoaderState,
} from "@idp/ui/auth-loading-presets";
import { acquireBodyScrollLock } from "@idp/ui/utils";
import { X } from "lucide-react";
import { useBandAuth, useBranding } from "../auth-context.js";
import { cn, type BandAuthClassNames } from "../class-names.js";
import { useAuthLifecycleChannel, type AuthLifecycleEvent } from "../lifecycle-channel.js";
import { formatMessage } from "../i18n.js";
import { sanitizeNavigationUrl } from "../safe-url.js";
import { resolveThemeCssVariables } from "../styles.js";
import { resolveBaThemeAttribute, resolveEffectiveDarkTheme } from "../theme-mode.js";
import type { SessionUser } from "@band-auth/js";
import type { AppShellSkeletonProps, AuthHeaderSlotProps, SignInSuccessPayload } from "../types.js";
import { completeSilentOidcBridge, type CompleteSilentOidcBridgeResult } from "./oidc-bridge.js";
import { ForgotPasswordForm } from "./password-recovery-views.js";
import { SignUpForm } from "./sign-up-form.js";
import {
  LegalLinksNotice,
  renderAuthLoadingPreset,
  resolveLegalLinksView,
  SignInForm,
  type LegalLinksView,
} from "./sign-in-form.js";

export { resolveLegalLinksView, type LegalLinksView };

export interface SignInModalSuccessPayload extends SignInSuccessPayload {
  bridgeResult?: CompleteSilentOidcBridgeResult;
}

export interface SignInModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bffBasePath?: string;
  oauthPopup?: boolean;
  returnTo?: string;
  oauthQuery?: string;
  callbackURL?: string;
  forgotPasswordUrl?: string;
  onForgotPasswordClick?: () => void;
  signUpUrl?: string;
  onSignUpClick?: () => void;
  loadingFallback?: ReactNode;
  banner?: ReactNode;
  portalContainer?: Element | DocumentFragment | null;
  closeOnSuccess?: boolean;
  onLifecycleLogin?: (event: AuthLifecycleEvent) => void | Promise<void>;
  onSuccess?: (payload: SignInModalSuccessPayload) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

const FOCUSABLE =
  'a[href],button:not(:disabled),input:not([type="hidden"]):not(:disabled),select:not(:disabled),textarea:not([type="hidden"]):not(:disabled),[tabindex]:not([tabindex="-1"]),[contenteditable]:not([contenteditable="false"])';
const PRIMARY_INPUT = 'input:not([type="hidden"]):enabled';
type SignInModalView = "sign-in" | "sign-up" | "forgot-password";


async function fetchBffSessionState(
  bffBasePath: string,
): Promise<{ user: SessionUser | null; session: Record<string, unknown> | null }> {
  if (!bffBasePath || typeof fetch !== "function") {
    return { user: null, session: null };
  }
  try {
    const res = await fetch(`${bffBasePath}/session`, {
      method: "GET",
      credentials: "include",
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { user: null, session: null };
    const data = (await res.json().catch(() => null)) as {
      user?: SessionUser | null;
      session?: Record<string, unknown> | null;
    } | null;
    return {
      user: data?.user ?? null,
      session: data?.session && typeof data.session === "object" ? data.session : null,
    };
  } catch {
    return { user: null, session: null };
  }
}

/** 原地站内登录弹窗：支持焦点陷阱、Escape 关闭、引用计数锁滚、Portal 作用域同步与无 iframe 换票桥 */
export function SignInModal({
  open, onOpenChange, bffBasePath = "/api/auth", oauthPopup, returnTo, oauthQuery, callbackURL,
  forgotPasswordUrl, onForgotPasswordClick, signUpUrl, onSignUpClick,
  loadingFallback, banner, portalContainer, closeOnSuccess = true, onLifecycleLogin, onSuccess, onError,
  className, classNames,
}: SignInModalProps): JSX.Element | null {
  const auth = useBandAuth();
  const branding = useBranding();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backdropPointerDownRef = useRef(false);
  const [bridgeError, setBridgeError] = useState("");
  const [bridging, setBridging] = useState(false);
  const [view, setView] = useState<SignInModalView>("sign-in");

  const rawBff = bffBasePath?.trim().replace(/\/+$/, "") || "";
  const trimmedBff = !rawBff ? "" : rawBff.startsWith("/") ? rawBff : `/${rawBff}`;

  const openRef = useRef(open);
  openRef.current = open;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const bridgingRef = useRef(bridging);
  bridgingRef.current = bridging;
  const closeOnSuccessRef = useRef(closeOnSuccess);
  closeOnSuccessRef.current = closeOnSuccess;
  const trimmedBffRef = useRef(trimmedBff);
  trimmedBffRef.current = trimmedBff;
  const onLifecycleLoginRef = useRef(onLifecycleLogin);
  onLifecycleLoginRef.current = onLifecycleLogin;
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const refreshSessionRef = useRef(auth.refreshSession);
  refreshSessionRef.current = auth.refreshSession;

  const policyLoading = open && (!auth.loginMethodsLoaded || !auth.brandingLoaded);
  const loaderPhase = useProgressiveLoaderState({ loading: policyLoading });
  const close = () => {
    if (!bridgingRef.current) onOpenChangeRef.current(false);
  };

  async function handleLifecycleEvent(evt: AuthLifecycleEvent) {
    if (!openRef.current) return;
    if (onLifecycleLoginRef.current) {
      await onLifecycleLoginRef.current(evt);
      return;
    }
    if (bridgingRef.current) return;
    try {
      const [session, bffState] = await Promise.all([
        refreshSessionRef.current(),
        trimmedBffRef.current
          ? fetchBffSessionState(trimmedBffRef.current)
          : Promise.resolve({ user: null, session: null }),
      ]);
      const bffUser = bffState.user;
      await onSuccessRef.current?.({
        result: { user: session?.user ?? bffUser },
        session,
      });
      if (closeOnSuccessRef.current !== false) {
        onOpenChangeRef.current(false);
      }
    } catch (err) {
      onErrorRef.current?.(err instanceof Error ? err : new Error(String(err)));
    }
  }

  useAuthLifecycleChannel({
    onLogin: (evt) => {
      void handleLifecycleEvent(evt);
    },
    onAccountSwitched: (evt) => {
      void handleLifecycleEvent(evt);
    },
  });

  useEffect(() => {
    setView("sign-in");
    setBridgeError("");
  }, [open]);

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const releaseScrollLock = acquireBodyScrollLock();
    const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const box = dialogRef.current;
    queueMicrotask(() => (box?.querySelector<HTMLElement>(PRIMARY_INPUT) ?? box?.querySelector<HTMLElement>(FOCUSABLE) ?? box)?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab" || !box) return;
      const active = document.activeElement;
      const els = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === active);
      if (els.length === 0) {
        e.preventDefault();
        box.focus();
        return;
      }
      const [first, last] = [els[0]!, els[els.length - 1]!];
      if (!active || active === box || !box.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }
      if ((e.shiftKey && active === first) || (!e.shiftKey && active === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseScrollLock();
      prevActive?.focus?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open || policyLoading || typeof document === "undefined") return;
    const box = dialogRef.current;
    if (!box) return;
    const active = document.activeElement;
    const shouldShiftToInput =
      !active ||
      active === document.body ||
      active === box ||
      (active instanceof HTMLElement && active.classList.contains("ba-modal-close"));
    if (shouldShiftToInput) box.querySelector<HTMLElement>(PRIMARY_INPUT)?.focus();
  }, [open, policyLoading]);

  const br = branding.data?.branding;
  const darkMode = br?.darkMode;
  const baTheme = resolveBaThemeAttribute(darkMode);
  const isTenantNeutral = Boolean(br?.hidePlatformBrand);
  const classTokens = useMemo(
    () => [auth.appearance?.className, auth.classNames?.root] as const,
    [auth.appearance?.className, auth.classNames?.root],
  );
  const isDarkTheme = auth.isDarkTheme ?? resolveEffectiveDarkTheme({ darkMode, classTokens });
  const cssVariables = useMemo(
    () => resolveThemeCssVariables(branding.data, auth.appearance, isDarkTheme),
    [branding.data, auth.appearance, isDarkTheme],
  );

  if (!open) return null;

  const t = auth.localization.signIn;
  const fallbackNode = loadingFallback ?? auth.loadingFallback;
  const msg = br?.loading?.message?.trim() || auth.localization.common.loading;
  const legalView = resolveLegalLinksView(br?.legalLinks);
  const effectiveOAuthPopup = oauthPopup ?? Boolean(trimmedBff);
  const hasCssVariables = Object.keys(cssVariables).length > 0;
  let resetPasswordUrl: string | undefined;
  try {
    const base = new URL(auth.client.baseUrl);
    resetPasswordUrl = /^https?:$/.test(base.protocol) ? `${base.origin}/reset-password` : undefined;
  } catch {
    resetPasswordUrl = undefined;
  }
  const allowedOrigins = [auth.client.baseUrl];
  const hasExternalForgot = Boolean(onForgotPasswordClick || sanitizeNavigationUrl(forgotPasswordUrl, { allowedOrigins }));
  const hasExternalSignUp = Boolean(onSignUpClick || sanitizeNavigationUrl(signUpUrl, { allowedOrigins }));
  const openView = (next: SignInModalView) => {
    setBridgeError("");
    setView(next);
    queueMicrotask(() => dialogRef.current?.querySelector<HTMLElement>(PRIMARY_INPUT)?.focus());
  };
  const dialogLabel =
    view === "sign-up"
      ? formatMessage(auth.localization.signUp.title, { brandName: branding.brandName })
      : view === "forgot-password"
        ? auth.localization.auth.forgotPasswordTitle
        : t.signInButton;

  async function handleFormSuccess(payload: SignInSuccessPayload) {
    setBridgeError("");
    if (!trimmedBff) {
      await onSuccess?.(payload);
      if (closeOnSuccess !== false) onOpenChangeRef.current(false);
      return;
    }
    setBridging(true);
    try {
      const bridgeResult = await completeSilentOidcBridge({ client: auth.client, bffBasePath: trimmedBff, returnTo });
      await auth.refreshSession();
      await onSuccess?.({ ...payload, bridgeResult });
      if (closeOnSuccess !== false) onOpenChangeRef.current(false);
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      setBridgeError(e.message);
      onError?.(e);
    } finally {
      setBridging(false);
    }
  }

  const scopedModal = (
    <div
      data-band-auth-modal-portal=""
      data-ba-theme={baTheme}
      data-tenant-neutral={isTenantNeutral ? "" : undefined}
      className={cn("band-auth", auth.appearance?.className, auth.classNames?.root)}
      style={hasCssVariables ? (cssVariables as CSSProperties) : undefined}
    >
      <div
        data-band-auth-modal=""
        className={cn("ba-modal-backdrop", classNames?.root)}
        onPointerDown={(e) => {
          backdropPointerDownRef.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          const startedOnBackdrop = backdropPointerDownRef.current;
          backdropPointerDownRef.current = false;
          if (startedOnBackdrop && e.target === e.currentTarget) close();
        }}
      >
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} className={cn("ba-modal-sheet", className)}>
          <span id={titleId} className="ba-sr">{dialogLabel}</span>
          <button type="button" aria-label={auth.localization.common.close} disabled={bridging} onClick={close} className="ba-modal-close">
            <X aria-hidden="true" />
          </button>

          {banner && <div className="ba-modal-banner">{banner}</div>}

          {policyLoading ? (
            loaderPhase === "hidden" ? (
              <div data-band-auth-loading-delay="" aria-busy="true" className="ba-modal-pad" style={{ minHeight: "16rem" }} />
            ) : (
              <div className="ba-modal-pad">
                {loaderPhase === "timeout"
                  ? (
                    <AuthTimeoutRecoveryCard
                      message={auth.localization.common.loadingOptionsTimeoutMessage}
                      retryLabel={auth.localization.common.loadingRetry}
                      directLoginLabel={auth.localization.common.loadingDirectLogin}
                      onRetry={() => { void auth.refreshBranding(); void auth.refreshLoginMethods(); }}
                    />
                  )
                  : fallbackNode ?? renderAuthLoadingPreset({
                      preset: br?.loading?.preset ?? "ring",
                      logoUrl: branding.logoUrl,
                      brandName: branding.brandName,
                      hidePlatformBrand: branding.hidePlatformBrand,
                      primaryColor: branding.primaryColor,
                      message: msg,
                      showTopProgress: br?.loading?.showTopProgress ?? false,
                    })}
              </div>
            )
          ) : (
            <>
              {bridgeError && <div role="alert" className="ba-modal-err">{bridgeError}</div>}
              {view === "sign-up" ? (
                <SignUpForm
                  callbackURL={callbackURL}
                  onSignInClick={() => openView("sign-in")}
                  onError={onError}
                  classNames={classNames}
                />
              ) : view === "forgot-password" ? (
                <ForgotPasswordForm
                  redirectTo={resetPasswordUrl}
                  onBackToSignIn={() => openView("sign-in")}
                  onError={onError}
                  classNames={classNames}
                />
              ) : (
                <SignInForm
                  oauthQuery={oauthQuery}
                  callbackURL={callbackURL}
                  oauthPopup={effectiveOAuthPopup}
                  bffBasePath={trimmedBff}
                  forgotPasswordUrl={hasExternalForgot ? forgotPasswordUrl : undefined}
                  onForgotPasswordClick={
                    hasExternalForgot ? onForgotPasswordClick : () => openView("forgot-password")
                  }
                  signUpUrl={hasExternalSignUp ? signUpUrl : undefined}
                  onSignUpClick={hasExternalSignUp ? onSignUpClick : () => openView("sign-up")}
                  hideLegalLinks
                  onSuccess={handleFormSuccess}
                  onError={onError}
                  classNames={classNames}
                />
              )}
              {legalView && <LegalLinksNotice legalView={legalView} t={t} variant="modal" />}
            </>
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined") {
    return createPortal(scopedModal, portalContainer ?? document.body);
  }
  return scopedModal;
}

/** 公开内容站顶栏防 CLS 固定宽高微骨架占位槽 */
export const AuthHeaderSlot: (props: AuthHeaderSlotProps) => JSX.Element = UiAuthHeaderSlot;

/** 管理后台与 SaaS 工作台 1:1 同构骨架屏（内置 150ms/300ms/5000ms 护栏） */
export const AppShellSkeleton: (props: AppShellSkeletonProps) => JSX.Element = UiAppShellSkeleton;

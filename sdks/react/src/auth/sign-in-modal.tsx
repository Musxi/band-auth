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
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { useAuthLifecycleChannel, type AuthLifecycleEvent } from "../lifecycle-channel.js";
import { resolveThemeCssVariables } from "../styles.js";
import { resolveBaThemeAttribute, resolveEffectiveDarkTheme } from "../theme-mode.js";
import type { AppShellSkeletonProps, AuthHeaderSlotProps, SignInSuccessPayload } from "../types.js";
import { completeSilentOidcBridge, type CompleteSilentOidcBridgeResult } from "./oidc-bridge.js";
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
  onLifecycleLogin?: (event: AuthLifecycleEvent) => void | Promise<void>;
  onSuccess?: (payload: SignInModalSuccessPayload) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

const FOCUSABLE =
  'a[href],button:not(:disabled),input:not([type="hidden"]):not(:disabled),select:not(:disabled),textarea:not([type="hidden"]):not(:disabled),[tabindex]:not([tabindex="-1"]),[contenteditable]:not([contenteditable="false"])';
const PRIMARY_INPUT = 'input:not([type="hidden"]):enabled';

/** 原地站内登录弹窗：支持焦点陷阱、Escape 关闭、引用计数锁滚、Portal 作用域同步与无 iframe 换票桥 */
export function SignInModal({
  open, onOpenChange, bffBasePath = "/api/auth", oauthPopup, returnTo, loadingFallback, banner,
  portalContainer, onLifecycleLogin, onSuccess, className, classNames, ...formProps
}: SignInModalProps): JSX.Element | null {
  const auth = useBandAuth();
  const branding = useBranding();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backdropPointerDownRef = useRef(false);
  const [bridgeError, setBridgeError] = useState("");
  const [bridging, setBridging] = useState(false);

  const openRef = useRef(open);
  openRef.current = open;
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const bridgingRef = useRef(bridging);
  bridgingRef.current = bridging;
  const onLifecycleLoginRef = useRef(onLifecycleLogin);
  onLifecycleLoginRef.current = onLifecycleLogin;

  const policyLoading = open && (!auth.loginMethodsLoaded || !auth.brandingLoaded);
  const loaderPhase = useProgressiveLoaderState({ loading: policyLoading });
  const close = () => {
    if (!bridgingRef.current) onOpenChangeRef.current(false);
  };

  useAuthLifecycleChannel({
    onLogin: (evt) => {
      if (!openRef.current) return;
      if (onLifecycleLoginRef.current) {
        void onLifecycleLoginRef.current(evt);
        return;
      }
      void auth.refreshSession();
      onOpenChangeRef.current(false);
    },
  });

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const releaseScrollLock = acquireBodyScrollLock();
    const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const box = dialogRef.current;
    queueMicrotask(() => (box?.querySelector<HTMLElement>(PRIMARY_INPUT) ?? box?.querySelector<HTMLElement>(FOCUSABLE) ?? box)?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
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
  const isDarkTheme = resolveEffectiveDarkTheme({ darkMode, classTokens });
  const cssVariables = useMemo(
    () => resolveThemeCssVariables(branding.data, auth.appearance, isDarkTheme),
    [branding.data, auth.appearance, isDarkTheme],
  );

  if (!open) return null;

  const t = auth.localization.signIn;
  const fallbackNode = loadingFallback ?? auth.loadingFallback;
  const msg = br?.loading?.message?.trim() || auth.localization.common.loading;
  const legalView = resolveLegalLinksView(br?.legalLinks);
  const trimmedBff = bffBasePath?.trim() || "";
  const effectiveOAuthPopup = oauthPopup ?? Boolean(trimmedBff);
  const hasCssVariables = Object.keys(cssVariables).length > 0;

  async function handleFormSuccess(payload: SignInSuccessPayload) {
    setBridgeError("");
    if (!trimmedBff) { await onSuccess?.(payload); return; }
    setBridging(true);
    try {
      const bridgeResult = await completeSilentOidcBridge({ client: auth.client, bffBasePath: trimmedBff, returnTo });
      await auth.refreshSession();
      await onSuccess?.({ ...payload, bridgeResult });
    } catch (err) {
      const e = err instanceof Error ? err : new Error(String(err));
      setBridgeError(e.message);
      formProps.onError?.(e);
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
        className={cn("ba-modal-backdrop", resolveSlotClassName("root", undefined, auth.classNames, classNames))}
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
          <span id={titleId} className="ba-sr">{t.signInButton}</span>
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
              <SignInForm
                {...formProps}
                oauthPopup={effectiveOAuthPopup}
                bffBasePath={trimmedBff}
                hideLegalLinks
                onSuccess={handleFormSuccess}
                classNames={classNames}
              />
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

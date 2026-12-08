import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from "react";
import {
  AppShellSkeleton as UiAppShellSkeleton,
  AuthHeaderSlot as UiAuthHeaderSlot,
  AuthTimeoutRecoveryCard,
  useProgressiveLoaderState,
} from "@idp/ui/auth-loading-presets";
import { X } from "lucide-react";
import { useBandAuth, useBranding } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import { useAuthLifecycleChannel } from "../lifecycle-channel.js";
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
  returnTo?: string;
  oauthQuery?: string;
  callbackURL?: string;
  forgotPasswordUrl?: string;
  onForgotPasswordClick?: () => void;
  signUpUrl?: string;
  onSignUpClick?: () => void;
  loadingFallback?: ReactNode;
  banner?: ReactNode;
  onSuccess?: (payload: SignInModalSuccessPayload) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

const FOCUSABLE = "a[href],button:enabled,input:enabled";
const PRIMARY_INPUT = 'input:not([type="hidden"]):enabled';

/** 原地站内登录弹窗：支持焦点陷阱、Escape 关闭、无 scrollTop 改动锁滚、无 iframe JSON 换票桥 */
export function SignInModal({
  open, onOpenChange, bffBasePath = "/api/auth", returnTo, loadingFallback, banner,
  onSuccess, className, classNames, ...formProps
}: SignInModalProps): JSX.Element | null {
  const auth = useBandAuth();
  const branding = useBranding();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [bridgeError, setBridgeError] = useState("");
  const [bridging, setBridging] = useState(false);

  const policyLoading = open && (!auth.loginMethodsLoaded || !auth.brandingLoaded);
  const loaderPhase = useProgressiveLoaderState({ loading: policyLoading });
  const close = () => !bridging && onOpenChange(false);

  useAuthLifecycleChannel({ onLogin: () => { if (open) { void auth.refreshSession(); onOpenChange(false); } } });

  useEffect(() => {
    if (!open || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const box = dialogRef.current;
    document.body.style.overflow = "hidden";
    queueMicrotask(() => (box?.querySelector<HTMLElement>(PRIMARY_INPUT) ?? box?.querySelector<HTMLElement>(FOCUSABLE) ?? box)?.focus());

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); return; }
      if (e.key !== "Tab" || !box) return;
      const active = document.activeElement;
      const els = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === active);
      const [first, last] = [els[0], els[els.length - 1]];
      if (first && ((e.shiftKey && active === first) || (!e.shiftKey && active === last))) {
        e.preventDefault();
        (e.shiftKey ? last : first)!.focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
      prevActive?.focus?.();
    };
  }, [open, bridging, onOpenChange]);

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

  if (!open) return null;

  const t = auth.localization.signIn;
  const fallbackNode = loadingFallback ?? auth.loadingFallback;
  const br = branding.data?.branding;
  const msg = br?.loading?.message?.trim() || auth.localization.common.loading;
  const legalView = resolveLegalLinksView(br?.legalLinks);

  async function handleFormSuccess(payload: SignInSuccessPayload) {
    setBridgeError("");
    const bff = bffBasePath?.trim();
    if (!bff) { await onSuccess?.(payload); return; }
    setBridging(true);
    try {
      const bridgeResult = await completeSilentOidcBridge({ client: auth.client, bffBasePath: bff, returnTo });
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

  return (
    <div data-band-auth-modal="" className={cn("ba-modal-backdrop", resolveSlotClassName("root", undefined, auth.classNames, classNames))} onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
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
            <SignInForm {...formProps} hideLegalLinks onSuccess={handleFormSuccess} classNames={classNames} />
            {legalView && <LegalLinksNotice legalView={legalView} t={t} variant="modal" />}
          </>
        )}
      </div>
    </div>
  );
}

/** 公开内容站顶栏防 CLS 固定宽高微骨架占位槽 */
export const AuthHeaderSlot: (props: AuthHeaderSlotProps) => JSX.Element = UiAuthHeaderSlot;

/** 管理后台与 SaaS 工作台 1:1 同构骨架屏（内置 150ms/300ms/5000ms 护栏） */
export const AppShellSkeleton: (props: AppShellSkeletonProps) => JSX.Element = UiAppShellSkeleton;

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type JSX, type ReactNode } from "react";
import { resolveLocalizedError } from "../i18n.js";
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
import { sanitizeNavigationUrl, normalizeBffBasePath } from "../safe-url.js";
import { resolveThemeCssVariables } from "../styles.js";
import { resolveBaThemeAttribute, resolveEffectiveDarkTheme } from "../theme-mode.js";
import type { SessionUser } from "@band-auth/js";
import type {
  AppShellSkeletonProps,
  AuthHeaderSlotProps,
  AuthViewProps,
  AuthViewSuccessPayload,
  SignInSuccessPayload,
} from "../types.js";
import { completeSilentOidcBridge, type CompleteSilentOidcBridgeResult } from "./oidc-bridge.js";
import { AuthView } from "./auth-view.js";
import { acquireBackgroundIsolation } from "./background-isolation.js";
import {
  LegalLinksNotice,
  renderAuthLoadingPreset,
  resolveLegalLinksView,
  type LegalLinksView,
} from "./sign-in-form.js";
import {
  isNarrowModalViewport,
  resolveModalExitFallbackMs,
  useModalPresence,
  usePrefersReducedMotion,
  type SignInModalMotion,
} from "./use-modal-presence.js";
import { hostedLoginHref } from "@band-auth/js/auth";
import { usePolicyResourcesRetry } from "./use-policy-resources-retry.js";

export { resolveLegalLinksView, type LegalLinksView };
export type { SignInModalMotion };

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
  /** 重置密码回跳地址（不传时回退 SDK 配置；不再硬编码 /reset-password） */
  redirectTo?: string;
  /** 重置密码或邮箱验证回调 token（透传 AuthView） */
  token?: string;
  forgotPasswordUrl?: string;
  onForgotPasswordClick?: () => void;
  signUpUrl?: string;
  onSignUpClick?: () => void;
  loadingFallback?: ReactNode;
  banner?: ReactNode;
  portalContainer?: Element | DocumentFragment | null;
  closeOnSuccess?: boolean;
  closeOnBackdrop?: boolean;
  /** 弹窗进出场动效预设；默认 "fade-scale" */
  motion?: SignInModalMotion;
  /** 受控起始/当前认证视图（透传 AuthView） */
  view?: AuthViewProps["view"];
  onViewChange?: AuthViewProps["onViewChange"];
  onLifecycleLogin?: (event: AuthLifecycleEvent) => void | Promise<void>;
  onSuccess?: (payload: SignInModalSuccessPayload) => void | Promise<void>;
  /** 注册、找回密码、验证邮箱等非登录会话流程完成回调 */
  onFlowSuccess?: (payload: AuthViewSuccessPayload) => void | Promise<void>;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

const FOCUSABLE =
  'a[href],button:not(:disabled),input:not([type="hidden"]):not(:disabled),select:not(:disabled),textarea:not([type="hidden"]):not(:disabled),[tabindex]:not([tabindex="-1"]),[contenteditable]:not([contenteditable="false"])';
const PRIMARY_INPUT = 'input:not([type="hidden"]):enabled';

function getActiveElementInScope(scope: HTMLElement | null): Element | null {
  const root = scope?.getRootNode();
  return (root instanceof ShadowRoot ? root.activeElement : document.activeElement) ?? null;
}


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
  open, motion = "fade-scale", onOpenChange, bffBasePath = "/api/auth", oauthPopup, returnTo, loadingFallback, banner,
  portalContainer, closeOnSuccess = true, closeOnBackdrop = true,
  redirectTo, onLifecycleLogin, onSuccess, onFlowSuccess,
  className, classNames, ...formProps
}: SignInModalProps): JSX.Element | null {
  const auth = useBandAuth();
  const branding = useBranding();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const modalRootRef = useRef<HTMLDivElement | null>(null);
  const backdropPointerDownRef = useRef(false);
  const [bridgeError, setBridgeError] = useState("");
  const [bridging, setBridging] = useState(false);

  const reducedMotion = usePrefersReducedMotion();
  const exitFallbackMs = resolveModalExitFallbackMs(motion, isNarrowModalViewport());
  const { present, state, finishExit } = useModalPresence({
    open,
    reducedMotion,
    exitFallbackMs,
  });

  const trimmedBff = normalizeBffBasePath(bffBasePath);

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
  const onErrorRef = useRef(formProps.onError);
  onErrorRef.current = formProps.onError;
  const refreshSessionRef = useRef(auth.refreshSession);
  refreshSessionRef.current = auth.refreshSession;

  const policyFailed = auth.loginMethodsLoaded && !auth.loginMethods;
  const policyLoading = present && (!auth.loginMethodsLoaded || !auth.brandingLoaded);
  const { retrying, restartKey, retry: retryResources } = usePolicyResourcesRetry(auth);
  const loaderPhase = useProgressiveLoaderState({ loading: policyLoading, restartKey });
  const close = () => {
    if (bridgingRef.current || !openRef.current) return;
    onOpenChangeRef.current(false);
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
    if (!present || typeof document === "undefined") return;
    const root = modalRootRef.current;
    if (!root) return;
    return acquireBackgroundIsolation(root, root.ownerDocument ?? document);
  }, [present]);

  useEffect(() => {
    if (!present || typeof document === "undefined") return;
    let active = true;
    const releaseScrollLock = acquireBodyScrollLock();
    const box = dialogRef.current;
    const activeBefore = getActiveElementInScope(box);
    const prevActive = activeBefore instanceof HTMLElement ? activeBefore : null;
    queueMicrotask(() => {
      if (!active) return;
      (box?.querySelector<HTMLElement>(PRIMARY_INPUT) ?? box?.querySelector<HTMLElement>(FOCUSABLE) ?? box)?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        close();
        return;
      }
      if (e.key !== "Tab" || !box) return;
      const activeElement = getActiveElementInScope(box);
      const els = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === activeElement);
      if (els.length === 0) {
        e.preventDefault();
        box.focus();
        return;
      }
      const [first, last] = [els[0]!, els[els.length - 1]!];
      if (!activeElement || activeElement === box || !box.contains(activeElement)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
        return;
      }
      if ((e.shiftKey && activeElement === first) || (!e.shiftKey && activeElement === last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      active = false;
      window.removeEventListener("keydown", onKeyDown);
      releaseScrollLock();
      if (prevActive?.isConnected) prevActive.focus();
      else if (portalContainer instanceof HTMLElement) portalContainer.focus();
    };
  }, [present]);

  useEffect(() => {
    if (!present || policyLoading || typeof document === "undefined") return;
    const box = dialogRef.current;
    if (!box) return;
    const active = getActiveElementInScope(box);
    const shouldShiftToInput =
      !active ||
      active === document.body ||
      active === box ||
      (active instanceof HTMLElement && active.classList.contains("ba-modal-close"));
    if (shouldShiftToInput) box.querySelector<HTMLElement>(PRIMARY_INPUT)?.focus();
  }, [present, policyLoading]);

  const br = branding.data?.branding;
  const darkMode = br?.darkMode;
  const effectiveDarkMode =
    auth.themeModeOverride === "light" || auth.themeModeOverride === "dark" ? auth.themeModeOverride : darkMode;
  const baTheme = resolveBaThemeAttribute(effectiveDarkMode);
  const isTenantNeutral = auth.hidePlatformBrandOverride ?? Boolean(br?.hidePlatformBrand);
  const classTokens = useMemo(
    () => [auth.appearance?.className, auth.classNames?.root] as const,
    [auth.appearance?.className, auth.classNames?.root],
  );
  const isDarkTheme = auth.isDarkTheme ?? resolveEffectiveDarkTheme({ darkMode: effectiveDarkMode, classTokens });
  const cssVariables = useMemo(
    () => resolveThemeCssVariables(branding.data, auth.appearance, isDarkTheme),
    [branding.data, auth.appearance, isDarkTheme],
  );

  if (!present) return null;

  const t = auth.localization.signIn;
  const fallbackNode = loadingFallback ?? auth.loadingFallback;
  const msg = br?.loading?.message?.trim() || auth.localization.common.loading;
  const legalView = resolveLegalLinksView(br?.legalLinks);
  const effectiveOAuthPopup = oauthPopup ?? Boolean(trimmedBff);
  const hasCssVariables = Object.keys(cssVariables).length > 0;
  const safeUrlOptions = { allowedOrigins: [auth.client.baseUrl] };
  const safeRedirectTo = sanitizeNavigationUrl(redirectTo, safeUrlOptions) ?? undefined;
  const safeForgot = sanitizeNavigationUrl(formProps.forgotPasswordUrl, safeUrlOptions);
  const safeSignUp = sanitizeNavigationUrl(formProps.signUpUrl, safeUrlOptions);

  async function handleFormSuccess(payload: AuthViewSuccessPayload) {
    if (!("session" in payload)) {
      await onFlowSuccess?.(payload);
      return;
    }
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
      setBridgeError(resolveLocalizedError(err, auth.localization));
      formProps.onError?.(e);
    } finally {
      setBridging(false);
    }
  }

  const scopedModal = (
    <div
      ref={modalRootRef}
      data-band-auth-modal-portal=""
      data-band-auth-modal-state={state}
      data-band-auth-motion={motion}
      data-ba-theme={baTheme}
      data-tenant-neutral={isTenantNeutral ? "" : undefined}
      className={cn("band-auth", auth.appearance?.className, auth.classNames?.root)}
      style={hasCssVariables ? (cssVariables as CSSProperties) : undefined}
    >
      <div
        data-band-auth-modal=""
        data-band-auth-modal-backdrop=""
        className={cn("ba-modal-backdrop", classNames?.root)}
        onPointerDown={(e) => {
          backdropPointerDownRef.current = e.target === e.currentTarget;
        }}
        onClick={(e) => {
          const startedOnBackdrop = backdropPointerDownRef.current;
          backdropPointerDownRef.current = false;
          if (closeOnBackdrop && startedOnBackdrop && e.target === e.currentTarget) close();
        }}
      >
        <div
          ref={dialogRef}
          data-band-auth-modal-sheet=""
          data-state={state}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className={cn("ba-modal-sheet", className)}
          onAnimationEnd={(e) => {
            if (state !== "closed" || e.target !== e.currentTarget) return;
            if (e.animationName && !e.animationName.startsWith("ba-modal-")) return;
            finishExit();
          }}
        >
          <span id={titleId} className="ba-sr">{t.signInButton}</span>
          <button type="button" aria-label={auth.localization.common.close} disabled={bridging} onClick={close} className="ba-modal-close">
            <X aria-hidden="true" />
          </button>

          {banner && <div className="ba-modal-banner">{banner}</div>}

          {policyLoading || policyFailed ? (
            policyFailed || retrying || loaderPhase === "timeout" ? (
              <div className="ba-modal-pad">
                <AuthTimeoutRecoveryCard
                  message={policyFailed ? auth.localization.common.loginOptionsFailed : auth.localization.common.loadingOptionsTimeoutMessage}
                  retryLabel={retrying ? auth.localization.common.loadingRetrying : auth.localization.common.loadingRetry}
                  directLoginLabel={auth.localization.common.loadingDirectLogin}
                  retrying={retrying}
                  onRetry={retryResources}
                  directLoginHref={hostedLoginHref(auth.client.baseUrl, auth.clientId)}
                />
              </div>
            ) : loaderPhase === "hidden" ? (
              <div data-band-auth-loading-delay="" aria-busy="true" className="ba-modal-pad ba-modal-loading-pad" />
            ) : (
              <div className="ba-modal-pad">
                {fallbackNode ?? renderAuthLoadingPreset({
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
              <AuthView
                {...formProps}
                redirectTo={safeRedirectTo}
                oauthPopup={effectiveOAuthPopup}
                bffBasePath={trimmedBff}
                forgotPasswordUrl={safeForgot ?? undefined}
                signUpUrl={safeSignUp ?? undefined}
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

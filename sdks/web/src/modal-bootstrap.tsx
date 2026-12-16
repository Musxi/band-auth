import { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import baseStyles from "@band-auth/react/styles.css?inline";
import {
  BandAuthProvider,
  SessionExpiredModal,
  SignInModal,
  createBandAuthClient,
  useBandAuth,
  useBranding,
  type BandAuthProviderProps,
  type SignInModalProps,
  type SignInModalSuccessPayload,
} from "@band-auth/react";
import { createAuthSessionState } from "@band-auth/js/auth";
import { resolveThemeCssVariables } from "@band-auth/js/theme";
import {
  errorText,
  expandCopy,
  normalizeBffBasePath,
  normalizeErrorDetail,
  sanitizeReturnTo,
  sanitizeSessionPayload,
  mapCustomCssToShadow,
} from "./modal-utils.js";
import type {
  BandAuthModalBootstrapHandle,
  BandAuthModalBootstrapOptions,
  BandAuthModalOptions,
  BandAuthModalView,
} from "./types.js";

function useResolvedDark(options: BandAuthModalOptions, host: HTMLElement, brandingDarkMode?: string | null): boolean {
  const explicit = options.themeMode;
  if (explicit === "dark") return true;
  if (explicit === "light") return false;
  if (brandingDarkMode === "dark" || brandingDarkMode === "light") return brandingDarkMode === "dark";
  if (host.classList.contains("dark") || host.closest(".dark")) return true;
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  return false;
}

function ThemeSync(props: {
  host: HTMLElement;
  getOptions: () => BandAuthModalOptions;
  applyCustomCss: (css: string | null) => void;
}) {
  const auth = useBandAuth();
  const branding = useBranding();
  const appliedKeysRef = useRef<Set<string>>(new Set());
  const options = props.getOptions();
  const brandConfig = branding.data?.branding;
  const isDark = useResolvedDark(options, props.host, brandConfig?.darkMode);
  const cssVariables = resolveThemeCssVariables({
    branding: brandConfig as never,
    appearance: options.appearance as never,
    isDark,
  });

  const applyCssVariables = (nextVars: Record<string, string>, nextDark: boolean) => {
    const host = props.host;
    const nextKeys = new Set(Object.keys(nextVars));
    for (const key of appliedKeysRef.current) {
      if (!nextKeys.has(key)) host.style.removeProperty(key);
    }
    for (const [key, value] of Object.entries(nextVars)) {
      host.style.setProperty(key, value);
    }
    appliedKeysRef.current = nextKeys;
    host.setAttribute("data-ba-theme", nextDark ? "dark" : "light");
  };

  useEffect(() => {
    applyCssVariables(cssVariables, isDark);
    props.applyCustomCss(brandConfig?.customCss ?? null);
  }, [cssVariables, isDark, brandConfig?.customCss, props]);

  useEffect(() => {
    if (options.themeMode && options.themeMode !== "auto") return;
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      const currentOptions = props.getOptions();
      const next = useResolvedDark(currentOptions, props.host, brandConfig?.darkMode);
      const nextVars = resolveThemeCssVariables({
        branding: brandConfig as never,
        appearance: currentOptions.appearance as never,
        isDark: next,
      });
      applyCssVariables(nextVars, next);
    };
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [brandConfig, options.themeMode, props]);

  useEffect(() => {
    void auth;
  }, [auth]);

  return null;
}

interface ModalBridgeProps {
  host: HTMLElement;
  portalContainer: HTMLElement;
  getOptions: () => BandAuthModalOptions;
  applyCustomCss: (css: string | null) => void;
  onOpenChange: (open: boolean) => void;
  onSuccess: (detail: import("./types.js").BandAuthModalSuccessDetail) => void;
  onError: (detail: import("./types.js").BandAuthModalErrorDetail) => void;
  stateRef: { open: boolean; sessionExpired: boolean; tick: number };
  apiRef: { refreshSession?: () => Promise<unknown>; signOut?: () => Promise<void> };
  subscribe: (listener: () => void) => () => void;
}

function ModalContent(props: Omit<ModalBridgeProps, "subscribe">) {
  const [viewOverride, setViewOverride] = useState<BandAuthModalView | undefined>(undefined);
  const [errorDetail, setErrorDetail] = useState<import("./types.js").BandAuthModalErrorDetail | null>(null);
  const [busy, setBusy] = useState(false);
  const options = props.getOptions();
  const auth = useBandAuth();

  useEffect(() => {
    props.apiRef.refreshSession = () => auth.refreshSession();
    props.apiRef.signOut = async () => {
      await auth.signOut();
    };
    return () => {
      props.apiRef.refreshSession = undefined;
      props.apiRef.signOut = undefined;
    };
  }, [auth, props.apiRef]);

  useEffect(() => {
    if (!props.stateRef.open) setErrorDetail(null);
  }, [props.stateRef.open]);

  const fallbackContext = () => ({
    bffBasePath: normalizeBffBasePath(options.bffBasePath) || "/api/auth",
    baseUrl: options.baseUrl,
    clientId: options.clientId,
    returnTo: sanitizeReturnTo(options.returnTo, "/"),
  });

  const handleError = (error: unknown) => {
    const detail = normalizeErrorDetail(error, fallbackContext());
    setErrorDetail(detail);
    props.onError(detail);
  };

  const handleSuccess = async (payload: SignInModalSuccessPayload) => {
    const bridged = payload.bridgeResult;
    const sessionSource =
      payload.result ??
      (bridged && typeof bridged === "object"
        ? { user: (bridged as { user?: unknown }).user, session: (bridged as { session?: unknown }).session }
        : null);
    const sanitized = sanitizeSessionPayload(sessionSource);
    const bridgedReturnTo =
      bridged && typeof bridged === "object" && typeof (bridged as { returnTo?: unknown }).returnTo === "string"
        ? (bridged as { returnTo: string }).returnTo
        : undefined;
    props.onSuccess({
      user: sanitized.user,
      session: sanitized.session,
      returnTo: sanitizeReturnTo(options.returnTo ?? bridgedReturnTo, "/"),
      bridgeResult: bridged && typeof bridged === "object" ? (bridged as unknown as Record<string, unknown>) : null,
    });
  };

  const bffBasePath = normalizeBffBasePath(options.bffBasePath) || "/api/auth";
  const effectiveView = viewOverride ?? options.view;
  const hasUser = Boolean(auth.user);
  const locale = options.locale === "en-US" ? "en-US" : "zh-CN";

  const banner =
    hasUser || errorDetail ? (
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        {hasUser && (
          <div
            data-band-account-bar=""
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              padding: "8px 10px",
              borderRadius: "var(--radius-md, 6px)",
              border: "1px solid var(--border, #E2E7F0)",
              fontSize: "0.75rem",
            }}
          >
            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {auth.user?.email || auth.user?.name || auth.user?.id}
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                setErrorDetail(null);
                void auth
                  .signOut()
                  .then(() => setViewOverride("sign-in"))
                  .catch((err) => handleError(err))
                  .finally(() => setBusy(false));
              }}
              style={{
                border: "1px solid var(--border, #E2E7F0)",
                background: "transparent",
                color: "inherit",
                borderRadius: "var(--radius-md, 6px)",
                padding: "4px 8px",
                fontSize: "0.75rem",
                cursor: "pointer",
              }}
            >
              {locale === "en-US" ? "Switch account" : "切换账号"}
            </button>
          </div>
        )}
        {errorDetail && (
          <div
            role="alert"
            data-band-error-banner=""
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 8,
              padding: "8px 10px",
              borderRadius: "var(--radius-md, 6px)",
              border: "1px solid color-mix(in srgb, var(--status-danger, #BE123C) 30%, transparent)",
              background: "var(--status-danger-soft, rgba(190, 18, 60, 0.10))",
              color: "var(--status-danger, #BE123C)",
              fontSize: "0.75rem",
            }}
          >
            <span>{errorDetail.message || errorText(errorDetail.category, locale)}</span>
            <span style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {errorDetail.retryable && (
                <button
                  type="button"
                  onClick={() => {
                    setErrorDetail(null);
                    void auth.refreshBranding();
                    void auth.refreshLoginMethods();
                    void auth.refreshSession();
                  }}
                  style={{
                    border: "1px solid currentColor",
                    background: "transparent",
                    color: "inherit",
                    borderRadius: 6,
                    padding: "4px 10px",
                    fontSize: "0.75rem",
                    cursor: "pointer",
                  }}
                >
                  {locale === "en-US" ? "Retry" : "重试"}
                </button>
              )}
              {errorDetail.hostedFallbackUrl && (
                <a
                  href={errorDetail.hostedFallbackUrl}
                  style={{ color: "inherit", fontSize: "0.75rem", textDecoration: "underline", alignSelf: "center" }}
                >
                  {locale === "en-US" ? "Hosted login" : "前往托管登录页"}
                </a>
              )}
            </span>
          </div>
        )}
      </div>
    ) : undefined;

  const backdropClosable = options.closeOnBackdrop !== false;
  const modalProps = {
    open: props.stateRef.open && !props.stateRef.sessionExpired,
    onOpenChange: (next: boolean) => props.onOpenChange(next),
    view: effectiveView,
    onViewChange: (next: BandAuthModalView) => setViewOverride(next),
    bffBasePath,
    returnTo: options.returnTo,
    redirectTo: options.redirectTo,
    token: options.token,
    callbackURL: options.callbackURL,
    portalContainer: props.portalContainer,
    closeOnSuccess: false,
    closeOnBackdrop: backdropClosable,
    banner,
    onSuccess: handleSuccess,
    onError: handleError,
  } as unknown as SignInModalProps;

  return (
    <>
      <ThemeSync host={props.host} getOptions={props.getOptions} applyCustomCss={props.applyCustomCss} />
      <div data-band-web-modal-scope="">
        <SessionExpiredModal
          open={props.stateRef.sessionExpired}
          onOpenChange={(next: boolean) => {
            if (!next) props.onOpenChange(false);
          }}
          bffBasePath={bffBasePath}
          returnTo={options.returnTo}
          portalContainer={props.portalContainer}
          closeOnBackdrop={backdropClosable}
          showRecoveryNotice={false}
          onRecovered={() => options.onSessionRecovered?.()}
          onError={(err: Error) => props.onError(normalizeErrorDetail(err, fallbackContext()))}
        />
        {!props.stateRef.sessionExpired && <SignInModal {...modalProps} />}
      </div>
    </>
  );
}

function createModalClient(baseUrl: string, clientId: string | undefined, bffBasePath: string) {
  const base = createBandAuthClient({ baseUrl, ...(clientId ? { clientId } : {}) });
  const bff = normalizeBffBasePath(bffBasePath);
  if (!bff) return base;
  const sessionState = createAuthSessionState({
    client: { getSession: () => base.getSession(), signOut: () => base.signOut() },
    bffBasePath: bff,
    subscribeLifecycle: false,
  });
  return {
    ...base,
    async getSession() {
      const snapshot = await sessionState.refresh();
      if (snapshot.status === "error" && snapshot.error) {
        const error = Object.assign(new Error(snapshot.error.message), snapshot.error);
        throw error;
      }
      if (!snapshot.user || !snapshot.session) return null;
      return { user: snapshot.user, session: snapshot.session };
    },
    async signOut() {
      await sessionState.signOut();
      return { success: true };
    },
  };
}

function ModalBridge(props: ModalBridgeProps) {
  const [, setTick] = useState(0);
  const options = props.getOptions();

  useEffect(() => props.subscribe(() => setTick((v) => v + 1)), [props]);

  const bffBasePath = normalizeBffBasePath(options.bffBasePath) || "/api/auth";
  const baseUrl = options.baseUrl?.trim() || `${bffBasePath}/band`;
  const client = useMemo(
    () => createModalClient(baseUrl, options.clientId, bffBasePath),
    [baseUrl, options.clientId, bffBasePath],
  );
  const initialBranding = options.initialBranding as unknown as BandAuthProviderProps["initialBranding"];
  const initialSession = options.initialSession as unknown as BandAuthProviderProps["initialSession"];

  return (
    <BandAuthProvider
      client={client}
      clientId={options.clientId}
      locale={options.locale ?? "zh-CN"}
      appearance={options.appearance}
      localization={expandCopy(options.copy)}
      initialBranding={initialBranding}
      initialSession={initialSession}
      autoLoad={true}
      hidePlatformBrand={options.hidePlatformBrand ?? true}
      themeMode={options.themeMode === "light" || options.themeMode === "dark" ? options.themeMode : undefined}
    >
      <ModalContent
        host={props.host}
        portalContainer={props.portalContainer}
        getOptions={props.getOptions}
        applyCustomCss={props.applyCustomCss}
        onOpenChange={props.onOpenChange}
        onSuccess={props.onSuccess}
        onError={props.onError}
        stateRef={props.stateRef}
        apiRef={props.apiRef}
      />
    </BandAuthProvider>
  );
}

export function mountBandAuthModalRuntime(options: BandAuthModalBootstrapOptions): BandAuthModalBootstrapHandle {
  const stateRef = { open: false, sessionExpired: false, tick: 0 };
  const apiRef: { refreshSession?: () => Promise<unknown>; signOut?: () => Promise<void> } = {};
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const notify = () => {
    for (const listener of listeners) listener();
  };

  const shadow =
    options.host.shadowRoot instanceof ShadowRoot
      ? options.host.shadowRoot
      : options.host.getRootNode() instanceof ShadowRoot
        ? (options.host.getRootNode() as ShadowRoot)
        : null;
  const baseStyle = document.createElement("style");
  baseStyle.setAttribute("data-band-base-css", "");
  baseStyle.textContent = baseStyles;
  const nonce = options.getOptions().cspNonce;
  if (nonce) baseStyle.nonce = nonce;
  (shadow ?? options.host).appendChild(baseStyle);

  const customStyle = document.createElement("style");
  customStyle.setAttribute("data-band-custom-css", "");
  const applyCustomCss = (css: string | null) => {
    const nonceValue = options.getOptions().cspNonce;
    if (nonceValue) customStyle.nonce = nonceValue;
    else customStyle.removeAttribute("nonce");
    if (!css || !css.trim()) {
      customStyle.remove();
      customStyle.textContent = "";
      return;
    }
    if (!customStyle.isConnected) (shadow ?? options.host).appendChild(customStyle);
    customStyle.textContent = mapCustomCssToShadow(css);
  };

  const portalHost = shadow ?? options.host;
  const portalContainer = document.createElement("div");
  portalContainer.setAttribute("data-band-modal-portal", "");
  portalHost.appendChild(portalContainer);

  const root = createRoot(options.container);
  root.render(
    <ModalBridge
      host={options.host}
      portalContainer={portalContainer}
      getOptions={options.getOptions}
      applyCustomCss={applyCustomCss}
      onOpenChange={options.onOpenChange}
      onSuccess={options.onSuccess}
      onError={options.onError}
      stateRef={stateRef}
      apiRef={apiRef}
      subscribe={subscribe}
    />,
  );

  let destroyed = false;
  return {
    setOpen(open: boolean) {
      if (destroyed) return;
      const nextExpired = open ? stateRef.sessionExpired : false;
      if (stateRef.open === open && stateRef.sessionExpired === nextExpired) return;
      stateRef.open = open;
      stateRef.sessionExpired = nextExpired;
      notify();
    },
    updateOptions() {
      if (destroyed) return;
      const nextNonce = options.getOptions().cspNonce;
      if (nextNonce) baseStyle.nonce = nextNonce;
      else baseStyle.removeAttribute("nonce");
      notify();
    },
    async refreshSession() {
      if (destroyed) return;
      await apiRef.refreshSession?.();
    },
    async signOut() {
      if (destroyed) return;
      await apiRef.signOut?.();
    },
    openSessionExpired() {
      if (destroyed) return;
      if (stateRef.open && stateRef.sessionExpired) return;
      stateRef.open = true;
      stateRef.sessionExpired = true;
      notify();
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      try {
        root.unmount();
      } finally {
        baseStyle.remove();
        customStyle.remove();
        portalContainer.remove();
        stateRef.open = false;
        stateRef.sessionExpired = false;
        apiRef.refreshSession = undefined;
        apiRef.signOut = undefined;
        listeners.clear();
        options.container.textContent = "";
      }
    },
  };
}

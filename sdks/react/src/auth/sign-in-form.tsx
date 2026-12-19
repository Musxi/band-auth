/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type JSX } from "react";
import { abortPendingPasskeyRequest, type AuthSessionResult } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardFooter, Input, Label } from "@idp/ui/atoms";
import {
  AuthLoadingBarPreset,
  AuthLoadingRingPreset,
  AuthLoadingSkeletonPreset,
  AuthTimeoutRecoveryCard,
  useProgressiveLoaderState,
} from "@idp/ui/auth-loading-presets";
import { AlertCircle, Eye, EyeOff, Info } from "lucide-react";
import { useBandAuth, useBranding, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName } from "../class-names.js";
import { formatMessage, resolveLocalizedError, type BandAuthLocalization } from "../i18n.js";
import { navigateSafely, sanitizeNavigationUrl } from "../safe-url.js";
import { alertErrorStyle, alertInfoStyle, cardStyle, inputStyle, outlineButtonStyle, primaryButtonStyle } from "../styles.js";
import type { SignInProps } from "../types.js";
import { AnonymousSignInButton } from "./anonymous-upgrade.js";
import { AuthCardHeader } from "./auth-card-brand.js";
import { isTabLastUsed, type SignInTab } from "./identifier-detector.js";
import { OneTap } from "./one-tap.js";
import { PasskeyButton } from "./passkey-button.js";
import { ProviderButtons } from "./provider-buttons.js";
import {
  dispatchChallengeRequest,
  evaluateIdentifierAction,
  executePrimarySignInRequest,
  mapInitialTabToMode,
  resolveIdentifierFieldDescriptor,
  resolveOtpSubmitAction,
  resolveOtpTimingPolicy,
  summarizeSignInCapabilities,
  type PrimarySignInMode,
  type ResolvedFormMode,
} from "./sign-in-mode-policy.js";
import { SignInOtpSection } from "./sign-in-otp-section.js";
import { SignInTwoFactorStep } from "./sign-in-two-factor-step.js";
import { SsoDiscovery } from "./sso-discovery.js";
import { TurnstileSlot } from "./turnstile-slot.js";
import { focusTurnstileRegion, isTurnstileRequired } from "./turnstile-guard.js";
import { hostedLoginHref } from "@band-auth/js/auth";
import { broadcastAuthLifecycleEvent } from "../lifecycle-channel.js";
import { usePolicyResourcesRetry } from "./use-policy-resources-retry.js";
import { usePasskeyAutofill } from "./use-passkey-autofill.js";

export type { SignInTab };

export interface LegalLinksView {
  termsHref: string | null;
  privacyHref: string | null;
}

/** Clerk 式协议栏视图解析：双配显两项、单配显一项、双未配返回 null 自动隐藏 */
export function resolveLegalLinksView(
  legalLinks?: { termsUrl?: string | null; privacyUrl?: string | null } | null,
): LegalLinksView | null {
  const termsHref = sanitizeNavigationUrl(legalLinks?.termsUrl, { allowExternalHttp: true }) ?? null;
  const privacyHref = sanitizeNavigationUrl(legalLinks?.privacyUrl, { allowExternalHttp: true }) ?? null;
  if (!termsHref && !privacyHref) return null;
  return { termsHref, privacyHref };
}

/** 通用按需法律协议栏（独立卡片与弹窗共用） */
export function LegalLinksNotice({
  legalView,
  t,
  variant = "card",
}: {
  legalView: LegalLinksView;
  t: Pick<BandAuthLocalization["signIn"], "termsConsentPrefix" | "termsOfService" | "termsConsentAnd" | "privacyPolicy">;
  variant?: "card" | "modal";
}): JSX.Element {
  const marker = variant === "modal"
    ? { "data-band-auth-modal-legal": "", className: "ba-modal-legal" }
    : { "data-band-auth-legal": "", className: "ba-card-legal" };
  return (
    <div {...marker}>
      {t.termsConsentPrefix}
      {legalView.termsHref && (
        <a href={legalView.termsHref} target="_blank" rel="noopener noreferrer" className="ba-legal-link">
          {t.termsOfService}
        </a>
      )}
      {legalView.termsHref && legalView.privacyHref && t.termsConsentAnd}
      {legalView.privacyHref && (
        <a href={legalView.privacyHref} target="_blank" rel="noopener noreferrer" className="ba-legal-link">
          {t.privacyPolicy}
        </a>
      )}
    </div>
  );
}

export interface SignInFormProps extends SignInProps {
  /** 指定初始登录倾向（密码 / 验证码 / 免密） */
  initialTab?: SignInTab;
  /** 直接进入 2FA 步骤（支持 totp 或 backup） */
  initialTwoFactorMode?: "totp" | "backup" | null;
}

/** 按租户 branding.loading.preset 渲染统一渐进加载预设 */
export function renderAuthLoadingPreset({
  preset, logoUrl, brandName, hidePlatformBrand, primaryColor, message, showTopProgress, className,
}: {
  preset?: "bar" | "skeleton" | "ring" | null;
  logoUrl?: string | null;
  brandName?: string | null;
  hidePlatformBrand?: boolean;
  primaryColor?: string | null;
  message?: string | null;
  showTopProgress?: boolean;
  className?: string;
}): JSX.Element {
  const props = { logoUrl, brandName, hidePlatformBrand, primaryColor, message, showTopProgress, className };
  if (preset === "bar") return <AuthLoadingBarPreset {...props} />;
  if (preset === "ring") return <AuthLoadingRingPreset {...props} />;
  return <AuthLoadingSkeletonPreset {...props} />;
}

/** 标准单账号框一屏直达登录表单：仅展示「密码登录 | 验证码登录」两项切换，共享唯一账号状态与跨 Tab 纠偏引导。 */
export function SignInForm({
  onSuccess, onError, oauthQuery, callbackURL, oauthPopup = false, bffBasePath, forgotPasswordUrl, onForgotPasswordClick,
  signUpUrl, onSignUpClick, initialTab, initialTwoFactorMode = null, hideHeader = false, hideLegalLinks = false, className, classNames,
}: SignInFormProps): JSX.Element {
  const auth = useBandAuth();
  const { client, loginMethods, lastLoginMethod, refreshSession, localization, classNames: providerClassNames } = auth;
  const branding = useBranding();
  const capabilities = useCapabilities();
  const t = localization.signIn;
  const baseId = useId();
  const otpInputRef = useRef<HTMLInputElement | null>(null);
  const policyFailed = auth.loginMethodsLoaded && !auth.loginMethods;
  const policyLoading = !auth.brandingLoaded || !auth.loginMethodsLoaded;
  const { retrying, restartKey, retry: retryResources } = usePolicyResourcesRetry(auth);
  const loaderPhase = useProgressiveLoaderState({ loading: policyLoading, restartKey });
  const captchaRequired = isTurnstileRequired(capabilities);

  const summary = useMemo(() => summarizeSignInCapabilities(loginMethods?.effectiveMethods ?? []), [loginMethods]);
  const otpTiming = resolveOtpTimingPolicy(loginMethods);

  const [activeMode, setActiveMode] = useState<ResolvedFormMode>(() => mapInitialTabToMode(initialTab, summary));
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [cooldownRemaining, setCooldownRemaining] = useState(0);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetSignal, setResetSignal] = useState(0);
  const [twoFactorStep, setTwoFactorStep] = useState(Boolean(initialTwoFactorMode));
  const [twoFactorMode, setTwoFactorMode] = useState<"totp" | "backup">(initialTwoFactorMode ?? "totp");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setActiveMode((prev) =>
      initialTab ? mapInitialTabToMode(initialTab, summary)
        : (prev === "password" && summary.hasPasswordMode) || (prev === "otp" && summary.hasOtpMode) ? prev : summary.defaultMode,
    );
  }, [initialTab, summary]);

  useEffect(() => {
    if (cooldownRemaining <= 0) return;
    const timer = window.setTimeout(() => setCooldownRemaining((prev) => (prev > 1 ? prev - 1 : 0)), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownRemaining]);

  const slot = (name: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(name, base, providerClassNames, classNames);
  const fieldDesc = resolveIdentifierFieldDescriptor({ mode: activeMode, summary, t });
  const identifierDecision = evaluateIdentifierAction({ rawIdentifier: identifier, mode: activeMode, summary, t });

  const resetChallenge = () => { setResetSignal((n) => n + 1); setCaptchaToken(""); };
  const ensureCaptchaToken = () => {
    if (!captchaRequired || captchaToken) return true;
    setError(localization.auth.turnstileRequired);
    focusTurnstileRegion();
    return false;
  };
  const focusOtpInput = () => { setTimeout(() => otpInputRef.current?.focus(), 0); };
  const switchMode = (nextMode: PrimarySignInMode) => {
    abortPendingPasskeyRequest();
    setActiveMode(nextMode);
    setOtpCode("");
    setOtpSent(false);
    setError("");
    setNotice("");
  };

  async function finalizeLogin(result: AuthSessionResult) {
    if (result.twoFactorRedirect) {
      setTwoFactorStep(true);
      setTwoFactorMode("totp");
      setTwoFactorCode("");
      return;
    }
    let redirectUrl: string | undefined;
    if (oauthQuery) {
      const continued = await client.continueOAuthAuthorization(oauthQuery);
      redirectUrl = continued.url ?? continued.uri;
    }
    const session = await refreshSession();
    broadcastAuthLifecycleEvent({ type: "AUTH_LOGIN", reason: "session_refreshed" });
    if (onSuccess) await onSuccess({ result, session, redirectUrl });
    else if (redirectUrl && typeof location !== "undefined") navigateSafely(redirectUrl, undefined, { allowExternalHttp: true });
  }

  function handleFailure(err: unknown) {
    const code = (err as { code?: string } | null)?.code;
    if (code === "LOGIN_METHOD_DISABLED" || code === "CLIENT_UNAVAILABLE") void auth.refreshLoginMethods();
    const errorObj = err instanceof Error ? err : new Error(String(err));
    setError(resolveLocalizedError(err, auth.localization, t.defaultError));
    resetChallenge();
    onError?.(errorObj);
  }

  async function sendOtpAndStartCooldown(method: "email_otp" | "phone_otp", target: string) {
    await dispatchChallengeRequest(client, method, target, captchaToken);
    setOtpSent(true);
    setCooldownRemaining(otpTiming.resendCooldownSec);
    setNotice(formatMessage(t.otpSentWithExpiry, { target, minutes: otpTiming.expiresMinutes }));
    resetChallenge();
  }

  async function runAction(fn: () => Promise<void>, otpSend = false) {
    abortPendingPasskeyRequest();
    setError("");
    setNotice("");
    if (otpSend) setSendingOtp(true); else setBusy(true);
    try { await fn(); } catch (err) { handleFailure(err); } finally { setBusy(false); setSendingOtp(false); }
  }

  async function handleSendOtpClick() {
    if (busy || sendingOtp || cooldownRemaining > 0) return;
    if (identifierDecision.kind !== "ready" || (identifierDecision.method !== "email_otp" && identifierDecision.method !== "phone_otp")) {
      setError(identifierDecision.kind === "empty" ? (fieldDesc.supportsPhone ? t.invalidPhoneError : t.invalidEmailError) : "message" in identifierDecision ? identifierDecision.message : t.defaultError);
      return;
    }
    const { method, target } = identifierDecision;
    if (!ensureCaptchaToken()) return;
    await runAction(async () => {
      await sendOtpAndStartCooldown(method, target);
      focusOtpInput();
    }, true);
  }

  async function handleSendMagicLink() {
    if (busy) return;
    const raw = identifier.trim();
    if (!raw.includes("@")) { setError(t.invalidEmailError); return; }
    if (!ensureCaptchaToken()) return;
    await runAction(async () => {
      await dispatchChallengeRequest(client, "magic_link", raw, captchaToken, callbackURL || (typeof location !== "undefined" ? location.href : "/"));
      setNotice(t.magicLinkSent);
      resetChallenge();
    });
  }

  async function handlePrimarySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    abortPendingPasskeyRequest();
    if (identifierDecision.kind !== "ready") {
      setError(identifierDecision.kind === "empty" ? t.defaultError : identifierDecision.message);
      return;
    }
    const m = identifierDecision.method;
    if (m === "magic_link") { await handleSendMagicLink(); return; }
    if (m === "email_otp" || m === "phone_otp") {
      const otpAction = resolveOtpSubmitAction({ otpSent, otpCode, t });
      if (otpAction.kind === "incomplete_error") {
        setError(otpAction.message);
        focusOtpInput();
        return;
      }
      if (otpAction.kind === "send_code") {
        if (!ensureCaptchaToken()) return;
        await runAction(async () => {
          await sendOtpAndStartCooldown(m, identifierDecision.target);
          focusOtpInput();
        });
        return;
      }
    }
    if (!ensureCaptchaToken()) return;
    await runAction(async () => {
      await finalizeLogin(await executePrimarySignInRequest({ client, method: m, target: identifierDecision.target, password, otpCode, captchaToken }));
    });
  }

  const passkeyAutofillActive = usePasskeyAutofill({
    client,
    capabilityPasskey: capabilities.passkey,
    policyLoading,
    canPasskey: Boolean(loginMethods?.effectiveMethods?.includes("passkey")),
    twoFactorStep,
    activeMode,
    onSuccess: finalizeLogin,
    onError: handleFailure,
  });

  if (policyLoading || policyFailed) {
    if (policyFailed || retrying || loaderPhase === "timeout") {
      return (
        <AuthTimeoutRecoveryCard
          message={policyFailed ? localization.common.loginOptionsFailed : localization.common.loadingOptionsTimeoutMessage}
          retryLabel={retrying ? localization.common.loadingRetrying : localization.common.loadingRetry}
          directLoginLabel={localization.common.loadingDirectLogin}
          retrying={retrying}
          onRetry={retryResources}
          directLoginHref={hostedLoginHref(auth.client.baseUrl, auth.clientId)}
          className={slot("card", className)}
        />
      );
    }
    if (loaderPhase === "hidden") {
      return (
        <div
          data-idp-signin=""
          data-loading-phase="hidden"
          aria-busy="true"
          className={slot("card", className)}
          style={{ ...cardStyle, minHeight: "22rem", visibility: "hidden" }}
        />
      );
    }
    const brLoading = branding.data?.branding?.loading;
    const loadingMsg = brLoading?.message?.trim() || (auth.locale === "en-US" ? localization.common.loading : undefined);
    return (
      <div data-idp-signin="" data-loading-phase="active">
        {auth.loadingFallback ?? renderAuthLoadingPreset({
          preset: brLoading?.preset ?? "skeleton",
          logoUrl: branding.logoUrl,
          brandName: branding.brandName,
          hidePlatformBrand: branding.hidePlatformBrand,
          primaryColor: branding.primaryColor,
          message: loadingMsg,
          showTopProgress: brLoading?.showTopProgress,
          className: slot("card", className),
        })}
      </div>
    );
  }

  if (twoFactorStep) {
    return (
      <SignInTwoFactorStep
        t={t} twoFactorMode={twoFactorMode} twoFactorCode={twoFactorCode}
        busy={busy} error={error} className={className} slot={slot} showBrand={!hideHeader}
        onCodeChange={setTwoFactorCode}
        onToggleMode={() => { setTwoFactorMode(twoFactorMode === "totp" ? "backup" : "totp"); setTwoFactorCode(""); setError(""); }}
        onBack={() => { setTwoFactorStep(false); setError(""); }}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) runAction(async () => finalizeLogin(twoFactorMode === "totp" ? await client.verifyTotp({ code: twoFactorCode }) : await client.verifyBackupCode({ code: twoFactorCode })));
        }}
      />
    );
  }

  const copy = branding.copy;
  const legalView = !hideLegalLinks
    ? resolveLegalLinksView(branding.data?.branding?.legalLinks)
    : null;
  const title = copy.loginTitle?.trim() || formatMessage(t.title, { brandName: branding.brandName });
  const subtitle = copy.loginSubtitle?.trim() || t.subtitle;
  const hasSecondaryMethods =
    capabilities.passkey || capabilities.socialProviders || capabilities.wechatQr || capabilities.anonymous || capabilities.sso || (summary.hasMagicLink && activeMode !== "magic_link");
  const navHref = (u: string | undefined, cb: (() => void) | undefined) =>
    sanitizeNavigationUrl(u, { allowedOrigins: [client.baseUrl] }) ?? (cb ? "#" : undefined);
  const safeForgotPasswordHref = navHref(forgotPasswordUrl, onForgotPasswordClick);
  const safeSignUpHref = navHref(signUpUrl, onSignUpClick);
  const navLink = (href: string | undefined, label: string, cb: (() => void) | undefined, cls: string) =>
    href ? <a href={href} onClick={cb ? (e) => { e.preventDefault(); cb(); } : undefined} className={cls}>{label}</a> : null;
  const lbl = (id: string, text: string) => <Label htmlFor={id} className={cn("ba-field-label", slot("label"))}>{text}</Label>;
  const isModeLastUsed = (mode: PrimarySignInMode): boolean =>
    Boolean(capabilities.lastLoginMethod && lastLoginMethod) &&
    (mode === "password" ? ["email_password", "username_password"] : ["email_otp", "phone_otp"]).some((x) => isTabLastUsed(x as SignInTab, lastLoginMethod));
  const lastBadge = <Badge variant="secondary" className={slot("badge", "ba:text-[10px]")}>{t.lastUsedBadge}</Badge>;
  const canSendOtp = identifierDecision.kind === "ready" && (identifierDecision.method === "email_otp" || identifierDecision.method === "phone_otp");

  return (
    <Card data-idp-signin="" className={slot("card", className)} style={cardStyle}>
      <OneTap callbackURL={callbackURL} onSuccess={finalizeLogin} onError={handleFailure} />
      {!hideHeader && <AuthCardHeader title={title} description={subtitle} slot={slot} />}

      <CardContent className={cn(hideHeader && "ba-no-head", slot("content"))}>
        <div data-signin-step="single" className="ba-form-grid">
          {summary.showModeTabs && (
            <div role="tablist" aria-label={t.tabsLabel} className={cn("ba-tabs-list", slot("tabs"))}>
              {summary.primaryModes.map((mode) => (
                <button key={mode} type="button" role="tab" aria-selected={mode === activeMode} className={cn("ba-tab-btn", slot("tab"))} onClick={() => switchMode(mode)}>
                  {mode === "password" ? t.passwordTab : t.otpTab}
                  {isModeLastUsed(mode) && lastBadge}
                </button>
              ))}
            </div>
          )}

          {(summary.primaryModes.length > 0 || summary.hasMagicLink) && <form onSubmit={handlePrimarySubmit} className="ba-form-grid">
            <div className="ba-field-group">
              <div className="ba-field-head">
                {lbl(`${baseId}-account`, fieldDesc.label)}
                {!summary.showModeTabs && activeMode !== "magic_link" && isModeLastUsed(activeMode) && lastBadge}
              </div>
              <Input
                id={`${baseId}-account`}
                type={fieldDesc.inputType}
                inputMode={fieldDesc.inputMode}
                required
                autoComplete={passkeyAutofillActive ? `${fieldDesc.autoComplete} webauthn` : fieldDesc.autoComplete}
                placeholder={fieldDesc.placeholder}
                value={identifier}
                disabled={busy}
                onChange={(e) => {
                  setIdentifier(e.target.value);
                  if (otpSent) { setOtpSent(false); setNotice(""); }
                  if (error) setError("");
                }}
                className={slot("input")}
                style={inputStyle}
              />
              {identifierDecision.kind === "cross_tab_hint" && (
                <button type="button" data-cross-tab-hint={identifierDecision.targetMode} onClick={() => switchMode(identifierDecision.targetMode)} className="ba-cross-hint">
                  {identifierDecision.message}
                </button>
              )}
            </div>

            {activeMode === "password" && (
              <div className="ba-field-group">
                <div className="ba-field-head">
                  {lbl(`${baseId}-pw`, t.passwordLabel)}
                  {summary.hasEmailPassword && navLink(safeForgotPasswordHref, t.forgotPassword, onForgotPasswordClick, "ba-muted-link")}
                </div>
                <div className="ba-rel">
                  <Input id={`${baseId}-pw`} type={showPassword ? "text" : "password"} required autoComplete="current-password" placeholder={t.passwordPlaceholder} value={password} disabled={busy} onChange={(e) => setPassword(e.target.value)} className={cn("ba-pw-input", slot("input"))} style={inputStyle} />
                  <button type="button" aria-label={showPassword ? t.hidePassword : t.showPassword} onClick={() => setShowPassword((prev) => !prev)} className="ba-pw-toggle">
                    {showPassword ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
                  </button>
                </div>
              </div>
            )}

            {activeMode === "otp" && (
              <SignInOtpSection inputId={`${baseId}-otp`} otpInputRef={otpInputRef} otpLabel={fieldDesc.otpLabel} otpCode={otpCode} onOtpCodeChange={setOtpCode} cooldownRemaining={cooldownRemaining} sendingCode={sendingOtp} busy={busy} canSend={canSendOtp} otpSent={otpSent} invalid={Boolean(error)} onSendCode={() => handleSendOtpClick()} t={t} slot={slot} />
            )}

            <TurnstileSlot
              action="sign_in"
              onToken={(token) => {
                setCaptchaToken(token);
                setError((prev) => (prev === localization.auth.turnstileRequired ? "" : prev));
              }}
              onExpire={() => setCaptchaToken("")}
              resetSignal={resetSignal}
            />
            {error && (
              <div role="alert" className={cn("ba-alert-row", slot("error"))} style={alertErrorStyle}>
                <AlertCircle aria-hidden="true" className="ba-alert-icon" />
                <span>{error}</span>
              </div>
            )}
            {notice && (
              <div role="status" className={cn("ba-alert-row", slot("notice"))} style={alertInfoStyle}>
                <Info aria-hidden="true" className="ba-alert-icon" />
                <span>{notice}</span>
              </div>
            )}

            <Button type="submit" disabled={busy} className={cn(slot("primaryButton"), slot("button"))} style={primaryButtonStyle}>
              {busy
                ? (activeMode === "otp" ? t.verifying : activeMode === "password" ? t.signingIn : t.sending)
                : (activeMode === "otp" ? t.verifyAndSignInButton : activeMode === "magic_link" ? t.magicLinkButton : t.signInButton)}
            </Button>
          </form>}
        </div>

        {hasSecondaryMethods && (
          <div className="ba-secondary-wrap">
            <div className="ba-secondary-divider" role="separator" data-band-auth-divider="">
              {localization.common.or?.trim() ? <span>{localization.common.or.trim()}</span> : null}
            </div>
            <PasskeyButton disabled={busy} onSuccess={finalizeLogin} onError={handleFailure} classNames={classNames} />
            <ProviderButtons callbackURL={callbackURL} oauthPopup={oauthPopup} bffBasePath={bffBasePath} disabled={busy} onError={handleFailure} classNames={classNames} />
            <AnonymousSignInButton disabled={busy} onSuccess={finalizeLogin} onError={handleFailure} classNames={classNames} />
            <SsoDiscovery defaultEmail={identifier.includes("@") ? identifier.trim() : ""} callbackURL={callbackURL} oauthPopup={oauthPopup} bffBasePath={bffBasePath} onError={handleFailure} classNames={classNames} />
            {summary.hasMagicLink && activeMode !== "magic_link" && (
              <button type="button" data-magic-link-secondary="" disabled={busy} onClick={() => handleSendMagicLink()} className={cn("ba-magic-btn", slot("button"))} style={outlineButtonStyle}>
                {t.magicLinkSecondaryAction}
              </button>
            )}
          </div>
        )}
      </CardContent>

      {safeSignUpHref && branding.signupEnabled && (
        <CardFooter className={cn("ba-card-footer", slot("footer"))}>
          {t.noAccount}{" "}{navLink(safeSignUpHref, t.signUpLink, onSignUpClick, "ba-signup-link")}
        </CardFooter>
      )}
      {legalView && <LegalLinksNotice legalView={legalView} t={t} />}
    </Card>
  );
}

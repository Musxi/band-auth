/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useId, useMemo, useState, type CSSProperties, type FormEvent, type JSX } from "react";
import type { AuthSessionResult, LoginMethod } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Input, Label } from "@idp/ui";
import { Mail, Smartphone, User } from "lucide-react";
import { useBandAuth, useBranding, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName } from "../class-names.js";
import { formatMessage } from "../i18n.js";
import { navigateSafely, sanitizeNavigationUrl } from "../safe-url.js";
import { alertErrorStyle, alertInfoStyle, cardStyle, inputStyle, primaryButtonStyle } from "../styles.js";
import type { SignInProps } from "../types.js";
import { AnonymousSignInButton } from "./anonymous-upgrade.js";
import {
  ALL_FORM_METHODS,
  detectIdentifierKind,
  isTabLastUsed,
  pickDefaultStep2Method,
  resolveMethodsForIdentifier,
  type IdentifierKind,
  type SignInTab,
} from "./identifier-detector.js";
import { OneTap } from "./one-tap.js";
import { OtpCodeInput } from "./otp-code-input.js";
import { PasskeyButton } from "./passkey-button.js";
import { ProviderButtons } from "./provider-buttons.js";
import { SsoDiscovery } from "./sso-discovery.js";
import { SignInTwoFactorStep } from "./sign-in-two-factor-step.js";
import { TurnstileSlot } from "./turnstile-slot.js";

export type { SignInTab };

export interface SignInFormProps extends SignInProps {
  /** 指定初始主登录标签（如 magic_link / email_otp / phone_otp） */
  initialTab?: SignInTab;
  /** 直接进入 2FA 步骤（支持 totp 或 backup） */
  initialTwoFactorMode?: "totp" | "backup" | null;
}

const MUTED_COLOR = "var(--muted-foreground, #5B677A)";
const BORDER_COLOR = "var(--border, #E2E7F0)";
const PRIMARY_COLOR = "var(--primary, #0F766E)";
const GRID_FORM_STYLE: CSSProperties = { display: "grid", gap: "0.75rem" };
const FIELD_GROUP_STYLE: CSSProperties = { display: "grid", gap: "0.25rem" };
const LABEL_TEXT_STYLE: CSSProperties = { fontSize: "0.8125rem", fontWeight: 500 };
const DETECTED_BADGE_STYLE: CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "0.125rem 0.4rem",
  fontSize: "0.6875rem",
  fontWeight: 500,
  borderRadius: "var(--radius-sm, 4px)",
  border: `1px solid ${BORDER_COLOR}`,
  backgroundColor: "var(--surface-header, #F8FAFC)",
  color: MUTED_COLOR,
};
const IDENTIFIER_SUMMARY_STYLE: CSSProperties = {
  display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem",
  padding: "0.5rem 0.625rem", borderRadius: "var(--radius-md, 6px)",
  border: `1px solid ${BORDER_COLOR}`, backgroundColor: "var(--surface-header, #F8FAFC)",
};
const INLINE_ACTION_BTN_STYLE: CSSProperties = {
  border: "none", background: "none", padding: 0, fontSize: "0.75rem",
  fontWeight: 500, color: PRIMARY_COLOR, cursor: "pointer", whiteSpace: "nowrap",
};

function getSegmentTabStyle(active: boolean, index: number): CSSProperties {
  return {
    display: "inline-flex", alignItems: "center", justifyContent: "center", gap: "0.25rem",
    padding: "0.45rem 0.5rem", fontSize: "0.75rem", fontWeight: active ? 600 : 500,
    border: "none", borderLeft: index > 0 ? `1px solid ${BORDER_COLOR}` : "none",
    backgroundColor: active ? PRIMARY_COLOR : "transparent",
    color: active ? "var(--primary-foreground, #FFFFFF)" : MUTED_COLOR,
    cursor: "pointer",
  };
}

function resolveCallbackUrl(explicit?: string): string {
  if (explicit) return explicit;
  if (typeof window !== "undefined") return window.location.href;
  return "/";
}

function getDetectedKindLabel(kind: IdentifierKind, t: ReturnType<typeof useBandAuth>["localization"]["signIn"]): string | null {
  if (kind === "email") return t.detectedEmail;
  if (kind === "phone") return t.detectedPhone;
  if (kind === "username") return t.detectedUsername;
  return null;
}

/**
 * 完整嵌入式登录表单：支持多策略 Identifier-First 两步流与单策略一步直达退化，
 * 集成密码/OTP/手机/免密、2FA（TOTP/备份码）、Passkey、One Tap、企业 SSO 发现、Turnstile 与匿名试用。
 */
export function SignInForm({
  onSuccess,
  onError,
  oauthQuery,
  callbackURL,
  forgotPasswordUrl,
  onForgotPasswordClick,
  signUpUrl,
  onSignUpClick,
  initialTab,
  initialTwoFactorMode = null,
  hideHeader = false,
  className,
  classNames,
}: SignInFormProps): JSX.Element {
  const { client, loginMethods, lastLoginMethod, refreshSession, localization, classNames: providerClassNames } =
    useBandAuth();
  const branding = useBranding();
  const capabilities = useCapabilities();
  const t = localization.signIn;
  const baseId = useId();

  const effectiveMethods: readonly LoginMethod[] =
    loginMethods?.effectiveMethods?.length ? loginMethods.effectiveMethods : ["email_password"];
  const formMethods = useMemo(
    () => ALL_FORM_METHODS.filter((tab) => effectiveMethods.includes(tab)),
    [effectiveMethods],
  );
  const isIdentifierFirst = !initialTab && formMethods.length >= 2;
  const singleModeTab: SignInTab = initialTab ?? formMethods[0] ?? "email_password";

  const [step, setStep] = useState<"identifier" | "credentials">("identifier");
  const [identifier, setIdentifier] = useState("");
  const [singleAccount, setSingleAccount] = useState("");
  const [step2Method, setStep2Method] = useState<SignInTab>(() => formMethods[0] ?? "email_password");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetSignal, setResetSignal] = useState(0);
  const [twoFactorStep, setTwoFactorStep] = useState(Boolean(initialTwoFactorMode));
  const [twoFactorMode, setTwoFactorMode] = useState<"totp" | "backup">(initialTwoFactorMode ?? "totp");
  const [twoFactorCode, setTwoFactorCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const detectedKind = useMemo(() => detectIdentifierKind(identifier), [identifier]);
  const step2Methods = useMemo(() => resolveMethodsForIdentifier(detectedKind, formMethods), [detectedKind, formMethods]);
  const activeMethod: SignInTab = isIdentifierFirst ? step2Method : singleModeTab;

  useEffect(() => {
    if (isIdentifierFirst && step === "credentials" && step2Methods.length > 0 && !step2Methods.includes(step2Method)) {
      setStep2Method(pickDefaultStep2Method(step2Methods, lastLoginMethod, capabilities.lastLoginMethod));
    }
  }, [isIdentifierFirst, step, step2Methods, step2Method, lastLoginMethod, capabilities.lastLoginMethod]);

  useEffect(() => {
    if (initialTwoFactorMode) {
      setTwoFactorStep(true);
      setTwoFactorMode(initialTwoFactorMode);
    }
  }, [initialTwoFactorMode]);

  const slot = (name: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(name, base, providerClassNames, classNames);

  async function finalizeLogin(result: AuthSessionResult) {
    if (result.twoFactorRedirect) {
      setTwoFactorStep(true);
      setTwoFactorMode("totp");
      setTwoFactorCode("");
      setBusy(false);
      return;
    }
    let redirectUrl: string | undefined;
    if (oauthQuery) {
      const continued = await client.continueOAuthAuthorization(oauthQuery);
      redirectUrl = continued.url ?? continued.uri;
    }
    const session = await refreshSession();
    setBusy(false);
    if (onSuccess) {
      await onSuccess({ result, session, redirectUrl });
      return;
    }
    if (redirectUrl && typeof window !== "undefined") {
      navigateSafely(redirectUrl, undefined, { allowExternalHttp: true });
    }
  }

  function handleFailure(err: unknown) {
    const errorObj = err instanceof Error ? err : new Error(String(err));
    setError(errorObj.message || t.defaultError);
    setBusy(false);
    setResetSignal((n) => n + 1);
    setCaptchaToken("");
    onError?.(errorObj);
  }

  function handleContinueStep1(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmed = identifier.trim();
    if (!trimmed) return;
    const resolved = resolveMethodsForIdentifier(detectIdentifierKind(trimmed), formMethods);
    setStep2Method(pickDefaultStep2Method(resolved, lastLoginMethod, capabilities.lastLoginMethod));
    setPassword("");
    setOtpCode("");
    setOtpSent(false);
    setError("");
    setNotice("");
    setStep("credentials");
  }

  function handleChangeAccount() {
    setStep("identifier");
    setPassword("");
    setOtpCode("");
    setOtpSent(false);
    setError("");
    setNotice("");
  }

  async function sendOtpCode(method: "email_otp" | "phone_otp", target: string) {
    if (method === "email_otp") {
      await client.sendEmailOtp({ email: target, type: "sign-in" });
      setNotice(t.emailOtpSent);
    } else {
      await client.sendPhoneOtp({ phoneNumber: target });
      setNotice(t.phoneOtpSent);
    }
    setOtpSent(true);
    setBusy(false);
  }

  async function triggerSendOtp(method: "email_otp" | "phone_otp", target: string) {
    if (busy) return;
    setError(""); setNotice(""); setBusy(true);
    try {
      await sendOtpCode(method, target);
    } catch (err) {
      handleFailure(err);
    }
  }

  async function handlePrimarySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError(""); setNotice(""); setBusy(true);
    const accountValue = (isIdentifierFirst ? identifier : singleAccount).trim();
    try {
      if (activeMethod === "email_password") {
        await finalizeLogin(await client.signInWithEmail({ email: accountValue, password, ...(captchaToken ? { captchaToken } : {}) }));
      } else if (activeMethod === "username_password") {
        await finalizeLogin(await client.signInWithUsername({ username: accountValue, password, ...(captchaToken ? { captchaToken } : {}) }));
      } else if (activeMethod === "email_otp" || activeMethod === "phone_otp") {
        if (!otpSent) {
          await sendOtpCode(activeMethod, accountValue);
          return;
        }
        const res = activeMethod === "email_otp"
          ? await client.verifyEmailOtp({ email: accountValue, otp: otpCode, type: "sign-in" })
          : await client.verifyPhoneOtp({ phoneNumber: accountValue, code: otpCode });
        await finalizeLogin(res);
      } else if (activeMethod === "magic_link") {
        await client.sendMagicLink({ email: accountValue, callbackURL: resolveCallbackUrl(callbackURL) });
        setNotice(t.magicLinkSent);
        setBusy(false);
      }
    } catch (err) {
      handleFailure(err);
    }
  }

  async function handleTwoFactorSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const res = twoFactorMode === "totp" ? await client.verifyTotp({ code: twoFactorCode }) : await client.verifyBackupCode({ code: twoFactorCode });
      await finalizeLogin(res);
    } catch (err) {
      handleFailure(err);
    }
  }

  if (twoFactorStep) {
    return (
      <SignInTwoFactorStep
        t={t}
        twoFactorMode={twoFactorMode}
        twoFactorCode={twoFactorCode}
        busy={busy}
        error={error}
        className={className}
        slot={slot}
        onCodeChange={setTwoFactorCode}
        onToggleMode={() => {
          setTwoFactorMode((prev) => (prev === "totp" ? "backup" : "totp"));
          setTwoFactorCode("");
          setError("");
        }}
        onBack={() => {
          setTwoFactorStep(false);
          setError("");
        }}
        onSubmit={handleTwoFactorSubmit}
      />
    );
  }

  const title = branding.data?.branding?.copy?.loginTitle?.trim() || formatMessage(t.title, { brandName: branding.brandName });
  const subtitle = branding.data?.branding?.copy?.loginSubtitle?.trim() || t.subtitle;
  const hasSecondaryMethods =
    capabilities.passkey || capabilities.socialProviders || capabilities.wechatQr || capabilities.anonymous || capabilities.sso;
  const safeForgotPasswordHref =
    sanitizeNavigationUrl(forgotPasswordUrl, { allowedOrigins: [client.baseUrl] }) ??
    (onForgotPasswordClick ? "#forgot-password" : undefined);
  const safeSignUpHref =
    sanitizeNavigationUrl(signUpUrl, { allowedOrigins: [client.baseUrl] }) ?? (onSignUpClick ? "#sign-up" : undefined);

  const singleFieldMeta =
    singleModeTab === "username_password"
      ? { label: t.usernameLabel, type: "text", autoComplete: "username", placeholder: t.usernamePlaceholder }
      : singleModeTab === "phone_otp"
        ? { label: t.phoneLabel, type: "tel", autoComplete: "tel", placeholder: t.phonePlaceholder }
        : { label: t.emailLabel, type: "email", autoComplete: "email", placeholder: t.emailPlaceholder };

  const detectedBadgeText = getDetectedKindLabel(detectedKind, t);
  const showLastUsedOnStep1 = Boolean(capabilities.lastLoginMethod && lastLoginMethod);
  const lastUsedMatchedTab = lastLoginMethod ? ALL_FORM_METHODS.find((tab) => isTabLastUsed(tab, lastLoginMethod)) : undefined;
  const accountForOtpResend = (isIdentifierFirst ? identifier : singleAccount).trim();
  const ssoDefaultEmail = isIdentifierFirst
    ? detectedKind === "email"
      ? identifier.trim()
      : ""
    : singleModeTab === "email_password" || singleModeTab === "email_otp" || singleModeTab === "magic_link"
      ? singleAccount.trim()
      : "";
  const otpLabel = isIdentifierFirst ? (activeMethod === "phone_otp" ? t.smsCodeLabel : t.emailCodeLabel) : t.otpLabel;
  const IdentifierIcon = detectedKind === "email" ? Mail : detectedKind === "phone" ? Smartphone : User;

  return (
    <Card data-idp-signin="" className={slot("card", className)} style={cardStyle}>
      <OneTap callbackURL={callbackURL} onSuccess={(res) => void finalizeLogin(res)} onError={(err) => handleFailure(err)} />
      {!hideHeader && (
        <CardHeader className={slot("header")} style={{ marginBottom: "1rem" }}>
          {branding.logoUrl && (
            <img src={branding.logoUrl} alt={branding.brandName} style={{ height: "2rem", marginBottom: "0.5rem", objectFit: "contain" }} />
          )}
          <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>
            {title}
          </CardTitle>
          <CardDescription className={slot("description")} style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: MUTED_COLOR }}>
            {subtitle}
          </CardDescription>
        </CardHeader>
      )}

      <CardContent className={slot("content")} style={hideHeader ? { paddingTop: "1.5rem" } : undefined}>
        {isIdentifierFirst && step === "identifier" ? (
          <form onSubmit={handleContinueStep1} data-signin-step="identifier" style={GRID_FORM_STYLE}>
            <div style={{ display: "grid", gap: "0.375rem" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                <Label htmlFor={`${baseId}-id`} className={slot("label")} style={LABEL_TEXT_STYLE}>
                  <span>{t.identifierInputLabel}</span>
                </Label>
                <div style={{ display: "inline-flex", alignItems: "center", gap: "0.375rem" }}>
                  {detectedBadgeText && (
                    <span data-identifier-kind={detectedKind} style={DETECTED_BADGE_STYLE}>
                      {detectedBadgeText}
                    </span>
                  )}
                  {showLastUsedOnStep1 && (
                    <Badge variant="secondary" className={slot("badge", "ba:text-[10px]")}>
                      {t.lastUsedBadge}
                    </Badge>
                  )}
                  {showLastUsedOnStep1 && lastUsedMatchedTab && (
                    <span style={{ fontSize: "0.6875rem", color: MUTED_COLOR }}>{t.tabs[lastUsedMatchedTab]}</span>
                  )}
                </div>
              </div>
              <Input
                id={`${baseId}-id`} type="text" required autoComplete="username"
                placeholder={t.identifierInputPlaceholder} value={identifier} disabled={busy}
                onChange={(e) => setIdentifier(e.target.value)} className={slot("input")} style={inputStyle}
              />
            </div>
            {error && <div role="alert" className={slot("error")} style={alertErrorStyle}>{error}</div>}
            <Button type="submit" disabled={busy} className={cn(slot("primaryButton"), slot("button"))} style={primaryButtonStyle}>
              {t.continueButton}
            </Button>
          </form>
        ) : (
          <div data-signin-step={isIdentifierFirst ? "credentials" : "single"} style={GRID_FORM_STYLE}>
            {isIdentifierFirst && (
              <div data-identifier-summary="" style={IDENTIFIER_SUMMARY_STYLE}>
                <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", minWidth: 0 }}>
                  <IdentifierIcon className="ba:size-3.5 ba:shrink-0" aria-hidden="true" />
                  <span
                    className="ba:font-mono ba:truncate"
                    style={{ fontFamily: "var(--font-mono, ui-monospace, Menlo, monospace)", fontSize: "0.8125rem", fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                  >
                    {identifier.trim()}
                  </span>
                </div>
                <button type="button" onClick={handleChangeAccount} style={INLINE_ACTION_BTN_STYLE}>{t.changeAccount}</button>
              </div>
            )}

            {isIdentifierFirst && step2Methods.length >= 2 && (
              <div
                role="tablist" aria-label={t.tabsLabel}
                className={cn("ba:inline-flex ba:w-full ba:divide-x ba:divide-border ba:overflow-hidden", slot("tabs"))}
                style={{
                  display: "grid", gridTemplateColumns: `repeat(${step2Methods.length}, minmax(0, 1fr))`,
                  border: `1px solid ${BORDER_COLOR}`, borderRadius: "var(--radius-md, 6px)", overflow: "hidden",
                }}
              >
                {step2Methods.map((tab, index) => {
                  const active = tab === activeMethod;
                  const lastUsed = capabilities.lastLoginMethod && isTabLastUsed(tab, lastLoginMethod);
                  return (
                    <button
                      key={tab} type="button" role="tab" aria-selected={active} className={slot("tab")}
                      onClick={() => { setStep2Method(tab); setOtpSent(false); setOtpCode(""); setError(""); setNotice(""); }}
                      style={getSegmentTabStyle(active, index)}
                    >
                      <span>{t.tabs[tab]}</span>
                      {lastUsed && <Badge variant="secondary" className={slot("badge", "ba:text-[10px]")}>{t.lastUsedBadge}</Badge>}
                    </button>
                  );
                })}
              </div>
            )}

            <form onSubmit={handlePrimarySubmit} style={GRID_FORM_STYLE}>
              {!isIdentifierFirst && (
                <div style={FIELD_GROUP_STYLE}>
                  <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <Label htmlFor={`${baseId}-account`} className={slot("label")} style={LABEL_TEXT_STYLE}>
                      <span>{singleFieldMeta.label}</span>
                    </Label>
                    {capabilities.lastLoginMethod && isTabLastUsed(singleModeTab, lastLoginMethod) && (
                      <Badge variant="secondary" className={slot("badge", "ba:text-[10px]")}>{t.lastUsedBadge}</Badge>
                    )}
                  </div>
                  <Input
                    id={`${baseId}-account`} type={singleFieldMeta.type} required autoComplete={singleFieldMeta.autoComplete}
                    placeholder={singleFieldMeta.placeholder} value={singleAccount} disabled={busy}
                    onChange={(e) => setSingleAccount(e.target.value)} className={slot("input")} style={inputStyle}
                  />
                </div>
              )}

              {(activeMethod === "email_password" || activeMethod === "username_password") && (
                <div style={FIELD_GROUP_STYLE}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <Label htmlFor={`${baseId}-pw`} className={slot("label")} style={LABEL_TEXT_STYLE}><span>{t.passwordLabel}</span></Label>
                    {activeMethod === "email_password" && safeForgotPasswordHref && (
                      <a
                        href={safeForgotPasswordHref}
                        onClick={onForgotPasswordClick ? (e) => { e.preventDefault(); onForgotPasswordClick(); } : undefined}
                        style={{ fontSize: "0.75rem", color: MUTED_COLOR }}
                      >
                        {t.forgotPassword}
                      </a>
                    )}
                  </div>
                  <Input
                    id={`${baseId}-pw`} type="password" required autoComplete="current-password"
                    value={password} disabled={busy} onChange={(e) => setPassword(e.target.value)}
                    className={slot("input")} style={inputStyle}
                  />
                </div>
              )}

              {(activeMethod === "email_otp" || activeMethod === "phone_otp") && otpSent && (
                <div style={{ display: "grid", gap: "0.375rem" }}>
                  <OtpCodeInput
                    id={`${baseId}-otp`} label={otpLabel} value={otpCode} onChange={setOtpCode}
                    placeholder={t.otpPlaceholder} disabled={busy} labelClassName={slot("label")} inputClassName={slot("input")}
                  />
                  <div style={{ display: "flex", justifyContent: "flex-end" }}>
                    <button
                      type="button" disabled={busy || !accountForOtpResend}
                      onClick={() => void triggerSendOtp(activeMethod, accountForOtpResend)}
                      style={{ ...INLINE_ACTION_BTN_STYLE, cursor: busy ? "not-allowed" : "pointer" }}
                    >
                      {t.resendCode}
                    </button>
                  </div>
                </div>
              )}

              {(activeMethod === "email_password" || activeMethod === "username_password") && (
                <TurnstileSlot onToken={setCaptchaToken} onExpire={() => setCaptchaToken("")} resetSignal={resetSignal} />
              )}

              {error && <div role="alert" className={slot("error")} style={alertErrorStyle}>{error}</div>}
              {notice && <div role="status" className={slot("notice")} style={alertInfoStyle}>{notice}</div>}

              <Button type="submit" disabled={busy} className={cn(slot("primaryButton"), slot("button"))} style={primaryButtonStyle}>
                {busy
                  ? t.sending
                  : activeMethod === "magic_link"
                    ? t.magicLinkButton
                    : (activeMethod === "email_otp" || activeMethod === "phone_otp") && !otpSent
                      ? t.sendCode
                      : t.signInButton}
              </Button>
            </form>
          </div>
        )}

        {hasSecondaryMethods && (!isIdentifierFirst || step === "identifier") && (
          <div style={{ display: "grid", gap: "0.5rem", marginTop: "1rem", paddingTop: "1rem", borderTop: `1px solid ${BORDER_COLOR}` }}>
            <PasskeyButton disabled={busy} onSuccess={(res) => finalizeLogin(res)} onError={handleFailure} classNames={classNames} />
            <ProviderButtons callbackURL={callbackURL} disabled={busy} onError={handleFailure} classNames={classNames} />
            <AnonymousSignInButton disabled={busy} onSuccess={(res) => finalizeLogin(res)} onError={handleFailure} classNames={classNames} />
            <SsoDiscovery defaultEmail={ssoDefaultEmail} callbackURL={callbackURL} onError={handleFailure} classNames={classNames} />
          </div>
        )}
      </CardContent>

      {safeSignUpHref && branding.signupEnabled && (
        <CardFooter className={slot("footer")} style={{ margin: "1rem 0 0", fontSize: "0.75rem", justifyContent: "center", color: MUTED_COLOR }}>
          {t.noAccount}{" "}
          <a
            href={safeSignUpHref}
            onClick={onSignUpClick ? (e) => { e.preventDefault(); onSignUpClick(); } : undefined}
            style={{ color: PRIMARY_COLOR, marginLeft: "0.25rem" }}
          >
            {t.signUpLink}
          </a>
        </CardFooter>
      )}
    </Card>
  );
}

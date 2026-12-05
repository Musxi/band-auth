/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useMemo, useState, type FormEvent, type JSX } from "react";
import type { AuthSessionResult, LoginMethod } from "@band-auth/js";
import { Badge, Button, Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle, Input, Label } from "@idp/ui";
import { useBandAuth, useBranding, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName } from "../class-names.js";
import { formatMessage } from "../i18n.js";
import { navigateSafely, sanitizeNavigationUrl } from "../safe-url.js";
import { alertErrorStyle, alertInfoStyle, cardStyle, inputStyle, primaryButtonStyle } from "../styles.js";
import type { SignInProps } from "../types.js";
import { AnonymousSignInButton } from "./anonymous-upgrade.js";
import { OneTap } from "./one-tap.js";
import { PasskeyButton } from "./passkey-button.js";
import { ProviderButtons } from "./provider-buttons.js";
import { SsoDiscovery } from "./sso-discovery.js";
import { TurnstileSlot } from "./turnstile-slot.js";

export type SignInTab = "email_password" | "username_password" | "email_otp" | "phone_otp" | "magic_link";

const ALL_TABS: SignInTab[] = ["email_password", "username_password", "email_otp", "phone_otp", "magic_link"];

const TAB_LAST_LOGIN_ALIASES: Record<SignInTab, readonly string[]> = {
  email_password: ["email", "email_password"],
  username_password: ["username", "username_password"],
  email_otp: ["email-otp", "email_otp"],
  phone_otp: ["phone-number", "phone", "phone_otp"],
  magic_link: ["magic-link", "magic_link"],
};

export interface SignInFormProps extends SignInProps {
  /** 指定初始主登录标签（如 magic_link / email_otp / phone_otp） */
  initialTab?: SignInTab;
  /** 直接进入 2FA 步骤（支持 totp 或 backup） */
  initialTwoFactorMode?: "totp" | "backup" | null;
}

function resolveCallbackUrl(explicit?: string): string {
  if (explicit) return explicit;
  if (typeof window !== "undefined") return window.location.href;
  return "/";
}

/**
 * 完整嵌入式登录表单：集成密码/OTP/手机/免密、2FA（TOTP/备份码）、Passkey、One Tap、企业 SSO 发现、Turnstile 与匿名试用。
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

  const effectiveMethods: readonly LoginMethod[] =
    loginMethods?.effectiveMethods?.length ? loginMethods.effectiveMethods : ["email_password"];

  const hasEmailPassword = effectiveMethods.includes("email_password");
  const hasUsernamePassword = effectiveMethods.includes("username_password");
  const supportsCombinedPassword = hasEmailPassword && hasUsernamePassword;

  const visibleTabs = useMemo(
    () =>
      ALL_TABS.filter((tab) => {
        if (!effectiveMethods.includes(tab)) return false;
        if (supportsCombinedPassword && tab === "username_password") return false;
        return true;
      }),
    [effectiveMethods, supportsCombinedPassword],
  );

  const normalizedInitialTab =
    initialTab && supportsCombinedPassword && initialTab === "username_password"
      ? "email_password"
      : initialTab;

  const [activeTab, setActiveTab] = useState<SignInTab>(
    () => normalizedInitialTab ?? visibleTabs[0] ?? "email_password",
  );
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetSignal, setResetSignal] = useState(0);

  const [twoFactorStep, setTwoFactorStep] = useState(Boolean(initialTwoFactorMode));
  const [twoFactorMode, setTwoFactorMode] = useState<"totp" | "backup">(
    initialTwoFactorMode ?? "totp",
  );
  const [twoFactorCode, setTwoFactorCode] = useState("");

  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (normalizedInitialTab) {
      setActiveTab(normalizedInitialTab);
      return;
    }
    if (visibleTabs.length > 0 && !visibleTabs.includes(activeTab)) {
      setActiveTab(visibleTabs[0]!);
    }
  }, [normalizedInitialTab, visibleTabs, activeTab]);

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

  async function handlePrimarySubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");
    setBusy(true);

    try {
      if (activeTab === "email_password") {
        if (supportsCombinedPassword) {
          const trimmedIdentifier = identifier.trim();
          const res = trimmedIdentifier.includes("@")
            ? await client.signInWithEmail({
                email: trimmedIdentifier,
                password,
                ...(captchaToken ? { captchaToken } : {}),
              })
            : await client.signInWithUsername({
                username: trimmedIdentifier,
                password,
                ...(captchaToken ? { captchaToken } : {}),
              });
          await finalizeLogin(res);
          return;
        }
        const res = await client.signInWithEmail({
          email,
          password,
          ...(captchaToken ? { captchaToken } : {}),
        });
        await finalizeLogin(res);
        return;
      }
      if (activeTab === "username_password") {
        const res = await client.signInWithUsername({
          username,
          password,
          ...(captchaToken ? { captchaToken } : {}),
        });
        await finalizeLogin(res);
        return;
      }
      if (activeTab === "email_otp") {
        if (!otpSent) {
          await client.sendEmailOtp({ email, type: "sign-in" });
          setOtpSent(true);
          setNotice(t.emailOtpSent);
          setBusy(false);
          return;
        }
        const res = await client.verifyEmailOtp({ email, otp: otpCode, type: "sign-in" });
        await finalizeLogin(res);
        return;
      }
      if (activeTab === "phone_otp") {
        if (!otpSent) {
          await client.sendPhoneOtp({ phoneNumber });
          setOtpSent(true);
          setNotice(t.phoneOtpSent);
          setBusy(false);
          return;
        }
        const res = await client.verifyPhoneOtp({ phoneNumber, code: otpCode });
        await finalizeLogin(res);
        return;
      }
      if (activeTab === "magic_link") {
        await client.sendMagicLink({
          email,
          callbackURL: resolveCallbackUrl(callbackURL),
        });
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
      const res =
        twoFactorMode === "totp"
          ? await client.verifyTotp({ code: twoFactorCode })
          : await client.verifyBackupCode({ code: twoFactorCode });
      await finalizeLogin(res);
    } catch (err) {
      handleFailure(err);
    }
  }

  const title =
    branding.data?.branding?.copy?.loginTitle?.trim() ||
    formatMessage(t.title, { brandName: branding.brandName });
  const subtitle = branding.data?.branding?.copy?.loginSubtitle?.trim() || t.subtitle;

  if (twoFactorStep) {
    return (
      <Card data-idp-signin="" data-step="two-factor" className={slot("card", className)} style={cardStyle}>
        <CardHeader className={slot("header")}>
          <CardTitle className={slot("title")} style={{ margin: "0 0 0.25rem", fontSize: "1.125rem", fontWeight: 600 }}>
            {t.twoFactorTitle}
          </CardTitle>
          <CardDescription className={slot("description")} style={{ margin: "0 0 1rem", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
            {twoFactorMode === "totp" ? t.twoFactorTotpHint : t.twoFactorBackupHint}
          </CardDescription>
        </CardHeader>
        <CardContent className={slot("content")}>
          <form onSubmit={handleTwoFactorSubmit} style={{ display: "grid", gap: "0.75rem" }}>
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{twoFactorMode === "totp" ? t.twoFactorTotpLabel : t.twoFactorBackupLabel}</span>
              <Input
                type="text"
                required
                autoComplete="one-time-code"
                inputMode={twoFactorMode === "totp" ? "numeric" : "text"}
                placeholder={twoFactorMode === "totp" ? "000000" : "XXXXX-XXXXX"}
                value={twoFactorCode}
                disabled={busy}
                onChange={(e) => setTwoFactorCode(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
            {error && (
              <div role="alert" className={slot("error")} style={alertErrorStyle}>
                {error}
              </div>
            )}
            <Button
              type="submit"
              disabled={busy}
              className={cn(slot("primaryButton"), slot("button"))}
              style={primaryButtonStyle}
            >
              {busy ? t.verifying : t.verifyAndContinue}
            </Button>
            <div
              className={slot("footer")}
              style={{ display: "flex", justifyContent: "space-between", fontSize: "0.75rem", color: "var(--idp-muted)" }}
            >
              <button
                type="button"
                onClick={() => {
                  setTwoFactorMode((prev) => (prev === "totp" ? "backup" : "totp"));
                  setTwoFactorCode("");
                  setError("");
                }}
                style={{ border: "none", background: "none", cursor: "pointer", color: "inherit" }}
              >
                {twoFactorMode === "totp" ? t.useBackupCode : t.useTotpCode}
              </button>
              <button
                type="button"
                onClick={() => {
                  setTwoFactorStep(false);
                  setError("");
                }}
                style={{ border: "none", background: "none", cursor: "pointer", color: "inherit" }}
              >
                {t.backToSignIn}
              </button>
            </div>
          </form>
        </CardContent>
      </Card>
    );
  }

  const hasSecondaryMethods =
    capabilities.passkey ||
    capabilities.socialProviders ||
    capabilities.wechatQr ||
    capabilities.anonymous ||
    capabilities.sso;

  const safeForgotPasswordHref =
    sanitizeNavigationUrl(forgotPasswordUrl, { allowedOrigins: [client.baseUrl] }) ??
    (onForgotPasswordClick ? "#forgot-password" : undefined);
  const safeSignUpHref =
    sanitizeNavigationUrl(signUpUrl, { allowedOrigins: [client.baseUrl] }) ??
    (onSignUpClick ? "#sign-up" : undefined);

  return (
    <Card data-idp-signin="" className={slot("card", className)} style={cardStyle}>
      <OneTap
        callbackURL={callbackURL}
        onSuccess={(res) => void finalizeLogin(res)}
        onError={(err) => handleFailure(err)}
      />
      {!hideHeader && (
        <CardHeader className={slot("header")} style={{ marginBottom: "1rem" }}>
          {branding.logoUrl && (
            <img
              src={branding.logoUrl}
              alt={branding.brandName}
              style={{ height: "2rem", marginBottom: "0.5rem", objectFit: "contain" }}
            />
          )}
          <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>
            {title}
          </CardTitle>
          <CardDescription className={slot("description")} style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--idp-muted)" }}>
            {subtitle}
          </CardDescription>
        </CardHeader>
      )}

      <CardContent className={slot("content")} style={hideHeader ? { paddingTop: "1.5rem" } : undefined}>
        {visibleTabs.length > 1 && (
          <div
            role="tablist"
            aria-label={t.tabsLabel}
            className={slot("tabs")}
            style={{ display: "flex", flexWrap: "wrap", gap: "0.375rem", marginBottom: "1rem" }}
          >
            {visibleTabs.map((tab) => {
              const active = tab === activeTab;
              const tabAliases =
                supportsCombinedPassword && tab === "email_password"
                  ? [...TAB_LAST_LOGIN_ALIASES.email_password, ...TAB_LAST_LOGIN_ALIASES.username_password]
                  : TAB_LAST_LOGIN_ALIASES[tab];
              const isLastUsed =
                capabilities.lastLoginMethod &&
                Boolean(lastLoginMethod) &&
                tabAliases.includes(lastLoginMethod!);
              const tabLabel =
                supportsCombinedPassword && tab === "email_password"
                  ? t.accountPasswordTab
                  : t.tabs[tab];
              return (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    setActiveTab(tab);
                    setOtpSent(false);
                    setOtpCode("");
                    setError("");
                    setNotice("");
                  }}
                  className={slot("tab")}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "0.25rem",
                    padding: "0.375rem 0.625rem",
                    fontSize: "0.75rem",
                    borderRadius: "var(--idp-radius, 0.5rem)",
                    border: "1px solid var(--idp-border, #e2e8f0)",
                    backgroundColor: active ? "var(--idp-primary, #18181b)" : "transparent",
                    color: active ? "var(--idp-primary-foreground, #fafafa)" : "var(--idp-fg)",
                    cursor: "pointer",
                  }}
                >
                  <span>{tabLabel}</span>
                  {isLastUsed && (
                    <Badge variant="secondary" className={slot("badge", "ba:text-[10px]")}>
                      {t.lastUsedBadge}
                    </Badge>
                  )}
                </button>
              );
            })}
          </div>
        )}

        <form onSubmit={handlePrimarySubmit} style={{ display: "grid", gap: "0.75rem" }}>
          {activeTab === "email_password" && supportsCombinedPassword && (
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{t.identifierLabel}</span>
              <Input
                type="text"
                required
                autoComplete="username"
                placeholder={t.identifierPlaceholder}
                value={identifier}
                disabled={busy}
                onChange={(e) => setIdentifier(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
          )}

          {((activeTab === "email_password" && !supportsCombinedPassword) ||
            activeTab === "email_otp" ||
            activeTab === "magic_link") && (
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{t.emailLabel}</span>
              <Input
                type="email"
                required
                autoComplete="email"
                placeholder={t.emailPlaceholder}
                value={email}
                disabled={busy}
                onChange={(e) => setEmail(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
          )}

          {activeTab === "username_password" && (
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{t.usernameLabel}</span>
              <Input
                type="text"
                required
                autoComplete="username"
                placeholder={t.usernamePlaceholder}
                value={username}
                disabled={busy}
                onChange={(e) => setUsername(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
          )}

          {activeTab === "phone_otp" && (
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{t.phoneLabel}</span>
              <Input
                type="tel"
                required
                autoComplete="tel"
                placeholder={t.phonePlaceholder}
                value={phoneNumber}
                disabled={busy}
                onChange={(e) => setPhoneNumber(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
          )}

          {(activeTab === "email_password" || activeTab === "username_password") && (
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span>{t.passwordLabel}</span>
                {activeTab === "email_password" && safeForgotPasswordHref && (
                  <a
                    href={safeForgotPasswordHref}
                    onClick={
                      onForgotPasswordClick
                        ? (e) => {
                            e.preventDefault();
                            onForgotPasswordClick();
                          }
                        : undefined
                    }
                    style={{ fontSize: "0.75rem", color: "var(--idp-muted)" }}
                  >
                    {t.forgotPassword}
                  </a>
                )}
              </div>
              <Input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
          )}

          {(activeTab === "email_otp" || activeTab === "phone_otp") && otpSent && (
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{t.otpLabel}</span>
              <Input
                type="text"
                required
                inputMode="numeric"
                maxLength={6}
                placeholder={t.otpPlaceholder}
                value={otpCode}
                disabled={busy}
                onChange={(e) => setOtpCode(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
          )}

          {(activeTab === "email_password" || activeTab === "username_password") && (
            <TurnstileSlot
              onToken={setCaptchaToken}
              onExpire={() => setCaptchaToken("")}
              resetSignal={resetSignal}
            />
          )}

          {error && (
            <div role="alert" className={slot("error")} style={alertErrorStyle}>
              {error}
            </div>
          )}
          {notice && (
            <div role="status" className={slot("notice")} style={alertInfoStyle}>
              {notice}
            </div>
          )}

          <Button
            type="submit"
            disabled={busy}
            className={cn(slot("primaryButton"), slot("button"))}
            style={primaryButtonStyle}
          >
            {busy
              ? t.sending
              : activeTab === "magic_link"
                ? t.magicLinkButton
                : (activeTab === "email_otp" || activeTab === "phone_otp") && !otpSent
                  ? t.sendCode
                  : t.signInButton}
          </Button>
        </form>

        {hasSecondaryMethods && (
          <div
            style={{
              display: "grid",
              gap: "0.5rem",
              marginTop: "1rem",
              paddingTop: "1rem",
              borderTop: "1px solid var(--idp-border, #e2e8f0)",
            }}
          >
            <PasskeyButton disabled={busy} onSuccess={(res) => finalizeLogin(res)} onError={handleFailure} classNames={classNames} />
            <ProviderButtons callbackURL={callbackURL} disabled={busy} onError={handleFailure} classNames={classNames} />
            <AnonymousSignInButton disabled={busy} onSuccess={(res) => finalizeLogin(res)} onError={handleFailure} classNames={classNames} />
            <SsoDiscovery
              defaultEmail={
                supportsCombinedPassword ? (identifier.includes("@") ? identifier : "") : email
              }
              callbackURL={callbackURL}
              onError={handleFailure}
              classNames={classNames}
            />
          </div>
        )}
      </CardContent>

      {safeSignUpHref && branding.signupEnabled && (
        <CardFooter
          className={slot("footer")}
          style={{
            margin: "1rem 0 0",
            fontSize: "0.75rem",
            justifyContent: "center",
            color: "var(--idp-muted)",
          }}
        >
          {t.noAccount}{" "}
          <a
            href={safeSignUpHref}
            onClick={
              onSignUpClick
                ? (e) => {
                    e.preventDefault();
                    onSignUpClick();
                  }
                : undefined
            }
            style={{ color: "var(--idp-primary)", marginLeft: "0.25rem" }}
          >
            {t.signUpLink}
          </a>
        </CardFooter>
      )}
    </Card>
  );
}

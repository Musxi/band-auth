/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useState, type FormEvent, type JSX } from "react";
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@idp/ui";
import { useBandAuth, useBranding } from "../auth-context.js";
import { cn, resolveSlotClassName } from "../class-names.js";
import { formatMessage } from "../i18n.js";
import { sanitizeNavigationUrl } from "../safe-url.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  cardStyle,
  inputStyle,
  outlineButtonStyle,
  primaryButtonStyle,
} from "../styles.js";
import type { SignUpProps } from "../types.js";
import { TurnstileSlot } from "./turnstile-slot.js";

/**
 * 嵌入式注册表单：自动依据 `branding.signupEnabled` 展示注册表单或开放状态提示，支持 Turnstile。
 */
export function SignUpForm({
  onSuccess,
  onError,
  allowSignup,
  callbackURL,
  signInUrl,
  onSignInClick,
  hideHeader = false,
  className,
  classNames,
}: SignUpProps): JSX.Element {
  const { client, clientId, localization, classNames: providerClassNames } = useBandAuth();
  const branding = useBranding();
  const t = localization.signUp;

  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetSignal, setResetSignal] = useState(0);
  const [registeredEmail, setRegisteredEmail] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const slot = (slotName: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(slotName, base, providerClassNames, classNames);

  const isSignupOpen =
    allowSignup !== undefined
      ? allowSignup
      : !branding.loaded || branding.signupEnabled;

  const title =
    branding.data?.branding?.copy?.signUpTitle?.trim() ||
    formatMessage(t.title, { brandName: branding.brandName });
  const subtitle =
    branding.data?.branding?.copy?.signUpSubtitle?.trim() ||
    formatMessage(t.subtitle, { brandName: branding.brandName });

  const safeSignInHref =
    sanitizeNavigationUrl(signInUrl, { allowedOrigins: [client.baseUrl] }) ??
    (onSignInClick ? "#sign-in" : undefined);

  if (!isSignupOpen) {
    return (
      <Card data-idp-signup="" data-signup-enabled="false" className={slot("card", className)} style={cardStyle}>
        <CardHeader className={slot("header")}>
          <CardTitle className={slot("title")} style={{ margin: "0 0 0.375rem", fontSize: "1.125rem", fontWeight: 600 }}>
            {t.disabledTitle}
          </CardTitle>
          <CardDescription className={slot("description")} style={{ margin: 0, fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>
            {t.disabledDescription}
          </CardDescription>
        </CardHeader>
        {safeSignInHref && (
          <CardFooter className={slot("footer")} style={{ marginTop: "1rem" }}>
            <a
              href={safeSignInHref}
              onClick={
                onSignInClick
                  ? (e) => {
                      e.preventDefault();
                      onSignInClick();
                    }
                  : undefined
              }
              style={{
                display: "inline-block",
                fontSize: "0.8125rem",
                color: "var(--primary, #0F766E)",
              }}
            >
              {t.backToSignIn}
            </a>
          </CardFooter>
        )}
      </Card>
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    setNotice("");

    const cleanName = name.trim();
    const cleanEmail = email.trim();
    if (!cleanName) {
      setError(t.nameRequiredError);
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setError(t.passwordLengthError);
      return;
    }
    if (password !== confirmPassword) {
      setError(t.passwordMismatchError);
      return;
    }

    setBusy(true);
    try {
      const result = await client.signUpWithEmail({
        name: cleanName,
        email: cleanEmail,
        password,
        ...(clientId ? { clientId } : {}),
        ...(callbackURL ? { callbackURL } : {}),
        ...(captchaToken ? { captchaToken } : {}),
      });
      setRegisteredEmail(cleanEmail);
      setBusy(false);
      await onSuccess?.({ result, email: cleanEmail });
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(errObj.message || t.defaultError);
      setBusy(false);
      setResetSignal((n) => n + 1);
      setCaptchaToken("");
      onError?.(errObj);
    }
  }

  async function handleResend() {
    if (busy || !registeredEmail) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await client.resendVerificationEmail({
        email: registeredEmail,
        ...(callbackURL ? { callbackURL } : {}),
      });
      setNotice(t.resendSuccess);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(errObj.message || t.resendError);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-idp-signup="" data-signup-enabled="true" className={slot("card", className)} style={cardStyle}>
      {!hideHeader && (
        <CardHeader className={slot("header")} style={{ marginBottom: "1rem" }}>
          <CardTitle className={slot("title")} style={{ margin: 0, fontSize: "1.125rem", fontWeight: 600 }}>
            {title}
          </CardTitle>
          <CardDescription className={slot("description")} style={{ margin: "0.25rem 0 0", fontSize: "0.8125rem", color: "var(--muted-foreground, #5B677A)" }}>
            {subtitle}
          </CardDescription>
        </CardHeader>
      )}

      <CardContent className={slot("content")} style={hideHeader ? { paddingTop: "1.5rem" } : undefined}>
        {registeredEmail ? (
          <div style={{ display: "grid", gap: "0.75rem" }}>
            <div role="status" className={slot("notice")} style={alertInfoStyle}>
              {t.verificationSentPrefix} <strong>{registeredEmail}</strong> {t.verificationSentSuffix}
            </div>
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
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => void handleResend()}
              className={cn(slot("outlineButton"), slot("button"))}
              style={outlineButtonStyle}
            >
              {busy ? t.resendingButton : t.resendButton}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.75rem" }}>
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{t.nameLabel}</span>
              <Input
                type="text"
                required
                autoComplete="name"
                placeholder={t.namePlaceholder}
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>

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

            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{t.passwordLabel}</span>
              <Input
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>

            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{t.confirmPasswordLabel}</span>
              <Input
                type="password"
                required
                minLength={8}
                maxLength={128}
                autoComplete="new-password"
                value={confirmPassword}
                disabled={busy}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>

            <TurnstileSlot
              onToken={setCaptchaToken}
              onExpire={() => setCaptchaToken("")}
              resetSignal={resetSignal}
            />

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
              {busy ? t.submitting : t.submitButton}
            </Button>
          </form>
        )}
      </CardContent>

      {safeSignInHref && (
        <CardFooter
          className={slot("footer")}
          style={{
            margin: "1rem 0 0",
            fontSize: "0.75rem",
            justifyContent: "center",
            color: "var(--muted-foreground, #5B677A)",
          }}
        >
          {t.hasAccount}{" "}
          <a
            href={safeSignInHref}
            onClick={
              onSignInClick
                ? (e) => {
                    e.preventDefault();
                    onSignInClick();
                  }
                : undefined
            }
            style={{ color: "var(--primary, #0F766E)", marginLeft: "0.25rem" }}
          >
            {t.signInLink}
          </a>
        </CardFooter>
      )}
    </Card>
  );
}

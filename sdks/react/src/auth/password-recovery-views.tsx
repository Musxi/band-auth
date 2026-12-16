/** Ported from better-auth-ui (https://github.com/daveycodez/better-auth-ui) — MIT License, see THIRD_PARTY_NOTICES.md */

import { useEffect, useState, type FormEvent, type JSX } from "react";
import { resolveLocalizedError } from "../i18n.js";
import { Button, Card, CardContent, CardFooter, Input, Label } from "@idp/ui/atoms";
import { useBandAuth, useBranding, useCapabilities } from "../auth-context.js";
import { cn, resolveSlotClassName, type BandAuthClassNames } from "../class-names.js";
import {
  alertErrorStyle,
  alertInfoStyle,
  cardStyle,
  inputStyle,
  primaryButtonStyle,
} from "../styles.js";
import { AuthCardHeader } from "./auth-card-brand.js";
import { TurnstileSlot } from "./turnstile-slot.js";
import { focusTurnstileRegion, isTurnstileRequired } from "./turnstile-guard.js";

function pickCopy(value: string | null | undefined, fallback: string): string;
function pickCopy(value: string | null | undefined): string | undefined;
function pickCopy(value: string | null | undefined, fallback?: string): string | undefined {
  return (value || "").trim() || fallback;
}

export interface ForgotPasswordFormProps {
  redirectTo?: string;
  hideHeader?: boolean;
  onBackToSignIn?: () => void;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 找回密码表单：输入注册邮箱发送重置密码邮件。
 */
export function ForgotPasswordForm({
  redirectTo,
  hideHeader = false,
  onBackToSignIn,
  onError,
  className,
  classNames,
}: ForgotPasswordFormProps): JSX.Element {
  const { client, localization, classNames: providerClassNames } = useBandAuth();
  const branding = useBranding();
  const capabilities = useCapabilities();
  const t = localization.auth;
  const captchaRequired = isTurnstileRequired(capabilities);
  const [email, setEmail] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [resetSignal, setResetSignal] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  const slot = (name: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(name, base, providerClassNames, classNames);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (captchaRequired && !captchaToken) {
      setError(t.turnstileRequired);
      focusTurnstileRegion();
      return;
    }
    setBusy(true);
    try {
      await client.requestPasswordReset({
        email: email.trim(),
        ...(redirectTo ? { redirectTo } : {}),
        ...(captchaToken ? { captchaToken } : {}),
      });
      setSent(true);
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      setResetSignal((n) => n + 1);
      setCaptchaToken("");
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-forgot-password="" className={slot("card", className)} style={cardStyle}>
      {!hideHeader && (
        <AuthCardHeader
          title={pickCopy(branding.copy.forgotPasswordTitle, t.forgotPasswordTitle)}
          description={pickCopy(branding.copy.forgotPasswordSubtitle, t.forgotPasswordSubtitle)}
          slot={slot}
        />
      )}
      <CardContent className={slot("content")} style={hideHeader ? { paddingTop: "1.5rem" } : undefined}>
        {sent ? (
          <div role="status" className={slot("notice")} style={alertInfoStyle}>
            {t.resetLinkSent}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="ba:grid ba:gap-3" style={{ display: "grid", gap: "0.75rem" }}>
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{localization.signIn.emailLabel}</span>
              <Input
                type="email"
                required
                placeholder={localization.signIn.emailPlaceholder}
                value={email}
                disabled={busy}
                onChange={(e) => setEmail(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
            <TurnstileSlot
              action="password_reset"
              onToken={(token) => {
                setCaptchaToken(token);
                setError((prev) => (prev === t.turnstileRequired ? "" : prev));
              }}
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
              {busy ? localization.signIn.sending : t.sendResetLink}
            </Button>
          </form>
        )}
      </CardContent>
      {onBackToSignIn && (
        <CardFooter className={slot("footer")} style={{ marginTop: "1rem", justifyContent: "center" }}>
          <button
            type="button"
            onClick={onBackToSignIn}
            style={{ border: "none", background: "none", cursor: "pointer", fontSize: "0.8125rem", color: "var(--primary, #0F766E)" }}
          >
            {localization.signIn.backToSignIn}
          </button>
        </CardFooter>
      )}
    </Card>
  );
}

export interface ResetPasswordFormProps {
  token?: string;
  hideHeader?: boolean;
  onSuccess?: () => void | Promise<void>;
  onBackToSignIn?: () => void;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 重置密码表单：校验重置 token 并提交新密码。
 */
export function ResetPasswordForm({
  token: explicitToken,
  hideHeader = false,
  onSuccess,
  onBackToSignIn,
  onError,
  className,
  classNames,
}: ResetPasswordFormProps): JSX.Element {
  const { client, localization, classNames: providerClassNames } = useBandAuth();
  const branding = useBranding();
  const t = localization.auth;
  const resolvedToken =
    explicitToken ??
    (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("token") ?? "" : "");

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  const slot = (name: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(name, base, providerClassNames, classNames);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setError("");
    if (!resolvedToken) {
      setError(t.missingTokenError);
      return;
    }
    if (password.length < 8 || password.length > 128) {
      setError(localization.signUp.passwordLengthError);
      return;
    }
    if (password !== confirmPassword) {
      setError(localization.signUp.passwordMismatchError);
      return;
    }
    setBusy(true);
    try {
      await client.resetPassword({ token: resolvedToken, newPassword: password });
      setDone(true);
      await onSuccess?.();
    } catch (err) {
      const errObj = err instanceof Error ? err : new Error(String(err));
      setError(resolveLocalizedError(err, localization, localization.common.unknownError));
      onError?.(errObj);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card data-band-auth-reset-password="" className={slot("card", className)} style={cardStyle}>
      {!hideHeader && (
        <AuthCardHeader
          title={pickCopy(branding.copy.resetPasswordTitle, t.resetPasswordTitle)}
          description={pickCopy(branding.copy.resetPasswordSubtitle, t.resetPasswordSubtitle)}
          slot={slot}
        />
      )}
      <CardContent className={slot("content")} style={hideHeader ? { paddingTop: "1.5rem" } : undefined}>
        {done ? (
          <div role="status" className={slot("notice")} style={alertInfoStyle}>
            {t.resetPasswordSuccess}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="ba:grid ba:gap-3" style={{ display: "grid", gap: "0.75rem" }}>
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{localization.signUp.passwordLabel}</span>
              <Input
                type="password"
                required
                minLength={8}
                maxLength={128}
                value={password}
                disabled={busy}
                onChange={(e) => setPassword(e.target.value)}
                className={slot("input")}
                style={inputStyle}
              />
            </Label>
            <Label className={slot("label")} style={{ display: "grid", gap: "0.25rem", fontSize: "0.8125rem" }}>
              <span>{localization.signUp.confirmPasswordLabel}</span>
              <Input
                type="password"
                required
                minLength={8}
                maxLength={128}
                value={confirmPassword}
                disabled={busy}
                onChange={(e) => setConfirmPassword(e.target.value)}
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
              {busy ? localization.signIn.sending : t.resetPasswordButton}
            </Button>
          </form>
        )}
      </CardContent>
      {onBackToSignIn && (
        <CardFooter className={slot("footer")} style={{ marginTop: "1rem", justifyContent: "center" }}>
          <button
            type="button"
            onClick={onBackToSignIn}
            style={{ border: "none", background: "none", cursor: "pointer", fontSize: "0.8125rem", color: "var(--primary, #0F766E)" }}
          >
            {localization.signIn.backToSignIn}
          </button>
        </CardFooter>
      )}
    </Card>
  );
}

export interface EmailCallbackViewProps {
  token?: string;
  callbackURL?: string;
  hideHeader?: boolean;
  onSuccess?: () => void | Promise<void>;
  onBackToSignIn?: () => void;
  onError?: (error: Error) => void;
  className?: string;
  classNames?: BandAuthClassNames;
}

/**
 * 邮箱验证回调视图：自动读取 URL 或 props 的 token 并完成邮箱激活。
 */
export function EmailCallbackView({
  token: explicitToken,
  callbackURL,
  hideHeader = false,
  onSuccess,
  onBackToSignIn,
  onError,
  className,
  classNames,
}: EmailCallbackViewProps): JSX.Element {
  const { client, refreshSession, localization, classNames: providerClassNames } = useBandAuth();
  const branding = useBranding();
  const t = localization.auth;
  const resolvedToken =
    explicitToken ??
    (typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("token") ?? "" : "");

  const [state, setState] = useState<"verifying" | "success" | "error">(
    resolvedToken ? "verifying" : "error",
  );
  const [errorMessage, setErrorMessage] = useState(resolvedToken ? "" : t.missingTokenError);

  const slot = (name: Parameters<typeof resolveSlotClassName>[0], base?: string) =>
    resolveSlotClassName(name, base, providerClassNames, classNames);

  useEffect(() => {
    if (!resolvedToken || typeof window === "undefined") return;
    let active = true;
    void client
      .verifyEmail({ token: resolvedToken, ...(callbackURL ? { callbackURL } : {}) })
      .then(async () => {
        if (!active) return;
        await refreshSession();
        setState("success");
        await onSuccess?.();
      })
      .catch((err) => {
        if (!active) return;
        const errObj = err instanceof Error ? err : new Error(String(err));
        setState("error");
        setErrorMessage(resolveLocalizedError(err, localization, t.callbackError));
        onError?.(errObj);
      });
    return () => {
      active = false;
    };
  }, [resolvedToken, callbackURL, client, refreshSession, onSuccess, onError, t.callbackError]);

  return (
    <Card data-band-auth-callback="" className={slot("card", className)} style={cardStyle}>
      {!hideHeader && (
        <AuthCardHeader
          title={pickCopy(branding.copy.verifyEmailTitle, t.callbackTitle)}
          description={pickCopy(branding.copy.verifyEmailSubtitle)}
          slot={slot}
        />
      )}
      <CardContent className={slot("content")} style={hideHeader ? { paddingTop: "1.5rem" } : undefined}>
        {state === "verifying" && (
          <div role="status" className={slot("notice")} style={alertInfoStyle}>
            {t.callbackVerifying}
          </div>
        )}
        {state === "success" && (
          <div role="status" className={slot("notice")} style={alertInfoStyle}>
            {t.callbackSuccess}
          </div>
        )}
        {state === "error" && (
          <div role="alert" className={slot("error")} style={alertErrorStyle}>
            {errorMessage || t.callbackError}
          </div>
        )}
      </CardContent>
      {onBackToSignIn && (
        <CardFooter className={slot("footer")} style={{ marginTop: "1rem", justifyContent: "center" }}>
          <button
            type="button"
            onClick={onBackToSignIn}
            style={{ border: "none", background: "none", cursor: "pointer", fontSize: "0.8125rem", color: "var(--primary, #0F766E)" }}
          >
            {localization.signIn.backToSignIn}
          </button>
        </CardFooter>
      )}
    </Card>
  );
}

import { useMemo, useState, type FormEvent } from "react";
import { AuthView, useBandAuth, useLocalization } from "@band-auth/react";
import { Button, Card, CardContent, CardHeader, Input, Label } from "@idp/ui";
import { AlertCircle, CheckCircle2, Mail } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { useBranding } from "@/lib/branding";
import { isReservedSyntheticEmail, translateAuthErrorCode } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户邮箱验证页：携带 token 时复用 @band-auth/react <AuthView view="callback" />，并支持未收到邮件时重发验证。
 */
export default function VerifyEmailPage() {
  const { client } = useBandAuth();
  const branding = useBranding();
  const { locale, localization } = useLocalization();
  const pageTitle = branding.copy.verifyEmailTitle?.trim() || localization.auth.callbackTitle;
  const pageSubtitle = branding.copy.verifyEmailSubtitle?.trim() || null;
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const token = params.get("token")?.trim() ?? "";
  const urlError = params.get("error");
  const verifiedFlag = params.get("verified") === "1" && !urlError;

  const [resendEmail, setResendEmail] = useState(params.get("email")?.trim() ?? "");
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState("");
  const [resendError, setResendError] = useState("");

  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);

  async function handleResendSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resending) return;
    const clean = resendEmail.trim();
    if (!clean) {
      setResendError(localization.signIn.invalidEmailError);
      return;
    }
    if (isReservedSyntheticEmail(clean)) {
      setResendError(localization.auth.verifyEmailReservedError);
      return;
    }
    setResending(true);
    setResendError("");
    setResendSuccess("");
    try {
      await client.resendVerificationEmail({ email: clean });
      setResendSuccess(localization.signUp.resendSuccess);
    } catch (err) {
      setResendError(err instanceof Error ? err.message : localization.signUp.resendError);
    } finally {
      setResending(false);
    }
  }

  if (token && !urlError && !verifiedFlag) {
    return (
      <AuthShell title={pageTitle} subtitle={pageSubtitle}>
        <div className="space-y-3">
          <AuthView
            view="callback"
            hideHeader
            token={token}
            onViewChange={(nextView) => {
              if (nextView === "sign-in") safeNavigate(loginUrl);
            }}
          />
          <Button className="min-h-11 w-full sm:min-h-9" onClick={() => safeNavigate(loginUrl)}>
            {localization.signIn.backToSignIn}
          </Button>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={pageTitle} subtitle={pageSubtitle}>
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">
            {verifiedFlag
              ? localization.auth.callbackSuccess
              : urlError
                ? localization.auth.callbackError
                : localization.signUp.resendButton}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {verifiedFlag && (
            <div className="flex items-start gap-2.5 rounded-[6px] border border-[var(--status-success)]/30 bg-[var(--status-success-soft)] px-3 py-3 text-xs leading-relaxed text-[var(--status-success)]">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>{localization.auth.callbackSuccess}</span>
            </div>
          )}

          {urlError && (
            <div
              role="alert"
              aria-live="polite"
              className="flex items-start gap-2 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-2.5 text-xs text-[var(--status-danger)]"
            >
              <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>
                {translateAuthErrorCode(urlError, localization.auth.callbackError, locale)}
              </span>
            </div>
          )}

          {!verifiedFlag && !urlError && (
            <div className="flex items-start gap-2.5 rounded-md border border-border bg-[var(--surface-header)] px-3 py-3 text-xs leading-relaxed text-muted-foreground">
              <Mail className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
              <span>{localization.auth.verifyEmailResendInstruction}</span>
            </div>
          )}

          {!verifiedFlag && (
            <form className="space-y-3 border-t border-border pt-3" onSubmit={handleResendSubmit}>
              <div className="space-y-1.5">
                <Label htmlFor="resend-verify-email">{localization.signUp.resendButton}</Label>
                <Input
                  id="resend-verify-email"
                  type="email"
                  placeholder={localization.signUp.emailPlaceholder}
                  required
                  value={resendEmail}
                  disabled={resending}
                  onChange={(e) => setResendEmail(e.target.value)}
                />
              </div>

              {resendSuccess && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-[6px] border border-[var(--status-success)]/30 bg-[var(--status-success-soft)] px-3 py-2 text-xs text-[var(--status-success)]"
                >
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{resendSuccess}</span>
                </div>
              )}

              {resendError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-2 text-xs text-[var(--status-danger)]"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{resendError}</span>
                </div>
              )}

              <Button type="submit" variant="outline" className="min-h-11 w-full sm:min-h-9" disabled={resending}>
                {resending ? localization.signUp.resendingButton : localization.signUp.resendButton}
              </Button>
            </form>
          )}

          <Button className="min-h-11 w-full sm:min-h-9" onClick={() => safeNavigate(loginUrl)}>
            {localization.signIn.backToSignIn}
          </Button>
        </CardContent>
      </Card>
    </AuthShell>
  );
}

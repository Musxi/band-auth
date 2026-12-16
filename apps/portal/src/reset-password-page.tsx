import { useMemo, useState } from "react";
import { AuthView, useLocalization } from "@band-auth/react";
import { Button } from "@idp/ui";
import { AlertCircle } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { useBranding } from "@/lib/branding";
import { translateAuthErrorCode } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户重置密码页：复用 @band-auth/react <AuthView view="reset-password" />，保留 URL error/token 校验提示。
 */
export default function ResetPasswordPage() {
  const branding = useBranding();
  const { locale, localization } = useLocalization();
  const pageTitle = branding.copy.resetPasswordTitle?.trim() || localization.auth.resetPasswordTitle;
  const pageSubtitle =
    branding.copy.resetPasswordSubtitle?.trim() || localization.auth.resetPasswordSubtitle;
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const token = params.get("token")?.trim() ?? "";
  const urlError = params.get("error");
  const [done, setDone] = useState(false);

  const loginPath = withPortalPrefix(PORTAL_ROUTES.login);
  const forgotPasswordPath = withPortalPrefix(PORTAL_ROUTES.forgotPassword);

  return (
    <AuthShell
      title={pageTitle}
      subtitle={pageSubtitle}
      footer={
        <a href={loginPath} className="underline-offset-4 hover:text-foreground hover:underline">
          {localization.signIn.backToSignIn}
        </a>
      }
    >
      {urlError ? (
        <div className="space-y-3 rounded-[8px] border border-border bg-card p-5">
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-2.5 text-xs text-[var(--status-danger)]"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              {translateAuthErrorCode(urlError, localization.auth.missingTokenError, locale)}
            </span>
          </div>
          <Button className="min-h-11 w-full sm:min-h-9" onClick={() => safeNavigate(forgotPasswordPath)}>
            {localization.auth.sendResetLink}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <AuthView
            view="reset-password"
            hideHeader
            token={token}
            onSuccess={() => setDone(true)}
            onViewChange={(nextView) => {
              if (nextView === "sign-in") safeNavigate(loginPath);
            }}
          />
          {(!token || done) && (
            <Button
              className="min-h-11 w-full sm:min-h-9"
              onClick={() => safeNavigate(done ? loginPath : forgotPasswordPath)}
            >
              {done ? localization.signIn.backToSignIn : localization.auth.sendResetLink}
            </Button>
          )}
        </div>
      )}
    </AuthShell>
  );
}

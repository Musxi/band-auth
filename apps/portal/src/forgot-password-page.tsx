import { AuthView, useLocalization } from "@band-auth/react";
import { AuthShell } from "@/components/auth-shell";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户找回密码页：复用 @band-auth/react <AuthView view="forgot-password" />。
 */
export default function ForgotPasswordPage() {
  const branding = useBranding();
  const { localization } = useLocalization();
  const pageTitle = branding.copy.forgotPasswordTitle?.trim() || localization.auth.forgotPasswordTitle;
  const pageSubtitle =
    branding.copy.forgotPasswordSubtitle?.trim() || localization.auth.forgotPasswordSubtitle;
  const searchSuffix = typeof window !== "undefined" ? window.location.search : "";
  const loginUrl = `${withPortalPrefix(PORTAL_ROUTES.login)}${searchSuffix}`;
  const resetPasswordUrl = `${typeof window !== "undefined" ? window.location.origin : ""}${withPortalPrefix(PORTAL_ROUTES.resetPassword)}`;

  return (
    <AuthShell title={pageTitle} subtitle={pageSubtitle}>
      <AuthView
        view="forgot-password"
        hideHeader
        redirectTo={resetPasswordUrl}
        onViewChange={(nextView) => {
          if (nextView === "sign-in") safeNavigate(loginUrl);
        }}
      />
    </AuthShell>
  );
}

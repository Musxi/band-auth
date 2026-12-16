import { AuthView, formatMessage, useLocalization } from "@band-auth/react";
import { AuthShell } from "@/components/auth-shell";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户账号注册页：复用 @band-auth/react <AuthView view="sign-up" />，保留白标标题与受邀闭环控制。
 */
export default function SignUpPage() {
  const branding = useBranding();
  const { localization } = useLocalization();
  const searchSuffix = typeof window !== "undefined" ? window.location.search : "";
  const loginUrl = `${withPortalPrefix(PORTAL_ROUTES.login)}${searchSuffix}`;
  const verifyCallbackUrl = `${typeof window !== "undefined" ? window.location.origin : ""}${withPortalPrefix(PORTAL_ROUTES.verifyEmail)}?verified=1`;

  const signUpTitle =
    branding.copy.signUpTitle?.trim() ||
    formatMessage(localization.signUp.title, { brandName: branding.brandName });
  const signUpSubtitle =
    branding.copy.signUpSubtitle?.trim() ||
    formatMessage(localization.signUp.subtitle, { brandName: branding.brandName });

  return (
    <AuthShell title={signUpTitle} subtitle={signUpSubtitle}>
      <AuthView
        view="sign-up"
        hideHeader
        callbackURL={verifyCallbackUrl}
        signInUrl={loginUrl}
        allowSignup={branding.loaded ? branding.signupEnabled : undefined}
        onViewChange={(nextView) => {
          if (nextView === "sign-in") safeNavigate(loginUrl);
        }}
      />
    </AuthShell>
  );
}

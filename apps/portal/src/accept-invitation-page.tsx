import { AcceptInvitation } from "@band-auth/react";
import { AuthShell } from "@/components/auth-shell";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { usePortalI18n } from "@/lib/use-portal-i18n";

/**
 * 组织邀请确认页（/accept-invitation?id=... 或 /t/:tenant/accept-invitation?id=...）。
 */
export default function AcceptInvitationPage() {
  const { t } = usePortalI18n();
  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const organizationUrl = withPortalPrefix("/organization");
  const homeUrl = withPortalPrefix("/");

  return (
    <AuthShell
      title={t.acceptInvitation.title}
      pageTitle={t.acceptInvitation.pageTitle}
      footer={
        <a href={homeUrl} className="underline-offset-4 hover:text-foreground hover:underline">
          {t.common.returnToAccountHome}
        </a>
      }
    >
      <AcceptInvitation
        signInUrl={loginUrl}
        redirectTo={organizationUrl}
        onSignInClick={(returnUrl) => {
          const sep = loginUrl.includes("?") ? "&" : "?";
          safeNavigate(`${loginUrl}${sep}return_to=${encodeURIComponent(returnUrl)}`);
        }}
        onAccepted={() => {
          safeNavigate(organizationUrl);
        }}
        onRejected={() => {
          safeNavigate(homeUrl);
        }}
        onReturnClick={() => {
          safeNavigate(homeUrl);
        }}
      />
    </AuthShell>
  );
}

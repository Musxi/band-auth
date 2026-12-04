import { AcceptInvitation } from "@band-auth/react";
import { Building2 } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 组织邀请确认页（/accept-invitation?id=... 或 /t/:tenant/accept-invitation?id=...）。
 */
export default function AcceptInvitationPage() {
  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const organizationUrl = withPortalPrefix("/organization");
  const homeUrl = withPortalPrefix("/");

  return (
    <AuthShell
      title="组织邀请确认"
      pageTitle="接受组织邀请"
      icon={<Building2 className="size-5" aria-hidden="true" />}
      footer={
        <a href={homeUrl} className="underline-offset-4 hover:text-foreground hover:underline">
          返回账号首页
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

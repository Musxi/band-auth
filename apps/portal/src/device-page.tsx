import { DeviceApproval } from "@band-auth/react";
import { AuthShell } from "@/components/auth-shell";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { usePortalI18n } from "@/lib/use-portal-i18n";

/**
 * OAuth 2.0 / RFC 8628 设备码授权页（/device 与 /t/:tenant/device）。
 */
export default function DevicePage() {
  const { t, sdk } = usePortalI18n();
  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const homeUrl = withPortalPrefix("/");

  return (
    <AuthShell
      title={sdk.device.title}
      pageTitle={t.device.pageTitle}
      footer={
        <a href={homeUrl} className="underline-offset-4 hover:text-foreground hover:underline">
          {t.common.returnToAccountHome}
        </a>
      }
    >
      <DeviceApproval
        signInUrl={loginUrl}
        redirectTo={homeUrl}
        onSignInClick={(returnUrl) => {
          const sep = loginUrl.includes("?") ? "&" : "?";
          safeNavigate(`${loginUrl}${sep}return_to=${encodeURIComponent(returnUrl)}`);
        }}
        onReturnClick={() => safeNavigate(homeUrl)}
      />
    </AuthShell>
  );
}

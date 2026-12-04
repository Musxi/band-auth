import { DeviceApproval } from "@band-auth/react";
import { Laptop } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * OAuth 2.0 / RFC 8628 设备码授权页（/device 与 /t/:tenant/device）。
 */
export default function DevicePage() {
  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const homeUrl = withPortalPrefix("/");

  return (
    <AuthShell
      title="设备授权确认"
      pageTitle="设备授权"
      icon={<Laptop className="size-5" aria-hidden="true" />}
      footer={
        <a href={homeUrl} className="underline-offset-4 hover:text-foreground hover:underline">
          返回账号首页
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

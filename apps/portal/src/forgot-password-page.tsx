import { AuthView } from "@band-auth/react";
import { AuthShell } from "@/components/auth-shell";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户找回密码页：复用 @band-auth/react <AuthView view="forgot-password" />。
 */
export default function ForgotPasswordPage() {
  const searchSuffix = typeof window !== "undefined" ? window.location.search : "";
  const loginUrl = `${withPortalPrefix(PORTAL_ROUTES.login)}${searchSuffix}`;
  const resetPasswordUrl = `${typeof window !== "undefined" ? window.location.origin : ""}${withPortalPrefix(PORTAL_ROUTES.resetPassword)}`;

  return (
    <AuthShell
      title="找回密码"
      footer={
        <a href={loginUrl} className="underline-offset-4 hover:text-foreground hover:underline">
          返回登录页
        </a>
      }
    >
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

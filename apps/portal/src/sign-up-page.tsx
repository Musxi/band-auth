import { AuthView } from "@band-auth/react";
import { UserPlus } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户账号注册页：复用 @band-auth/react <AuthView view="sign-up" />，保留白标标题与受邀闭环控制。
 */
export default function SignUpPage() {
  const branding = useBranding();
  const searchSuffix = typeof window !== "undefined" ? window.location.search : "";
  const loginUrl = `${withPortalPrefix(PORTAL_ROUTES.login)}${searchSuffix}`;
  const verifyCallbackUrl = `${typeof window !== "undefined" ? window.location.origin : ""}${withPortalPrefix(PORTAL_ROUTES.verifyEmail)}?verified=1`;

  const signUpTitle = branding.copy.signUpTitle?.trim() || `注册 ${branding.brandName} 账号`;
  const signUpSubtitle =
    branding.copy.signUpSubtitle?.trim() ||
    (branding.hidePlatformBrand
      ? `创建 ${branding.brandName} 账号以继续访问服务`
      : `一个 ${branding.brandName} 账号可安全访问当前用户池内的全部应用`);

  return (
    <AuthShell
      title={signUpTitle}
      pageTitle="注册账号"
      subtitle={signUpSubtitle}
      icon={<UserPlus className="size-5" aria-hidden="true" />}
      footer={
        <p>
          已有账号？{" "}
          <a
            href={loginUrl}
            className="underline underline-offset-4 hover:text-foreground"
          >
            立即登录
          </a>
        </p>
      }
    >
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

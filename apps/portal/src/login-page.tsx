import { useEffect, useMemo, useState } from "react";
import { AuthView, useBandAuth, useSession } from "@band-auth/react";
import { AlertCircle } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { PortalBrandLoader } from "@/components/portal-brand-loader";
import { resolveAuthenticatedLandingUrl } from "@/lib/admin-access";
import { resolvePostLoginUrl } from "@/lib/auth-api";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户统一登录页：
 * 保持白标壳层（AuthShell + BrandingProvider + 协议页脚），内部完整复用 @band-auth/react 的 <AuthView />
 * 覆盖多 tab 登录、企业 SSO 探测、Turnstile、One Tap、匿名试用、上次登录方式、Passkey 与 2FA。
 */
export default function LoginPage() {
  const branding = useBranding();
  const auth = useBandAuth();
  const {
    loginMethods,
    loginMethodsLoaded,
    brandingError,
    loginMethodsError,
    refreshBranding,
    refreshLoginMethods,
  } = auth;
  const { loaded, isAuthenticated } = useSession();
  const [showTerms, setShowTerms] = useState(false);

  const searchParams = useMemo(
    () => (typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null),
    [],
  );
  const oauthQuery = searchParams?.get("oauth_query")?.trim() || undefined;
  const errParam = searchParams?.get("error");
  const isOAuthFlow = Boolean(
    oauthQuery || (searchParams?.has("client_id") && searchParams?.has("redirect_uri")),
  );
  const hasExplicitReturn = Boolean(
    searchParams?.get("return_to") || searchParams?.get("redirect"),
  );
  const forceLogin =
    searchParams?.get("prompt") === "login" ||
    searchParams?.get("switch") === "1" ||
    Boolean(errParam);
  const shouldAutoRedirectAuthenticated = loaded && isAuthenticated && !isOAuthFlow && !forceLogin;

  useEffect(() => {
    if (!shouldAutoRedirectAuthenticated) return;
    if (hasExplicitReturn) {
      safeNavigate(resolvePostLoginUrl());
      return;
    }
    if (!branding.loaded) return;

    let cancelled = false;
    void (async () => {
      const landing = await resolveAuthenticatedLandingUrl(branding.hidePlatformBrand);
      if (!cancelled) {
        window.location.replace(landing);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    shouldAutoRedirectAuthenticated,
    hasExplicitReturn,
    branding.loaded,
    branding.hidePlatformBrand,
  ]);

  if (shouldAutoRedirectAuthenticated) {
    return (
      <main className="min-h-svh bg-background">
        <PortalBrandLoader label="正在跳转" />
      </main>
    );
  }

  const resolvedLoginMethodsLoaded = loginMethodsLoaded ?? Boolean(loginMethods);
  const servicesPending = !branding.loaded || !resolvedLoginMethodsLoaded;
  const servicesUnavailable =
    (Boolean(brandingError) && !branding.data) || !loginMethods;
  const retryPortalResources = () => {
    if (!branding.loaded || brandingError) void refreshBranding();
    if (!resolvedLoginMethodsLoaded || loginMethodsError || !loginMethods) {
      void refreshLoginMethods();
    }
  };

  if (servicesPending) {
    return (
      <main className="min-h-svh bg-background">
        <PortalBrandLoader onRetry={retryPortalResources} />
      </main>
    );
  }
  if (servicesUnavailable) {
    return (
      <main className="min-h-svh bg-background">
        <div
          role="alert"
          data-portal-login-error=""
          className="mx-auto flex min-h-svh w-full max-w-md flex-col items-center justify-center gap-4 px-4 text-center"
        >
          <p className="text-sm leading-relaxed text-muted-foreground">
            {auth.localization.common.loadingFailedMessage}
          </p>
          <button
            type="button"
            onClick={retryPortalResources}
            className="inline-flex min-h-9 items-center justify-center rounded-[8px] border border-border bg-card px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted"
          >
            {auth.localization.common.loadingRetry}
          </button>
        </div>
      </main>
    );
  }
  const linkConflictMessage =
    errParam === "account_not_linked"
      ? "检测到该邮箱已注册账号，为保护账号安全平台已拒绝自动合并。请先使用原登录方式登录后，再前往账号中心关联绑定。"
      : "";

  const searchSuffix = typeof window !== "undefined" ? window.location.search : "";
  const signUpUrl = `${withPortalPrefix(PORTAL_ROUTES.signUp)}${searchSuffix}`;
  const forgotPasswordUrl = `${withPortalPrefix(PORTAL_ROUTES.forgotPassword)}${searchSuffix}`;

  const brandName =
    branding.data?.branding.brandName?.trim() ||
    (branding.hidePlatformBrand
      ? branding.brandName
      : loginMethods?.appName || branding.brandName);
  const resolvedTitle = branding.copy.loginTitle?.trim() || `登录 ${brandName}`;
  const resolvedSubtitle = loginMethods?.siteName
    ? `正在前往：${loginMethods.siteName}`
    : branding.copy.loginSubtitle?.trim() || undefined;
  const termsUrl = branding.legalLinks.termsUrl;
  const privacyUrl = branding.legalLinks.privacyUrl;

  return (
    <AuthShell
      title={resolvedTitle}
      pageTitle="登录"
      subtitle={resolvedSubtitle}
      footer={
        <div className="space-y-2">
          {branding.copy.footerText && (
            <p className="text-xs text-muted-foreground">{branding.copy.footerText}</p>
          )}
          <p>
            继续登录即代表你知晓并同意{" "}
            {termsUrl || privacyUrl ? (
              <>
                {termsUrl && (
                  <a
                    href={termsUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-foreground"
                  >
                    服务条款
                  </a>
                )}
                {termsUrl && privacyUrl && " · "}
                {privacyUrl && (
                  <a
                    href={privacyUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-foreground"
                  >
                    隐私政策
                  </a>
                )}
              </>
            ) : (
              <button
                type="button"
                aria-expanded={showTerms}
                onClick={() => setShowTerms((v) => !v)}
                className="inline-flex min-h-6 items-center underline underline-offset-4 hover:text-foreground"
              >
                服务说明与隐私原则
              </button>
            )}
          </p>
          {showTerms && !termsUrl && !privacyUrl && (
            <div className="rounded-[8px] border border-border bg-card p-3 text-left text-xs leading-relaxed text-muted-foreground">
              {brandName} 仅提供账号认证服务，向已授权站点提供最小身份标识与必要用户信息，不存储或共享第三方站点业务数据。
            </div>
          )}
        </div>
      }
    >
      {linkConflictMessage && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-2.5 text-xs text-[var(--status-danger)]"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{linkConflictMessage}</span>
        </div>
      )}

      <AuthView
        view="sign-in"
        hideHeader
        hideLegalLinks
        oauthQuery={oauthQuery}
        callbackURL={resolvePostLoginUrl()}
        signUpUrl={signUpUrl}
        forgotPasswordUrl={forgotPasswordUrl}
        onViewChange={(nextView) => {
          if (nextView === "sign-up") safeNavigate(signUpUrl);
          else if (nextView === "forgot-password") safeNavigate(forgotPasswordUrl);
        }}
        onSuccess={(payload) => {
          const redirectUrl = "redirectUrl" in payload ? payload.redirectUrl : undefined;
          if (redirectUrl && safeNavigate(redirectUrl)) return;
          // 已刷新的会话由上方 effect 统一跳转，避免并发请求管理权限并重复导航。
          if (!isOAuthFlow && !forceLogin && "session" in payload && payload.session?.user?.id) return;
          if (isOAuthFlow || hasExplicitReturn) {
            safeNavigate(resolvePostLoginUrl());
            return;
          }
          void (async () => {
            const landing = await resolveAuthenticatedLandingUrl(branding.hidePlatformBrand);
            window.location.replace(landing);
          })();
        }}
      />
    </AuthShell>
  );
}

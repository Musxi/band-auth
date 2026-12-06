import { useEffect } from "react";
import {
  OrganizationView,
  RedirectToSignIn,
  UserButton,
  useCapabilities,
  useSession,
} from "@band-auth/react";
import { BandAuthMark, Button, StatePanel } from "@idp/ui";
import { Building2, Moon, Sun } from "lucide-react";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { usePortalThemeMode } from "@/lib/theme-mode";

/**
 * 门户组织协同管理页（/organization 与 /t/:tenant/:pool?/organization）：
 * 采用 Precision Modular L1 画布与 54px Sticky Topbar，支持宽屏组织管理与暗黑模式切换。
 */
export default function OrganizationPage() {
  const branding = useBranding();
  const { loaded, isAuthenticated } = useSession();
  const capabilities = useCapabilities();
  const { isDark, toggle: handleToggleTheme } = usePortalThemeMode(
    branding.data?.branding.darkMode,
  );

  useEffect(() => {
    document.title = `组织管理 · ${branding.brandName}`;
  }, [branding.brandName]);

  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const accountUrl = withPortalPrefix(PORTAL_ROUTES.account);

  if (loaded && !isAuthenticated) {
    return (
      <RedirectToSignIn
        signInUrl={loginUrl}
        redirectTo={typeof window !== "undefined" ? window.location.href : withPortalPrefix("/organization")}
      />
    );
  }

  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      <header className="sticky top-0 z-30 flex h-[54px] shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          {branding.logoUrl ? (
            <img
              src={branding.logoUrl}
              alt={branding.brandName}
              className="h-7 max-w-[120px] shrink-0 object-contain"
            />
          ) : (
            <BandAuthMark size={30} />
          )}
          <div className="min-w-0">
            <h1 className="flex items-center gap-1.5 truncate text-sm font-semibold tracking-tight text-foreground sm:text-base">
              <Building2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">组织管理</span>
            </h1>
            <p className="hidden truncate text-xs text-muted-foreground sm:block">
              {branding.brandName}
              {branding.subtitleHost ? ` · ${branding.subtitleHost}` : ""}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Button variant="outline" size="sm" onClick={() => safeNavigate(accountUrl)}>
            账号中心
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-9 sm:size-8"
            aria-label={isDark ? "深色模式（点击切换浅色）" : "浅色模式（点击切换深色）"}
            title={isDark ? "深色模式（点击切换浅色）" : "浅色模式（点击切换深色）"}
            onClick={handleToggleTheme}
          >
            {isDark ? (
              <Moon className="size-4" aria-hidden="true" />
            ) : (
              <Sun className="size-4" aria-hidden="true" />
            )}
          </Button>
          <UserButton
            showEmail={false}
            accountUrl={accountUrl}
            signInUrl={loginUrl}
            onProfileClick={() => {
              safeNavigate(accountUrl);
            }}
            onSignInClick={() => {
              safeNavigate(loginUrl);
            }}
            onSignOut={() => {
              safeNavigate(loginUrl);
            }}
            onAddAccountClick={() => {
              safeNavigate(loginUrl);
            }}
          />
        </div>
      </header>

      <main
        id="main-content"
        className="mx-auto w-full max-w-[1360px] min-w-0 flex-1 p-4 sm:p-6 lg:p-8"
      >
        {!loaded ? (
          <StatePanel mode="loading" skeletonRows={4} />
        ) : capabilities.loaded && !capabilities.organization ? (
          <StatePanel
            mode="empty"
            title="未开启组织管理功能"
            description="当前用户池未启用组织协同（organization）能力，如需使用请联系租户管理员。"
            actionLabel="返回账号中心"
            onAction={() => safeNavigate(accountUrl)}
          />
        ) : (
          <OrganizationView
            onDeleteSuccess={() => {
              safeNavigate(withPortalPrefix("/organization"));
            }}
            onLeaveSuccess={() => {
              safeNavigate(withPortalPrefix("/organization"));
            }}
          />
        )}
      </main>
    </div>
  );
}

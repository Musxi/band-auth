import { useEffect } from "react";
import {
  OrganizationView,
  RedirectToSignIn,
  UserButton,
  useCapabilities,
  useSession,
} from "@band-auth/react";
import { Button, StatePanel } from "@idp/ui";
import { PortalBrandLoader } from "@/components/portal-brand-loader";
import { PortalBrandBadge } from "@/lib/branding";
import { Building2, Moon, Sun } from "lucide-react";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { usePortalThemeMode } from "@/lib/theme-mode";
import { usePortalI18n } from "@/lib/use-portal-i18n";

/**
 * 门户组织协同管理页（/organization 与 /t/:tenant/:pool?/organization）：
 * 采用 Precision Modular L1 画布与 54px Sticky Topbar，支持宽屏组织管理与暗黑模式切换。
 */
export default function OrganizationPage() {
  const branding = useBranding();
  const { t, sdk } = usePortalI18n();
  const { loaded, isAuthenticated } = useSession();
  const capabilities = useCapabilities();
  const { isDark, toggle: handleToggleTheme } = usePortalThemeMode(
    branding.data?.branding.darkMode,
  );

  useEffect(() => {
    document.title = `${sdk.organization.title} · ${branding.brandName}`;
  }, [branding.brandName, sdk.organization.title]);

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
          <PortalBrandBadge size={30} />
          <div className="min-w-0">
            <h1 className="flex items-center gap-1.5 truncate text-sm font-semibold tracking-tight text-foreground sm:text-base">
              <Building2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <span className="truncate">{sdk.organization.title}</span>
            </h1>
            <p className="hidden truncate text-xs text-muted-foreground sm:block">
              {branding.brandName}
              {branding.subtitleHost ? ` · ${branding.subtitleHost}` : ""}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <Button variant="outline" size="sm" onClick={() => safeNavigate(accountUrl)}>
            {t.common.accountCenterButton}
          </Button>
          <Button
            variant="outline"
            size="icon"
            className="size-9 sm:size-8"
            aria-label={isDark ? t.shell.darkModeSwitchToLight : t.shell.lightModeSwitchToDark}
            title={isDark ? t.shell.darkModeSwitchToLight : t.shell.lightModeSwitchToDark}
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
          <PortalBrandLoader className="min-h-[60svh]" />
        ) : capabilities.loaded && !capabilities.organization ? (
          <StatePanel
            mode="empty"
            title={t.accountCenter.orgDisabledTitle}
            description={t.accountCenter.orgDisabledDescription}
            actionLabel={t.common.backToAccountCenter}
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

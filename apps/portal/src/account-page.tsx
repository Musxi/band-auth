import { useEffect, useState } from "react";
import {
  AccountView,
  RedirectToSignIn,
  UserButton,
  useCapabilities,
  useSession,
} from "@band-auth/react";
import { Button, StatePanel } from "@idp/ui";
import { Building2, LayoutDashboard, Loader2, LogOut, ShieldCheck } from "lucide-react";
import {
  fetchHasAdminAccess,
  isPlatformPortalEntry,
  resolveAdminConsoleUrl,
} from "@/lib/admin-access";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户账号自助中心：复用 @band-auth/react <AccountView /> 全套卡片（个人资料、头像、邮箱、手机、密码、2FA、Passkey、社交关联、会话、授权应用、API Key 与账号注销）。
 */
export default function AccountPage() {
  const branding = useBranding();
  const { loaded, isAuthenticated, user, signOut } = useSession();
  const capabilities = useCapabilities();
  const [hasAdminAccess, setHasAdminAccess] = useState(false);

  useEffect(() => {
    document.title = `账号自助中心 · ${branding.brandName}`;
  }, [branding.brandName]);

  useEffect(() => {
    if (!loaded || !isAuthenticated || !branding.loaded || !isPlatformPortalEntry(branding.hidePlatformBrand)) {
      setHasAdminAccess(false);
      return;
    }
    let cancelled = false;
    void fetchHasAdminAccess().then((ok) => {
      if (!cancelled) setHasAdminAccess(ok);
    });
    return () => {
      cancelled = true;
    };
  }, [loaded, isAuthenticated, branding.loaded, branding.hidePlatformBrand]);

  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const accountUrl = withPortalPrefix(PORTAL_ROUTES.account);
  const organizationUrl = withPortalPrefix("/organization");
  const defaultTab =
    typeof window !== "undefined" && window.location.hash === "#deletion"
      ? "danger"
      : "profile";

  if (!loaded) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label="正在加载" />
      </main>
    );
  }

  if (!isAuthenticated) {
    return <RedirectToSignIn signInUrl={loginUrl} redirectTo={accountUrl} />;
  }

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-6 sm:py-8">
      <div className="mx-auto w-full max-w-4xl min-w-0 space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            {branding.logoUrl ? (
              <img
                src={branding.logoUrl}
                alt={branding.brandName}
                className="h-9 max-w-[120px] shrink-0 object-contain"
              />
            ) : (
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
                <ShieldCheck className="size-5" aria-hidden="true" />
              </div>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-base font-semibold tracking-tight">账号自助中心</h1>
              <p className="truncate text-xs text-muted-foreground">
                {user?.name || `${branding.brandName} 账号`}
                {user?.email ? ` · ${user.email}` : branding.subtitleHost ? ` · ${branding.subtitleHost}` : ""}
              </p>
            </div>
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
            {hasAdminAccess && (
              <Button size="sm" onClick={() => safeNavigate(resolveAdminConsoleUrl())}>
                <LayoutDashboard className="mr-1.5 size-3.5" aria-hidden="true" />
                管理控制台
              </Button>
            )}
            {capabilities.organization && (
              <Button variant="outline" size="sm" onClick={() => safeNavigate(organizationUrl)}>
                <Building2 className="mr-1.5 size-3.5" aria-hidden="true" />
                组织管理
              </Button>
            )}
            <UserButton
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
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void signOut().then(() => {
                  safeNavigate(loginUrl);
                })
              }
            >
              <LogOut className="mr-1.5 size-3.5" aria-hidden="true" />
              退出登录
            </Button>
          </div>
        </header>

        {!loaded ? (
          <StatePanel mode="loading" skeletonRows={4} />
        ) : (
          <AccountView defaultView={defaultTab} upgradeUrl={loginUrl} />
        )}
      </div>
    </main>
  );
}

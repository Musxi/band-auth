import { useCallback, useEffect, useState } from "react";
import {
  AccountView,
  RedirectToSignIn,
  UserButton,
  useCapabilities,
  useSession,
  type AccountViewTab,
} from "@band-auth/react";
import { AppShell, AppShellSkeleton, AppTopbar, Button } from "@idp/ui";
import { Building2, LayoutDashboard, LogOut, Moon, Sun } from "lucide-react";
import { ACCOUNT_NAV_ITEMS, AccountSidebar } from "@/components/account-sidebar";
import {
  fetchHasAdminAccess,
  isPlatformPortalEntry,
  resolveAdminConsoleUrl,
} from "@/lib/admin-access";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { usePortalThemeMode } from "@/lib/theme-mode";

const TAB_HASH_MAP: Record<AccountViewTab, string> = {
  profile: "",
  security: "#security",
  sessions: "#sessions",
  "api-keys": "#api-keys",
  danger: "#deletion",
};

function resolveAccountTabFromHash(rawHash: string): AccountViewTab {
  const hash = rawHash.trim().toLowerCase();
  if (hash === "#security") return "security";
  if (hash === "#deletion" || hash === "#danger") return "danger";
  if (hash === "#sessions") return "sessions";
  if (hash === "#api-keys") return "api-keys";
  return "profile";
}

/**
 * 门户账号自助中心：接入 @idp/ui 共享 AppShell（236px 固定侧栏 + 54px Sticky Topbar + 宽屏双栏工作区）。
 */
export default function AccountPage() {
  const branding = useBranding();
  const { loaded, isAuthenticated, user, signOut } = useSession();
  const capabilities = useCapabilities();
  const [hasAdminAccess, setHasAdminAccess] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const { isDark, toggle: handleToggleTheme } = usePortalThemeMode(
    branding.data?.branding.darkMode,
  );
  const [activeTab, setActiveTab] = useState<AccountViewTab>(() =>
    typeof window !== "undefined" ? resolveAccountTabFromHash(window.location.hash) : "profile",
  );

  useEffect(() => {
    document.title = `账号自助中心 · ${branding.brandName}`;
  }, [branding.brandName]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const handleHashChange = () => {
      setActiveTab(resolveAccountTabFromHash(window.location.hash));
    };
    window.addEventListener("hashchange", handleHashChange);
    return () => {
      window.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  useEffect(() => {
    if (
      !loaded ||
      !isAuthenticated ||
      !branding.loaded ||
      !isPlatformPortalEntry(branding.hidePlatformBrand)
    ) {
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

  const handleViewChange = useCallback((nextTab: AccountViewTab) => {
    setActiveTab(nextTab);
    if (typeof window === "undefined") return;
    const nextHash = TAB_HASH_MAP[nextTab];
    const nextUrl = `${window.location.pathname}${window.location.search}${nextHash}`;
    window.history.replaceState(null, "", nextUrl);
  }, []);

  if (!loaded) {
    return (
      <main className="min-h-svh bg-background">
        <AppShellSkeleton
          label={branding.loading.message?.trim() || "正在确认登录状态…"}
          showTopProgress={branding.loading.showTopProgress}
          onRetry={() => {
            if (typeof window !== "undefined") window.location.reload();
          }}
          directLoginHref={loginUrl}
        />
      </main>
    );
  }

  if (!isAuthenticated) {
    return <RedirectToSignIn signInUrl={loginUrl} redirectTo={accountUrl} />;
  }

  const activeNavLabel =
    ACCOUNT_NAV_ITEMS.find((item) => item.id === activeTab)?.label ?? "个人资料";

  return (
    <AppShell
      mobileOpen={mobileNavOpen}
      onMobileOpenChange={setMobileNavOpen}
      mobileDrawerTitle="账户导航菜单"
      mobileDrawerDescription="切换账号自助中心功能模块"
      mainId="main-content"
      mainClassName="max-w-[1360px] bg-background lg:p-8"
      sidebar={
        <AccountSidebar
          activeTab={activeTab}
          showApiKeys={capabilities.apiKey}
          brandName={branding.brandName}
          logoUrl={branding.logoUrl}
          subtitleHost={branding.subtitleHost}
          userName={user?.name}
          userEmail={user?.email}
          userId={user?.id}
          hasAdminAccess={hasAdminAccess}
          showOrganization={capabilities.organization}
          onSelectTab={handleViewChange}
          onNavigateAdmin={() => safeNavigate(resolveAdminConsoleUrl())}
          onNavigateOrganization={() => safeNavigate(organizationUrl)}
        />
      }
      topbar={
        <AppTopbar
          mobileMenuLabel="打开导航菜单"
          left={
            <nav aria-label="当前位置" className="flex min-w-0 items-center gap-1.5 text-sm">
              <span className="truncate font-semibold tracking-tight text-foreground">
                账号与安全中心
              </span>
              <span aria-hidden="true" className="hidden text-muted-foreground sm:inline">
                /
              </span>
              <span className="hidden truncate text-muted-foreground sm:inline">
                {activeNavLabel}
              </span>
            </nav>
          }
          right={
            <>
              {hasAdminAccess && (
                <Button
                  size="sm"
                  className="hidden sm:inline-flex"
                  onClick={() => safeNavigate(resolveAdminConsoleUrl())}
                >
                  <LayoutDashboard className="mr-1.5 size-3.5" aria-hidden="true" />
                  管理控制台
                </Button>
              )}
              {capabilities.organization && (
                <Button
                  variant="outline"
                  size="sm"
                  className="hidden sm:inline-flex"
                  onClick={() => safeNavigate(organizationUrl)}
                >
                  <Building2 className="mr-1.5 size-3.5" aria-hidden="true" />
                  组织管理
                </Button>
              )}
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
              <Button
                variant="outline"
                size="sm"
                aria-label="退出登录"
                className="h-9 px-2.5 sm:h-8 sm:px-3"
                onClick={() =>
                  void signOut().then(() => {
                    safeNavigate(loginUrl);
                  })
                }
              >
                <LogOut className="size-3.5 sm:mr-1.5" aria-hidden="true" />
                <span className="hidden sm:inline">退出登录</span>
              </Button>
            </>
          }
        />
      }
    >
      <AccountView
        view={activeTab}
        defaultView={activeTab}
        onViewChange={handleViewChange}
        upgradeUrl={loginUrl}
        layout="workspace"
        hideNav
      />
    </AppShell>
  );
}

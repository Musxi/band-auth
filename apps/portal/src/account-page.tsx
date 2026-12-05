import { useEffect, useState } from "react";
import {
  AccountView,
  RedirectToSignIn,
  UserButton,
  useCapabilities,
  useSession,
  type AccountViewTab,
} from "@band-auth/react";
import { BrandPageLoader, Button } from "@idp/ui";
import { Building2, LayoutDashboard, LogOut, ShieldCheck } from "lucide-react";
import {
  fetchHasAdminAccess,
  isPlatformPortalEntry,
  resolveAdminConsoleUrl,
} from "@/lib/admin-access";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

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
 * 门户账号自助中心：复用 @band-auth/react <AccountView /> 全套卡片（个人资料、头像、邮箱、手机、密码、2FA、Passkey、社交关联、会话、授权应用、API Key 与账号注销）。
 */
export default function AccountPage() {
  const branding = useBranding();
  const { loaded, isAuthenticated, user, signOut } = useSession();
  const capabilities = useCapabilities();
  const [hasAdminAccess, setHasAdminAccess] = useState(false);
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

  const handleViewChange = (nextTab: AccountViewTab) => {
    setActiveTab(nextTab);
    if (typeof window === "undefined") return;
    const nextHash = TAB_HASH_MAP[nextTab];
    const nextUrl = `${window.location.pathname}${window.location.search}${nextHash}`;
    window.history.replaceState(null, "", nextUrl);
  };

  if (!loaded) {
    return (
      <main className="min-h-svh bg-background">
        <BrandPageLoader logoUrl={branding.logoUrl} />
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

        <AccountView
          view={activeTab}
          defaultView={activeTab}
          onViewChange={handleViewChange}
          upgradeUrl={loginUrl}
        />
      </div>
    </main>
  );
}

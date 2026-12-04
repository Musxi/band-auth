import {
  AccountSwitcher,
  UserButton,
  useCapabilities,
  useSession,
} from "@band-auth/react";
import { Button, Card, CardContent, CardHeader } from "@idp/ui";
import { Building2 } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户首页：展示当前用户会话状态，复用 @band-auth/react 的 useSession、UserButton 与 AccountSwitcher。
 */
export default function HomePage() {
  const branding = useBranding();
  const { loaded, isAuthenticated, user, signOut } = useSession();
  const capabilities = useCapabilities();

  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const accountUrl = withPortalPrefix(PORTAL_ROUTES.account);
  const organizationUrl = withPortalPrefix("/organization");

  return (
    <AuthShell title={branding.brandName} pageTitle="账号状态">
      <Card>
        <CardHeader className="flex flex-row items-center justify-between pb-2">
          <div className="text-sm font-medium">账号状态</div>
          {isAuthenticated && (
            <UserButton
              accountUrl={accountUrl}
              signInUrl={loginUrl}
              showEmail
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
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          {!loaded ? (
            <p className="text-xs text-muted-foreground">正在检查登录状态…</p>
          ) : isAuthenticated && user ? (
            <>
              <div className="space-y-1 text-sm">
                <div className="font-medium">{user.name || "已登录用户"}</div>
                {user.email && (
                  <div className="text-xs text-muted-foreground">{user.email}</div>
                )}
              </div>
              <div className="space-y-2">
                <Button className="w-full" onClick={() => safeNavigate(accountUrl)}>
                  进入账号自助中心
                </Button>
                {capabilities.organization && (
                  <Button
                    variant="outline"
                    className="w-full"
                    onClick={() => safeNavigate(organizationUrl)}
                  >
                    <Building2 className="mr-1.5 size-3.5" aria-hidden="true" />
                    组织管理
                  </Button>
                )}
                <AccountSwitcher
                  addAccountUrl={loginUrl}
                  onAccountSwitch={() => window.location.reload()}
                  onAddAccount={() => safeNavigate(loginUrl)}
                />
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={() => void signOut()}
                >
                  退出登录
                </Button>
              </div>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">
                当前未登录 {branding.brandName} 账号。
              </p>
              <Button className="w-full" onClick={() => safeNavigate(loginUrl)}>
                前往登录
              </Button>
            </>
          )}
        </CardContent>
      </Card>
    </AuthShell>
  );
}

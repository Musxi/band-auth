import { useEffect } from "react";
import {
  OrganizationView,
  RedirectToSignIn,
  UserButton,
  useCapabilities,
  useSession,
} from "@band-auth/react";
import { Button, StatePanel } from "@idp/ui";
import { Building2, ShieldCheck } from "lucide-react";
import { useBranding } from "@/lib/branding";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 门户组织协同管理页（/organization 与 /t/:tenant/:pool?/organization）：
 * 统一复用 @band-auth/react 的 <OrganizationView />，支持组织切换、成员、邀请、团队、动态角色与组织 API Key。
 */
export default function OrganizationPage() {
  const branding = useBranding();
  const { loaded, isAuthenticated } = useSession();
  const capabilities = useCapabilities();

  useEffect(() => {
    document.title = `组织管理 · ${branding.brandName}`;
  }, [branding.brandName]);

  const loginUrl = withPortalPrefix(PORTAL_ROUTES.login);
  const accountUrl = withPortalPrefix(PORTAL_ROUTES.account);
  const homeUrl = withPortalPrefix("/");

  if (loaded && !isAuthenticated) {
    return (
      <RedirectToSignIn
        signInUrl={loginUrl}
        redirectTo={typeof window !== "undefined" ? window.location.href : withPortalPrefix("/organization")}
      />
    );
  }

  return (
    <main className="min-h-screen bg-muted/30 px-4 py-6 sm:py-8">
      <div className="mx-auto w-full max-w-4xl space-y-5">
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
              <h1 className="flex items-center gap-1.5 truncate text-base font-semibold tracking-tight">
                <Building2 className="size-4 text-muted-foreground" aria-hidden="true" />
                组织管理
              </h1>
              <p className="truncate text-xs text-muted-foreground">
                {branding.brandName}
                {branding.subtitleHost ? ` · ${branding.subtitleHost}` : ""}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => safeNavigate(homeUrl)}>
              返回首页
            </Button>
            <Button variant="outline" size="sm" onClick={() => safeNavigate(accountUrl)}>
              账号中心
            </Button>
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
          </div>
        </header>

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
      </div>
    </main>
  );
}

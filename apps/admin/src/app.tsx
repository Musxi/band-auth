import { Suspense, lazy, useEffect, useMemo, useState } from "react";
import { Eye, ShieldAlert } from "lucide-react";
import { Button, StatePanel } from "@idp/ui";
import { APP_NAME } from "@/lib/app-config";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { CommandMenu } from "@/components/command-menu";
import { AdminSecurityProvider } from "@/components/admin-security-context";
import { TwoFactorDialog } from "@/components/two-factor-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { AuthGate, type AuthState } from "@/components/layout/auth-gate";
import { Sidebar } from "@/components/layout/sidebar";
import { TopBar } from "@/components/layout/top-bar";
import {
  MODULE_SET,
  NAV_ITEMS,
  getWorkspaceViewMeta,
  readInitialModule,
  resolveBasePath,
  resolveVisibleNavItems,
  type ModuleKey,
} from "@/components/layout/nav-config";
import {
  adminApi,
  buildAdminLoginUrl,
  fetchAdminSession,
  fetchImpersonatedBy,
  signOutAdmin,
} from "@/lib/admin-auth";

const OverviewModule = lazy(() =>
  import("@/modules/overview").then((m) => ({ default: m.OverviewModule })),
);
const TenantsModule = lazy(() =>
  import("@/modules/tenants").then((m) => ({ default: m.TenantsModule })),
);
const UsersModule = lazy(() =>
  import("@/modules/users").then((m) => ({ default: m.UsersModule })),
);
const SessionsModule = lazy(() =>
  import("@/modules/sessions").then((m) => ({ default: m.SessionsModule })),
);
const PoliciesModule = lazy(() =>
  import("@/modules/policies").then((m) => ({ default: m.PoliciesModule })),
);
const AuditModule = lazy(() =>
  import("@/modules/audit").then((m) => ({ default: m.AuditModule })),
);
const AdminsModule = lazy(() =>
  import("@/modules/admins").then((m) => ({ default: m.AdminsModule })),
);
const UpgradesModule = lazy(() =>
  import("@/modules/upgrades").then((m) => ({ default: m.UpgradesModule })),
);

export default function App() {
  const [authState, setAuthState] = useState<AuthState>({ status: "loading" });
  const [activeModule, setActiveModule] = useState<ModuleKey>(readInitialModule);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [twoFactorDialogOpen, setTwoFactorDialogOpen] = useState(false);
  const [twoFactorGuideDismissed, setTwoFactorGuideDismissed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [impersonatedBy, setImpersonatedBy] = useState<string | null>(null);
  const [stoppingImpersonation, setStoppingImpersonation] = useState(false);

  async function checkSession() {
    setAuthState({ status: "loading" });
    const result = await fetchAdminSession();
    if (result.status === "authenticated") {
      const impBy = !result.me.access.isAnyAdmin ? await fetchImpersonatedBy() : null;
      setImpersonatedBy(impBy);
      setAuthState({ status: "authenticated", me: result.me });
      return;
    }
    setImpersonatedBy(null);
    if (result.status === "unauthenticated") {
      const loginUrl = buildAdminLoginUrl();
      setAuthState({ status: "redirecting", loginUrl });
      window.location.replace(loginUrl);
      return;
    }
    setAuthState({ status: "error", message: result.message });
  }

  async function handleStopImpersonating() {
    if (stoppingImpersonation) return;
    setStoppingImpersonation(true);
    try {
      await adminApi.stopImpersonating();
      await checkSession();
    } finally {
      setStoppingImpersonation(false);
    }
  }

  async function refreshMe() {
    try {
      const next = await adminApi.me();
      const impBy = !next.access.isAnyAdmin ? await fetchImpersonatedBy() : null;
      setImpersonatedBy(impBy);
      setAuthState({ status: "authenticated", me: next });
    } catch {
      // ignore transient
    }
  }

  useEffect(() => {
    void checkSession();
  }, []);

  useEffect(() => {
    const onPopState = () => setActiveModule(readInitialModule());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const visibleNavItems = useMemo(() => {
    if (authState.status !== "authenticated") return NAV_ITEMS;
    return resolveVisibleNavItems(authState.me.access);
  }, [authState]);

  const effectiveModule: ModuleKey = useMemo(() => {
    if (visibleNavItems.some((i) => i.id === activeModule)) return activeModule;
    return visibleNavItems[0]?.id ?? "overview";
  }, [activeModule, visibleNavItems]);

  const currentNav = NAV_ITEMS.find((item) => item.id === effectiveModule) ?? NAV_ITEMS[0];
  const workspaceLabel =
    authState.status === "authenticated"
      ? getWorkspaceViewMeta(authState.me.access).workspaceLabel
      : "管理平台";

  useEffect(() => {
    document.title = `${currentNav.label} · ${APP_NAME} ${workspaceLabel}`;
  }, [currentNav.label, workspaceLabel]);

  function navigate(next: ModuleKey) {
    setActiveModule(next);
    setMobileDrawerOpen(false);
    const base = resolveBasePath();
    const targetPath = next === "overview" ? base : `${base}${next}`;
    if (window.location.pathname !== targetPath) {
      window.history.pushState({}, "", targetPath);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError("");
    const ok = await signOutAdmin();
    setSigningOut(false);
    if (!ok) {
      setSignOutError("退出登录失败，当前平台会话可能仍然有效，请重试。");
      return;
    }
    setSignOutConfirmOpen(false);
    window.location.replace(buildAdminLoginUrl());
  }

  if (authState.status !== "authenticated" || !authState.me.access.isAnyAdmin) {
    return (
      <AuthGate
        authState={authState}
        impersonatedBy={impersonatedBy}
        stoppingImpersonation={stoppingImpersonation}
        onRetry={() => void checkSession()}
        onStopImpersonating={() => void handleStopImpersonating()}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  const { me } = authState;

  return (
    <div className="flex min-h-svh w-full bg-background text-foreground">
      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:block">
        <Sidebar
          items={visibleNavItems}
          activeModule={effectiveModule}
          me={me}
          onSelect={navigate}
        />
      </aside>

      <Sheet open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
        <SheetContent side="left" className="w-64 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>导航菜单</SheetTitle>
            <SheetDescription>切换 {APP_NAME} 后台管理模块</SheetDescription>
          </SheetHeader>
          <Sidebar
            items={visibleNavItems}
            activeModule={effectiveModule}
            me={me}
            onSelect={navigate}
          />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          me={me}
          currentNav={currentNav}
          onOpenMobileMenu={() => setMobileDrawerOpen(true)}
          onOpenCommand={() => setCommandOpen(true)}
          onOpenTwoFactor={() => setTwoFactorDialogOpen(true)}
          onOpenSignOut={() => setSignOutConfirmOpen(true)}
        />

        <main className="mx-auto w-full max-w-6xl min-w-0 flex-1 space-y-4 p-4 sm:p-6">
          {impersonatedBy && (
            <div
              role="status"
              data-testid="admin-impersonation-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive px-4 py-2.5 text-xs text-destructive-foreground"
            >
              <div className="flex items-center gap-2 font-medium">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                <span>
                  当前会话处于受控冒充状态（操作管理员 ID：
                  <code className="mx-1 rounded bg-black/20 px-1 py-0.5 font-mono">{impersonatedBy}</code>
                  ）。
                </span>
              </div>
              <Button
                size="sm"
                variant="secondary"
                disabled={stoppingImpersonation}
                onClick={() => void handleStopImpersonating()}
              >
                {stoppingImpersonation ? "正在恢复…" : "退出冒充"}
              </Button>
            </div>
          )}

          {me.access.isReadOnly && (
            <div
              data-testid="readonly-banner"
              className="flex items-center gap-2 rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground"
            >
              <Eye className="size-4 shrink-0 text-foreground" aria-hidden="true" />
              <span>
                当前处于 <strong className="text-foreground">Auditor 只读审计视角</strong>
                ：您可以查阅全量租户配置、策略与审计日志，所有写操作入口已隐藏且服务端强制返回 403。
              </span>
            </div>
          )}

          {!me.access.isReadOnly &&
            !me.security.twoFactorEnabled &&
            (me.security.requireAdmin2FA || !twoFactorGuideDismissed) && (
              <div
                className={
                  me.security.requireAdmin2FA
                    ? "flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300"
                    : "flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground"
                }
              >
                <div className="flex items-center gap-2">
                  <ShieldAlert className="size-4 shrink-0 text-primary" aria-hidden="true" />
                  <span>
                    {me.security.requireAdmin2FA
                      ? "您尚未启用管理员 TOTP 2FA，服务端将拦截全部管理写请求。"
                      : "您尚未启用管理员 TOTP 2FA（当前为可选，不影响后台操作），建议开启以保护平台权限。"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {visibleNavItems.some((i) => i.id === "admins") ? (
                    <Button size="sm" variant="outline" onClick={() => navigate("admins")}>
                      立即前往绑定 2FA
                    </Button>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setTwoFactorDialogOpen(true)}>
                      立即绑定 TOTP 2FA
                    </Button>
                  )}
                  {!me.security.requireAdmin2FA && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setTwoFactorGuideDismissed(true)}
                    >
                      暂不提示
                    </Button>
                  )}
                </div>
              </div>
            )}

          <AdminSecurityProvider
            value={{
              requireAdmin2FA: me.security.requireAdmin2FA,
              twoFactorEnabled: me.security.twoFactorEnabled,
            }}
          >
            <Suspense fallback={<StatePanel mode="loading" skeletonRows={4} />}>
              {effectiveModule === "overview" && <OverviewModule me={me} onNavigate={navigate} />}
              {effectiveModule === "tenants" && (
                <TenantsModule me={me} onSecurityRefresh={() => void refreshMe()} />
              )}
              {effectiveModule === "users" && (
                <UsersModule me={me} onSecurityRefresh={() => void refreshMe()} />
              )}
              {effectiveModule === "sessions" && <SessionsModule me={me} />}
              {effectiveModule === "policies" && (
                <PoliciesModule me={me} onSecurityRefresh={() => void refreshMe()} />
              )}
              {effectiveModule === "audit" && <AuditModule />}
              {effectiveModule === "admins" && (
                <AdminsModule me={me} onSecurityRefresh={() => void refreshMe()} />
              )}
              {effectiveModule === "upgrades" && (
                <UpgradesModule me={me} onSecurityRefresh={() => void refreshMe()} />
              )}
            </Suspense>
          </AdminSecurityProvider>
        </main>
      </div>

      <CommandMenu
        open={commandOpen}
        onOpenChange={setCommandOpen}
        navItems={visibleNavItems}
        onSelectNav={(id) => {
          if (MODULE_SET.has(id)) navigate(id as ModuleKey);
        }}
      />

      <TwoFactorDialog
        open={twoFactorDialogOpen}
        onOpenChange={setTwoFactorDialogOpen}
        me={me}
        onSuccess={() => void refreshMe()}
      />

      <ConfirmDialog
        open={signOutConfirmOpen}
        onOpenChange={(open) => {
          setSignOutConfirmOpen(open);
          if (!open) setSignOutError("");
        }}
        title="确认退出管理台？"
        desc="退出后将清除当前浏览器的平台会话，需要重新验证身份才能进入管理台。"
        confirmText={signingOut ? "正在退出…" : "确认退出"}
        destructive
        isLoading={signingOut}
        handleConfirm={() => void handleSignOut()}
      >
        {signOutError && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {signOutError}
          </div>
        )}
      </ConfirmDialog>
    </div>
  );
}

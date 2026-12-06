import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import { ConfirmDialog } from "@/components/confirm-dialog";
import { AuthGate, type AuthState } from "@/components/layout/auth-gate";
import { Sidebar } from "@/components/layout/sidebar";
import { TopBar } from "@/components/layout/top-bar";
import {
  MODULE_SET,
  NAV_ITEMS,
  readInitialModule,
  readTenantQueryParam,
  resolveBasePath,
  resolveInitialWorkspaceScope,
  resolveWorkspaceName,
  resolveWorkspaceNavItems,
  syncWorkspaceUrl,
  writeSavedWorkspaceTenantId,
  type ModuleKey,
  type WorkspaceScope,
} from "@/components/layout/nav-config";
import {
  adminApi,
  buildAdminLoginUrl,
  fetchAdminSession,
  fetchImpersonatedBy,
  resolvePortalAccountUrl,
  signOutAdmin,
  type TenantListItem,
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
  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [tenantsLoading, setTenantsLoading] = useState(false);
  const [workspaceScope, setWorkspaceScope] = useState<WorkspaceScope>("platform");
  const [createTenantSignal, setCreateTenantSignal] = useState(0);
  const [activeModule, setActiveModule] = useState<ModuleKey>(readInitialModule);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const navigatingFocusRef = useRef(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const [impersonatedBy, setImpersonatedBy] = useState<string | null>(null);
  const [stoppingImpersonation, setStoppingImpersonation] = useState(false);

  const loadTenantsSafe = useCallback(async (): Promise<TenantListItem[]> => {
    setTenantsLoading(true);
    try {
      const res = await adminApi.listTenants();
      setTenants(res.tenants);
      return res.tenants;
    } catch {
      return [];
    } finally {
      setTenantsLoading(false);
    }
  }, []);

  const checkSession = useCallback(async () => {
    setAuthState({ status: "loading" });
    const result = await fetchAdminSession();
    if (result.status === "authenticated") {
      if (!result.me.access.isAnyAdmin) {
        const impBy = await fetchImpersonatedBy();
        setImpersonatedBy(impBy);
        setAuthState({ status: "authenticated", me: result.me });
        return;
      }
      setImpersonatedBy(null);
      const tenantList = await loadTenantsSafe();
      const initialScope = resolveInitialWorkspaceScope(result.me.access, tenantList);
      setWorkspaceScope(initialScope);
      if (result.me.access.isPlatformAdmin) {
        writeSavedWorkspaceTenantId(initialScope === "platform" ? null : initialScope.tenantId);
      }
      syncWorkspaceUrl(initialScope, true);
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
  }, [loadTenantsSafe]);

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

  const reloadTenants = useCallback(async () => {
    const nextTenants = await loadTenantsSafe();
    if (authState.status !== "authenticated") return;
    const { me } = authState;
    setWorkspaceScope((prev) => {
      if (prev === "platform") return prev;
      if (nextTenants.some((t) => t.id === prev.tenantId)) return prev;
      const fallback: WorkspaceScope = me.access.isPlatformAdmin
        ? "platform"
        : { tenantId: nextTenants[0]?.id ?? me.access.tenantGrants[0]?.tenantId ?? "" };
      if (me.access.isPlatformAdmin) {
        writeSavedWorkspaceTenantId(fallback === "platform" ? null : fallback.tenantId);
      }
      syncWorkspaceUrl(fallback, true);
      return fallback;
    });
  }, [authState, loadTenantsSafe]);

  useEffect(() => {
    void checkSession();
  }, [checkSession]);

  useEffect(() => {
    const onPopState = () => {
      setActiveModule(readInitialModule());
      if (authState.status !== "authenticated") return;
      const { me } = authState;
      const queryTenantId = readTenantQueryParam();
      if (me.access.isPlatformAdmin) {
        const nextScope: WorkspaceScope =
          queryTenantId && tenants.some((t) => t.id === queryTenantId)
            ? { tenantId: queryTenantId }
            : "platform";
        setWorkspaceScope(nextScope);
        writeSavedWorkspaceTenantId(nextScope === "platform" ? null : nextScope.tenantId);
      } else {
        const fallbackId = tenants[0]?.id ?? me.access.tenantGrants[0]?.tenantId ?? "";
        const nextId =
          queryTenantId && tenants.some((t) => t.id === queryTenantId) ? queryTenantId : fallbackId;
        setWorkspaceScope({ tenantId: nextId });
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [authState, tenants]);

  const visibleNavItems = useMemo(() => {
    if (authState.status !== "authenticated") return NAV_ITEMS;
    return resolveWorkspaceNavItems(authState.me.access, workspaceScope);
  }, [authState, workspaceScope]);

  const effectiveModule: ModuleKey = useMemo(() => {
    if (visibleNavItems.some((i) => i.id === activeModule)) return activeModule;
    return visibleNavItems[0]?.id ?? "overview";
  }, [activeModule, visibleNavItems]);

  const currentNav = visibleNavItems.find((item) => item.id === effectiveModule) ?? NAV_ITEMS[0];
  const workspaceName = useMemo(
    () => resolveWorkspaceName(workspaceScope, tenants),
    [workspaceScope, tenants],
  );

  const activeScopedTenantId =
    workspaceScope !== "platform" && workspaceScope.tenantId ? workspaceScope.tenantId : undefined;
  const activeScopedTenant = useMemo(
    () =>
      activeScopedTenantId ? tenants.find((t) => t.id === activeScopedTenantId) ?? null : null,
    [activeScopedTenantId, tenants],
  );

  useEffect(() => {
    document.title = `${currentNav.label} · ${workspaceName} · ${APP_NAME}`;
  }, [currentNav.label, workspaceName]);

  const navigate = useCallback((next: ModuleKey) => {
    navigatingFocusRef.current = true;
    setActiveModule(next);
    setMobileDrawerOpen(false);
    const base = resolveBasePath();
    const targetPath = next === "overview" ? base : `${base}${next}`;
    const targetUrl = `${targetPath}${window.location.search}`;
    if (`${window.location.pathname}${window.location.search}` !== targetUrl) {
      window.history.pushState({}, "", targetUrl);
    }
    window.requestAnimationFrame(() => {
      document.getElementById("main-content")?.focus();
    });
  }, []);

  const handleSelectWorkspace = useCallback(
    (nextScope: WorkspaceScope) => {
      if (authState.status === "authenticated" && !authState.me.access.isPlatformAdmin && nextScope === "platform") {
        return;
      }
      setWorkspaceScope(nextScope);
      setMobileDrawerOpen(false);
      if (authState.status === "authenticated" && authState.me.access.isPlatformAdmin) {
        writeSavedWorkspaceTenantId(nextScope === "platform" ? null : nextScope.tenantId);
      }
      syncWorkspaceUrl(nextScope);
    },
    [authState],
  );

  const handleSelectTenantWorkspace = useCallback(
    (tenantId: string) => {
      handleSelectWorkspace({ tenantId });
    },
    [handleSelectWorkspace],
  );

  const handleOpenCreateTenant = useCallback(() => {
    if (authState.status === "authenticated" && authState.me.access.isPlatformAdmin && workspaceScope !== "platform") {
      setWorkspaceScope("platform");
      writeSavedWorkspaceTenantId(null);
      syncWorkspaceUrl("platform", true);
    }
    navigate("tenants");
    setCreateTenantSignal((n) => n + 1);
  }, [authState, navigate, workspaceScope]);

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
  const securitySettingsUrl = `${resolvePortalAccountUrl()}#security`;

  return (
    <div className="flex min-h-svh w-full bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:ring-2 focus:ring-ring"
      >
        跳至主内容
      </a>

      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:block">
        <Sidebar
          items={visibleNavItems}
          activeModule={effectiveModule}
          me={me}
          workspaceScope={workspaceScope}
          tenants={tenants}
          tenantsLoading={tenantsLoading}
          onSelectWorkspace={handleSelectWorkspace}
          onCreateTenant={handleOpenCreateTenant}
          onSelect={navigate}
        />
      </aside>

      <Sheet open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
        <SheetContent
          side="left"
          className="w-64 p-0"
          onCloseAutoFocus={(e) => {
            if (navigatingFocusRef.current) {
              e.preventDefault();
              navigatingFocusRef.current = false;
              document.getElementById("main-content")?.focus();
            }
          }}
        >
          <SheetHeader className="sr-only">
            <SheetTitle>导航菜单</SheetTitle>
            <SheetDescription>切换 {APP_NAME} 后台管理工作区与模块</SheetDescription>
          </SheetHeader>
          <Sidebar
            items={visibleNavItems}
            activeModule={effectiveModule}
            me={me}
            workspaceScope={workspaceScope}
            tenants={tenants}
            tenantsLoading={tenantsLoading}
            onSelectWorkspace={handleSelectWorkspace}
            onCreateTenant={handleOpenCreateTenant}
            onSelect={navigate}
          />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          me={me}
          workspaceName={workspaceName}
          currentNav={currentNav}
          onOpenMobileMenu={() => setMobileDrawerOpen(true)}
          onOpenCommand={() => setCommandOpen(true)}
          onOpenSignOut={() => setSignOutConfirmOpen(true)}
        />

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl min-w-0 flex-1 space-y-4 p-4 focus:outline-none sm:p-6"
        >
          {impersonatedBy && (
            <div
              role="status"
              data-testid="admin-impersonation-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive px-4 py-2.5 text-xs text-white dark:bg-destructive/60"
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

          {me.security.requireAdmin2FA === true &&
            !me.security.twoFactorEnabled &&
            !me.access.isReadOnly && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300"
              >
                <div className="flex items-center gap-2">
                  <ShieldAlert className="size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  <span>
                    您尚未启用管理员 TOTP 2FA，服务端将拦截全部管理写请求。
                  </span>
                </div>
                <Button size="sm" variant="outline" asChild>
                  <a href={securitySettingsUrl}>前往个人安全设置开启 2FA</a>
                </Button>
              </div>
            )}

          <AdminSecurityProvider
            value={{
              requireAdmin2FA: me.security.requireAdmin2FA,
              twoFactorEnabled: me.security.twoFactorEnabled,
            }}
          >
            <Suspense fallback={<StatePanel mode="loading" skeletonRows={4} />}>
              {effectiveModule === "overview" && (
                <OverviewModule
                  me={me}
                  scopedTenant={activeScopedTenant}
                  onNavigate={navigate}
                  onSelectTenantWorkspace={handleSelectTenantWorkspace}
                  onCreateTenant={handleOpenCreateTenant}
                />
              )}
              {effectiveModule === "tenants" && (
                <TenantsModule
                  me={me}
                  scopedTenantId={activeScopedTenantId}
                  createTenantSignal={createTenantSignal}
                  onTenantsChanged={() => void reloadTenants()}
                  onSecurityRefresh={() => void refreshMe()}
                />
              )}
              {effectiveModule === "users" && (
                <UsersModule
                  me={me}
                  scopedTenantId={activeScopedTenantId}
                  onSecurityRefresh={() => void refreshMe()}
                />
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

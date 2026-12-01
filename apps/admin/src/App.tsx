import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  Building2,
  ChevronRight,
  Command as CommandIcon,
  Eye,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  Users,
  ArrowUpCircle,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { APP_NAME } from "@/lib/app-config";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { CommandMenu, type CommandNavItem } from "@/components/command-menu";
import { Admin2faDialog } from "@/components/admin-2fa-dialog";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ThemeSwitch } from "@/components/theme-switch";
import {
  adminApi,
  buildAdminLoginUrl,
  fetchAdminSession,
  fetchImpersonatedBy,
  ROLE_LABELS,
  signOutAdmin,
  type AdminMeResponse,
  type AdminUser,
} from "@/lib/admin-auth";
import { AdminsModule } from "@/modules/admins";
import { UpgradesModule } from "@/modules/upgrades";
import { AuditModule } from "@/modules/audit";
import { OverviewModule } from "@/modules/overview";
import { PoliciesModule } from "@/modules/policies";
import { SessionsModule } from "@/modules/sessions";
import { TenantsModule } from "@/modules/tenants";
import { UsersModule } from "@/modules/users";

type ModuleKey =
  | "overview"
  | "tenants"
  | "users"
  | "sessions"
  | "policies"
  | "audit"
  | "admins"
  | "upgrades";

interface NavItem extends CommandNavItem {
  id: ModuleKey;
  icon: typeof LayoutDashboard;
  group: "核心运维" | "安全与治理";
}

const NAV_ITEMS: readonly NavItem[] = [
  {
    id: "overview",
    label: "总览",
    description: "实时运行指标、协议基线与能力开关总览",
    keywords: "dashboard home 首页 概览",
    icon: LayoutDashboard,
    group: "核心运维",
  },
  {
    id: "tenants",
    label: "租户与站点",
    description: "租户目录、OIDC 站点配置、三层策略与 6 步接入向导",
    keywords: "tenant site client oauth 应用",
    icon: Building2,
    group: "核心运维",
  },
  {
    id: "users",
    label: "用户管理",
    description: "全局用户池、全局封禁、租户阻断与墓碑记录",
    keywords: "user ban block tombstone 账号",
    icon: Users,
    group: "核心运维",
  },
  {
    id: "sessions",
    label: "会话与回执",
    description: "活跃会话管理、安全事件 Outbox 与退避重投",
    keywords: "session outbox receipt logout 事件",
    icon: Activity,
    group: "核心运维",
  },
  {
    id: "policies",
    label: "平台策略与通道",
    description: "三层登录策略基线、平台能力总开关与通道状态",
    keywords: "policy channel provider jwks 策略",
    icon: SlidersHorizontal,
    group: "安全与治理",
  },
  {
    id: "audit",
    label: "审计日志",
    description: "只读游标分页不可篡改审计追踪",
    keywords: "audit log 审计 记录",
    icon: ScrollText,
    group: "安全与治理",
  },
  {
    id: "admins",
    label: "管理员与角色",
    description: "平台与租户四层 RBAC 授权及强制 2FA 管理",
    keywords: "admin role rbac 2fa 权限",
    icon: UserCog,
    group: "安全与治理",
  },
  {
    id: "upgrades",
    label: "系统升级",
    description: "Better Auth 一键升级、供应链观察期、8 项校验与双人审批",
    keywords: "upgrade better-auth renovate 升级 回滚",
    icon: ArrowUpCircle,
    group: "安全与治理",
  },
] as const;

const MODULE_SET = new Set<string>(NAV_ITEMS.map((i) => i.id));

function resolveBasePath(): string {
  const base = import.meta.env.BASE_URL || "/admin/";
  return base.endsWith("/") ? base : `${base}/`;
}

function readInitialModule(): ModuleKey {
  if (typeof window === "undefined") return "overview";
  const base = resolveBasePath();
  const pathname = window.location.pathname;
  if (pathname.startsWith(base)) {
    const seg = pathname.slice(base.length).split("/")[0];
    if (seg && MODULE_SET.has(seg)) return seg as ModuleKey;
  }
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (hash && MODULE_SET.has(hash)) return hash as ModuleKey;
  return "overview";
}

function getInitials(user: AdminUser): string {
  const src = (user.name?.trim() || user.email || "AD").toUpperCase();
  return src.slice(0, 2);
}

function SidebarNavContent({
  items,
  activeModule,
  me,
  onSelect,
}: {
  items: readonly NavItem[];
  activeModule: ModuleKey;
  me: AdminMeResponse;
  onSelect: (m: ModuleKey) => void;
}) {
  const groups: readonly ("核心运维" | "安全与治理")[] = ["核心运维", "安全与治理"];

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2 border-b border-sidebar-border px-4">
        <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold tracking-tight">{APP_NAME}</div>
          <div className="truncate text-[11px] text-muted-foreground">统一身份管理台</div>
        </div>
      </div>

      <nav className="flex-1 space-y-5 overflow-y-auto p-3" aria-label="后台主导航">
        {groups.map((group) => {
          const groupItems = items.filter((item) => item.group === group);
          if (groupItems.length === 0) return null;
          return (
            <div key={group} className="space-y-1">
              <div className="px-2.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {group}
              </div>
              {groupItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeModule === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    onClick={() => onSelect(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-sm transition-colors ${
                      isActive
                        ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
                        : "text-sidebar-foreground/80 hover:bg-sidebar-accent/60 hover:text-sidebar-accent-foreground"
                    }`}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </nav>

      <div className="border-t border-sidebar-border p-3 text-xs space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium text-foreground">
            {me.user.name || "已登录管理员"}
          </span>
          <Badge variant="outline" className="shrink-0 text-[10px]">
            {ROLE_LABELS[me.access.effectiveRole] ?? me.access.effectiveRole}
          </Badge>
        </div>
        <div className="truncate text-muted-foreground">{me.user.email}</div>
      </div>
    </div>
  );
}

export default function App() {
  const [authState, setAuthState] = useState<
    | { status: "loading" }
    | { status: "redirecting"; loginUrl: string }
    | { status: "error"; message: string }
    | { status: "authenticated"; me: AdminMeResponse }
  >({ status: "loading" });

  const [activeModule, setActiveModule] = useState<ModuleKey>(readInitialModule);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [signOutConfirmOpen, setSignOutConfirmOpen] = useState(false);
  const [twoFactorDialogOpen, setTwoFactorDialogOpen] = useState(false);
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
    const allowed = new Set(authState.me.access.visibleModules);
    if (allowed.size === 0) return [];
    return NAV_ITEMS.filter((item) => allowed.has(item.id));
  }, [authState]);

  const effectiveModule: ModuleKey = useMemo(() => {
    if (visibleNavItems.some((i) => i.id === activeModule)) return activeModule;
    return visibleNavItems[0]?.id ?? "overview";
  }, [activeModule, visibleNavItems]);

  const currentNav = NAV_ITEMS.find((item) => item.id === effectiveModule) ?? NAV_ITEMS[0];

  useEffect(() => {
    document.title = `${currentNav.label} · ${APP_NAME} 管理平台`;
  }, [currentNav.label]);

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

  if (authState.status === "loading") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
              正在验证平台会话与角色权限
            </CardTitle>
            <CardDescription>正在核验同源身份会话与 RBAC 授权，请稍候…</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            <Skeleton className="h-4 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </CardContent>
        </Card>
      </div>
    );
  }

  if (authState.status === "redirecting") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="size-4 text-primary" aria-hidden="true" />
              需要登录管理平台
            </CardTitle>
            <CardDescription>检测到当前未登录，正在跳转至平台登录页…</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild className="w-full">
              <a href={authState.loginUrl}>前往登录</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (authState.status === "error") {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-sm">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <ShieldAlert className="size-4" aria-hidden="true" />
              无法验证登录状态
            </CardTitle>
            <CardDescription>{authState.message}</CardDescription>
          </CardHeader>
          <CardContent className="flex gap-2">
            <Button onClick={() => void checkSession()} className="flex-1">
              重试
            </Button>
            <Button variant="outline" asChild>
              <a href={buildAdminLoginUrl()}>前往登录</a>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  const { me } = authState;

  // 普通用户无任何平台或租户管理员角色：清晰拒绝进入后台（若处于冒充态则先提示一键恢复管理员）
  if (!me.access.isAnyAdmin) {
    return (
      <div className="flex min-h-svh items-center justify-center bg-background p-6">
        <Card className="w-full max-w-md">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base text-destructive">
              <ShieldAlert className="size-4" aria-hidden="true" />
              无后台管理权限（403）
            </CardTitle>
            <CardDescription>
              {impersonatedBy
                ? `当前正以受控冒充身份（目标用户 ${me.user.email}，原操作管理员 ID：${impersonatedBy}）访问；请先退出冒充或前往用户端自助中心。`
                : `当前账号 ${me.user.email} 未被授予任何平台、租户或站点管理员角色，无法进入统一身份管理台。`}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {impersonatedBy && (
              <Button
                data-testid="admin-impersonation-stop"
                onClick={() => void handleStopImpersonating()}
                disabled={stoppingImpersonation}
                className="w-full"
              >
                {stoppingImpersonation ? "正在恢复管理员会话…" : "退出冒充并恢复管理员会话"}
              </Button>
            )}
            <Button variant="outline" asChild className="flex-1">
              <a href="/">返回用户端首页</a>
            </Button>
            <Button variant="destructive" onClick={() => void handleSignOut()}>
              退出登录
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-svh w-full bg-background text-foreground">
      {/* 桌面端固定侧栏 */}
      <aside className="sticky top-0 hidden h-svh w-60 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground lg:block">
        <SidebarNavContent
          items={visibleNavItems}
          activeModule={effectiveModule}
          me={me}
          onSelect={navigate}
        />
      </aside>

      {/* 移动端导航抽屉 */}
      <Sheet open={mobileDrawerOpen} onOpenChange={setMobileDrawerOpen}>
        <SheetContent side="left" className="w-64 p-0">
          <SheetHeader className="sr-only">
            <SheetTitle>导航菜单</SheetTitle>
            <SheetDescription>切换 {APP_NAME} 后台管理模块</SheetDescription>
          </SheetHeader>
          <SidebarNavContent
            items={visibleNavItems}
            activeModule={effectiveModule}
            me={me}
            onSelect={navigate}
          />
        </SheetContent>
      </Sheet>

      {/* 主内容区 */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <Button
              variant="outline"
              size="icon"
              aria-label="打开导航菜单"
              className="size-8 shrink-0 lg:hidden"
              onClick={() => setMobileDrawerOpen(true)}
            >
              <Menu className="size-4" />
            </Button>
            <span className="hidden text-muted-foreground sm:inline">管理平台</span>
            <ChevronRight className="hidden size-3.5 text-muted-foreground sm:inline" aria-hidden="true" />
            <span className="truncate font-medium text-foreground">{currentNav.label}</span>
            <Badge variant={me.access.isReadOnly ? "secondary" : "outline"} className="hidden sm:inline-flex">
              {ROLE_LABELS[me.access.effectiveRole] ?? me.access.effectiveRole}
            </Badge>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <Button
              variant="outline"
              size="sm"
              aria-label="打开快捷命令面板"
              onClick={() => setCommandOpen(true)}
              className="h-8 gap-2 px-2.5 text-xs text-muted-foreground"
            >
              <CommandIcon className="size-3.5" aria-hidden="true" />
              <span className="hidden md:inline">快捷跳转…</span>
              <kbd className="hidden rounded border border-border bg-muted px-1 text-[10px] font-mono sm:inline">
                ⌘K
              </kbd>
            </Button>

            <ThemeSwitch />

            <Separator orientation="vertical" className="mx-0.5 h-5" />

            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label="管理员账号菜单"
                  className="h-8 gap-2 px-1.5"
                >
                  <span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
                    {getInitials(me.user)}
                  </span>
                  <span className="hidden max-w-[140px] truncate text-xs font-medium md:inline">
                    {me.user.name || me.user.email}
                  </span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="font-normal">
                  <div className="flex flex-col space-y-1">
                    <p className="truncate text-sm font-medium">{me.user.name || "平台管理员"}</p>
                    <p className="truncate text-xs text-muted-foreground">{me.user.email}</p>
                    <p className="text-[11px] text-muted-foreground">
                      角色：{ROLE_LABELS[me.access.effectiveRole] ?? me.access.effectiveRole}
                    </p>
                  </div>
                </DropdownMenuLabel>
                <DropdownMenuSeparator />
                {!me.access.isReadOnly && (
                  <DropdownMenuItem onClick={() => setTwoFactorDialogOpen(true)}>
                    <KeyRound className="mr-2 size-4" aria-hidden="true" />
                    {me.security.twoFactorEnabled ? "刷新 Step-Up 认证" : "绑定 TOTP 2FA"}
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem asChild>
                  <a href="/">返回用户端首页</a>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  onClick={() => setSignOutConfirmOpen(true)}
                  className="text-destructive focus:text-destructive"
                >
                  <LogOut className="mr-2 size-4" aria-hidden="true" />
                  退出登录
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-4 p-4 sm:p-6">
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

          {!me.access.isReadOnly && me.security.requireAdmin2FA && !me.security.twoFactorEnabled && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <div className="flex items-center gap-2">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                <span>您尚未启用管理员 TOTP 2FA，服务端将拦截全部管理写请求。</span>
              </div>
              {visibleNavItems.some((i) => i.id === "admins") ? (
                <Button size="sm" variant="outline" onClick={() => navigate("admins")}>
                  立即前往绑定 2FA
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => setTwoFactorDialogOpen(true)}>
                  立即绑定 TOTP 2FA
                </Button>
              )}
            </div>
          )}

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

      <Admin2faDialog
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

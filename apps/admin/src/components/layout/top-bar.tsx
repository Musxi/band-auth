import { ChevronRight, Command as CommandIcon, KeyRound, LogOut, Menu } from "lucide-react";
import { Badge, Button } from "@idp/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Separator } from "@/components/ui/separator";
import { ThemeSwitch } from "@/components/theme-switch";
import { ROLE_LABELS, resolvePortalAccountUrl, type AdminMeResponse } from "@/lib/admin-auth";
import { getInitials, getWorkspaceViewMeta, type NavItem } from "./nav-config.ts";

export function TopBar({
  me,
  currentNav,
  onOpenMobileMenu,
  onOpenCommand,
  onOpenTwoFactor,
  onOpenSignOut,
}: {
  me: AdminMeResponse;
  currentNav: NavItem;
  onOpenMobileMenu: () => void;
  onOpenCommand: () => void;
  onOpenTwoFactor: () => void;
  onOpenSignOut: () => void;
}) {
  const workspace = getWorkspaceViewMeta(me.access);

  return (
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-background/95 px-4 backdrop-blur supports-[backdrop-filter]:bg-background/80 sm:px-6">
      <div className="flex min-w-0 items-center gap-2 text-sm">
        <Button
          variant="outline"
          size="icon"
          aria-label="打开导航菜单"
          className="size-8 shrink-0 lg:hidden"
          onClick={onOpenMobileMenu}
        >
          <Menu className="size-4" />
        </Button>
        <Badge
          variant={workspace.isPlatformView ? "default" : "secondary"}
          className="hidden shrink-0 sm:inline-flex"
        >
          {workspace.workspaceLabel}
        </Badge>
        <ChevronRight className="hidden size-3.5 text-muted-foreground sm:inline" aria-hidden="true" />
        <span className="truncate font-medium text-foreground">{currentNav.label}</span>
        <span className="hidden text-xs text-muted-foreground sm:inline">
          · {ROLE_LABELS[me.access.effectiveRole] ?? me.access.effectiveRole}
        </span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-label="打开快捷命令面板"
          onClick={onOpenCommand}
          className="h-8 gap-2 px-2.5 text-xs text-muted-foreground"
        >
          <CommandIcon className="size-3.5" aria-hidden="true" />
          <span className="hidden md:inline">快捷跳转…</span>
          <kbd className="hidden rounded border border-border bg-muted px-1 font-mono text-[10px] sm:inline">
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
              <DropdownMenuItem onClick={onOpenTwoFactor}>
                <KeyRound className="mr-2 size-4" aria-hidden="true" />
                {me.security.twoFactorEnabled ? "刷新 Step-Up 认证" : "绑定 TOTP 2FA"}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem asChild>
              <a href={resolvePortalAccountUrl()}>个人账号中心</a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={onOpenSignOut}
              className="text-destructive focus:text-destructive"
            >
              <LogOut className="mr-2 size-4" aria-hidden="true" />
              退出登录
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

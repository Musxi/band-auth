import { useId } from "react";
import { Command as CommandIcon, LogOut, Menu, ShieldCheck } from "lucide-react";
import { Button } from "@idp/ui";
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
import { getInitials, type NavItem } from "./nav-config.ts";

export function TopBar({
  me,
  workspaceName,
  currentNav,
  onOpenMobileMenu,
  onOpenCommand,
  onOpenSignOut,
}: {
  me: AdminMeResponse;
  workspaceName: string;
  currentNav: NavItem;
  onOpenMobileMenu: () => void;
  onOpenCommand: () => void;
  onOpenSignOut: () => void;
}) {
  const accountLabelId = useId();
  const securityUrl = `${resolvePortalAccountUrl()}#security`;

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
          <Menu className="size-4" aria-hidden="true" />
        </Button>
        <nav aria-label="面包屑导航" className="flex min-w-0 items-center gap-1.5">
          <span
            title={workspaceName}
            className="max-w-[140px] truncate text-muted-foreground sm:max-w-[220px]"
          >
            {workspaceName}
          </span>
          <span aria-hidden="true" className="shrink-0 text-muted-foreground/70">
            /
          </span>
          <span title={currentNav.label} className="truncate font-medium text-foreground">
            {currentNav.label}
          </span>
        </nav>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
        <Button
          variant="outline"
          size="sm"
          aria-label="快捷跳转… ⌘K 打开快捷命令面板"
          onClick={onOpenCommand}
          className="h-8 gap-2 px-2.5 text-xs text-muted-foreground"
        >
          <CommandIcon className="size-3.5" aria-hidden="true" />
          <span className="hidden md:inline">快捷跳转…</span>
          <kbd className="hidden rounded border border-border bg-muted px-1 font-mono text-[10px] text-foreground sm:inline">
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
              aria-labelledby={accountLabelId}
              className="h-8 gap-2 px-1.5"
            >
              <span id={accountLabelId} className="inline-flex items-center gap-2">
                <span className="flex size-7 items-center justify-center rounded-full bg-primary text-xs font-medium text-primary-foreground">
                  {getInitials(me.user)}
                </span>
                <span className="hidden max-w-[140px] truncate text-xs font-medium md:inline">
                  {me.user.name || me.user.email}
                </span>
                <span className="sr-only"> 管理员账号菜单</span>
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
            <DropdownMenuItem asChild>
              <a href={securityUrl}>
                <ShieldCheck aria-hidden="true" />
                个人安全设置
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={onOpenSignOut}>
              <LogOut aria-hidden="true" />
              退出登录
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}

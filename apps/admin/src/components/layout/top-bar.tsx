import { useId } from "react";
import { Command as CommandIcon, LogOut, ShieldCheck } from "lucide-react";
import {
  AppTopbar,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Separator,
} from "@idp/ui";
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
    <AppTopbar
      mobileMenuLabel="打开导航菜单"
      onMobileMenuClick={onOpenMobileMenu}
      left={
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
      }
      right={
        <>
          <Button
            variant="outline"
            size="sm"
            aria-label="快捷跳转… ⌘K 打开快捷命令面板"
            onClick={onOpenCommand}
            className="h-8 gap-2 px-2.5 text-xs text-muted-foreground"
          >
            <CommandIcon className="size-3.5" aria-hidden="true" />
            <span className="hidden md:inline">快捷跳转…</span>
            <kbd className="hidden rounded-[4px] border border-border bg-[var(--surface-header)] px-1.5 py-0.5 font-mono text-[10px] leading-none tabular-nums text-foreground sm:inline-flex">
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
                  <p className="truncate font-mono text-xs tabular-nums text-muted-foreground">
                    {me.user.email}
                  </p>
                  <p className="text-xs text-muted-foreground">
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
        </>
      }
    />
  );
}

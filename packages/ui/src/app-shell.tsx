import * as React from "react";
import { Menu } from "lucide-react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "./sheet.tsx";
import { cn } from "./utils.ts";

interface AppShellContextValue {
  inShell: boolean;
  isMobileDrawer: boolean;
  mobileOpen: boolean;
  setMobileOpen: (open: boolean) => void;
}

const AppShellContext = React.createContext<AppShellContextValue>({
  inShell: false,
  isMobileDrawer: false,
  mobileOpen: false,
  setMobileOpen: () => {},
});

export interface AppShellProps {
  sidebar: React.ReactNode;
  topbar?: React.ReactNode;
  mobileOpen?: boolean;
  onMobileOpenChange?: (open: boolean) => void;
  mobileDrawerTitle?: string;
  mobileDrawerDescription?: string;
  mobileDrawerCloseLabel?: string;
  skipLinkLabel?: string;
  showSkipLink?: boolean;
  mainId?: string;
  onMobileDrawerCloseAutoFocus?: (event: Event) => void;
  children: React.ReactNode;
  className?: string;
  mainClassName?: string;
}

/**
 * 跨应用全屏工作台壳层（Precision Modular）：
 * - 桌面端 `>= 1024px`：236px 固定左侧栏 + 54px Sticky 顶栏 + 自适应主工作区
 * - 移动端 `< 1024px`：顶部触发左侧抽屉导航，内置无障碍跳转链接与键盘关闭支持
 */
export function AppShell({
  sidebar,
  topbar,
  mobileOpen,
  onMobileOpenChange,
  mobileDrawerTitle = "导航菜单",
  mobileDrawerDescription = "切换应用导航与功能模块",
  mobileDrawerCloseLabel = "关闭抽屉",
  skipLinkLabel = "跳至主内容",
  showSkipLink = true,
  mainId = "main-content",
  onMobileDrawerCloseAutoFocus,
  children,
  className,
  mainClassName,
}: AppShellProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const isControlled = mobileOpen !== undefined;
  const resolvedOpen = isControlled ? mobileOpen : uncontrolledOpen;

  const handleOpenChange = React.useCallback(
    (next: boolean) => {
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onMobileOpenChange?.(next);
    },
    [isControlled, onMobileOpenChange],
  );

  const shellContextValue = React.useMemo<AppShellContextValue>(
    () => ({
      inShell: true,
      isMobileDrawer: false,
      mobileOpen: resolvedOpen,
      setMobileOpen: handleOpenChange,
    }),
    [resolvedOpen, handleOpenChange],
  );

  const drawerContextValue = React.useMemo<AppShellContextValue>(
    () => ({
      inShell: true,
      isMobileDrawer: true,
      mobileOpen: resolvedOpen,
      setMobileOpen: handleOpenChange,
    }),
    [resolvedOpen, handleOpenChange],
  );

  return (
    <AppShellContext.Provider value={shellContextValue}>
      <div
        data-slot="app-shell"
        className={cn(
          "flex min-h-svh w-full bg-background text-foreground",
          className,
        )}
      >
        {showSkipLink && (
          <a
            href={`#${mainId}`}
            className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-card focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:text-foreground focus:shadow-md focus:ring-2 focus:ring-ring"
          >
            {skipLinkLabel}
          </a>
        )}

        <aside
          data-slot="app-shell-sidebar"
          className="sticky top-0 hidden h-svh w-[236px] shrink-0 flex-col border-r border-border bg-card text-sidebar-foreground lg:flex"
        >
          {sidebar}
        </aside>

        <Sheet open={resolvedOpen} onOpenChange={handleOpenChange}>
          <SheetContent
            side="left"
            className="w-[236px] max-w-[85vw] gap-0 bg-card p-0 lg:hidden"
            closeLabel={mobileDrawerCloseLabel}
            onCloseAutoFocus={onMobileDrawerCloseAutoFocus}
          >
            <SheetHeader className="sr-only">
              <SheetTitle>{mobileDrawerTitle}</SheetTitle>
              <SheetDescription>{mobileDrawerDescription}</SheetDescription>
            </SheetHeader>
            <AppShellContext.Provider value={drawerContextValue}>
              {sidebar}
            </AppShellContext.Provider>
          </SheetContent>
        </Sheet>

        <div className="flex min-w-0 flex-1 flex-col">
          {topbar}
          <main
            id={mainId}
            tabIndex={-1}
            data-slot="app-shell-main"
            className={cn(
              "mx-auto w-full max-w-[1440px] min-w-0 flex-1 p-4 focus:outline-none sm:p-6",
              mainClassName,
            )}
          >
            {children}
          </main>
        </div>
      </div>
    </AppShellContext.Provider>
  );
}

export interface AppSidebarProps {
  header?: React.ReactNode;
  footer?: React.ReactNode;
  navLabel?: string;
  children: React.ReactNode;
  className?: string;
  navClassName?: string;
}

/**
 * 应用壳层固定左侧边栏容器：236px 宽度、L2 面板底色与 1px 右侧结构分割线。
 */
export function AppSidebar({
  header,
  footer,
  navLabel = "主导航",
  children,
  className,
  navClassName,
}: AppSidebarProps) {
  const { inShell } = React.useContext(AppShellContext);

  return (
    <div
      data-slot="app-sidebar"
      className={cn(
        "flex h-full flex-col bg-card text-sidebar-foreground",
        inShell ? "w-full" : "w-[236px] shrink-0 border-r border-border",
        className,
      )}
    >
      {header && (
        <div data-slot="app-sidebar-header" className="shrink-0">
          {header}
        </div>
      )}
      <nav
        aria-label={navLabel}
        data-slot="app-sidebar-nav"
        className={cn(
          "flex-1 space-y-4 overflow-y-auto px-2.5 py-3",
          navClassName,
        )}
      >
        {children}
      </nav>
      {footer && (
        <div
          data-slot="app-sidebar-footer"
          className="shrink-0 border-t border-border bg-[var(--surface-header)]/60 p-3"
        >
          {footer}
        </div>
      )}
    </div>
  );
}

export interface AppTopbarProps {
  left?: React.ReactNode;
  right?: React.ReactNode;
  showMobileMenuButton?: boolean;
  mobileMenuLabel?: string;
  onMobileMenuClick?: () => void;
  className?: string;
}

/**
 * 应用壳层顶部工具栏：54px 固定高度、毛玻璃 L2 表面与内置移动端抽屉菜单触发器。
 */
export function AppTopbar({
  left,
  right,
  showMobileMenuButton = true,
  mobileMenuLabel = "打开导航菜单",
  onMobileMenuClick,
  className,
}: AppTopbarProps) {
  const { mobileOpen, setMobileOpen } = React.useContext(AppShellContext);

  const handleMobileClick = React.useCallback(() => {
    if (onMobileMenuClick) {
      onMobileMenuClick();
    } else {
      setMobileOpen(true);
    }
  }, [onMobileMenuClick, setMobileOpen]);

  return (
    <header
      data-slot="app-topbar"
      className={cn(
        "sticky top-0 z-30 flex h-[54px] shrink-0 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 backdrop-blur supports-[backdrop-filter]:bg-card/85 sm:px-6",
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2 text-sm">
        {showMobileMenuButton && (
          <button
            type="button"
            aria-label={mobileMenuLabel}
            aria-expanded={mobileOpen}
            onClick={handleMobileClick}
            className="inline-flex size-10 shrink-0 items-center justify-center rounded-md border border-border bg-card text-foreground transition-colors duration-[160ms] hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:size-8 lg:hidden"
          >
            <Menu className="size-4" aria-hidden="true" />
          </button>
        )}
        {left}
      </div>
      {right && (
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {right}
        </div>
      )}
    </header>
  );
}

export interface AppNavGroupProps {
  label?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/**
 * 侧边栏导航分组容器。
 */
export function AppNavGroup({
  label,
  children,
  className,
}: AppNavGroupProps) {
  return (
    <div data-slot="app-nav-group" className={cn("space-y-1", className)}>
      {label && (
        <div className="px-2.5 pb-1 text-xs font-medium tracking-wider text-muted-foreground">
          {label}
        </div>
      )}
      {children}
    </div>
  );
}

export interface AppNavItemProps {
  active?: boolean;
  icon?: React.ComponentType<{ className?: string }> | React.ReactNode;
  label: React.ReactNode;
  badge?: React.ReactNode;
  href?: string;
  onClick?: React.MouseEventHandler<HTMLElement>;
  disabled?: boolean;
  className?: string;
  closeMobileOnClick?: boolean;
}

function renderNavIcon(
  icon: AppNavItemProps["icon"],
  active: boolean,
): React.ReactNode {
  if (!icon) return null;
  if (React.isValidElement(icon)) {
    return icon;
  }
  const IconComp = icon as React.ComponentType<{ className?: string }>;
  return (
    <IconComp
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0",
        active ? "text-primary" : "text-muted-foreground",
      )}
    />
  );
}

/**
 * 侧边栏导航项：选中态带 2.5px `--primary` 左侧竖向激活指示条，支持按钮或链接。
 */
export function AppNavItem({
  active = false,
  icon,
  label,
  badge,
  href,
  onClick,
  disabled = false,
  className,
  closeMobileOnClick = true,
}: AppNavItemProps) {
  const { isMobileDrawer, setMobileOpen } = React.useContext(AppShellContext);

  const handleClick: React.MouseEventHandler<HTMLElement> = (event) => {
    if (disabled) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
    if (closeMobileOnClick && isMobileDrawer) {
      setMobileOpen(false);
    }
  };

  const sharedClasses = cn(
    "relative flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 py-2 text-left text-sm transition-colors duration-[160ms] ease-[var(--motion-ease)] outline-none focus-visible:ring-2 focus-visible:ring-ring lg:min-h-9",
    active
      ? "bg-sidebar-accent font-medium text-sidebar-accent-foreground"
      : "text-muted-foreground hover:bg-sidebar-accent/70 hover:text-sidebar-foreground",
    disabled && "pointer-events-none opacity-50",
    className,
  );

  const content = (
    <>
      {active && (
        <span
          aria-hidden="true"
          data-slot="app-nav-active-indicator"
          className="absolute inset-y-1.5 left-0 w-[2.5px] rounded-r bg-primary"
        />
      )}
      {renderNavIcon(icon, active)}
      <span className="truncate">{label}</span>
      {badge !== undefined && badge !== null && (
        <span className="ms-auto shrink-0">{badge}</span>
      )}
    </>
  );

  if (href) {
    return (
      <a
        href={disabled ? undefined : href}
        data-slot="app-nav-item"
        data-active={active ? "true" : undefined}
        aria-current={active ? "page" : undefined}
        aria-disabled={disabled || undefined}
        onClick={handleClick}
        className={sharedClasses}
      >
        {content}
      </a>
    );
  }

  return (
    <button
      type="button"
      data-slot="app-nav-item"
      data-active={active ? "true" : undefined}
      aria-current={active ? "page" : undefined}
      disabled={disabled}
      onClick={handleClick}
      className={cn(sharedClasses, "cursor-pointer")}
    >
      {content}
    </button>
  );
}

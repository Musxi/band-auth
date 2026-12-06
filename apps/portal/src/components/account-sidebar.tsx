import type { AccountViewTab } from "@band-auth/react";
import { AppNavGroup, AppNavItem, AppSidebar, BandAuthMark } from "@idp/ui";
import {
  Building2,
  KeyRound,
  Laptop,
  LayoutDashboard,
  ShieldCheck,
  Trash2,
  UserRound,
  type LucideIcon,
} from "lucide-react";

export interface AccountNavItem {
  id: AccountViewTab;
  label: string;
  icon: LucideIcon;
}

export const ACCOUNT_NAV_ITEMS: readonly AccountNavItem[] = [
  { id: "profile", label: "个人资料", icon: UserRound },
  { id: "security", label: "安全设置", icon: ShieldCheck },
  { id: "sessions", label: "设备与授权", icon: Laptop },
  { id: "api-keys", label: "API Keys", icon: KeyRound },
  { id: "danger", label: "账号注销", icon: Trash2 },
];

export interface AccountSidebarProps {
  activeTab: AccountViewTab;
  showApiKeys: boolean;
  brandName: string;
  logoUrl: string | null;
  subtitleHost: string | null;
  userName?: string | null;
  userEmail?: string | null;
  userId?: string | null;
  hasAdminAccess?: boolean;
  showOrganization?: boolean;
  onSelectTab: (tab: AccountViewTab) => void;
  onNavigateAdmin?: () => void;
  onNavigateOrganization?: () => void;
}

/**
 * 个人账户中心左侧边栏：基于 @idp/ui 的 AppSidebar / AppNavGroup / AppNavItem 渲染，
 * 配合 AppShell 提供 236px 桌面常驻侧栏与移动端抽屉导航。
 */
export function AccountSidebar({
  activeTab,
  showApiKeys,
  brandName,
  logoUrl,
  subtitleHost,
  userName,
  userEmail,
  userId,
  hasAdminAccess,
  showOrganization,
  onSelectTab,
  onNavigateAdmin,
  onNavigateOrganization,
}: AccountSidebarProps) {
  const navItems = ACCOUNT_NAV_ITEMS.filter((item) => item.id !== "api-keys" || showApiKeys);
  const displayName = userName?.trim() || `${brandName} 账号`;
  const monoIdentity = userEmail?.trim() || userId?.trim() || subtitleHost || "";
  const showMobileQuickLinks = Boolean(
    (hasAdminAccess && onNavigateAdmin) || (showOrganization && onNavigateOrganization),
  );

  return (
    <AppSidebar
      navLabel="账户中心导航"
      header={
        <div className="flex h-[54px] items-center gap-2.5 border-b border-border px-4 pr-10 lg:pr-4">
          {logoUrl ? (
            <>
              <img
                src={logoUrl}
                alt={brandName}
                className="h-7 max-w-[100px] shrink-0 object-contain"
              />
              <h1 className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
                账号自助中心
              </h1>
            </>
          ) : (
            <>
              <BandAuthMark size={30} />
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
                  账号自助中心
                </h1>
                <p className="truncate font-mono text-xs text-muted-foreground">{brandName}</p>
              </div>
            </>
          )}
        </div>
      }
      footer={
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-sidebar-foreground">{displayName}</p>
          {monoIdentity && (
            <p className="mt-0.5 truncate font-mono text-xs tabular-nums text-muted-foreground">
              {monoIdentity}
            </p>
          )}
          {userId && userEmail && (
            <p className="mt-0.5 truncate font-mono text-xs tabular-nums text-muted-foreground">
              {userId}
            </p>
          )}
        </div>
      }
    >
      <AppNavGroup>
        {navItems.map((item) => (
          <AppNavItem
            key={item.id}
            active={activeTab === item.id}
            icon={item.icon}
            label={item.label}
            onClick={() => onSelectTab(item.id)}
          />
        ))}
      </AppNavGroup>

      {showMobileQuickLinks && (
        <AppNavGroup label="快捷入口" className="border-t border-border pt-3 sm:hidden">
          {hasAdminAccess && onNavigateAdmin && (
            <AppNavItem
              icon={LayoutDashboard}
              label="管理控制台"
              onClick={onNavigateAdmin}
            />
          )}
          {showOrganization && onNavigateOrganization && (
            <AppNavItem
              icon={Building2}
              label="组织管理"
              onClick={onNavigateOrganization}
            />
          )}
        </AppNavGroup>
      )}
    </AppSidebar>
  );
}

import type { AccountViewTab } from "@band-auth/react";
import { AppNavGroup, AppNavItem, AppSidebar } from "@idp/ui";
import { PortalBrandBadge } from "@/lib/branding";
import { formatPortalMessage, type PortalMessages } from "@/lib/portal-i18n";
import { usePortalI18n } from "@/lib/use-portal-i18n";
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
  labelKey: keyof PortalMessages["accountNav"];
  icon: LucideIcon;
}

export const ACCOUNT_NAV_ITEMS: readonly AccountNavItem[] = [
  { id: "profile", labelKey: "profile", icon: UserRound },
  { id: "security", labelKey: "security", icon: ShieldCheck },
  { id: "sessions", labelKey: "sessions", icon: Laptop },
  { id: "api-keys", labelKey: "apiKeys", icon: KeyRound },
  { id: "danger", labelKey: "danger", icon: Trash2 },
];

export function getAccountNavLabel(
  tab: AccountViewTab,
  messages: PortalMessages["accountNav"],
): string {
  const item = ACCOUNT_NAV_ITEMS.find((candidate) => candidate.id === tab);
  return item ? messages[item.labelKey] : messages.profile;
}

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
  const { t, sdk } = usePortalI18n();
  const navItems = ACCOUNT_NAV_ITEMS.filter((item) => item.id !== "api-keys" || showApiKeys);
  const displayName =
    userName?.trim() || formatPortalMessage(t.shell.accountFallbackName, { brandName });
  const monoIdentity = userEmail?.trim() || userId?.trim() || subtitleHost || "";
  const showMobileQuickLinks = Boolean(
    (hasAdminAccess && onNavigateAdmin) || (showOrganization && onNavigateOrganization),
  );

  return (
    <AppSidebar
      navLabel={t.shell.accountSidebarNavLabel}
      header={
        <div className="flex h-[54px] items-center gap-2.5 border-b border-border px-4 pr-10 lg:pr-4">
          <PortalBrandBadge size={30} />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
              {t.shell.accountSelfCenter}
            </h1>
            {!logoUrl && (
              <p className="truncate font-mono text-xs text-muted-foreground">{brandName}</p>
            )}
          </div>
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
            label={t.accountNav[item.labelKey]}
            onClick={() => onSelectTab(item.id)}
          />
        ))}
      </AppNavGroup>

      {showMobileQuickLinks && (
        <AppNavGroup label={t.shell.quickLinks} className="border-t border-border pt-3 sm:hidden">
          {hasAdminAccess && onNavigateAdmin && (
            <AppNavItem
              icon={LayoutDashboard}
              label={t.shell.adminConsole}
              onClick={onNavigateAdmin}
            />
          )}
          {showOrganization && onNavigateOrganization && (
            <AppNavItem
              icon={Building2}
              label={sdk.organization.title}
              onClick={onNavigateOrganization}
            />
          )}
        </AppNavGroup>
      )}
    </AppSidebar>
  );
}

import { AppNavGroup, AppNavItem, AppSidebar, MetadataRow } from "@idp/ui";
import { ROLE_LABELS, type AdminMeResponse, type TenantListItem } from "@/lib/admin-auth";
import { type ModuleKey, type NavItem, type WorkspaceScope } from "./nav-config.ts";
import { WorkspaceSwitcher } from "./workspace-switcher.tsx";

export function Sidebar({
  items,
  activeModule,
  me,
  workspaceScope,
  tenants,
  tenantsLoading = false,
  onSelectWorkspace,
  onCreateTenant,
  onSelect,
}: {
  items: readonly NavItem[];
  activeModule: ModuleKey;
  me: AdminMeResponse;
  workspaceScope: WorkspaceScope;
  tenants: readonly TenantListItem[];
  tenantsLoading?: boolean;
  onSelectWorkspace: (scope: WorkspaceScope) => void;
  onCreateTenant: () => void;
  onSelect: (m: ModuleKey) => void;
}) {
  const groups: readonly ("核心运维" | "安全与治理")[] = ["核心运维", "安全与治理"];

  return (
    <AppSidebar
      navLabel="后台主导航"
      header={
        <WorkspaceSwitcher
          access={me.access}
          workspaceScope={workspaceScope}
          tenants={tenants}
          tenantsLoading={tenantsLoading}
          onSelectWorkspace={onSelectWorkspace}
          onCreateTenant={onCreateTenant}
        />
      }
      footer={
        <div className="space-y-1 text-xs">
          <div className="truncate font-medium text-foreground">
            {me.user.name || "已登录管理员"}
          </div>
          <MetadataRow
            items={[
              {
                label: "角色",
                value: ROLE_LABELS[me.access.effectiveRole] ?? me.access.effectiveRole,
              },
            ]}
          />
          <div className="truncate font-mono text-xs tabular-nums text-muted-foreground">
            {me.user.email}
          </div>
          {me.user.id && (
            <div className="truncate font-mono text-xs tabular-nums text-muted-foreground">
              {me.user.id}
            </div>
          )}
        </div>
      }
    >
      {groups.map((group) => {
        const groupItems = items.filter((item) => item.group === group);
        if (groupItems.length === 0) return null;
        return (
          <AppNavGroup key={group} label={group}>
            {groupItems.map((item) => (
              <AppNavItem
                key={item.id}
                active={activeModule === item.id}
                icon={item.icon}
                label={item.label}
                onClick={() => onSelect(item.id)}
              />
            ))}
          </AppNavGroup>
        );
      })}
    </AppSidebar>
  );
}

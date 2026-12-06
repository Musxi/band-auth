import { useId } from "react";
import { Building2, Check, ChevronsUpDown, Plus } from "lucide-react";
import {
  BandAuthMark,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@idp/ui";
import type { AdminAccessInfo, TenantListItem } from "@/lib/admin-auth";
import { APP_NAME } from "@/lib/app-config";
import type { WorkspaceScope } from "./nav-config.ts";

export interface WorkspaceSwitcherProps {
  access: AdminAccessInfo;
  workspaceScope: WorkspaceScope;
  tenants: readonly TenantListItem[];
  tenantsLoading?: boolean;
  onSelectWorkspace: (scope: WorkspaceScope) => void;
  onCreateTenant: () => void;
}

export function WorkspaceSwitcher({
  access,
  workspaceScope,
  tenants,
  tenantsLoading = false,
  onSelectWorkspace,
  onCreateTenant,
}: WorkspaceSwitcherProps) {
  const idPrefix = useId();
  const labelTextId = `${idPrefix}-ws-text`;
  const labelSrId = `${idPrefix}-ws-sr`;
  const isPlatformSelected = workspaceScope === "platform";
  const activeTenant = !isPlatformSelected
    ? tenants.find((t) => t.id === workspaceScope.tenantId) ?? null
    : null;

  const triggerTitle = isPlatformSelected
    ? "平台全局"
    : activeTenant?.name ?? (tenantsLoading ? "正在加载工作区…" : "租户工作台");
  const triggerSubtitle = isPlatformSelected
    ? `${APP_NAME} · 全平台治理`
    : activeTenant?.slug ?? (tenants.length === 0 && !tenantsLoading ? "暂无可用租户" : "租户工作台");

  return (
    <div className="flex h-[54px] items-center border-b border-sidebar-border px-2.5">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-labelledby={`${labelTextId} ${labelSrId}`}
            data-testid="workspace-switcher-trigger"
            className="flex w-full items-center gap-2.5 rounded-[6px] px-2 py-1.5 text-left transition-colors duration-[160ms] ease-[var(--motion-ease)] hover:bg-sidebar-accent hover:text-sidebar-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {isPlatformSelected ? (
              <BandAuthMark size={28} title="" />
            ) : (
              <span className="flex size-7 shrink-0 items-center justify-center rounded-[6px] bg-[var(--primary-soft)] text-primary">
                <Building2 className="size-4" aria-hidden="true" />
              </span>
            )}
            <span id={labelTextId} className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold tracking-tight text-foreground">
                {triggerTitle}
              </span>
              <span
                className={`block truncate text-xs text-muted-foreground ${
                  !isPlatformSelected ? "font-mono tabular-nums" : ""
                }`}
              >
                {triggerSubtitle}
              </span>
            </span>
            <span id={labelSrId} className="sr-only">
              {" "}
              切换工作区
            </span>
            <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </DropdownMenuTrigger>

        <DropdownMenuContent align="start" className="w-64">
          {access.isPlatformAdmin && (
            <>
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                平台视角
              </DropdownMenuLabel>
              <DropdownMenuItem
                onSelect={() => onSelectWorkspace("platform")}
                className="flex items-center gap-2 py-2"
              >
                <BandAuthMark size={20} title="" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium">平台全局</div>
                  <div className="truncate text-xs text-muted-foreground">全平台治理视图</div>
                </div>
                {isPlatformSelected && (
                  <Check className="ml-auto size-4 shrink-0 text-primary" aria-hidden="true" />
                )}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}

          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
            租户工作台
          </DropdownMenuLabel>
          <DropdownMenuGroup className="max-h-64 overflow-y-auto overscroll-contain">
            {tenantsLoading && tenants.length === 0 ? (
              <div className="px-2 py-3 text-xs text-muted-foreground">正在加载租户列表…</div>
            ) : tenants.length === 0 ? (
              <div className="px-2 py-3 text-xs text-muted-foreground">暂无可访问的租户</div>
            ) : (
              tenants.map((tenant) => {
                const isSelected = !isPlatformSelected && workspaceScope.tenantId === tenant.id;
                return (
                  <DropdownMenuItem
                    key={tenant.id}
                    onSelect={() => onSelectWorkspace({ tenantId: tenant.id })}
                    className="flex items-center gap-2 py-2"
                  >
                    <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-medium">{tenant.name}</div>
                      <div className="truncate font-mono text-xs tabular-nums text-muted-foreground">
                        {tenant.slug}
                      </div>
                    </div>
                    {isSelected && (
                      <Check className="ml-auto size-4 shrink-0 text-primary" aria-hidden="true" />
                    )}
                  </DropdownMenuItem>
                );
              })
            )}
          </DropdownMenuGroup>

          {access.canWriteTenants && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                onSelect={onCreateTenant}
                className="flex items-center gap-2 font-medium text-primary focus:text-primary"
              >
                <Plus className="size-4 shrink-0" aria-hidden="true" />
                <span>新建租户</span>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

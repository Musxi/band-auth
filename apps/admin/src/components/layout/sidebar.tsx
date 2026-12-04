import { ShieldCheck } from "lucide-react";
import { Badge, MetadataRow } from "@idp/ui";
import { APP_NAME } from "@/lib/app-config";
import { ROLE_LABELS, type AdminMeResponse } from "@/lib/admin-auth";
import { getWorkspaceViewMeta, type ModuleKey, type NavItem } from "./nav-config.ts";

export function Sidebar({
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
  const workspace = getWorkspaceViewMeta(me.access);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-2 border-b border-sidebar-border px-4">
        <ShieldCheck className="size-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-sm font-semibold tracking-tight">{APP_NAME}</span>
            <Badge
              variant={workspace.isPlatformView ? "default" : "secondary"}
              className="shrink-0 px-1.5 py-0 text-[10px]"
            >
              {workspace.badgeLabel}
            </Badge>
          </div>
          <div className="truncate text-[11px] text-muted-foreground">{workspace.workspaceLabel}</div>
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

      <div className="space-y-1 border-t border-sidebar-border p-3 text-xs">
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
        <div className="truncate text-muted-foreground">{me.user.email}</div>
      </div>
    </div>
  );
}

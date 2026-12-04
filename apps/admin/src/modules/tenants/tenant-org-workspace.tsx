import { useEffect, useState } from "react";
import {
  ApiKeysManagement,
  InvitationsManagement,
  OrganizationsManagement,
  RolesPermissions,
  TeamsManagement,
} from "@band-auth/react/admin";
import { Label } from "@idp/ui";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import type { SiteItem, TenantListItem } from "@/lib/admin-auth";

export interface TenantOrgWorkspaceProps {
  tenant: TenantListItem;
  sites: SiteItem[];
  readOnly?: boolean;
}

const SELECT_CLS =
  "h-9 rounded-md border border-input bg-background px-2.5 text-xs text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/**
 * 租户工作台组织协同与权限容器：
 * 统一复用 @band-auth/react/admin 的组织、团队、邀请、动态角色/Claim 字典与组织 API Keys 组件。
 */
export function TenantOrgWorkspace({ tenant, sites, readOnly = false }: TenantOrgWorkspaceProps) {
  const [selectedOrgId, setSelectedOrgId] = useState("");
  const [selectedSiteId, setSelectedSiteId] = useState(() => sites[0]?.id ?? "");

  useEffect(() => {
    setSelectedSiteId((prev) =>
      sites.length === 0 ? "" : prev && sites.some((s) => s.id === prev) ? prev : sites[0].id,
    );
  }, [sites]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card px-3.5 py-2.5 text-xs">
        <div className="text-muted-foreground">
          当前租户：<strong className="text-foreground">{tenant.name}</strong>
          {selectedOrgId && (
            <span className="ml-3">
              已选组织：<code className="font-mono text-foreground">{selectedOrgId}</code>
            </span>
          )}
        </div>
        {sites.length > 0 && (
          <div className="flex items-center gap-2">
            <Label htmlFor="org-ws-site" className="text-xs text-muted-foreground">
              Claim / 站点上下文
            </Label>
            <select
              id="org-ws-site"
              className={SELECT_CLS}
              value={selectedSiteId}
              onChange={(e) => setSelectedSiteId(e.target.value)}
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.displayName} ({s.clientId})
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      <Tabs defaultValue="orgs" className="space-y-4">
        <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
          <TabsTrigger value="orgs" className="text-xs">
            组织列表
          </TabsTrigger>
          <TabsTrigger value="teams" className="text-xs">
            团队管理
          </TabsTrigger>
          <TabsTrigger value="invitations" className="text-xs">
            邀请管理
          </TabsTrigger>
          <TabsTrigger value="roles" className="text-xs">
            角色与 Claim
          </TabsTrigger>
          <TabsTrigger value="api-keys" className="text-xs">
            API Keys
          </TabsTrigger>
        </TabsList>

        <TabsContent value="orgs" className="mt-0">
          <OrganizationsManagement
            readOnly={readOnly}
            onSelectOrganization={(org) => {
              setSelectedOrgId(org.id);
            }}
          />
        </TabsContent>

        <TabsContent value="teams" className="mt-0">
          <TeamsManagement organizationId={selectedOrgId || undefined} readOnly={readOnly} />
        </TabsContent>

        <TabsContent value="invitations" className="mt-0">
          <InvitationsManagement organizationId={selectedOrgId || undefined} readOnly={readOnly} />
        </TabsContent>

        <TabsContent value="roles" className="mt-0">
          <RolesPermissions
            organizationId={selectedOrgId || undefined}
            siteId={selectedSiteId || undefined}
            readOnly={readOnly}
          />
        </TabsContent>

        <TabsContent value="api-keys" className="mt-0">
          <ApiKeysManagement organizationId={selectedOrgId || undefined} readOnly={readOnly} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

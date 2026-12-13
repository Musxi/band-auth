import { useCallback, useEffect, useState } from "react";
import { SsoScimPortal, WebhooksManagement } from "@band-auth/react/admin";
import { Building2, Globe, Layers, MailPlus, MessageSquare, Palette, Sliders, Users, Webhook } from "lucide-react";
import { Label, Tabs, TabsContent, TabsList, TabsTrigger } from "@idp/ui";
import {
  adminApi,
  type SiteItem,
  type TenantListItem,
  type UserPoolItem,
} from "@/lib/admin-auth";
import { BrandingEditorPanel } from "@/modules/tenants/branding-editor-panel";
import { PoolCapabilitiesPanel } from "@/modules/tenants/pool-capabilities-panel";
import { PoolSmsGatewayPanel } from "@/modules/tenants/pool-sms-gateway-panel";
import { TenantDomainsPanel } from "@/modules/tenants/tenant-domains-panel";
import { TenantOrgWorkspace } from "@/modules/tenants/tenant-org-workspace";
import { TenantPoolsPanel } from "@/modules/tenants/tenant-pools-panel";
import { WorkspaceInvitationsPanel } from "@/modules/tenants/workspace-invitations-panel";

export interface TenantExtensionTabsProps {
  tenant: TenantListItem;
  sites: SiteItem[];
  capabilities: Record<string, boolean>;
  canManageTenant: boolean;
  stepUpActive?: boolean;
  onSecurityRefresh?: () => void;
  onNotice?: (message: string) => void;
  onReloadSites?: () => void;
}

/**
 * 租户扩展治理 Tabs 容器：
 * 集中挂载用户池、池能力、短信网关、自定义域名、品牌白标、管理员邀请、组织与角色、企业 SSO/SCIM 及 Webhook 管理。
 */
export function TenantExtensionTabs({
  tenant,
  sites,
  capabilities,
  canManageTenant,
  stepUpActive = false,
  onSecurityRefresh,
  onNotice,
  onReloadSites,
}: TenantExtensionTabsProps) {
  const [pools, setPools] = useState<UserPoolItem[]>([]);
  const [webhookPoolId, setWebhookPoolId] = useState("");

  const loadPools = useCallback(async () => {
    try {
      const res = await adminApi.listTenantPools(tenant.id);
      setPools(res.pools ?? []);
    } catch {
      setPools([]);
    }
  }, [tenant.id]);

  useEffect(() => {
    setWebhookPoolId("");
    void loadPools();
  }, [loadPools]);

  return (
    <Tabs defaultValue="pools" className="w-full space-y-4">
      <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
        <TabsTrigger value="pools" className="gap-1.5">
          <Layers className="h-3.5 w-3.5" />
          用户池
        </TabsTrigger>
        <TabsTrigger value="capabilities" className="gap-1.5">
          <Sliders className="h-3.5 w-3.5" />
          池能力
        </TabsTrigger>
        <TabsTrigger value="sms-gateway" className="gap-1.5">
          <MessageSquare className="h-3.5 w-3.5" />
          短信网关
        </TabsTrigger>
        <TabsTrigger value="domains" className="gap-1.5">
          <Globe className="h-3.5 w-3.5" />
          自定义域名
        </TabsTrigger>
        <TabsTrigger value="branding" className="gap-1.5">
          <Palette className="h-3.5 w-3.5" />
          品牌白标
        </TabsTrigger>
        <TabsTrigger value="workspace-invitations" className="gap-1.5">
          <MailPlus className="h-3.5 w-3.5" aria-hidden="true" />
          管理员邀请
        </TabsTrigger>
        <TabsTrigger value="org-workspace" className="gap-1.5">
          <Users className="h-3.5 w-3.5" />
          组织与角色
        </TabsTrigger>
        <TabsTrigger value="enterprise" className="gap-1.5">
          <Building2 className="h-3.5 w-3.5" />
          企业连接
        </TabsTrigger>
        <TabsTrigger value="webhooks" className="gap-1.5">
          <Webhook className="h-3.5 w-3.5" />
          Webhooks
        </TabsTrigger>
      </TabsList>

      <TabsContent value="pools" className="mt-0">
        <TenantPoolsPanel
          tenant={tenant}
          canManageTenant={canManageTenant}
          stepUpActive={stepUpActive}
          onPoolsChanged={setPools}
          onSecurityRefresh={onSecurityRefresh}
        />
      </TabsContent>

      <TabsContent value="capabilities" className="mt-0">
        <PoolCapabilitiesPanel
          tenant={tenant}
          pools={pools}
          platformCapabilities={capabilities}
          canManageTenant={canManageTenant}
          stepUpActive={stepUpActive}
          onCapabilitiesSaved={() => void loadPools()}
          onSecurityRefresh={onSecurityRefresh}
        />
      </TabsContent>

      <TabsContent value="sms-gateway" className="mt-0">
        <PoolSmsGatewayPanel
          tenant={tenant}
          pools={pools}
          canManageTenant={canManageTenant}
          stepUpActive={stepUpActive}
          onGatewayChanged={() => void loadPools()}
          onSecurityRefresh={onSecurityRefresh}
        />
      </TabsContent>

      <TabsContent value="domains" className="mt-0">
        <TenantDomainsPanel
          tenant={tenant}
          pools={pools}
          canManageTenant={canManageTenant}
          stepUpActive={stepUpActive}
          onSecurityRefresh={onSecurityRefresh}
        />
      </TabsContent>

      <TabsContent value="branding" className="mt-0">
        <BrandingEditorPanel
          tenant={tenant}
          pools={pools}
          sites={sites}
          canManageTenant={canManageTenant}
          onNotice={onNotice}
          onBrandingSaved={() => {
            void loadPools();
            onReloadSites?.();
          }}
        />
      </TabsContent>

      <TabsContent value="workspace-invitations" className="mt-0">
        <WorkspaceInvitationsPanel key={tenant.id} tenant={tenant} canManageTenant={canManageTenant} />
      </TabsContent>

      <TabsContent value="org-workspace" className="mt-0">
        <TenantOrgWorkspace tenant={tenant} sites={sites} readOnly={!canManageTenant} />
      </TabsContent>

      <TabsContent value="enterprise" className="mt-0">
        <SsoScimPortal tenantId={tenant.id} readOnly={!canManageTenant} />
      </TabsContent>

      <TabsContent value="webhooks" className="mt-0 space-y-3">
        {pools.length > 0 && (
          <div className="flex items-center gap-2 rounded-lg border border-border bg-card px-3.5 py-2 text-xs">
            <Label htmlFor="wh-pool-filter" className="text-xs text-muted-foreground">
              筛选用户池 Webhook
            </Label>
            <select
              id="wh-pool-filter"
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
              value={webhookPoolId}
              onChange={(e) => setWebhookPoolId(e.target.value)}
            >
              <option value="">全部用户池</option>
              {pools.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.slug})
                </option>
              ))}
            </select>
          </div>
        )}
        <WebhooksManagement
          tenantId={tenant.id}
          poolId={webhookPoolId || undefined}
          readOnly={!canManageTenant}
        />
      </TabsContent>
    </Tabs>
  );
}

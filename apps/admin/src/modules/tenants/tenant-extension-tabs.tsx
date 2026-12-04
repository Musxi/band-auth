import { useCallback, useEffect, useState } from "react";
import { Building2, Globe, Layers, Palette } from "lucide-react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  adminApi,
  type SiteItem,
  type TenantListItem,
  type UserPoolItem,
} from "@/lib/admin-auth";
import { BrandingEditorPanel } from "@/modules/tenants/branding-editor-panel";
import { TenantDomainsPanel } from "@/modules/tenants/tenant-domains-panel";
import { TenantEnterprisePanel } from "@/modules/tenants/tenant-enterprise-panel";
import { TenantPoolsPanel } from "@/modules/tenants/tenant-pools-panel";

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
 * 租户扩展治理 Tabs 容器：集中挂载用户池、自定义认证域名、品牌白标与企业连接面板。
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

  const loadPools = useCallback(async () => {
    try {
      const res = await adminApi.listTenantPools(tenant.id);
      setPools(res.pools ?? []);
    } catch {
      setPools([]);
    }
  }, [tenant.id]);

  useEffect(() => {
    void loadPools();
  }, [loadPools]);

  return (
    <Tabs defaultValue="pools" className="w-full space-y-4">
      <TabsList className="grid w-full grid-cols-2 sm:w-auto sm:inline-grid sm:grid-cols-4">
        <TabsTrigger value="pools" className="gap-1.5">
          <Layers className="h-3.5 w-3.5" />
          用户池
        </TabsTrigger>
        <TabsTrigger value="domains" className="gap-1.5">
          <Globe className="h-3.5 w-3.5" />
          自定义域名
        </TabsTrigger>
        <TabsTrigger value="branding" className="gap-1.5">
          <Palette className="h-3.5 w-3.5" />
          品牌白标
        </TabsTrigger>
        <TabsTrigger value="enterprise" className="gap-1.5">
          <Building2 className="h-3.5 w-3.5" />
          企业连接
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

      <TabsContent value="enterprise" className="mt-0">
        <TenantEnterprisePanel
          tenant={tenant}
          capabilities={capabilities}
          canManageTenant={canManageTenant}
        />
      </TabsContent>
    </Tabs>
  );
}

import { useEffect, useState } from "react";
import { Button } from "@idp/ui";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  adminApi,
  type SiteDetailResponse,
  type TenantDomainItem,
  type UserPoolItem,
} from "@/lib/admin-auth";
import { SiteClaimsTab } from "./site-claims-tab";
import { SiteBlindMatchTab, SiteConfigTab, SitePreviewTab } from "./site-config-and-blind-tabs";
import { SiteM2mTab } from "./site-m2m-tab";
import { SitePolicyTab } from "./site-policy-tab";
import { SiteSnippetsTab } from "./site-snippets-tab";

export interface SiteDetailSheetProps {
  activeSiteId: string | null;
  siteDetail: SiteDetailResponse | null;
  loadingDetail: boolean;
  canWriteSites: boolean;
  canDefineClaim: boolean;
  canToggleSiteStatus: boolean;
  isSuperAdmin: boolean;
  stepUpActive: boolean;
  canRotateSecret: boolean;
  sitePolicySubScope: "" | "tenant" | "site";
  sitePolicySilentSso: "" | "off" | "on" | "ask";
  sitePolicyMethods: string[];
  savingSitePolicy: boolean;
  rotatedSecret: {
    clientId: string;
    clientSecret: string;
    overlapExpiresAt: string | null;
  } | null;
  copiedRotated: boolean;
  blindType: "email" | "phone";
  blindValue: string;
  blindResult: {
    matched: boolean;
    sub?: string;
    authorizedAt?: string;
    quota: { used: number; limit: number };
  } | null;
  blindRunning: boolean;
  siteUsers: {
    masked: boolean;
    users: Array<{ sub: string; authorizedAt: string; email?: string; claims: Record<string, unknown> }>;
  } | null;
  drawerPreviewChecks: Array<{ name: string; passed: boolean; value: string }> | null;
  drawerPreviewRunning: boolean;
  onClose: () => void;
  onSubScopeChange: (v: "" | "tenant" | "site") => void;
  onSilentSsoChange: (v: "" | "off" | "on" | "ask") => void;
  onToggleMethod: (method: string, checked: boolean) => void;
  onSaveSitePolicy: (clearOverrides: boolean) => void;
  onSiteSaved: (message: string) => Promise<void> | void;
  onSecurityRefresh: () => void;
  onCopyRotated: () => void;
  onOpenRotate: () => void;
  onBlindTypeChange: (v: "email" | "phone") => void;
  onBlindValueChange: (v: string) => void;
  onRunBlindMatch: () => void;
  onRunPreview: () => void;
}

export function SiteDetailSheet(p: SiteDetailSheetProps) {
  const [pools, setPools] = useState<UserPoolItem[]>([]);
  const [domains, setDomains] = useState<TenantDomainItem[]>([]);

  const tenantId = p.siteDetail?.site.tenantId;
  useEffect(() => {
    if (!tenantId) {
      setPools([]);
      setDomains([]);
      return;
    }
    let active = true;
    void Promise.all([
      adminApi.listTenantPools(tenantId).catch(() => ({ pools: [] as UserPoolItem[] })),
      adminApi.listTenantDomains(tenantId).catch(() => ({ domains: [] as TenantDomainItem[] })),
    ]).then(([poolRes, domainRes]) => {
      if (!active) return;
      setPools(poolRes.pools);
      setDomains(domainRes.domains);
    });
    return () => {
      active = false;
    };
  }, [tenantId]);

  const activeSite = p.siteDetail?.site;
  const matchedPool = activeSite?.poolId
    ? pools.find((item) => item.id === activeSite.poolId)
    : undefined;
  const matchedDomain = activeSite?.authDomainId
    ? domains.find((item) => item.id === activeSite.authDomainId)
    : domains.find((item) => item.poolId === activeSite?.poolId && item.status === "active");

  return (
    <Sheet open={Boolean(p.activeSiteId)} onOpenChange={(open) => !open && p.onClose()}>
      <SheetContent side="right" className="w-full sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{p.siteDetail?.site.displayName ?? "站点详情"}</SheetTitle>
          <SheetDescription>
            Client ID: <span className="font-mono">{p.siteDetail?.site.clientId ?? p.activeSiteId}</span>
          </SheetDescription>
        </SheetHeader>

        {p.loadingDetail || !p.siteDetail ? (
          <div className="px-4 py-8 text-center text-xs text-muted-foreground">正在加载站点详情…</div>
        ) : (
          <div className="flex-1 overflow-y-auto px-4">
            <Tabs defaultValue="policy" className="space-y-4">
              <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
                <TabsTrigger value="policy" className="px-2 text-xs">
                  三层策略
                </TabsTrigger>
                <TabsTrigger value="config" className="px-2 text-xs">
                  基础与密钥
                </TabsTrigger>
                <TabsTrigger value="claims" className="px-2 text-xs">
                  自定义 Claims
                </TabsTrigger>
                <TabsTrigger value="blind" className="px-2 text-xs">
                  盲匹配/用户
                </TabsTrigger>
                <TabsTrigger value="m2m" className="px-2 text-xs">
                  M2M 权限
                </TabsTrigger>
                <TabsTrigger value="preview" className="px-2 text-xs">
                  预演连接
                </TabsTrigger>
                <TabsTrigger value="snippets" className="px-2 text-xs">
                  快速接入
                </TabsTrigger>
              </TabsList>

              <TabsContent value="policy">
                <SitePolicyTab
                  siteDetail={p.siteDetail}
                  canWriteSites={p.canWriteSites}
                  sitePolicySubScope={p.sitePolicySubScope}
                  sitePolicySilentSso={p.sitePolicySilentSso}
                  sitePolicyMethods={p.sitePolicyMethods}
                  savingSitePolicy={p.savingSitePolicy}
                  onSubScopeChange={p.onSubScopeChange}
                  onSilentSsoChange={p.onSilentSsoChange}
                  onToggleMethod={p.onToggleMethod}
                  onSavePolicy={p.onSaveSitePolicy}
                />
              </TabsContent>

              <TabsContent value="config">
                <SiteConfigTab
                  siteDetail={p.siteDetail}
                  canWriteSites={p.canWriteSites}
                  canToggleSiteStatus={p.canToggleSiteStatus}
                  isSuperAdmin={p.isSuperAdmin}
                  stepUpActive={p.stepUpActive}
                  canRotateSecret={p.canRotateSecret}
                  rotatedSecret={p.rotatedSecret}
                  copiedRotated={p.copiedRotated}
                  onCopyRotated={p.onCopyRotated}
                  onOpenRotate={p.onOpenRotate}
                  onSiteSaved={p.onSiteSaved}
                  onSecurityRefresh={p.onSecurityRefresh}
                />
              </TabsContent>

              <TabsContent value="claims">
                <SiteClaimsTab
                  siteDetail={p.siteDetail}
                  siteUsers={p.siteUsers}
                  canDefineClaim={p.canDefineClaim}
                  canWriteSites={p.canWriteSites}
                  isSuperAdmin={p.isSuperAdmin}
                  onRefreshSite={p.onSiteSaved}
                />
              </TabsContent>

              <TabsContent value="blind">
                <SiteBlindMatchTab
                  canWriteSites={p.canWriteSites}
                  blindType={p.blindType}
                  blindValue={p.blindValue}
                  blindResult={p.blindResult}
                  blindRunning={p.blindRunning}
                  siteUsers={p.siteUsers}
                  onBlindTypeChange={p.onBlindTypeChange}
                  onBlindValueChange={p.onBlindValueChange}
                  onRunBlindMatch={p.onRunBlindMatch}
                />
              </TabsContent>

              <TabsContent value="m2m">
                <SiteM2mTab
                  site={p.siteDetail.site}
                  canWriteSites={p.canWriteSites}
                  canRotateSecret={p.canRotateSecret}
                  rotatedSecret={p.rotatedSecret}
                  copiedRotated={p.copiedRotated}
                  onCopyRotated={p.onCopyRotated}
                  onOpenRotate={p.onOpenRotate}
                  onSiteSaved={p.onSiteSaved}
                />
              </TabsContent>

              <TabsContent value="preview">
                <SitePreviewTab
                  canWriteSites={p.canWriteSites}
                  previewRunning={p.drawerPreviewRunning}
                  previewChecks={p.drawerPreviewChecks}
                  onRunPreview={p.onRunPreview}
                />
              </TabsContent>

              <TabsContent value="snippets">
                <SiteSnippetsTab
                  site={p.siteDetail.site}
                  poolSlug={matchedPool?.slug}
                  customHostname={matchedDomain?.hostname}
                />
              </TabsContent>
            </Tabs>
          </div>
        )}

        <SheetFooter>
          <Button variant="outline" onClick={p.onClose}>
            关闭
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

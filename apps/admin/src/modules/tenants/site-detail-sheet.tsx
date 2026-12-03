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
import type { SiteDetailResponse } from "@/lib/admin-auth";
import { SiteClaimsTab } from "./site-claims-tab";
import { SiteBlindMatchTab, SiteConfigTab, SitePreviewTab } from "./site-config-and-blind-tabs";
import { SitePolicyTab } from "./site-policy-tab";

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
              <TabsList className="grid w-full grid-cols-5">
                <TabsTrigger value="policy" className="px-1 text-xs">
                  三层策略
                </TabsTrigger>
                <TabsTrigger value="config" className="px-1 text-xs">
                  基础与密钥
                </TabsTrigger>
                <TabsTrigger value="claims" className="px-1 text-xs">
                  自定义 Claims
                </TabsTrigger>
                <TabsTrigger value="blind" className="px-1 text-xs">
                  盲匹配/用户
                </TabsTrigger>
                <TabsTrigger value="preview" className="px-1 text-xs">
                  预演连接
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

              <TabsContent value="preview">
                <SitePreviewTab
                  canWriteSites={p.canWriteSites}
                  previewRunning={p.drawerPreviewRunning}
                  previewChecks={p.drawerPreviewChecks}
                  onRunPreview={p.onRunPreview}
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

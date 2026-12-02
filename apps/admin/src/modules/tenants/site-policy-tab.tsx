import { Badge, Button, Label } from "@idp/ui";
import { Switch } from "@/components/ui/switch";
import {
  LOGIN_METHOD_LABELS,
  POLICY_SOURCE_LABELS,
  type PolicySource,
  type SiteDetailResponse,
} from "@/lib/admin-auth";

export function SourceBadge({ source }: { source: PolicySource }) {
  const variant =
    source === "site" ? "default" : source === "tenant" ? "secondary" : "outline";
  return (
    <Badge variant={variant} className="text-[10px]">
      {POLICY_SOURCE_LABELS[source]}
    </Badge>
  );
}

export interface SitePolicyTabProps {
  siteDetail: SiteDetailResponse;
  canWriteSites: boolean;
  sitePolicySubScope: "" | "tenant" | "site";
  sitePolicySilentSso: "" | "off" | "on" | "ask";
  sitePolicyMethods: string[];
  savingSitePolicy: boolean;
  onSubScopeChange: (v: "" | "tenant" | "site") => void;
  onSilentSsoChange: (v: "" | "off" | "on" | "ask") => void;
  onToggleMethod: (method: string, checked: boolean) => void;
  onSavePolicy: (clearOverrides: boolean) => void;
}

export function SitePolicyTab({
  siteDetail,
  canWriteSites,
  sitePolicySubScope,
  sitePolicySilentSso,
  sitePolicyMethods,
  savingSitePolicy,
  onSubScopeChange,
  onSilentSsoChange,
  onToggleMethod,
  onSavePolicy,
}: SitePolicyTabProps) {
  return (
    <div className="space-y-4">
      <div className="space-y-2 rounded-md border border-border p-3 text-xs">
        <div className="font-medium text-foreground">当前生效策略与继承来源（平台 → 租户 → 站点）</div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">sub 作用域（subScope）</span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono font-medium">{siteDetail.site.effectivePolicy.subScope}</span>
            <SourceBadge source={siteDetail.site.effectivePolicy.sources.subScope} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">静默登录（silentSso）</span>
          <div className="flex items-center gap-1.5">
            <span className="font-mono font-medium">{siteDetail.site.effectivePolicy.silentSso}</span>
            <SourceBadge source={siteDetail.site.effectivePolicy.sources.silentSso} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">要求真实邮箱</span>
          <div className="flex items-center gap-1.5">
            <span>{siteDetail.site.effectivePolicy.requireRealEmail ? "是" : "否"}</span>
            <SourceBadge source={siteDetail.site.effectivePolicy.sources.requireRealEmail} />
          </div>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">登录方式来源</span>
          <SourceBadge source={siteDetail.site.effectivePolicy.sources.loginMethods} />
        </div>
      </div>

      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="sp-sub-scope" className="text-xs">
              站点 subScope 覆盖
            </Label>
            <select
              id="sp-sub-scope"
              disabled={!canWriteSites}
              value={sitePolicySubScope}
              onChange={(e) => onSubScopeChange(e.target.value as "" | "tenant" | "site")}
              className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="">继承租户</option>
              <option value="tenant">tenant</option>
              <option value="site">site</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="sp-silent-sso" className="text-xs">
              站点 silentSso 覆盖
            </Label>
            <select
              id="sp-silent-sso"
              disabled={!canWriteSites}
              value={sitePolicySilentSso}
              onChange={(e) => onSilentSsoChange(e.target.value as "" | "off" | "on" | "ask")}
              className="flex h-8 w-full rounded-md border border-input bg-background px-2.5 text-xs"
            >
              <option value="">继承租户</option>
              <option value="off">off</option>
              <option value="on">on</option>
              <option value="ask">ask</option>
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">站点登录方式</div>
          <div className="rounded-md border border-border">
            {[
              "email_password",
              "username_password",
              "passkey",
              "social_google",
              "social_github",
              "wechat_qr",
            ].map((method) => {
              const allowed = siteDetail.platformPolicy.loginMethods.includes(method);
              return (
                <div
                  key={method}
                  className="flex items-center justify-between border-b border-border px-3 py-2 text-xs last:border-0"
                >
                  <div className="flex items-center gap-2">
                    <span>{LOGIN_METHOD_LABELS[method] ?? method}</span>
                    {!allowed && <Badge variant="secondary">平台未开放</Badge>}
                  </div>
                  <Switch
                    checked={sitePolicyMethods.includes(method)}
                    disabled={!allowed || !canWriteSites}
                    aria-label={`站点登录方式 ${method}`}
                    onCheckedChange={(checked) => onToggleMethod(method, checked)}
                  />
                </div>
              );
            })}
          </div>
        </div>

        {canWriteSites && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={savingSitePolicy}
              onClick={() => onSavePolicy(true)}
            >
              清除站点覆盖（继承租户）
            </Button>
            <Button size="sm" disabled={savingSitePolicy} onClick={() => onSavePolicy(false)}>
              {savingSitePolicy ? "正在保存…" : "保存站点策略"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

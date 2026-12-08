import { useEffect, useState } from "react";
import { Badge, Button, Label, Switch } from "@idp/ui";
import {
  LOGIN_METHOD_LABELS,
  POLICY_SOURCE_LABELS,
  type ClaimPolicyConfig,
  type PolicySource,
  type SiteDetailResponse,
} from "@/lib/admin-auth";

export function SourceBadge({ source }: { source: PolicySource }) {
  const variant =
    source === "site" ? "default" : source === "tenant" ? "secondary" : "outline";
  return (
    <Badge variant={variant} className="text-xs">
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
  onSavePolicy: (clearOverrides: boolean, claimPolicy?: ClaimPolicyConfig | null) => void;
}

function readClaimPolicyFlags(siteDetail: SiteDetailResponse): {
  includeOrgClaims: boolean;
  includeSiteClaims: boolean;
} {
  const source: ClaimPolicyConfig | null | undefined =
    siteDetail.sitePolicy?.claimPolicy ?? siteDetail.site.effectivePolicy.claimPolicy;
  return {
    includeOrgClaims: Boolean(source?.includeOrgClaims),
    includeSiteClaims: Boolean(source?.includeSiteClaims),
  };
}

function formatEffectiveClaimPolicyLabel(claimPolicy?: ClaimPolicyConfig | null): string {
  const parts: string[] = [];
  if (claimPolicy?.includeOrgClaims) parts.push("组织身份");
  if (claimPolicy?.includeSiteClaims) parts.push("站点声明");
  return parts.length > 0 ? parts.join(" + ") : "未开启";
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
  const [includeOrgClaims, setIncludeOrgClaims] = useState(
    () => readClaimPolicyFlags(siteDetail).includeOrgClaims,
  );
  const [includeSiteClaims, setIncludeSiteClaims] = useState(
    () => readClaimPolicyFlags(siteDetail).includeSiteClaims,
  );

  useEffect(() => {
    const flags = readClaimPolicyFlags(siteDetail);
    setIncludeOrgClaims(flags.includeOrgClaims);
    setIncludeSiteClaims(flags.includeSiteClaims);
  }, [
    siteDetail.site.id,
    siteDetail.sitePolicy?.claimPolicy,
    siteDetail.site.effectivePolicy.claimPolicy,
  ]);

  function handleSubmitPolicy(clearOverrides: boolean) {
    if (!canWriteSites || savingSitePolicy) return;
    const nextClaimPolicy: ClaimPolicyConfig | null = clearOverrides
      ? null
      : {
          ...(siteDetail.sitePolicy?.claimPolicy ?? {}),
          includeOrgClaims,
          includeSiteClaims,
        };
    onSavePolicy(clearOverrides, nextClaimPolicy);
  }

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
        <div className="flex items-center justify-between gap-2">
          <span className="text-muted-foreground">OIDC 声明透出（claimPolicy）</span>
          <div className="flex items-center gap-1.5">
            <span>{formatEffectiveClaimPolicyLabel(siteDetail.site.effectivePolicy.claimPolicy)}</span>
            <SourceBadge source={siteDetail.site.effectivePolicy.sources.claimPolicy} />
          </div>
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
            {(() => {
              const allMethods = Object.keys(LOGIN_METHOD_LABELS);
              // 平台已开放的登录方式优先排前，未开放的置灰并排在后面
              const orderedMethods = [
                ...allMethods.filter((m) => siteDetail.platformPolicy.loginMethods.includes(m)),
                ...allMethods.filter((m) => !siteDetail.platformPolicy.loginMethods.includes(m)),
              ];
              return orderedMethods.map((method) => {
                const allowed = siteDetail.platformPolicy.loginMethods.includes(method);
                return (
                  <div
                    key={method}
                    className={`flex items-center justify-between border-b border-border px-3 py-2 text-xs last:border-0 ${!allowed ? "opacity-60" : ""}`}
                  >
                    <div className="flex items-center gap-2">
                      <span className={!allowed ? "text-muted-foreground" : undefined}>
                        {LOGIN_METHOD_LABELS[method] ?? method}
                      </span>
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
              });
            })()}
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-muted-foreground">
            OIDC 令牌声明透出（claimPolicy）
          </div>
          <div className="rounded-md border border-border">
            <div className="flex items-start justify-between gap-3 border-b border-border px-3 py-2.5 text-xs">
              <div className="space-y-0.5">
                <Label htmlFor="sp-claim-org" className="text-xs font-medium text-foreground">
                  透出当前组织身份（<code className="font-mono">includeOrgClaims</code>）
                </Label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  开启后在 <code className="font-mono">id_token</code> 与{" "}
                  <code className="font-mono">/oauth2/userinfo</code> 中按确定性规则自动附带{" "}
                  <code className="font-mono">org_id</code> /{" "}
                  <code className="font-mono">org_slug</code> /{" "}
                  <code className="font-mono">org_name</code> /{" "}
                  <code className="font-mono">org_role</code>
                  （单组织自动注入、多组织仅注入当前激活组织并返回{" "}
                  <code className="font-mono">org_ids</code>、无组织省略）。
                </p>
              </div>
              <Switch
                id="sp-claim-org"
                checked={includeOrgClaims}
                disabled={!canWriteSites || savingSitePolicy}
                aria-label="透出当前组织身份 includeOrgClaims"
                onCheckedChange={setIncludeOrgClaims}
              />
            </div>
            <div className="flex items-start justify-between gap-3 px-3 py-2.5 text-xs">
              <div className="space-y-0.5">
                <Label htmlFor="sp-claim-site" className="text-xs font-medium text-foreground">
                  透出站点自定义 Claim（<code className="font-mono">includeSiteClaims</code>）
                </Label>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  开启后自动将「站点声明」中配置的{" "}
                  <code className="font-mono">cidUserSiteClaim</code> 键值写入{" "}
                  <code className="font-mono">id_token</code> 与{" "}
                  <code className="font-mono">/oauth2/userinfo</code>（跳过协议保留字段）。
                </p>
              </div>
              <Switch
                id="sp-claim-site"
                checked={includeSiteClaims}
                disabled={!canWriteSites || savingSitePolicy}
                aria-label="透出站点自定义 Claim includeSiteClaims"
                onCheckedChange={setIncludeSiteClaims}
              />
            </div>
          </div>
        </div>

        {canWriteSites && (
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={savingSitePolicy}
              onClick={() => handleSubmitPolicy(true)}
            >
              清除站点覆盖（继承租户）
            </Button>
            <Button size="sm" disabled={savingSitePolicy} onClick={() => handleSubmitPolicy(false)}>
              {savingSitePolicy ? "正在保存…" : "保存站点策略"}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

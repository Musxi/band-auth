import { Badge, Button, Input, Label } from "@idp/ui";
import { Switch } from "@/components/ui/switch";
import {
  LOGIN_METHOD_LABELS,
  type PlatformPolicyData,
  type TenantListItem,
} from "@/lib/admin-auth";

export interface StepConfigFieldsProps {
  step: number;
  tenants: TenantListItem[];
  canCreateTenant: boolean;
  platformPolicy: PlatformPolicyData;
  createNewTenant: boolean;
  selectedTenantId: string;
  newTenantName: string;
  newTenantSlug: string;
  displayName: string;
  domain: string;
  contactEmail: string;
  redirectUri: string;
  postLogoutUri: string;
  backchannelUri: string;
  selectedMethods: string[];
  subScope: "" | "tenant" | "site";
  silentSso: "" | "off" | "on" | "ask";
  onCreateNewTenantChange: (v: boolean) => void;
  onSelectedTenantIdChange: (v: string) => void;
  onNewTenantNameChange: (v: string) => void;
  onNewTenantSlugChange: (v: string) => void;
  onDisplayNameChange: (v: string) => void;
  onDomainChange: (v: string) => void;
  onContactEmailChange: (v: string) => void;
  onRedirectUriChange: (v: string) => void;
  onPostLogoutUriChange: (v: string) => void;
  onBackchannelUriChange: (v: string) => void;
  onToggleMethod: (method: string, checked: boolean) => void;
  onSubScopeChange: (v: "" | "tenant" | "site") => void;
  onSilentSsoChange: (v: "" | "off" | "on" | "ask") => void;
}

export function StepConfigFields(p: StepConfigFieldsProps) {
  if (p.step === 0) {
    return (
      <div className="space-y-3">
        {p.canCreateTenant && (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              variant={!p.createNewTenant ? "default" : "outline"}
              disabled={p.tenants.length === 0}
              onClick={() => p.onCreateNewTenantChange(false)}
            >
              选择已有租户
            </Button>
            <Button
              type="button"
              size="sm"
              variant={p.createNewTenant ? "default" : "outline"}
              onClick={() => p.onCreateNewTenantChange(true)}
            >
              新建租户
            </Button>
          </div>
        )}

        {!p.createNewTenant ? (
          <div className="space-y-1.5">
            <Label htmlFor="wiz-tenant-select">所属租户</Label>
            <select
              id="wiz-tenant-select"
              value={p.selectedTenantId}
              onChange={(e) => p.onSelectedTenantIdChange(e.target.value)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
            >
              {p.tenants.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.slug})
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="wiz-tenant-name">新租户名称</Label>
              <Input
                id="wiz-tenant-name"
                placeholder="例如：星辰学院"
                value={p.newTenantName}
                onChange={(e) => p.onNewTenantNameChange(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wiz-tenant-slug">租户标识（slug）</Label>
              <Input
                id="wiz-tenant-slug"
                placeholder="例如：star-academy"
                value={p.newTenantSlug}
                onChange={(e) => p.onNewTenantSlugChange(e.target.value)}
              />
            </div>
          </div>
        )}
      </div>
    );
  }

  if (p.step === 1) {
    return (
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="wiz-site-name">站点名称</Label>
          <Input
            id="wiz-site-name"
            placeholder="例如：星辰门户主站"
            value={p.displayName}
            onChange={(e) => p.onDisplayNameChange(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="wiz-site-domain">站点主域名（可选）</Label>
            <Input
              id="wiz-site-domain"
              placeholder="portal.example.com"
              value={p.domain}
              onChange={(e) => p.onDomainChange(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wiz-site-contact">技术联系人邮箱（可选）</Label>
            <Input
              id="wiz-site-contact"
              type="email"
              placeholder="ops@example.com"
              value={p.contactEmail}
              onChange={(e) => p.onContactEmailChange(e.target.value)}
            />
          </div>
        </div>
      </div>
    );
  }

  if (p.step === 2) {
    return (
      <div className="space-y-3">
        <div className="space-y-1.5">
          <Label htmlFor="wiz-redirect-uri">登录回调地址（redirect_uris，生产必须 https）</Label>
          <Input
            id="wiz-redirect-uri"
            placeholder="https://portal.example.com/api/auth/callback"
            value={p.redirectUri}
            onChange={(e) => p.onRedirectUriChange(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            pairwise 站点支持多个同 host+port 回调地址（用逗号分隔），禁止通配符 * 与 #fragment。
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wiz-post-logout">退出回跳地址（post_logout_redirect_uris，可选）</Label>
          <Input
            id="wiz-post-logout"
            placeholder="https://portal.example.com/logged-out"
            value={p.postLogoutUri}
            onChange={(e) => p.onPostLogoutUriChange(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="wiz-backchannel">Back-Channel Logout 接收地址（可选）</Label>
          <Input
            id="wiz-backchannel"
            placeholder="https://portal.example.com/api/auth/backchannel-logout"
            value={p.backchannelUri}
            onChange={(e) => p.onBackchannelUriChange(e.target.value)}
          />
        </div>
      </div>
    );
  }

  if (p.step === 3) {
    return (
      <div className="space-y-2.5">
        <p className="text-xs text-muted-foreground">
          受平台总开关约束：仅展示平台已开放的登录方式，且每个站点至少保留 1 种。
        </p>
        <div className="rounded-md border border-border">
          {[
            "email_password",
            "username_password",
            "passkey",
            "social_google",
            "social_github",
            "wechat_qr",
          ].map((method) => {
            const platformAllowed = p.platformPolicy.loginMethods.includes(method);
            return (
              <div
                key={method}
                className="flex items-center justify-between border-b border-border px-3 py-2.5 text-sm last:border-0"
              >
                <div className="flex items-center gap-2">
                  <span>{LOGIN_METHOD_LABELS[method] ?? method}</span>
                  {!platformAllowed && <Badge variant="secondary">平台未开放</Badge>}
                </div>
                <Switch
                  checked={p.selectedMethods.includes(method)}
                  disabled={!platformAllowed}
                  aria-label={LOGIN_METHOD_LABELS[method] ?? method}
                  onCheckedChange={(checked) => p.onToggleMethod(method, checked)}
                />
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (p.step === 4) {
    return (
      <div className="space-y-3">
        <div className="space-y-1 rounded-md border border-border bg-muted/30 p-3 text-xs">
          <div className="font-medium text-foreground">平台强制安全基线（自动直写 D1）</div>
          <div className="text-muted-foreground">
            confidential client · subjectType=pairwise · requirePKCE=S256 · enableEndSession=true ·
            skipConsent=true · 禁用 refresh_token
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="wiz-sub-scope">sub 作用域覆盖（subScope）</Label>
            <select
              id="wiz-sub-scope"
              value={p.subScope}
              onChange={(e) => p.onSubScopeChange(e.target.value as "" | "tenant" | "site")}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
            >
              <option value="">继承租户默认</option>
              <option value="tenant">tenant（同租户各站一致）</option>
              <option value="site">site（每站点独立）</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="wiz-silent-sso">静默登录覆盖（silentSso）</Label>
            <select
              id="wiz-silent-sso"
              value={p.silentSso}
              onChange={(e) => p.onSilentSsoChange(e.target.value as "" | "off" | "on" | "ask")}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
            >
              <option value="">继承租户默认</option>
              <option value="off">off（始终显示交互页）</option>
              <option value="on">on（顶层 prompt=none）</option>
              <option value="ask">ask（提示确认）</option>
            </select>
          </div>
        </div>
      </div>
    );
  }

  return null;
}

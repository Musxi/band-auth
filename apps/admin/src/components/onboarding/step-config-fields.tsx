import { Badge, Button, Input, Label, Switch } from "@idp/ui";
import {
  LOGIN_METHOD_LABELS,
  type LoginUiMode,
  type PlatformPolicyData,
  type TenantDomainItem,
  type TenantListItem,
  type UserPoolItem,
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
  pools: UserPoolItem[];
  domains: TenantDomainItem[];
  poolMode: "existing" | "new";
  selectedPoolId: string;
  newPoolName: string;
  newPoolSlug: string;
  newPoolSignupEnabled: boolean;
  authDomainId: string;
  loginUiMode: LoginUiMode;
  customLoginUrl: string;
  customAccountUrl: string;
  allowedCorsOriginsText: string;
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
  onPoolModeChange: (v: "existing" | "new") => void;
  onSelectedPoolIdChange: (v: string) => void;
  onNewPoolNameChange: (v: string) => void;
  onNewPoolSlugChange: (v: string) => void;
  onNewPoolSignupEnabledChange: (v: boolean) => void;
  onAuthDomainIdChange: (v: string) => void;
  onLoginUiModeChange: (v: LoginUiMode) => void;
  onCustomLoginUrlChange: (v: string) => void;
  onCustomAccountUrlChange: (v: string) => void;
  onAllowedCorsOriginsTextChange: (v: string) => void;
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
  const activeTenantSlug = p.createNewTenant
    ? p.newTenantSlug.trim().toLowerCase() || "tenant"
    : p.tenants.find((t) => t.id === p.selectedTenantId)?.slug ?? "tenant";

  const candidateDomains = p.domains.filter(
    (d) => p.poolMode === "existing" && (!p.selectedPoolId || d.poolId === p.selectedPoolId),
  );

  if (p.step === 0) {
    return (
      <div className="space-y-4">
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

        <div className="space-y-2.5 rounded-md border border-border bg-[var(--surface-header)] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-medium text-foreground">用户池隔离归属（User Pool）</div>
              <p className="text-xs text-muted-foreground">
                同池应用共享账号与会话；独立用户池账号与密码完全隔离。
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={p.poolMode === "existing" ? "default" : "outline"}
                onClick={() => p.onPoolModeChange("existing")}
              >
                使用已有用户池
              </Button>
              <Button
                type="button"
                size="sm"
                variant={p.poolMode === "new" ? "default" : "outline"}
                onClick={() => p.onPoolModeChange("new")}
              >
                新建独立用户池
              </Button>
            </div>
          </div>

          {p.poolMode === "existing" ? (
            <div className="space-y-1">
              <Label htmlFor="wiz-pool-select" className="text-xs">
                目标用户池
              </Label>
              <select
                id="wiz-pool-select"
                value={p.selectedPoolId}
                onChange={(e) => p.onSelectedPoolIdChange(e.target.value)}
                className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs"
              >
                {p.pools.length === 0 ? (
                  <option value="">默认主池（main）</option>
                ) : (
                  p.pools.map((pool) => (
                    <option key={pool.id} value={pool.id}>
                      {pool.name} ({pool.slug}){pool.isDefault ? " · 默认主池" : ""}
                    </option>
                  ))
                )}
              </select>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="wiz-new-pool-name" className="text-xs">
                    新用户池名称
                  </Label>
                  <Input
                    id="wiz-new-pool-name"
                    placeholder="例如：外部客户池"
                    value={p.newPoolName}
                    onChange={(e) => p.onNewPoolNameChange(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="wiz-new-pool-slug" className="text-xs">
                    用户池 Slug
                  </Label>
                  <Input
                    id="wiz-new-pool-slug"
                    placeholder="例如：customers"
                    value={p.newPoolSlug}
                    onChange={(e) => p.onNewPoolSlugChange(e.target.value)}
                    className="h-8 font-mono text-xs"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between rounded border border-border bg-background px-2.5 py-1.5">
                <span className="text-xs text-muted-foreground">开放新池端用户自主注册</span>
                <Switch
                  checked={p.newPoolSignupEnabled}
                  aria-label="开放新池端用户自主注册"
                  onCheckedChange={p.onNewPoolSignupEnabledChange}
                />
              </div>
            </div>
          )}
        </div>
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
        <div className="space-y-1.5">
          <Label htmlFor="wiz-auth-domain">认证入口地址（Issuer）</Label>
          <select
            id="wiz-auth-domain"
            value={p.authDomainId}
            onChange={(e) => p.onAuthDomainIdChange(e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs shadow-xs"
          >
            <option value="">
              平台兜底路径：/t/{activeTenantSlug}/（免配 DNS，自动关闭 Passkey）
            </option>
            {candidateDomains.map((d) => (
              <option key={d.id} value={d.id}>
                自定义域名：https://{d.hostname}（{d.status}）
              </option>
            ))}
          </select>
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
    const allMethods = Object.keys(LOGIN_METHOD_LABELS);
    // 平台已开放的登录方式优先排前，未开放的置灰并排在后面
    const orderedMethods = [
      ...allMethods.filter((m) => p.platformPolicy.loginMethods.includes(m)),
      ...allMethods.filter((m) => !p.platformPolicy.loginMethods.includes(m)),
    ];
    return (
      <div className="space-y-2.5">
        <p className="text-xs text-muted-foreground">
          受平台总开关约束：平台已开放的登录方式优先排前并可勾选，未开放项已置灰锁定；每个站点至少保留 1 种。
        </p>
        <div className="rounded-md border border-border">
          {orderedMethods.map((method) => {
            const platformAllowed = p.platformPolicy.loginMethods.includes(method);
            return (
              <div
                key={method}
                className={`flex items-center justify-between border-b border-border px-3 py-2.5 text-sm last:border-0 ${!platformAllowed ? "opacity-60" : ""}`}
              >
                <div className="flex items-center gap-2">
                  <span className={!platformAllowed ? "text-muted-foreground" : undefined}>
                    {LOGIN_METHOD_LABELS[method] ?? method}
                  </span>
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
        <div className="space-y-1 rounded-md border border-border bg-[var(--surface-header)] p-3 text-xs">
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
              <option value="">继承用户池/租户默认</option>
              <option value="tenant">pool/tenant（同池各应用一致）</option>
              <option value="site">app/site（每应用独立）</option>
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

        <div className="space-y-2.5 rounded-md border border-border p-3">
          <div className="space-y-1.5">
            <Label htmlFor="wiz-login-ui-mode" className="text-xs">
              登录界面承载模式（三档可选）
            </Label>
            <select
              id="wiz-login-ui-mode"
              value={p.loginUiMode}
              onChange={(e) => p.onLoginUiModeChange(e.target.value as LoginUiMode)}
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-xs"
            >
              <option value="hosted">hosted · 托管白标登录页（默认，零开发）</option>
              <option value="embedded">embedded · React 组件嵌入（@idp/react）</option>
              <option value="custom">custom · 完全自建登录页（@idp/js + /oauth2/continue）</option>
            </select>
          </div>

          {p.loginUiMode === "custom" && (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="wiz-custom-login-url" className="text-xs">
                  自建登录页 URL（必填）
                </Label>
                <Input
                  id="wiz-custom-login-url"
                  placeholder="https://app.example.com/auth/login"
                  value={p.customLoginUrl}
                  onChange={(e) => p.onCustomLoginUrlChange(e.target.value)}
                  className="h-8 font-mono text-xs"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="wiz-custom-account-url" className="text-xs">
                  自建账号页 URL（可选）
                </Label>
                <Input
                  id="wiz-custom-account-url"
                  placeholder="https://app.example.com/account"
                  value={p.customAccountUrl}
                  onChange={(e) => p.onCustomAccountUrlChange(e.target.value)}
                  className="h-8 font-mono text-xs"
                />
              </div>
            </div>
          )}

          {p.loginUiMode !== "hosted" && (
            <div className="space-y-1">
              <Label htmlFor="wiz-cors-origins" className="text-xs">
                允许跨域调用 Origin（allowedCorsOrigins，逗号或换行分隔，禁止 *）
              </Label>
              <Input
                id="wiz-cors-origins"
                placeholder="https://app.example.com"
                value={p.allowedCorsOriginsText}
                onChange={(e) => p.onAllowedCorsOriginsTextChange(e.target.value)}
                className="h-8 font-mono text-xs"
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  return null;
}

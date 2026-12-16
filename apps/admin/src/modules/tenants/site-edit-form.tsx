import { useEffect, useState } from "react";
import { Lock, Power, Save } from "lucide-react";
import {
  Badge,
  Button,
  Input,
  Label,
  StatusText,
  Switch,
} from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminApi,
  type AccountUiMode,
  type LoginUiMode,
  type SiteItem,
  type TenantDomainItem,
  type UserPoolItem,
} from "@/lib/admin-auth";

export interface SiteEditFormProps {
  site: SiteItem;
  canWriteSites: boolean;
  canToggleStatus: boolean;
  isSuperAdmin: boolean;
  stepUpActive: boolean;
  onSaved: (message: string) => Promise<void> | void;
  onSecurityRefresh: () => void;
}

/** 将换行或逗号分隔的多行文本规范化为去重非空字符串数组 */
function parseDelimitedList(raw: string): string[] {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const part of raw.split(/[\r\n,]+/)) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      items.push(trimmed);
    }
  }
  return items;
}

/**
 * 站点基础配置编辑与启停控制表单（对接 PATCH /platform/sites/:siteId）。
 * 状态切换走 HighRiskDialog（必填原因 + TOTP Step-Up）。
 */
export function SiteEditForm({
  site,
  canWriteSites,
  canToggleStatus,
  isSuperAdmin,
  stepUpActive,
  onSaved,
  onSecurityRefresh,
}: SiteEditFormProps) {
  const [displayName, setDisplayName] = useState(site.displayName);
  const [domain, setDomain] = useState(site.domain ?? "");
  const [contactEmail, setContactEmail] = useState(site.contactEmail ?? "");
  const [logoUrl, setLogoUrl] = useState(site.logoUrl ?? "");
  const [redirectUrisText, setRedirectUrisText] = useState(site.redirectUris.join("\n"));
  const [postLogoutText, setPostLogoutText] = useState(site.postLogoutRedirectUris.join("\n"));
  const [backchannelLogoutUri, setBackchannelLogoutUri] = useState(site.backchannelLogoutUri ?? "");
  const [requireRealEmail, setRequireRealEmail] = useState(site.requireRealEmail);
  const [allowedDomainsText, setAllowedDomainsText] = useState(site.allowedEmailDomains.join("\n"));
  const [introspectionMode, setIntrospectionMode] = useState<"enabled" | "off">(
    site.introspectionMode === "enabled" ? "enabled" : "off",
  );
  const [verified, setVerified] = useState(site.verified);
  const [poolId, setPoolId] = useState(site.poolId ?? "");
  const [authDomainId, setAuthDomainId] = useState(site.authDomainId ?? "");
  const [loginUiMode, setLoginUiMode] = useState<LoginUiMode>(site.loginUiMode ?? "hosted");
  const [customLoginUrl, setCustomLoginUrl] = useState(site.customLoginUrl ?? "");
  const [customAccountUrl, setCustomAccountUrl] = useState(site.customAccountUrl ?? "");
  const [accountUiMode, setAccountUiMode] = useState<AccountUiMode>(site.accountUiMode ?? "hosted");
  const [siteUrl, setSiteUrl] = useState(site.siteUrl ?? "");
  const [allowedCorsOriginsText, setAllowedCorsOriginsText] = useState(
    (site.allowedCorsOrigins ?? []).join("\n"),
  );
  const [pools, setPools] = useState<UserPoolItem[]>([]);
  const [domains, setDomains] = useState<TenantDomainItem[]>([]);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [statusDialogOpen, setStatusDialogOpen] = useState(false);

  useEffect(() => {
    setDisplayName(site.displayName);
    setDomain(site.domain ?? "");
    setContactEmail(site.contactEmail ?? "");
    setLogoUrl(site.logoUrl ?? "");
    setRedirectUrisText(site.redirectUris.join("\n"));
    setPostLogoutText(site.postLogoutRedirectUris.join("\n"));
    setBackchannelLogoutUri(site.backchannelLogoutUri ?? "");
    setRequireRealEmail(site.requireRealEmail);
    setAllowedDomainsText(site.allowedEmailDomains.join("\n"));
    setIntrospectionMode(site.introspectionMode === "enabled" ? "enabled" : "off");
    setVerified(site.verified);
    setPoolId(site.poolId ?? "");
    setAuthDomainId(site.authDomainId ?? "");
    setLoginUiMode(site.loginUiMode ?? "hosted");
    setCustomLoginUrl(site.customLoginUrl ?? "");
    setCustomAccountUrl(site.customAccountUrl ?? "");
    setAccountUiMode(site.accountUiMode ?? "hosted");
    setSiteUrl(site.siteUrl ?? "");
    setAllowedCorsOriginsText((site.allowedCorsOrigins ?? []).join("\n"));
    setError("");
  }, [site]);

  useEffect(() => {
    let active = true;
    void Promise.all([
      adminApi.listTenantPools(site.tenantId).catch(() => ({ pools: [] as UserPoolItem[] })),
      adminApi.listTenantDomains(site.tenantId).catch(() => ({ domains: [] as TenantDomainItem[] })),
    ]).then(([poolRes, domainRes]) => {
      if (!active) return;
      setPools(poolRes.pools);
      setDomains(domainRes.domains);
    });
    return () => {
      active = false;
    };
  }, [site.tenantId]);

  const nextStatus: "active" | "disabled" = site.status === "active" ? "disabled" : "active";

  async function handleSaveConfig() {
    const trimmedName = displayName.trim();
    if (trimmedName.length < 2 || trimmedName.length > 80) {
      setError("站点名称长度需在 2~80 个字符之间");
      return;
    }
    const redirectUris = parseDelimitedList(redirectUrisText);
    if (redirectUris.length === 0) {
      setError("至少需要配置一个合法的回调地址（redirectUris）");
      return;
    }
    if (loginUiMode === "custom" && !customLoginUrl.trim()) {
      setError("自建登录页模式（custom）必须填写 customLoginUrl");
      return;
    }
    if (accountUiMode === "custom" && !customAccountUrl.trim()) {
      setError("自建账号页模式（custom）必须填写 customAccountUrl");
      return;
    }

    setSaving(true);
    setError("");
    try {
      const payload: Record<string, unknown> = {
        displayName: trimmedName,
        domain: domain.trim(),
        contactEmail: contactEmail.trim(),
        logoUrl: logoUrl.trim(),
        redirectUris,
        postLogoutRedirectUris: parseDelimitedList(postLogoutText),
        backchannelLogoutUri: backchannelLogoutUri.trim(),
        requireRealEmail,
        allowedEmailDomains: parseDelimitedList(allowedDomainsText).map((d) => d.toLowerCase()),
        introspectionMode,
        ...(!site.poolLocked && poolId ? { poolId } : {}),
        authDomainId: authDomainId || null,
        loginUiMode,
        customLoginUrl: customLoginUrl.trim() || null,
        customAccountUrl: customAccountUrl.trim() || null,
        accountUiMode,
        siteUrl: siteUrl.trim() || null,
        allowedCorsOrigins: parseDelimitedList(allowedCorsOriginsText),
      };
      if (isSuperAdmin) {
        payload.verified = verified;
      }

      await adminApi.updateSite(site.id, payload);
      await onSaved(`已保存站点「${trimmedName}」的基础配置。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存站点配置失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* 站点启停状态卡片 */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">站点运行状态</span>
            <StatusText
              tone={site.status === "active" ? "nominal" : "danger"}
              label={site.status === "active" ? "运行中（active）" : "已停用（disabled）"}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            停用站点将同步禁用 OAuth Client、撤销活跃访问令牌并写入 Outbox 事件，需 TOTP Step-Up 确认。
          </p>
        </div>
        {canToggleStatus && (
          <Button
            size="sm"
            variant={site.status === "active" ? "destructive" : "outline"}
            onClick={() => setStatusDialogOpen(true)}
          >
            <Power className="mr-1.5 size-3.5" aria-hidden="true" />
            {site.status === "active" ? "停用站点" : "恢复启用"}
          </Button>
        )}
      </div>

      {/* 站点基础与 OIDC 配置在线编辑表单 */}
      <div className="space-y-3 rounded-md border border-border p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="font-medium text-foreground">编辑站点基础与 OIDC 配置</div>
          <Badge variant="outline" className="font-mono text-xs">
            subStrategy: {site.subStrategy}
          </Badge>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="site-edit-name" className="text-xs">
              站点名称（displayName）
            </Label>
            <Input
              id="site-edit-name"
              disabled={!canWriteSites}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="例如：课程门户"
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="site-edit-domain" className="text-xs">
              站点主域名（domain）
            </Label>
            <Input
              id="site-edit-domain"
              disabled={!canWriteSites}
              value={domain}
              onChange={(e) => setDomain(e.target.value)}
              placeholder="例如：portal.example.edu"
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="site-edit-email" className="text-xs">
              联系邮箱（contactEmail）
            </Label>
            <Input
              id="site-edit-email"
              type="email"
              disabled={!canWriteSites}
              value={contactEmail}
              onChange={(e) => setContactEmail(e.target.value)}
              placeholder="security@example.edu"
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="site-edit-logo" className="text-xs">
              站点 Logo URL（logoUrl）
            </Label>
            <Input
              id="site-edit-logo"
              disabled={!canWriteSites}
              value={logoUrl}
              onChange={(e) => setLogoUrl(e.target.value)}
              placeholder="https://example.edu/logo.png"
              className="h-8 text-xs"
            />
          </div>
        </div>

        <div className="space-y-1">
          <Label htmlFor="site-edit-redirects" className="text-xs">
            回调地址白名单（redirectUris，每行或逗号分隔）
          </Label>
          <textarea
            id="site-edit-redirects"
            disabled={!canWriteSites}
            rows={3}
            value={redirectUrisText}
            onChange={(e) => setRedirectUrisText(e.target.value)}
            placeholder="https://app.example.com/auth/callback"
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
          />
          {site.subStrategy === "pairwise" && (
            <p className="text-xs text-[var(--status-warning)]">
              提示：当前站点为 pairwise sub 策略，所有 redirectUris 必须保持相同主机名（host），否则保存会被拒绝。
            </p>
          )}
        </div>

        <div className="space-y-1">
          <Label htmlFor="site-edit-post-logout" className="text-xs">
            登出后回调地址（postLogoutRedirectUris，每行或逗号分隔，可选）
          </Label>
          <textarea
            id="site-edit-post-logout"
            disabled={!canWriteSites}
            rows={2}
            value={postLogoutText}
            onChange={(e) => setPostLogoutText(e.target.value)}
            placeholder="https://app.example.com/"
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="site-edit-backchannel" className="text-xs">
            后端登出回调（backchannelLogoutUri，HTTPS，可选）
          </Label>
          <Input
            id="site-edit-backchannel"
            disabled={!canWriteSites}
            value={backchannelLogoutUri}
            onChange={(e) => setBackchannelLogoutUri(e.target.value)}
            placeholder="https://app.example.com/api/oidc/backchannel-logout"
            className="h-8 font-mono text-xs"
          />
        </div>

        <div className="space-y-1">
          <Label htmlFor="site-edit-allowed-domains" className="text-xs">
            允许的邮箱域名白名单（allowedEmailDomains，每行或逗号分隔，留空不限制）
          </Label>
          <textarea
            id="site-edit-allowed-domains"
            disabled={!canWriteSites}
            rows={2}
            value={allowedDomainsText}
            onChange={(e) => setAllowedDomainsText(e.target.value)}
            placeholder="example.edu&#10;alumni.example.edu"
            className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
          />
        </div>

        <div className="space-y-2.5 rounded-md border border-border bg-[var(--surface-header)] p-2.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="site-edit-pool" className="text-xs">
                  所属用户池（poolId）
                </Label>
                {site.poolLocked && (
                  <Badge variant="secondary" className="gap-1 text-xs">
                    <Lock className="size-3" />
                    已锁定
                  </Badge>
                )}
              </div>
              <select
                id="site-edit-pool"
                disabled={!canWriteSites || Boolean(site.poolLocked)}
                value={poolId}
                onChange={(e) => {
                  setPoolId(e.target.value);
                  setAuthDomainId("");
                }}
                className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs disabled:opacity-60"
              >
                {pools.length === 0 ? (
                  <option value={poolId}>{poolId || "默认主池"}</option>
                ) : (
                  pools.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.slug}){p.isDefault ? " · 默认" : ""}
                    </option>
                  ))
                )}
              </select>
              {site.poolLocked && (
                <p className="text-xs text-[var(--status-warning)]">
                  该应用已有用户授权/登录记录，禁止跨池迁移。
                </p>
              )}
            </div>

            <div className="space-y-1">
              <Label htmlFor="site-edit-auth-domain" className="text-xs">
                绑定认证域名（authDomainId）
              </Label>
              <select
                id="site-edit-auth-domain"
                disabled={!canWriteSites}
                value={authDomainId}
                onChange={(e) => setAuthDomainId(e.target.value)}
                className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs disabled:opacity-60"
              >
                <option value="">平台兜底路径（/t/{site.tenantSlug}/）</option>
                {domains
                  .filter((d) => !poolId || d.poolId === poolId)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      https://{d.hostname}（{d.status}）
                    </option>
                  ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="space-y-1">
              <Label htmlFor="site-edit-ui-mode" className="text-xs">
                登录界面模式（loginUiMode）
              </Label>
              <select
                id="site-edit-ui-mode"
                disabled={!canWriteSites}
                value={loginUiMode}
                onChange={(e) => setLoginUiMode(e.target.value as LoginUiMode)}
                className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="hosted">hosted（托管页）</option>
                <option value="embedded">embedded（组件嵌入）</option>
                <option value="custom">custom（完全自建）</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="site-edit-custom-login" className="text-xs">
                自建登录页 URL（customLoginUrl）
              </Label>
              <Input
                id="site-edit-custom-login"
                disabled={!canWriteSites}
                value={customLoginUrl}
                onChange={(e) => setCustomLoginUrl(e.target.value)}
                placeholder="https://app.example.com/auth/login"
                className="h-8 font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="site-edit-custom-account" className="text-xs">
                自建账号页 URL（customAccountUrl）
              </Label>
              <Input
                id="site-edit-custom-account"
                disabled={!canWriteSites}
                value={customAccountUrl}
                onChange={(e) => setCustomAccountUrl(e.target.value)}
                placeholder="https://app.example.com/account"
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="site-edit-account-ui-mode" className="text-xs">
                账号界面模式（accountUiMode）
              </Label>
              <select
                id="site-edit-account-ui-mode"
                disabled={!canWriteSites}
                value={accountUiMode}
                onChange={(e) => setAccountUiMode(e.target.value as AccountUiMode)}
                className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="hosted">hosted（托管账号页）</option>
                <option value="embedded">embedded（组件嵌入）</option>
                <option value="custom">custom（完全自建）</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="site-edit-site-url" className="text-xs">
                业务站首页 URL（siteUrl，用于「返回网站」）
              </Label>
              <Input
                id="site-edit-site-url"
                disabled={!canWriteSites}
                value={siteUrl}
                onChange={(e) => setSiteUrl(e.target.value)}
                placeholder="https://app.example.com"
                className="h-8 font-mono text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="site-edit-cors" className="text-xs">
              允许跨域浏览器 Origin（allowedCorsOrigins，每行或逗号分隔，禁止 *）
            </Label>
            <textarea
              id="site-edit-cors"
              disabled={!canWriteSites}
              rows={2}
              value={allowedCorsOriginsText}
              onChange={(e) => setAllowedCorsOriginsText(e.target.value)}
              placeholder="https://app.example.com"
              className="w-full rounded-md border border-input bg-background px-2.5 py-1.5 font-mono text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="site-edit-introspection" className="text-xs">
              Token 内省（introspectionMode）
            </Label>
            <select
              id="site-edit-introspection"
              disabled={!canWriteSites}
              value={introspectionMode}
              onChange={(e) => setIntrospectionMode(e.target.value === "enabled" ? "enabled" : "off")}
              className="flex h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="off">off（关闭）</option>
              <option value="enabled">enabled（开启）</option>
            </select>
          </div>

          <div className="flex items-center justify-between rounded-md border border-border bg-[var(--surface-header)] px-2.5 py-1.5">
            <span className="text-xs">要求真实邮箱</span>
            <Switch
              checked={requireRealEmail}
              disabled={!canWriteSites}
              aria-label="站点要求真实邮箱"
              onCheckedChange={setRequireRealEmail}
            />
          </div>

          <div className="flex items-center justify-between rounded-md border border-border bg-[var(--surface-header)] px-2.5 py-1.5">
            <div>
              <div className="text-xs">已认证元数据</div>
              {!isSuperAdmin && (
                <div className="text-xs text-muted-foreground">仅 Super Admin 可改</div>
              )}
            </div>
            <Switch
              checked={verified}
              disabled={!canWriteSites || !isSuperAdmin}
              aria-label="站点已认证元数据"
              onCheckedChange={setVerified}
            />
          </div>
        </div>

        {canWriteSites && (
          <div className="flex justify-end pt-1">
            <Button size="sm" disabled={saving} onClick={() => void handleSaveConfig()}>
              <Save className="mr-1.5 size-3.5" aria-hidden="true" />
              {saving ? "正在保存…" : "保存站点配置"}
            </Button>
          </div>
        )}
      </div>

      <HighRiskDialog
        open={statusDialogOpen}
        onOpenChange={setStatusDialogOpen}
        title={
          nextStatus === "disabled"
            ? `确认停用站点「${site.displayName}」？`
            : `确认恢复启用站点「${site.displayName}」？`
        }
        desc={
          nextStatus === "disabled"
            ? "停用后将立即禁用该 OIDC Client、撤销其下发的所有访问令牌并写入 site_disabled 事件。"
            : "恢复启用后该 OIDC Client 将重新接受授权请求（所属租户须处于 active 状态）。"
        }
        confirmText={nextStatus === "disabled" ? "确认停用站点" : "确认恢复站点"}
        destructive={nextStatus === "disabled"}
        stepUpActive={stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          if (!reason.trim()) {
            throw new Error("请填写操作原因（将记入不可篡改审计日志）");
          }
          await adminApi.updateSite(site.id, {
            status: nextStatus,
            reason: reason.trim(),
            totpCode,
          });
          onSecurityRefresh();
          await onSaved(
            `站点「${site.displayName}」已切换为 ${nextStatus === "active" ? "运行中" : "已停用"}。`,
          );
        }}
      />
    </div>
  );
}

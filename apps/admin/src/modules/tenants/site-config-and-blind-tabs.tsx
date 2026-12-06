import { Check, CheckCircle2, Copy, KeyRound, Play, Search } from "lucide-react";
import { Badge, Button, Input, StatusText } from "@idp/ui";
import type { SiteDetailResponse } from "@/lib/admin-auth";
import { SiteEditForm } from "./site-edit-form";

export function SiteConfigTab({
  siteDetail,
  canWriteSites,
  canToggleSiteStatus,
  isSuperAdmin,
  stepUpActive,
  canRotateSecret,
  rotatedSecret,
  copiedRotated,
  onCopyRotated,
  onOpenRotate,
  onSiteSaved,
  onSecurityRefresh,
}: {
  siteDetail: SiteDetailResponse;
  canWriteSites: boolean;
  canToggleSiteStatus: boolean;
  isSuperAdmin: boolean;
  stepUpActive: boolean;
  canRotateSecret: boolean;
  rotatedSecret: {
    clientId: string;
    clientSecret: string;
    overlapExpiresAt: string | null;
  } | null;
  copiedRotated: boolean;
  onCopyRotated: () => void;
  onOpenRotate: () => void;
  onSiteSaved: (message: string) => Promise<void> | void;
  onSecurityRefresh: () => void;
}) {
  return (
    <div className="space-y-4 text-xs">
      <div className="space-y-1.5 rounded-md border border-border p-3">
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">所属租户</span>
          <span className="font-medium">{siteDetail.site.tenantName}</span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">安全四字段基线</span>
          <span className="text-right font-mono">
            {siteDetail.site.securityBaseline.subjectType} · PKCE=
            {siteDetail.site.securityBaseline.requirePKCE ? "S256" : "off"} · EndSession=
            {siteDetail.site.securityBaseline.enableEndSession ? "on" : "off"} · SkipConsent=
            {siteDetail.site.securityBaseline.skipConsent ? "on" : "off"}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">回调地址（redirectUris）</span>
          <span className="break-all text-right font-mono">
            {siteDetail.site.redirectUris.join(", ")}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-muted-foreground">已审核元数据（verified）</span>
          <StatusText
            tone={siteDetail.site.verified ? "nominal" : "neutral"}
            label={siteDetail.site.verified ? "已认证" : "未认证"}
          />
        </div>
      </div>

      <SiteEditForm
        site={siteDetail.site}
        canWriteSites={canWriteSites}
        canToggleStatus={canToggleSiteStatus}
        isSuperAdmin={isSuperAdmin}
        stepUpActive={stepUpActive}
        onSaved={onSiteSaved}
        onSecurityRefresh={onSecurityRefresh}
      />

      {rotatedSecret && (
        <div className="space-y-2 rounded-md border border-[var(--status-warning)]/40 bg-[var(--status-warning-soft)] p-3">
          <div className="flex items-center gap-1.5 font-semibold text-[var(--status-warning)]">
            <KeyRound className="size-4" />
            新 client_secret（仅显示一次）
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <code
              data-testid="rotated-client-secret"
              className="select-all break-all rounded bg-background px-1.5 py-0.5 font-mono"
            >
              {rotatedSecret.clientSecret}
            </code>
            <Button size="sm" variant="outline" onClick={onCopyRotated}>
              {copiedRotated ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
            </Button>
          </div>
          {rotatedSecret.overlapExpiresAt && (
            <div className="text-xs text-muted-foreground tabular-nums">
              旧密钥将在 {new Date(rotatedSecret.overlapExpiresAt).toLocaleString("zh-CN")} 前并存有效
            </div>
          )}
        </div>
      )}

      {canRotateSecret && (
        <div className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
          <div>
            <div className="font-medium text-foreground">非破坏性轮换 client_secret</div>
            <div className="text-muted-foreground">
              新旧密钥在重叠窗口内并存有效，需通过高危 TOTP step-up 二次确认
            </div>
          </div>
          <Button size="sm" variant="destructive" onClick={onOpenRotate}>
            轮换密钥
          </Button>
        </div>
      )}
    </div>
  );
}

export function SiteBlindMatchTab({
  canWriteSites,
  blindType,
  blindValue,
  blindResult,
  blindRunning,
  siteUsers,
  onBlindTypeChange,
  onBlindValueChange,
  onRunBlindMatch,
}: {
  canWriteSites: boolean;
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
  onBlindTypeChange: (v: "email" | "phone") => void;
  onBlindValueChange: (v: string) => void;
  onRunBlindMatch: () => void;
}) {
  return (
    <div className="space-y-4 text-xs">
      <div className="space-y-2.5 rounded-md border border-border p-3">
        <div className="font-medium text-foreground">盲匹配（FR-B24，不回传 PII）</div>
        <div className="flex flex-wrap gap-2">
          <select
            aria-label="盲匹配标识符类型"
            value={blindType}
            onChange={(e) => onBlindTypeChange(e.target.value as "email" | "phone")}
            className="h-8 rounded-md border border-input bg-background px-2 text-xs"
          >
            <option value="email">邮箱</option>
            <option value="phone">手机号</option>
          </select>
          <Input
            className="h-8 min-w-[160px] flex-1 text-xs"
            placeholder="输入完整邮箱或手机号…"
            value={blindValue}
            onChange={(e) => onBlindValueChange(e.target.value)}
          />
          <Button
            size="sm"
            disabled={blindRunning || !blindValue.trim() || !canWriteSites}
            onClick={onRunBlindMatch}
          >
            <Search className="mr-1 size-3.5" />
            查询
          </Button>
        </div>
        {blindResult && (
          <div className="space-y-1 rounded bg-[var(--surface-header)] p-2.5 font-mono">
            <div>matched: {String(blindResult.matched)}</div>
            {blindResult.sub && <div className="break-all">sub: {blindResult.sub}</div>}
            {blindResult.authorizedAt && <div>authorizedAt: {blindResult.authorizedAt}</div>}
            <div className="text-muted-foreground tabular-nums">
              今日配额：{blindResult.quota.used} / {blindResult.quota.limit}
            </div>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-medium">本站已授权用户</span>
          {siteUsers?.masked && <Badge variant="secondary">pairwise 已脱敏</Badge>}
        </div>
        <div className="divide-y divide-border rounded-md border border-border">
          {!siteUsers || siteUsers.users.length === 0 ? (
            <div className="p-3 text-muted-foreground">暂无授权用户记录</div>
          ) : (
            siteUsers.users.map((u) => (
              <div key={u.sub} className="space-y-0.5 p-2.5">
                <div className="break-all font-mono text-foreground">{u.sub}</div>
                <div className="text-xs text-muted-foreground tabular-nums">
                  授权时间：{new Date(u.authorizedAt).toLocaleString("zh-CN")}
                  {u.email ? ` · ${u.email}` : ""}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function SitePreviewTab({
  canWriteSites,
  previewRunning,
  previewChecks,
  onRunPreview,
}: {
  canWriteSites: boolean;
  previewRunning: boolean;
  previewChecks: Array<{ name: string; passed: boolean; value: string }> | null;
  onRunPreview: () => void;
}) {
  return (
    <div className="space-y-3 text-xs">
      <div className="space-y-2 rounded-md border border-border p-3">
        <div className="font-medium">配置一致性预演 ticket 校验</div>
        <p className="text-muted-foreground">
          签发绑定 issuer / clientId / redirectUri 的 D1 预演票据并立即执行一致性守卫校验。
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={previewRunning || !canWriteSites}
          onClick={onRunPreview}
        >
          <Play className="mr-1.5 size-3.5" />
          {previewRunning ? "正在校验…" : "发起并验证预演票据"}
        </Button>
      </div>

      {previewChecks && (
        <div className="space-y-1.5 rounded-md border border-[var(--status-success)]/40 bg-[var(--status-success-soft)] p-3">
          <div className="flex items-center gap-1.5 font-medium text-[var(--status-success)]">
            <CheckCircle2 className="size-4" />
            预演校验全部通过
          </div>
          {previewChecks.map((c) => (
            <div key={c.name} className="flex justify-between gap-2">
              <span className="text-muted-foreground">{c.name}</span>
              <span className="font-mono">{c.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

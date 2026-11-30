import { useEffect, useState } from "react";
import { KeyRound, ShieldAlert, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminApi,
  ROLE_LABELS,
  type AdminMeResponse,
  type AdminsListResponse,
  type SiteItem,
  type TenantListItem,
} from "@/lib/admin-auth";

export function AdminsModule({
  me,
  onSecurityRefresh,
}: {
  me: AdminMeResponse;
  onSecurityRefresh: () => void;
}) {
  const [data, setData] = useState<AdminsListResponse | null>(null);
  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [sites, setSites] = useState<SiteItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  // 授予角色表单
  const [grantEmail, setGrantEmail] = useState("");
  const [grantRole, setGrantRole] = useState("operator");
  const [grantTenantId, setGrantTenantId] = useState("");
  const [grantSiteId, setGrantSiteId] = useState("");
  const [grantDialogOpen, setGrantDialogOpen] = useState(false);

  // 撤销授权弹窗
  const [revokeTarget, setRevokeTarget] = useState<{ id: string; label: string } | null>(null);

  // 当前管理员 2FA 绑定 / Step-Up
  const [setupInfo, setSetupInfo] = useState<{
    secret: string;
    otpauthUri: string;
    backupCodes: string[];
  } | null>(null);
  const [totpInput, setTotpInput] = useState("");
  const [stepUpCode, setStepUpCode] = useState("");
  const [verifying, setVerifying] = useState(false);

  const canManage = me.access.canManageAdmins;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [adminsRes, tenantsRes, sitesRes] = await Promise.all([
        adminApi.listAdmins(),
        adminApi.listTenants(),
        adminApi.listSites(),
      ]);
      setData(adminsRes);
      setTenants(tenantsRes.tenants);
      setSites(sitesRes.sites);
      if (!grantTenantId && tenantsRes.tenants[0]?.id) {
        setGrantTenantId(tenantsRes.tenants[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载管理员列表失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function handleStart2faSetup() {
    setError("");
    try {
      const res = await adminApi.setup2fa();
      setSetupInfo(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "初始化 2FA 失败");
    }
  }

  async function handleVerify2fa() {
    setVerifying(true);
    setError("");
    try {
      await adminApi.verify2fa(totpInput.trim());
      setSetupInfo(null);
      setTotpInput("");
      setNotice("已完成管理员 TOTP 2FA 绑定，且当前会话已自动获得 5 分钟高危 step-up 授权。");
      onSecurityRefresh();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "TOTP 验证失败");
    } finally {
      setVerifying(false);
    }
  }

  async function handleManualStepUp() {
    setVerifying(true);
    setError("");
    try {
      await adminApi.stepUp(stepUpCode.trim());
      setStepUpCode("");
      setNotice("TOTP step-up 校验成功，有效期 5 分钟。");
      onSecurityRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "step-up 校验失败");
    } finally {
      setVerifying(false);
    }
  }

  const tenantSites = sites.filter((s) => s.tenantId === grantTenantId);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">管理员与角色</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          基于官方 Better Auth admin + access 插件的四层最小权限模型、复合键租户授权与管理员强制 2FA
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="rounded-md border border-emerald-500/40 bg-emerald-500/5 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-400"
        >
          {notice}
        </div>
      )}

      {/* 当前管理员 2FA 与 Step-Up 状态卡片 */}
      <Card>
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm font-medium">我的后台强认证状态（FR-B31 / FR-B33）</CardTitle>
              <CardDescription>
                后台所有管理写操作强制要求启用 TOTP 2FA，高危操作需 5 分钟内完成 step-up
              </CardDescription>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={me.security.twoFactorEnabled ? "default" : "destructive"}>
                {me.security.twoFactorEnabled ? "2FA 已启用" : "2FA 未启用"}
              </Badge>
              <Badge variant={me.security.stepUpActive ? "default" : "secondary"}>
                {me.security.stepUpActive ? "Step-Up 有效" : "Step-Up 未激活"}
              </Badge>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-xs">
          {!me.security.twoFactorEnabled ? (
            <div className="space-y-3">
              {!setupInfo ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                  <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
                    <ShieldAlert className="size-4 shrink-0" />
                    当前账号尚未绑定 TOTP，所有管理写接口均会被服务端拦截（403 two_factor_required）。
                  </div>
                  <Button size="sm" onClick={() => void handleStart2faSetup()}>
                    <KeyRound className="mr-1.5 size-3.5" />
                    立即绑定 TOTP 2FA
                  </Button>
                </div>
              ) : (
                <div className="rounded-md border border-border p-3.5 space-y-2.5">
                  <div className="font-medium">1. 将密钥录入身份验证器（TOTP Secret）</div>
                  <div className="rounded bg-muted p-2 font-mono break-all select-all">
                    {setupInfo.secret}
                  </div>
                  <div className="text-muted-foreground">
                    请妥善保存一次性备份码：{setupInfo.backupCodes.slice(0, 4).join(" · ")}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <Input
                      className="h-8 w-44 text-xs"
                      inputMode="numeric"
                      maxLength={6}
                      placeholder="输入 6 位 TOTP 验证码"
                      value={totpInput}
                      onChange={(e) => setTotpInput(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                    />
                    <Button
                      size="sm"
                      disabled={verifying || totpInput.length !== 6}
                      onClick={() => void handleVerify2fa()}
                    >
                      确认激活 2FA
                    </Button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-muted-foreground">
                <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
                {me.security.stepUpActive && me.security.stepUpExpiresAt
                  ? `高危操作 step-up 有效期至 ${new Date(me.security.stepUpExpiresAt).toLocaleTimeString("zh-CN")}`
                  : "如需执行高危操作，可在此提前校验 TOTP 或在操作确认弹窗中现场验证。"}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  className="h-8 w-36 text-xs"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="6 位 TOTP 码"
                  value={stepUpCode}
                  onChange={(e) => setStepUpCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                />
                <Button
                  size="sm"
                  variant="outline"
                  disabled={verifying || stepUpCode.length !== 6}
                  onClick={() => void handleManualStepUp()}
                >
                  刷新 Step-Up
                </Button>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 授予管理员角色（仅 Super Admin） */}
      {canManage && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium">授予管理员角色</CardTitle>
            <CardDescription>支持授予平台角色（super_admin/operator/auditor）或租户/站点复合键角色</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
              <div className="space-y-1">
                <Label htmlFor="grant-email" className="text-xs">
                  目标用户邮箱
                </Label>
                <Input
                  id="grant-email"
                  type="email"
                  placeholder="operator@example.com"
                  value={grantEmail}
                  onChange={(e) => setGrantEmail(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="grant-role" className="text-xs">
                  角色
                </Label>
                <select
                  id="grant-role"
                  value={grantRole}
                  onChange={(e) => setGrantRole(e.target.value)}
                  className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                >
                  <option value="super_admin">super_admin（平台超管）</option>
                  <option value="operator">operator（平台运维）</option>
                  <option value="auditor">auditor（平台只读审计）</option>
                  <option value="tenant_admin">tenant_admin（租户管理员）</option>
                  <option value="site_admin">site_admin（站点管理员）</option>
                </select>
              </div>

              {(grantRole === "tenant_admin" || grantRole === "site_admin") && (
                <div className="space-y-1">
                  <Label htmlFor="grant-tenant" className="text-xs">
                    所属租户
                  </Label>
                  <select
                    id="grant-tenant"
                    value={grantTenantId}
                    onChange={(e) => {
                      setGrantTenantId(e.target.value);
                      setGrantSiteId("");
                    }}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  >
                    <option value="">请选择租户</option>
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {grantRole === "site_admin" && (
                <div className="space-y-1">
                  <Label htmlFor="grant-site" className="text-xs">
                    所属站点
                  </Label>
                  <select
                    id="grant-site"
                    value={grantSiteId}
                    onChange={(e) => setGrantSiteId(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  >
                    <option value="">请选择站点</option>
                    {tenantSites.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="mt-3 flex justify-end">
              <Button
                size="sm"
                disabled={!grantEmail.trim()}
                onClick={() => setGrantDialogOpen(true)}
              >
                <UserPlus className="mr-1.5 size-3.5" />
                授予角色
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 角色列表 */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">平台级管理员</CardTitle>
            <CardDescription>存于官方 user.role 字段，受 Better Auth access 插件约束</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {loading && !data ? (
              <div className="text-muted-foreground">正在加载…</div>
            ) : !data || data.platformAdmins.length === 0 ? (
              <div className="text-muted-foreground">暂无平台管理员</div>
            ) : (
              data.platformAdmins.map((u) => (
                <div
                  key={u.userId}
                  className="flex items-center justify-between gap-2 border-b border-border py-2 last:border-0"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{u.name || u.email}</div>
                    <div className="truncate text-muted-foreground">{u.email}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge variant="outline">{ROLE_LABELS[u.role] ?? u.role}</Badge>
                    <Badge variant={u.twoFactorEnabled ? "default" : "secondary"}>
                      {u.twoFactorEnabled ? "2FA" : "未绑 2FA"}
                    </Badge>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">租户 / 站点级复合键授权</CardTitle>
            <CardDescription>严格校验 (tenantId, siteId)，杜绝跨租户或同租户跨站越权</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {loading && !data ? (
              <div className="text-muted-foreground">正在加载…</div>
            ) : !data || data.scopedAdmins.length === 0 ? (
              <div className="text-muted-foreground">暂无租户或站点级管理员授权</div>
            ) : (
              data.scopedAdmins.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center justify-between gap-2 border-b border-border py-2 last:border-0"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-foreground">{g.email}</div>
                    <div className="truncate text-muted-foreground">
                      {g.tenantName}
                      {g.siteName ? ` / ${g.siteName}` : "（全租户）"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Badge variant="secondary">{ROLE_LABELS[g.role] ?? g.role}</Badge>
                    {canManage && (
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={`撤销 ${g.email} 授权`}
                        className="size-7 text-destructive"
                        onClick={() => setRevokeTarget({ id: g.id, label: `${g.email} (${g.role})` })}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <HighRiskDialog
        open={grantDialogOpen}
        onOpenChange={setGrantDialogOpen}
        title="确认授予管理员角色？"
        desc={`将向 ${grantEmail} 授予 ${grantRole} 权限，该变更将记入不可篡改审计日志。`}
        confirmText="确认授权"
        destructive={false}
        stepUpActive={me.security.stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          await adminApi.grantAdmin({
            email: grantEmail.trim(),
            role: grantRole,
            tenantId: grantTenantId || undefined,
            siteId: grantRole === "site_admin" ? grantSiteId || undefined : undefined,
            reason,
            totpCode,
          });
          setGrantEmail("");
          setNotice("角色授权成功并已写入审计日志。");
          onSecurityRefresh();
          await load();
        }}
      />

      <HighRiskDialog
        open={Boolean(revokeTarget)}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
        title="确认撤销管理员授权？"
        desc={`撤销 ${revokeTarget?.label ?? ""} 后，对方将立即丧失对应租户/站点管理权限。`}
        confirmText="确认撤销"
        stepUpActive={me.security.stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          if (!revokeTarget) return;
          await adminApi.revokeAdmin(revokeTarget.id, { reason, totpCode });
          setNotice("已撤销管理员授权并写入审计日志。");
          onSecurityRefresh();
          await load();
        }}
      />
    </div>
  );
}

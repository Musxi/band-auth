import { useEffect, useState } from "react";
import { ExternalLink, ShieldAlert, ShieldCheck, Trash2, UserPlus } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
} from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminApi,
  resolvePortalAccountUrl,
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

  const canManage = me.access.canManageAdmins;
  const securitySettingsUrl = `${resolvePortalAccountUrl()}#security`;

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

  const tenantSites = sites.filter((s) => s.tenantId === grantTenantId);
  const needsRequired2FA = me.security.requireAdmin2FA && !me.security.twoFactorEnabled;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">管理员与角色</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            基于四层最小权限模型的平台与租户/站点角色管理、分级角色授权与安全策略
          </p>
        </div>
        <Button size="sm" variant="outline" asChild>
          <a href={securitySettingsUrl}>
            <ShieldCheck className="mr-1.5 size-3.5" aria-hidden="true" />
            个人安全设置（2FA / 密码）
            <ExternalLink className="ml-1.5 size-3" aria-hidden="true" />
          </a>
        </Button>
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

      {/* 仅在服务端全局开启强制管理员 2FA 且当前账号尚未启用时提示 */}
      {needsRequired2FA && (
        <Card className="border-amber-500/40 bg-amber-500/10">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-xs">
            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-300">
              <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
              <span>当前平台已开启全局强制管理员 2FA，请先完成双因素认证绑定后再执行管理写操作。</span>
            </div>
            <Button size="sm" asChild>
              <a href={securitySettingsUrl}>前往个人安全设置开启 2FA</a>
            </Button>
          </CardContent>
        </Card>
      )}

      {/* 授予管理员角色（仅 Super Admin） */}
      {canManage && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium">授予管理员角色</CardTitle>
            <CardDescription>支持授予平台角色或租户、站点级精细权限</CardDescription>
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
                  <option value="super_admin">平台超级管理员</option>
                  <option value="operator">平台运维管理员</option>
                  <option value="auditor">平台只读审计员</option>
                  <option value="tenant_admin">租户管理员</option>
                  <option value="site_admin">站点管理员</option>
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
                <UserPlus className="mr-1.5 size-3.5" aria-hidden="true" />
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
            <CardDescription>拥有全局平台治理或只读审计权限的账号清单</CardDescription>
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
                      {u.twoFactorEnabled ? "已开启 2FA" : "未开启 2FA"}
                    </Badge>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium">租户 / 站点级授权</CardTitle>
            <CardDescription>按租户与站点边界严格隔离管理权限，防止跨边界越权访问</CardDescription>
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
                        <Trash2 className="size-3.5" aria-hidden="true" />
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
        desc={`将向 ${grantEmail} 授予 ${ROLE_LABELS[grantRole] ?? grantRole} 权限，该变更将记入不可篡改审计日志。`}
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

import { useEffect, useState } from "react";
import { M2M_SCOPES, type M2mScope } from "@idp/contracts";
import { Badge, Button, PanelHeader } from "@idp/ui";
import { Check, Copy, KeyRound, Save, Terminal } from "lucide-react";
import { adminApi, type SiteItem } from "@/lib/admin-auth";

export interface SiteM2mTabProps {
  site: SiteItem;
  canWriteSites: boolean;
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
}

const M2M_SCOPE_META: Record<M2mScope, { label: string; desc: string }> = {
  "users:read": { label: "读取用户目录", desc: "按 pairwise sub 查询当前池内已授权用户资料" },
  "users:manage": { label: "管理用户状态", desc: "创建用户、封禁/解封及吊销设备会话" },
  "claims:write": { label: "写入自定义 Claims", desc: "为指定 sub 写入站点租户级扩展 Claims" },
  "audit:read": { label: "读取审计日志", desc: "拉取当前用户池/站点范围的安全审计记录" },
  "orgs:manage": { label: "管理组织成员", desc: "服务端代操作用户池下的组织与成员结构" },
  "sso:manage": { label: "管理企业 SSO", desc: "配置与维护所属池的 SAML/OIDC 企业连接" },
  "webhooks:manage": { label: "管理 Webhook", desc: "配置事件订阅端点与查看投递回执" },
  "widgets:issue": { label: "签发 Widget 短期令牌", desc: "允许站点后端调用 /platform/widgets/token 签发管理组件 JWT" },
};

/**
 * 站点级 M2M 服务端权限（Scopes）与机对机 Basic Auth 凭据管理标签页。
 */
export function SiteM2mTab({
  site,
  canWriteSites,
  canRotateSecret,
  rotatedSecret,
  copiedRotated,
  onCopyRotated,
  onOpenRotate,
  onSiteSaved,
}: SiteM2mTabProps) {
  const [selectedScopes, setSelectedScopes] = useState<M2mScope[]>(() => site.m2mScopes ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setSelectedScopes(site.m2mScopes ?? []);
    setError("");
    setNotice("");
  }, [site.id, site.m2mScopes]);

  function toggleScope(scope: M2mScope, checked: boolean) {
    setSelectedScopes((prev) => {
      if (checked) return prev.includes(scope) ? prev : [...prev, scope];
      return prev.filter((item) => item !== scope);
    });
  }

  async function handleSaveScopes() {
    if (!canWriteSites || saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await adminApi.updateSite(site.id, { m2mScopes: selectedScopes });
      const msg = `已更新站点「${site.displayName}」的 M2M 授权作用域（${selectedScopes.length} 项）`;
      setNotice(msg);
      await onSiteSaved(msg);
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存 M2M 作用域失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 text-xs">
      <section className="overflow-hidden rounded-[8px] border border-border bg-card">
        <PanelHeader
          title="服务端 M2M 权限作用域（m2mScopes）"
          description="授权该站点后端使用 client_id + client_secret 通过 HTTP Basic Auth 调用 /platform/m2m/* 与 /platform/widgets/token。"
          status={<Badge variant="outline">{selectedScopes.length} 项已授权</Badge>}
        />
        <div className="space-y-3 p-4">
          {error && (
            <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-md border border-[var(--status-success)]/40 bg-[var(--status-success-soft)] px-3 py-2 text-[var(--status-success)]">
              {notice}
            </div>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            {M2M_SCOPES.map((scope) => {
              const meta = M2M_SCOPE_META[scope];
              const checked = selectedScopes.includes(scope);
              return (
                <label
                  key={scope}
                  className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border p-2.5 hover:bg-[var(--surface-header)]"
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 size-3.5 accent-primary"
                    checked={checked}
                    disabled={!canWriteSites || saving}
                    onChange={(e) => toggleScope(scope, e.target.checked)}
                  />
                  <div className="space-y-0.5">
                    <div className="font-medium text-foreground">
                      {meta.label}{" "}
                      <code className="rounded bg-muted px-1 py-0.5 font-mono text-xs">
                        {scope}
                      </code>
                    </div>
                    <p className="text-xs text-muted-foreground">{meta.desc}</p>
                  </div>
                </label>
              );
            })}
          </div>

          <Button
            type="button"
            size="sm"
            disabled={!canWriteSites || saving}
            onClick={() => void handleSaveScopes()}
          >
            <Save className="mr-1.5 size-3.5" />
            {saving ? "保存中..." : "保存 M2M 授权范围"}
          </Button>
        </div>
      </section>

      <section className="overflow-hidden rounded-[8px] border border-border bg-card">
        <PanelHeader
          title={
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="size-4 text-primary" />
              <span>M2M Basic Auth 凭据与无停机密钥轮换</span>
            </span>
          }
        />
        <div className="space-y-3 p-4">
          <div className="space-y-1 rounded-md border border-border p-2.5">
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">Client ID（Basic 用户名）</span>
              <code className="font-mono">{site.clientId}</code>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-muted-foreground">重叠期旧密钥状态</span>
              <span className="tabular-nums">
                {site.secretOverlapExpiresAt
                  ? `并存有效至 ${new Date(site.secretOverlapExpiresAt).toLocaleString("zh-CN")}`
                  : "当前无旧密钥在重叠期内"}
              </span>
            </div>
          </div>

          {rotatedSecret && (
            <div className="space-y-1.5 rounded-md border border-[var(--status-warning)]/40 bg-[var(--status-warning-soft)] p-2.5">
              <div className="font-semibold text-[var(--status-warning)]">
                新 client_secret（仅展示一次）
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <code className="select-all break-all rounded bg-background px-1.5 py-0.5 font-mono">
                  {rotatedSecret.clientSecret}
                </code>
                <Button size="sm" variant="outline" onClick={onCopyRotated}>
                  {copiedRotated ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                </Button>
              </div>
            </div>
          )}

          {canRotateSecret && (
            <Button type="button" size="sm" variant="destructive" onClick={onOpenRotate}>
              <KeyRound className="mr-1.5 size-3.5" />
              轮换 M2M / OIDC 密钥
            </Button>
          )}

          <div className="space-y-1 rounded-md border border-border/70 bg-[var(--surface-header)] p-2.5">
            <div className="flex items-center gap-1 font-medium text-foreground">
              <Terminal className="size-3.5" />
              调用示例（服务端签发 15 分钟 Widget Token）
            </div>
            <pre className="overflow-x-auto font-mono text-xs leading-relaxed text-muted-foreground">
{`curl -X POST "<issuer>/platform/widgets/token" \\
  -u "${site.clientId}:$CLIENT_SECRET" \\
  -H "Content-Type: application/json" \\
  -d '{"actorSub":"<sub_in_pool>","scopes":["widgets:users:read","widgets:orgs:manage"]}'`}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}

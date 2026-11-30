import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import {
  adminApi,
  LOGIN_METHOD_LABELS,
  type AdminMeResponse,
  type PlatformPolicyData,
} from "@/lib/admin-auth";

export function PoliciesModule({
  me,
  onSecurityRefresh,
}: {
  me: AdminMeResponse;
  onSecurityRefresh: () => void;
}) {
  const [policy, setPolicy] = useState<PlatformPolicyData | null>(null);
  const [allMethods, setAllMethods] = useState<string[]>([]);
  const [capabilities, setCapabilities] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);

  const canEdit = me.access.canManagePlatformPolicy;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await adminApi.getPlatformPolicy();
      setPolicy(res.policy);
      setAllMethods(res.allLoginMethods);
      setCapabilities(res.capabilities);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载平台策略失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  function togglePlatformMethod(method: string, enabled: boolean) {
    if (!policy) return;
    setError("");
    if (!enabled && policy.loginMethods.length <= 1) {
      setError("平台级至少必须开启一种登录方式");
      return;
    }
    const next = enabled
      ? [...new Set([...policy.loginMethods, method])]
      : policy.loginMethods.filter((m) => m !== method);
    setPolicy({ ...policy, loginMethods: next });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">平台策略与通道</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            三层策略顶层基线（平台 → 租户 → 站点）；下层租户与站点不得开启平台未开放的登录方式
          </p>
        </div>
        {canEdit && policy && (
          <Button size="sm" onClick={() => setConfirmOpen(true)}>
            <Save className="mr-1.5 size-3.5" aria-hidden="true" />
            保存平台基线策略
          </Button>
        )}
      </div>

      {!canEdit && (
        <div className="rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
          当前角色为只读或非 Super Admin，仅可查阅平台基线策略，无法修改全局安全底线。
        </div>
      )}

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

      {loading && !policy ? (
        <div className="text-sm text-muted-foreground">正在加载平台策略…</div>
      ) : policy ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">平台级默认策略基线</CardTitle>
              <CardDescription>租户与站点未显式覆盖的字段均自动继承此处配置</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="plat-sub-scope" className="text-xs">
                    默认 sub 作用域（subScope）
                  </Label>
                  <select
                    id="plat-sub-scope"
                    disabled={!canEdit}
                    value={policy.subScope}
                    onChange={(e) =>
                      setPolicy({ ...policy, subScope: e.target.value as "tenant" | "site" })
                    }
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  >
                    <option value="tenant">tenant（同租户一致）</option>
                    <option value="site">site（每站点独立）</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="plat-silent-sso" className="text-xs">
                    默认静默登录（silentSso）
                  </Label>
                  <select
                    id="plat-silent-sso"
                    disabled={!canEdit}
                    value={policy.silentSso}
                    onChange={(e) =>
                      setPolicy({
                        ...policy,
                        silentSso: e.target.value as "off" | "on" | "ask",
                      })
                    }
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  >
                    <option value="off">off（默认关闭）</option>
                    <option value="on">on（顶层 prompt=none）</option>
                    <option value="ask">ask（提示确认）</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="plat-ttl" className="text-xs">
                    默认本站会话 TTL（秒）
                  </Label>
                  <Input
                    id="plat-ttl"
                    type="number"
                    min={60}
                    max={86400}
                    disabled={!canEdit}
                    value={policy.sessionTtl}
                    onChange={(e) =>
                      setPolicy({ ...policy, sessionTtl: Number(e.target.value) || 900 })
                    }
                  />
                </div>
                <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                  <div>
                    <div className="text-xs font-medium">要求真实邮箱</div>
                    <div className="text-[11px] text-muted-foreground">默认禁止合成邮箱访问</div>
                  </div>
                  <Switch
                    checked={policy.requireRealEmail}
                    disabled={!canEdit}
                    aria-label="要求真实邮箱"
                    onCheckedChange={(v) => setPolicy({ ...policy, requireRealEmail: v })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">平台级允许的登录方式总开关</div>
                <div className="max-h-72 overflow-y-auto rounded-md border border-border">
                  {(allMethods.length > 0 ? allMethods : ["email_password"]).map((method) => (
                    <div
                      key={method}
                      className="flex items-center justify-between border-b border-border px-3 py-2 text-sm last:border-0"
                    >
                      <span className="text-xs">
                        {LOGIN_METHOD_LABELS[method] ?? method}{" "}
                        <span className="font-mono text-[11px] text-muted-foreground">({method})</span>
                      </span>
                      <Switch
                        checked={policy.loginMethods.includes(method)}
                        disabled={!canEdit}
                        aria-label={`平台登录方式 ${method}`}
                        onCheckedChange={(checked) => togglePlatformMethod(method, checked)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">已注册的运行态能力开关</CardTitle>
              <CardDescription>来自 Worker 环境变量解析结果，只读展示</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5 text-sm">
              {Object.entries(capabilities).map(([name, enabled]) => (
                <div
                  key={name}
                  className="flex items-center justify-between gap-2 border-b border-border pb-2 last:border-0 last:pb-0"
                >
                  <span className="font-mono text-xs font-medium">{name}</span>
                  <Badge variant={enabled ? "default" : "secondary"}>
                    {enabled ? "已开启" : "已关闭"}
                  </Badge>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      ) : null}

      <HighRiskDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title="确认修改平台级基线策略？"
        desc="平台基线策略会影响所有未显式覆盖的租户与站点；保存需通过高危 TOTP step-up 并记入审计日志。"
        confirmText="确认保存平台策略"
        destructive={false}
        stepUpActive={me.security.stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          if (!policy) return;
          const res = await adminApi.updatePlatformPolicy({
            ...policy,
            reason,
            totpCode,
          });
          setPolicy(res.policy);
          setNotice("平台级基线策略已更新并写入审计日志。");
          onSecurityRefresh();
        }}
      />
    </div>
  );
}

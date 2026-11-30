import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  adminApi,
  ROLE_LABELS,
  type AdminMeResponse,
  type OverviewResponse,
} from "@/lib/admin-auth";

function StatCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardDescription className="text-xs font-medium">{label}</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
        <div className="mt-1 text-xs text-muted-foreground">{hint}</div>
      </CardContent>
    </Card>
  );
}

export function OverviewModule({
  me,
  onNavigate,
}: {
  me: AdminMeResponse;
  onNavigate: (m: "tenants" | "audit" | "policies" | "admins") => void;
}) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const res = await adminApi.overview();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载总览数据失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">总览</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            统一身份平台实时运行指标、协议安全基线与能力开关状态（当前视角：
            {ROLE_LABELS[me.access.effectiveRole] ?? me.access.effectiveRole}）
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            刷新指标
          </Button>
          <Button size="sm" onClick={() => onNavigate("tenants")}>
            进入租户与站点
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <Card key={i}>
              <CardHeader className="pb-2">
                <Skeleton className="h-3.5 w-20" />
              </CardHeader>
              <CardContent className="space-y-2">
                <Skeleton className="h-7 w-16" />
                <Skeleton className="h-3 w-32" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : data ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard
            label="租户总数"
            value={`${data.metrics.activeTenants} / ${data.metrics.totalTenants}`}
            hint="活跃租户 / 总登记租户"
          />
          <StatCard
            label="接入站点（OIDC Client）"
            value={`${data.metrics.activeSites} / ${data.metrics.totalSites}`}
            hint="活跃站点 / 总站点数"
          />
          <StatCard
            label={me.access.isPlatformAdmin ? "平台用户与今日会话" : "审计事件数"}
            value={
              me.access.isPlatformAdmin
                ? `${data.metrics.totalUsers} · ${data.metrics.todaySessions}`
                : String(data.metrics.recentAuditCount)
            }
            hint={
              me.access.isPlatformAdmin
                ? "全局用户池总数 · 今日新建会话"
                : "可追溯的不可篡改写操作记录"
            }
          />
          <StatCard
            label="事件回执（M1 P95 / M2 成功率）"
            value={
              data.metrics.outboxSuccessRate !== null && data.metrics.outboxSuccessRate !== undefined
                ? `${(data.metrics.outboxSuccessRate * 100).toFixed(0)}% · ${data.metrics.outboxP95LatencyMs ?? 0}ms`
                : `${data.metrics.recentAuditCount} · ${data.metrics.pendingOutboxEvents}`
            }
            hint={`待投递 ${data.metrics.pendingOutboxEvents} · 死信 ${data.metrics.deadLetterOutboxEvents ?? data.metrics.failedOutboxEvents} · 审计 ${data.metrics.recentAuditCount}`}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">实时能力开关（/platform/overview）</CardTitle>
            <CardDescription>关闭任意能力后对应插件不注册且网关拒绝访问</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {data &&
              Object.entries(data.capabilities).map(([key, enabled]) => (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 border-b border-border pb-2 last:border-0 last:pb-0"
                >
                  <span className="font-mono text-xs">{key}</span>
                  <Badge variant={enabled ? "default" : "secondary"}>
                    {enabled ? "已开启" : "已关闭"}
                  </Badge>
                </div>
              ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-medium">安全与治理基线</CardTitle>
            <CardDescription>全链路受端点 allowlist、Origin 校验、2FA step-up 与 D1 审计保护</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {[
              ["同域托管", "auth-ui 与 /admin/* 同域托管，零第三方 Cookie"],
              ["协议基线", "仅 authorization_code + PKCE S256，禁用 refresh_token"],
              ["Subject 策略", `默认 pairwise（平台基线 subScope=${data?.platformPolicy.subScope ?? "tenant"}）`],
              ["四层 RBAC", "super_admin / operator / auditor / tenant_admin & site_admin 复合键隔离"],
              ["后台强认证", "写操作强制 2FA，高危操作强制 5 分钟 TOTP step-up"],
              ["审计防篡改", "cidAuditLog 全量写审计并自动脱敏密钥与 PII"],
            ].map(([k, v]) => (
              <div
                key={k}
                className="flex flex-col gap-0.5 border-b border-border py-1.5 last:border-0 sm:flex-row sm:gap-3"
              >
                <span className="w-24 shrink-0 text-muted-foreground">{k}</span>
                <span className="text-foreground">{v}</span>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

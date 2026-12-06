import { useCallback, useEffect, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  Badge,
  Button,
  HairlineGrid,
  MetadataRow,
  PanelHeader,
  Skeleton,
  StatusText,
} from "@idp/ui";
import {
  adminApi,
  adminTenantApi,
  ROLE_LABELS,
  type AdminMeResponse,
  type OverviewResponse,
  type TenantListItem,
} from "@/lib/admin-auth";
import { OverviewQuickstart } from "@/modules/overview-quickstart";

export interface OverviewModuleProps {
  me: AdminMeResponse;
  scopedTenant?: TenantListItem | null;
  onNavigate: (m: "tenants" | "audit" | "policies" | "admins") => void;
  onSelectTenantWorkspace?: (tenantId: string) => void;
  onCreateTenant?: () => void;
}

const CAPABILITY_LABELS: Record<string, string> = {
  emailPassword: "邮箱密码登录",
  emailVerification: "邮箱验证",
  multiSession: "多账号会话切换",
  jwt: "令牌签发 (JWT / JWKS)",
  oauthProvider: "OAuth 2.1 / OIDC 授权服务",
  admin: "管理后台权限控制",
  twoFactor: "双因素认证 (2FA)",
  governance: "平台治理服务",
  socialProviders: "第三方社交登录",
  oneTap: "Google 一键登录",
  oAuthProxy: "预览环境回调代理",
  wechatQr: "微信扫码登录",
  username: "用户名登录",
  phoneNumber: "手机号登录",
  emailOtp: "邮箱验证码",
  magicLink: "免密邮件链接",
  passkey: "通行密钥 (Passkey)",
  anonymous: "匿名访客试用",
  captcha: "人机验证 (Turnstile)",
  haveIBeenPwned: "泄露密码拦截",
  lastLoginMethod: "记住上次登录方式",
  adminImpersonation: "受控用户视角排查",
  organization: "多租户组织协作",
  sso: "企业单点登录 (SAML / OIDC)",
  scim: "企业通讯录同步 (SCIM)",
  apiKey: "API 密钥管理",
  deviceAuthorization: "设备扫码授权",
  bearer: "访问令牌鉴权",
  openAPI: "开放接口文档",
  oneTimeToken: "一次性跨端令牌",
  customSession: "自定义会话字段",
  stripe: "计费订阅集成",
  electron: "桌面客户端授权",
};

const SUB_SCOPE_LABELS: Record<string, string> = {
  tenant: "按租户统一",
  pool: "按租户统一",
  site: "按应用隔离",
  app: "按应用隔离",
};

const SILENT_SSO_LABELS: Record<string, string> = {
  off: "关闭",
  on: "开启",
  ask: "确认弹窗",
};

function formatCapabilityLabel(key: string): string {
  return CAPABILITY_LABELS[key] ?? "扩展认证能力";
}

function StatCell({
  label,
  value,
  hint,
  meta,
  action,
}: {
  label: string;
  value: string;
  hint?: string;
  meta?: Array<{ label: string; value: string | number; mono?: boolean }>;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col justify-between gap-2 p-4">
      <div className="text-xs font-medium text-muted-foreground">{label}</div>
      <div className="font-mono text-2xl font-semibold tracking-tight tabular-nums text-foreground">
        {value}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        {meta ? <MetadataRow items={meta} /> : <span>{hint}</span>}
        {action}
      </div>
    </div>
  );
}

export function OverviewModule({
  me,
  scopedTenant,
  onNavigate,
  onSelectTenantWorkspace,
  onCreateTenant,
}: OverviewModuleProps) {
  const [data, setData] = useState<OverviewResponse | null>(null);
  const [tenants, setTenants] = useState<TenantListItem[]>([]);
  const [domainStats, setDomainStats] = useState({ total: 0, active: 0, loaded: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const scopedTenantId = scopedTenant?.id ?? "";

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [overviewRes, tenantsRes] = await Promise.all([
        adminApi.overview(),
        scopedTenantId
          ? Promise.resolve({ tenants: scopedTenant ? [scopedTenant] : [] })
          : adminApi.listTenants().catch(() => ({ tenants: [] as TenantListItem[] })),
      ]);
      setData(overviewRes);
      setTenants(tenantsRes.tenants);

      if (scopedTenantId) {
        try {
          const domRes = await adminTenantApi.listTenantDomains(scopedTenantId);
          const list = domRes.domains ?? [];
          setDomainStats({
            total: list.length,
            active: list.filter((d) => d.status === "active").length,
            loaded: true,
          });
        } catch {
          setDomainStats({ total: 0, active: 0, loaded: false });
        }
      } else if (tenantsRes.tenants.length > 0) {
        const sample = tenantsRes.tenants.slice(0, 5);
        const batches = await Promise.all(
          sample.map((t) =>
            adminTenantApi
              .listTenantDomains(t.id)
              .then((res) => res.domains ?? [])
              .catch(() => []),
          ),
        );
        const allDomains = batches.flat();
        setDomainStats({
          total: allDomains.length,
          active: allDomains.filter((d) => d.status === "active").length,
          loaded: true,
        });
      } else {
        setDomainStats({ total: 0, active: 0, loaded: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载总览数据失败");
    } finally {
      setLoading(false);
    }
  }, [scopedTenantId, scopedTenant]);

  useEffect(() => {
    void load();
  }, [load]);

  const sortedCapabilities = useMemo(() => {
    if (!data) return [];
    return Object.entries(data.capabilities).sort(([, a], [, b]) => Number(b) - Number(a));
  }, [data]);

  const enabledCapabilityCount = useMemo(
    () => sortedCapabilities.filter(([, enabled]) => enabled).length,
    [sortedCapabilities],
  );

  const roleLabel = ROLE_LABELS[me.access.effectiveRole] ?? me.access.effectiveRole;
  const twoFactorPolicyText = me.security.requireAdmin2FA
    ? "已开启全局强制 2FA"
    : "管理员可选开启（推荐）";

  const activeSubScope =
    scopedTenant?.effectivePolicy.subScope ?? data?.platformPolicy.subScope ?? "tenant";
  const subScopeText = SUB_SCOPE_LABELS[activeSubScope] ?? "按租户统一";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">
            {scopedTenant ? `${scopedTenant.name} · 租户总览` : "总览"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {scopedTenant
              ? `当前租户工作台运行概况、接入应用与安全策略（当前角色：${roleLabel}）`
              : `实时运行指标、认证能力与安全合规概览（当前角色：${roleLabel}）`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
            <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
            刷新指标
          </Button>
          <Button size="sm" onClick={() => onNavigate("tenants")}>
            {scopedTenant ? "进入站点与应用" : "进入租户与站点"}
          </Button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-[8px] border border-destructive/40 bg-destructive/10 px-4 py-2.5 text-xs text-destructive"
        >
          {error}
        </div>
      )}

      {data && (
        <OverviewQuickstart
          me={me}
          scopedTenant={scopedTenant}
          tenants={tenants}
          totalSites={data.metrics.totalSites}
          domainCount={domainStats.total}
          activeDomainCount={domainStats.active}
          domainsLoaded={domainStats.loaded}
          onNavigate={onNavigate}
          onSelectTenantWorkspace={onSelectTenantWorkspace}
          onCreateTenant={onCreateTenant}
        />
      )}

      {loading && !data ? (
        <HairlineGrid columns="grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="space-y-2.5 p-4">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-7 w-24" />
              <Skeleton className="h-3 w-36" />
            </div>
          ))}
        </HairlineGrid>
      ) : scopedTenant ? (
        <HairlineGrid columns="grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
          <StatCell
            label="接入应用数"
            value={`${scopedTenant.activeSiteCount} / ${scopedTenant.siteCount}`}
            hint="运行中的应用 / 应用总数"
          />
          <StatCell
            label="用户标识范围"
            value={subScopeText}
            hint="控制同租户多应用间标识是否互通"
          />
          <StatCell
            label="静默单点登录"
            value={SILENT_SSO_LABELS[scopedTenant.effectivePolicy.silentSso] ?? "关闭"}
            hint="已登录用户的无感授权方式"
          />
          <StatCell
            label="自定义认证域名"
            value={domainStats.loaded ? `${domainStats.active} / ${domainStats.total}` : "—"}
            hint="已激活域名 / 已绑定域名数"
            action={
              <Button
                type="button"
                variant="link"
                size="sm"
                className="min-h-6 px-1 py-1 text-xs"
                onClick={() => onNavigate("tenants")}
              >
                配置域名
              </Button>
            }
          />
        </HairlineGrid>
      ) : data ? (
        <HairlineGrid columns="grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
          <StatCell
            label="租户总数"
            value={`${data.metrics.activeTenants} / ${data.metrics.totalTenants}`}
            hint="活跃租户 / 总登记租户"
          />
          <StatCell
            label="接入应用数"
            value={`${data.metrics.activeSites} / ${data.metrics.totalSites}`}
            hint="活跃应用 / 总应用数"
          />
          <StatCell
            label={me.access.isPlatformAdmin ? "平台用户与今日会话" : "审计事件数"}
            value={
              me.access.isPlatformAdmin
                ? `${data.metrics.totalUsers} · ${data.metrics.todaySessions}`
                : String(data.metrics.recentAuditCount)
            }
            hint={
              me.access.isPlatformAdmin
                ? "平台用户总数 · 今日新建会话"
                : "可追溯的不可篡改写操作记录"
            }
          />
          <StatCell
            label="事件投递与审计"
            value={
              data.metrics.outboxSuccessRate !== null && data.metrics.outboxSuccessRate !== undefined
                ? `${(data.metrics.outboxSuccessRate * 100).toFixed(0)}% · ${data.metrics.outboxP95LatencyMs ?? 0}ms`
                : `${data.metrics.recentAuditCount} · ${data.metrics.pendingOutboxEvents}`
            }
            meta={[
              { label: "待投递", value: data.metrics.pendingOutboxEvents, mono: true },
              {
                label: "异常",
                value: data.metrics.deadLetterOutboxEvents ?? data.metrics.failedOutboxEvents,
                mono: true,
              },
              { label: "审计", value: data.metrics.recentAuditCount, mono: true },
            ]}
          />
        </HairlineGrid>
      ) : null}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="overflow-hidden rounded-[8px] border border-border bg-card">
          <PanelHeader
            title="已启用的认证能力"
            status={
              <Badge variant="outline" className="font-mono text-xs tabular-nums">
                {enabledCapabilityCount} / {sortedCapabilities.length}
              </Badge>
            }
            description="当前运行环境已开放的登录方式与安全能力，可在策略配置中按需调整"
          />
          <HairlineGrid columns="grid-cols-1 sm:grid-cols-2" className="rounded-none border-0">
            {sortedCapabilities.map(([key, enabled]) => {
              const label = formatCapabilityLabel(key);
              return (
                <div key={key} className="flex items-center justify-between gap-2 px-3.5 py-2.5">
                  <span title={label} className="truncate text-xs font-medium text-foreground">
                    {label}
                  </span>
                  <StatusText
                    tone={enabled ? "nominal" : "neutral"}
                    label={enabled ? "已开启" : "未开启"}
                  />
                </div>
              );
            })}
          </HairlineGrid>
        </section>

        <section className="overflow-hidden rounded-[8px] border border-border bg-card">
          <PanelHeader
            title="安全与合规策略"
            description="全链路受会话隔离、来源校验、二次确认与安全审计保护"
          />
          <div className="divide-y divide-border text-sm">
            {[
              ["同域与跨域支持", "认证门户与管理后台默认同域运行免第三方限制，亦支持独立子域部署"],
              ["协议基线", "标准授权码 + PKCE 安全校验流程，保障浏览器端令牌交换安全"],
              [
                "用户标识策略",
                scopedTenant
                  ? `当前租户策略：${subScopeText}（跨站点独立标识防关联）`
                  : `平台默认基线：${subScopeText}（支持按租户统一或按应用隔离）`,
              ],
              ["分级权限隔离", "平台、租户与站点三级权限边界隔离，杜绝跨租户与跨应用越权"],
              ["管理员 2FA 策略", twoFactorPolicyText],
              ["操作审计留痕", "全量管理写操作写入不可篡改审计日志，并自动脱敏密钥与个人隐私"],
            ].map(([k, v]) => (
              <div
                key={k}
                className="flex flex-col gap-0.5 px-4 py-2.5 sm:flex-row sm:items-baseline sm:gap-3"
              >
                <span className="w-28 shrink-0 text-xs text-muted-foreground">{k}</span>
                <span className="text-xs leading-relaxed text-foreground">{v}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}

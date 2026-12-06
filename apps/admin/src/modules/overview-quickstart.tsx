import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Rocket } from "lucide-react";
import { Badge, Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from "@idp/ui";
import type { AdminMeResponse, TenantListItem } from "@/lib/admin-auth";

export interface OverviewQuickstartProps {
  me: AdminMeResponse;
  scopedTenant?: TenantListItem | null;
  tenants: TenantListItem[];
  totalSites: number;
  domainCount: number;
  activeDomainCount: number;
  domainsLoaded: boolean;
  onNavigate: (m: "tenants" | "audit" | "policies" | "admins") => void;
  onSelectTenantWorkspace?: (tenantId: string) => void;
  onCreateTenant?: () => void;
}

interface QuickstartStep {
  id: string;
  stepNumber: number;
  title: string;
  description: string;
  done: boolean;
}

/**
 * 新手快速开始引导卡片：
 * 引导完成「创建租户 → 配置用户池与认证域名 → 接入第一个应用」三步冷启动；
 * 全部完成后自动收起，保留折叠入口以便随时复查。
 */
export function OverviewQuickstart({
  me,
  scopedTenant,
  tenants,
  totalSites,
  domainCount,
  activeDomainCount,
  domainsLoaded,
  onNavigate,
  onSelectTenantWorkspace,
  onCreateTenant,
}: OverviewQuickstartProps) {
  const step1Done = Boolean(scopedTenant) || tenants.length > 0;
  const step2Done = domainsLoaded && domainCount > 0;
  const step3Done = scopedTenant ? scopedTenant.siteCount > 0 : totalSites > 0;
  const completedCount = [step1Done, step2Done, step3Done].filter(Boolean).length;
  const allDone = completedCount === 3;

  const [expanded, setExpanded] = useState(!allDone);
  const [targetTenantId, setTargetTenantId] = useState("");
  const userToggledRef = useRef(false);

  useEffect(() => {
    if (!userToggledRef.current) {
      setExpanded(!allDone);
    }
  }, [allDone]);

  useEffect(() => {
    if (tenants.length > 0 && !tenants.some((t) => t.id === targetTenantId)) {
      setTargetTenantId(tenants[0].id);
    }
  }, [tenants, targetTenantId]);

  const canWrite = !me.access.isReadOnly;
  const canCreateTenant = canWrite && me.access.canWriteTenants;

  const steps: QuickstartStep[] = [
    {
      id: "create-tenant",
      stepNumber: 1,
      title: "创建租户",
      description: scopedTenant
        ? `已进入租户「${scopedTenant.name}」工作台`
        : step1Done
          ? `已创建 ${tenants.length} 个租户，可按业务线独立管理用户与站点`
          : "建立首个租户作为独立的身份边界与配置空间",
      done: step1Done,
    },
    {
      id: "pool-domain",
      stepNumber: 2,
      title: "配置用户池与自定义认证域名",
      description: !step1Done
        ? "创建租户后，可配置用户池策略并绑定专属登录域名"
        : step2Done
          ? `已绑定 ${domainCount} 个认证域名（已激活 ${activeDomainCount} 个）`
          : scopedTenant
            ? "默认用户池已就绪，建议前往绑定自定义认证域名提升品牌一致性"
            : tenants.length > 1
              ? "请选择一个租户切入其工作台，完成用户池与自定义域名配置"
              : "为租户配置用户池能力与专属认证域名",
      done: step2Done,
    },
    {
      id: "first-app",
      stepNumber: 3,
      title: "接入第一个 OAuth 应用",
      description: step3Done
        ? scopedTenant
          ? `当前租户已接入 ${scopedTenant.siteCount} 个应用，可在站点列表中维护凭据`
          : `平台已累计接入 ${totalSites} 个应用，可随时调整回调与登录方式`
        : "使用 6 步接入向导登记您的第一个应用并获取客户端凭据",
      done: step3Done,
    },
  ];

  function handleStep2Action() {
    if (!scopedTenant && targetTenantId && onSelectTenantWorkspace) {
      onSelectTenantWorkspace(targetTenantId);
    }
    onNavigate("tenants");
  }

  return (
    <Card className="border-primary/20 bg-gradient-to-br from-primary/5 via-background to-background">
      <CardHeader className={expanded ? "pb-3" : "py-3.5"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
              <Rocket className="size-4" aria-hidden="true" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-sm font-semibold">
                  <h2>快速开始</h2>
                </CardTitle>
                <Badge variant={allDone ? "default" : "secondary"} className="tabular-nums">
                  已完成 {completedCount} / 3 步
                </Badge>
              </div>
              <CardDescription className="text-xs">
                {allDone
                  ? "基础接入配置已就绪，您可随时展开复查各环节状态"
                  : "按以下三步完成身份平台初始化，快速上线首个应用"}
              </CardDescription>
            </div>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            onClick={() => {
              userToggledRef.current = true;
              setExpanded((prev) => !prev);
            }}
          >
            {expanded ? (
              <>
                收起引导
                <ChevronUp className="ml-1 size-3.5" aria-hidden="true" />
              </>
            ) : (
              <>
                展开引导
                <ChevronDown className="ml-1 size-3.5" aria-hidden="true" />
              </>
            )}
          </Button>
        </div>
      </CardHeader>

      {expanded && (
        <CardContent className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {steps.map((step) => (
            <div
              key={step.id}
              className={`flex flex-col justify-between gap-3 rounded-lg border p-3.5 ${
                step.done ? "border-emerald-500/30 bg-emerald-500/5" : "border-border bg-card"
              }`}
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  {step.done ? (
                    <CheckCircle2
                      className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                      aria-hidden="true"
                    />
                  ) : (
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-semibold text-primary">
                      {step.stepNumber}
                    </span>
                  )}
                  <span className="text-sm font-medium text-foreground">{step.title}</span>
                  {step.done && (
                    <Badge variant="outline" className="ml-auto text-[11px]">
                      已完成
                    </Badge>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">{step.description}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                {step.id === "create-tenant" && !step.done && (
                  canCreateTenant ? (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => (onCreateTenant ? onCreateTenant() : onNavigate("tenants"))}
                    >
                      立即创建租户
                    </Button>
                  ) : (
                    <span className="text-[11px] text-muted-foreground">需平台管理员创建租户</span>
                  )
                )}

                {step.id === "pool-domain" && step1Done && !step.done && canWrite && (
                  <>
                    {!scopedTenant && tenants.length > 1 && (
                      <select
                        aria-label="选择目标租户"
                        value={targetTenantId}
                        onChange={(e) => setTargetTenantId(e.target.value)}
                        className="h-8 max-w-[160px] rounded-md border border-input bg-background px-2 text-xs"
                      >
                        {tenants.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <Button type="button" size="sm" variant="outline" onClick={handleStep2Action}>
                      {!scopedTenant && tenants.length > 1 ? "切入并配置" : "前往配置"}
                    </Button>
                  </>
                )}

                {step.id === "first-app" && step1Done && !step.done && canWrite && (
                  <Button type="button" size="sm" onClick={() => onNavigate("tenants")}>
                    开启接入向导
                  </Button>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      )}
    </Card>
  );
}

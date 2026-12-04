import { useEffect, useState } from "react";
import { Building2 } from "lucide-react";
import {
  Badge,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import { Switch } from "@/components/ui/switch";
import {
  adminTenantApi,
  type AdminMeResponse,
  type PlatformSettingsData,
} from "@/lib/admin-auth";

/**
 * 平台开户设置卡片（ADR-004）：控制是否开放第三方租户自助开户（默认关闭），切换时强制 Step-Up 核验。
 */
export function PlatformSignupCard({
  me,
  onSecurityRefresh,
}: {
  me: AdminMeResponse;
  onSecurityRefresh: () => void;
}) {
  const canView = me.access.isPlatformAdmin;
  const canEdit = me.access.canManagePlatformPolicy;

  const [settings, setSettings] = useState<PlatformSettingsData | null>(null);
  const [loading, setLoading] = useState(canView);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pendingValue, setPendingValue] = useState<boolean | null>(null);

  async function loadSettings() {
    if (!canView) return;
    setLoading(true);
    setError("");
    try {
      const res = await adminTenantApi.getPlatformSettings();
      setSettings(res.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载平台开户设置失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadSettings();
  }, [canView]);

  if (!canView) return null;

  const enabled = Boolean(settings?.tenantSelfSignup);

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-1">
            <CardTitle className="flex items-center gap-1.5 text-sm font-medium">
              <Building2 className="size-4 text-primary" aria-hidden="true" />
              平台开户设置（第三方租户自助开户）
            </CardTitle>
            <CardDescription className="text-xs">
              默认关闭，仅超级管理员可在后台开通新租户；开启后允许外部开发者自助申请租户工作空间
            </CardDescription>
          </div>
          <Badge variant={enabled ? "default" : "secondary"}>
            {loading ? "加载中…" : enabled ? "已开放自助开户" : "已关闭（推荐）"}
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {notice && (
          <div
            role="status"
            className="rounded-md border border-emerald-500/40 bg-emerald-500/5 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400"
          >
            {notice}
          </div>
        )}
        {error && (
          <div
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border px-3 py-2.5">
          <div className="space-y-0.5">
            <div className="text-xs font-medium">允许第三方租户自助开户（tenantSelfSignup）</div>
            <div className="text-[11px] text-muted-foreground">
              {settings?.updatedAt
                ? `最近变更：${settings.updatedAt.slice(0, 19).replace("T", " ")}`
                : "当前使用默认安全基线（关闭）"}
            </div>
          </div>
          <Switch
            checked={enabled}
            disabled={!canEdit || loading}
            aria-label="允许第三方租户自助开户"
            onCheckedChange={(next) => {
              setNotice("");
              setError("");
              setPendingValue(next);
            }}
          />
        </div>
      </CardContent>

      <HighRiskDialog
        open={pendingValue !== null}
        onOpenChange={(open) => {
          if (!open) setPendingValue(null);
        }}
        title={pendingValue ? "确认开放第三方租户自助开户？" : "确认关闭第三方租户自助开户？"}
        desc="该开关控制 /platform/tenants/self-signup 端点放行策略，属于平台级全局配置，需通过 Step-Up 校验并记入审计日志。"
        confirmText={pendingValue ? "确认开启" : "确认关闭"}
        destructive={false}
        stepUpActive={me.security.stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          if (pendingValue === null) return;
          const res = await adminTenantApi.updatePlatformSettings({
            tenantSelfSignup: pendingValue,
            reason,
            totpCode,
          });
          setSettings(res.settings);
          setNotice(
            res.settings.tenantSelfSignup
              ? "已开放第三方租户自助开户。"
              : "已关闭第三方租户自助开户。",
          );
          setPendingValue(null);
          onSecurityRefresh();
        }}
      />
    </Card>
  );
}

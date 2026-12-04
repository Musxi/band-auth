import { useCallback, useEffect, useState } from "react";
import { Check, Copy, KeyRound, MessageSquare, RefreshCw, Save, Send, ShieldAlert } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import {
  adminApi,
  type SmsGatewayConfigDto,
  type TenantListItem,
  type UserPoolItem,
} from "@/lib/admin-auth";

export interface PoolSmsGatewayPanelProps {
  tenant: TenantListItem;
  pools: UserPoolItem[];
  canManageTenant: boolean;
  stepUpActive?: boolean;
  onGatewayChanged?: () => void;
  onSecurityRefresh?: () => void;
}

const SELECT_CLS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

/**
 * 用户池自定义短信网关配置面板：
 * 支持配置 HTTPS Webhook URL、Standard Webhooks 密钥、发送测试短信验真及密钥轮换。
 */
export function PoolSmsGatewayPanel({
  tenant,
  pools,
  canManageTenant,
  stepUpActive = false,
  onGatewayChanged,
  onSecurityRefresh,
}: PoolSmsGatewayPanelProps) {
  const canWrite = canManageTenant && tenant.status !== "deleted";
  const [selectedPoolId, setSelectedPoolId] = useState("");
  const [gateway, setGateway] = useState<SmsGatewayConfigDto | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [endpointUrl, setEndpointUrl] = useState("");
  const [customSecret, setCustomSecret] = useState("");
  const [cooldownSeconds, setCooldownSeconds] = useState("60");
  const [dailyLimit, setDailyLimit] = useState("20");
  const [testPhone, setTestPhone] = useState("+15550000000");

  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState(false);
  const [stepUpAction, setStepUpAction] = useState<"save" | "rotate" | null>(null);
  const [revealedSecret, setRevealedSecret] = useState("");
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    setSelectedPoolId((prev) =>
      pools.length === 0
        ? ""
        : prev && pools.some((p) => p.id === prev)
          ? prev
          : (pools.find((p) => p.isDefault)?.id ?? pools[0].id),
    );
  }, [pools]);

  const loadGateway = useCallback(async () => {
    if (!selectedPoolId) {
      setGateway(null);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const res = await adminApi.getPoolSmsGateway(selectedPoolId);
      setGateway(res.gateway);
      setEnabled(res.gateway.enabled || !res.gateway.endpointUrl);
      setEndpointUrl(res.gateway.endpointUrl ?? "");
      setCooldownSeconds(String(res.gateway.cooldownSeconds ?? 60));
      setDailyLimit(String(res.gateway.dailyLimit ?? 20));
    } catch (err) {
      setError(err instanceof Error ? err.message : "加载短信网关配置失败");
    } finally {
      setLoading(false);
    }
  }, [selectedPoolId]);

  useEffect(() => {
    setRevealedSecret("");
    setCopiedSecret(false);
    setNotice("");
    void loadGateway();
  }, [loadGateway]);

  async function handleTestSms() {
    if (!selectedPoolId || testing) return;
    setTesting(true);
    setError("");
    setNotice("");
    try {
      const res = await adminApi.testPoolSmsGateway(selectedPoolId, {
        phoneNumber: testPhone.trim() || undefined,
      });
      setGateway(res.gateway);
      setNotice(
        `测试短信投递成功（HTTP ${res.statusCode ?? 200}，耗时 ${res.latencyMs}ms），网关已标记为 verified。`,
      );
      onGatewayChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "短信网关连通性测试失败");
    } finally {
      setTesting(false);
    }
  }

  async function handleConfirmStepUp(payload: { reason: string; totpCode?: string }) {
    if (!selectedPoolId || !stepUpAction) return;
    setError("");
    setNotice("");
    if (stepUpAction === "save") {
      const parsedCooldown = Number.parseInt(cooldownSeconds, 10);
      const parsedDaily = Number.parseInt(dailyLimit, 10);
      const res = await adminApi.updatePoolSmsGateway(selectedPoolId, {
        enabled,
        endpointUrl: endpointUrl.trim() || null,
        ...(customSecret.trim() ? { secret: customSecret.trim() } : {}),
        ...(Number.isFinite(parsedCooldown) && parsedCooldown >= 10
          ? { cooldownSeconds: parsedCooldown }
          : {}),
        ...(Number.isFinite(parsedDaily) && parsedDaily >= 1
          ? { dailyLimit: parsedDaily }
          : {}),
        totpCode: payload.totpCode,
      });
      setGateway(res.gateway);
      setCustomSecret("");
      if (res.secret) {
        setRevealedSecret(res.secret);
        setCopiedSecret(false);
      }
      setNotice("池短信网关配置已保存。如修改了 URL，请重新发送测试短信以激活验证状态。");
    } else {
      const res = await adminApi.rotatePoolSmsGatewaySecret(selectedPoolId, {
        totpCode: payload.totpCode,
      });
      setGateway(res.gateway);
      setRevealedSecret(res.secret);
      setCopiedSecret(false);
      setNotice("短信网关签名密钥已轮换，请立即更新接收端验签配置。");
    }
    setStepUpAction(null);
    onSecurityRefresh?.();
    onGatewayChanged?.();
  }

  async function copySecret() {
    if (!revealedSecret) return;
    try {
      await navigator.clipboard.writeText(revealedSecret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      setCopiedSecret(false);
    }
  }

  return (
    <Card className="border-border/80">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <MessageSquare className="h-4 w-4 text-primary" />
              用户池自定义短信网关（Standard Webhooks）
            </CardTitle>
            <CardDescription>
              支持客户自带 SMS Webhook 通道。当平台未配置全局 SMS 时，需先保存并测通池短信网关（verified），方可在策略中开启 phone_otp。
            </CardDescription>
          </div>
          {gateway?.verified ? (
            <Badge variant="default">已测通 verified</Badge>
          ) : (
            <Badge variant="outline">未验证（phone_otp 受限）</Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-[240px] flex-1 space-y-1.5">
            <Label htmlFor="sms-gw-pool">目标用户池</Label>
            <select
              id="sms-gw-pool"
              className={SELECT_CLS}
              value={selectedPoolId}
              onChange={(e) => setSelectedPoolId(e.target.value)}
              disabled={pools.length === 0}
            >
              {pools.length === 0 ? (
                <option value="">暂无可用用户池</option>
              ) : (
                pools.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.slug}){p.isDefault ? " [默认]" : ""}
                  </option>
                ))
              )}
            </select>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void loadGateway()}
            disabled={!selectedPoolId || loading}
          >
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
            刷新状态
          </Button>
        </div>

        {!gateway?.verified && (
          <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              当前网关尚未通过测试验证。保存合法的 HTTPS Webhook 地址后，请点击下方「发送测试短信」完成连通性与签名验真。
            </span>
          </div>
        )}

        {error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {revealedSecret && (
          <div className="space-y-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
            <div className="font-semibold text-amber-800 dark:text-amber-300">
              Standard Webhooks 签名密钥（仅展示一次，请妥善保存）
            </div>
            <div className="flex items-center gap-2">
              <code className="select-all break-all rounded bg-background px-2 py-1 font-mono">
                {revealedSecret}
              </code>
              <Button type="button" size="sm" variant="outline" onClick={() => void copySecret()}>
                {copiedSecret ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              </Button>
            </div>
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="sms-gw-url">短信网关 Webhook URL</Label>
            <Input
              id="sms-gw-url"
              value={endpointUrl}
              onChange={(e) => setEndpointUrl(e.target.value)}
              placeholder="https://sms-gateway.example.com/webhooks/otp"
              disabled={!canWrite || !selectedPoolId || loading}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sms-gw-secret">
              自定义签名密钥（可选，至少 16 位；留空保留现密钥或自动生成）
            </Label>
            <Input
              id="sms-gw-secret"
              type="password"
              value={customSecret}
              onChange={(e) => setCustomSecret(e.target.value)}
              placeholder={gateway?.hasSecret ? `当前前缀：${gateway.secretPrefix ?? "已配置"}` : "留空将自动签发 whsec_ 密钥"}
              disabled={!canWrite || !selectedPoolId || loading}
            />
          </div>

          <div className="flex items-center justify-between rounded-md border border-border/70 px-3 py-2">
            <div className="space-y-0.5">
              <Label htmlFor="sms-gw-enabled" className="text-sm">
                启用该用户池短信网关
              </Label>
              <p className="text-[11px] text-muted-foreground">关闭后将停止向该 Webhook 转发验证码。</p>
            </div>
            <Switch
              id="sms-gw-enabled"
              checked={enabled}
              onCheckedChange={setEnabled}
              disabled={!canWrite || !selectedPoolId || loading}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sms-gw-cooldown">发送冷却期（秒，最小 10）</Label>
            <Input
              id="sms-gw-cooldown"
              type="number"
              min={10}
              value={cooldownSeconds}
              onChange={(e) => setCooldownSeconds(e.target.value)}
              disabled={!canWrite || !selectedPoolId || loading}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="sms-gw-daily">单号码每日上限（条）</Label>
            <Input
              id="sms-gw-daily"
              type="number"
              min={1}
              value={dailyLimit}
              onChange={(e) => setDailyLimit(e.target.value)}
              disabled={!canWrite || !selectedPoolId || loading}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            disabled={!canWrite || !selectedPoolId || loading}
            onClick={() => setStepUpAction("save")}
          >
            <Save className="mr-1.5 h-3.5 w-3.5" />
            保存短信网关
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!canWrite || !selectedPoolId || !gateway?.hasSecret}
            onClick={() => setStepUpAction("rotate")}
          >
            <KeyRound className="mr-1.5 h-3.5 w-3.5" />
            轮换签名密钥
          </Button>
        </div>

        <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border/70 bg-muted/20 p-3">
          <div className="min-w-[200px] flex-1 space-y-1">
            <Label htmlFor="sms-gw-test-phone" className="text-xs">
              测试接收手机号（E.164）
            </Label>
            <Input
              id="sms-gw-test-phone"
              value={testPhone}
              onChange={(e) => setTestPhone(e.target.value)}
              placeholder="+15550000000"
              disabled={!canWrite || !selectedPoolId || testing}
            />
          </div>
          <Button
            type="button"
            variant="secondary"
            disabled={!canWrite || !selectedPoolId || !gateway?.endpointUrl || testing}
            onClick={() => void handleTestSms()}
          >
            <Send className="mr-1.5 h-3.5 w-3.5" />
            {testing ? "测试投递中..." : "发送测试短信"}
          </Button>
        </div>

        <HighRiskDialog
          open={stepUpAction !== null}
          onOpenChange={(open) => {
            if (!open) setStepUpAction(null);
          }}
          title={stepUpAction === "rotate" ? "确认轮换短信网关签名密钥" : "确认保存池短信网关"}
          desc={
            stepUpAction === "rotate"
              ? "轮换后旧密钥会立即失效，新密钥仅显示一次，请确保及时更新客户网关验签配置。"
              : "保存短信网关涉及出站端点与签名密钥变更，如更改了 URL 将重置验证状态。"
          }
          confirmText={stepUpAction === "rotate" ? "确认轮换密钥" : "确认保存"}
          destructive={stepUpAction === "rotate"}
          stepUpActive={stepUpActive}
          onConfirm={handleConfirmStepUp}
        />
      </CardContent>
    </Card>
  );
}

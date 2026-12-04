import { useEffect, useRef, useState } from "react";
import { RotateCcw, Save, ShieldCheck, Sliders } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Label,
} from "@idp/ui";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import { Switch } from "@/components/ui/switch";
import { adminApi, type TenantListItem, type UserPoolItem } from "@/lib/admin-auth";

export interface PoolCapabilitiesPanelProps {
  tenant: TenantListItem;
  pools: UserPoolItem[];
  platformCapabilities: Record<string, boolean>;
  canManageTenant: boolean;
  stepUpActive?: boolean;
  onCapabilitiesSaved?: () => void;
  onSecurityRefresh?: () => void;
}

const CAPABILITY_ITEMS: Array<{ key: string; label: string; desc: string }> = [
  { key: "organization", label: "组织与团队协同（Organization）", desc: "支持多组织、成员邀请、团队与动态角色权限" },
  { key: "apiKey", label: "API Key 密钥", desc: "允许用户与组织签发并管理 API Key" },
  { key: "deviceAuthorization", label: "设备码授权（RFC 8628）", desc: "支持 CLI / TV 等无浏览器设备扫码确认登录" },
  { key: "sso", label: "企业单点登录（SSO）", desc: "支持 SAML / OIDC 企业连接与邮箱域发现" },
  { key: "passkey", label: "Passkey 通行密钥", desc: "支持 WebAuthn 指纹/面容无密登录（兜底路径强制禁用）" },
  { key: "phoneNumber", label: "手机号与短信 OTP", desc: "支持手机号登录绑定（需配置全局或池级测通短信网关）" },
  { key: "emailOtp", label: "邮箱一次性验证码（OTP）", desc: "支持免记密码邮箱 6 位验证码登录" },
  { key: "magicLink", label: "免密登录链接（Magic Link）", desc: "发送一次性邮件链接一键登录" },
  { key: "username", label: "用户名登录", desc: "允许使用用户名 + 密码登录" },
  { key: "socialProviders", label: "社交与微信登录", desc: "开放 GitHub / Google / 微信等第三方 OAuth 登录" },
  { key: "oneTap", label: "Google One Tap", desc: "页面右上角快捷登录提示" },
  { key: "anonymous", label: "匿名试用账号", desc: "允许访客免注册试用并后续绑定升级" },
  { key: "lastLoginMethod", label: "记忆上次登录方式", desc: "在登录页提示用户上一次使用的登录通道" },
  { key: "captcha", label: "Turnstile 人机验证", desc: "高风险提交校验 Cloudflare Turnstile" },
];

const SELECT_CLS =
  "h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function buildFormCapabilities(
  pool: UserPoolItem | undefined,
  platformCaps: Record<string, boolean>,
): Record<string, boolean> {
  const next: Record<string, boolean> = {};
  const poolCaps = pool?.capabilities ?? null;
  for (const item of CAPABILITY_ITEMS) {
    const platformAllowed = platformCaps[item.key] !== false;
    if (!platformAllowed) {
      next[item.key] = false;
    } else if (poolCaps && typeof poolCaps[item.key] === "boolean") {
      next[item.key] = poolCaps[item.key];
    } else {
      next[item.key] = true;
    }
  }
  return next;
}

/**
 * 用户池级能力开关治理面板：在平台上限范围内按池裁剪启用能力（超限能力自动置灰禁用）。
 */
export function PoolCapabilitiesPanel({
  tenant,
  pools,
  platformCapabilities,
  canManageTenant,
  stepUpActive = false,
  onCapabilitiesSaved,
  onSecurityRefresh,
}: PoolCapabilitiesPanelProps) {
  const canWrite = canManageTenant && tenant.status !== "deleted";
  const [selectedPoolId, setSelectedPoolId] = useState("");
  const [draftCaps, setDraftCaps] = useState<Record<string, boolean>>({});
  const [pendingAction, setPendingAction] = useState<"save" | "reset" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const prevPoolIdRef = useRef<string>("");

  useEffect(() => {
    setSelectedPoolId((prev) =>
      pools.length === 0
        ? ""
        : prev && pools.some((p) => p.id === prev)
          ? prev
          : (pools.find((p) => p.isDefault)?.id ?? pools[0].id),
    );
  }, [pools]);

  const activePool = pools.find((p) => p.id === selectedPoolId);

  useEffect(() => {
    const nextPoolId = activePool?.id ?? "";
    setDraftCaps(buildFormCapabilities(activePool, platformCapabilities));
    if (prevPoolIdRef.current !== nextPoolId) {
      prevPoolIdRef.current = nextPoolId;
      setError("");
      setNotice("");
    }
  }, [activePool, platformCapabilities]);

  async function handleConfirmStepUp(payload: { reason: string; totpCode?: string }) {
    if (!activePool || !pendingAction) return;
    setError("");
    setNotice("");
    const res = await adminApi.updatePoolCapabilities(activePool.id, {
      capabilities: pendingAction === "reset" ? null : draftCaps,
      totpCode: payload.totpCode,
    });
    if (pendingAction === "reset") {
      setDraftCaps(buildFormCapabilities({ ...activePool, capabilities: null }, platformCapabilities));
      setNotice(`已清空用户池「${activePool.name}」的能力覆盖，恢复继承平台上限。`);
    } else {
      setDraftCaps(buildFormCapabilities({ ...activePool, capabilities: res.capabilities }, platformCapabilities));
      setNotice(`用户池「${activePool.name}」的能力开关配置已生效。`);
    }
    setPendingAction(null);
    onSecurityRefresh?.();
    onCapabilitiesSaved?.();
  }

  return (
    <Card className="border-border/80">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2 text-base">
              <Sliders className="h-4 w-4 text-primary" />
              用户池能力裁剪开关
            </CardTitle>
            <CardDescription>
              遵循「池生效能力 &lt;= 平台上限」原则。平台总开关已禁用的能力在池级别置灰锁定，不可越权开启。
            </CardDescription>
          </div>
          {activePool?.capabilities ? (
            <Badge variant="secondary">已自定义池能力</Badge>
          ) : (
            <Badge variant="outline">默认继承平台上限</Badge>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="max-w-sm space-y-1.5">
          <Label htmlFor="pool-caps-select">目标用户池</Label>
          <select
            id="pool-caps-select"
            className={SELECT_CLS}
            value={selectedPoolId}
            onChange={(e) => setSelectedPoolId(e.target.value)}
            disabled={pools.length === 0}
          >
            {pools.length === 0 ? (
              <option value="">暂无可用用户池</option>
            ) : (
              pools.map((pool) => (
                <option key={pool.id} value={pool.id}>
                  {pool.name} ({pool.slug}){pool.isDefault ? " [默认]" : ""}
                </option>
              ))
            )}
          </select>
        </div>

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

        <div className="grid gap-3 md:grid-cols-2">
          {CAPABILITY_ITEMS.map((item) => {
            const platformAllowed = platformCapabilities[item.key] !== false;
            const checked = platformAllowed && Boolean(draftCaps[item.key]);
            return (
              <div
                key={item.key}
                className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5 ${
                  platformAllowed ? "border-border/80 bg-card" : "border-border/50 bg-muted/40 opacity-75"
                }`}
              >
                <div className="space-y-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Label htmlFor={`pool-cap-${item.key}`} className="text-xs font-medium">
                      {item.label}
                    </Label>
                    {!platformAllowed && (
                      <Badge variant="outline" className="px-1.5 py-0 text-[10px] text-muted-foreground">
                        平台总开关未启用
                      </Badge>
                    )}
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    {platformAllowed
                      ? item.desc
                      : `平台上限已禁用 ${item.key}，当前用户池无法开启此能力。`}
                  </p>
                </div>
                <Switch
                  id={`pool-cap-${item.key}`}
                  checked={checked}
                  disabled={!canWrite || !activePool || !platformAllowed}
                  onCheckedChange={(val) =>
                    setDraftCaps((prev) => ({ ...prev, [item.key]: val }))
                  }
                />
              </div>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            disabled={!canWrite || !activePool}
            onClick={() => setPendingAction("save")}
          >
            <Save className="mr-1.5 h-3.5 w-3.5" />
            保存池能力配置
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!canWrite || !activePool}
            onClick={() => setPendingAction("reset")}
          >
            <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
            清空覆盖（恢复继承上限）
          </Button>
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <ShieldCheck className="h-3.5 w-3.5" />
            需通过 Step-Up 核验
          </span>
        </div>

        <HighRiskDialog
          open={pendingAction !== null}
          onOpenChange={(open) => {
            if (!open) setPendingAction(null);
          }}
          title={pendingAction === "reset" ? "确认恢复默认能力上限" : "确认保存用户池能力配置"}
          desc={
            pendingAction === "reset"
              ? `将清除用户池「${activePool?.name ?? ""}」的自定义裁剪，完全继承平台总开关能力。`
              : `即将更新用户池「${activePool?.name ?? ""}」的生效能力集合，关闭的能力对应端点将立刻返回 404。`
          }
          confirmText={pendingAction === "reset" ? "确认清空并恢复" : "确认保存"}
          destructive={false}
          stepUpActive={stepUpActive}
          onConfirm={handleConfirmStepUp}
        />
      </CardContent>
    </Card>
  );
}

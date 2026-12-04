import { useEffect, useState } from "react";
import { KeyRound, RefreshCw, Save } from "lucide-react";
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
import { Switch } from "@/components/ui/switch";
import { HighRiskDialog } from "@/components/high-risk-dialog";
import { PlatformSignupCard } from "@/modules/platform-signup-card";
import {
  adminApi,
  LOGIN_METHOD_LABELS,
  type AdminMeResponse,
  type JwksKeySummaryItem,
  type PlatformChannelsStatus,
  type PlatformPolicyData,
  type PlatformSecuritySettings,
} from "@/lib/admin-auth";

interface MethodReadiness {
  ready: boolean;
  label: string;
  variant: "default" | "secondary" | "outline";
}

/** 计算单个登录方式在当前运行态能力开关与通道凭据下的就绪状态 */
function getLoginMethodReadiness(
  method: string,
  capabilities: Record<string, boolean>,
  channels: PlatformChannelsStatus | null,
): MethodReadiness {
  if (method === "email_password") {
    return capabilities.emailPassword === false
      ? { ready: false, label: "底层能力未启用", variant: "secondary" }
      : { ready: true, label: "已就绪", variant: "default" };
  }
  if (method === "username_password") {
    return capabilities.username === false
      ? { ready: false, label: "底层能力未启用", variant: "secondary" }
      : { ready: true, label: "已就绪", variant: "default" };
  }
  if (method === "phone_otp") {
    if (capabilities.phoneNumber === false) {
      return { ready: false, label: "底层能力未启用", variant: "secondary" };
    }
    if (channels && channels.smsConfigured === false) {
      return { ready: false, label: "缺短信通道", variant: "outline" };
    }
    return { ready: true, label: "已就绪", variant: "default" };
  }
  if (method === "email_otp") {
    if (capabilities.emailOtp === false) {
      return { ready: false, label: "底层能力未启用", variant: "secondary" };
    }
    if (channels && channels.mailerConfigured === false) {
      return { ready: false, label: "缺邮件通道", variant: "outline" };
    }
    return { ready: true, label: "已就绪", variant: "default" };
  }
  if (method === "magic_link") {
    if (capabilities.magicLink === false) {
      return { ready: false, label: "底层能力未启用", variant: "secondary" };
    }
    if (channels && channels.mailerConfigured === false) {
      return { ready: false, label: "缺邮件通道", variant: "outline" };
    }
    return { ready: true, label: "已就绪", variant: "default" };
  }
  if (method === "passkey") {
    return capabilities.passkey === false
      ? { ready: false, label: "底层能力未启用", variant: "secondary" }
      : { ready: true, label: "已就绪", variant: "default" };
  }
  if (method === "wechat_qr") {
    if (capabilities.wechatQr === false) {
      return { ready: false, label: "底层能力未启用", variant: "secondary" };
    }
    if (channels && !channels.wechatConfigured) {
      return { ready: false, label: "缺 OAuth 凭据", variant: "outline" };
    }
    return { ready: true, label: "已就绪", variant: "default" };
  }
  if (method.startsWith("social_")) {
    if (capabilities.socialProviders === false) {
      return { ready: false, label: "底层能力未启用", variant: "secondary" };
    }
    const provider = channels?.socialProviders.find((p) => p.methodKey === method);
    if (provider && !provider.configured) {
      return { ready: false, label: "缺 OAuth 凭据", variant: "outline" };
    }
    return { ready: true, label: "已就绪", variant: "default" };
  }
  return { ready: true, label: "已就绪", variant: "default" };
}

export function PoliciesModule({
  me,
  onSecurityRefresh,
}: {
  me: AdminMeResponse;
  onSecurityRefresh: () => void;
}) {
  const [policy, setPolicy] = useState<PlatformPolicyData | null>(null);
  const [securitySettings, setSecuritySettings] = useState<PlatformSecuritySettings>({
    wechatAllowOpenidFallback: false,
    anonymousEnabled: false,
  });
  const [channels, setChannels] = useState<PlatformChannelsStatus | null>(null);
  const [jwksKeys, setJwksKeys] = useState<JwksKeySummaryItem[]>([]);
  const [allMethods, setAllMethods] = useState<string[]>([]);
  const [capabilities, setCapabilities] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [rotateConfirmOpen, setRotateConfirmOpen] = useState(false);

  const canEdit = me.access.canManagePlatformPolicy;

  async function load() {
    setLoading(true);
    setError("");
    try {
      const [res, jwksRes] = await Promise.all([
        adminApi.getPlatformPolicy(),
        adminApi.getJwksStatus().catch(() => ({ keys: [] })),
      ]);
      setPolicy(res.policy);
      if (res.securitySettings) setSecuritySettings(res.securitySettings);
      if (res.channels) setChannels(res.channels);
      setAllMethods(res.allLoginMethods);
      setCapabilities(res.capabilities);
      setJwksKeys(jwksRes.keys);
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
    const readiness = getLoginMethodReadiness(method, capabilities, channels);
    if (enabled && !readiness.ready) {
      setError(`无法开启「${LOGIN_METHOD_LABELS[method] ?? method}」：${readiness.label}`);
      return;
    }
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

      <PlatformSignupCard me={me} onSecurityRefresh={onSecurityRefresh} />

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
                    value={policy.subScope === "app" || policy.subScope === "site" ? "site" : "tenant"}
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
                <div className="text-xs font-medium text-muted-foreground">
                  平台级允许的登录方式总开关（底层未就绪时自动锁定开启防呆）
                </div>
                <div className="max-h-72 overflow-y-auto rounded-md border border-border">
                  {(allMethods.length > 0 ? allMethods : ["email_password"]).map((method) => {
                    const checked = policy.loginMethods.includes(method);
                    const readiness = getLoginMethodReadiness(method, capabilities, channels);
                    const switchDisabled = !canEdit || (!checked && !readiness.ready);
                    return (
                      <div
                        key={method}
                        className="flex items-center justify-between gap-2 border-b border-border px-3 py-2 text-sm last:border-0"
                      >
                        <div className="min-w-0 flex-1 text-xs">
                          <span className="font-medium">{LOGIN_METHOD_LABELS[method] ?? method}</span>{" "}
                          <span className="font-mono text-[11px] text-muted-foreground">
                            ({method})
                          </span>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <Badge variant={readiness.variant} className="text-[11px]">
                            {readiness.label}
                          </Badge>
                          <Switch
                            checked={checked}
                            disabled={switchDisabled}
                            aria-label={`平台登录方式 ${method}`}
                            onCheckedChange={(nextChecked) =>
                              togglePlatformMethod(method, nextChecked)
                            }
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">已注册的运行态能力开关</CardTitle>
              <CardDescription>来自 Worker 环境变量解析结果，只读展示</CardDescription>
            </CardHeader>
            <CardContent className="max-h-96 space-y-2.5 overflow-y-auto text-sm">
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

          <Card>
            <CardHeader>
              <CardTitle className="text-sm font-medium">外部身份通道与安全特例</CardTitle>
              <CardDescription>
                未在 Worker Secrets 配置凭据的通道，登录页将自动隐藏并由服务端拒绝直调
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                  <div>
                    <div className="text-xs font-medium">微信缺 unionid 允许 openid 降级</div>
                    <div className="text-[11px] text-muted-foreground">
                      危险开关：仅限未接入微信开放平台主体时临时开启，每次降级强制写审计
                    </div>
                  </div>
                  <Switch
                    checked={securitySettings.wechatAllowOpenidFallback}
                    disabled={!canEdit}
                    aria-label="微信 openid 降级模式"
                    onCheckedChange={(v) =>
                      setSecuritySettings((prev) => ({ ...prev, wechatAllowOpenidFallback: v }))
                    }
                  />
                </div>
                <div className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                  <div>
                    <div className="text-xs font-medium">平台级匿名体验登录（anonymous）</div>
                    <div className="text-[11px] text-muted-foreground">
                      仅平台全局生效；租户与站点策略严禁越权开启匿名登录
                    </div>
                  </div>
                  <Switch
                    checked={securitySettings.anonymousEnabled}
                    disabled={!canEdit}
                    aria-label="平台匿名登录开关"
                    onCheckedChange={(v) =>
                      setSecuritySettings((prev) => ({ ...prev, anonymousEnabled: v }))
                    }
                  />
                </div>
              </div>

              {channels && (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <div className="text-xs font-medium text-muted-foreground">
                      基础消息通道健康状态
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Badge
                        variant={channels.mailerConfigured ? "default" : "destructive"}
                        className="text-[11px]"
                      >
                        事务邮件通道（Resend）：{channels.mailerConfigured ? "已就绪" : "未配置"}
                      </Badge>
                      <Badge
                        variant={channels.smsConfigured ? "default" : "secondary"}
                        className="text-[11px]"
                      >
                        短信通道（前期关闭）：{channels.smsConfigured ? "已就绪" : "未启用"}
                      </Badge>
                    </div>
                  </div>
                  <div className="space-y-2">
                    <div className="text-xs font-medium text-muted-foreground">
                      第三方凭据配置状态（共 {channels.socialProviders.filter((p) => p.configured).length} /{" "}
                      {channels.socialProviders.length} 社交 + 微信）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {channels.socialProviders.map((p) => (
                        <Badge key={p.id} variant={p.configured ? "default" : "outline"} className="text-[11px]">
                          {p.label}：{p.configured ? "已配置" : "未配置"}
                        </Badge>
                      ))}
                      <Badge
                        variant={channels.wechatConfigured ? "default" : "outline"}
                        className="text-[11px]"
                      >
                        微信扫码：{channels.wechatConfigured ? "已配置" : "未配置"}
                      </Badge>
                      <Badge
                        variant={channels.turnstileConfigured ? "default" : "outline"}
                        className="text-[11px]"
                      >
                        Turnstile：{channels.turnstileConfigured ? "已配置" : "未配置"}
                      </Badge>
                    </div>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <CardTitle className="flex items-center gap-1.5 text-sm font-medium">
                    <KeyRound className="size-4 text-primary" aria-hidden="true" />
                    JWKS 签名密钥与无损轮换
                  </CardTitle>
                  <CardDescription>
                    轮换后签发新 kid 密钥，旧密钥自动进入 30 天宽限过渡期供历史 ID Token 验签
                  </CardDescription>
                </div>
                {canEdit && (
                  <Button size="sm" variant="outline" onClick={() => setRotateConfirmOpen(true)}>
                    <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
                    轮换 JWKS 密钥
                  </Button>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              {jwksKeys.length === 0 ? (
                <p className="text-muted-foreground">暂无已落库的非对称签名密钥（首次签发 ID Token 时自动初始化）。</p>
              ) : (
                jwksKeys.map((k) => (
                  <div
                    key={k.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-mono font-medium text-foreground">kid: {k.id}</div>
                      <div className="text-[11px] text-muted-foreground">
                        算法：{k.alg}
                        {k.crv ? ` (${k.crv})` : ""} · 创建：{k.createdAt.slice(0, 19).replace("T", " ")}
                      </div>
                    </div>
                    <Badge variant={k.status === "active" ? "default" : "secondary"}>
                      {k.status === "active"
                        ? "当前主签发密钥"
                        : k.status === "grace_period"
                          ? "过渡验证期"
                          : "已过期"}
                    </Badge>
                  </div>
                ))
              )}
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
            wechatAllowOpenidFallback: securitySettings.wechatAllowOpenidFallback,
            anonymousEnabled: securitySettings.anonymousEnabled,
            reason,
            totpCode,
          });
          setPolicy(res.policy);
          if (res.securitySettings) setSecuritySettings(res.securitySettings);
          setNotice("平台级基线策略已更新并写入审计日志。");
          onSecurityRefresh();
        }}
      />

      <HighRiskDialog
        open={rotateConfirmOpen}
        onOpenChange={setRotateConfirmOpen}
        title="确认立即轮换平台 JWKS 密钥？"
        desc="系统将生成新的非对称密钥对用于后续 ID Token 签名，旧公钥在 30 天宽限期内仍保留于 /jwks 中供历史令牌校验。"
        confirmText="确认生成新密钥对"
        destructive={false}
        stepUpActive={me.security.stepUpActive}
        onConfirm={async ({ reason, totpCode }) => {
          const res = await adminApi.rotateJwks({ reason, totpCode });
          setNotice(`JWKS 轮换完成：新主密钥 kid=${res.newKey.id} (${res.newKey.alg}) 已启用。`);
          await load();
          onSecurityRefresh();
        }}
      />
    </div>
  );
}

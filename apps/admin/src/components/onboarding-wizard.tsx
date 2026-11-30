import { useState } from "react";
import { Check, CheckCircle2, Copy, KeyRound, Play, Sparkles } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  adminApi,
  LOGIN_METHOD_LABELS,
  type PlatformPolicyData,
  type SiteItem,
  type TenantListItem,
} from "@/lib/admin-auth";

const STEPS = [
  "1. 选择租户",
  "2. 站点信息",
  "3. 回调地址",
  "4. 登录方式",
  "5. 策略配置",
  "6. 创建与预演",
] as const;

export interface OnboardingWizardProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tenants: TenantListItem[];
  canCreateTenant: boolean;
  platformPolicy: PlatformPolicyData;
  onCompleted: (site: SiteItem) => void;
}

/**
 * 6 步接入向导（FR-C11）：
 * 租户选择/新建 → 站点信息 → 回调地址 → 登录方式 → 策略配置 → 创建并一次性展示 secret + 预演连接测试。
 */
export function OnboardingWizard({
  open,
  onOpenChange,
  tenants,
  canCreateTenant,
  platformPolicy,
  onCompleted,
}: OnboardingWizardProps) {
  const [step, setStep] = useState(0);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Step 1: 租户
  const [createNewTenant, setCreateNewTenant] = useState(tenants.length === 0 && canCreateTenant);
  const [selectedTenantId, setSelectedTenantId] = useState(tenants[0]?.id ?? "");
  const [newTenantName, setNewTenantName] = useState("");
  const [newTenantSlug, setNewTenantSlug] = useState("");

  // Step 2: 站点信息
  const [displayName, setDisplayName] = useState("");
  const [domain, setDomain] = useState("");
  const [contactEmail, setContactEmail] = useState("");

  // Step 3: 回调地址
  const [redirectUri, setRedirectUri] = useState("");
  const [postLogoutUri, setPostLogoutUri] = useState("");
  const [backchannelUri, setBackchannelUri] = useState("");

  // Step 4: 登录方式
  const [selectedMethods, setSelectedMethods] = useState<string[]>(
    platformPolicy.loginMethods.length > 0 ? [...platformPolicy.loginMethods] : ["email_password"],
  );

  // Step 5: 策略配置
  const [subScope, setSubScope] = useState<"" | "tenant" | "site">("");
  const [silentSso, setSilentSso] = useState<"" | "off" | "on" | "ask">("");

  // Step 6: 创建结果与预演
  const [createdResult, setCreatedResult] = useState<{
    site: SiteItem;
    clientId: string;
    clientSecret: string;
  } | null>(null);
  const [copiedSecret, setCopiedSecret] = useState(false);
  const [previewChecks, setPreviewChecks] = useState<
    Array<{ name: string; passed: boolean; value: string }> | null
  >(null);
  const [previewRunning, setPreviewRunning] = useState(false);

  function resetAll() {
    setStep(0);
    setError("");
    setSubmitting(false);
    setCreateNewTenant(tenants.length === 0 && canCreateTenant);
    setSelectedTenantId(tenants[0]?.id ?? "");
    setNewTenantName("");
    setNewTenantSlug("");
    setDisplayName("");
    setDomain("");
    setContactEmail("");
    setRedirectUri("");
    setPostLogoutUri("");
    setBackchannelUri("");
    setSelectedMethods(
      platformPolicy.loginMethods.length > 0 ? [...platformPolicy.loginMethods] : ["email_password"],
    );
    setSubScope("");
    setSilentSso("");
    setCreatedResult(null);
    setCopiedSecret(false);
    setPreviewChecks(null);
  }

  function handleOpenChange(next: boolean) {
    if (!next) {
      resetAll();
    } else if (!selectedTenantId && tenants[0]?.id) {
      setSelectedTenantId(tenants[0].id);
    }
    onOpenChange(next);
  }

  function toggleMethod(method: string, checked: boolean) {
    setError("");
    if (!checked && selectedMethods.length <= 1) {
      setError("每个站点至少保留一种可用登录方式");
      return;
    }
    setSelectedMethods((prev) =>
      checked ? [...new Set([...prev, method])] : prev.filter((m) => m !== method),
    );
  }

  function handleNext() {
    setError("");
    if (step === 0) {
      if (createNewTenant) {
        if (newTenantName.trim().length < 2) {
          setError("请填写至少 2 个字符的新租户名称");
          return;
        }
        if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(newTenantSlug.trim().toLowerCase())) {
          setError("租户 slug 需为 3~50 位小写字母、数字或连字符");
          return;
        }
      } else if (!selectedTenantId) {
        setError("请选择一个目标租户");
        return;
      }
    } else if (step === 1) {
      if (displayName.trim().length < 2) {
        setError("请填写至少 2 个字符的站点名称");
        return;
      }
      // 自动推导默认回调地址（FR-C11：默认 ${origin}/api/auth/callback）
      if (!redirectUri.trim() && domain.trim()) {
        const normalizedOrigin = domain.trim().startsWith("http")
          ? domain.trim().replace(/\/$/, "")
          : `https://${domain.trim().replace(/\/$/, "")}`;
        setRedirectUri(`${normalizedOrigin}/api/auth/callback`);
      }
    } else if (step === 2) {
      if (!redirectUri.trim()) {
        setError("请至少填写一个合法的回调地址（redirect_uri）");
        return;
      }
    } else if (step === 3) {
      if (selectedMethods.length === 0) {
        setError("请至少启用一种登录方式");
        return;
      }
    }
    setStep((s) => Math.min(STEPS.length - 1, s + 1));
  }

  async function handleCreateSite() {
    setSubmitting(true);
    setError("");
    try {
      let targetTenantId = selectedTenantId;
      if (createNewTenant) {
        const res = await adminApi.createTenant({
          name: newTenantName.trim(),
          slug: newTenantSlug.trim().toLowerCase(),
        });
        targetTenantId = res.tenant.id;
      }

      const redirectUris = redirectUri
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const postLogoutRedirectUris = postLogoutUri
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);

      const created = await adminApi.createSite({
        tenantId: targetTenantId,
        displayName: displayName.trim(),
        domain: domain.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        redirectUris,
        postLogoutRedirectUris,
        backchannelLogoutUri: backchannelUri.trim() || undefined,
        loginMethods: selectedMethods,
        subStrategy: "pairwise",
        ...(subScope ? { subScope } : {}),
        ...(silentSso ? { silentSso } : {}),
      });

      setCreatedResult({
        site: created.site,
        clientId: created.credentials.clientId,
        clientSecret: created.credentials.clientSecret,
      });
      onCompleted(created.site);
    } catch (err) {
      setError(err instanceof Error ? err.message : "创建站点失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRunPreviewTest() {
    if (!createdResult) return;
    setPreviewRunning(true);
    setError("");
    try {
      const { ticket } = await adminApi.createPreviewTicket(
        createdResult.site.id,
        createdResult.site.redirectUris[0],
      );
      const verified = await adminApi.verifyPreviewTicket(createdResult.site.id, ticket.id, {
        issuer: ticket.issuer,
        clientId: ticket.clientId,
        redirectUri: ticket.redirectUri,
      });
      setPreviewChecks(verified.checks);
    } catch (err) {
      setError(err instanceof Error ? err.message : "预演连接校验失败");
    } finally {
      setPreviewRunning(false);
    }
  }

  async function copySecret() {
    if (!createdResult) return;
    try {
      await navigator.clipboard.writeText(createdResult.clientSecret);
      setCopiedSecret(true);
      setTimeout(() => setCopiedSecret(false), 2000);
    } catch {
      setCopiedSecret(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" aria-hidden="true" />
            6 步站点接入向导
          </DialogTitle>
          <DialogDescription>
            全流程自动写入 pairwise / PKCE S256 / End-Session 安全基线并生成一次性客户端密钥
          </DialogDescription>
        </DialogHeader>

        {/* 步骤条 */}
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
          {STEPS.map((label, idx) => (
            <div
              key={label}
              className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                idx === step
                  ? "border-primary bg-primary/10 text-primary"
                  : idx < step
                    ? "border-emerald-500/40 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400"
                    : "border-border text-muted-foreground"
              }`}
            >
              {label}
            </div>
          ))}
        </div>

        <div className="space-y-4 py-2">
          {step === 0 && (
            <div className="space-y-3">
              {canCreateTenant && (
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant={!createNewTenant ? "default" : "outline"}
                    disabled={tenants.length === 0}
                    onClick={() => setCreateNewTenant(false)}
                  >
                    选择已有租户
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={createNewTenant ? "default" : "outline"}
                    onClick={() => setCreateNewTenant(true)}
                  >
                    新建租户
                  </Button>
                </div>
              )}

              {!createNewTenant ? (
                <div className="space-y-1.5">
                  <Label htmlFor="wiz-tenant-select">所属租户</Label>
                  <select
                    id="wiz-tenant-select"
                    value={selectedTenantId}
                    onChange={(e) => setSelectedTenantId(e.target.value)}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs"
                  >
                    {tenants.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.slug})
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="wiz-tenant-name">新租户名称</Label>
                    <Input
                      id="wiz-tenant-name"
                      placeholder="例如：星辰学院"
                      value={newTenantName}
                      onChange={(e) => setNewTenantName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="wiz-tenant-slug">租户标识（slug）</Label>
                    <Input
                      id="wiz-tenant-slug"
                      placeholder="例如：star-academy"
                      value={newTenantSlug}
                      onChange={(e) => setNewTenantSlug(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {step === 1 && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="wiz-site-name">站点名称</Label>
                <Input
                  id="wiz-site-name"
                  placeholder="例如：星辰门户主站"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wiz-site-domain">站点主域名（可选）</Label>
                  <Input
                    id="wiz-site-domain"
                    placeholder="portal.example.com"
                    value={domain}
                    onChange={(e) => setDomain(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wiz-site-contact">技术联系人邮箱（可选）</Label>
                  <Input
                    id="wiz-site-contact"
                    type="email"
                    placeholder="ops@example.com"
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="wiz-redirect-uri">登录回调地址（redirect_uris，生产必须 https）</Label>
                <Input
                  id="wiz-redirect-uri"
                  placeholder="https://portal.example.com/api/auth/callback"
                  value={redirectUri}
                  onChange={(e) => setRedirectUri(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  pairwise 站点支持多个同 host+port 回调地址（用逗号分隔），禁止通配符 * 与 #fragment。
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wiz-post-logout">退出回跳地址（post_logout_redirect_uris，可选）</Label>
                <Input
                  id="wiz-post-logout"
                  placeholder="https://portal.example.com/logged-out"
                  value={postLogoutUri}
                  onChange={(e) => setPostLogoutUri(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="wiz-backchannel">Back-Channel Logout 接收地址（可选）</Label>
                <Input
                  id="wiz-backchannel"
                  placeholder="https://portal.example.com/api/auth/backchannel-logout"
                  value={backchannelUri}
                  onChange={(e) => setBackchannelUri(e.target.value)}
                />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-2.5">
              <p className="text-xs text-muted-foreground">
                受平台总开关约束：仅展示平台已开放的登录方式，且每个站点至少保留 1 种。
              </p>
              <div className="rounded-md border border-border">
                {["email_password", "username_password", "passkey", "social_google", "social_github", "wechat_qr"].map(
                  (method) => {
                    const platformAllowed = platformPolicy.loginMethods.includes(method);
                    return (
                      <div
                        key={method}
                        className="flex items-center justify-between border-b border-border px-3 py-2.5 text-sm last:border-0"
                      >
                        <div className="flex items-center gap-2">
                          <span>{LOGIN_METHOD_LABELS[method] ?? method}</span>
                          {!platformAllowed && <Badge variant="secondary">平台未开放</Badge>}
                        </div>
                        <Switch
                          checked={selectedMethods.includes(method)}
                          disabled={!platformAllowed}
                          aria-label={LOGIN_METHOD_LABELS[method] ?? method}
                          onCheckedChange={(checked) => toggleMethod(method, checked)}
                        />
                      </div>
                    );
                  },
                )}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-3">
              <div className="rounded-md border border-border bg-muted/30 p-3 text-xs space-y-1">
                <div className="font-medium text-foreground">平台强制安全基线（自动直写 D1）</div>
                <div className="text-muted-foreground">
                  confidential client · subjectType=pairwise · requirePKCE=S256 · enableEndSession=true ·
                  skipConsent=true · 禁用 refresh_token
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="wiz-sub-scope">sub 作用域覆盖（subScope）</Label>
                  <select
                    id="wiz-sub-scope"
                    value={subScope}
                    onChange={(e) => setSubScope(e.target.value as "" | "tenant" | "site")}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  >
                    <option value="">继承租户默认</option>
                    <option value="tenant">tenant（同租户各站一致）</option>
                    <option value="site">site（每站点独立）</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="wiz-silent-sso">静默登录覆盖（silentSso）</Label>
                  <select
                    id="wiz-silent-sso"
                    value={silentSso}
                    onChange={(e) => setSilentSso(e.target.value as "" | "off" | "on" | "ask")}
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                  >
                    <option value="">继承租户默认</option>
                    <option value="off">off（始终显示交互页）</option>
                    <option value="on">on（顶层 prompt=none）</option>
                    <option value="ask">ask（提示确认）</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          {step === 5 && !createdResult && (
            <div className="space-y-3 text-sm">
              <div className="rounded-md border border-border p-3.5 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">站点名称</span>
                  <span className="font-medium">{displayName}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">回调地址</span>
                  <span className="font-mono break-all text-right">{redirectUri}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">登录方式</span>
                  <span>{selectedMethods.map((m) => LOGIN_METHOD_LABELS[m] ?? m).join("、")}</span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">策略覆盖</span>
                  <span>
                    subScope={subScope || "继承租户"} · silentSso={silentSso || "继承租户"}
                  </span>
                </div>
              </div>
              <Button
                type="button"
                className="w-full"
                disabled={submitting}
                onClick={() => void handleCreateSite()}
              >
                {submitting ? "正在创建站点与 OIDC 凭据…" : "确认创建站点并生成一次性密钥"}
              </Button>
            </div>
          )}

          {step === 5 && createdResult && (
            <div className="space-y-4">
              <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3.5 space-y-2.5">
                <div className="flex items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-300">
                  <KeyRound className="size-4 shrink-0" aria-hidden="true" />
                  一次性客户端凭据（关闭弹窗后无法再次查看明文 client_secret）
                </div>
                <div className="space-y-1.5 text-xs">
                  <div>
                    <span className="text-muted-foreground">Client ID：</span>
                    <code className="font-mono font-medium select-all">{createdResult.clientId}</code>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">Client Secret：</span>
                    <code
                      data-testid="wizard-client-secret"
                      className="break-all rounded bg-background px-1.5 py-0.5 font-mono font-medium select-all"
                    >
                      {createdResult.clientSecret}
                    </code>
                    <Button type="button" size="sm" variant="outline" onClick={() => void copySecret()}>
                      {copiedSecret ? (
                        <>
                          <Check className="mr-1 size-3.5" />
                          已复制
                        </>
                      ) : (
                        <>
                          <Copy className="mr-1 size-3.5" />
                          复制密钥
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium">配置一致性预演测试（FR-C11）</span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={previewRunning}
                    onClick={() => void handleRunPreviewTest()}
                  >
                    <Play className="mr-1.5 size-3.5" />
                    {previewRunning ? "正在校验…" : "运行预演测试连接"}
                  </Button>
                </div>

                {previewChecks && (
                  <div
                    data-testid="wizard-preview-result"
                    className="rounded-md border border-emerald-500/40 bg-emerald-500/5 p-3 space-y-1.5 text-xs"
                  >
                    <div className="flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                      预演票据核验通过，配置一致可投产
                    </div>
                    {previewChecks.map((chk) => (
                      <div key={chk.name} className="flex items-center justify-between gap-2">
                        <span className="text-muted-foreground">{chk.name}</span>
                        <span className="font-mono text-foreground">{chk.value}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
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
        </div>

        <DialogFooter className="gap-2">
          {!createdResult ? (
            <>
              <Button
                type="button"
                variant="outline"
                disabled={step === 0 || submitting}
                onClick={() => {
                  setError("");
                  setStep((s) => Math.max(0, s - 1));
                }}
              >
                上一步
              </Button>
              {step < STEPS.length - 1 && (
                <Button type="button" onClick={handleNext}>
                  下一步
                </Button>
              )}
            </>
          ) : (
            <Button type="button" onClick={() => handleOpenChange(false)}>
              完成并返回站点列表
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

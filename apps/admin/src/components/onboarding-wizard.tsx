import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@idp/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { StepConfigFields } from "@/components/onboarding/step-config-fields";
import { StepCredentialsAndPreview } from "@/components/onboarding/step-credentials-and-preview";
import {
  adminApi,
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

  const [createNewTenant, setCreateNewTenant] = useState(tenants.length === 0 && canCreateTenant);
  const [selectedTenantId, setSelectedTenantId] = useState(tenants[0]?.id ?? "");
  const [newTenantName, setNewTenantName] = useState("");
  const [newTenantSlug, setNewTenantSlug] = useState("");

  const [displayName, setDisplayName] = useState("");
  const [domain, setDomain] = useState("");
  const [contactEmail, setContactEmail] = useState("");

  const [redirectUri, setRedirectUri] = useState("");
  const [postLogoutUri, setPostLogoutUri] = useState("");
  const [backchannelUri, setBackchannelUri] = useState("");

  const [selectedMethods, setSelectedMethods] = useState<string[]>(
    platformPolicy.loginMethods.length > 0 ? [...platformPolicy.loginMethods] : ["email_password"],
  );

  const [subScope, setSubScope] = useState<"" | "tenant" | "site">("");
  const [silentSso, setSilentSso] = useState<"" | "off" | "on" | "ask">("");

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

  useEffect(() => {
    if (open) {
      resetAll();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function handleOpenChange(next: boolean) {
    if (!next) {
      resetAll();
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
    } else if (step === 3 && selectedMethods.length === 0) {
      setError("请至少启用一种登录方式");
      return;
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
        setSelectedTenantId(res.tenant.id);
        setCreateNewTenant(false);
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
          {step < 5 ? (
            <StepConfigFields
              step={step}
              tenants={tenants}
              canCreateTenant={canCreateTenant}
              platformPolicy={platformPolicy}
              createNewTenant={createNewTenant}
              selectedTenantId={selectedTenantId}
              newTenantName={newTenantName}
              newTenantSlug={newTenantSlug}
              displayName={displayName}
              domain={domain}
              contactEmail={contactEmail}
              redirectUri={redirectUri}
              postLogoutUri={postLogoutUri}
              backchannelUri={backchannelUri}
              selectedMethods={selectedMethods}
              subScope={subScope}
              silentSso={silentSso}
              onCreateNewTenantChange={setCreateNewTenant}
              onSelectedTenantIdChange={setSelectedTenantId}
              onNewTenantNameChange={setNewTenantName}
              onNewTenantSlugChange={setNewTenantSlug}
              onDisplayNameChange={setDisplayName}
              onDomainChange={setDomain}
              onContactEmailChange={setContactEmail}
              onRedirectUriChange={setRedirectUri}
              onPostLogoutUriChange={setPostLogoutUri}
              onBackchannelUriChange={setBackchannelUri}
              onToggleMethod={toggleMethod}
              onSubScopeChange={setSubScope}
              onSilentSsoChange={setSilentSso}
            />
          ) : (
            <StepCredentialsAndPreview
              displayName={displayName}
              redirectUri={redirectUri}
              selectedMethods={selectedMethods}
              subScope={subScope}
              silentSso={silentSso}
              submitting={submitting}
              createdResult={createdResult}
              copiedSecret={copiedSecret}
              previewChecks={previewChecks}
              previewRunning={previewRunning}
              onCreateSite={() => void handleCreateSite()}
              onCopySecret={() => void copySecret()}
              onRunPreviewTest={() => void handleRunPreviewTest()}
            />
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

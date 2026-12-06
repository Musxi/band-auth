import { Check, CheckCircle2, Copy, KeyRound, Play } from "lucide-react";
import { Button } from "@idp/ui";
import { LOGIN_METHOD_LABELS, type SiteItem } from "@/lib/admin-auth";

export interface StepCredentialsAndPreviewProps {
  displayName: string;
  redirectUri: string;
  selectedMethods: string[];
  subScope: string;
  silentSso: string;
  submitting: boolean;
  createdResult: {
    site: SiteItem;
    clientId: string;
    clientSecret: string;
  } | null;
  copiedSecret: boolean;
  previewChecks: Array<{ name: string; passed: boolean; value: string }> | null;
  previewRunning: boolean;
  onCreateSite: () => void;
  onCopySecret: () => void;
  onRunPreviewTest: () => void;
}

export function StepCredentialsAndPreview({
  displayName,
  redirectUri,
  selectedMethods,
  subScope,
  silentSso,
  submitting,
  createdResult,
  copiedSecret,
  previewChecks,
  previewRunning,
  onCreateSite,
  onCopySecret,
  onRunPreviewTest,
}: StepCredentialsAndPreviewProps) {
  if (!createdResult) {
    return (
      <div className="space-y-3 text-sm">
        <div className="space-y-2 rounded-md border border-border p-3.5 text-xs">
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">站点名称</span>
            <span className="font-medium">{displayName}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">回调地址</span>
            <span className="break-all text-right font-mono">{redirectUri}</span>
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
        <Button type="button" className="w-full" disabled={submitting} onClick={onCreateSite}>
          {submitting ? "正在创建站点与 OIDC 凭据…" : "确认创建站点并生成一次性密钥"}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="space-y-2.5 rounded-md border border-[var(--status-warning)]/40 bg-[var(--status-warning-soft)] p-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--status-warning)]">
          <KeyRound className="size-4 shrink-0" aria-hidden="true" />
          一次性客户端凭据（关闭弹窗后无法再次查看明文 client_secret）
        </div>
        <div className="space-y-1.5 text-xs">
          <div>
            <span className="text-muted-foreground">Client ID：</span>
            <code className="select-all font-mono font-medium">{createdResult.clientId}</code>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">Client Secret：</span>
            <code
              data-testid="wizard-client-secret"
              className="select-all break-all rounded bg-background px-1.5 py-0.5 font-mono font-medium"
            >
              {createdResult.clientSecret}
            </code>
            <Button type="button" size="sm" variant="outline" onClick={onCopySecret}>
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
            onClick={onRunPreviewTest}
          >
            <Play className="mr-1.5 size-3.5" />
            {previewRunning ? "正在校验…" : "运行预演测试连接"}
          </Button>
        </div>

        {previewChecks && (
          <div
            data-testid="wizard-preview-result"
            className="space-y-1.5 rounded-md border border-[var(--status-success)]/40 bg-[var(--status-success-soft)] p-3 text-xs"
          >
            <div className="flex items-center gap-1.5 font-medium text-[var(--status-success)]">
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
  );
}

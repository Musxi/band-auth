import { useRef, useState, type ReactNode } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";
import { useAdminSecurity } from "@/components/admin-security-context";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Input, Label } from "@idp/ui";

export interface HighRiskDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  desc: string;
  confirmText?: string;
  destructive?: boolean;
  stepUpActive: boolean;
  requireTotp?: boolean;
  children?: ReactNode;
  onConfirm: (payload: { reason: string; totpCode?: string }) => Promise<void>;
}

/**
 * 高危操作二次确认 + 5 分钟 TOTP Step-Up 弹窗（FR-B31）。
 * 若当前会话尚未在 5 分钟内完成 step-up，要求输入 6 位 TOTP 动态码现场核验。
 */
export function HighRiskDialog({
  open,
  onOpenChange,
  title,
  desc,
  confirmText = "确认执行",
  destructive = true,
  stepUpActive,
  requireTotp,
  children,
  onConfirm,
}: HighRiskDialogProps) {
  const { requireAdmin2FA, twoFactorEnabled } = useAdminSecurity();
  const needsTotp = requireTotp ?? (requireAdmin2FA || twoFactorEnabled);
  const [reason, setReason] = useState("");
  const [totpCode, setTotpCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const totpInputRef = useRef<HTMLInputElement>(null);

  function handleOpenChange(next: boolean) {
    if (!next) {
      setError("");
      setTotpCode("");
      setReason("");
    }
    onOpenChange(next);
  }

  async function handleConfirm() {
    if (needsTotp && !stepUpActive && !/^\d{6}$/.test(totpCode.trim())) {
      setError("请输入验证器 App 中的 6 位数字验证码");
      totpInputRef.current?.focus();
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      await onConfirm({
        reason: reason.trim(),
        totpCode: totpCode.trim() || undefined,
      });
      setReason("");
      setTotpCode("");
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={title}
      desc={desc}
      confirmText={submitting ? "正在执行…" : confirmText}
      destructive={destructive}
      isLoading={submitting}
      handleConfirm={() => void handleConfirm()}
    >
      <div className="space-y-3">
        {children}

        <div className="space-y-1.5">
          <Label htmlFor="high-risk-reason" className="text-xs">
            操作原因（记入不可篡改审计日志）
          </Label>
          <Input
            id="high-risk-reason"
            placeholder="例如：定期轮换密钥 / 租户违规停用"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </div>

        {needsTotp ? (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="high-risk-totp" className="text-xs">
                TOTP 6 位验证码{stepUpActive ? "（当前 5 分钟窗口已通过，可选）" : "（必填）"}
              </Label>
              {stepUpActive ? (
                <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400">
                  <ShieldCheck className="size-3.5" aria-hidden="true" />
                  Step-Up 有效
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                  <ShieldAlert className="size-3.5" aria-hidden="true" />
                  需要重新验证
                </span>
              )}
            </div>
            <Input
              ref={totpInputRef}
              id="high-risk-totp"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              placeholder="请输入 6 位动态验证码"
              aria-invalid={Boolean(error)}
              aria-describedby={error ? "high-risk-error" : undefined}
              value={totpCode}
              onChange={(e) => setTotpCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
            />
          </div>
        ) : (
          <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">
            当前账号未启用 TOTP 2FA，确认后将直接执行并记入审计日志（建议在安全设置中按需开启 2FA）。
          </div>
        )}

        {error && (
          <div
            id="high-risk-error"
            role="alert"
            className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        )}
      </div>
    </ConfirmDialog>
  );
}

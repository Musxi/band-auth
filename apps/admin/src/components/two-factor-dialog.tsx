import { useState } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import { Button, Input, Label } from "@idp/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { adminApi, type AdminMeResponse } from "@/lib/admin-auth";

export interface TwoFactorDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  me: AdminMeResponse;
  onSuccess: () => void;
}

/**
 * 通用管理员 2FA 绑定 / Step-Up 弹窗（适用于所有管理员角色，含无 admins 菜单的 tenant_admin / site_admin）。
 */
export function TwoFactorDialog({ open, onOpenChange, me, onSuccess }: TwoFactorDialogProps) {
  const [setupInfo, setSetupInfo] = useState<{
    secret: string;
    otpauthUri: string;
    backupCodes: string[];
  } | null>(null);
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function handleClose(next: boolean) {
    if (!next) {
      setError("");
      setNotice("");
      setCode("");
      setSetupInfo(null);
    }
    onOpenChange(next);
  }

  async function handleInitSetup() {
    setSubmitting(true);
    setError("");
    try {
      const res = await adminApi.setup2fa();
      setSetupInfo(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "初始化 2FA 失败");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleVerify2fa() {
    setSubmitting(true);
    setError("");
    try {
      await adminApi.verify2fa(code.trim());
      setNotice("已完成 TOTP 2FA 绑定，且当前会话已自动激活 5 分钟高危 step-up。");
      setSetupInfo(null);
      setCode("");
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "验证码错误或已过期");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStepUp() {
    setSubmitting(true);
    setError("");
    try {
      await adminApi.stepUp(code.trim());
      setNotice("Step-Up 二次认证已刷新，有效期 5 分钟。");
      setCode("");
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Step-Up 校验失败");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
            {me.security.twoFactorEnabled ? "管理员 Step-Up 强认证" : "绑定管理员 TOTP 2FA"}
          </DialogTitle>
          <DialogDescription>
            {me.security.twoFactorEnabled
              ? "输入身份验证器中的 6 位动态码刷新 5 分钟高危操作权限。"
              : me.security.requireAdmin2FA
                ? "当前平台已开启强制管理员 2FA，所有管理写操作均要求启用 TOTP 2FA（FR-B31 / FR-B33）。"
                : "启用 TOTP 2FA 后，登录与高危管理操作将增加 6 位动态码保护（当前为可选推荐）。"}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 text-xs">
          {error && (
            <div
              role="alert"
              className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-destructive"
            >
              {error}
            </div>
          )}
          {notice && (
            <div
              role="status"
              className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-emerald-700 dark:text-emerald-400"
            >
              {notice}
            </div>
          )}

          {!me.security.twoFactorEnabled ? (
            !setupInfo ? (
              <div className="space-y-3">
                <p className="text-muted-foreground">
                  点击下方按钮生成专属 Base32 TOTP 密钥与一次性恢复备份码，录入验证器后输入 6 位动态码完成激活。
                </p>
                <Button onClick={() => void handleInitSetup()} disabled={submitting} className="w-full">
                  <KeyRound className="mr-1.5 size-3.5" aria-hidden="true" />
                  {submitting ? "正在生成密钥…" : "生成 TOTP 密钥与备份码"}
                </Button>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="space-y-1">
                  <div className="font-medium">1. TOTP 密钥（请录入身份验证器）</div>
                  <div
                    data-testid="dialog-totp-secret"
                    className="rounded bg-muted p-2 font-mono break-all select-all"
                  >
                    {setupInfo.secret}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="font-medium">2. 一次性恢复备份码（请妥善离线保存）</div>
                  <div className="grid grid-cols-2 gap-1 rounded bg-muted p-2 font-mono text-[11px]">
                    {setupInfo.backupCodes.map((b) => (
                      <span key={b}>{b}</span>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="dialog-2fa-code" className="text-xs">
                    3. 输入 6 位 TOTP 验证码激活
                  </Label>
                  <Input
                    id="dialog-2fa-code"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                  />
                </div>
                <Button
                  className="w-full"
                  disabled={submitting || code.length !== 6}
                  onClick={() => void handleVerify2fa()}
                >
                  {submitting ? "正在激活…" : "确认激活 2FA"}
                </Button>
              </div>
            )
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="dialog-stepup-code" className="text-xs">
                  6 位 TOTP 动态码
                </Label>
                <Input
                  id="dialog-stepup-code"
                  inputMode="numeric"
                  maxLength={6}
                  placeholder="000000"
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
                />
              </div>
              <Button
                className="w-full"
                disabled={submitting || code.length !== 6}
                onClick={() => void handleStepUp()}
              >
                {submitting ? "正在校验…" : "验证并刷新 Step-Up"}
              </Button>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => handleClose(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

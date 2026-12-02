import type { FormEvent } from "react";
import { Button, CardContent, CardHeader, Input, Label } from "@idp/ui";
import { ShieldCheck } from "lucide-react";

export interface TwoFactorChallengePanelProps {
  mode: "totp" | "backup";
  code: string;
  error: string;
  submitting: boolean;
  onCodeChange: (value: string) => void;
  onToggleMode: () => void;
  onBack: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}

export function TwoFactorChallengePanel({
  mode,
  code,
  error,
  submitting,
  onCodeChange,
  onToggleMode,
  onBack,
  onSubmit,
}: TwoFactorChallengePanelProps) {
  return (
    <>
      <CardHeader className="pb-2">
        <div className="flex items-center gap-1.5 text-sm font-medium">
          <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
          双因素身份验证（2FA）
        </div>
        <p className="text-xs text-muted-foreground">
          {mode === "totp"
            ? "请输入身份验证器中的 6 位动态验证码以完成登录"
            : "请输入任一未使用的 10 位一次性恢复备份码"}
        </p>
      </CardHeader>
      <CardContent>
        <form className="space-y-4" onSubmit={onSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="two-factor-code">
              {mode === "totp" ? "6 位 TOTP 验证码" : "一次性备份码"}
            </Label>
            <Input
              id="two-factor-code"
              inputMode={mode === "totp" ? "numeric" : "text"}
              autoComplete="one-time-code"
              autoFocus
              placeholder={mode === "totp" ? "000000" : "XXXXX-XXXXX"}
              maxLength={mode === "totp" ? 6 : 32}
              required
              value={code}
              disabled={submitting}
              className="font-mono tabular-nums"
              onChange={(e) =>
                onCodeChange(
                  mode === "totp"
                    ? e.target.value.replace(/[^\d]/g, "").slice(0, 6)
                    : e.target.value,
                )
              }
            />
          </div>

          {error && (
            <div
              role="alert"
              aria-live="polite"
              className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          )}

          <Button type="submit" className="w-full" disabled={submitting}>
            {submitting ? "正在验证…" : "验证并继续登录"}
          </Button>

          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <button
              type="button"
              className="underline-offset-4 hover:text-foreground hover:underline"
              onClick={onToggleMode}
            >
              {mode === "totp" ? "改用一次性备份码" : "改用 TOTP 动态码"}
            </button>
            <button
              type="button"
              className="underline-offset-4 hover:text-foreground hover:underline"
              onClick={onBack}
            >
              返回账号密码登录
            </button>
          </div>
        </form>
      </CardContent>
    </>
  );
}

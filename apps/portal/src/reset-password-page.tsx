import { useMemo, useState, type FormEvent } from "react";
import { Button, Card, CardContent, CardHeader, Input, Label } from "@idp/ui";
import { CheckCircle2, Eye, EyeOff } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { submitPasswordReset, translateAuthErrorCode } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

export default function ResetPasswordPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const token = params.get("token")?.trim() ?? "";
  const urlError = params.get("error");

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const invalidLink = Boolean(urlError) || !token;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting || invalidLink) return;

    if (newPassword.length < 12 || newPassword.length > 128) {
      setError("密码长度须在 12 到 128 位之间");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }

    setError("");
    setSubmitting(true);
    const result = await submitPasswordReset(newPassword, token);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }
    setDone(true);
  }

  const loginPath = withPortalPrefix(PORTAL_ROUTES.login);
  const forgotPasswordPath = withPortalPrefix(PORTAL_ROUTES.forgotPassword);

  return (
    <AuthShell
      title="设置新密码"
      footer={
        <a href={loginPath} className="underline-offset-4 hover:text-foreground hover:underline">
          返回登录页
        </a>
      }
    >
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">
            {done ? "密码已更新" : invalidLink ? "重置链接无效" : "重置登录密码"}
          </div>
          {!done && !invalidLink && (
            <p className="text-xs text-muted-foreground">请设置 12–128 位的新密码</p>
          )}
        </CardHeader>
        <CardContent>
          {done ? (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-sm border border-border bg-muted/40 px-3 py-3 text-xs leading-relaxed">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                <span>密码修改成功，请使用新密码登录。</span>
              </div>
              <Button className="w-full" onClick={() => safeNavigate(loginPath)}>
                前往登录
              </Button>
            </div>
          ) : invalidLink ? (
            <div className="space-y-4">
              <div
                role="alert"
                className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
              >
                {translateAuthErrorCode(urlError, "重置链接缺少令牌或已失效，请重新申请。")}
              </div>
              <Button className="w-full" onClick={() => safeNavigate(forgotPasswordPath)}>
                重新申请重置链接
              </Button>
            </div>
          ) : (
            <form className="space-y-4" noValidate onSubmit={handleSubmit}>
              <div className="space-y-1.5">
                <Label htmlFor="new-password">新密码</Label>
                <div className="relative">
                  <Input
                    id="new-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={12}
                    maxLength={128}
                    required
                    aria-describedby="password-rule"
                    className="pr-9"
                    value={newPassword}
                    disabled={submitting}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? "隐藏密码" : "显示密码"}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
                <p id="password-rule" className="text-[11px] text-muted-foreground">
                  长度须为 12–128 位，建议包含大小写字母与数字
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="confirm-password">确认新密码</Label>
                <Input
                  id="confirm-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  minLength={12}
                  maxLength={128}
                  required
                  value={confirmPassword}
                  disabled={submitting}
                  onChange={(e) => setConfirmPassword(e.target.value)}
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
                {submitting ? "提交中…" : "确认重置密码"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthShell>
  );
}

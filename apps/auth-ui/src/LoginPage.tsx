import { useState, type FormEvent } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Eye, EyeOff, ShieldCheck } from "lucide-react";
import {
  resendVerificationEmail,
  resolvePostLoginUrl,
  signInWithEmail,
  verifyTwoFactorBackupCode,
  verifyTwoFactorTotp,
} from "@/lib/auth-api";
import { APP_NAME } from "@/lib/app-config";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 平台登录页。
 * 页面归属平台；租户只跳转与回调，不承载登录 UI。
 * 完整支持 Better Auth 1.7.29 两步认证（TOTP / 一次性备份码）。
 */
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showTerms, setShowTerms] = useState(false);
  const [error, setError] = useState("");
  const [errorCode, setErrorCode] = useState("");
  const [resendNote, setResendNote] = useState("");
  const [resending, setResending] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 2FA 二次挑战状态
  const [twoFactorStep, setTwoFactorStep] = useState(false);
  const [twoFactorMode, setTwoFactorMode] = useState<"totp" | "backup">("totp");
  const [twoFactorCode, setTwoFactorCode] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setError("");
    setErrorCode("");
    setResendNote("");
    setSubmitting(true);
    const result = await signInWithEmail(email.trim(), password);
    if (!result.ok) {
      setError(result.message);
      setErrorCode(result.code ?? "");
      setSubmitting(false);
      return;
    }
    if (result.twoFactorRedirect) {
      setTwoFactorStep(true);
      setTwoFactorMode("totp");
      setTwoFactorCode("");
      setSubmitting(false);
      return;
    }
    if (!safeNavigate(resolvePostLoginUrl())) {
      setError("跳转地址无效，请返回重试");
      setSubmitting(false);
    }
  }

  async function handleTwoFactorSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmed = twoFactorCode.trim();
    if (twoFactorMode === "totp" && !/^\d{6}$/.test(trimmed)) {
      setError("请输入 6 位数字 TOTP 动态码");
      return;
    }
    if (twoFactorMode === "backup" && trimmed.length < 6) {
      setError("请输入有效的一次性备份码");
      return;
    }

    setError("");
    setSubmitting(true);
    const result =
      twoFactorMode === "totp"
        ? await verifyTwoFactorTotp(trimmed)
        : await verifyTwoFactorBackupCode(trimmed);

    if (!result.ok) {
      setError(result.message);
      setSubmitting(false);
      return;
    }

    if (!safeNavigate(resolvePostLoginUrl())) {
      setError("跳转地址无效，请返回重试");
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      title={`登录 ${APP_NAME}`}
      pageTitle="登录"
      footer={
        <div className="space-y-2">
          <p>
            继续登录即代表你知晓并同意{" "}
            <button
              type="button"
              aria-expanded={showTerms}
              onClick={() => setShowTerms((v) => !v)}
              className="underline underline-offset-4 hover:text-foreground"
            >
              服务说明与隐私原则
            </button>
          </p>
          {showTerms && (
            <div className="rounded-md border border-border bg-background p-3 text-left text-[11px] leading-relaxed text-muted-foreground">
              {APP_NAME} 仅作为统一身份认证平台，向已授权站点提供最小身份标识与必要用户信息，不存储或共享第三方站点业务数据。
            </div>
          )}
        </div>
      }
    >
      <Card>
        {twoFactorStep ? (
          <>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                双因素身份验证（2FA）
              </div>
              <p className="text-xs text-muted-foreground">
                {twoFactorMode === "totp"
                  ? "请输入身份验证器中的 6 位动态验证码以完成登录"
                  : "请输入任一未使用的 10 位一次性恢复备份码"}
              </p>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={handleTwoFactorSubmit}>
                <div className="space-y-1.5">
                  <Label htmlFor="two-factor-code">
                    {twoFactorMode === "totp" ? "6 位 TOTP 验证码" : "一次性备份码"}
                  </Label>
                  <Input
                    id="two-factor-code"
                    inputMode={twoFactorMode === "totp" ? "numeric" : "text"}
                    autoComplete="one-time-code"
                    autoFocus
                    placeholder={twoFactorMode === "totp" ? "000000" : "XXXXX-XXXXX"}
                    maxLength={twoFactorMode === "totp" ? 6 : 32}
                    required
                    value={twoFactorCode}
                    disabled={submitting}
                    onChange={(e) =>
                      setTwoFactorCode(
                        twoFactorMode === "totp"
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
                    onClick={() => {
                      setTwoFactorMode((m) => (m === "totp" ? "backup" : "totp"));
                      setTwoFactorCode("");
                      setError("");
                    }}
                  >
                    {twoFactorMode === "totp" ? "改用一次性备份码" : "改用 TOTP 动态码"}
                  </button>
                  <button
                    type="button"
                    className="underline-offset-4 hover:text-foreground hover:underline"
                    onClick={() => {
                      setTwoFactorStep(false);
                      setTwoFactorCode("");
                      setError("");
                    }}
                  >
                    返回账号密码登录
                  </button>
                </div>
              </form>
            </CardContent>
          </>
        ) : (
          <>
            <CardHeader className="pb-2">
              <div className="text-sm font-medium">邮箱登录</div>
              <p className="text-xs text-muted-foreground">请使用已验证的邮箱与密码登录</p>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={handleSubmit}>
                <div className="space-y-1.5">
                  <Label htmlFor="email">邮箱</Label>
                  <Input
                    id="email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    required
                    value={email}
                    disabled={submitting}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <Label htmlFor="password">密码</Label>
                    <a
                      href={`/forgot-password${window.location.search}`}
                      className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                    >
                      忘记密码
                    </a>
                  </div>
                  <div className="relative">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      minLength={12}
                      maxLength={128}
                      required
                      aria-describedby="login-password-hint"
                      className="pr-9"
                      value={password}
                      disabled={submitting}
                      onChange={(e) => setPassword(e.target.value)}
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
                  <p id="login-password-hint" className="text-[11px] text-muted-foreground">
                    密码长度要求 12–128 位
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="space-y-2 rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                  >
                    <div>{error}</div>
                    {errorCode === "EMAIL_NOT_VERIFIED" && (
                      <button
                        type="button"
                        disabled={resending}
                        onClick={async () => {
                          setResending(true);
                          setResendNote("");
                          const res = await resendVerificationEmail(email.trim());
                          setResending(false);
                          setResendNote(
                            res.ok ? "已重新发送验证邮件，请查收邮箱。" : res.message,
                          );
                        }}
                        className="font-medium underline underline-offset-4 hover:text-foreground"
                      >
                        {resending ? "正在重发验证邮件…" : "重新发送验证邮件"}
                      </button>
                    )}
                  </div>
                )}

                {resendNote && (
                  <div
                    role="status"
                    className="rounded-sm border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
                  >
                    {resendNote}
                  </div>
                )}

                <Button type="submit" className="w-full" disabled={submitting}>
                  {submitting ? "登录中…" : "登录"}
                </Button>

                <div className="text-center text-xs text-muted-foreground">
                  还没有账号？{" "}
                  <a
                    href={`/sign-up${window.location.search}`}
                    className="font-medium text-foreground underline underline-offset-4"
                  >
                    立即注册
                  </a>
                </div>
              </form>
            </CardContent>
          </>
        )}
      </Card>
    </AuthShell>
  );
}

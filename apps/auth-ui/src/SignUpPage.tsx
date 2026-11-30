import { useState, type FormEvent } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle2, Eye, EyeOff, Mail, UserPlus } from "lucide-react";
import { APP_NAME } from "@/lib/app-config";
import {
  SYNTHETIC_EMAIL_DOMAIN,
  isReservedSyntheticEmail,
  resendVerificationEmail,
  signUpWithEmail,
} from "@/lib/auth-api";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 统一身份注册页（/sign-up，FR-B01 / FR-B02 / FR-B57）。
 * 禁止注册平台保留合成邮箱域 @no-reply.idp.internal；
 * 注册完成后引导邮箱验证并提供重发验证邮件入口。
 */
export default function SignUpPage() {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const [registeredEmail, setRegisteredEmail] = useState("");
  const [resending, setResending] = useState(false);
  const [resendMessage, setResendMessage] = useState("");
  const [resendError, setResendError] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const cleanName = name.trim();
    const cleanEmail = email.trim();

    if (!cleanName) {
      setError("请输入显示名称");
      return;
    }
    if (isReservedSyntheticEmail(cleanEmail)) {
      setError(`禁止使用平台保留合成邮箱域（${SYNTHETIC_EMAIL_DOMAIN}）注册`);
      return;
    }
    if (password.length < 12 || password.length > 128) {
      setError("密码长度必须为 12–128 位");
      return;
    }
    if (password !== confirmPassword) {
      setError("两次输入的密码不一致");
      return;
    }

    setError("");
    setSubmitting(true);
    const result = await signUpWithEmail({
      name: cleanName,
      email: cleanEmail,
      password,
      querySearch: window.location.search,
    });
    setSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }
    setRegisteredEmail(cleanEmail);
  }

  async function handleResend() {
    if (resending || !registeredEmail) return;
    setResending(true);
    setResendMessage("");
    setResendError("");
    const result = await resendVerificationEmail(registeredEmail);
    setResending(false);
    if (!result.ok) {
      setResendError(result.message);
      return;
    }
    setResendMessage("验证邮件已重新发送，请查收邮箱（含垃圾箱）。");
  }

  return (
    <AuthShell
      title={`注册 ${APP_NAME} 账号`}
      pageTitle="注册账号"
      icon={<UserPlus className="size-5" aria-hidden="true" />}
      footer={
        <p>
          已有统一身份账号？{" "}
          <a
            href={`/login${window.location.search}`}
            className="underline underline-offset-4 hover:text-foreground"
          >
            立即登录
          </a>
        </p>
      }
    >
      <Card>
        {registeredEmail ? (
          <>
            <CardHeader className="pb-2">
              <div className="flex items-center gap-1.5 text-sm font-medium">
                <CheckCircle2 className="size-4 text-primary" aria-hidden="true" />
                账号已创建，请验证邮箱
              </div>
              <p className="text-xs text-muted-foreground">
                未完成邮箱验证前不可登录或授权给第三方站点
              </p>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-sm border border-border bg-muted/40 px-3 py-3 text-xs leading-relaxed">
                <Mail className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
                <div className="space-y-1">
                  <p>
                    我们已向 <strong className="text-foreground">{registeredEmail}</strong>{" "}
                    发送了一封邮箱验证邮件，请打开邮件中的链接完成激活。
                  </p>
                </div>
              </div>

              {resendMessage && (
                <div
                  role="status"
                  className="rounded-sm border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
                >
                  {resendMessage}
                </div>
              )}

              {resendError && (
                <div
                  role="alert"
                  className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
                >
                  {resendError}
                </div>
              )}

              <div className="flex flex-col gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="w-full"
                  disabled={resending}
                  onClick={() => void handleResend()}
                >
                  {resending ? "正在重新发送…" : "重发验证邮件"}
                </Button>
                <Button
                  type="button"
                  className="w-full"
                  onClick={() => safeNavigate(`/login${window.location.search}`)}
                >
                  前往登录
                </Button>
              </div>
            </CardContent>
          </>
        ) : (
          <>
            <CardHeader className="pb-2">
              <div className="text-sm font-medium">创建真实邮箱账号</div>
              <p className="text-xs text-muted-foreground">
                一个 {APP_NAME} 账号可安全访问全部已接入的机构与站点
              </p>
            </CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={handleSubmit}>
                <div className="space-y-1.5">
                  <Label htmlFor="signup-name">显示名称</Label>
                  <Input
                    id="signup-name"
                    type="text"
                    autoComplete="name"
                    placeholder="例如：张明"
                    maxLength={80}
                    required
                    value={name}
                    disabled={submitting}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="signup-email">邮箱</Label>
                  <Input
                    id="signup-email"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    required
                    value={email}
                    disabled={submitting}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  {isReservedSyntheticEmail(email) && (
                    <p role="alert" className="text-[11px] text-destructive">
                      不允许注册保留域名 {SYNTHETIC_EMAIL_DOMAIN}
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="signup-password">密码</Label>
                  <div className="relative">
                    <Input
                      id="signup-password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={128}
                      required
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
                  <p className="text-[11px] text-muted-foreground">
                    密码长度要求 12–128 位，建议包含大小写字母、数字与符号
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="signup-password-confirm">确认密码</Label>
                  <Input
                    id="signup-password-confirm"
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
                  {submitting ? "正在注册…" : "注册并发送验证邮件"}
                </Button>
              </form>
            </CardContent>
          </>
        )}
      </Card>
    </AuthShell>
  );
}

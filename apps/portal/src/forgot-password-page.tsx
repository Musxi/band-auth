import { useState, type FormEvent } from "react";
import { Button, Card, CardContent, CardHeader, Input, Label } from "@idp/ui";
import { MailCheck } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { requestPasswordReset } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmed = email.trim();
    if (!trimmed) {
      setError("请输入注册邮箱");
      return;
    }

    setError("");
    setSubmitting(true);
    const redirectTo = `${window.location.origin}${withPortalPrefix(PORTAL_ROUTES.resetPassword)}`;
    const result = await requestPasswordReset(trimmed, redirectTo);
    setSubmitting(false);

    if (!result.ok) {
      setError(result.message);
      return;
    }
    setSubmitted(true);
  }

  const loginUrl = `${withPortalPrefix(PORTAL_ROUTES.login)}${window.location.search}`;

  return (
    <AuthShell
      title="找回密码"
      footer={
        <a
          href={loginUrl}
          className="underline-offset-4 hover:text-foreground hover:underline"
        >
          返回登录页
        </a>
      }
    >
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">
            {submitted ? "已受理申请" : "通过已验证邮箱重置密码"}
          </div>
          <p className="text-xs text-muted-foreground">
            {submitted
              ? "请留意你的收件箱与垃圾邮件箱"
              : "输入账号绑定的邮箱地址，我们将发送一次性重置链接"}
          </p>
        </CardHeader>
        <CardContent>
          {submitted ? (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-sm border border-border bg-muted/40 px-3 py-3 text-xs leading-relaxed text-foreground">
                <MailCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
                <span>
                  如果该邮箱已注册且完成验证，你将收到重置密码邮件（链接 60 分钟内有效）。
                </span>
              </div>
              <Button
                className="w-full"
                onClick={() => safeNavigate(loginUrl)}
              >
                返回登录
              </Button>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={handleSubmit}>
              <div className="space-y-1.5">
                <Label htmlFor="reset-email">邮箱</Label>
                <Input
                  id="reset-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@example.com"
                  required
                  value={email}
                  disabled={submitting}
                  onChange={(e) => setEmail(e.target.value)}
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
                {submitting ? "发送中…" : "发送重置邮件"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </AuthShell>
  );
}

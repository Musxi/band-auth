import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CheckCircle2, Mail } from "lucide-react";
import {
  isReservedSyntheticEmail,
  resendVerificationEmail,
  translateAuthErrorCode,
  verifyEmailToken,
} from "@/lib/auth-api";
import { safeNavigate } from "@/lib/safe-navigate";

type VerifyState = "loading" | "success" | "error" | "idle";

export default function VerifyEmailPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const token = params.get("token")?.trim() ?? "";
  const urlError = params.get("error");
  const verifiedFlag = params.get("verified") === "1";

  const [state, setState] = useState<VerifyState>(() => {
    if (urlError) return "error";
    if (verifiedFlag) return "success";
    if (token) return "loading";
    return "idle";
  });
  const [errorMessage, setErrorMessage] = useState(() =>
    urlError ? translateAuthErrorCode(urlError, "邮箱验证失败或链接已失效") : "",
  );

  const [resendEmail, setResendEmail] = useState(params.get("email")?.trim() ?? "");
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState("");
  const [resendError, setResendError] = useState("");

  useEffect(() => {
    if (!token || urlError || verifiedFlag) return;
    let alive = true;
    verifyEmailToken(token).then((result) => {
      if (!alive) return;
      if (result.ok) {
        setState("success");
      } else {
        setState("error");
        setErrorMessage(result.message);
      }
    });
    return () => {
      alive = false;
    };
  }, [token, urlError, verifiedFlag]);

  async function handleResendSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (resending) return;
    const clean = resendEmail.trim();
    if (!clean) {
      setResendError("请输入需要重新发送验证邮件的邮箱地址");
      return;
    }
    if (isReservedSyntheticEmail(clean)) {
      setResendError("合成占位邮箱不可接收验证邮件");
      return;
    }
    setResending(true);
    setResendError("");
    setResendSuccess("");
    const result = await resendVerificationEmail(clean);
    setResending(false);
    if (!result.ok) {
      setResendError(result.message);
      return;
    }
    setResendSuccess("若该邮箱已注册且尚未验证，我们已重新发送验证邮件，请查收。");
  }

  return (
    <AuthShell title="邮箱验证">
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">
            {state === "loading" && "正在验证邮箱…"}
            {state === "success" && "邮箱验证完成"}
            {state === "error" && "验证未能完成"}
            {state === "idle" && "查收或重发验证邮件"}
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          {state === "loading" && (
            <p className="text-xs text-muted-foreground">正在校验验证链接，请稍候…</p>
          )}

          {state === "success" && (
            <div className="flex items-start gap-2.5 rounded-sm border border-border bg-muted/40 px-3 py-3 text-xs leading-relaxed">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
              <span>你的邮箱已成功验证，现在可以正常登录授权。</span>
            </div>
          )}

          {state === "error" && (
            <div
              role="alert"
              aria-live="polite"
              className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-xs text-destructive"
            >
              {errorMessage}
            </div>
          )}

          {state === "idle" && (
            <div className="flex items-start gap-2.5 rounded-sm border border-border bg-muted/40 px-3 py-3 text-xs leading-relaxed text-muted-foreground">
              <Mail className="mt-0.5 size-4 shrink-0 text-foreground" aria-hidden="true" />
              <span>请从你邮箱收到的验证邮件链接打开此页面；如未收到可在下方重新发送。</span>
            </div>
          )}

          {(state === "idle" || state === "error") && (
            <form className="space-y-3 border-t border-border pt-3" onSubmit={handleResendSubmit}>
              <div className="space-y-1.5">
                <Label htmlFor="resend-verify-email">重发验证邮件</Label>
                <Input
                  id="resend-verify-email"
                  type="email"
                  placeholder="you@example.com"
                  required
                  value={resendEmail}
                  disabled={resending}
                  onChange={(e) => setResendEmail(e.target.value)}
                />
              </div>

              {resendSuccess && (
                <div
                  role="status"
                  className="rounded-sm border border-border bg-muted/40 px-3 py-2 text-xs text-foreground"
                >
                  {resendSuccess}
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

              <Button type="submit" variant="outline" className="w-full" disabled={resending}>
                {resending ? "发送中…" : "重发验证邮件"}
              </Button>
            </form>
          )}

          <Button className="w-full" onClick={() => safeNavigate("/login")}>
            前往登录
          </Button>
        </CardContent>
      </Card>
    </AuthShell>
  );
}

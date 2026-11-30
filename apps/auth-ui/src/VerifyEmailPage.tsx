import { useEffect, useMemo, useState } from "react";
import { AuthShell } from "@/components/AuthShell";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { CheckCircle2, Mail } from "lucide-react";
import { translateAuthErrorCode, verifyEmailToken } from "@/lib/auth-api";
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

  return (
    <AuthShell title="邮箱验证">
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">
            {state === "loading" && "正在验证邮箱…"}
            {state === "success" && "邮箱验证完成"}
            {state === "error" && "验证未能完成"}
            {state === "idle" && "查收验证邮件"}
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
              <span>请从你邮箱收到的验证邮件链接打开此页面以完成验证。</span>
            </div>
          )}

          <Button className="w-full" onClick={() => safeNavigate("/login")}>
            前往登录
          </Button>
        </CardContent>
      </Card>
    </AuthShell>
  );
}

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ShieldCheck } from "lucide-react";
import { resolvePostLoginUrl, signInWithEmail } from "@/lib/auth-api";
import { safeNavigate } from "@/lib/safe-navigate";

/**
 * 平台登录页（阶段 1：邮箱 + 密码）。
 * 页面归属平台；租户只跳转与回调，不承载登录 UI。
 * 登录方式由平台/租户/用户资格三层策略决定显示（FR-B50），本页只呈现已开放项。
 */
export default function LoginPage() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    setError("");
    setSubmitting(true);
    const result = await signInWithEmail(email.trim(), password);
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
    <div className="flex min-h-screen items-center justify-center bg-muted/30 px-4">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <div className="flex size-10 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <ShieldCheck className="size-5" />
          </div>
          <div>
            <h1 className="text-lg font-medium tracking-tight">登录 Zeph Auth</h1>
            <p className="mt-1 text-xs text-muted-foreground">统一身份 · auth.api.band</p>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-2">
            <div className="text-sm font-medium">邮箱登录</div>
            <p className="text-xs text-muted-foreground">邮箱须已完成验证</p>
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
                  <a href="#" className="text-xs text-muted-foreground hover:text-foreground">
                    忘记密码
                  </a>
                </div>
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  disabled={submitting}
                  onChange={(e) => setPassword(e.target.value)}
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
                {submitting ? "登录中…" : "登录"}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="rounded-md border border-border bg-background px-4 py-3 text-xs text-muted-foreground">
          <div className="mb-1 font-medium text-foreground">其他登录方式</div>
          <div className="space-y-0.5">
            <div>用户名登录 · 阶段 2 开放</div>
            <div>手机号 OTP · 阶段 2，受资质阻塞</div>
            <div>微信扫码 · 本平台支持，TLPU 本期不开</div>
          </div>
        </div>

        <p className="text-center text-xs text-muted-foreground">
          继续即表示你同意服务条款与隐私政策
        </p>
      </div>
    </div>
  );
}

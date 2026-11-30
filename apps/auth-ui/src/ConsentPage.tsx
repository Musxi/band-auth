import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { ShieldCheck } from "lucide-react";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { safeNavigate } from "@/lib/safe-navigate";

interface ConsentResult {
  redirect?: boolean;
  url?: string;
  message?: string;
}

const SCOPE_LABELS: Record<string, string> = {
  openid: "确认你的身份",
  profile: "读取你的姓名与头像",
  email: "读取你的邮箱地址",
};

export default function ConsentPage() {
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const clientId = params.get("client_id") ?? "未知应用";
  const scopes = (params.get("scope") ?? "openid").split(" ").filter(Boolean);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState<"accept" | "deny" | null>(null);

  async function decide(accept: boolean) {
    if (submitting) return;
    setError("");
    setSubmitting(accept ? "accept" : "deny");
    try {
      const response = await fetch(`${getAuthBaseUrl()}/oauth2/consent`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accept, oauth_query: window.location.search.replace(/^\?/, "") }),
      });
      const payload = (await response.json().catch(() => null)) as ConsentResult | null;
      if (!response.ok || !payload?.url || !safeNavigate(payload.url)) {
        setError(payload?.message ?? "授权处理失败或跳转地址无效，请返回重试");
        setSubmitting(null);
        return;
      }
    } catch {
      setError("无法连接认证服务，请检查网络");
      setSubmitting(null);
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
            <h1 className="text-lg font-medium tracking-tight">授权登录</h1>
            <p className="mt-1 text-xs text-muted-foreground">统一身份 · auth.api.band</p>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-2">
            <div className="text-sm font-medium">{clientId}</div>
            <p className="text-xs text-muted-foreground">请求访问以下信息</p>
          </CardHeader>
          <CardContent className="space-y-4">
            <ul className="space-y-1.5 text-xs text-muted-foreground">
              {scopes.map((scope) => (
                <li key={scope} className="flex items-start gap-2">
                  <span className="mt-1.5 size-1 shrink-0 rounded-full bg-muted-foreground" />
                  {SCOPE_LABELS[scope] ?? scope}
                </li>
              ))}
            </ul>

            {error && (
              <div
                role="alert"
                aria-live="polite"
                className="rounded-sm border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs text-destructive"
              >
                {error}
              </div>
            )}

            <div className="space-y-2">
              <Button className="w-full" disabled={submitting !== null} onClick={() => decide(true)}>
                {submitting === "accept" ? "处理中…" : "同意并继续"}
              </Button>
              <Button
                variant="outline"
                className="w-full"
                disabled={submitting !== null}
                onClick={() => decide(false)}
              >
                {submitting === "deny" ? "处理中…" : "拒绝"}
              </Button>
            </div>
          </CardContent>
        </Card>

        <p className="text-center text-xs text-muted-foreground">
          你随时可以在账号设置中撤销此授权
        </p>
      </div>
    </div>
  );
}

import { useMemo, useState } from "react";
import { useBandAuth } from "@band-auth/react";
import { Button, Card, CardContent, CardHeader } from "@idp/ui";
import { AlertCircle } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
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

/**
 * OAuth 2.0 / OIDC 授权确认页（/consent），接入 @band-auth/react 上下文与统一导航。
 */
export default function ConsentPage() {
  const { branding } = useBandAuth();
  const params = useMemo(() => new URLSearchParams(window.location.search), []);
  const clientId = params.get("client_id")?.trim() ?? "";
  const scopes = (params.get("scope") ?? "openid").split(" ").filter(Boolean);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState<"accept" | "deny" | null>(null);

  const missingClient = !clientId;

  async function decide(accept: boolean) {
    if (submitting || missingClient) return;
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
    <AuthShell
      title="授权登录"
      footer={
        <a
          href={withPortalPrefix(PORTAL_ROUTES.account)}
          className="underline-offset-4 hover:text-foreground hover:underline"
        >
          前往账号中心
        </a>
      }
    >
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">
            {missingClient ? "授权请求无效" : `${branding?.client?.displayName || "已接入应用"}请求授权`}
          </div>
          <p className="text-xs text-muted-foreground">
            {missingClient
              ? "缺少必要的应用标识参数，无法继续授权"
              : `应用标识：${clientId} · 将获得以下访问权限`}
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {missingClient ? (
            <>
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-2.5 text-xs text-[var(--status-danger)]"
              >
                <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>授权请求参数不完整（缺少 client_id），请返回原应用重新发起登录。</span>
              </div>
              <Button className="min-h-11 w-full sm:min-h-9" onClick={() => safeNavigate(withPortalPrefix(PORTAL_ROUTES.account))}>
                前往账号中心
              </Button>
            </>
          ) : (
            <>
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
                  className="flex items-start gap-2 rounded-[6px] border border-[var(--status-danger)]/30 bg-[var(--status-danger-soft)] px-3 py-2 text-xs text-[var(--status-danger)]"
                >
                  <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <div className="space-y-2">
                <Button
                  className="min-h-11 w-full sm:min-h-9"
                  disabled={submitting !== null}
                  onClick={() => decide(true)}
                >
                  {submitting === "accept" ? "处理中…" : "同意并继续"}
                </Button>
                <Button
                  variant="outline"
                  className="min-h-11 w-full sm:min-h-9"
                  disabled={submitting !== null}
                  onClick={() => decide(false)}
                >
                  {submitting === "deny" ? "处理中…" : "拒绝"}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </AuthShell>
  );
}

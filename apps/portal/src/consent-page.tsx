import { useMemo, useState } from "react";
import { useBandAuth } from "@band-auth/react";
import { Button, Card, CardContent, CardHeader } from "@idp/ui";
import { AlertCircle } from "lucide-react";
import { AuthShell } from "@/components/auth-shell";
import { getAuthBaseUrl } from "@/lib/auth-api";
import { formatPortalMessage } from "@/lib/portal-i18n";
import { PORTAL_ROUTES, withPortalPrefix } from "@/lib/routes";
import { safeNavigate } from "@/lib/safe-navigate";
import { usePortalI18n } from "@/lib/use-portal-i18n";

interface ConsentResult {
  redirect?: boolean;
  url?: string;
  message?: string;
}

/**
 * OAuth 2.0 / OIDC 授权确认页（/consent），接入 @band-auth/react 上下文与统一导航。
 */
export default function ConsentPage() {
  const { branding } = useBandAuth();
  const { t } = usePortalI18n();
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
        setError(payload?.message ?? t.consent.decisionFailed);
        setSubmitting(null);
        return;
      }
    } catch {
      setError(t.consent.networkError);
      setSubmitting(null);
    }
  }

  return (
    <AuthShell
      title={t.consent.title}
      footer={
        <a
          href={withPortalPrefix(PORTAL_ROUTES.account)}
          className="underline-offset-4 hover:text-foreground hover:underline"
        >
          {t.common.goToAccountCenter}
        </a>
      }
    >
      <Card>
        <CardHeader className="pb-2">
          <div className="text-sm font-medium">
            {missingClient
              ? t.consent.invalidTitle
              : formatPortalMessage(t.consent.requestAuthTitle, {
                  appName: branding?.client?.displayName || t.consent.appFallback,
                })}
          </div>
          <p className="text-xs text-muted-foreground">
            {missingClient
              ? t.consent.invalidDescription
              : formatPortalMessage(t.consent.clientScopeLabel, { clientId })}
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
                <span>{t.consent.invalidAlert}</span>
              </div>
              <Button className="min-h-11 w-full sm:min-h-9" onClick={() => safeNavigate(withPortalPrefix(PORTAL_ROUTES.account))}>
                {t.common.goToAccountCenter}
              </Button>
            </>
          ) : (
            <>
              <ul className="space-y-1.5 text-xs text-muted-foreground">
                {scopes.map((scope) => (
                  <li key={scope} className="flex items-start gap-2">
                    <span className="mt-1.5 size-1 shrink-0 rounded-full bg-muted-foreground" />
                    {t.consent.scopes[scope] ?? scope}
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
                  {submitting === "accept" ? t.consent.processing : t.consent.accept}
                </Button>
                <Button
                  variant="outline"
                  className="min-h-11 w-full sm:min-h-9"
                  disabled={submitting !== null}
                  onClick={() => decide(false)}
                >
                  {submitting === "deny" ? t.consent.processing : t.consent.deny}
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </AuthShell>
  );
}
